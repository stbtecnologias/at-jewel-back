import { Inject, Injectable, Logger } from '@nestjs/common';
import { ATENDIMENTO_REPOSITORY } from '../../atendimentos/domain/ports/injection-tokens';
import type { IAtendimentoRepository } from '../../atendimentos/domain/ports/repositories/atendimento-repository.port';
import {
  interpretarInstante,
  motivoDoInstante,
  quandoEmPalavras,
  type MotivoDoInstante,
} from '../../../shared/tempo/instante';
import { temComQuemParaCobrar } from '../domain/com-quem';
import { COMPROMISSOS_REPOSITORY } from '../domain/ports/injection-tokens';
import type {
  CompromissoNaAgenda,
  DonoDoCompromisso,
  ICompromissosRepository,
} from '../domain/ports/repositories/compromissos-repository.port';
import { nomeNaAgenda, rotuloDoTipo } from './consultar-compromissos.use-case';
import {
  MINUTOS_COBRANCA,
  MINUTOS_TOQUE,
} from './marcar-compromisso.use-case';

/** O mesmo teto de dias do marcar. */
const DIAS_MAXIMOS = 180;

export type ResolucaoCompromisso =
  | { status: 'ACHOU'; compromisso: CompromissoNaAgenda }
  | { status: 'AMBIGUO'; opcoes: CompromissoNaAgenda[] }
  | { status: 'NAO_ENCONTRADO'; marcados: CompromissoNaAgenda[] };

/**
 * ===========================================================================
 * REMARCAR E CANCELAR COMPROMISSO — 08/12/2026.
 *
 * Molde: `LembretesService`. O que muda, e e o que este arquivo existe para
 * fazer certo:
 *
 * 1. REMARCAR MOVE, nao cria outro. O `remarcar` do repositorio tem o dono no
 *    WHERE e devolve `false` quando a linha nao e dela ou nao esta mais
 *    aberta.
 *
 * 2. O TOQUE ANDA COM O COMPROMISSO. Mover a hora e deixar o `notificar_em`
 *    para tras faria ela receber "lembrando da sua visita" quinze minutos
 *    antes de um horario que nao existe mais.
 *
 * 3. E QUANDO HA ATENDIMENTO ATRAS, as pendencias DELE andam junto. O
 *    compromisso de cliente delega ao atendimento desde agosto: o lembrete e a
 *    cobranca que ela recebe sao interacoes de la. Mover so a linha da agenda
 *    deixaria o aviso velho vivo — o defeito seria ela avisada na hora errada
 *    por um compromisso que o painel mostra certo.
 *
 * A BUSCA OLHA SO O QUE AINDA VEM: remarcar o que ja passou nao e remarcar, e
 * marcar outro sem dizer.
 * ===========================================================================
 */
@Injectable()
export class CompromissosService {
  private readonly logger = new Logger(CompromissosService.name);

  constructor(
    @Inject(COMPROMISSOS_REPOSITORY)
    private readonly repo: ICompromissosRepository,
    @Inject(ATENDIMENTO_REPOSITORY)
    private readonly atendimentos: IAtendimentoRepository,
  ) {}

  /** Tudo o que ela tem marcado daqui para a frente, na ordem da agenda. */
  marcados(dono: DonoDoCompromisso, agora: Date): Promise<CompromissoNaAgenda[]> {
    const ate = new Date(agora.getTime() + DIAS_MAXIMOS * 24 * 60 * 60_000);
    return this.repo.listarDoDono(dono, agora, ate);
  }

