import { Inject, Injectable } from '@nestjs/common';
import { COMPROMISSOS_REPOSITORY } from '../domain/ports/injection-tokens';
import type {
  CompromissoDeVendedora,
  CompromissoNaAgenda,
  ComQuem,
  DonoDoCompromisso,
  ICompromissosRepository,
  TipoCompromisso,
} from '../domain/ports/repositories/compromissos-repository.port';

/**
 * Os tres recortes que as duas agentes aceitam. Identico ao
 * `PeriodoAgendaLlm` de proposito, e declarado aqui para este modulo nao
 * precisar conhecer o de agentes — este nao importa aquele, nunca.
 */
export type PeriodoAgenda = 'HOJE' | 'AMANHA' | 'SEMANA';

/**
 * A janela de cada periodo, no fuso do servidor (TZ=America/Sao_Paulo).
 *
 * HOJE comeca AGORA, e nao a meia-noite: perguntar "como esta minha agenda
 * hoje" as tres da tarde e perguntar o que ainda vem, nao o que ja passou.
 * SEMANA sao os proximos sete dias corridos, e nao "esta semana ate domingo",
 * porque na sexta-feira o util e o que vem pela frente.
 *
 * E a MESMA conta que a agenda de atendimento fazia desde setembro — ela
 * mudou de arquivo, nao de significado.
 */
export function janelaDoPeriodo(
  periodo: PeriodoAgenda,
  agora: Date,
): { de: Date; ate: Date } {
  const fimDoDia = (d: Date) => {
    const f = new Date(d);
    f.setHours(23, 59, 59, 999);
    return f;
  };

  if (periodo === 'HOJE') {
    return { de: agora, ate: fimDoDia(agora) };
  }

  if (periodo === 'AMANHA') {
    const amanha = new Date(agora);
    amanha.setDate(amanha.getDate() + 1);
    amanha.setHours(0, 0, 0, 0);
    return { de: amanha, ate: fimDoDia(amanha) };
  }

  const seteDias = new Date(agora);
  seteDias.setDate(seteDias.getDate() + 7);
  return { de: agora, ate: fimDoDia(seteDias) };
}

/** O tipo como gente fala. O enum e do banco; a frase e dela. */
const ROTULOS: Record<TipoCompromisso, string> = {
  VISITA: 'visita',
  TELEFONEMA: 'telefonema',
  REUNIAO: 'reunião',
  ENTREGA: 'entrega',
  FEIRA: 'feira',
};

export function rotuloDoTipo(tipo: TipoCompromisso): string {
  return ROTULOS[tipo] ?? String(tipo).toLowerCase();
}

/**
 * O nome de com quem e, ou nada.
 *
 * `NINGUEM` devolve `undefined` e nao uma frase: "feira em Sao Paulo" nao tem
 * com quem, e escrever "com ninguem" faria a agente dizer isso em voz alta.
 */
export function nomeNaAgenda(comQuem: ComQuem): string | undefined {
  return comQuem.tipo === 'NINGUEM' ? undefined : comQuem.nome || undefined;
}

/**
 * ===========================================================================
 * A AGENDA, LIDA — e UMA SO por pessoa.
 *
 * Substitui o `ConsultarAgendaVendedoraUseCase`, que lia `combinado_em` nas
 * interacoes do atendimento. Aquela leitura nao era errada; ela era PARCIAL —
 * so alcancava compromisso com cliente, porque `atendimentos.cliente_id` e NOT
 * NULL. Visita a fornecedor e telefonema para lead nao tinham onde morar, e por
 * isso a agenda tinha 2.112 interacoes e ZERO combinados.
 *
 * DOIS LEITORES, UM ESCOPO CADA, e nenhum deles aceita "de quem" de fora:
 *
 *   - `daPessoa` recebe o DONO, que vem da identidade resolvida na entrada do
 *     canal, e o entrega ao repositorio, que o poe no WHERE. Nao existe
 *     parametro de pessoa — entao nenhuma frase alcanca a agenda de outra.
 *   - `daEquipe` e a leitura da gestao: `null` e a loja inteira e a lista e a
 *     equipe da gerente, a mesma convencao do `recorteDeVendedoras`. O recorte
 *     continua vindo de onde ja vinha; aqui nao se decide permissao nenhuma.
 *
 * E LEMBRETE PESSOAL NAO APARECE AQUI, nem por engano: nao e filtro, e
 * ausencia de caminho. Este caso de uso conhece um repositorio so, o de
 * compromissos, e lembrete mora em outra tabela, com outro dono e outra
 * pergunta ("isso e so dela").
 * ===========================================================================
 */
@Injectable()
export class ConsultarCompromissosUseCase {
  constructor(
    @Inject(COMPROMISSOS_REPOSITORY)
    private readonly compromissos: ICompromissosRepository,
  ) {}

  /** A agenda DELA, no periodo, do mais proximo para o mais distante. */
  daPessoa(
    dono: DonoDoCompromisso,
    periodo: PeriodoAgenda,
    agora: Date = new Date(),
  ): Promise<CompromissoNaAgenda[]> {
    const { de, ate } = janelaDoPeriodo(periodo, agora);
    return this.compromissos.listarDoDono(dono, de, ate);
  }

  /** A da equipe. `ids` nulo e a loja inteira; `[]` nao alcanca ninguem. */
  daEquipe(
    ids: string[] | null,
    periodo: PeriodoAgenda,
    agora: Date = new Date(),
  ): Promise<CompromissoDeVendedora[]> {
    const { de, ate } = janelaDoPeriodo(periodo, agora);
    return this.compromissos.listarDeVendedoras(ids, de, ate);
  }
}
