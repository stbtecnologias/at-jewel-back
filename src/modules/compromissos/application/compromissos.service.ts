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

/**
 * O COMPROMISSO COM O DONO DELE — e com o nome de quem e a agenda, quando nao
 * e a de quem fala.
 *
 * A gestao alcanca a agenda das vendedoras desde 10/12/2026, e a escrita do
 * repositorio confere o dono: sem carregar o dono DA LINHA ate aqui, cancelar
 * o compromisso da Camila chamaria o `cancelar` com o login da gestora e
 * levaria `false` — "nao esta mais aberto" para um compromisso que esta.
 *
 * `deQuem` e o nome da vendedora, e serve a duas coisas: entra na FRASE ("na
 * agenda da Camila"), porque mexer na agenda de outra pessoa sem dizer o nome
 * e a gestora achando que mexeu na dela; e entra no TEXTO BUSCAVEL, porque e
 * por ele que ela aponta o compromisso ("cancela o da Camila").
 */
export interface AlvoDaAgenda extends CompromissoNaAgenda {
  dono: DonoDoCompromisso;
  deQuem: string | null;
}

export type ResolucaoCompromisso =
  | { status: 'ACHOU'; compromisso: AlvoDaAgenda }
  | { status: 'AMBIGUO'; opcoes: AlvoDaAgenda[] }
  | { status: 'NAO_ENCONTRADO'; marcados: AlvoDaAgenda[] };

/**
 * AS AGENDAS QUE ESTA CONVERSA ALCANCA ALEM DA PROPRIA.
 *
 * AUSENTE NO CANAL DA VENDEDORA, e e assim que ela continua alcancando so a
 * dela: por ausencia de caminho, e nao por uma regra que o prompt obedece.
 *
 * O ALCANCE NAO SE DECIDE AQUI. Quem o passa e o canal da gestao, com a mesma
 * regra da LEITURA (`alcanceDaAgenda`): a gestao alcanca todas as vendedoras,
 * a gerente de vendas as da equipe dela. Duas regras para a mesma pergunta
 * divergiriam na primeira mudanca.
 */
