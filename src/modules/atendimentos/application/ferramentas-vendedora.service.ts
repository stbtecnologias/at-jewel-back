import { datasDeRecorte } from '../../../shared/tempo/recorte-de-datas';
// OS FORMATADORES VEM DA GESTAO, e nao sao copiados: muda o recorte, nao o
// formato. Exportados de la em 17/11 por este motivo.
import {
  REFERENCIA_ROTULO,
  REFERENCIA_TERMO,
} from '../../../shared/catalogo/vocabulario';
import {
  linhaDaPedra,
  linhaDoMetal,
  linhaDoTipo,
  linhaDoTotalDeJoia,
} from './ferramentas-gestao.service';
import { moeda } from '../../../shared/formato/moeda';
import { TETO_DE_LISTA } from '../../../shared/limites/teto-de-lista';
import { quaisViraramFoto } from './pecas-com-foto';
import {
  recorteDoPedido,
  tituloComRecorte,
} from '../../relatorios/domain/recorte-do-pedido';
import { UltimoRelatorioService } from '../../relatorios/application/ultimo-relatorio.service';
import { EstrategiaDeVendasService } from './estrategia-de-vendas.service';
import {
  linhaDoClienteFiel,
  nivelDaPergunta,
  nivelEmPalavras,
} from '../../../shared/clientes/fidelidade';
import { Inject, Injectable } from '@nestjs/common';
import type {
  AgendarContatoHandler,
  AtualizarLeadHandler,
  ClientesPorEpocaHandler,
  ClientesPorFidelidadeHandler,
  MinhasPecasPorValorHandler,
  ClientesSemComprarHandler,
  ConsultarAgendaHandler,
  ConsultarMetasHandler,
  ConsultarProdutosHandler,
  ConsultarCarteiraAgoraHandler,
  ConsultarMeusLeadsHandler,
  ConsultarVendasHandler,
  MelhoresClientesHandler,
  RegistrarRelatoHandler,
  EstrategiaDeVendasHandler,
  GestaoPorMetalHandler,
  GestaoPorPedraHandler,
  GestaoPorTipoHandler,
} from '../../agentes/domain/ports/llm-client.port';
import { CompromissosService } from '../../compromissos/application/compromissos.service';
import { MarcarCompromissoUseCase } from '../../compromissos/application/marcar-compromisso.use-case';
import { tipoDoCompromisso } from '../../compromissos/domain/tipo-do-compromisso';
import {
  ConsultarCompromissosUseCase,
  nomeNaAgenda,
  rotuloDoTipo,
} from '../../compromissos/application/consultar-compromissos.use-case';
import { ConsultarCarteiraVendedoraUseCase } from './use-cases/consultar-carteira-vendedora.use-case';
import { ConsultarVendasUseCase } from '../../movimentacoes/application/use-cases/consultar-vendas.use-case';
import {
  FAIXA_INVALIDA,
  janelaDaFaixa,
  pecasParaOModelo,
  recorteEmPalavras,
  tabelaDasPecasNaFaixa,
} from './pecas-por-valor';
import { dataDeCorte } from '../../../shared/tempo/recorte-de-datas';
import type { NomeComemorativo } from '../../../shared/tempo/datas-comemorativas';
import { ConsultarDesempenhoVendedoraUseCase } from './use-cases/consultar-desempenho-vendedora.use-case';
import { ConsultarProdutosVendedoraUseCase } from './use-cases/consultar-produtos-vendedora.use-case';
import { ProcessarRelatoVendedoraUseCase } from './use-cases/processar-relato-vendedora.use-case';
import { ConsultarAuditoriaUseCase } from './use-cases/consultar-auditoria.use-case';
import { LEAD_REPOSITORY } from '../../leads/domain/ports/injection-tokens';
import type {
  ILeadRepository,
  Lead,
  StatusLeadVendedora,
} from '../../leads/domain/ports/repositories/lead-repository.port';
import {
  AtualizarStatusLeadUseCase,
  type VinculoDoLead,
} from '../../leads/application/use-cases/atualizar-status-lead.use-case';
import { linhaDoLead } from '../../leads/application/leads-em-lista';
import { linhasDoFunil, rotuloEtapa } from './etapas-em-palavras';
import { formatarQuando } from './ferramentas-gestao.service';

/**
 * Quantos clientes da carteira vem COM NOME — 08/10/2026.
 *
 * Quinze cobre a carteira aberta de uma vendedora com folga (o que esta em
 * curso ao mesmo tempo e pequeno: a Nathalia tinha cinco) e cabe numa
 * mensagem de WhatsApp sem virar parede de texto. Acima disso o despacho DIZ
 * quantos ficaram de fora.
 */
const TETO_CARTEIRA_NOMEADA = 15;

/**
 * QUANTOS CLIENTES CABEM NA CONVERSA DELA — 28/10/2026.
 *
 * ==========================================================================
 * ESTE CORTE NASCEU AGORA, E NASCEU PARA NAO MUDAR NADA.
 *
 * Duas destas leituras — "por epoca" e "melhores" — nunca cortaram: elas
 * devolviam o que a consulta trouxesse, e a consulta trazia vinte por causa
 * do padrao do caso de uso. Ao pedir o teto do arquivo para a TABELA, a
 * mesma lista passaria inteira para a conversa tambem — 156 clientes na
 * maior carteira, uns 5.300 tokens de resultado de ferramenta contra um teto
 * de 1.500 na resposta. O modelo receberia tudo e nao teria como listar.
 *
 * Vinte e o numero que ela ja recebia; o corte agora e DECLARADO em vez de
 * ser efeito do limite da consulta. Quando o teto da conversa for invertido
 * — a lista inteira por padrao —, e aqui que se mexe.
 * ==========================================================================
 */
const CLIENTES_NA_CONVERSA = 20;

/**
 * Uma linha por cliente em atendimento: quem, em que pe, e desde quando.
 *
 * O `aguardandoRelato` entra com destaque porque e o que muda o dia dela —
 * "esperando SEU relato" e a diferenca entre um cliente que esta andando e um
 * que esta parado por causa dela.
 *
 * SEM TELEFONE E SEM VALOR: este e o resumo do funil, nao a ficha. Quem quer
 * contato usa o painel, e quem quer agendar chama `agendar_contato`.
 */
function linhaDoCliente(a: {
  clienteNome: string;
  etapa: string;
  abertoEm: Date;
  aguardandoRelato: boolean;
  proximoContatoEm: Date | null;
}): string {
  const desde = a.abertoEm.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
  });
  const proximo = a.proximoContatoEm
    ? `, contato marcado para ${a.proximoContatoEm.toLocaleDateString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
      })}`
    : '';
  const espera = a.aguardandoRelato ? ' — ESPERANDO SEU RELATO' : '';
  return `${a.clienteNome} (${rotuloEtapa(a.etapa)}, desde ${desde}${proximo})${espera}`;
}

