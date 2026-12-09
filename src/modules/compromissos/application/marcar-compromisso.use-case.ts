import { Inject, Injectable, Logger } from '@nestjs/common';
import { ATENDIMENTO_REPOSITORY } from '../../atendimentos/domain/ports/injection-tokens';
import type { IAtendimentoRepository } from '../../atendimentos/domain/ports/repositories/atendimento-repository.port';
import { CLIENTE_REPOSITORY } from '../../clientes/domain/ports/injection-tokens';
import type { IClienteRepository } from '../../clientes/domain/ports/repositories/cliente-repository.port';
import { FORNECEDOR_REPOSITORY } from '../../fornecedores/domain/ports/injection-tokens';
import type { IFornecedorRepository } from '../../fornecedores/domain/ports/repositories/fornecedor-repository.port';
import { LEAD_REPOSITORY } from '../../leads/domain/ports/injection-tokens';
import type { ILeadRepository } from '../../leads/domain/ports/repositories/lead-repository.port';
import {
  motivoDoInstante,
  type MotivoDoInstante,
} from '../../../shared/tempo/instante';
import {
  resolverComQuem,
  temComQuemParaCobrar,
  type BuscasParaResolver,
} from '../domain/com-quem';
import { COMPROMISSOS_REPOSITORY } from '../domain/ports/injection-tokens';
import type {
  CanalDoCompromisso,
  Compromisso,
  ComQuem,
  DonoDoCompromisso,
  ICompromissosRepository,
  TipoCompromisso,
} from '../domain/ports/repositories/compromissos-repository.port';

/** O mesmo teto de dias do resto da casa. */
const DIAS_MAXIMOS = 180;

/** O toque, antes. O mesmo numero do `agendar-contato-vendedora`. */
export const MINUTOS_TOQUE = 15;

/** A cobranca do relato, depois. Idem. */
export const MINUTOS_COBRANCA = 60;

/**
 * O TETO DE MARCADOS.
 *
 * A ferramenta de lembrete e feita para ser chamada ate vinte vezes numa
 * mensagem (ela cola a agenda inteira). Aqui vale o mesmo, e sem teto uma
 * colagem repetida encheria a agenda que a GERENTE le — e a gerente nao tem
 * como saber que aquilo foi engano de colagem.
 *
 * FICA ANTES DE QUALQUER EFEITO, de proposito: no teto nada e escrito, nem no
 * atendimento. O preco e que remarcar estando no teto tambem e recusado, e e o
 * lado certo para errar — a resposta diz o teto, e cancelar um resolve.
 */
export const TETO_DE_MARCADOS = 50;

/** Quantos homonimos a busca de carteira carrega antes de desistir. */
export const MAXIMO_HOMONIMOS = 5;

/** Quantos leads dela entram na comparacao por nome. */
const MAXIMO_LEADS = 50;

export type ResultadoMarcar =
  | { status: 'MARCADO'; compromisso: Compromisso }
  | { status: 'AMBIGUO'; nomes: string[] }
  | { status: 'HORARIO_INVALIDO'; motivo: MotivoDoInstante }
  | { status: 'TETO_ATINGIDO'; teto: number }
  /**
   * A carteira foi remanejada: o cliente e dela hoje, mas o episodio em curso
   * e de quem atendia antes. Reescrever ali apagaria historico de outra
   * pessoa — e por isso nao mexemos, exatamente como desde agosto.
   */
  | { status: 'ATENDIMENTO_DE_OUTRA_PESSOA'; cliente: string };

export interface PedidoDeCompromisso {
  dono: DonoDoCompromisso;
  canal: CanalDoCompromisso;
  /** Sem ele nao ha carteira nem leads — so fornecedor e texto. */
  vendedoraCodigoErp: string | null;
  /**
   * A LINHA de vendedora dela, que e o que o atendimento exige. Sem ela o
   * compromisso de cliente ainda e marcado — perde o gancho do relato, e so.
   */
  vendedoraId?: string | null;
  tipo: TipoCompromisso;
  quandoIso: string;
  comQuem?: string | null;
  /**
   * O COM QUEM ja resolvido, para quem ja sabe de quem se trata.
   *
   * E por aqui que o `agendar_contato` entra: aquela ferramenta procura o
   * cliente SO na carteira dela e responde "nao encontrei" para o resto, de
   * proposito — a recusa que explica vaza que o cliente existe e tem dona.
   * Se ela passasse o nome cru, o resolvedor cairia em lead, fornecedor ou
   * texto livre e a ferramenta ganharia alcance que ninguem pediu.
   */
  comQuemResolvido?: ComQuem;
  assunto?: string | null;
  lugar?: string | null;
  /** Quem marcou, para a NOTA da linha do tempo contar a historia certa. */
  quemMarcou?: 'VENDEDORA' | 'GESTAO';
  criadoPor?: string | null;
  /** Para o teste poder fixar o instante. */
  agora?: Date;
}

