import { Inject, Injectable, Logger } from '@nestjs/common';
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
import { resolverComQuem, type BuscasParaResolver } from '../domain/com-quem';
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
 */
export const TETO_DE_MARCADOS = 50;

/** Quantos homonimos a busca de carteira carrega antes de desistir. */
const MAXIMO_HOMONIMOS = 5;

/** Quantos leads dela entram na comparacao por nome. */
const MAXIMO_LEADS = 50;

export type ResultadoMarcar =
  | { status: 'MARCADO'; compromisso: Compromisso }
  | { status: 'AMBIGUO'; nomes: string[] }
  | { status: 'HORARIO_INVALIDO'; motivo: MotivoDoInstante }
  | { status: 'TETO_ATINGIDO'; teto: number };

export interface PedidoDeCompromisso {
  dono: DonoDoCompromisso;
  canal: CanalDoCompromisso;
  /** Sem ele nao ha carteira nem leads — so fornecedor e texto. */
  vendedoraCodigoErp: string | null;
  tipo: TipoCompromisso;
  quandoIso: string;
  comQuem?: string | null;
  assunto?: string | null;
  lugar?: string | null;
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
 * O que esta aqui e a regra; o COM QUEM e resolvido no `com-quem.ts` e a
 * delegacao ao atendimento (quando ha cliente) entra em seguida, no proprio
 * caso de uso, porque e a mesma decisao: quem tem atendimento nao ganha
 * `cobrarEm` proprio.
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
  ) {}

  async execute(pedido: PedidoDeCompromisso): Promise<ResultadoMarcar> {
    const agora = pedido.agora ?? new Date();

    // O motivo viaja: "essa ja passou" e "nao entendi a hora" pedem frases
    // diferentes, e dizer a errada e o defeito de 08/10.
    const motivo = motivoDoInstante(pedido.quandoIso, DIAS_MAXIMOS, agora);
    if (motivo !== 'OK') return { status: 'HORARIO_INVALIDO', motivo };
    const quando = new Date(pedido.quandoIso);

    const jaTem = await this.compromissos.contarMarcados(pedido.dono);
    if (jaTem >= TETO_DE_MARCADOS) {
      return { status: 'TETO_ATINGIDO', teto: TETO_DE_MARCADOS };
    }

    const resolucao = await resolverComQuem(
      pedido.comQuem,
      this.buscas(pedido.vendedoraCodigoErp),
    );
    if (resolucao.status === 'AMBIGUO') {
      return { status: 'AMBIGUO', nomes: resolucao.nomes };
    }
    const { comQuem } = resolucao;

    // O toque so e agendado se ainda estiver no futuro: compromisso daqui a
    // dez minutos nao ganha aviso de quinze minutos antes. E a mesma guarda
    // do `agendar-contato-vendedora`.
    const toque = new Date(quando.getTime() - MINUTOS_TOQUE * 60_000);
    const notificarEm = toque.getTime() > agora.getTime() ? toque : null;

    // Cobranca so onde ha a quem perguntar como foi.
    const temComQuem =
      comQuem.tipo === 'CLIENTE' ||
      comQuem.tipo === 'LEAD' ||
      comQuem.tipo === 'FORNECEDOR';
    const cobrarEm = temComQuem
      ? new Date(quando.getTime() + MINUTOS_COBRANCA * 60_000)
      : null;

    const compromisso = await this.compromissos.marcar({
      dono: pedido.dono,
      canal: pedido.canal,
      tipo: pedido.tipo,
      quando,
      comQuem,
      assunto: pedido.assunto?.trim() || null,
      lugar: this.lugarFinal(pedido.lugar, comQuem),
      notificarEm,
      cobrarEm,
      atendimentoId: null,
      criadoPor: pedido.criadoPor ?? null,
    });

    this.logger.log(
      `Compromisso ${compromisso.id} marcado (${pedido.tipo}, com ${comQuem.tipo}).`,
    );
    return { status: 'MARCADO', compromisso };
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
        return achados.map((f) => ({
          id: f.id as string,
          nome: f.nome,
          lugar: enderecoDoFornecedor(f),
        }));
      },
    };
  }
}
