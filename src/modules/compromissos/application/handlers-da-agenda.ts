import type {
  AgendarContatoHandler,
  ConsultarAgendaHandler,
} from '../../agentes/domain/ports/llm-client.port';
import { formatarQuando } from '../../../shared/tempo/instante';
import { tipoDoCompromisso } from '../domain/tipo-do-compromisso';
import type {
  CanalDoCompromisso,
  DonoDoCompromisso,
} from '../domain/ports/repositories/compromissos-repository.port';
import type {
  CompromissosService,
  OutrasAgendas,
} from './compromissos.service';
import {
  nomeNaAgenda,
  rotuloDoTipo,
  type ConsultarCompromissosUseCase,
} from './consultar-compromissos.use-case';
import type { MarcarCompromissoUseCase } from './marcar-compromisso.use-case';

/**
 * ===========================================================================
 * AS QUATRO FERRAMENTAS DA AGENDA, PARA QUALQUER DONO — 10/12/2026.
 *
 * `consultar_agenda` e `agendar_contato` moravam dentro do
 * `FerramentasVendedoraService`, com `vendedoraId` e `codigoErp` por closure;
 * `remarcar` e `cancelar` ja saiam do `CompromissosService`. Quando a agenda
 * passou a existir para quem NAO VENDE, o canal da Anastasia precisou das
 * mesmas quatro — e duas copias das mesmas frases divergem, exatamente como o
 * cabecalho do `ferramentas-vendedora` ja registra sobre outra duplicacao.
 *
 * POR QUE UMA FUNCAO, E NAO UM METODO DO `CompromissosService`: aquele servico
 * e construido POSICIONALMENTE por mais de dez specs, e ganhar duas
 * dependencias obrigaria a reordenar todos eles sem nada em troca. A funcao
 * recebe o que precisa de quem ja tem.
 *
 * O DONO ENTRA POR CLOSURE, como em todas as outras ferramentas da casa: nao
 * existe campo "de quem", entao nao ha o que o modelo preencha errado.
 *
 * O CONTEXTO E O QUE MUDA ENTRE OS CANAIS:
 *
 *   canal                -> por onde o toque volta (ver `paraOndeMandar`)
 *   vendedoraId          -> o gancho do atendimento, no caminho do cliente
 *   vendedoraCodigoErp   -> sem ele nao ha carteira nem leads, so fornecedor
 *                           e texto. Quem nao vende nao tem carteira.
 * ===========================================================================
 */
export interface DependenciasDaAgenda {
  marcar: MarcarCompromissoUseCase;
  agenda: ConsultarCompromissosUseCase;
  compromissos: CompromissosService;
}

export interface ContextoDaAgenda {
  canal: CanalDoCompromisso;
  vendedoraId?: string | null;
  vendedoraCodigoErp?: string | null;
  quemMarcou?: 'VENDEDORA' | 'GESTAO';
  /**
   * AS AGENDAS QUE ESTE CANAL ALCANCA ALEM DA PROPRIA — 10/12/2026.
   *
   * Ausente no canal da Helena, e e assim que a vendedora continua remarcando
   * e cancelando so o dela. No canal da gestao vem com o MESMO alcance da
   * leitura (`alcanceDaAgendaDe`), mais o aviso para a dona da agenda.
   */
  outrasAgendas?: OutrasAgendas;
}