/**
 * O endereco do fornecedor numa linha.
 *
 * Existe porque visita sem lugar e meia informacao, e porque os 125
 * fornecedores da base TEM endereco completo — ela nao precisa digitar o que
 * o cadastro ja sabe. Cada pedaco so entra se existir: cadastro pela metade
 * nao vira "null, null — null/null".
 */
export function enderecoDoFornecedor(f: {
  logradouro: string | null;
  numero: string | null;
  bairro: string | null;
  cidade: string | null;
  estado: string | null;
}): string | null {
  const rua = [f.logradouro, f.numero].filter(Boolean).join(', ');
  const cidade = [f.cidade, f.estado].filter(Boolean).join('/');
  const depois = [f.bairro, cidade].filter(Boolean).join(', ');
  const inteiro = [rua, depois].filter(Boolean).join(' — ');
  return inteiro || null;
}

/** Bate o nome sem exigir acerto de caixa. */
function pareceCom(alvo: string | null, termo: string): boolean {
  return (alvo ?? '').toLowerCase().includes(termo.toLowerCase());
}

/**
 * ===========================================================================
 * MARCAR — e o compromisso e DELA.
 *
 * O COM QUEM e resolvido no `com-quem.ts`. O que esta aqui e o resto da regra:
 * o horario, o teto, o toque, a cobranca — e a delegacao ao atendimento quando
 * o com quem e um cliente, que e o caminho que ja esta em producao.
 * ===========================================================================
 */
@Injectable()
export class MarcarCompromissoUseCase {
  private readonly logger = new Logger(MarcarCompromissoUseCase.name);

  constructor(
    @Inject(COMPROMISSOS_REPOSITORY)
    private readonly compromissos: ICompromissosRepository,
    @Inject(CLIENTE_REPOSITORY)
    private readonly clientes: IClienteRepository,
    @Inject(LEAD_REPOSITORY)
    private readonly leads: ILeadRepository,
    @Inject(FORNECEDOR_REPOSITORY)
    private readonly fornecedores: IFornecedorRepository,
    @Inject(ATENDIMENTO_REPOSITORY)
    private readonly atendimentos: IAtendimentoRepository,
  ) {}