export interface OutrasAgendas {
  /** `null` = todas as vendedoras; `[]` = nenhuma; lista = essas. */
  alcance: string[] | null;
  /** Manda o aviso para a vendedora. `false` quando nao saiu. */
  avisar?: (vendedoraId: string, texto: string) => Promise<boolean>;
}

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
  /**
   * TUDO O QUE ESTA CONVERSA ALCANCA, NUMA LISTA SO, em ordem de hora.
   *
   * UMA LISTA, E NAO DUAS, e a peca: a gestora aponta por POSICAO ("cancela o
   * 2"), e duas listas numeradas fariam o 2 significar dois compromissos
   * diferentes. O errado seria cancelado sem ninguem notar.
   *
   * A DELA VEM PRIMEIRO NO EMPATE DE ID: quem e vendedora E tem login aparece
   * nas duas consultas, e a linha e a mesma — entao a repetida sai.
   */
  private async candidatos(
    dono: DonoDoCompromisso,
    agora: Date,
    outras?: OutrasAgendas,
  ): Promise<AlvoDaAgenda[]> {
    const dela: AlvoDaAgenda[] = (await this.marcados(dono, agora)).map((c) => ({
      ...c,
      dono,
      deQuem: null,
    }));
    if (!outras) return dela;

    const ate = new Date(agora.getTime() + DIAS_MAXIMOS * 24 * 60 * 60_000);
    const delas = await this.repo.listarDeVendedoras(
      outras.alcance,
      agora,
      ate,
    );
    const vistos = new Set(dela.map((c) => c.id));
    const outrosAlvos: AlvoDaAgenda[] = delas
      .filter((c) => !vistos.has(c.id))
      .map((c) => ({
        ...c,
        dono: { tipo: 'VENDEDORA' as const, id: c.vendedoraId },
        deQuem: c.vendedoraNome,
      }));

    return [...dela, ...outrosAlvos].sort(
      (a, b) => a.quando.getTime() - b.quando.getTime(),
    );
  }

  async resolver(
    dono: DonoDoCompromisso,
    qual: string,
    agora: Date,
    outras?: OutrasAgendas,
  ): Promise<ResolucaoCompromisso> {
    const marcados = await this.candidatos(dono, agora, outras);
    if (marcados.length === 0) return { status: 'NAO_ENCONTRADO', marcados };

    const posicao = posicaoDe(qual);
    if (posicao !== null) {
      const alvo = marcados[posicao - 1];
      return alvo
        ? { status: 'ACHOU', compromisso: alvo }
        : { status: 'NAO_ENCONTRADO', marcados };
    }

    // =====================================================================
    // CASA POR PALAVRA, E VENCE QUEM CASA MAIS — 10/12/2026.
    //
    // Era um `includes` da frase inteira, e por isso so casava quem falasse
    // UMA palavra: "Rosangela". Em 10/12 ele pediu "cancela a visita da
    // Camila" e ouviu "a ferramenta nao casou com o compromisso", com a lista
    // certa logo abaixo — "a visita da camila" nao existe dentro de "cliente
    // de teste visita na loja camila". E ninguem fala uma palavra so depois de
    // ler uma lista que traz nome e tipo.
    //
    // PONTO POR PISTA, e a maior pontuacao ganha: "visita" + "camila" vale 2
    // na linha dela e 0 na da Keyciane. No EMPATE a lista volta em vez de a
    // ferramenta escolher — a regra que nao muda, porque cancelar o
    // compromisso errado e pior do que perguntar.
    //
    // E O QUE SE PROCURA e o que ela VE na lista: com quem, o tipo, o
    // assunto, o lugar e — quando a agenda nao e dela — o nome da vendedora.
    // Procurar so no nome deixaria "a feira de São Paulo" sem resposta,
    // porque feira nao tem com quem.
    // =====================================================================
    const pistas = pistasDe(qual);
    if (pistas.length === 0) return { status: 'NAO_ENCONTRADO', marcados };

    const textoDe = (c: AlvoDaAgenda) =>
      normalizar(
        [
          nomeNaAgenda(c.comQuem),
          rotuloDoTipo(c.tipo),
          c.assunto,
          c.lugar,
          c.deQuem,
        ]
          .filter(Boolean)
          .join(' '),
      );

    const pontuados = marcados
      .map((c) => {
        const texto = textoDe(c);
        return { c, pontos: pistas.filter((x) => texto.includes(x)).length };
      })
      .filter((x) => x.pontos > 0);

    if (pontuados.length === 0) return { status: 'NAO_ENCONTRADO', marcados };

    const melhor = Math.max(...pontuados.map((x) => x.pontos));
    const achados = pontuados
      .filter((x) => x.pontos === melhor)
      .map((x) => x.c);

    return achados.length === 1
      ? { status: 'ACHOU', compromisso: achados[0] }
      : { status: 'AMBIGUO', opcoes: achados };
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
  /**
   * O AVISO PARA A VENDEDORA, quando a agenda mexida e dela.
   *
   * ELA RECEBEU O AVISO QUANDO FOI MARCADO — e sem este ela liga para a
   * cliente de qualquer jeito, ou aparece numa visita que nao existe mais.
   *
   * E AVISO QUE NAO SAI E DITO A QUEM PEDIU, com todas as letras: a mesma
   * regra do agendamento pela gestao. Silencio aqui faria a gestora encerrar
   * o assunto achando que a vendedora sabe.
   */
  private async avisarADona(
    alvo: AlvoDaAgenda,
    texto: string,
    outras?: OutrasAgendas,
  ): Promise<string> {
    if (!alvo.deQuem || alvo.dono.tipo !== 'VENDEDORA' || !outras?.avisar) {
      return '';
    }
    const foi = await outras.avisar(alvo.dono.id, texto);
    return foi
      ? ` A ${alvo.deQuem} foi avisada.`
      : ` MAS A ${alvo.deQuem} NÃO FOI AVISADA — o aviso não saiu. ` +
          `Diga isso com todas as letras: alguém precisa avisar por fora.`;
  }

  handlers(
    dono: DonoDoCompromisso,
    agora: Date = new Date(),
    outras?: OutrasAgendas,
  ) {
    const lista = (itens: AlvoDaAgenda[]) =>
      itens
        .map((c, i) => `${i + 1}. ${linhaDe(c, agora)}${naAgendaDe(c)}`)
        .join(' | ');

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

        const r = await this.resolver(dono, qual, agora, outras);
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

        // O DONO DA LINHA, e nao o de quem fala — ver `AlvoDaAgenda`.
        const ok = await this.repo.remarcar(
          alvo.id,
          alvo.dono,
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
        const avisoRemarcado = await this.avisarADona(
          alvo,
          `A gestão remarcou: ${linhaDe({ ...alvo, quando }, agora)} — era ` +
            `${quandoEmPalavras(alvo.quando, agora)}.`,
          outras,
        );
        return {
          mensagem:
            `Remarcado${naAgendaDe(alvo)}: ${linhaDe({ ...alvo, quando }, agora)} — ` +
            `era ${quandoEmPalavras(alvo.quando, agora)}.${avisoRemarcado}`,
        };
      },

      cancelarCompromisso: async ({ qual }: { qual: string }) => {
        const r = await this.resolver(dono, qual, agora, outras);
        if (r.status !== 'ACHOU') {
          return { mensagem: naoAchei(r, 'CANCELEI') };
        }
        const alvo = r.compromisso;

        // O DONO DA LINHA, e nao o de quem fala — ver `AlvoDaAgenda`.
        const ok = await this.repo.cancelar(alvo.id, alvo.dono);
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
        const avisoCancelado = await this.avisarADona(
          alvo,
          `A gestão cancelou: ${linhaDe(alvo, agora)}.`,
          outras,
        );
        return {
          mensagem:
            `Cancelado${naAgendaDe(alvo)}: ${linhaDe(alvo, agora)}.` +
            avisoCancelado,
        };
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
/** " na agenda da Camila" — vazio quando a agenda e de quem fala. */
function naAgendaDe(alvo: AlvoDaAgenda): string {
  return alvo.deQuem ? ` na agenda da ${alvo.deQuem}` : '';
}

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
/**
 * PALAVRAS QUE NAO APONTAM NADA — artigo, preposicao e o nome da propria
 * coisa ("compromisso", "agenda").
 *
 * Sem esta lista, "o da Camila" daria ponto a toda linha que tenha "da"
 * dentro de alguma palavra — "Daniele", por exemplo. O corte por tamanho
 * (menos de 3 letras) pega o resto.
 */
const LIGACAO = new Set([
  'a',
  'o',
  'as',
  'os',
  'um',
  'uma',
  'de',
  'da',
  'do',
  'das',
  'dos',
  'no',
  'na',
  'nos',
  'nas',
  'ao',
  'aos',
  'com',
  'para',
  'pra',
  'por',
  'em',
  'que',
  'esse',
  'essa',
  'este',
  'esta',
  'aquele',
  'aquela',
  'meu',
  'minha',
  'seu',
  'sua',
  'compromisso',
  'compromissos',
  'agenda',
  'agendamento',
]);

/** As palavras do que ela disse que de fato apontam algo. */
function pistasDe(qual: string): string[] {
  return [...new Set(normalizar(qual).split(' '))].filter(
    (p) => p.length >= 3 && !LIGACAO.has(p),
  );
}

function normalizar(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}