export function handlersDaAgenda(
  deps: DependenciasDaAgenda,
  dono: DonoDoCompromisso,
  ctx: ContextoDaAgenda,
) {
  const consultarAgenda: ConsultarAgendaHandler = async ({ periodo }) => {
    // O DONO E QUEM FALA, e vem da identidade resolvida na entrada do canal. A
    // consulta nao tem parametro de pessoa: nenhuma frase alcanca outra
    // agenda. E o chapeu nao importa na leitura — ver `donoNoWhere`.
    const compromissos = await deps.agenda.daPessoa(dono, periodo);
    return {
      compromissos: compromissos.map((c) => ({
        tipo: rotuloDoTipo(c.tipo),
        comQuem: nomeNaAgenda(c.comQuem),
        quando: formatarQuando(c.quando),
        lugar: c.lugar ?? undefined,
        assunto: c.assunto ?? undefined,
        ocasiao: c.ocasiao ?? undefined,
      })),
    };
  };

  const agendarContato: AgendarContatoHandler = async ({
    tipo,
    quandoIso,
    comQuem,
    assunto,
    lugar,
  }) => {
    const r = await deps.marcar.execute({
      dono,
      canal: ctx.canal,
      vendedoraCodigoErp: ctx.vendedoraCodigoErp ?? null,
      vendedoraId: ctx.vendedoraId ?? null,
      tipo: tipoDoCompromisso(tipo),
      quandoIso,
      comQuem,
      assunto,
      lugar,
      quemMarcou: ctx.quemMarcou,
    });

    // A frase de volta e montada AQUI, no servidor: ela carrega nome e
    // horario, que sao exatamente o que o modelo inventaria.
    switch (r.status) {
      case 'MARCADO': {
        const quem = nomeNaAgenda(r.compromisso.comQuem);
        return {
          status: 'AGENDADO' as const,
          mensagem:
            `Marcado: ${rotuloDoTipo(r.compromisso.tipo)}` +
            `${quem ? ` com ${quem}` : ''} ` +
            `em ${formatarQuando(r.compromisso.quando)}` +
            `${r.compromisso.lugar ? `, ${r.compromisso.lugar}` : ''}. ` +
            `Te lembro perto da hora.`,
        };
      }
      case 'AMBIGUO':
        return {
          status: 'CLIENTE_AMBIGUO' as const,
          mensagem:
            `Tem mais de um com esse nome: ${r.nomes.join(', ')}. ` +
            `Pergunte qual é antes de marcar.`,
        };
      case 'ATENDIMENTO_DE_OUTRA_PESSOA':
        return {
          status: 'ATENDIMENTO_DE_OUTRA_PESSOA' as const,
          mensagem:
            `${r.cliente} já tem um atendimento em andamento que não é dela. ` +
            'Diga que a administração precisa resolver isso antes.',
        };
      case 'TETO_ATINGIDO':
        return {
          status: 'TETO_ATINGIDO' as const,
          mensagem:
            `Ela já tem ${r.teto} compromissos marcados, que é o limite. ` +
            // NAO MANDE CONCLUIR: nao existe ferramenta que conclua um
            // compromisso, e a vendedora nao presta conta de
            // compromisso — ela relata a VENDA. O que ela pode fazer
            // e cancelar ou remarcar, e remarcar e o que ela quer
            // quando o que encheu foi o dia.
            'Diga isso e peça que ela cancele ou remarque algum antes de marcar outro. ' +
            'NÃO diga que marcou.',
        };
      case 'HORARIO_INVALIDO':
        // UMA FRASE POR MOTIVO — a lição de 08/10: "pergunte para
        // quando é" sobre um horário que ela acabou de dizer parece
        // que ninguém leu.
        return {
          status: 'HORARIO_INVALIDO' as const,
          mensagem:
            r.motivo === 'PASSADO'
              ? 'NÃO MARQUEI — esse horário já passou. Diga isso a ela, e NÃO pergunte para quando é: ela já disse.'
              : r.motivo === 'DISTANTE'
                ? 'NÃO MARQUEI — passa de seis meses daqui. Diga isso e confirme o ANO, porque pode ter saído errado.'
                : 'NÃO MARQUEI — não entendi a data e a hora. Pergunte para quando é, sem escolher você.',
        };
    }
  };

  return {
    consultarAgenda,
    agendarContato,
    // Remarcar e cancelar o que ELA marcou. O dono entra por closure no
    // serviço, como nos lembretes: não há campo "de quem".
    // O `agora` fica no padrao do servico; o terceiro argumento e o que
    // abre a agenda das vendedoras para a gestao.
    ...deps.compromissos.handlers(dono, undefined, ctx.outrasAgendas),
  };
}