  async execute(pedido: PedidoDeCompromisso): Promise<ResultadoMarcar> {
    const agora = pedido.agora ?? new Date();

    // O motivo viaja: "essa ja passou" e "nao entendi a hora" pedem frases
    // diferentes, e dizer a errada e o defeito de 08/10.
    const motivo = motivoDoInstante(pedido.quandoIso, DIAS_MAXIMOS, agora);
    if (motivo !== 'OK') return { status: 'HORARIO_INVALIDO', motivo };
    const quando = new Date(pedido.quandoIso);

    const jaTem = await this.compromissos.contarMarcados(pedido.dono, agora);
    if (jaTem >= TETO_DE_MARCADOS) {
      return { status: 'TETO_ATINGIDO', teto: TETO_DE_MARCADOS };
    }

    let comQuem: ComQuem;
    if (pedido.comQuemResolvido) {
      comQuem = pedido.comQuemResolvido;
    } else {
      const resolucao = await resolverComQuem(
        pedido.comQuem,
        this.buscas(pedido.vendedoraCodigoErp),
      );
      if (resolucao.status === 'AMBIGUO') {
        return { status: 'AMBIGUO', nomes: resolucao.nomes };
      }
      comQuem = resolucao.comQuem;
    }

    // O toque so e agendado se ainda estiver no futuro: compromisso daqui a
    // dez minutos nao ganha aviso de quinze minutos antes. E a mesma guarda
    // do `agendar-contato-vendedora`.
    const toque = new Date(quando.getTime() - MINUTOS_TOQUE * 60_000);
    const notificarEm = toque.getTime() > agora.getTime() ? toque : null;

    // Cobranca so onde ha a quem perguntar como foi — a MESMA pergunta que o
    // `remarcar` faz, agora pela mesma funcao.
    const temComQuem = temComQuemParaCobrar(comQuem);
    const cobranca = new Date(quando.getTime() + MINUTOS_COBRANCA * 60_000);
    let cobrarEm = temComQuem ? cobranca : null;
    // O toque DO COMPROMISSO. Vira nulo no caminho do cliente, porque la quem
    // avisa e a interacao LEMBRETE do atendimento — ver o bloco abaixo.
    let tocarEm = notificarEm;
    let atendimentoId: string | null = null;

    // ====================================================================
    // O CLIENTE PASSA PELO ATENDIMENTO, e o caminho e o de producao.
    //
    // E de la que saem o toque, a cobranca do relato e a linha do tempo — e e
    // a interacao COBRANCA que o canal interno fecha quando ela responde
    // "falei com ela". Nada disso se refaz aqui.
    // ====================================================================
    if (comQuem.tipo === 'CLIENTE' && pedido.vendedoraId) {
      const emCurso = await this.atendimentos.buscarAbertoPorCliente(comQuem.id);
      if (emCurso && emCurso.vendedoraId !== pedido.vendedoraId) {
        return { status: 'ATENDIMENTO_DE_OUTRA_PESSOA', cliente: comQuem.nome };
      }

      const atendimento =
        emCurso ??
        (await this.atendimentos.abrir({
          clienteId: comQuem.id,
          vendedoraId: pedido.vendedoraId,
        }));
      atendimentoId = atendimento.id;

      // `reagendar` MOVE a pendencia em vez de criar outra: marcar duas vezes
      // o mesmo cliente corrige o horario, nao gera dois lembretes.
      if (notificarEm) {
        await this.atendimentos.reagendar(
          atendimentoId,
          'LEMBRETE',
          notificarEm,
          quando,
        );
      }
      await this.atendimentos.reagendar(
        atendimentoId,
        'COBRANCA',
        cobranca,
        quando,
      );

      await this.atendimentos.criarInteracao({
        atendimentoId,
        tipo: 'NOTA',
        ocorridoEm: new Date(),
        status: 'CONCLUIDA',
        relato: this.notaDeQuemMarcou(pedido.quemMarcou, quando),
      });

      // Com atendimento, a cobranca e a DELE — e o CHECK do banco recusaria a
      // linha com as duas.
      cobrarEm = null;

      // ==================================================================
      // E O TOQUE TAMBEM E O DELE, pela mesma razao.
      //
      // O aviso de quinze minutos antes de um contato com cliente e a
      // interacao LEMBRETE que acabou de ser reagendada acima, e que o
      // `DispararPendenciasUseCase` manda desde agosto. Gravar `notificar_em`
      // aqui poria o relogio da agenda a mandar um SEGUNDO aviso no mesmo
      // minuto, sobre a mesma pessoa: duas mensagens dizendo a mesma coisa.
      //
      // Ao contrario da cobranca, esta nao tem CHECK no banco para segurar:
      // a regra vive aqui, e e por isso que ela esta escrita.
      // ==================================================================
      tocarEm = null;

      // ==================================================================
      // E O COMPROMISSO TAMBEM NAO DUPLICA.
      //
      // O `reagendar` ja garante isso do lado das interacoes. Sem esta busca,
      // "marca a Rosangela amanha as 15h" dito duas vezes deixaria DUAS linhas
      // na agenda, com horarios diferentes, e a agenda que a gerente le
      // mostraria as duas.
      //
      // SO NO CAMINHO DO CLIENTE, que e de onde a regra vem. Dois
      // compromissos iguais com um FORNECEDOR sao dois compromissos, como dois
      // lembretes iguais sao dois lembretes.
      // ==================================================================
      const jaMarcado =
        await this.compromissos.buscarAbertoDoAtendimento(atendimentoId);
      if (jaMarcado) {
        // A LINHA INTEIRA, e nao so a hora: "na verdade e so um telefonema,
        // deixa 16h" muda tipo, assunto e lugar na mesma frase. Sem isto a
        // resposta abaixo confirmaria o que nao foi gravado.
        const dados = {
          tipo: pedido.tipo,
          assunto: pedido.assunto?.trim() || null,
          lugar: this.lugarFinal(pedido.lugar, comQuem),
        };
        const movido = await this.compromissos.remarcar(
          jaMarcado.id,
          pedido.dono,
          quando,
          tocarEm,
          null,
          dados,
        );
        // `false` = a linha deixou de estar aberta entre a busca e a escrita
        // (alguem cancelou no meio). Confirmar "remarcado" ali seria falar de
        // uma linha que nao existe: cai para o `marcar` abaixo, que e o que
        // ela pediu.
        if (movido) {
          this.logger.log(
            `Compromisso ${jaMarcado.id} remarcado no mesmo atendimento.`,
          );
          return {
            status: 'MARCADO',
            compromisso: {
              id: jaMarcado.id,
              quando,
              comQuem,
              estado: 'MARCADO',
              ...dados,
            },
          };
        }
      }
    }

    const compromisso = await this.compromissos.marcar({
      dono: pedido.dono,
      canal: pedido.canal,
      tipo: pedido.tipo,
      quando,
      comQuem,
      assunto: pedido.assunto?.trim() || null,
      lugar: this.lugarFinal(pedido.lugar, comQuem),
      notificarEm: tocarEm,
      cobrarEm,
      atendimentoId,
      criadoPor: pedido.criadoPor ?? null,
    });

    this.logger.log(
      `Compromisso ${compromisso.id} marcado (${pedido.tipo}, com ${comQuem.tipo}).`,
    );
    return { status: 'MARCADO', compromisso };
  }