  /**
   * Acha o compromisso que ela quis dizer. Dois jeitos, os dois de gente: a
   * POSICAO na lista ("cancela o segundo") e o TEXTO ("o da Rosangela", "a
   * visita na Safira").
   *
   * NUNCA ESCOLHE NO EMPATE — a mesma regra do resolvedor de com quem e do de
   * lembretes: cancelar o compromisso errado e pior do que perguntar.
   */
  async resolver(
    dono: DonoDoCompromisso,
    qual: string,
    agora: Date,
  ): Promise<ResolucaoCompromisso> {
    const marcados = await this.marcados(dono, agora);
    if (marcados.length === 0) return { status: 'NAO_ENCONTRADO', marcados };

    const posicao = posicaoDe(qual);
    if (posicao !== null) {
      const alvo = marcados[posicao - 1];
      return alvo
        ? { status: 'ACHOU', compromisso: alvo }
        : { status: 'NAO_ENCONTRADO', marcados };
    }

    const alvo = normalizar(qual);
    if (!alvo) return { status: 'NAO_ENCONTRADO', marcados };

    // O que se procura e o que ela VE na lista: com quem, o tipo, o assunto e
    // o lugar. Procurar so no nome deixaria "a feira de São Paulo" sem
    // resposta, porque feira nao tem com quem.
    const casa = (c: CompromissoNaAgenda) =>
      normalizar(
        [nomeNaAgenda(c.comQuem), rotuloDoTipo(c.tipo), c.assunto, c.lugar]
          .filter(Boolean)
          .join(' '),
      ).includes(alvo);

    const achados = marcados.filter(casa);
    if (achados.length === 1) return { status: 'ACHOU', compromisso: achados[0] };
    if (achados.length > 1) return { status: 'AMBIGUO', opcoes: achados };
    return { status: 'NAO_ENCONTRADO', marcados };
  }

  /**
   * As duas ferramentas prontas para o `chatComFerramentas`.
   *
   * O DONO ENTRA POR CLOSURE, como em todas as outras: nao existe campo "de
   * quem", entao nao ha o que o modelo preencha errado.
   *
   * As frases sao montadas AQUI, no servidor: o veredito vem primeiro, para a
   * agente nao anunciar sucesso sobre um resultado negativo.
   */
  handlers(dono: DonoDoCompromisso, agora: Date = new Date()) {
    const lista = (itens: CompromissoNaAgenda[]) =>
      itens.map((c, i) => `${i + 1}. ${linhaDe(c, agora)}`).join(' | ');

    const naoAchei = (r: ResolucaoCompromisso, verbo: string): string => {
      if (r.status === 'AMBIGUO') {
        return (
          `NÃO ${verbo} — mais de um compromisso casa com o que ela disse: ` +
          `${lista(r.opcoes)}. Pergunte qual, citando os dois.`
        );
      }
      const marcados = r.status === 'NAO_ENCONTRADO' ? r.marcados : [];
      return marcados.length === 0
        ? `NÃO ${verbo} — ela não tem nada marcado daqui para a frente. Diga isso.`
        : `NÃO ${verbo} — não achei esse compromisso. O que ela tem marcado: ` +
            `${lista(marcados)}. Pergunte qual é.`;
    };

    return {
      remarcarCompromisso: async ({
        qual,
        quandoIso,
      }: {
        qual: string;
        quandoIso: string;
      }) => {
        // A HORA E CONFERIDA ANTES DE RESOLVER, como no `guardar` do lembrete:
        // a regra aplicada num caminho e esquecida no vizinho e a forma de
        // erro que a auditoria de 30/09 achou quatro vezes.
        const motivo = motivoDoInstante(quandoIso, DIAS_MAXIMOS, agora);
        if (motivo !== 'OK') return { mensagem: naoServe(motivo) };
        const quando = interpretarInstante(quandoIso, DIAS_MAXIMOS)!;

        const r = await this.resolver(dono, qual, agora);
        if (r.status !== 'ACHOU') {
          return { mensagem: naoAchei(r, 'REMARQUEI') };
        }
        const alvo = r.compromisso;

        const toque = new Date(quando.getTime() - MINUTOS_TOQUE * 60_000);
        const notificarEm = toque.getTime() > agora.getTime() ? toque : null;
        const cobranca = new Date(quando.getTime() + MINUTOS_COBRANCA * 60_000);
        // COM ATENDIMENTO ATRAS, OS DOIS AVISOS SAO OS DELE: o toque e a
        // interacao LEMBRETE e a cobranca e a interacao COBRANCA, as duas
        // reagendadas logo abaixo. Gravar as colunas proprias aqui faria o
        // relogio da agenda mandar cada mensagem uma segunda vez, no mesmo
        // minuto — e o CHECK do banco ja recusa a linha com as duas
        // cobrancas.
        const temComQuem = temComQuemParaCobrar(alvo.comQuem);
        const tocarEm = alvo.atendimentoId ? null : notificarEm;
        const cobrarEm =
          alvo.atendimentoId || !temComQuem ? null : cobranca;

        const ok = await this.repo.remarcar(
          alvo.id,
          dono,
          quando,
          tocarEm,
          cobrarEm,
        );
        if (!ok) {
          return {
            mensagem: 'NÃO REMARQUEI — esse compromisso não está mais aberto.',
          };
        }

        // AS PENDENCIAS DO ATENDIMENTO ANDAM JUNTO. O `reagendar` move a que
        // existe em vez de criar outra, que e exatamente o que se quer.
        if (alvo.atendimentoId) {
          if (notificarEm) {
            await this.atendimentos.reagendar(
              alvo.atendimentoId,
              'LEMBRETE',
              notificarEm,
              quando,
            );
          }
          await this.atendimentos.reagendar(
            alvo.atendimentoId,
            'COBRANCA',
            cobranca,
            quando,
          );
        }

        this.logger.log(`Compromisso ${alvo.id} remarcado.`);
        return {
          mensagem:
            `Remarcado: ${linhaDe({ ...alvo, quando }, agora)} — ` +
            `era ${quandoEmPalavras(alvo.quando, agora)}.`,
        };
      },

      cancelarCompromisso: async ({ qual }: { qual: string }) => {
        const r = await this.resolver(dono, qual, agora);
        if (r.status !== 'ACHOU') {
          return { mensagem: naoAchei(r, 'CANCELEI') };
        }
        const alvo = r.compromisso;

        const ok = await this.repo.cancelar(alvo.id, dono);
        if (!ok) {
          return {
            mensagem: 'NÃO CANCELEI — esse compromisso não está mais aberto.',
          };
        }

        // ================================================================
        // E O AVISO DO ATENDIMENTO NAO PODE SOBREVIVER AO CANCELAMENTO.
        //
        // Sem isto ela receberia "lembrando do seu contato com a Rosangela"
        // quinze minutos antes de um compromisso que ela mesma cancelou — e
        // depois "como foi?" uma hora depois.
        //
        // EXPIRADA, e nao CONCLUIDA: nada foi feito. Nao ha 'CANCELADA' no
        // enum da interacao, e acrescentar uma exigiria migracao numa coluna
        // que oito caminhos leem.
        // ================================================================
        if (alvo.atendimentoId) {
          for (const tipo of ['LEMBRETE', 'COBRANCA'] as const) {
            const pendente = await this.atendimentos.ultimaInteracao(
              alvo.atendimentoId,
              tipo,
            );
            if (pendente?.status === 'PENDENTE') {
              await this.atendimentos.atualizarStatusInteracao(
                pendente.id,
                'EXPIRADA',
              );
            }
          }
        }

        this.logger.log(`Compromisso ${alvo.id} cancelado.`);
        return { mensagem: `Cancelado: ${linhaDe(alvo, agora)}.` };
      },
    };
  }
}