/** A data e a hora de agora, para o carimbo de posição do relatório. */
function agoraPorExtenso(): string {
  return new Date().toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * O `moeda` DAQUI ERA PRIVADO, e saiu em 28/10/2026.
 *
 * ==========================================================================
 * Ele existia por um motivo documentado, e bom: *"a gestão lê agregado, onde
 * o centavo é ruído; a vendedora lê PREÇO DE PEÇA, e ali o centavo é o número
 * que ela vai falar para o cliente"*. Reusar o da gestão aqui tinha
 * transformado **"R$ 7.490,37" em "R$ 7.490"** — pego pelo teste do catálogo
 * em 21/08/2026.
 *
 * O motivo não some: ele VENCEU. Em 27/10 o Lucas estendeu o centavo a todo
 * valor que chega a quem lê, então a razão da vendedora passou a valer para a
 * gestão também — e os dois canais voltam a ter um formatador só. O defeito
 * de 21/08 não pode mais acontecer de lado nenhum.
 * ==========================================================================
 */

/** Handlers do canal da vendedora, prontos para o `chatComFerramentas`. */
export interface FerramentasVendedora {
  consultarAgenda: ConsultarAgendaHandler;
  consultarVendas: ConsultarVendasHandler;
  consultarMetas: ConsultarMetasHandler;
  /** RF38 — o dossie que ela usa para escrever o plano DELA. */
  estrategiaDeVendas: EstrategiaDeVendasHandler;
  consultarProdutos: ConsultarProdutosHandler;
  consultarCarteiraAgora: ConsultarCarteiraAgoraHandler;
  consultarMeusLeads: ConsultarMeusLeadsHandler;
  /** A UNICA escrita dela sobre lead — dar baixa, ou dizer que virou cliente. */
  atualizarLead: AtualizarLeadHandler;
  clientesSemComprar: ClientesSemComprarHandler;
  clientesPorEpoca: ClientesPorEpocaHandler;
  melhoresClientes: MelhoresClientesHandler;
  /** Os Ouro, Prata e Bronze da carteira dela — a mesma regra do painel. */
  clientesPorFidelidade: ClientesPorFidelidadeHandler;
  /** As pecas que ELA vendeu numa faixa de valor. */
  minhasPecasPorValor: MinhasPecasPorValorHandler;
  /**
   * AS QUEBRAS DELA — 17/11/2026.
   *
   * ======================================================================
   * "QUANTAS PEROLAS VENDI?"
   *
   * Pedido do Lucas ao corrigir o roteiro de teste: a vendedora pergunta das
   * PROPRIAS vendas, e so delas. Uma ferramenta por dimensao responde todas
   * as perguntas daquela dimensao, porque a quebra vem inteira — "quantas
   * perolas", "quantos diamantes" e "quantas pedras eu vendi" saem da mesma
   * consulta.
   *
   * NENHUMA DELAS TEM CAMPO "DE QUEM". O escopo sai do contexto, como nos
   * lembretes e no `minhas_pecas_por_valor`: nao ha o que o modelo preencha
   * errado, e o nome que ela digitar e ignorado.
   *
   * A FORMA DA RESPOSTA E A MESMA DA GESTAO, de proposito: muda o recorte,
   * nao o formato. Por isso os tipos sao reusados e os formatadores tambem.
   * ======================================================================
   */
  minhasVendasPorPedra: GestaoPorPedraHandler;
  minhasVendasPorTipo: GestaoPorTipoHandler;
  minhasVendasPorMetal: GestaoPorMetalHandler;
  agendarContato: AgendarContatoHandler;
  /** So existe quando ha mensagem original para extrair — ver `montar`. */
  registrarRelato?: RegistrarRelatoHandler;
}

/** Quem esta falando, e a mensagem dela quando ha relato a extrair. */
export interface ContextoVendedora {
  vendedoraId: string;
  codigoErp: string | null;
  /**
   * A CHAVE DA CONVERSA — RF36 e RF37, 21/10/2026.
   *
   * Liga "a lista que acabou de sair" ao "manda em PDF" que vem depois. Só
   * existe no WhatsApp; no painel a tabela já está na tela. Sem chave, a
   * ferramenta responde igual e não guarda nada.
   */
  chaveDaConversa?: string | null;
  /**
   * A frase ORIGINAL dela, para o extrator de relato.
   *
   * Ausente no painel: relato e coisa de WhatsApp, onde ela responde a uma
   * cobranca. Sem isso, a ferramenta simplesmente nao e oferecida — e o modelo
   * nao tenta registrar relato de uma conversa de tela.
   */
  textoOriginal?: string;
  /** Chamado quando um relato foi mesmo gravado, para quem chama saber. */
  aoRegistrarRelato?: () => void;
  /**
   * Chamado quando a consulta resolveu em UMA peca — RF33, 20/10/2026.
   *
   * O caso de uso nao conhece a sessao do WhatsApp, e nao deve: quem sabe o
   * chat e quem chama. Entao o contexto sobe por aqui, como o relato.
   */
  aoFalarDePeca?: (peca: {
    produtoId: string;
    codigoErp: string;
    rotulo: string;
  }) => void;
}

/**
 * As ferramentas da VENDEDORA, num lugar so — o mesmo motivo do
 * `FerramentasGestaoService`: duas copias divergem, e a divergencia aparece
 * como a mesma pergunta com resposta diferente conforme a porta.
 *
 * ==========================================================================
 * O ESCOPO CONTINUA SENDO AUSENCIA DE CAMINHO.
 *
 * O `vendedoraId` e o `codigoErp` entram por CLOSURE, do contexto passado por
 * quem chama — no WhatsApp vem do telefone resolvido, no painel vem do login.
 * NENHUM handler aceita "de quem" como parametro.
 *
 * E por isso que estas ferramentas sao SEPARADAS das da gestao, e nao as
 * mesmas com um campo opcional: se `consultarAgenda` aceitasse um `vendedora?`,
 * bastaria o modelo preencher esse campo para o escopo cair inteiro.
 * ==========================================================================
 */
/** Leads por resposta. Acima disso a mensagem deixa de ser lida no celular. */
const MAX_LEADS = 10;

/** O status como ela ouve de volta — nunca a constante em caixa alta. */
const EM_PALAVRAS: Record<StatusLeadVendedora, string> = {
  NOVO: 'novo, ainda sem contato',
  EM_CONTATO: 'em contato',
  VIROU_CLIENTE: 'virou cliente',
  NAO_VINGOU: 'não vingou',
};

/**
 * O QUE ACONTECEU COM A PONTE PARA O CADASTRO — e o que nao pode ser omitido.
 *
 * ==========================================================================
 * "ELA DISSE" E "O SISTEMA ACHOU" SAO DOIS FATOS DIFERENTES.
 *
 * `clientes` e espelho do ERP e a sincronizacao demora. Marcar VIROU_CLIENTE
 * hoje e nao achar o cadastro e o caso COMUM, e nao um erro — mas uma
 * resposta que so diz "pronto, virou cliente" faria a vendedora acreditar num
 * vinculo que nao existe, e ninguem descobriria.
 *
 * E a licao do "ja anotei" do ATwpp: o que a ferramenta nao conseguiu fazer
 * tem de aparecer na frase, e nao so no log.
 * ==========================================================================
 */
function rodapeDoVinculo(vinculo: VinculoDoLead, nome: string): string {
  if (vinculo === 'ENCONTRADO') {
    return ` O cadastro de ${nome} foi encontrado no sistema e ficou ligado ao lead.`;
  }
  if (vinculo === 'NAO_ENCONTRADO') {
    return (
      ` ATENÇÃO, e diga isto: ainda NÃO existe cadastro de cliente com o telefone de ${nome}, ` +
      'então a anotação ficou guardada mas o lead não está ligado a nenhum cadastro. ' +
      'Quando o cadastro aparecer no sistema, a ligação pode ser feita. NÃO diga que já está ligado.'
    );
  }
  return '';
}

/**
 * Teto da BUSCA por nome, que e outra coisa do teto da LISTA.
 *
 * A lista tem teto porque a mensagem precisa caber no celular. A busca tem
 * teto so para nao varrer o historico inteiro de quem trabalha ha anos — e ela
 * olha os fechados tambem, por isso o numero e mais folgado. Achar o lead
 * errado por ele ter ficado de fora do corte seria pior que a consulta custar
 * um pouco mais.
 */
const MAX_BUSCA_LEAD = 100;

/** Sem acento, sem caixa, sem espaco sobrando — para comparar nome digitado. */
function normalizar(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}


@Injectable()
export class FerramentasVendedoraService {
  constructor(
    private readonly agenda: ConsultarCompromissosUseCase,
    private readonly desempenho: ConsultarDesempenhoVendedoraUseCase,
    private readonly produtos: ConsultarProdutosVendedoraUseCase,
    private readonly carteira: ConsultarCarteiraVendedoraUseCase,
    private readonly marcar: MarcarCompromissoUseCase,
    private readonly relato: ProcessarRelatoVendedoraUseCase,
    private readonly auditoria: ConsultarAuditoriaUseCase,
    @Inject(LEAD_REPOSITORY)
    private readonly leads: ILeadRepository,
    private readonly atualizarStatusLead: AtualizarStatusLeadUseCase,
    // A FAIXA DE VALOR (13/10) entra no FIM de proposito: posicao nova no
    // meio deslocaria todos os dubles dos specs em silencio.
    private readonly vendas: ConsultarVendasUseCase,
    // RF36/RF37 — guarda a tabela para ela poder virar arquivo. NO FIM.
    private readonly ultimoRelatorio: UltimoRelatorioService,
    // RF38 — o dossie que vira plano de vendas. O MESMO servico da gestao:
    // uma receita, dois canais.
    private readonly estrategia: EstrategiaDeVendasService,
    // A AGENDA: remarcar e cancelar. NO FIM DA LISTA, pela razao de
    // sempre — parametro novo no meio quebra todo teste que constroi este
    // servico a mao.
    private readonly compromissos: CompromissosService,
  ) {}

  /**
   * O nome bate com algum lead encaminhado para ela?
   *
   * Comparacao FROUXA de proposito — ela escreve "Aslan" e o lead pode estar
   * gravado como "Aslan Ferreira". Um conter o outro ja basta: a lista de leads
   * dela e curta, e o preco de um falso positivo aqui e uma frase a mais, nunca
   * o dado de outra pessoa.
   *
   * OLHA O HISTORICO INTEIRO (`apenasAbertos: false`), e nao so a fila. Duas
   * razoes: para AGENDAR, o motivo da recusa vale mesmo para um lead ja
   * resolvido; e para ATUALIZAR, ela precisa poder reabrir um que deu baixa
   * por engano. A fila fechada seria uma porta so de saida.
   */
  private async leadChamado(
    codigoErp: string,
    nome: string,
  ): Promise<Lead | null> {
    const procurado = normalizar(nome);
    if (procurado.length < 3) return null;

    const leads = await this.leads.listarPorVendedora(
      codigoErp,
      MAX_BUSCA_LEAD,
      false,
    );
    return (
      leads.find((l) => {
        const dele = normalizar(l.nome ?? '');
        return (
          dele.length >= 3 &&
          (dele.includes(procurado) || procurado.includes(dele))
        );
      }) ?? null
    );
  }

  montar(ctx: ContextoVendedora): FerramentasVendedora {
    const { vendedoraId, codigoErp } = ctx;

    const ferramentas: FerramentasVendedora = {
      consultarAgenda: async ({ periodo }) => {
        // O DONO E ELA, e vem do telefone resolvido na entrada do canal. A
        // consulta nao tem parametro de pessoa: nenhuma frase alcanca outra
        // agenda. E o chapeu nao importa na leitura — ver `donoNoWhere`.
        const compromissos = await this.agenda.daPessoa(
          { tipo: 'VENDEDORA', id: vendedoraId },
          periodo,
        );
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
      },

      /**
       * "Como esta minha carteira" — 21/09/2026.
       *
       * O RECORTE E "AGORA", E NAO UM DIA. A etapa sai da view e e sempre o
       * estado atual; perguntar por dia obrigaria a dizer "dos 8 abertos na
       * segunda, 3 estao concluidos hoje", que e verdade e ninguem entende
       * numa mensagem. "O que esta comigo agora" e a pergunta que o dado
       * responde sem nota de rodape.
       *
       * O `vendedoraId` vai no FILTRO, e nao numa escolha depois: o SQL ja
       * volta so com a linha dela. Nao existe caminho por onde a carteira de
       * outra pessoa chegue ate aqui.
       */
      /**
       * "Quais leads me mandaram" — 21/09/2026.
       *
       * ====================================================================
       * ANTES DISSO, O LEAD SO EXISTIA NA MENSAGEM QUE ELA RECEBEU.
       *
       * Encaminhar nao cria atendimento (decisao de 03/09), entao a Elena nao
       * tinha onde ver o que chegou: o nome, o que a pessoa procura e o
       * telefone viviam numa unica mensagem de WhatsApp. O Lucas levantou o
       * caso em 21/09 — apagar a conversa, trocar de aparelho ou perder o
       * numero significava perder o lead, e no banco ele consta encaminhado.
       *
       * O FILTRO E O CODIGO DELA, por closure. Nao existe parametro de "de
       * quem": nenhuma frase alcanca o lead de uma colega.
       * ====================================================================
       */
      consultarMeusLeads: async () => {
        // SEM CODIGO NAO HA FILTRO, e lista vazia mentiria dizendo "nao tem
        // lead" quando a verdade e "nao da para saber". Ver a migracao 55.
        if (!codigoErp) return { status: 'SEM_CODIGO', linhas: [], total: 0 };

        // SO O QUE AINDA ESTA COM ELA (o padrao de `listarPorVendedora`).
        // Antes da migracao 60 vinha tudo o que ela ja tinha recebido desde
        // sempre, e o teto de 10 escondia isso por acidente — ver a migracao.
        const achados = await this.leads.listarPorVendedora(
          codigoErp,
          MAX_LEADS + 1,
        );
        const mostrar = achados.slice(0, MAX_LEADS);
        return {
          status: 'OK',
          linhas: mostrar.map((l) => linhaDoLead(l, true)),
          total: achados.length,
        };
      },

      /**
       * A BAIXA NO LEAD — 22/09/2026. A unica ESCRITA dela sobre lead.
       *
       * ====================================================================
       * A FRASE E MONTADA AQUI, NO SERVIDOR, e com o VEREDITO NA FRENTE.
       *
       * Mesma regra do `agendarContato`, e pelo mesmo motivo historico: o
       * modelo ja anunciou sucesso por cima de um tool_result que dizia o
       * contrario. Comecar por "Anotei" ou "NAO ANOTEI" nao deixa espaco.
       *
       * E O CASO DELICADO E O VINCULO: quando ela diz que o lead comprou e o
       * cadastro ainda nao existe no ERP, a mensagem PRECISA dizer isso. Um
       * "pronto, virou cliente" ali seria a mentira educada do ATwpp de novo.
       * ====================================================================
       */
      atualizarLead: async ({ lead, status, observacao }) => {
        if (!codigoErp) {
          return {
            status: 'SEM_CODIGO',
            mensagem:
              'NÃO ANOTEI. O cadastro dela está sem código de vendedora, então não dá ' +
              'para saber quais leads são dela. Diga isso e peça para ela falar com a gestão.',
          };
        }

        const achado = await this.leadChamado(codigoErp, lead);
        if (!achado) {
          return {
            status: 'NAO_ACHEI',
            mensagem:
              'NÃO ANOTEI. Não encontrei esse lead entre os que foram encaminhados para ela. ' +
              'Peça o nome como está na lista, sem sugerir que ele exista em outro lugar.',
          };
        }

        const r = await this.atualizarStatusLead.execute({
          leadId: achado.id,
          vendedoraCodigo: codigoErp,
          status,
          observacao,
        });

        // NAO_E_DELA e NAO_ENCONTRADO viram a MESMA frase de nome errado: o
        // `leadChamado` ja so procura entre os dela, entao chegar aqui e
        // corrida entre requisicoes — e dizer "esse é de outra" entregaria que
        // ele existe. Mesma regra do resto do canal dela.
        if (r.status !== 'ATUALIZADO') {
          return {
            status: 'NAO_ACHEI',
            mensagem:
              'NÃO ANOTEI. Não encontrei esse lead entre os que foram encaminhados para ela.',
          };
        }

        const nome = r.lead.nome ?? 'o lead';
        return {
          status: 'ATUALIZADO',
          mensagem: `Anotei: ${nome} agora está como "${EM_PALAVRAS[status]}".${
            observacao ? ' A observação dela foi guardada junto.' : ''
          }${rodapeDoVinculo(r.vinculo, nome)}`,
        };
      },

      consultarCarteiraAgora: async () => {
        // ================================================================
        // O RESUMO **E** A LISTA — 08/10/2026, de um teste em PRODUCAO.
        //
        // A Nathalia perguntou a Helena "quem sao as clientes em
        // negociacao?" e ouviu: "o sistema so me da o numero — sao 5 (...)
        // o melhor caminho e voce olhar direto no seu funil". A agente
        // estava certa sobre a ferramenta, que chamava apenas o `resumo`
        // (agregado) — mas o dado existia a UM METODO de distancia.
        //
        // O custo nao aparecia como erro: a propria agente acabara de dizer
        // que aqueles cinco eram "o foco mais imediato", e a conversa
        // terminou mandando a vendedora para OUTRA TELA.
        //
        // DUAS CONSULTAS, DE PROPOSITO: o resumo traz a distribuicao por
        // etapa, que a lista paginada nao da; a lista traz os nomes. Uma so
        // responderia metade da pergunta.
        // ================================================================
        const [r, lista] = await Promise.all([
          this.auditoria.resumo({ apenasAbertos: true, vendedoraId }),
          this.auditoria.listar({
            apenasAbertos: true,
            vendedoraId,
            limit: TETO_CARTEIRA_NOMEADA,
          }),
        ]);
        const minha = r.vendedoras[0];
        if (!minha) {
          return { total: 0, linhas: [], aguardandoRelato: 0, clientes: [] };
        }
        return {
          total: minha.total,
          linhas: linhasDoFunil(minha.porEtapa),
          aguardandoRelato: minha.aguardandoRelato,
          clientes: lista.itens.map(linhaDoCliente),
          // O TETO SE ANUNCIA: cinco de trinta parecem os trinta.
          ...(lista.total > lista.itens.length
            ? { clientesOcultos: lista.total - lista.itens.length }
            : {}),
        };
      },

      consultarVendas: async ({ periodo, de, ate }) => {
        // O PERIODO LIVRE, como na gestao — 28/09/2026. Ela perguntou "e no
        // ano?" e ouviu que so havia hoje, semana e mes. Era limitacao da
        // ferramenta: o use case responde por ANO e por datas soltas desde
        // 25/09.
        const datas = datasDeRecorte(de, ate);
        const v = datas
          ? await this.desempenho.vendasEntre(vendedoraId, datas.de, datas.ate)
          : await this.desempenho.vendas(vendedoraId, periodo ?? 'MES');

        if (v.quantidade === 0) {
          return { resumo: 'nenhuma venda concluída nesse período' };
        }
        // ================================================================
        // "EM RECEITA" ERA A PALAVRA ERRADA PARA O NUMERO CERTO —
        // 18/11/2026.
        //
        // O campo se chama `receita` por heranca, mas desde hoje de
        // manha ele carrega a VENDA LIMPA: o `ConsultarDesempenho`
        // aplica `vendaLimpa` nos dois metodos. Receita e o liquido, e
        // e outro numero — para a Bianca de 01 a 18/11, R$ 368.624,80
        // contra os R$ 381.150,80 daqui.
        //
        // A FRASE E A MESMA DA ANASTASIA, palavra por palavra (ver
        // `gestaoVendas`): dois canais com a mesma frase para o mesmo
        // numero nao tem como divergir na leitura de quem ouve.
        // ================================================================
        return {
          resumo:
            `${v.quantidade} ${v.quantidade === 1 ? 'venda' : 'vendas'}, ` +
            `${moeda(v.receita)}, ticket médio ${moeda(v.ticketMedio)}`,
        };
      },

      // ====================================================================
      // "MONTE UMA ESTRATÉGIA DE VENDA PARA MIM" — RF38, 22/10/2026.
      //
      // SEM PARÂMETRO, e é isso que mantém o escopo: o plano é o DELA porque
      // não há onde dizer de quem. A gestão tem a versão com nome, e é outra
      // ferramenta, em outro canal — a assimetria de sempre.
      //
      // O dossiê vem pronto do serviço, inteiro: quem escreve o plano é a
      // agente, e o texto dela precisa das seções, não de uma lista picada.
      // ====================================================================
      estrategiaDeVendas: async () => ({
        texto: await this.estrategia.montar(vendedoraId, 'você', codigoErp),
      }),

      consultarMetas: async () => {
        const metas = await this.desempenho.metas(vendedoraId);
        return {
          metas: metas.map((m) => ({
            linha: m.batida
              ? `${m.descricao}: alvo ${moeda(m.alvo)}, já batida — realizado ${moeda(m.realizado)} (${m.percentual}%)`
              : `${m.descricao}: alvo ${moeda(m.alvo)}, realizado ${moeda(m.realizado)} (${m.percentual}%), faltam ${moeda(m.restante)} até ${m.prazo.toLocaleDateString('pt-BR')}`,
          })),
        };
      },

      consultarProdutos: async ({
        busca,
        incluirSemEstoque,
        categoria,
        precoDe,
        precoAte,
        aPartirDe,
        comFoto,
        soComFoto,
      }) => {
        const achados = await this.produtos.execute(busca, {
          incluirSemEstoque,
          categoria,
          precoDe,
          precoAte,
          aPartirDe,
          comFoto,
          soComFoto,
        });
        // A CONVERSA FALOU DESTA PECA — RF33, 20/10/2026. Quem chama registra
        // o contexto; e por ele que a pergunta de destino da proxima foto sabe
        // qual peca oferecer, em vez de pedir o codigo.
        if (achados.pecaUnica) ctx.aoFalarDePeca?.(achados.pecaUnica);

        // ================================================================
        // A TABELA E A LISTA INTEIRA, E NAO A PAGINA — 04/12/2026.
        //
        // Ate aqui ela guardava `achados.produtos`, os dez da conversa, e o
        // preco eram dois: o PDF saia com dez linhas, e a "lista inteira por
        // padrao" (28/10) nunca tinha o que mandar — a conta e
        // `guardadas - mostradas`, e dez menos dez e zero. O print de 04/12
        // mostrou o sintoma: "(1 a 10 de 28) ... Faltam 18. Quer que eu
        // mande a continuacao?".
        //
        // O `?? achados.produtos` nao e zelo: o caminho da PECA UNICA nao
        // monta lista, e guardar vazio apagaria a tabela anterior — o "manda
        // em PDF" seguinte responderia que nao ha nada.
        // ================================================================
        // A TABELA FICA GUARDADA, para virar PDF ou planilha — RF36/RF37.
        //
        // O texto que o modelo recebe nao muda; o que muda e que a MESMA
        // consulta deixa pronta a versao tabular. Vale aqui pelo mesmo
        // motivo que vale na gestao, e foi pedido assim: "tanto a gestao com
        // a Anastasia como a Helena".
        // ================================================================
        this.ultimoRelatorio.guardar(
          ctx.chaveDaConversa,
          {
            titulo: busca?.trim() ? `Peças — ${busca.trim()}` : 'Peças',
            posicao: `Posição em ${agoraPorExtenso()}`,
            colunas: [
              { chave: 'codigo', titulo: REFERENCIA_ROTULO, peso: 1.1, mono: true },
              { chave: 'descricao', titulo: 'Descrição', peso: 3.25 },
              { chave: 'categoria', titulo: 'Categoria', peso: 1.2 },
              { chave: 'saldo', titulo: 'Saldo', peso: 1 },
              {
                // O CENTAVO PEDIU MAIS LARGURA — 28/10/2026. Com 1.2 sobravam
                // 58pt e o maior valor pede 76,8: o preço sairia a 6pt ao lado
                // de vizinhos de 8. E aqui ele é o número que ela fala para o
                // cliente. Os 0,35 saem da descrição.
                chave: 'valor',
                titulo: 'Valor',
                peso: 1.55,
                alinhamento: 'direita',
                mono: true,
              },
            ],
            linhas: (achados.paraTabela ?? achados.produtos).map((p) => ({
              codigo: p.codigo ?? '—',
              descricao: p.descricao,
              categoria: `${p.categoria} / ${p.familia}`,
              // DISPONIVEL, E NAO QUANTOS: a mesma regra da linha de texto, e
              // pelo mesmo motivo — o numero nao chega ate aqui.
              saldo: p.disponivel ? 'Disponível' : 'Indisponível',
              valor: moeda(p.precoVenda),
            })),
            exibindo:
              achados.total > (achados.paraTabela ?? achados.produtos).length
                ? {
                    mostradas: (achados.paraTabela ?? achados.produtos).length,
                    total: achados.total,
                  }
                : undefined,
            nota: 'Valores unitários de tabela. Saldo conforme o ERP na última sincronização.',
            // ==============================================================
            // AS QUE VÃO COMO IMAGEM SAEM DA LISTA DE TEXTO — 04/12/2026.
            //
            // Ver `quaisViraramFoto`: quem marca é quem BAIXOU a foto. O PDF
            // e a planilha leem esta mesma tabela e levam as 28.
            // ==============================================================
            foraDaLista: quaisViraramFoto(
              achados.paraTabela ?? achados.produtos,
              achados.fotos,
            ),
          },
          {
            // A LISTA DESTA FERRAMENTA NÃO APARECE NA CONVERSA —
            // 04/12/2026, o mesmo caminho do `vendas_detalhadas` (17/11).
            //
            // A descrição manda o modelo NÃO listar: as linhas que ele
            // recebe são contexto, e a lista sai do nosso código. Sem esta
            // marca o portão da entrega descontaria essas linhas como "já
            // vistas", e uma lista de dez ou menos não sairia nunca.
            listaNaoAparece: true,
          },
        );

        return {
          total: achados.total,
          semEstoque: achados.semEstoque,
          incluiuSemEstoque: achados.incluiuSemEstoque,
          categoria: achados.categoria,
          foraDaCategoria: achados.foraDaCategoria,
          faixa: achados.faixa,
          pulados: achados.pulados,
          fotos: achados.fotos,
          tinhamFoto: achados.tinhamFoto,
          soComFoto: achados.soComFoto,
          naoConferidas: achados.naoConferidas,
          produtos: achados.produtos.map((p) => ({
            // DISPONIVEL, E NAO QUANTOS — 25/09/2026. Ver
            // `ProdutoParaVendedora`: o numero nao chega ate aqui.
            linha:
              `${p.descricao} (${p.categoria} / ${p.familia})` +
              `${p.codigo ? ` — ${REFERENCIA_TERMO} ${p.codigo}` : ''}: ` +
              `${p.disponivel ? 'disponível' : 'indisponível'}, ` +
              `${moeda(p.precoVenda)}`,
          })),
        };
      },

      clientesSemComprar: async ({
        meses,
        dias,
        desde: desdeTexto,
        aPartirDe,
      }) => {
        // A FRASE VIRA DATA AQUI, e nao no SQL — 01/10/2026. "Ha 45 dias",
        // "desde julho" e "ha 6 meses" sao a mesma pergunta com tres roupas.
        //
        // O `aPartirDe` chegou em 05/10 pelo canal da GESTAO, e vale aqui pelo
        // mesmo motivo: a carteira de uma vendedora tambem passa de vinte, e
        // ela tambem precisa alcancar o resto da propria lista.
        // ================================================================
        // O ARQUIVO LEVA A LISTA INTEIRA — 28/10/2026.
        //
        // A gestão ganhou isto em 27/10 e ESTE CANAL NÃO. Medido na maior
        // carteira da casa: a Helena recebia 20 de 127, a Anastasia 127 de
        // 127 — a mesma consulta, dois tetos. Decisão do Lucas: *"isso de
        // todas as consultas, tanto Helena como Anastasia"*.
        //
        // Duas consultas em paralelo, como as da gestão: a da conversa
        // respeita a página pedida, a do arquivo começa do princípio.
        // ================================================================
        const desde = dataDeCorte({ meses, dias, desde: desdeTexto });

        // ================================================================
        // A LISTA E A CARTEIRA; A MEDIDA E A DELA — 02/12/2026.
        //
        // Aqui o canal NAO vira "quem comprou comigo": "quem nao comprou"
        // sairia vazio por definicao. O que muda e a data — a ultima compra
        // COM ELA, e nao a do cliente. A gestao ve a data real, e e de
        // proposito: ela precisa saber que o cliente comprou com outra.
        //
        // SEM CODIGO NO ERP NAO HA CARTEIRA, e aqui a lista E a carteira.
        // A guarda fica, ao contrario do `melhores_clientes`, que passou a
        // sair da venda.
        // ================================================================
        if (!codigoErp) {
          return { clientes: [], total: 0, aPartirDe: 0 };
        }
        const escopo = {
          tipo: 'CARTEIRA_POR_MIM',
          vendedoraCodigoErp: codigoErp,
          vendedoraId,
        } as const;
        const [pagina, paraOArquivo] = await Promise.all([
          this.carteira.semComprar(escopo, desde, aPartirDe),
          this.carteira.semComprar(escopo, desde, 0, TETO_DE_LISTA),
        ]);
        const { clientes, total, deslocamento } = pagina;

        this.ultimoRelatorio.guardar(ctx.chaveDaConversa, {
          titulo: tituloComRecorte(
            'Clientes sem comprar',
            recorteDoPedido({ meses }),
          ),
          posicao: `Posição em ${agoraPorExtenso()}`,
          colunas: [
            { chave: 'cliente', titulo: 'Cliente', peso: 3 },
            { chave: 'ultima', titulo: 'Última compra', peso: 1.2, mono: true },
            {
              chave: 'compras',
              titulo: 'Compras',
              peso: 1,
              alinhamento: 'direita',
              mono: true,
            },
          ],
          linhas: paraOArquivo.clientes.map((c) => ({
            cliente: c.nome,
            ultima: c.ultimaCompra
              ? c.ultimaCompra.toLocaleDateString('pt-BR')
              : 'nunca comprou',
            compras: String(c.quantidade),
          })),
          exibindo:
            total > paraOArquivo.clientes.length
              ? { mostradas: paraOArquivo.clientes.length, total }
              : undefined,
        });
        return {
          clientes: clientes.map((c) => ({
            // "NO TOTAL" ERA O NUMERO QUE A GESTAO PROIBIU, e "nunca
            // comprou" virou mentira: o cliente pode ter comprado com
            // outra vendedora. As duas frases passam a dizer COM VOCE —
            // decisao do Lucas (D12), por ser verdadeira sem esconder nada
            // que ela nao possa deduzir sozinha.
            linha: c.ultimaCompra
              ? `${c.nome} — última compra em ${c.ultimaCompra.toLocaleDateString('pt-BR')}, ${c.quantidade} ${c.quantidade === 1 ? 'compra' : 'compras'} com você`
              : `${c.nome} — nunca comprou com você`,
          })),
          total,
          aPartirDe: deslocamento ?? 0,
        };
      },

      /**
       * "Quem mais compra em outubro?", "quem compra no Dia das Maes?"
       *
       * A LINHA DIZ EM QUANTOS ANOS a pessoa repetiu, e nao so o total: tres
       * compras em tres dezembros e habito; tres no mesmo dezembro e uma
       * tarde de compras. Sem essa coluna a agente apresentaria as duas como
       * a mesma coisa.
       */
      clientesPorEpoca: async ({ mes, dataComemorativa }) => {
        // O ARQUIVO LEVA A LISTA INTEIRA — 28/10/2026, igual à gestão.
        // Aqui basta UMA consulta: esta leitura não pagina, então a página
        // da conversa é um corte em memória sobre a mesma lista.
        // A EPOCA E PERGUNTA DE DESEMPENHO, entao segue a venda — 02/12/2026.
        // "Quem mais compra em outubro" virou "quem mais compra COMIGO em
        // outubro": a mesma regra do `melhores_clientes`, e nao a excecao do
        // `sem_comprar`.
        const { clientes, total } = await this.carteira.porEpoca(
          { tipo: 'VENDI_EU', vendedoraId },
          {
            mes,
            dataComemorativa: dataComemorativa as NomeComemorativo | undefined,
          },
          TETO_DE_LISTA,
        );

        this.ultimoRelatorio.guardar(ctx.chaveDaConversa, {
          titulo: tituloComRecorte(
            'Clientes por época',
            recorteDoPedido({ mes, dataComemorativa }),
          ),
          posicao: `Posição em ${agoraPorExtenso()}`,
          colunas: [
            { chave: 'cliente', titulo: 'Cliente', peso: 2.85 },
            {
              chave: 'compras',
              titulo: 'Compras',
              peso: 1,
              alinhamento: 'direita',
              mono: true,
            },
            {
              chave: 'anos',
              titulo: 'Anos',
              peso: 0.8,
              alinhamento: 'direita',
              mono: true,
            },
            {
              chave: 'valor',
              titulo: 'Valor',
              peso: 1.35,
              alinhamento: 'direita',
              mono: true,
            },
            { chave: 'ultima', titulo: 'Última compra', peso: 1.2, mono: true },
          ],
          linhas: clientes.map((c) => ({
            cliente: c.nome,
            compras: String(c.quantidade),
            anos: String(c.anos),
            valor: moeda(c.valorTotal),
            ultima: c.ultimaCompra
              ? c.ultimaCompra.toLocaleDateString('pt-BR')
              : '—',
          })),
          exibindo:
            total > clientes.length
              ? { mostradas: clientes.length, total }
              : undefined,
        });
        return {
          clientes: clientes.slice(0, CLIENTES_NA_CONVERSA).map((c) => ({
            linha:
              `${c.nome} — ${c.quantidade} ${c.quantidade === 1 ? 'compra' : 'compras'}` +
              `${c.anos > 1 ? ` em ${c.anos} anos diferentes` : ' (num ano só)'}` +
              `, ${moeda(c.valorTotal)}` +
              `${c.ultimaCompra ? `, a última em ${c.ultimaCompra.toLocaleDateString('pt-BR')}` : ''}`,
          })),
          total,
        };
      },

      melhoresClientes: async ({ categoria, ultimosMeses, de, ate }) => {
        // ================================================================
        // QUEM COMPROU COM ELA, E O VALOR QUE ELA FEZ — 02/12/2026.
        //
        // Ate aqui a lista saia da CARTEIRA e o valor somava a venda de
        // todas. A gestao pediu o contrario, e o efeito e maior do que o
        // pedido: a Keyciane vendeu para 231 clientes e a carteira dela tem
        // 156; a Daniele Reis vendeu R$ 1,15 milhao com a carteira vazia, e
        // ouvia que nao tinha cliente nenhum.
        //
        // NAO HA CAMPO "DE QUEM": o uuid vem por closure, como nos
        // lembretes. O nome que o modelo escrever e ignorado.
        // ================================================================
        //
        // O PERIODO FECHADO — a gestao ja tinha, este canal nao. Sem ele
        // "quem sao meus melhores clientes ESTE ANO" cai numa janela
        // deslizante, e a soma nunca fecha com o `consultar_vendas`.
        const datas = datasDeRecorte(de, ate);
        // O ARQUIVO LEVA A LISTA INTEIRA — 28/10/2026, igual à gestão.
        const { clientes, total } = await this.carteira.maioresCompradores(
          { tipo: 'VENDI_EU', vendedoraId },
          {
            categoria,
            // AS DUAS PONTAS GANHAM: pedir "2025" e `ultimosMeses` ao mesmo
            // tempo daria uma janela que ninguem pediu.
            ultimosMeses: datas ? undefined : ultimosMeses,
            de: datas?.de,
            ate: datas?.ate,
            limite: TETO_DE_LISTA,
          },
        );
        const unidade = categoria ? 'peça' : 'compra';

        this.ultimoRelatorio.guardar(ctx.chaveDaConversa, {
          titulo: tituloComRecorte(
            'Melhores clientes',
            // A JANELA ENTRA NO TITULO — 02/12/2026. Sem `de`/`ate` aqui,
            // "meus melhores clientes em 2025" era arquivado so como
            // "Melhores clientes", e o PDF ficava sem dizer de quando e.
            recorteDoPedido({ categoria, ultimosMeses, de, ate }),
          ),
          posicao: `Posição em ${agoraPorExtenso()}`,
          colunas: [
            { chave: 'cliente', titulo: 'Cliente', peso: 3 },
            {
              chave: 'quantidade',
              titulo: categoria ? 'Peças' : 'Compras',
              peso: 1,
              alinhamento: 'direita',
              mono: true,
            },
            {
              chave: 'valor',
              titulo: 'Valor',
              peso: 1.2,
              alinhamento: 'direita',
              mono: true,
            },
            { chave: 'ultima', titulo: 'Última compra', peso: 1.2, mono: true },
          ],
          linhas: clientes.map((c) => ({
            cliente: c.nome,
            quantidade: String(c.quantidade),
            valor: moeda(c.valorTotal),
            ultima: c.ultimaCompra
              ? c.ultimaCompra.toLocaleDateString('pt-BR')
              : '—',
          })),
          exibindo:
            total > clientes.length
              ? { mostradas: clientes.length, total }
              : undefined,
        });
        return {
          clientes: clientes.slice(0, CLIENTES_NA_CONVERSA).map((c) => ({
            linha: `${c.nome} — ${c.quantidade} ${c.quantidade === 1 ? unidade : unidade + 's'}, ${moeda(c.valorTotal)}`,
          })),
          total,
        };
      },

      /**
       * OS CLIENTES OURO DELA — 09/10/2026, e "dela" mudou em 02/12/2026.
       *
       * ================================================================
       * ESTA E A UNICA DAS QUATRO QUE **CLASSIFICA** EM CIMA DO RECORTE.
       *
       * As outras filtram linhas; esta deriva o nivel da CONTAGEM. Entao
       * mudar o recorte muda a classificacao, e nao so o numero: um cliente
       * Ouro da casa pode ser Bronze aqui. E consequencia direta da regra —
       * o nivel passou a contar as compras COM ELA — e esta aceita.
       *
       * O escopo e escrito, nunca derivado de um valor ausente: "nulo = a
       * loja" faria a vendedora ver a base inteira sem ninguem ter decidido
       * isso. O que mudou e que nao ha mais valor que possa faltar — o uuid
       * sempre existe.
       * ================================================================
       */
      clientesPorFidelidade: async ({ nivel, mesesSemComprar, aPartirDe }) => {
        const pedido = nivelDaPergunta(nivel);
        const vazio = {
          linhas: [] as string[],
          total: 0,
          deslocamento: 0,
          semVendedora: 0,
        };
        // NIVEL ESCRITO E NAO RECONHECIDO: nao consulta. Filtrar por um nivel
        // inexistente devolveria lista vazia, e vazio soa como "voce nao tem
        // nenhum" — que e falso.
        if (nivel && !pedido) {
          return {
            ...vazio,
            cortes: nivelEmPalavras('Ouro'),
            nivelDesconhecido: true,
          };
        }
        // ================================================================
        // "SEM COMPRAS" NAO EXISTE NA MEDIDA DELA — 02/12/2026.
        //
        // Quem esta na lista comprou com ela: e o que `VENDI_EU` quer dizer.
        // Pedir esse nivel nao e pergunta invalida, e pergunta que NAO SE
        // APLICA — e devolver lista vazia soaria como "voce nao tem nenhum",
        // o mesmo defeito que o `nivelDesconhecido` existe para evitar.
        // ================================================================
        if (pedido === 'Sem compras') {
          return {
            ...vazio,
            cortes: nivelEmPalavras('Ouro'),
            nivelNaoSeAplica: true,
          };
        }
        const escopo = { tipo: 'VENDI_EU', vendedoraId } as const;
        // O ARQUIVO LEVA A LISTA INTEIRA — 28/10/2026, igual à gestão: duas
        // consultas em paralelo, porque esta leitura PAGINA.
        const [r, tudo] = await Promise.all([
          this.carteira.porFidelidade({
            escopo,
            nivel: pedido ?? undefined,
            mesesSemComprar,
            deslocamento: aPartirDe,
          }),
          this.carteira.porFidelidade({
            escopo,
            nivel: pedido ?? undefined,
            mesesSemComprar,
            deslocamento: 0,
            limite: TETO_DE_LISTA,
          }),
        ]);

        // SEM A COLUNA DA VENDEDORA, ao contrário da tabela da gestão: numa
        // carteira própria todo mundo é dela, e a coluna repetiria o mesmo
        // nome em todas as linhas. São cinco colunas, então a folha fica em
        // RETRATO — e o valor pede 1.3 para caber com o centavo (medido:
        // 80,9pt úteis contra 76,8 de "R$ 68.003.012,58").
        this.ultimoRelatorio.guardar(ctx.chaveDaConversa, {
          titulo: tituloComRecorte(
            'Clientes por fidelidade',
            recorteDoPedido({ nivel, mesesSemComprar }),
          ),
          posicao: `Posição em ${agoraPorExtenso()}`,
          colunas: [
            { chave: 'cliente', titulo: 'Cliente', peso: 2.6 },
            { chave: 'nivel', titulo: 'Nível', peso: 0.8 },
            {
              chave: 'compras',
              titulo: 'Compras',
              peso: 0.9,
              alinhamento: 'direita',
              mono: true,
            },
            {
              chave: 'valor',
              titulo: 'Valor',
              peso: 1.3,
              alinhamento: 'direita',
              mono: true,
            },
            { chave: 'ultima', titulo: 'Última compra', peso: 1.1, mono: true },
          ],
          linhas: tudo.clientes.map((c) => ({
            cliente: c.nome,
            nivel: c.nivel,
            compras: String(c.compras),
            valor: moeda(c.valorLiquido),
            ultima: c.ultimaCompra
              ? c.ultimaCompra.toLocaleDateString('pt-BR')
              : '—',
          })),
          exibindo:
            tudo.total > tudo.clientes.length
              ? { mostradas: tudo.clientes.length, total: tudo.total }
              : undefined,
        });

        return {
          // SEM A DONA DA CARTEIRA: ver o docblock de `linhaDoClienteFiel`.
          // Com `VENDI_EU` a lista pode conter cliente de carteira alheia, e
          // de quem e a carteira e informacao da administracao.
          linhas: r.clientes.map((cl) =>
            linhaDoClienteFiel(cl, { comDona: false }),
          ),
          total: r.total,
          deslocamento: r.deslocamento,
          semVendedora: r.semVendedora,
          // O CORTE DIZ DE QUE MEDIDA SE FALA — 02/12/2026. O numero nao
          // mudou; o que mudou e o que se conta. Sem o "com voce" ela
          // compararia o Ouro dela com o Ouro do painel, que e outro.
          cortes: pedido
            ? `${pedido}, ${nivelEmPalavras(pedido)} com você`
            : `todos os niveis — Ouro e ${nivelEmPalavras('Ouro')} com você`,
        };
      },

      /**
       * AS PECAS QUE ELA VENDEU NUMA FAIXA DE VALOR — 13/10/2026.
       *
       * ================================================================
       * SEM `vendedoraId` NAO HA VENDA DELA, E A RESPOSTA E VAZIA.
       *
       * O escopo e escrito — `vendedoraId` vem por closure, do telefone
       * resolvido antes da conversa. Nao existe caminho em que ele caia e
       * a consulta passe a ver a loja: o repositorio recebe o id e, se
       * ele fosse nulo, o `$5::uuid IS NULL` abriria o filtro inteiro.
       * Por isso o nulo e barrado AQUI, e nao la.
       * ================================================================
       */
      minhasPecasPorValor: async ({
        valorMinimo,
        valorMaximo,
        de,
        ate,
        aPartirDe,
        quantas,
      }) => {
        const janela = janelaDaFaixa(de, ate);
        const faixa = { minimo: valorMinimo, maximo: valorMaximo };
        if (!vendedoraId) return FAIXA_INVALIDA;

        // SEM TETO, E COM TABELA — 28/10/2026, igual a gestao. Esta era a
        // unica lista sem tabela rica nos dois canais.
        const r = await this.vendas.pecasPorFaixa({
          janela,
          faixa,
          deslocamento: aPartirDe,
          vendedoraId,
          limite: quantas ?? TETO_DE_LISTA,
        });
        if (!r) return FAIXA_INVALIDA;
        const recorte = recorteEmPalavras(faixa, janela);
        this.ultimoRelatorio.guardar(
          ctx.chaveDaConversa,
          tabelaDasPecasNaFaixa(r.linhas, recorte, {
            posicao: `Posição em ${agoraPorExtenso()}`,
            total: r.totalDeLinhas,
          }),
        );
        return pecasParaOModelo(r, recorte);
      },

      // ================================================================
      // AS QUEBRAS DELA — 17/11/2026. Ver a interface.
      //
      // O recorte e SEMPRE `[vendedoraId]`, montado aqui e nao recebido: a
      // ferramenta nao tem campo de vendedora para o modelo preencher.
      // ================================================================
      minhasVendasPorPedra: async ({
        periodo,
        de,
        ate,
        compararAnoAnterior,
      }) => {
        const datas = datasDeRecorte(de, ate);
        const quebra = await this.vendas.porPedra(
          datas ? undefined : periodo,
          datas?.de,
          datas?.ate,
          compararAnoAnterior ?? false,
          undefined,
          [vendedoraId],
        );
        return {
          status: 'OK' as const,
          linhas: quebra.linhas.map((l) => linhaDaPedra(l, quebra)),
          nota: quebra.linhas.length
            ? `Foram ${quebra.pecasComPedra} peças com pedra no período. Uma peça com duas pedras conta nas duas, então a soma das linhas passa desse número.`
            : null,
          periodo: quebra.periodo,
          escopo: 'VENDEDORA' as const,
        };
      },

      minhasVendasPorTipo: async ({
        periodo,
        de,
        ate,
        compararAnoAnterior,
      }) => {
        const datas = datasDeRecorte(de, ate);
        const quebra = await this.vendas.porTipo(
          datas ? undefined : periodo,
          datas?.de,
          datas?.ate,
          compararAnoAnterior ?? false,
          undefined,
          [vendedoraId],
        );
        const daJoia = quebra.linhas.filter((l) => l.joia);
        return {
          status: 'OK' as const,
          linhas: daJoia.map((l) => linhaDoTipo(l, quebra)),
          total: daJoia.length ? linhaDoTotalDeJoia(quebra) : null,
          foraDaJoia: quebra.linhas
            .filter((l) => !l.joia)
            .map((l) => linhaDoTipo(l, quebra)),
          periodo: quebra.periodo,
          escopo: 'VENDEDORA' as const,
        };
      },

      minhasVendasPorMetal: async ({ periodo, de, ate }) => {
        const datas = datasDeRecorte(de, ate);
        const quebra = await this.vendas.porMetal(
          datas ? undefined : periodo,
          datas?.de,
          datas?.ate,
          undefined,
          [vendedoraId],
        );
        return {
          status: 'OK' as const,
          linhas: quebra.linhas.map(linhaDoMetal),
          periodo: quebra.periodo,
          escopo: 'VENDEDORA' as const,
        };
      },

      // ==================================================================
      // A AGENDA DELA, e nao mais so a dos clientes — 08/12/2026.
      //
      // Chama o `MarcarCompromissoUseCase` direto. O
      // `AgendarContatoVendedoraUseCase` saiu: ele existia para fazer a
      // maquina do atendimento com as proprias maos e para procurar o nome
      // SO na carteira — e procurar so na carteira era a limitacao, nao a
      // regra. Quem resolve entre cliente, lead, fornecedor e texto livre e
      // o `resolverComQuem`, e o caminho do cliente continua delegando ao
      // atendimento por dentro do caso de uso.
      // ==================================================================
      agendarContato: async ({ tipo, quandoIso, comQuem, assunto, lugar }) => {
        const r = await this.marcar.execute({
          dono: { tipo: 'VENDEDORA', id: vendedoraId },
          canal: 'HELENA',
          vendedoraCodigoErp: codigoErp,
          vendedoraId,
          tipo: tipoDoCompromisso(tipo),
          quandoIso,
          comQuem,
          assunto,
          lugar,
          quemMarcou: 'VENDEDORA',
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
      },

      // Remarcar e cancelar o que ELA marcou. O dono entra por closure no
      // serviço, como nos lembretes: não há campo "de quem".
      ...this.compromissos.handlers({ tipo: 'VENDEDORA', id: vendedoraId }),
    };

    // Relato SO com a frase original em maos. No painel ela nao existe, e a
    // ferramenta nem e oferecida — ver ContextoVendedora.textoOriginal.
    if (ctx.textoOriginal !== undefined) {
      const original = ctx.textoOriginal;
      ferramentas.registrarRelato = async () => {
        // O texto ORIGINAL, nao o que o modelo entendeu: o relato guardado tem
        // que ser a frase dela.
        const r = await this.relato.execute(vendedoraId, original);
        if (r.status === 'REGISTRADO') ctx.aoRegistrarRelato?.();
        return {
          status: r.status,
          mensagem: r.status === 'REGISTRADO' ? r.resposta : '',
        };
      };
    }

    return ferramentas;
  }
}