  /**
   * Compromisso que o ADM marcou e compromisso que ela marcou contam historias
   * diferentes, e daqui a um mes ninguem lembra qual foi qual.
   */
  private notaDeQuemMarcou(
    quem: 'VENDEDORA' | 'GESTAO' | undefined,
    quando: Date,
  ): string {
    const hora = quando.toLocaleString('pt-BR');
    return quem === 'GESTAO'
      ? `Contato agendado pela gestão para ${hora}.`
      : `Contato agendado pela própria vendedora para ${hora}.`;
  }

  /** O que ela disse ganha do cadastro — ela esta vendo algo que ele nao sabe. */
  private lugarFinal(dela: string | null | undefined, comQuem: ComQuem) {
    const dito = dela?.trim();
    if (dito) return dito;
    return comQuem.tipo === 'FORNECEDOR' ? comQuem.lugar : null;
  }

  /**
   * As tres buscas, com o recorte DELA fechado por closure — nenhuma delas
   * aceita "de quem", pela mesma razao do repositorio.
   */
  private buscas(codigoErp: string | null): BuscasParaResolver {
    return {
      clientesDaCarteira: async (nome) => {
        if (!codigoErp) return [];
        const achados = await this.clientes.buscarNaCarteiraPorNome(
          codigoErp,
          nome,
          MAXIMO_HOMONIMOS,
        );
        return achados
          .filter((c) => !!c.id)
          .map((c) => ({ id: c.id as string, nome: c.nome }));
      },

      leadsDela: async (nome) => {
        if (!codigoErp) return [];
        // Sem busca por nome no repositorio: carrega os ABERTOS dela e compara
        // em memoria — sao poucos, e e o mesmo caminho que os lembretes usam
        // para "o lembrete da Faby".
        const abertos = await this.leads.listarPorVendedora(
          codigoErp,
          MAXIMO_LEADS,
          true,
        );
        return abertos
          .filter((l) => pareceCom(l.nome, nome) || pareceCom(l.apelido, nome))
          .map((l) => ({ id: l.id, nome: l.nome ?? l.apelido ?? nome }));
      },

      fornecedores: async (nome) => {
        // `ativo: true` e o filtro que faz o inativo NAO EXISTIR para o
        // resolvedor — recusar contaria que ele existe.
        const achados = await this.fornecedores.listar({
          busca: nome,
          ativo: true,
        });
        // O MESMO TETO DO CLIENTE, e aqui ele e mais necessario: o
        // fornecedor e da casa inteira e a busca e `ILIKE %nome%`, entao
        // "ouro" varre o cadastro. Sem corte, a lista de homonimos caia
        // inteira dentro de uma mensagem de WhatsApp. O corte NAO muda a
        // decisao, so a frase: dois ja param na ambiguidade.
        return achados.slice(0, MAXIMO_HOMONIMOS).map((f) => ({
          id: f.id as string,
          nome: f.nome,
          lugar: enderecoDoFornecedor(f),
        }));
      },
    };
  }
}