/** Por que a nova hora nao serve — uma frase por motivo, como no lembrete. */
function naoServe(motivo: MotivoDoInstante): string {
  switch (motivo) {
    case 'PASSADO':
      return (
        'NÃO REMARQUEI — esse horário já passou. Diga isso a ela, e NÃO ' +
        'pergunte para quando é: ela já disse.'
      );
    case 'DISTANTE':
      return (
        'NÃO REMARQUEI — passa de seis meses daqui. Diga isso a ela e ' +
        'confirme o ANO, porque pode ter saído errado.'
      );
    default:
      return (
        'NÃO REMARQUEI — não entendi a data e a hora. Pergunte para quando ' +
        'é, sem escolher você.'
      );
  }
}

/** Uma linha de lista, igual a que ela ouve na agenda. */
function linhaDe(c: CompromissoNaAgenda, agora: Date): string {
  const quem = nomeNaAgenda(c.comQuem);
  const lugar = c.lugar ? `, ${c.lugar}` : '';
  return (
    `${rotuloDoTipo(c.tipo)}${quem ? ` com ${quem}` : ''} ` +
    `${quandoEmPalavras(c.quando, agora)}${lugar}`
  );
}

/** "2", "o 2", "segundo" nao — so numero, como no `esquecer_combinado`. */
function posicaoDe(qual: string): number | null {
  const limpo = qual.trim();
  return /^\d{1,2}$/.test(limpo) ? Number(limpo) : null;
}

/** Sem acento, sem caixa — o mesmo normalizador do resolvedor de nomes. */
function normalizar(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}
