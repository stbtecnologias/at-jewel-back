import { Inject, Injectable, Logger } from '@nestjs/common';
import { formatarQuando } from '../../../shared/tempo/instante';
import {
  REFERENCIA_ROTULO,
  REFERENCIA_TERMO,
} from '../../../shared/catalogo/vocabulario';
import { categoriaDaBusca } from '../../../shared/catalogo/categorias';
import type { PecasNaFaixa } from '../../movimentacoes/domain/ports/repositories/vendas-movimentacao-repository.port';
import {
  FAIXA_INVALIDA,
  janelaDaFaixa,
  pecasParaOModelo,
  recorteEmPalavras,
} from './pecas-por-valor';
import {
  linhaDoClienteFiel,
  nivelDaPergunta,
  nivelEmPalavras,
} from '../../../shared/clientes/fidelidade';
import { faixaDePreco } from '../../../shared/catalogo/faixa-de-preco';
import { tabelaDasPecasNaFaixa } from './pecas-por-valor';
import { FotosDeProdutoService } from './fotos-de-produto.service';
import { legendaDaPeca, quaisViraramFoto } from './pecas-com-foto';
import { FotosDaPecaUseCase } from '../../produtos/application/use-cases/fotos-da-peca.use-case';
import { UltimoRelatorioService } from '../../relatorios/application/ultimo-relatorio.service';
import type { ColunaDoRelatorio } from '../../relatorios/domain/relatorio';
import { EstrategiaDeVendasService } from './estrategia-de-vendas.service';
import { moeda } from '../../../shared/formato/moeda';
import { vendaLimpa } from '../../../shared/vendas/venda-limpa';
import { casaComNome, preferirExato } from '../../../shared/texto/nome-exato';
import { APELIDOS_DE_EMPRESA } from '../../../shared/empresas/apelidos-de-empresa';
import { TETO_DE_LISTA } from '../../../shared/limites/teto-de-lista';
import { PRODUTO_REPOSITORY } from '../../erp/domain/ports/injection-tokens';
import type { IProdutoRepository } from '../../erp/domain/ports/repositories/produto-repository.port';
import { CATALOGO_REPOSITORY } from '../../catalogos/domain/ports/injection-tokens';
import type { ICatalogoRepository } from '../../catalogos/domain/ports/repositories/catalogo-repository.port';
import { PdfDeFotosUseCase } from '../../catalogos/application/use-cases/pdf-de-fotos.use-case';
import {
  AnexarReferenciaUseCase,
  AtualizarCatalogoUseCase,
  CriarCatalogoUseCase,
} from '../../catalogos/application/use-cases/catalogos.use-cases';
import { diasDeCalendario } from '../../../shared/tempo/dias-de-calendario';
import {
  dataDeCorte,
  datasDeRecorte,
} from '../../../shared/tempo/recorte-de-datas';
import type { NomeComemorativo } from '../../../shared/tempo/datas-comemorativas';
import type {
  GestaoCarteiraHandler,
  GestaoEpocaHandler,
  GestaoPorMetalHandler,
  GestaoConsignacoesHandler,
  GestaoDevolucoesHandler,
  GestaoValorDasVendasHandler,
  GestaoPorPedraHandler,
  GestaoQuemVendePedraHandler,
  GestaoPorTipoHandler,
  GestaoPorEmpresaHandler,
  GestaoVendasDetalhadasHandler,
  GestaoAtribuirVendedoraHandler,
  GestaoFidelidadeHandler,
  GestaoPecasPorValorHandler,
  GestaoClientesPorAnoHandler,
  GestaoMelhoresHandler,
  GestaoAgendarHandler,
  GestaoCarteiraDoClienteHandler,
  GestaoEncaminharLeadHandler,
  GestaoLeadsHandler,
  GestaoVendedorasHandler,
  GestaoDiaDaVendedoraHandler,
  GestaoConversasAgoraHandler,
  GestaoFeedbacksHandler,
  GestaoFunilHandler,
  GestaoMetricasHandler,
  GestaoRankingsHandler,
  GestaoCompararAnosHandler,
  GestaoCompararAnteriorHandler,
  GestaoTomHandler,
  GestaoPanoramaLeadsHandler,
  GestaoPorFamiliaHandler,
  GestaoLeituraResultado,
  GestaoMetasHandler,
  GestaoItensHandler,
  GestaoProdutosHandler,
  GestaoPanoramaHandler,
  GestaoVendasHandler,
  GestaoAgendaHandler,
  GestaoAjustarCatalogoHandler,
  GestaoCriarCatalogoHandler,
  GestaoEstrategiaHandler,
  PdfDoCatalogoHandler,
} from '../../agentes/domain/ports/llm-client.port';
import { janelaDoDia } from '../../../shared/tempo/janela-do-dia';
import { CONVERSA_WHATSAPP_REPOSITORY } from '../domain/ports/injection-tokens';
import type {
  ConversaEmAndamento,
  IConversaWhatsappRepository,
} from '../domain/ports/repositories/conversa-whatsapp-repository.port';
import { CLIENTE_REPOSITORY } from '../../clientes/domain/ports/injection-tokens';
import { EMPRESA_REPOSITORY } from '../../empresas/domain/ports/injection-tokens';
import {
  recorteDoPedido,
  tituloComRecorte,
} from '../../relatorios/domain/recorte-do-pedido';
import { LEAD_REPOSITORY } from '../../leads/domain/ports/injection-tokens';
import {
  STATUS_LEAD_VENDEDORA,
  type ILeadRepository,
  type StatusLeadVendedora,
} from '../../leads/domain/ports/repositories/lead-repository.port';
import type { IClienteRepository } from '../../clientes/domain/ports/repositories/cliente-repository.port';
import type { IEmpresaRepository } from '../../empresas/domain/ports/repositories/empresa-repository.port';
import { VENDEDORA_REPOSITORY } from '../../vendedoras/domain/ports/injection-tokens';
import type { IVendedoraRepository } from '../../vendedoras/domain/ports/repositories/vendedora-repository.port';
import {
  AgendarContatoGestaoUseCase,
  MINUTOS_LEMBRETE,
  type ResultadoAgendamentoGestao,
} from './use-cases/agendar-contato-gestao.use-case';
import {
  ConsultarVendasUseCase,
  LIMITE_MAXIMO,
  LIMITE_PADRAO,
} from '../../movimentacoes/application/use-cases/consultar-vendas.use-case';
import { ListarProdutosUseCase } from '../../produtos/application/use-cases/listar-produtos.use-case';
import {
  ConsultarCompromissosUseCase,
  nomeNaAgenda,
  rotuloDoTipo,
} from '../../compromissos/application/consultar-compromissos.use-case';
import { tipoDoCompromisso } from '../../compromissos/domain/tipo-do-compromisso';
import { ConsultarCarteiraVendedoraUseCase } from './use-cases/consultar-carteira-vendedora.use-case';
import { ConsultarDesempenhoVendedoraUseCase } from './use-cases/consultar-desempenho-vendedora.use-case';
import { ResolverVendedoraPorNomeUseCase } from './use-cases/resolver-vendedora-por-nome.use-case';
import { ConsultarAuditoriaUseCase } from './use-cases/consultar-auditoria.use-case';
import { ConsultarLinhaDoTempoUseCase } from './use-cases/consultar-linha-do-tempo.use-case';
import type {
  AtendimentoAuditoria,
  ContagemPorEtapa,
  EtapaAtendimento,
  PontoDaLinha,
} from '../domain/ports/repositories/atendimento-repository.port';
import { EncaminharLeadUseCase } from './use-cases/encaminhar-lead.use-case';
import { fraseDoFunil, rotuloEtapa } from './etapas-em-palavras';
import {
  estadoLegivel,
  linhaDoLead,
} from '../../leads/application/leads-em-lista';
import {
  MetricasDeAtendimentoUseCase,
  comAmostra,
  emPortugues,
  fraseDaConversao,
} from './use-cases/metricas-de-atendimento.use-case';
import {
  MINIMO_PARA_RANQUEAR,
  RankingsDeAtendimentoUseCase,
  type PostoDeRanking,
} from './use-cases/rankings-de-atendimento.use-case';
import { AnalisarTomUseCase } from '../../atendimento/application/analisar-tom.use-case';
import {
  CompararAnosUseCase,
  variacao,
} from '../../movimentacoes/application/use-cases/comparar-anos.use-case';
import {
  CompararPeriodoAnteriorUseCase,
  variacaoEntre,
} from '../../movimentacoes/application/use-cases/comparar-periodo-anterior.use-case';
import { ConexoesService } from '../../atendimento/application/conexoes.service';
import { WahaAdminClient } from '../../atendimento/infrastructure/whatsapp/waha-admin.client';

const MAXIMO_CLIENTES_HOMONIMOS = 5;
/** Feedbacks por resposta. Acima disso a mensagem deixa de ser lida. */
/**
 * Quantas VENDAS cabem numa resposta de WhatsApp.
 *
 * DEZ. Medido: a vendedora faz 4,9 vendas por mes na media e passa de dez em
 * 24 dos 264 meses com venda; o cliente compra 2,7 vezes na vida inteira. Dez
 * cobre a quase totalidade, e o total vem junto para que um recorte grande nao
 * pareca completo.
 */
/**
 * Teto da lista de produtos — ver `ConsultarProdutosVendedoraUseCase`, que
 * conta a historia dos tres valores no mesmo dia: 6, depois 20, depois 10.
 *
 * O que fixou em 10: com 20, a agente anunciava vinte e listava dez, e a
 * continuacao pularia as dez do meio.
 */
const TETO_DE_PRODUTOS = 10;

/**
 * O TETO DO ARQUIVO — e ele é outro, de propósito.
 *
 * ==========================================================================
 * *"Só gerou os 10. No PDF é pra gerar tudo."* — 23/10/2026.
 *
 * A conversa mostra 10 porque mensagem de WhatsApp não comporta mais (RF36,
 * 21/10: 261 joias dão 21.222 caracteres e seis mensagens). O ARQUIVO existe
 * justamente para carregar o que não cabe ali — mandar nele a mesma página de
 * dez é repetir a limitação da conversa no lugar que não tem essa limitação.
 *
 * QUINHENTAS NÃO BASTAVA — 28/10/2026.
 *
 * O 500 era um número, e não o infinito; o problema é que ele MORDIA. As
 * vendas da AT JEWEL LTDA desde 2023 são 1.110, e o PDF saía com 500.
 * Decisão do Lucas: *"tem que subir para caber até a maior lista que ela
 * pedir"*. O teto agora é o da casa, medido contra a maior lista de cada
 * consulta — ver `shared/limites/teto-de-lista`.
 *
 * Acima dele o corte continua dito no documento, pelo "Exibindo N de M":
 * teto silencioso mente por omissão.
 * ==========================================================================
 */
const TETO_DO_ARQUIVO = TETO_DE_LISTA;

/**
 * AS COLUNAS DA TABELA DE PEÇAS — num lugar só, desde 04/12/2026.
 *
 * Dois caminhos do `gestaoProdutos` guardam tabela de peças: a busca comum
 * e o filtro "só as que têm foto". Com o array escrito duas vezes, o ajuste
 * de largura do centavo (28/10) valeria num e não no outro — e a diferença
 * só apareceria no PDF de quem usou o filtro.
 */
const COLUNAS_DE_PECAS: ColunaDoRelatorio[] = [
  { chave: 'peca', titulo: 'Peça', peso: 2.9 },
  { chave: 'codigo', titulo: REFERENCIA_ROTULO, peso: 1, mono: true },
  {
    // O CENTAVO PEDIU MAIS LARGURA — 28/10/2026. Com 1 sobravam 70,1pt e o
    // maior valor que a casa escreve pede 76,8. Os 0,1 saem da descrição da
    // peça, que é texto e encurta sem mentir.
    chave: 'valor',
    titulo: 'Valor',
    peso: 1.1,
    alinhamento: 'direita',
    mono: true,
  },
  {
    chave: 'estoque',
    titulo: 'Estoque',
    peso: 0.8,
    alinhamento: 'direita',
    mono: true,
  },
];

/**
 * Quantos clientes cabem na CONVERSA — era o teto do caso de uso (20), e
 * continua sendo. O que mudou em 27/10 e que o arquivo deixou de parar aqui.
 */
const MELHORES_NA_CONVERSA = 20;

/** O mesmo teto, para as listas de cliente que a carteira responde. */
const CLIENTES_NA_CONVERSA = 20;

const MAXIMO_VENDAS_DETALHADAS = 10;

/** Quantos itens do ranking o MODELO recebe. A tabela leva o ranking todo. */
const ITENS_NA_CONVERSA = 10;

const MAXIMO_FEEDBACKS = 10;
/** Leads por resposta. Acima disso a mensagem deixa de ser lida. */
const MAXIMO_LEADS = 15;

/**
 * Clientes NOMEADOS por resposta do funil — 08/10/2026.
 *
 * Vinte, e nao os quinze da Helena: aqui a lista e da EQUIPE, e sete carteiras
 * somadas passam de uma. Acima disso a mensagem de WhatsApp deixa de ser lida,
 * e o despacho DIZ quantos ficaram de fora.
 */
const TETO_FUNIL_NOMEADO = 20;

/**
 * O status como uma pessoa fala. DISPONIVEL nao entra: ela e o normal, e
 * escrever "disponivel" em toda linha da lista so gasta o olho de quem le.
 */
const DISPONIBILIDADE_LEGIVEL: Record<string, string> = {
  DISPONIVEL: 'disponível',
  OCUPADA: 'ocupada',
  AUSENTE: 'ausente',
  FERIAS: 'de férias',
};

/**
 * "anel" -> "anéis", e nao "anels".
 *
 * ==========================================================================
 * PARECE FRESCURA E NAO E. O primeiro teste contra o banco devolveu
 * "CAMILA BRITO: 7 anels", e essa frase sai no WhatsApp da dona da loja.
 *
 * A LISTA DE FAMILIAS E FECHADA E PEQUENA — o catalogo tem umas vinte —, o
 * que torna isto conferivel: BRINCO, ANEL, COLAR, PULSEIRA, PINGENTE,
 * PIERCING, VASO, BOWL, LIVRO, ABAJUR, BANDEJA. Nao e um pluralizador de
 * portugues, e o suficiente para esses.
 *
 * As terminacoes em ordem importam: `-el` casa antes de `-l`, senao "anel"
 * cairia na regra geral de `-l` e viraria "anelis".
 *
 * O QUE ELE NAO RESOLVE, e fica dito: familia que ja chega no plural
 * ("ARGOLAS") ou invariavel ("OCULOS") ganha um "es" indevido. Sao duas na
 * base inteira, e a linha continua legivel — trocar isso por uma tabela de
 * excecoes seria mais codigo do que o problema merece.
 * ==========================================================================
 */
function noPlural(palavra: string): string {
  const p = palavra.toLowerCase();

  if (p.endsWith('ão')) return `${p.slice(0, -2)}ões`;
  if (p.endsWith('el')) return `${p.slice(0, -2)}éis`;
  if (p.endsWith('al')) return `${p.slice(0, -2)}ais`;
  if (p.endsWith('ol')) return `${p.slice(0, -2)}óis`;
  if (p.endsWith('il')) return `${p.slice(0, -2)}is`;
  if (p.endsWith('m')) return `${p.slice(0, -1)}ns`;
  // Terminadas em `s` ja servem de plural ("oculos"): mexer piora.
  if (p.endsWith('s')) return p;
  if (/[rz]$/.test(p)) return `${p}es`;
  return `${p}s`;
}

/** "4 brincos", "1 anel" — a unidade concorda com o numero. */
function pecas(quantidade: number, familia: string): string {
  const nome = familia.toLowerCase();
  return `${quantidade} ${quantidade === 1 ? nome : noPlural(nome)}`;
}

/**
 * Os meses por extenso, para a linha do mes recorrente.
 *
 * Escrito aqui e nao com `toLocaleDateString`: o container e Alpine e o ICU do
 * Node ja mordeu este projeto antes (ver a memoria do fuso). Doze palavras
 * fixas nao dependem de locale instalado.
 */
const MESES = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

/** Janela padrao quando nao dizem "hoje" nem "esta semana". */
const DIAS_PADRAO_FEEDBACK = 7;

/**
 * O que conta como "agora" numa conversa de WhatsApp — 29/09/2026.
 *
 * Trinta minutos, e o numero e do Lucas. Conversa de loja tem silencio no
 * meio: a cliente pergunta o preco, some para pensar, volta. Cinco minutos
 * diriam que ela foi embora; duas horas diriam que esta conversando quando o
 * assunto morreu no almoco.
 *
 * Acima desta janela a resposta e outra — "falou hoje", que e o
 * `dia_da_vendedora` — e por isso este numero nao vira teto de nada: quem
 * pedir "nas ultimas duas horas" recebe duas horas.
 */
/** Parcelas que o catalogo assume quando ninguem informa — a regra da casa. */
const PARCELAS_DO_CATALOGO = 10;

const MINUTOS_CONVERSA_AGORA = 30;

/** Uma conversa do ponteiro com o nome ja resolvido. */
export interface ConversaComNome {
  vendedoraId: string;
  ultimaMensagemEm: Date;
  /** `null` = numero que o sistema ainda NAO identificou. */
  cliente: string | null;
}

/** O conjunto de handlers da gestao, pronto para entrar no `chatComFerramentas`. */
export interface FerramentasGestao {
  gestaoAgenda: GestaoAgendaHandler;
  gestaoVendas: GestaoVendasHandler;
  gestaoMetas: GestaoMetasHandler;
  gestaoPanorama: GestaoPanoramaHandler;
  gestaoItens: GestaoItensHandler;
  gestaoProdutos: GestaoProdutosHandler;
  gestaoAgendar: GestaoAgendarHandler;
  gestaoCarteiraDoCliente: GestaoCarteiraDoClienteHandler;
  gestaoEncaminharLead: GestaoEncaminharLeadHandler;
  gestaoLeads: GestaoLeadsHandler;
  gestaoVendedoras: GestaoVendedorasHandler;
  gestaoCarteira: GestaoCarteiraHandler;
  gestaoEpoca: GestaoEpocaHandler;
  gestaoPorEmpresa: GestaoPorEmpresaHandler;
  gestaoPorMetal: GestaoPorMetalHandler;
  gestaoValorDasVendas: GestaoValorDasVendasHandler;
  gestaoConsignacoes: GestaoConsignacoesHandler;
  gestaoDevolucoes: GestaoDevolucoesHandler;
  gestaoPorTipo: GestaoPorTipoHandler;
  gestaoPorPedra: GestaoPorPedraHandler;
  gestaoQuemVendePedra: GestaoQuemVendePedraHandler;
  gestaoVendasDetalhadas: GestaoVendasDetalhadasHandler;
  gestaoMelhores: GestaoMelhoresHandler;
  /** As compras de cada cliente, ano a ano — 27/10/2026. */
  gestaoClientesPorAno: GestaoClientesPorAnoHandler;
  /** Os Ouro, Prata e Bronze — da loja, ou de uma vendedora. */
  gestaoFidelidade: GestaoFidelidadeHandler;
  /** As pecas vendidas numa faixa de valor — da loja ou de uma vendedora. */
  gestaoPecasPorValor: GestaoPecasPorValorHandler;
  /**
   * A UNICA ESCRITA DA GESTAO SOBRE CADASTRO DE CLIENTE — 09/10/2026.
   *
   * OPCIONAL, e e isso que faz o escopo: quem nao tem `clientes:write` nao
   * recebe o handler, e sem handler a ferramenta nem e DECLARADA ao modelo.
   * O escopo aqui e AUSENCIA DE CAMINHO, como no resto do projeto — e nao um
   * `if` dentro do handler, que existiria so para ser recusado.
   */
  gestaoAtribuirVendedora?: GestaoAtribuirVendedoraHandler;
  /** RF38 — o plano de vendas de uma vendedora, pedido pela gestao. */
  gestaoEstrategia: GestaoEstrategiaHandler;
  /**
   * CRIAR CATALOGO PELA CONVERSA — 22/10/2026.
   *
   * OPCIONAL pela mesma razao do `gestaoAtribuirVendedora`: sem
   * `catalogo:write` o handler nao existe, e sem handler a ferramenta nem
   * chega a ser declarada ao modelo.
   */
  gestaoCriarCatalogo?: GestaoCriarCatalogoHandler;
  /** RF47 — o catalogo em PDF, so com `catalogo:write`. */
  gestaoPdfDoCatalogo?: PdfDoCatalogoHandler;
  /** RF47 — mudar o nome e tirar peca, so com `catalogo:write`. */
  gestaoAjustarCatalogo?: GestaoAjustarCatalogoHandler;
  gestaoFeedbacks: GestaoFeedbacksHandler;
  gestaoDiaDaVendedora: GestaoDiaDaVendedoraHandler;
  gestaoConversasAgora: GestaoConversasAgoraHandler;
  gestaoFunil: GestaoFunilHandler;
  gestaoPanoramaLeads: GestaoPanoramaLeadsHandler;
  gestaoMetricas: GestaoMetricasHandler;
  gestaoRankings: GestaoRankingsHandler;
  gestaoTom: GestaoTomHandler;
  gestaoCompararAnos: GestaoCompararAnosHandler;
  gestaoCompararAnterior: GestaoCompararAnteriorHandler;
  gestaoPorFamilia: GestaoPorFamiliaHandler;
  /**
   * NAO E UM HANDLER — e um aviso que viaja junto para o cliente do LLM.
   *
   * Ele entra no `ChatParams` pelo mesmo espalhamento dos handlers, e la decide
   * QUAL versao do `itens_mais_vendidos` e declarada ao modelo: a que aceita a
   * loja inteira, ou a que exige uma vendedora.
   *
   * Vive aqui, e nao num parametro a parte de quem chama, para que as tres
   * portas (WhatsApp, painel e o que vier) nao possam esquecer de passa-lo — o
   * `montar` e o unico lugar que decide, e o resultado carrega a decisao.
   */
  gestaoItensExigeVendedora?: boolean;
  gestaoEpocaExigeVendedora?: boolean;
  gestaoPorEmpresaDisponivel?: boolean;
  gestaoPorMetalDisponivel?: boolean;
  gestaoValorDasVendasDisponivel?: boolean;
  gestaoConsignacoesDisponivel?: boolean;
  gestaoDevolucoesDisponivel?: boolean;
  gestaoPorTipoDisponivel?: boolean;
  gestaoPorPedraDisponivel?: boolean;
  gestaoQuemVendePedraDisponivel?: boolean;
  /** Sem recorte conhecido nao ha agenda — ver `alcanceDaAgenda`. */
  gestaoAgendaDisponivel?: boolean;
  /** A empresa como recorte das vendas uma a uma — 26/10/2026. */
  gestaoVendasPorEmpresaDisponivel?: boolean;
}

/** O que o `montar` precisa saber sobre quem esta do outro lado. */
export interface ContextoGestao {
  /**
   * Nome de quem esta falando. Entra apenas no AVISO que a vendedora recebe —
   * "A Fernanda agendou o cliente..." —, para ela saber de quem veio o
   * compromisso. Nao muda o que ferramenta nenhuma enxerga.
   */
  solicitante?: string | null;
  /**
   * A CHAVE DA CONVERSA — RF36 e RF37, 21/10/2026.
   *
   * ======================================================================
   * SO EXISTE NO WHATSAPP, e e de proposito que ela seja opcional.
   *
   * E ela que liga "a pergunta que acabou de ser respondida" ao "manda em
   * PDF" que vem depois. No painel nao ha o que ligar: a tabela ja esta na
   * tela, e quem quiser exportar clica.
   *
   * Sem chave, a ferramenta responde igual e nao guarda nada — o arquivo e
   * um extra do canal de conversa, nao uma mudanca no que se responde.
   * ======================================================================
   */
  chaveDaConversa?: string | null;
  /**
   * Pode ver a LOJA, e nao so cada vendedora? — 28/09/2026.
   *
   * `false` estreita o `itens_mais_vendidos`: ele passa a exigir uma vendedora,
   * entao "o que a Camila mais vendeu" continua de pe e "o que a loja mais
   * vendeu" deixa de existir. Nenhuma outra ferramenta muda, porque nenhuma
   * outra fala da loja em dinheiro.
   *
   * O PADRAO E `false` DE PROPOSITO. Quem esquecer de informar recebe o escopo
   * ESTREITO — um esquecimento tira uma resposta, e nao abre o faturamento.
   */
  verLoja?: boolean;
  /**
   * Pode ver a QUANTIDADE por peca? — 28/09/2026, requisito P-04.
   *
   * `false` faz o `consultar_produtos` responder "disponivel" / "sem estoque"
   * em vez do numero, que e o que a gerente precisa: saber se a peca atende e
   * quanto custa para o cliente.
   *
   * SEPARADO DO `verLoja` porque sao perguntas diferentes: uma e sobre o
   * faturamento da loja, a outra sobre o saldo da peca, e a matriz do
   * documento de requisitos responde `SIM` e `NAO` para a mesma pessoa.
   *
   * Padrao `false` pelo mesmo motivo do `verLoja`.
   */
  verQuantidade?: boolean;
  /**
   * AS VENDEDORAS QUE ESTA PESSOA ALCANCA — 28/09/2026, requisitos RF-06 e
   * RF-08.
   *
   * ==========================================================================
   * `null` E "SEM RECORTE", E NAO "NENHUMA". A distincao e a mesma do
   * `VendaRepository.vendedorasDaEquipeDoUsuario`, e pelo mesmo motivo:
   *
   *   null       -> sem equipe; alcanca todas (o comportamento historico)
   *   []         -> equipe cadastrada e vazia; nao alcanca ninguem
   *   [a, b, c]  -> so essas
   *
   * VEM DO MESMO `EscopoVendasService` QUE O PAINEL USA. Duas implementacoes
   * da mesma regra responderiam igual hoje e divergiriam na primeira correcao
   * feita de um lado so — e o sintoma seria o pior possivel: a MESMA pergunta
   * com resposta diferente conforme a porta, sem nada indicando que sao
   * caminhos distintos.
   *
   * O PADRAO E `null` — sem recorte —, e aqui o padrao permissivo e o certo,
   * ao contrario do `verLoja`. Equipe e cadastro, nao permissao: enquanto
   * ninguem estiver vinculado, recortar por engano deixaria TODA a gestao sem
   * resposta nenhuma, que e uma falha muito mais visivel e muito mais cara do
   * que a que se tentava evitar.
   * ==========================================================================
   */
  equipe?: string[] | null;
  /**
   * PODE ATRIBUIR UM CLIENTE A UMA VENDEDORA? — 09/10/2026.
   *
   * A chave e `clientes:write`, a MESMA que guarda a edicao de cliente no
   * painel: uma regra, duas portas. Hoje a tem ADMIN, GERENTE, GERENTE_VENDAS
   * e o SUPERADMIN pelo curinga `*`.
   *
   * O PADRAO E `false`, pelo mesmo motivo do `verLoja` — e aqui pesa mais,
   * porque isto ESCREVE. Quem esquecer de informar perde uma acao; o inverso
   * abriria escrita de cadastro a quem so podia ler.
   *
   * E ELA SO PREENCHE O QUE ESTA EM BRANCO — decisao do Lucas em 09/10. Tirar
   * cliente de uma vendedora e dar a outra nao passa por aqui; a ferramenta
   * recusa e diz de quem e. Ver `atribuirVendedoraSeSemDona`.
   */
  podeAtribuirCarteira?: boolean;
  /**
   * Chamado quando a consulta resolveu em UMA peca — RF33, 20/10/2026.
   *
   * O gemeo do `aoFalarDePeca` da vendedora, e pelo mesmo motivo: este servico
   * nao conhece a sessao do WhatsApp, e quem sabe o chat e quem o monta.
   */
  aoFalarDePeca?: (peca: {
    produtoId: string;
    codigoErp: string;
    rotulo: string;
  }) => void;
  /**
   * Pode CRIAR catálogo pela conversa? — 22/10/2026.
   *
   * ======================================================================
   * A MESMA CHAVE DO PAINEL: `catalogo:write`. Uma regra, duas portas — o
   * canal do WhatsApp não inventa um critério próprio para quem monta
   * material da casa.
   *
   * Sem ela a chave nem existe no objeto devolvido, então a ferramenta não
   * é DECLARADA ao modelo: ele não chega a oferecer o que ela não pode
   * fazer. Padrão `false`, como todo escopo daqui.
   * ======================================================================
   */
  podeCatalogo?: boolean;
  /**
   * Quem está falando, para o catálogo nascer com dono.
   *
   * `criado_por_nome` é NOT NULL e a tela mostra quem criou. Sem o id, o
   * catálogo ficaria "da Equipe" — e material de campanha sem autor é o
   * começo de ninguém responder por ele.
   */
  usuarioId?: string | null;
}

/**
 * As ferramentas da GESTAO, num lugar so.
 *
 * ==========================================================================
 * POR QUE ISTO E UM SERVICO, E NAO CODIGO DENTRO DO USE CASE DO WHATSAPP.
 *
 * Elas nasceram dentro do canal de WhatsApp. Quando o painel passou a precisar
 * das mesmas ferramentas, copiar seria a saida rapida — e as duas copias
 * divergiriam na primeira correcao feita so de um lado. O sintoma seria o pior
 * possivel: a MESMA pergunta com resposta diferente conforme a porta, sem nada
 * indicando que sao caminhos distintos.
 *
 * Com um lugar so, corrigir a ambiguidade de homonimo — ou a ordem entre
 * transferir e agendar — vale nos dois canais de uma vez.
 * ==========================================================================
 *
 * O QUE MUDA ENTRE AS PORTAS nao esta aqui: e o `graficos` (o WhatsApp nao
 * renderiza) e a memoria de conversa. Isso fica em quem chama.
 */
/**
 * QUEM ALCANCA A AGENDA DE QUEM — a regra, num lugar so.
 *
 * `null` = todas as vendedoras; `[]` = nenhuma; lista = essas. O porque esta
 * escrito no bloco "O ALCANCE DA AGENDA — 09/12/2026", dentro do `montar`,
 * que e onde a decisao foi tomada.
 *
 * VIROU FUNCAO EM 10/12/2026, quando a gestao passou a DESMARCAR na agenda
 * das vendedoras: a pergunta "quem alcanca quem" passou a ser feita em dois
 * lugares — na leitura, dentro do montar, e na escrita, no canal da gestao.
 * Duas copias divergiriam na primeira mudanca, e a divergencia seria a
 * gestora cancelando o compromisso de quem ela nem enxerga.
 */
export function alcanceDaAgendaDe(
  verLoja: boolean,
  equipe: string[] | null,
): string[] | null {
  const podeQuebrar = verLoja || equipe !== null;
  return podeQuebrar ? equipe : [];
}

@Injectable()
export class FerramentasGestaoService {
  private readonly logger = new Logger(FerramentasGestaoService.name);

  constructor(
    private readonly resolverVendedora: ResolverVendedoraPorNomeUseCase,
    private readonly consultarVendas: ConsultarVendasUseCase,
    private readonly metricas: MetricasDeAtendimentoUseCase,
    private readonly rankings: RankingsDeAtendimentoUseCase,
    private readonly tom: AnalisarTomUseCase,
    private readonly compararAnos: CompararAnosUseCase,
    private readonly compararAnterior: CompararPeriodoAnteriorUseCase,
    private readonly conexoes: ConexoesService,
    private readonly waha: WahaAdminClient,
    private readonly listarProdutos: ListarProdutosUseCase,
    private readonly fotosDeProduto: FotosDeProdutoService,
    private readonly agenda: ConsultarCompromissosUseCase,
    private readonly desempenho: ConsultarDesempenhoVendedoraUseCase,
    private readonly carteira: ConsultarCarteiraVendedoraUseCase,
    private readonly agendarGestao: AgendarContatoGestaoUseCase,
    private readonly auditoria: ConsultarAuditoriaUseCase,
    private readonly linha: ConsultarLinhaDoTempoUseCase,
    private readonly encaminharLead: EncaminharLeadUseCase,
    @Inject(VENDEDORA_REPOSITORY)
    private readonly vendedoras: IVendedoraRepository,
    @Inject(CLIENTE_REPOSITORY)
    private readonly clientes: IClienteRepository,
    @Inject(LEAD_REPOSITORY)
    private readonly leads: ILeadRepository,
    @Inject(CONVERSA_WHATSAPP_REPOSITORY)
    private readonly conversas: IConversaWhatsappRepository,
    // RF33 — as fotos da PECA, para quando a busca resolve em uma so.
    //
    // NO FIM DA LISTA, como o `ConsultarVendasUseCase` em 13/10: parametro
    // novo no meio quebra todo teste que constroi este servico a mao.
    private readonly fotosDaPeca: FotosDaPecaUseCase,
    // RF36 e RF37 — guarda a tabela que a ferramenta montou, para ela poder
    // virar PDF ou planilha depois. NO FIM DA LISTA, pela mesma razao de
    // sempre: parametro novo no meio quebra todo teste que constroi isto a
    // mao.
    private readonly ultimoRelatorio: UltimoRelatorioService,
    // CRIAR CATALOGO PELA CONVERSA — 22/10/2026. Os tres passos que ate hoje
    // so existiam no painel: criar, descrever o estilo e liberar para receber
    // foto. NO FIM DA LISTA, pela mesma razao de sempre.
    private readonly criarCatalogo: CriarCatalogoUseCase,
    private readonly anexarReferencia: AnexarReferenciaUseCase,
    private readonly atualizarCatalogo: AtualizarCatalogoUseCase,
    // AS PECAS DA ULTIMA LISTA ENTRANDO NO CATALOGO — RF32, 22/10/2026.
    // O produto resolve o codigo; o repositorio de catalogo recebe a foto.
    @Inject(PRODUTO_REPOSITORY)
    private readonly produtos: IProdutoRepository,
    @Inject(CATALOGO_REPOSITORY)
    private readonly catalogos: ICatalogoRepository,
    // RF38 — o dossie que vira plano de vendas. A receita mora nele, e os
    // dois canais a pedem: a vendedora para si, a gestao para a equipe.
    private readonly estrategia: EstrategiaDeVendasService,
    // RF47 — o catalogo em PDF, uma foto por pagina.
    private readonly pdfDeFotos: PdfDeFotosUseCase,
    // AS VENDAS DE UMA EMPRESA DO GRUPO — 26/10/2026. So para resolver o
    // nome que a pessoa falou ("SP", "a MP") no CNPJ que emitiu a venda.
    // NO FIM DA LISTA, pela mesma razao de sempre: parametro novo no meio
    // quebra todo teste que constroi este servico a mao.
    @Inject(EMPRESA_REPOSITORY)
    private readonly empresas: IEmpresaRepository,
  ) {}

  /**
   * @param ctx quem esta do outro lado — ver `ContextoGestao`.
   *
   *   Era `montar(solicitante?: string)` ate 28/09/2026. Virou objeto quando o
   *   escopo deixou de ser o mesmo para toda a administracao: o papel
   *   GERENTE_VENDAS gerencia as vendedoras e nao ve o faturamento da loja.
   */
  /**
   * O AVISO PARA A VENDEDORA quando a gestao mexe no compromisso dela.
   *
   * PASSA POR AQUI porque o canal da gestao nao tem o WhatsApp: ele tem esta
   * caixa de ferramentas, e ela tem o caminho do agendamento. Ver
   * `CompromissosService.avisarADona`, que monta o texto e usa o retorno.
   */
  avisarVendedoraDaMudanca(vendedoraId: string, texto: string): Promise<boolean> {
    return this.agendarGestao.avisarDaMudanca(vendedoraId, texto);
  }

  montar(ctx: ContextoGestao = {}): FerramentasGestao {
    const {
      solicitante,
      chaveDaConversa = null,
      verLoja = false,
      verQuantidade = false,
      podeAtribuirCarteira = false,
      podeCatalogo = false,
      usuarioId = null,
      equipe = null,
    } = ctx;

    /** Esta vendedora esta no alcance de quem pergunta? */
    const alcanca = (vendedoraId: string): boolean =>
      equipe === null || equipe.includes(vendedoraId);

    /**
     * PODE PEDIR UMA QUEBRA? — 17/11/2026.
     *
     * ==================================================================
     * `verLoja` SOZINHO FECHAVA A PORTA NA CARA DA GERENTE.
     *
     * O canal dela e a Helena, e la o `verLoja` e CRAVADO FALSO — esta
     * escrito no `processar-mensagem-interna`: "o faturamento da loja nao
     * entra pela Helena". Com as quebras penduradas em `verLoja`, a
     * Nathalia nao tinha nenhuma delas onde ela trabalha.
     *
     * E A TRAVA FECHA UM VAZAMENTO: um GERENTE_VENDAS sem `equipe_id`
     * resolve para `equipe = null`, e recorte nulo e a loja inteira. Sem
     * esta condicao, um cadastro incompleto abriria o faturamento sem
     * nenhum sinal — a resposta pareceria correta.
     *
     * O padrao da casa e o mesmo do `verLoja`: um esquecimento TIRA uma
     * resposta, nao ABRE o faturamento.
     * ==================================================================
     */
    const podeQuebrar = verLoja || equipe !== null;

    /**
     * O ALCANCE DA AGENDA — 09/12/2026.
     *
     * ==================================================================
     * A MESMA PERGUNTA DO FATURAMENTO, e a mesma resposta: o recorte
     * EXISTE?
     *
     * `equipe = null` quer dizer "sem recorte", e sem recorte a leitura e a
     * loja inteira. Para a administracao esta certo. Para quem NAO ve a
     * loja, `null` nao e permissao — e cadastro incompleto: um
     * GERENTE_VENDAS sem `equipe_id` leria a agenda de todas as vendedoras
     * sem nenhum sinal, com a resposta parecendo correta.
     *
     * A agenda nasceu em 30/09 sem esta trava porque ate aqui ela nao
     * tinha como vazar nada: era o proximo contato com cliente. Em 08/12
     * ela virou a agenda da PESSOA — visita, feira, com quem e onde.
     *
     * `[]` NAO ALCANCA NINGUEM (a convencao do `daEquipe`), e e esta a
     * segunda tranca: a ferramenta ja nao e declarada ao modelo pelo
     * `gestaoAgendaDisponivel`, mas quem chamar o handler de outro lugar
     * recebe lista vazia em vez da loja.
     * ==================================================================
     */
    const alcanceDaAgenda = alcanceDaAgendaDe(verLoja, equipe);

    /** `null` e a loja; a lista e a equipe. Ver `vendedoras` no port. */
    const recorteDeVendedoras = verLoja ? null : equipe;

    const escopoDaResposta = verLoja ? ('LOJA' as const) : ('EQUIPE' as const);
    return {
      gestaoItensExigeVendedora: !verLoja,
      gestaoEpocaExigeVendedora: !verLoja,
      gestaoPorEmpresaDisponivel: verLoja,
      gestaoPorMetalDisponivel: podeQuebrar,
      gestaoValorDasVendasDisponivel: podeQuebrar,
      gestaoConsignacoesDisponivel: podeQuebrar,
      gestaoDevolucoesDisponivel: podeQuebrar,
      gestaoPorTipoDisponivel: podeQuebrar,
      gestaoPorPedraDisponivel: podeQuebrar,
      gestaoQuemVendePedraDisponivel: podeQuebrar,
      gestaoAgendaDisponivel: podeQuebrar,
      gestaoVendasPorEmpresaDisponivel: verLoja,

      /**
       * A AGENDA, DE UMA OU DA EQUIPE INTEIRA — 30/09/2026.
       *
       * ====================================================================
       * SEM NOME, A EQUIPE. E a mesma assimetria do `funil_de_atendimentos` e
       * do `panorama_de_leads`, e agora tambem aqui.
       *
       * Ate hoje a ferramenta so aceitava UMA vendedora. Em producao um
       * usuario pediu "a agenda de hoje da equipe toda" e ouviu "nao tenho
       * como puxar de uma vez, me passa os nomes" — a agente sendo honesta
       * com um contrato que era estreito demais.
       *
       * Fazer o modelo chamar oito vezes resolveria, mas amarraria a resposta
       * ao numero de voltas do laco: com equipe grande ele bateria o teto e a
       * resposta sairia pela metade. Uma chamada que ja traz todas nao tem
       * esse risco — e custa as mesmas consultas, sem as idas ao modelo.
       * ====================================================================
       *
       * O RECORTE DA GERENTE CONTINUA VALENDO: "equipe toda" e a equipe DELA.
       */
      gestaoAgenda: async ({ vendedora, periodo }) => {
        // A LINHA DA AGENDA, e agora ela comeca pelo TIPO: a lista tem visita,
        // telefonema e feira junto, e sem o tipo quem le nao distingue.
        const linhaDe = (c: {
          tipo: Parameters<typeof rotuloDoTipo>[0];
          comQuem: Parameters<typeof nomeNaAgenda>[0];
          quando: Date;
          lugar: string | null;
          ocasiao: string | null;
        }): string => {
          const quem = nomeNaAgenda(c.comQuem);
          return (
            `${rotuloDoTipo(c.tipo)}${quem ? ` com ${quem}` : ''}` +
            ` — ${formatarQuando(c.quando)}` +
            `${c.lugar ? ` · ${c.lugar}` : ''}` +
            `${c.ocasiao ? ` (${c.ocasiao})` : ''}`
          );
        };

        if (vendedora && vendedora.trim()) {
          // UMA vendedora: o recorte vira lista de uma, e o nome e resolvido
          // pelo `comVendedora` de sempre — com a trava de alcance dele.
          return this.comVendedora(alcanceDaAgenda, vendedora, async (id) =>
            (await this.agenda.daEquipe([id], periodo)).map(linhaDe),
          );
        }

        // ================================================================
        // A EQUIPE INTEIRA EM UMA CONSULTA, e nao uma por vendedora.
        //
        // O RECORTE E O `equipe`, e nao o `recorteDeVendedoras`: e o que esta
        // ferramenta usa desde 30/09 (pelo `alcanca`), e os dois diferem para
        // quem tem `verLoja` E equipe — ali o `recorteDeVendedoras` abriria a
        // loja. Recorte mais estreito e o lado certo para errar.
        // ================================================================
        const todos = await this.agenda.daEquipe(alcanceDaAgenda, periodo);
        const porVendedora = new Map<string, string[]>();
        for (const c of todos) {
          const dela = porVendedora.get(c.vendedoraId) ?? [];
          dela.push(linhaDe(c));
          porVendedora.set(c.vendedoraId, dela);
        }

        const ativas = (await this.vendedoras.listar({ ativo: true })).filter(
          (v) =>
            !!v.id &&
            (alcanceDaAgenda === null || alcanceDaAgenda.includes(v.id)),
        );

        const linhas: string[] = [];
        for (const v of ativas) {
          const dela = porVendedora.get(v.id!) ?? [];
          // QUEM NAO TEM NADA APARECE ASSIM MESMO. Omitir faria a lista
          // parecer a equipe inteira ocupada, e quem le nao teria como
          // distinguir "sem compromisso" de "nao foi consultada".
          linhas.push(
            dela.length === 0
              ? `${v.nome}: nada agendado.`
              : `${v.nome}: ${dela.join('; ')}`,
          );
        }
        return { status: 'OK' as const, linhas };
      },

      /**
       * "Quanto a Bianca vendeu esse mês?" — e O PERÍODO VAI JUNTO.
       *
       * ================================================================
       * UM BURACO NA INSTRUÇÃO VIRA UMA FRASE INVENTADA — 18/11/2026.
       *
       * Às 11:11 a agente respondeu *"a Bianca fez 6 vendas NOS ÚLTIMOS
       * 30 DIAS"* para a pergunta *"quanto a Bianca vendeu esse mês?"*.
       * Os números estavam certos e a janela também — `MES` é
       * `setDate(1)`, do dia primeiro até agora. O que faltava era dizer
       * QUAL janela foi usada: o texto que ia ao modelo tinha a linha e o
       * nome, e mais nada.
       *
       * Ele repassou os números exatamente como estavam, e inventou a
       * moldura. E a moldura inventada soa igual às verdadeiras.
       *
       * O CAMINHO AGORA É O MESMO DE "QUANTO A LOJA VENDEU": o
       * `valorDasVendas` já devolve o rótulo do período e já aplica a
       * venda limpa. O recorte vira uma lista de uma — o mesmo parâmetro
       * que dá à gerente só o time dela.
       * ================================================================
       */
      gestaoVendas: async ({ vendedora, periodo, de, ate }) => {
        let rotulo = '';
        const r = await this.comVendedora(equipe, vendedora, async (id) => {
          const datas = datasDeRecorte(de, ate);
          const v = await this.consultarVendas.valorDasVendas(
            datas ? undefined : (periodo ?? 'MES'),
            datas?.de,
            datas?.ate,
            undefined,
            [id],
          );
          rotulo = v.periodo;
          if (v.quantidade === 0) return [];
          return [
            `${v.quantidade} ${v.quantidade === 1 ? 'venda' : 'vendas'}, ` +
              `${moeda(v.bruto)}, ticket médio ${moeda(v.ticketMedio)}`,
          ];
        });
        return rotulo ? { ...r, periodo: rotulo } : r;
      },

      // ====================================================================
      // A ESTRATÉGIA DE VENDAS — RF38, 22/10/2026.
      //
      // *"A gerente de vendas pergunta: monte uma estratégia de vendas para a
      // Camila. Você tem acesso às vendas delas, à carteira de clientes
      // delas — então com base nisso pode montar um plano de vendas dela ou
      // de qualquer outro usuário."*
      //
      // PASSA PELO `comVendedora` como todas as outras: quem gerencia um time
      // só alcança o time dela, e o nome ambíguo vira pergunta em vez de
      // palpite. O dossiê vai num pedaço só — quem escreve o plano é a
      // agente, e o texto dela precisa das seções inteiras, não de uma lista
      // picada.
      // ====================================================================
      gestaoEstrategia: async ({ vendedora }) =>
        this.comVendedora(equipe, vendedora, async (id, codigoErp, nome) => [
          await this.estrategia.montar(id, nome, codigoErp),
        ]),

      gestaoMetas: async ({ vendedora }) =>
        this.comVendedora(equipe, vendedora, async (id) => {
          const metas = await this.desempenho.metas(id);
          return metas.map((m) =>
            m.batida
              ? `${m.descricao}: alvo ${moeda(m.alvo)}, já batida — realizado ${moeda(m.realizado)} (${m.percentual}%)`
              : `${m.descricao}: alvo ${moeda(m.alvo)}, realizado ${moeda(m.realizado)} (${m.percentual}%), faltam ${moeda(m.restante)} até ${m.prazo.toLocaleDateString('pt-BR')}`,
          );
        }),

      /**
       * A CARTEIRA PARADA, EM PAGINAS DE VINTE — 05/10/2026.
       *
       * A gestora pediu quem esta parado na carteira da Keyciane. Eram 97, a
       * ferramenta devolvia dez, e nao havia como chegar ao decimo primeiro:
       * a agente respondeu "nao consigo avancar por aqui", que era verdade e
       * nao servia. Lista de trabalho se trabalha inteira.
       *
       * O `aPartirDe` e quantos PULAR, e nao o numero da pagina: o modelo le
       * "ja te mandei 20 de 97" e pede os proximos com 20. Pedir pagina 2
       * obrigaria ele a saber o tamanho da pagina, que e detalhe nosso.
       */
      gestaoCarteira: async ({ vendedora, meses, aPartirDe }) => {
        // A carteira e por CODIGO DO ERP, e nao por id. Vendedora sem codigo
        // simplesmente nao tem carteira — o use case devolve vazio.
        let total = 0;
        let pulados = 0;
        const r = await this.comVendedora(
          equipe,
          vendedora,
          async (_id, codigoErp) => {
            // A data de corte vem pronta desde 01/10 — ver `dataDeCorte`.
            const desde = dataDeCorte({ meses });
            // ========================================================
            // A GESTAO VE A DATA REAL, mesmo perguntando de UMA pessoa
            // — D2, 02/12/2026. "Sem comprar" e lista de quem ligar, e
            // quem decide a ligacao precisa saber que o cliente comprou,
            // ainda que com outra vendedora. E a unica das quatro em que
            // os dois canais olham numeros diferentes.
            // ========================================================
            if (!codigoErp) return [];
            const escopo = {
              tipo: 'CARTEIRA',
              vendedoraCodigoErp: codigoErp,
            } as const;
            // ========================================================
            // O ARQUIVO LEVA A LISTA INTEIRA — 27/10/2026.
            //
            // Uma consulta a mais, em paralelo, como a de peças de
            // 23/10: a da conversa respeita a página que ela pediu, e a
            // do arquivo começa do princípio e vai até o teto.
            // ========================================================
            const [pagina, paraOArquivo] = await Promise.all([
              this.carteira.semComprar(escopo, desde, aPartirDe),
              this.carteira.semComprar(escopo, desde, 0, TETO_DO_ARQUIVO),
            ]);
            total = pagina.total;
            pulados = pagina.deslocamento ?? 0;

            this.ultimoRelatorio.guardar(chaveDaConversa, {
              titulo: tituloComRecorte(
                'Clientes sem comprar',
                recorteDoPedido({ vendedora, meses }),
              ),
              posicao: `Posição em ${agoraPorExtenso()}`,
              colunas: [
                { chave: 'cliente', titulo: 'Cliente', peso: 3 },
                {
                  chave: 'ultima',
                  titulo: 'Última compra',
                  peso: 1.2,
                  mono: true,
                },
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
              geradoPor: solicitante ?? undefined,
            });

            return pagina.clientes.map((c) =>
              c.ultimaCompra
                ? `${c.nome} — última compra em ${c.ultimaCompra.toLocaleDateString('pt-BR')}, ${c.quantidade} ${c.quantidade === 1 ? 'compra' : 'compras'} no total`
                : `${c.nome} — nunca comprou`,
            );
          },
        );
        return { ...r, total, aPartirDe: pulados };
      },

      /**
       * "Quem mais compra no Natal?" — da loja ou de uma vendedora.
       *
       * A MESMA GUARDA DO `gestaoItens`, pelo mesmo motivo: o schema ja pede
       * a vendedora quando falta `verLoja`, mas schema e PEDIDO — vale
       * enquanto ninguem mexer na lista de tools, e quem mexer nao vai lembrar
       * deste arquivo. Duas barreiras independentes para o mesmo erro, que e
       * silencioso: entregar a clientela da loja a quem nao pode ve-la nao
       * levanta excecao nenhuma.
       */
      /**
       * "Quais as compras da cliente 00376?", "as vendas do Marco em setembro",
       * "quais peças tinha a venda 1157?"
       *
       * PELO MENOS UM RECORTE FORTE — cliente, vendedora ou documento. Periodo
       * sozinho devolveria a loja inteira do mes, que e outra pergunta e tem
       * ferramenta propria.
       */
      gestaoVendasDetalhadas: async ({
        cliente,
        vendedora,
        documento,
        empresa,
        periodo,
        de,
        ate,
        somente,
        quantas,
      }) => {
        // ================================================================
        // A EMPRESA SO E RECORTE PARA QUEM VE A LOJA — 26/10/2026.
        //
        // Segunda barreira do mesmo portao: sem `verLoja` o parametro nem e
        // declarado ao modelo (ver `gestaoVendasPorEmpresaDisponivel`), e
        // aqui ele e IGNORADO se vier assim mesmo. Schema e PEDIDO; isto e
        // regra — mesmo desenho do `itens_mais_vendidos`.
        //
        // IGNORAR, E NAO RECUSAR COM EXPLICACAO: "voce nao pode ver essa
        // filial" confirmaria o que a pergunta queria saber. Sem recorte, a
        // ferramenta diz que falta recorte, que e a verdade dela.
        // ================================================================
        const empresaPedida = verLoja ? empresa?.trim() : undefined;

        // ================================================================
        // O PERIODO PASSOU A SER RECORTE — 30/10/2026, pedido dele.
        //
        // *"Quando a gestão quiser ver todas as vendas do mês de outubro (ou
        //   outro mês/período), você pode listar tudo. Não é preciso
        //   perguntar qual a vendedora."*
        //
        // ================================================================
        // A REGRA ANTIGA E DE 02/10, E O MUNDO MUDOU EM 27/10.
        //
        // Ela nasceu quando o teto da lista era 500, e "periodo sozinho
        // devolveria a loja inteira do mes" era um perigo de verdade. Desde
        // 27/10 a lista inteira E O PADRAO, e o teto e `TETO_DE_LISTA`, que
        // vale 20.000.
        //
        // A MEDIDA QUE FECHA O ARGUMENTO: outubro de 2026 tem DEZENOVE
        // vendas, e o historico inteiro desde 2023 tem 1.412. "A loja
        // inteira do mes" custa dezenove linhas.
        //
        // E O PRECO DA REGRA VELHA ERA PIOR QUE A LISTA: ele pediu "as
        // vendas de todas as vendedoras em outubro", ela pediu o nome, ele
        // insistiu duas vezes — e no fim ela chamou esta ferramenta UMA VEZ
        // POR VENDEDORA, oito vezes. O titulo saiu com oito recortes
        // emendados e o rodape repetido sete.
        // ================================================================
        const temRecorte = Boolean(
          cliente?.trim() ||
          vendedora?.trim() ||
          documento?.trim() ||
          empresaPedida ||
          periodo ||
          (de?.trim() && ate?.trim()),
        );
        if (!temRecorte) {
          return { status: 'EXIGE_RECORTE', linhas: [] };
        }

        // ---- a vendedora, se veio -------------------------------------
        let vendedoraId: string | null = null;
        if (vendedora?.trim()) {
          const r = await this.resolverVendedora.execute(vendedora);
          if (r.status === 'AMBIGUA') {
            return {
              status: 'AMBIGUA',
              sobre: 'vendedora',
              linhas: [],
              nomes: r.nomes,
            };
          }
          if (r.status === 'NAO_ENCONTRADA') {
            return {
              status: 'NAO_ENCONTRADA',
              sobre: 'vendedora',
              linhas: [],
              nomes: r.sugestoes,
            };
          }
          // Fora da equipe responde como "nao achei" — dizer "voce nao pode ver
          // a Fulana" confirmaria que a Fulana existe.
          if (!alcanca(r.id)) {
            return { status: 'NAO_ENCONTRADA', sobre: 'vendedora', linhas: [] };
          }
          vendedoraId = r.id;
        }

        // ---- o cliente, se veio ---------------------------------------
        let clienteId: string | null = null;
        if (cliente?.trim()) {
          const termo = cliente.trim();
          // SO DIGITOS E CODIGO. "00376" e um cadastro; "Mariana" e um nome.
          const achados = /^\d+$/.test(termo)
            ? [await this.clientes.buscarPorCodigoErp(termo)].filter(
                (c): c is NonNullable<typeof c> => c !== null,
              )
            : await this.clientes.buscarPorNomeParcial(termo, 11);

          if (achados.length === 0) {
            return { status: 'NAO_ENCONTRADA', sobre: 'cliente', linhas: [] };
          }
          if (achados.length > 1) {
            // A LISTA, E NAO UMA ESCOLHA. Ha 17 clientes chamadas Mariana —
            // escolher a primeira responderia com confianca sobre a pessoa
            // errada.
            return {
              status: 'AMBIGUA',
              sobre: 'cliente',
              linhas: [],
              nomes: achados.map(
                (c) => `${c.nome} (${c.codigoErp ?? 'sem código'})`,
              ),
            };
          }
          clienteId = achados[0].id ?? null;
        }

        // ---- a empresa, se veio ---------------------------------------
        //
        // EM 02/10 A DECISAO FOI NAO RESOLVER NOME DE EMPRESA: o
        // faturamento devolve a quebra inteira justamente para nao ter de
        // entender "MP", "a de metais" e "MP Comercio" como a mesma coisa.
        // Aqui nao ha essa saida — a lista uma a uma de seis empresas nao
        // cabe numa resposta —, entao o nome se resolve, com a MESMA regra
        // de ambiguidade do cliente e da vendedora: a lista, nunca um
        // palpite.
        let empresaId: string | null = null;
        let empresaNome: string | null = null;
        if (empresaPedida) {
          // ================================================================
          // O NOME EXATO GANHA — 28/10/2026.
          //
          // A busca e por PEDACO (ILIKE %termo%), e "AT JEWEL LTDA" e comeco
          // de "AT JEWEL LTDA - SP". Resultado: a maior empresa da casa, com
          // 1.110 vendas desde 2023, era INALCANCAVEL por qualquer frase —
          // por mais exato que alguem escrevesse, voltava a mesma lista. A
          // gestora so conseguia a filial de SP, que tem duas vendas.
          //
          // A regra ja existia no `resolver-vendedora-por-nome`, e agora mora
          // em `shared/texto/nome-exato` para os dois usarem a mesma.
          // Pedaco que casa duas SEGUE ambiguo: isso e pergunta de verdade.
          // ================================================================
          // E O FILTRO SAIU DO SQL — 28/10/2026, pelo TRACO.
          //
          // Era `listar({ busca })`, que vira `ILIKE '%termo%'` cru. O modelo
          // escreve "AT JEWEL LTDA — SP" com travessao, o banco guarda hifen,
          // e a consulta voltava VAZIA: *"nao encontrei uma empresa com esse
          // nome"*, com a empresa existindo. Medido na conversa de verdade.
          //
          // Sao OITO empresas. Trazer as oito e casar em memoria custa menos
          // que qualquer truque de SQL e passa pela MESMA normalizacao do
          // acento, da caixa e do traco — a do `nome-exato`. ILIKE nao
          // normaliza nada, e cada coisa que ele nao normaliza e um beco.
          // ================================================================
          const ativas = await this.empresas.listar({ ativo: true });
          const candidatas = preferirExato(
            ativas.filter((e) =>
              casaComNome(e.nome, empresaPedida, APELIDOS_DE_EMPRESA),
            ),
            empresaPedida,
            (e) => e.nome,
          );
          if (candidatas.length === 0) {
            return { status: 'NAO_ENCONTRADA', sobre: 'empresa', linhas: [] };
          }
          if (candidatas.length > 1) {
            return {
              status: 'AMBIGUA',
              sobre: 'empresa',
              linhas: [],
              nomes: candidatas.map((e) => e.nome),
            };
          }
          empresaId = candidatas[0].id ?? null;
          empresaNome = candidatas[0].nome;
        }

        const datas = datasDeRecorte(de, ate);
        // ================================================================
        // UMA CONSULTA SO, E ELA TRAZ O DO ARQUIVO — 27/10/2026.
        //
        // *"Nao ficou nenhuma lista guardada para exportar... o PDF
        // anterior so trouxe 2026"* — e, pior, so DEZ de 43. A conversa
        // mostra dez porque mensagem de WhatsApp nao comporta mais; o
        // ARQUIVO existe justamente para levar o que nao cabe ali.
        //
        // Pedir as 500 e cortar as dez em memoria sai mais barato que duas
        // consultas — o `total` vem do `count(*) OVER ()` e nao depende do
        // limite, entao o "de 43 no total" continua verdadeiro.
        // ================================================================
        const r = await this.consultarVendas.detalhadas(
          {
            clienteId,
            vendedoraId,
            empresaId,
            documento,
            recorte: datas ? undefined : periodo,
            de: datas?.de,
            ate: datas?.ate,
            // DEVOLUCAO SO SE PERGUNTAREM — 27/10/2026. Ver
            // `FiltroVendasDetalhadas.status`.
            status: somente ?? 'CONCLUIDAS',
          },
          // QUANTAS ELA PEDIU MANDA NA CONSULTA — 28/10/2026.
          //
          // Omitido, o teto da casa: a lista sai inteira. Com numero, o
          // corte e aqui, e nao na frase — so assim o PDF seguinte leva as
          // dez que ela pediu, e nao as 223 que existem. *"O PDF que ela
          // consultou."*
          quantas ?? TETO_DO_ARQUIVO,
        );
        // E A CONVERSA MOSTRA O MESMO: pedindo cinco, nao ha o que a
        // conversa esconda, e a entrega automatica nao tem o que
        // acrescentar (ver `quantasNaoForamMostradas`).
        const naConversa = r.vendas.slice(
          0,
          quantas ?? MAXIMO_VENDAS_DETALHADAS,
        );

        // ================================================================
        // A TABELA FICA GUARDADA, e o texto segue como sempre — RF36/RF37.
        //
        // O modelo recebe as mesmas linhas de antes; o que muda e que a
        // MESMA consulta deixa pronta a versao tabular. Quando ela disser
        // "manda em PDF", o arquivo sai DAQUI, e nao do que o modelo
        // escreveu. E a escolha (b) de 24/09.
        // ================================================================
        // ================================================================
        // O MESMO PERIODO DA O MESMO NUMERO — 18/11/2026.
        //
        // As 10:24, em producao, duas ferramentas responderam a mesma
        // pergunta com dois valores:
        //
        //   "qual o VALOR das vendas desse mes"  -> R$ 1.860.578,00
        //   "QUAIS as vendas desse mes"          -> rodape R$ 1.893.544,00
        //
        // Os dois estavam certos pela propria regra — um descontava a
        // devolucao do periodo, o outro somava as linhas visiveis —, e e
        // por isso que o defeito e grave: ninguem consegue dizer qual mente
        // olhando so a tela. Decisao do Lucas: *"todas as ferramentas que
        // falam vendas e retornam valores tem que estar alinhadas"*.
        //
        // O ALINHAMENTO VEIO PELA OUTRA PONTA: o `valor_das_vendas` passou a
        // falar a VENDA LIMPA, que e exatamente o que esta soma ja fazia. O
        // rodape nao mudou; mudou quem estava fora de passo com ele.
        //
        // A soma vai no rodape da tabela E na frase do modelo. Duas contas
        // separadas poderiam divergir — e foi o que aconteceu.
        // ================================================================
        const somaDasVendas = moeda(
          r.vendas.reduce(
            (n, v) => n + (v.status === 'devolvida' ? -v.valor : v.valor),
            0,
          ),
        );

        this.ultimoRelatorio.guardar(
          chaveDaConversa,
          {
            titulo: tituloDeVendas(cliente, vendedora, documento, empresaNome, {
              periodo,
              de,
              ate,
              somente,
            }),
            posicao: `Posição em ${agoraPorExtenso()}`,
            paisagem: true,
            colunas: [
              // A DATA CABE INTEIRA EM 8pt — 27/10/2026. Com 0.8 ela sobrava
              // 40pt uteis para "11/08/2026", que pede 48; o renderizador
              // encolheria a fonte e a coluna ficaria menor que as outras. Os
              // 0.2 saem das peças, que são o texto mais folgado da tabela.
              { chave: 'data', titulo: 'Data', peso: 1, mono: true },
              { chave: 'documento', titulo: 'Doc', peso: 0.7, mono: true },
              { chave: 'cliente', titulo: 'Cliente', peso: 2.2 },
              { chave: 'pecas', titulo: 'Peças', peso: 3.15 },
              { chave: 'vendedora', titulo: 'Vendedora', peso: 1.4 },
              { chave: 'status', titulo: 'Status', peso: 0.9 },
              {
                // E O CENTAVO PEDIU MAIS TRÊS CARACTERES — 28/10/2026.
                //
                // Medido com o pdfkit, em paisagem: com 1.1 a coluna tinha
                // 60,7pt úteis, e "R$ 11.967.058,00" pede 76,8. O renderizador
                // não corta número — ele ENCOLHE a fonte (regra de 21/10) —,
                // então o rodapé sairia a 6,3pt ao lado de vizinhos de 8pt. E a
                // linha que mais encolhe é justamente a do TOTAL, que é a que
                // alguém confere.
                //
                // Com 1.35 sobram 78,1pt e o maior valor cabe em 8pt cheios. Os
                // 0,25 saem das peças, que seguem com 203pt — de longe a coluna
                // mais folgada, e texto livre, que encurta sem mentir.
                chave: 'valor',
                titulo: 'Total',
                peso: 1.35,
                alinhamento: 'direita',
                mono: true,
              },
            ],
            linhas: r.vendas.map((v) => ({
              data: v.data.toLocaleDateString('pt-BR'),
              // COAGIDO: o documento vem NUMERO do Postgres, e foi ele que
              // derrubou o primeiro PDF de verdade em 21/10. O renderizador ja
              // se protege; aqui o tipo volta a dizer a verdade.
              documento: v.documento ? String(v.documento) : '—',
              cliente: v.cliente ?? '—',
              pecas:
                v.itens
                  .map(
                    (i) =>
                      `${Number.isInteger(i.quantidade) ? i.quantidade : i.quantidade.toFixed(2)}x ${i.nome}`,
                  )
                  .join(' · ') || '—',
              vendedora: v.vendedora ?? '—',
              status: v.status === 'devolvida' ? 'Devolvida' : 'Concluída',
              valor: moeda(v.valor),
            })),
            total: { data: 'Total', valor: somaDasVendas },
            exibindo:
              r.total > r.vendas.length
                ? { mostradas: r.vendas.length, total: r.total }
                : undefined,
            nota: notaDeVendas(somente),
            geradoPor: solicitante ?? undefined,
          },
          {
            // A LISTA DESTA FERRAMENTA NÃO APARECE NA CONVERSA — 17/11/2026.
            //
            // A descrição manda o modelo não repetir a lista, então o texto
            // que esta ferramenta devolve é só para ele. Sem esta marca, o
            // portão da entrega descontava essas linhas como "já vistas" e
            // duas vendas em novembro não chegaram à gestão.
            listaNaoAparece: true,
          },
        );

        return {
          status: 'OK' as const,
          // O MODELO CONTINUA RECEBENDO DEZ: o que mudou e o arquivo.
          linhas: naConversa.map(linhaDaVenda),
          total: r.total,
          somente,
          // A SOMA VAI JUNTO — 28/10/2026. Nos a calculamos para o rodape;
          // nao da-la ao modelo era o que obrigava "as vendas" a escolher
          // entre o numero e a lista. Ver `soma` no port.
          soma: somaDasVendas,
          quantasPedidas: quantas,
        };
      },

      /**
       * "Qual a receita da MP Comercio?", "faturamento por empresa".
       *
       * A SEGUNDA BARREIRA: o schema so e oferecido a quem ve a loja, e aqui
       * se confere de novo. Schema e pedido, nao permissao.
       */
      gestaoPorEmpresa: async ({ periodo, de, ate }) => {
        if (!verLoja) {
          return { status: 'INDISPONIVEL' as const, linhas: [] };
        }
        const datas = datasDeRecorte(de, ate);
        const linhas = await this.consultarVendas.porEmpresa(
          datas ? undefined : periodo,
          datas?.de,
          datas?.ate,
        );
        return { status: 'OK' as const, linhas: linhas.map(linhaDaEmpresa) };
      },

      /**
       * "O que vende mais, ouro branco ou amarelo?" — 16/11/2026.
       *
       * A SEGUNDA BARREIRA, como no `gestaoPorEmpresa` logo acima: o schema
       * so e oferecido a quem ve a loja, e aqui se confere de novo. Schema e
       * pedido, nao permissao.
       */

      /**
       * "Valor das vendas desse mes" — 17/11/2026. Os numeros e nada mais.
       *
       * A MESMA TRAVA DAS QUEBRAS: dinheiro da loja para quem a enxerga, e o
       * do time para a gerente. Ver `podeQuebrar`.
       */

      /**
       * "Quantas consignacoes tivemos em novembro?" — 18/11/2026.
       *
       * A MESMA TRAVA DAS QUEBRAS: e movimento de mercadoria da loja, e
       * quem nao alcanca loja nem equipe nao recebe a ferramenta.
       */
      gestaoConsignacoes: async ({ periodo, de, ate }) => {
        if (!podeQuebrar) {
          return {
            status: 'INDISPONIVEL' as const,
            linhas: [],
            periodo: '',
            escopo: escopoDaResposta,
          };
        }
        const datas = datasDeRecorte(de, ate);
        const c = await this.consultarVendas.consignacoes(
          datas ? undefined : periodo,
          datas?.de,
          datas?.ate,
          undefined,
          recorteDeVendedoras,
        );
        return {
          status: 'OK' as const,
          linhas: linhasDeConsignacao(c),
          periodo: c.periodo,
          escopo: escopoDaResposta,
        };
      },

      /**
       * "Quantas pecas devolvidas em novembro?" — 18/11/2026.
       *
       * NASCEU DE UMA TABELA QUE NINGUEM PEDIU. Ver `devolucoes.spec.ts`:
       * a pergunta era um numero e a resposta veio com a listagem inteira
       * atras, porque devolucao so existia dentro do
       * `gestaoVendasDetalhadas`, que imprime sempre que e chamado.
       *
       * A MESMA TRAVA DA CONSIGNACAO: e movimento da loja.
       */
      gestaoDevolucoes: async ({ periodo, de, ate }) => {
        if (!podeQuebrar) {
          return {
            status: 'INDISPONIVEL' as const,
            linhas: [],
            periodo: '',
            escopo: escopoDaResposta,
          };
        }
        const datas = datasDeRecorte(de, ate);
        const d = await this.consultarVendas.devolucoes(
          datas ? undefined : periodo,
          datas?.de,
          datas?.ate,
          undefined,
          recorteDeVendedoras,
        );
        return {
          status: 'OK' as const,
          linhas: linhasDeDevolucao(d),
          periodo: d.periodo,
          escopo: escopoDaResposta,
        };
      },

      gestaoValorDasVendas: async ({ periodo, de, ate }) => {
        if (!podeQuebrar) {
          return {
            status: 'INDISPONIVEL' as const,
            linhas: [],
            periodo: '',
            escopo: escopoDaResposta,
          };
        }
        const datas = datasDeRecorte(de, ate);
        const v = await this.consultarVendas.valorDasVendas(
          datas ? undefined : periodo,
          datas?.de,
          datas?.ate,
          undefined,
          recorteDeVendedoras,
        );
        return {
          status: 'OK' as const,
          linhas: linhasDoValor(v),
          periodo: v.periodo,
          escopo: escopoDaResposta,
        };
      },

      gestaoPorMetal: async ({ periodo, de, ate }) => {
        if (!podeQuebrar) {
          return {
            status: 'INDISPONIVEL' as const,
            linhas: [],
            periodo: '',
            escopo: escopoDaResposta,
          };
        }
        const datas = datasDeRecorte(de, ate);
        const quebra = await this.consultarVendas.porMetal(
          datas ? undefined : periodo,
          datas?.de,
          datas?.ate,
          undefined,
          recorteDeVendedoras,
        );
        return {
          status: 'OK' as const,
          linhas: quebra.linhas.map(linhaDoMetal),
          periodo: quebra.periodo,
          escopo: escopoDaResposta,
        };
      },
      /**
       * "Quantas peças de cada tipo?" — 16/11/2026.
       *
       * A SEGUNDA BARREIRA, como no `gestaoPorMetal` logo acima: o schema só
       * é oferecido a quem vê a loja, e aqui se confere de novo.
       */
      gestaoPorTipo: async ({ periodo, de, ate, compararAnoAnterior }) => {
        if (!podeQuebrar) {
          return {
            status: 'INDISPONIVEL' as const,
            linhas: [],
            total: null,
            foraDaJoia: [],
            periodo: '',
            escopo: escopoDaResposta,
          };
        }
        const datas = datasDeRecorte(de, ate);
        const quebra = await this.consultarVendas.porTipo(
          datas ? undefined : periodo,
          datas?.de,
          datas?.ate,
          compararAnoAnterior ?? false,
          undefined,
          recorteDeVendedoras,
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
          escopo: escopoDaResposta,
        };
      },

      /** "Qual pedra sai mais?" — 16/11/2026. A mesma barreira. */
      gestaoPorPedra: async ({ periodo, de, ate, compararAnoAnterior }) => {
        if (!podeQuebrar) {
          return {
            status: 'INDISPONIVEL' as const,
            linhas: [],
            nota: null,
            periodo: '',
            escopo: escopoDaResposta,
          };
        }
        const datas = datasDeRecorte(de, ate);
        const quebra = await this.consultarVendas.porPedra(
          datas ? undefined : periodo,
          datas?.de,
          datas?.ate,
          compararAnoAnterior ?? false,
          undefined,
          recorteDeVendedoras,
        );
        return {
          status: 'OK' as const,
          linhas: quebra.linhas.map((l) => linhaDaPedra(l, quebra)),
          nota: quebra.linhas.length
            ? `Foram ${pecas(quebra.pecasComPedra, 'peça')} com pedra no período. Uma peça com duas pedras conta nas duas, então a soma das linhas passa desse número.`
            : null,
          periodo: quebra.periodo,
          escopo: escopoDaResposta,
        };
      },

      /**
       * "Quem vendeu mais diamante?" — 16/11/2026. A mesma barreira dupla.
       */
      gestaoQuemVendePedra: async ({ pedra, periodo, de, ate, limite }) => {
        if (!podeQuebrar) {
          return {
            status: 'INDISPONIVEL' as const,
            pedra: null,
            linhas: [],
            pedras: [],
            periodo: '',
            escopo: escopoDaResposta,
          };
        }
        const datas = datasDeRecorte(de, ate);
        const r = await this.consultarVendas.quemVendeuPedra(
          pedra,
          datas ? undefined : periodo,
          datas?.de,
          datas?.ate,
          limite,
          undefined,
          recorteDeVendedoras,
        );
        return {
          status: r.status,
          pedra: r.pedra,
          linhas: r.linhas.map(linhaDaVendedoraComPedra),
          pedras: r.pedras,
          periodo: r.periodo,
          escopo: escopoDaResposta,
        };
      },

      gestaoEpoca: async ({ vendedora, mes, dataComemorativa }) => {
        if (!verLoja && !vendedora?.trim()) {
          return { status: 'EXIGE_VENDEDORA', linhas: [] };
        }

        const recorte = {
          mes,
          dataComemorativa: dataComemorativa as NomeComemorativo | undefined,
        };

        // O ARQUIVO LEVA A LISTA INTEIRA — 27/10/2026. Uma consulta so,
        // com o teto do arquivo; a conversa fica com os vinte primeiros.
        if (vendedora?.trim()) {
          let total = 0;
          const r = await this.comVendedora(equipe, vendedora, async (id) => {
            // COM NOME, E A VENDA DELA — a mesma regra do
            // `melhores_da_vendedora`, e o mesmo numero que ela ouve.
            const pagina = await this.carteira.porEpoca(
              { tipo: 'VENDI_EU', vendedoraId: id },
              recorte,
              TETO_DO_ARQUIVO,
            );
            total = pagina.total;

            this.ultimoRelatorio.guardar(chaveDaConversa, {
              titulo: tituloComRecorte(
                'Clientes por época',
                recorteDoPedido({ vendedora, mes, dataComemorativa }),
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
                {
                  chave: 'ultima',
                  titulo: 'Última compra',
                  peso: 1.2,
                  mono: true,
                },
              ],
              linhas: pagina.clientes.map((c) => ({
                cliente: c.nome,
                compras: String(c.quantidade),
                anos: String(c.anos),
                valor: moeda(c.valorTotal),
                ultima: c.ultimaCompra
                  ? c.ultimaCompra.toLocaleDateString('pt-BR')
                  : '—',
              })),
              exibindo:
                pagina.total > pagina.clientes.length
                  ? { mostradas: pagina.clientes.length, total: pagina.total }
                  : undefined,
              geradoPor: solicitante ?? undefined,
            });

            return pagina.clientes
              .slice(0, CLIENTES_NA_CONVERSA)
              .map(linhaDaEpoca);
          });
          return { ...r, total };
        }

        // SEM NOME, A LOJA — e ela continua sendo escrita com todas as
        // letras. O metodo `porEpocaDaLoja` sumiu em 02/12/2026 porque o
        // discriminante passou a dar a mesma garantia pelo tipo.
        const pagina = await this.carteira.porEpoca(
          { tipo: 'LOJA' },
          recorte,
          TETO_DO_ARQUIVO,
        );
        this.ultimoRelatorio.guardar(chaveDaConversa, {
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
          linhas: pagina.clientes.map((c) => ({
            cliente: c.nome,
            compras: String(c.quantidade),
            anos: String(c.anos),
            valor: moeda(c.valorTotal),
            ultima: c.ultimaCompra
              ? c.ultimaCompra.toLocaleDateString('pt-BR')
              : '—',
          })),
          exibindo:
            pagina.total > pagina.clientes.length
              ? { mostradas: pagina.clientes.length, total: pagina.total }
              : undefined,
          geradoPor: solicitante ?? undefined,
        });
        return {
          status: 'OK' as const,
          linhas: pagina.clientes
            .slice(0, CLIENTES_NA_CONVERSA)
            .map(linhaDaEpoca),
          total: pagina.total,
        };
      },

      /**
       * ================================================================
       * O ANO FECHADO E O ARQUIVO INTEIRO — 27/10/2026.
       *
       * *"As compras dos clientes da Ylka em 2025 e 2026, com a
       * quantidade de pecas em cada ano."* Duas coisas faltavam:
       *
       *   1. so havia `ultimosMeses`, que conta de hoje para tras — e com
       *      ele nao se pergunta "2025";
       *   2. o arquivo levava os mesmos vinte da conversa.
       * ================================================================
       */
      gestaoMelhores: async ({
        vendedora,
        categoria,
        ultimosMeses,
        de,
        ate,
      }) => {
        let total = 0;
        const datas = datasDeRecorte(de, ate);
        const r = await this.comVendedora(equipe, vendedora, async (id) => {
          // O MESMO ESCOPO QUE A HELENA MONTA — 02/12/2026. A pergunta
          // aqui SEMPRE tem nome (`melhores_da_vendedora` exige), entao
          // nao existe caso LOJA: e sempre o que aquela pessoa vendeu, e
          // o numero tem de ser o mesmo que ela ouve no canal dela.
          const pagina = await this.carteira.maioresCompradores(
            { tipo: 'VENDI_EU', vendedoraId: id },
            {
              categoria,
              // AS DUAS PONTAS GANHAM: pedir "2025" e `ultimosMeses` ao
              // mesmo tempo daria uma janela que ninguem pediu.
              ultimosMeses: datas ? undefined : ultimosMeses,
              de: datas?.de,
              ate: datas?.ate,
              // O ARQUIVO LEVA TODO MUNDO — ver `TETO_DO_ARQUIVO`.
              limite: TETO_DO_ARQUIVO,
            },
          );
          total = pagina.total;
          const unidade = categoria ? 'peça' : 'compra';
          const plural = (q: number) =>
            `${q} ${q === 1 ? unidade : unidade + 's'}`;
          const naConversa = pagina.clientes.slice(0, MELHORES_NA_CONVERSA);

          // A TABELA DO ARQUIVO E A LISTA INTEIRA, e nao a pagina.
          this.ultimoRelatorio.guardar(chaveDaConversa, {
            titulo: tituloComRecorte(
              'Melhores clientes',
              recorteDoPedido({ vendedora, categoria, de, ate, ultimosMeses }),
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
              {
                chave: 'ultima',
                titulo: 'Última compra',
                peso: 1.2,
                mono: true,
              },
            ],
            linhas: pagina.clientes.map((c) => ({
              cliente: c.nome,
              quantidade: String(c.quantidade),
              valor: moeda(c.valorTotal),
              ultima: c.ultimaCompra
                ? c.ultimaCompra.toLocaleDateString('pt-BR')
                : '—',
            })),
            exibindo:
              total > pagina.clientes.length
                ? { mostradas: pagina.clientes.length, total }
                : undefined,
            geradoPor: solicitante ?? undefined,
          });

          return naConversa.map(
            (c) =>
              `${c.nome} — ${plural(c.quantidade)}, ${moeda(c.valorTotal)}`,
          );
        });
        return { ...r, total };
      },

      /**
       * ================================================================
       * AS COMPRAS DE CADA CLIENTE, ANO A ANO — 27/10/2026.
       *
       * O PEDIDO, NAS PALAVRAS DE QUEM PEDIU:
       *
       *   "Organizar por cliente, em ordem alfabetica, mostrando a
       *    quantidade de pecas compradas em cada ano, o valor das compras
       *    e o total dos dois anos."
       *
       * Nenhuma ferramenta respondia isso. "2025 e 2026" numa janela so
       * devolvia a SOMA — e a soma apaga a comparacao que a pergunta pediu.
       * Um ano de cada vez funcionava na conversa e nao no arquivo: a
       * segunda tabela escrevia por cima da primeira, e o PDF saia com um
       * ano so.
       *
       * UMA CHAMADA, UMA TABELA, UM PDF.
       * ================================================================
       *
       * SEM PERIODO, OS DOIS ULTIMOS ANOS: e a pergunta que aparece — "o
       * ano passado e este". Exigir datas seria pedir ISO a quem perguntou
       * em portugues.
       */
      gestaoClientesPorAno: async ({ vendedora, de, ate }) => {
        const datas = datasDeRecorte(de, ate) ?? janelaDosDoisAnos();
        let total = 0;
        let anos: number[] = [];
        const r = await this.comVendedora(equipe, vendedora, async (id) => {
          // D7, 02/12/2026: e pergunta de desempenho COM NOME, entao conta
          // so o que ela vendeu — a mesma regra do `melhores_da_vendedora`.
          const pagina = await this.carteira.comprasPorAno(
            { tipo: 'VENDI_EU', vendedoraId: id },
            {
              de: datas.de,
              ate: datas.ate,
              // O ARQUIVO LEVA TODO MUNDO; a conversa fica com os vinte.
              limite: TETO_DO_ARQUIVO,
            },
          );
          total = pagina.total;
          anos = pagina.anos;

          // DUAS COLUNAS POR ANO, montadas a partir da JANELA. Com dois
          // anos sao seis colunas, e dai para cima a folha vai deitada.
          const colunas: ColunaDoRelatorio[] = [
            { chave: 'cliente', titulo: 'Cliente', peso: 2.6 },
          ];
          for (const ano of anos) {
            colunas.push(
              {
                chave: `pecas${ano}`,
                titulo: `Peças ${ano}`,
                peso: 0.9,
                alinhamento: 'direita',
                mono: true,
              },
              {
                chave: `valor${ano}`,
                titulo: `Valor ${ano}`,
                peso: 1.2,
                alinhamento: 'direita',
                mono: true,
              },
            );
          }
          colunas.push({
            chave: 'total',
            titulo: 'Total',
            peso: 1.3,
            alinhamento: 'direita',
            mono: true,
          });

          const linhas = pagina.clientes.map((c) => {
            const linha: Record<string, string> = {
              cliente: c.nome,
              total: moeda(c.totalValor),
            };
            for (const ano of anos) {
              const doAno = c.porAno[ano];
              linha[`pecas${ano}`] = doAno ? String(doAno.pecas) : '—';
              linha[`valor${ano}`] = doAno ? moeda(doAno.valor) : '—';
            }
            return linha;
          });

          const rodape: Record<string, string> = {
            cliente: 'Total',
          };
          for (const ano of anos) {
            rodape[`pecas${ano}`] = String(
              pagina.clientes.reduce(
                (n, c) => n + (c.porAno[ano]?.pecas ?? 0),
                0,
              ),
            );
            rodape[`valor${ano}`] = moeda(
              pagina.clientes.reduce(
                (n, c) => n + (c.porAno[ano]?.valor ?? 0),
                0,
              ),
            );
          }
          rodape.total = moeda(
            pagina.clientes.reduce((n, c) => n + c.totalValor, 0),
          );

          // O RECORTE DO TITULO E EM ANOS, e nao em datas: a tabela e
          // por ano, e "01/01/2025 a 31/12/2026" diz a mesma coisa de um
          // jeito que ninguem le. Vale tambem quando o periodo nao foi
          // dito — ai o titulo conta qual janela ela recebeu.
          const quem = recorteDoPedido({ vendedora }).titulo;
          const quando =
            anos.length > 1
              ? `${anos[0]} a ${anos[anos.length - 1]}`
              : String(anos[0] ?? '');
          const recorte = {
            titulo: quem ? `${quem} · ${quando}` : quando,
            periodo: quando,
          };

          this.ultimoRelatorio.guardar(chaveDaConversa, {
            titulo: tituloComRecorte('Compras por cliente', recorte),
            posicao: `Posição em ${agoraPorExtenso()}`,
            paisagem: anos.length > 1,
            colunas,
            linhas,
            total: rodape,
            exibindo:
              total > pagina.clientes.length
                ? { mostradas: pagina.clientes.length, total }
                : undefined,
            nota: 'Peças compradas, sem descontar devolução; o valor desconta. Ordem alfabética.',
            geradoPor: solicitante ?? undefined,
          });

          return pagina.clientes.slice(0, CLIENTES_NA_CONVERSA).map((c) => {
            const porAno = anos
              .map((ano) => {
                const doAno = c.porAno[ano];
                if (!doAno) return `${ano}: nada`;
                const unidade = doAno.pecas === 1 ? 'peça' : 'peças';
                return `${ano}: ${doAno.pecas} ${unidade}, ${moeda(doAno.valor)}`;
              })
              .join(' · ');
            return `${c.nome} — ${porAno} · total ${moeda(c.totalValor)}`;
          });
        });
        return { ...r, total };
      },

      /**
       * OS CLIENTES OURO DA LOJA — 09/10/2026.
       *
       * ==================================================================
       * A ÚNICA FERRAMENTA DE GESTÃO EM QUE A VENDEDORA É OPCIONAL.
       *
       * "Me lista os clientes Ouro" é pergunta da LOJA, e foi assim que a
       * gestora pediu. As outras exigem o nome porque a pergunta é sempre
       * sobre alguém; esta não, e exigir faria o modelo inventar um nome.
       *
       * Com nome, o escopo passa pelo `comVendedora` — que resolve apelido,
       * recusa quem está fora da equipe e devolve AMBIGUA quando há duas. Sem
       * nome, `{ tipo: 'LOJA' }` escrito à mão: nunca derivado de ausência.
       * ==================================================================
       *
       * E A RESPOSTA DIZ QUANTOS NÃO TÊM DONA. Medido em 09/10: 19 dos 48
       * Ouro estão sem `vendedora_codigo_erp`, somando metade do valor. A
       * soma por vendedora dá 29 — quem lê precisa saber que faltam 19, ou
       * vai embora achando que viu a loja inteira.
       */
      /**
       * AS PECAS VENDIDAS NUMA FAIXA DE VALOR — 13/10/2026.
       *
       * ==================================================================
       * A PERGUNTA QUE A ANASTASIA NAO CONSEGUIA RESPONDER.
       *
       *   — "Quantas pecas acima de 100 mil foram vendidas em 2025?"
       *   — "Essa eu nao consigo puxar — nao tenho como filtrar as vendas
       *      por valor nem varrer o ano inteiro venda a venda."
       *
       * Ela estava certa: o filtro de preco so existia no CATALOGO, que e o
       * estoque de hoje. No historico havia total, ranking e as vendas por
       * cliente ou vendedora, e faixa de valor nenhuma.
       * ==================================================================
       *
       * A QUEBRA POR VENDEDORA VEM SEMPRE, e por isso nao ha uma segunda
       * ferramenta para "qual vendedora vendeu mais acima de 150 mil": e a
       * mesma consulta vista de outro angulo, e duas ferramentas seriam duas
       * chances de os numeros divergirem.
       *
       * `vendedora` e opcional, como no `clientes_por_fidelidade`: a pergunta
       * da loja e a mais comum, e exigir o nome faria o modelo inventar um.
       */
      gestaoPecasPorValor: async ({
        valorMinimo,
        valorMaximo,
        de,
        ate,
        vendedora,
        aPartirDe,
        quantas,
      }) => {
        const janela = janelaDaFaixa(de, ate);
        const faixa = { minimo: valorMinimo, maximo: valorMaximo };
        const recorte = recorteEmPalavras(faixa, janela);

        // SEM NOME: a loja. O escopo e escrito, nunca derivado de ausencia.
        if (!vendedora) {
          // ============================================================
          // SEM TETO, E COM TABELA — 28/10/2026.
          //
          // *"Nao quero teto em nenhuma consulta."* Esta era a UNICA
          // lista sem tabela rica nos dois canais: o PDF saia do texto da
          // conversa, e a conversa mostrava dez de 582.
          // ============================================================
          const r = await this.consultarVendas.pecasPorFaixa({
            janela,
            faixa,
            limite: quantas ?? TETO_DE_LISTA,
          });
          if (!r) return FAIXA_INVALIDA;
          this.ultimoRelatorio.guardar(
            chaveDaConversa,
            tabelaDasPecasNaFaixa(r.linhas, recorte, {
              posicao: `Posição em ${agoraPorExtenso()}`,
              geradoPor: solicitante,
              total: r.totalDeLinhas,
            }),
          );
          return { ...pecasParaOModelo(r, recorte), status: 'OK' };
        }

        let pagina: (PecasNaFaixa & { deslocamento: number }) | null = null;
        const r = await this.comVendedora(equipe, vendedora, async (id) => {
          pagina = await this.consultarVendas.pecasPorFaixa({
            janela,
            faixa,
            deslocamento: aPartirDe,
            vendedoraId: id,
            limite: quantas ?? TETO_DE_LISTA,
          });
          if (pagina) {
            this.ultimoRelatorio.guardar(
              chaveDaConversa,
              tabelaDasPecasNaFaixa(pagina.linhas, recorte, {
                posicao: `Posição em ${agoraPorExtenso()}`,
                geradoPor: solicitante,
                total: pagina.totalDeLinhas,
              }),
            );
          }
          return [];
        });

        const p = pagina as (PecasNaFaixa & { deslocamento: number }) | null;
        if (r.status !== 'OK') {
          return {
            ...FAIXA_INVALIDA,
            faixaInvalida: undefined,
            status: r.status,
            nomes: r.nomes,
          };
        }
        if (!p) return FAIXA_INVALIDA;
        return {
          ...pecasParaOModelo(p, recorte),
          status: 'OK',
          vendedora: r.vendedora,
        };
      },

      gestaoFidelidade: async ({
        nivel,
        vendedora,
        mesesSemComprar,
        aPartirDe,
      }) => {
        const pedido = nivelDaPergunta(nivel);
        const vazio = {
          linhas: [] as string[],
          total: 0,
          deslocamento: 0,
          semVendedora: 0,
        };
        // NÍVEL ESCRITO E NÃO RECONHECIDO: não consulta nada. Ver o gêmeo na
        // `ferramentas-vendedora.service.ts`.
        if (nivel && !pedido) {
          return {
            ...vazio,
            cortes: nivelEmPalavras('Ouro'),
            nivelDesconhecido: true,
          };
        }
        const cortes = pedido
          ? `${pedido}, ${nivelEmPalavras(pedido)}`
          : `todos os níveis — Ouro é ${nivelEmPalavras('Ouro')}`;

        // SEM NOME: a loja. O escopo é escrito, e não derivado da ausência.
        if (!vendedora) {
          // O ARQUIVO LEVA A LISTA INTEIRA — 27/10/2026. A consulta da
          // conversa respeita a pagina pedida; a do arquivo comeca do
          // principio e vai ate o teto.
          const [r, tudo] = await Promise.all([
            this.carteira.porFidelidade({
              escopo: { tipo: 'LOJA' },
              nivel: pedido ?? undefined,
              mesesSemComprar,
              deslocamento: aPartirDe,
            }),
            this.carteira.porFidelidade({
              escopo: { tipo: 'LOJA' },
              nivel: pedido ?? undefined,
              mesesSemComprar,
              deslocamento: 0,
              limite: TETO_DO_ARQUIVO,
            }),
          ]);

          this.ultimoRelatorio.guardar(chaveDaConversa, {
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
                peso: 1.2,
                alinhamento: 'direita',
                mono: true,
              },
              {
                chave: 'ultima',
                titulo: 'Última compra',
                peso: 1.1,
                mono: true,
              },
              { chave: 'vendedora', titulo: 'Vendedora', peso: 1.4 },
            ],
            linhas: tudo.clientes.map((c) => ({
              cliente: c.nome,
              nivel: c.nivel,
              compras: String(c.compras),
              valor: moeda(c.valorLiquido),
              ultima: c.ultimaCompra
                ? c.ultimaCompra.toLocaleDateString('pt-BR')
                : '—',
              vendedora: c.vendedoraNome ?? 'sem vendedora',
            })),
            paisagem: true,
            exibindo:
              tudo.total > tudo.clientes.length
                ? { mostradas: tudo.clientes.length, total: tudo.total }
                : undefined,
            geradoPor: solicitante ?? undefined,
          });

          return {
            linhas: r.clientes.map((cl) => linhaDoClienteFiel(cl)),
            total: r.total,
            deslocamento: r.deslocamento,
            semVendedora: r.semVendedora,
            cortes,
            status: 'OK',
          };
        }

        let pagina: { total: number; deslocamento: number } | null = null;
        const r = await this.comVendedora(
          equipe,
          vendedora,
          async (id, codigoErp) => {
            // COM NOME, E O QUE ELA VENDEU — 02/12/2026. Era a carteira dela
            // com o total do cliente; agora e a venda dela, que e o mesmo
            // numero que ela ouve pela Helena. A guarda de codigo nulo saiu
            // junto: o uuid sempre existe.
            //
            // ============================================================
            // MENOS "SEM COMPRAS", QUE VOLTA A SER A CARTEIRA.
            //
            // Em `VENDI_EU` a lista e "quem comprou com ela", e esse nivel
            // sai vazio POR DEFINICAO: a gestao perguntaria quem nunca
            // comprou e ouviria "nenhum" — sobre uma base com 616 clientes
            // assim. E a mesma logica da D2: "quem nao comprou" e pergunta
            // de acompanhamento, nao de desempenho, e ali a gestao olha a
            // realidade. Sem codigo no ERP nao ha carteira: vazio, e nunca
            // a loja.
            // ============================================================
            const semCompras = pedido === 'Sem compras';
            if (semCompras && !codigoErp) return [];
            const escopo =
              semCompras && codigoErp
                ? ({
                    tipo: 'CARTEIRA',
                    vendedoraCodigoErp: codigoErp,
                  } as const)
                : ({ tipo: 'VENDI_EU', vendedoraId: id } as const);
            const [p, tudo] = await Promise.all([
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
                limite: TETO_DO_ARQUIVO,
              }),
            ]);
            pagina = { total: p.total, deslocamento: p.deslocamento };

            this.ultimoRelatorio.guardar(chaveDaConversa, {
              titulo: tituloComRecorte(
                'Clientes por fidelidade',
                recorteDoPedido({ vendedora, nivel, mesesSemComprar }),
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
                  peso: 1.2,
                  alinhamento: 'direita',
                  mono: true,
                },
                {
                  chave: 'ultima',
                  titulo: 'Última compra',
                  peso: 1.1,
                  mono: true,
                },
                { chave: 'vendedora', titulo: 'Vendedora', peso: 1.4 },
              ],
              linhas: tudo.clientes.map((c) => ({
                cliente: c.nome,
                nivel: c.nivel,
                compras: String(c.compras),
                valor: moeda(c.valorLiquido),
                ultima: c.ultimaCompra
                  ? c.ultimaCompra.toLocaleDateString('pt-BR')
                  : '—',
                vendedora: c.vendedoraNome ?? 'sem vendedora',
              })),
              paisagem: true,
              exibindo:
                tudo.total > tudo.clientes.length
                  ? { mostradas: tudo.clientes.length, total: tudo.total }
                  : undefined,
              geradoPor: solicitante ?? undefined,
            });

            return p.clientes.map((cl) => linhaDoClienteFiel(cl));
          },
        );
        const p = pagina as { total: number; deslocamento: number } | null;
        return {
          linhas: r.linhas,
          total: p?.total ?? 0,
          deslocamento: p?.deslocamento ?? 0,
          // NA CARTEIRA DE ALGUÉM, TODO MUNDO TEM DONA por definição — avisar
          // "zero sem vendedora" aqui seria ruído.
          semVendedora: 0,
          cortes,
          status: r.status,
          nomes: r.nomes,
          vendedora: r.status === 'OK' ? r.vendedora : undefined,
        };
      },

      // A PECA NO CATALOGO, COM A QUANTIDADE — 25/09/2026.
      //
      // O espelho da `consultarProdutos` da vendedora.
      //
      // ==================================================================
      // A QUANTIDADE DEIXOU DE SER DA GESTAO INTEIRA — 28/09/2026.
      //
      // Em 25/09 a decisao foi "a gestao pode ver o numero", e valia para
      // todo mundo que entrasse no canal. O documento de requisitos de 28/09
      // desfez isso na pendencia P-04, e o Lucas confirmou: a gerente
      // "tem que entender se a peca que ela quer esta disponivel no estoque e
      // quanto e o preco de venda. Ela nao precisa saber de quantidade".
      //
      // Entao o numero passou a depender de `estoque:quantidade`, a MESMA
      // chave que a API de produtos usa. Uma chave, duas portas: mexer na
      // permissao de um papel muda o painel e o WhatsApp juntos.
      // ==================================================================
      //
      // O SALDO VEM DA TABELA `estoque` — o `estoqueAtual` do
      // `ListarProdutosUseCase` ja e o somatorio de la desde 17/09, e nao a
      // coluna `produtos.estoque_atual`, que esta zerada na base inteira.
      gestaoProdutos: async ({
        busca,
        incluirSemEstoque,
        categoria,
        precoDe,
        precoAte,
        aPartirDe,
        comFoto,
        soComFoto,
      }) => {
        // Mesma regra do canal da vendedora, e pelas mesmas decisoes de 07/10:
        // so o disponivel (salvo quando ela PEDE o indisponivel), padrao joia,
        // e sempre AMOSTRA + TOTAL — o teto sozinho vira resposta errada. Ver
        // `ConsultarProdutosVendedoraUseCase`, que explica cada numero.
        const daPergunta = categoriaDaBusca(categoria);
        const faixa = faixaDePreco(precoDe, precoAte);
        const pulados = Math.max(0, Math.trunc(aPartirDe ?? 0));
        const filtro = {
          busca,
          ativo: true,
          apenasDisponiveis: !incluirSemEstoque,
          categoriaSugerida: daPergunta,
          precoDe: faixa.de,
          precoAte: faixa.ate,
        };
        // "AS QUE TIVEREM FOTOS" — 07/10/2026, pedido do Lucas no WhatsApp.
        //
        // A foto nao esta no banco, esta na Conexa: o SQL tira quem nem URL
        // tem, o `HEAD` diz quais respondem, e so entao da para paginar — a
        // pagina e da lista JA conferida. Ver o gemeo em
        // `ConsultarProdutosVendedoraUseCase.soAsQueTemFoto`.
        if (soComFoto) {
          const candidatas = await this.listarProdutos.execute({
            ...filtro,
            comFotoCadastrada: true,
            limit: 250,
          });
          const conferencia = await this.fotosDeProduto.quaisTemFoto(
            candidatas.map((p) => ({
              codigo: p.codigoErp ?? p.id ?? '',
              chave: p.fotoArquivoId ?? null,
              url: p.fotoUrl ?? null,
              legenda: '',
            })),
          );
          const porCodigo = new Map(
            candidatas.map((p) => [p.codigoErp ?? p.id ?? '', p]),
          );
          const todas = conferencia.comFoto
            .map((c) => porCodigo.get(c.codigo))
            .filter((p): p is NonNullable<typeof p> => !!p);
          const pagina = todas.slice(pulados, pulados + TETO_DE_PRODUTOS);
          // A LISTA INTEIRA CONFERIDA, e não a página — 04/12/2026. O teto
          // de 50 é do serviço; o que passar dele volta na lista de texto.
          const comImagem = await this.fotosDeProduto.buscar(
            todas.map((p) => ({
              codigo: p.codigoErp ?? '',
              chave: p.fotoArquivoId ?? null,
              url: p.fotoUrl ?? null,
              // A LEGENDA É A DOS DOIS CANAIS — ver `legendaDaPeca`.
              legenda: legendaDaPeca({
                codigo: p.codigoErp,
                descricao: p.descricaoEtiqueta ?? `${p.categoria} ${p.familia}`,
                valor: p.valorVenda,
              }),
            })),
          );

          // ============================================================
          // ESTE CAMINHO TAMBÉM GUARDA TABELA — 04/12/2026.
          //
          // Antes de hoje ele não guardava nenhuma, e isso tinha ficado
          // sem preço porque todas as peças daqui têm foto: a lista era a
          // própria galeria. Com o teto de 50 deixou de ser verdade — numa
          // busca de 60 conferidas, as dez que não couberam não sairiam
          // nem como imagem nem como linha, e some sem ninguém ver.
          //
          // Com a tabela, elas são exatamente o que a lista de texto
          // escreve: `foraDaLista` marca as 50 que viraram imagem.
          // ============================================================
          this.ultimoRelatorio.guardar(
            chaveDaConversa,
            {
              titulo: busca?.trim()
                ? `Peças com foto — ${busca.trim()}`
                : 'Peças com foto',
              posicao: `Posição em ${agoraPorExtenso()}`,
              colunas: COLUNAS_DE_PECAS,
              linhas: todas.map((p) => ({
                peca: p.descricaoEtiqueta ?? `${p.categoria} ${p.familia}`,
                codigo: p.codigoErp ?? '—',
                valor: moeda(p.valorVenda),
                estoque: String(p.estoqueAtual ?? 0),
              })),
              nota: 'Só peças com foto conferida na Conexa.',
              geradoPor: solicitante ?? undefined,
              foraDaLista: quaisViraramFoto(
                todas.map((p) => ({ codigo: p.codigoErp })),
                comImagem.fotos,
              ),
            },
            { listaNaoAparece: true },
          );

          return {
            total: todas.length,
            semEstoque: 0,
            incluiuSemEstoque: false,
            categoria: daPergunta,
            foraDaCategoria: 0,
            faixa,
            pulados,
            fotos: comImagem.fotos,
            tinhamFoto: candidatas.length,
            soComFoto: true,
            naoConferidas: conferencia.cortadas,
            produtos: pagina.map((p) => ({
              linha:
                `${p.descricaoEtiqueta ?? `${p.categoria} ${p.familia}`}` +
                `${p.codigoErp ? ` — ${REFERENCIA_TERMO} ${p.codigoErp}` : ''}: ` +
                `${moeda(p.valorVenda)}, ` +
                `${saldoEmPalavras(p.estoqueAtual, verQuantidade)}`,
            })),
          };
        }

        const [achados, total, comSaldo, paraOArquivo] = await Promise.all([
          this.listarProdutos.execute({
            ...filtro,
            limit: TETO_DE_PRODUTOS,
            deslocamento: pulados,
          }),
          this.listarProdutos.contar(filtro),
          this.listarProdutos.contar({ ...filtro, apenasDisponiveis: true }),
          // O ARQUIVO LEVA A LISTA INTEIRA — ver `TETO_DO_ARQUIVO`. Uma
          // consulta a mais, e ela é a que faz o "manda em PDF" valer a pena.
          this.listarProdutos.execute({ ...filtro, limit: TETO_DO_ARQUIVO }),
        ]);

        const [noCatalogo, semRecorte] = await Promise.all([
          incluirSemEstoque
            ? Promise.resolve(total)
            : this.listarProdutos.contar({
                ...filtro,
                apenasDisponiveis: false,
              }),
          daPergunta
            ? this.listarProdutos.contar({
                ...filtro,
                categoriaSugerida: undefined,
              })
            : Promise.resolve(total),
        ]);
        // As fotos sao baixadas ANTES de o modelo escrever — so quem baixou
        // sabe quais das URLs respondem (metade da joia nao responde), e a
        // agente precisa do numero para nao prometer o que nao vai mandar.
        // ================================================================
        // UMA PECA SO: VAO TODAS AS FOTOS DELA — 20/10/2026.
        //
        // "foto da produtos BR26396" devolvia UMA, porque a consulta manda a
        // capa de cada peca. Quando a busca resolve em uma so, a pergunta e
        // sobre ELA: nao ha lista para ilustrar, ha uma joia para ver.
        //
        // Depende do RESULTADO, e nao de vocabulario — que e o que sobra
        // quando a frase pode vir de qualquer jeito.
        // ================================================================
        // A CONVERSA FALOU DESTA PECA — e vale mesmo sem foto, porque o que
        // importa aqui e o CONTEXTO da pergunta seguinte.
        const so = achados.length === 1 ? achados[0] : null;
        if (so?.id && so.codigoErp) {
          const p = { ...so, id: so.id, codigoErp: so.codigoErp };
          ctx.aoFalarDePeca?.({
            produtoId: p.id,
            codigoErp: p.codigoErp,
            rotulo: `${p.codigoErp} — ${p.descricaoEtiqueta ?? `${p.categoria} ${p.familia}`}`,
          });
        }

        const umaSo =
          comFoto !== false && achados.length === 1 && achados[0].id
            ? await this.fotosDaPeca.listar(achados[0].id).catch(() => [])
            : [];

        // ================================================================
        // UMA PECA SO: AS FOTOS VAO LIMPAS — 20/10/2026, pedido do Lucas.
        //
        // Aqui elas iam com legenda, e a legenda era A MESMA em todas, com um
        // "(capa)" no fim — a peca chegava carimbada tres vezes com a mesma
        // frase e com vocabulario nosso.
        //
        // ESTE E O SEGUNDO CAMINHO DA MESMA COISA, e foi o Lucas que pegou:
        // "apenas o primeiro foi, o segundo nao seguiu — e outra consulta?".
        // Era. `FotosDePecaPeloWhatsappUseCase` responde quando a frase diz
        // peca e foto; quando quem responde e a AGENTE, cai nesta ferramenta.
        // Duas implementacoes do mesmo pedido so ficam iguais se a regra for
        // escrita nas duas.
        //
        // A ficha vai no TEXTO, e quem escreve o texto e o modelo — por isso
        // ela volta pronta em `fichaDaPeca`, e a persona manda copiar.
        // ================================================================
        const { fotos, tinhamUrl } =
          umaSo.length > 1
            ? {
                fotos: (
                  await this.fotosDeProduto.buscar(
                    umaSo.map((f, i) => ({
                      codigo: `${achados[0].codigoErp ?? ''}-${i + 1}`,
                      chave: f.arquivoId,
                      url: null,
                      legenda: '',
                    })),
                  )
                ).fotos,
                tinhamUrl: umaSo.length,
              }
            : comFoto !== false
              ? await this.fotosDeProduto.buscar(
                  // A LISTA INTEIRA, e não a página — 04/12/2026. É o mesmo
                  // recorte que vai para o arquivo: a peça 11 passou a poder
                  // ter foto, por mais que a conversa mostre só dez linhas.
                  paraOArquivo.map((p) => ({
                    codigo: p.codigoErp ?? '',
                    chave: p.fotoArquivoId ?? null,
                    url: p.fotoUrl ?? null,
                    legenda: legendaDaPeca({
                      codigo: p.codigoErp,
                      descricao:
                        p.descricaoEtiqueta ?? `${p.categoria} ${p.familia}`,
                      valor: p.valorVenda,
                    }),
                  })),
                )
              : { fotos: [], tinhamUrl: 0 };

        // ================================================================
        // A TABELA DO ARQUIVO É A LISTA INTEIRA, e não a página.
        //
        // Ela é guardada como TABELA (`guardar`), e não como texto: o texto
        // que o modelo escreve tem só os dez da conversa, e seria ele que
        // viraria PDF. Rico ganha de texto na mesma mensagem — é a regra do
        // `UltimoRelatorioService`, e é ela que faz isto funcionar.
        // ================================================================
        this.ultimoRelatorio.guardar(
          chaveDaConversa,
          {
            titulo: 'Peças',
            posicao: `Posição em ${agoraPorExtenso()}`,
            colunas: COLUNAS_DE_PECAS,
            linhas: paraOArquivo.map((p) => ({
              peca: p.descricaoEtiqueta ?? `${p.categoria} ${p.familia}`,
              codigo: p.codigoErp ?? '—',
              valor: moeda(p.valorVenda),
              estoque: String(p.estoqueAtual ?? 0),
            })),
            exibindo:
              total > paraOArquivo.length
                ? { mostradas: paraOArquivo.length, total }
                : undefined,
            nota: incluirSemEstoque
              ? 'Inclui peças sem saldo.'
              : 'Só peças com saldo disponível.',
            geradoPor: solicitante ?? undefined,
            // ==============================================================
            // AS QUE VÃO COMO IMAGEM SAEM DA LISTA DE TEXTO — 04/12/2026.
            //
            // É por isto que esta chamada desceu para depois do download:
            // quem marca é quem BAIXOU a foto, e antes daqui ninguém sabia
            // quais das URLs a Conexa respondeu. Ver `quaisViraramFoto`.
            // ==============================================================
            foraDaLista: quaisViraramFoto(
              paraOArquivo.map((p) => ({ codigo: p.codigoErp })),
              fotos,
            ),
          },
          {
            // A LISTA DESTA FERRAMENTA NÃO APARECE NA CONVERSA —
            // 04/12/2026, o mesmo caminho do `vendas_detalhadas` (17/11).
            listaNaoAparece: true,
          },
        );

        // A FICHA, PRONTA: `REF — descricao — R$ valor`. So existe quando as
        // fotos sao de UMA peca — e e exatamente aí que a legenda saiu, entao
        // e aqui que a informacao precisa aparecer.
        const fichaDaPeca =
          umaSo.length > 1 && achados[0].codigoErp
            ? `${achados[0].codigoErp} — ` +
              `${achados[0].descricaoEtiqueta ?? `${achados[0].categoria} ${achados[0].familia}`}` +
              `${achados[0].valorVenda > 0 ? ` — ${moeda(achados[0].valorVenda)}` : ''}`
            : undefined;

        return {
          total,
          fichaDaPeca,
          semEstoque: Math.max(0, noCatalogo - comSaldo),
          incluiuSemEstoque: incluirSemEstoque === true,
          categoria: daPergunta,
          foraDaCategoria: Math.max(0, semRecorte - total),
          faixa,
          pulados,
          fotos,
          tinhamFoto: tinhamUrl,
          produtos: achados.map((p) => ({
            linha:
              `${p.descricaoEtiqueta ?? `${p.categoria} ${p.familia}`}` +
              `${p.codigoErp ? ` — ${REFERENCIA_TERMO} ${p.codigoErp}` : ''}: ` +
              `${moeda(p.valorVenda)}, ` +
              `${saldoEmPalavras(p.estoqueAtual, verQuantidade)}`,
          })),
        };
      },

      // O QUE MAIS SAIU — 25/09/2026. Le a MOVIMENTACAO, como todo o resto de
      // venda desde hoje; ver `ConsultarVendasUseCase`.
      gestaoItens: async ({ periodo, limite, vendedora, de, ate }) => {
        // ================================================================
        // A SEGUNDA BARREIRA DO ESCOPO ESTREITO, E ELA E DE PROPOSITO.
        //
        // A primeira e o `input_schema`: sem `verLoja` o modelo recebe a
        // versao da tool que declara `vendedora` como obrigatoria, e a API
        // recusa a chamada sem ela. Esta aqui existe porque schema e um
        // PEDIDO — vale enquanto ninguem mexer na lista de tools, e quem
        // mexer nao vai lembrar deste arquivo.
        //
        // Mesmo desenho do `BuscarAdminPorTelefoneUseCase`, que confere
        // telefone E permissao: duas barreiras independentes para o mesmo
        // erro, porque o erro aqui e silencioso — entregar o faturamento da
        // loja a quem nao pode ve-lo nao levanta excecao nenhuma.
        // ================================================================
        if (!verLoja && !vendedora?.trim()) {
          return { status: 'EXIGE_VENDEDORA', linhas: [] };
        }

        // O nome so e resolvido quando ela PEDE um recorte por vendedora — a
        // pergunta comum e sobre a loja inteira, e nao paga essa consulta.
        let vendedoraId: string | null = null;
        if (vendedora?.trim()) {
          const r = await this.resolverVendedora.execute(vendedora);
          if (r.status === 'AMBIGUA') {
            return { status: 'AMBIGUA', linhas: r.nomes };
          }
          if (r.status === 'NAO_ENCONTRADA') {
            return { status: 'NAO_ENCONTRADA', linhas: r.sugestoes };
          }
          // Fora da equipe responde como "nao achei" — igual ao
          // `comVendedora`, e pelo mesmo motivo: dizer "voce nao pode ver a
          // Fulana" confirmaria que a Fulana existe.
          if (!alcanca(r.id)) {
            return { status: 'NAO_ENCONTRADA', linhas: [] };
          }
          vendedoraId = r.id;
        }

        const datas = datasDeRecorte(de, ate);
        // ================================================================
        // O RANKING INTEIRO, E NAO DEZ — 28/10/2026.
        //
        // *"Nao quero teto em nenhuma consulta."* Sao 71 familias de peca
        // na base, e a consulta trazia dez. O `limite` que o modelo manda
        // continua valendo — e o "me da os 5 mais vendidos" —; sem ele, vem
        // tudo.
        // ================================================================
        const quantas = limite ?? TETO_DE_LISTA;
        const linhas = datas
          ? await this.consultarVendas.itensEntre(
              datas.de,
              datas.ate,
              quantas,
              vendedoraId,
            )
          : (
              await this.consultarVendas.itens(
                periodo ?? 'HOJE',
                quantas,
                vendedoraId,
              )
            ).linhas;

        const nomeDoItem = (i: (typeof linhas)[number]) =>
          i.descricao?.trim() || i.familia || 'Sem descrição';

        this.ultimoRelatorio.guardar(chaveDaConversa, {
          titulo: tituloComRecorte(
            'Itens mais vendidos',
            recorteDoPedido({ vendedora, periodo, de, ate }),
          ),
          posicao: `Posição em ${agoraPorExtenso()}`,
          colunas: [
            { chave: 'codigo', titulo: REFERENCIA_ROTULO, peso: 1, mono: true },
            { chave: 'item', titulo: 'Item', peso: 3.4 },
            {
              chave: 'quantidade',
              titulo: 'Qtd',
              peso: 0.6,
              alinhamento: 'direita',
              mono: true,
            },
            {
              chave: 'valor',
              titulo: 'Valor',
              peso: 1.5,
              alinhamento: 'direita',
              mono: true,
            },
          ],
          linhas: linhas.map((i) => ({
            codigo: i.codigoErp ?? '—',
            item: nomeDoItem(i),
            quantidade: String(i.quantidade),
            valor: moeda(i.valor),
          })),
          nota: 'Valor somado das peças vendidas, sem descontar devolução.',
          geradoPor: solicitante ?? undefined,
        });

        return {
          status: 'OK',
          // A CONVERSA FICA COM DEZ: a tabela leva o ranking inteiro, e o
          // modelo nao precisa receber 71 linhas para escrever uma frase.
          linhas: linhas.slice(0, ITENS_NA_CONVERSA).map((i) => {
            const nome = nomeDoItem(i);
            // A QUANTIDADE SO APARECE QUANDO E MAIS DE UMA. Numa joalheria a
            // peca e quase sempre unica, e "1 un" em toda linha e ruido.
            const qtd = i.quantidade > 1 ? ` · ${i.quantidade} un` : '';
            return `${i.codigoErp ?? '—'} ${nome} — ${moeda(i.valor)}${qtd}`;
          }),
          total: linhas.length,
        };
      },

      /**
       * "Quem vendeu mais esse mes" — a equipe no periodo.
       *
       * ================================================================
       * QUEM VENDEU NO PERIODO APARECE, TENHA SAIDO OU NAO — 28/09/2026.
       *
       * Ate aqui esta ferramenta percorria `vendedoras.listar({ativo:true})`
       * e perguntava o desempenho de uma por uma. Duas coisas erradas nisso,
       * e a primeira e a que o Lucas apontou:
       *
       * 1. VENDA E HISTORICO. Quem saiu em setembro vendeu em agosto, e o
       *    agosto dela e da equipe. Listando so as ativas, o ranking de um
       *    mes passado MUDAVA quando alguem era desligado — e encolhia. Na
       *    base, em 28/09: quatro desligadas respondiam por 29,7% de agosto,
       *    e o panorama daquele mes simplesmente nao as mostrava.
       *
       * 2. UMA CONSULTA POR VENDEDORA. Com 23 na equipe seriam 23 idas ao
       *    banco para montar uma frase.
       *
       * O `ranking` resolve as duas: uma consulta so, com `JOIN vendedoras`
       * sem filtro de ativo e `HAVING count(saida) > 0` — ou seja, QUEM
       * VENDEU, e a devolucao ja abatida na vendedora certa.
       *
       * AS ATIVAS SEM VENDA CONTINUAM ENTRANDO, no fim da lista. "Quem esta
       * atras" e pergunta legitima, e omitir o zero esconderia a resposta —
       * mas so faz sentido para quem ainda trabalha aqui: "Fulana (saiu):
       * nenhuma venda" seria ruido puro.
       * ================================================================
       */
      /**
       * "Quem mais vende brinco?" — 28/09/2026.
       *
       * ================================================================
       * A FAMILIA E CONFERIDA ANTES DE CONSULTAR, e a recusa LISTA as que
       * existem.
       *
       * O modelo escreve a familia a partir do que a pessoa falou, e as duas
       * linguas nao batem: ela diz "bracelete" e o catalogo tem "PULSEIRA".
       * Consultando direto, "bracelete" devolveria zero linhas — e zero e
       * indistinguivel de "ninguem vendeu bracelete neste periodo".
       *
       * Devolver a lista das familias transforma um beco numa pergunta: a
       * agente volta com "temos brinco, anel, colar... qual delas?" em vez de
       * "ninguem vendeu isso".
       * ================================================================
       */
      gestaoPorFamilia: async ({ familia, limite, mes, periodo, de, ate }) => {
        const familias = await this.listarProdutos.familias();
        const casada = familias.find(
          (f) => f.toUpperCase() === familia.trim().toUpperCase(),
        );
        if (!casada) {
          return { status: 'FAMILIA_DESCONHECIDA', linhas: [], familias };
        }

        // ================================================================
        // O MES RECORRENTE MANDA EM TUDO, e vem antes das datas.
        //
        // "Quem mais vende brinco em outubro" nao pergunta por um outubro —
        // pergunta pelos outubros. E um corte que atravessa os anos, e nao
        // uma janela: se `mes` veio, `de`/`ate` e `periodo` nao se aplicam.
        //
        // A RESPOSTA VEM QUEBRADA POR ANO, e nao somada: "em outubro de 2025
        // foi essa, em 2024 foi essa" e o que a pergunta procura. O total dos
        // tres outubros esconderia a virada.
        // ================================================================
        if (mes && mes >= 1 && mes <= 12) {
          const porAno = await this.consultarVendas.porFamiliaNoMes(
            casada,
            mes,
            limite ?? 1,
          );
          const daEquipe = porAno.filter((l) => alcanca(l.vendedoraId));

          return {
            status: 'OK',
            linhas: daEquipe.map(
              (l) =>
                `${MESES[mes - 1]}/${l.ano} — ${l.nome}: ${pecas(l.quantidade, casada)}, ${moeda(l.valor)}`,
            ),
          };
        }

        const datas = datasDeRecorte(de, ate);
        const linhas = datas
          ? await this.consultarVendas.porFamiliaEntre(
              casada,
              datas.de,
              datas.ate,
              limite ?? LIMITE_PADRAO,
            )
          : (
              await this.consultarVendas.porFamilia(
                casada,
                periodo ?? 'MES',
                limite ?? LIMITE_PADRAO,
              )
            ).linhas;

        // O RECORTE DE EQUIPE, como no panorama: sem ele, "quem vende mais
        // brinco" devolveria a loja para a gerente de um time so.
        const daEquipe = linhas.filter((l) => alcanca(l.vendedoraId));

        return {
          status: 'OK',
          linhas: daEquipe.map(
            (l) =>
              `${l.nome}: ${pecas(l.quantidade, casada)}, ${moeda(l.valor)}`,
          ),
        };
      },

      gestaoPanorama: async ({ periodo, de, ate }) => {
        // Teto alto: o ranking corta por limite, e aqui a lista e a equipe
        // inteira. Sem isto, a vendedora de menor faturamento sumiria da
        // comparacao sem nada dizer.
        const datas = datasDeRecorte(de, ate);
        const ranking = datas
          ? await this.consultarVendas.rankingEntre(
              datas.de,
              datas.ate,
              LIMITE_MAXIMO,
            )
          : (
              await this.consultarVendas.ranking(
                periodo ?? 'MES',
                LIMITE_MAXIMO,
              )
            ).linhas;

        // O RECORTE DE EQUIPE. Esta ferramenta nao passa pelo `comVendedora`
        // — ela nao resolve nome, percorre lista —, entao a checagem e
        // explicita. E a mais importante das tres: sem ela, "quem vendeu
        // mais" devolveria o ranking da LOJA para a gerente de um time so.
        const venderam = ranking.filter((r) => alcanca(r.vendedoraId));

        // AS PECAS ENTRAM NA LINHA — 02/10/2026. "Quem vendeu mais pecas em
        // setembro?" nao tinha resposta: a contagem de pecas so existia por
        // familia, uma de cada vez, e a gestora recebeu "infelizmente nao
        // tenho como somar o total de pecas por vendedora".
        //
        // SAO PERGUNTAS DIFERENTES, e a linha traz as tres: quem vende uma
        // alianca de R$ 200 mil lidera o faturamento e pode ser a ultima em
        // pecas.
        //
        // A PECA E A VENDIDA; O DINHEIRO E LIQUIDO — 02/10/2026. Reguas
        // diferentes de proposito: a receita tem de fechar com a tela de
        // Vendas, e a peca tem de fazer sentido para quem le. Enquanto a peca
        // tambem abatia, a Ylka saia como "2 vendas, 0 pecas". A devolucao nao
        // sumiu — vai no fim da linha, com o que voltou em peca e em dinheiro.
        const linhas = venderam.map(
          (r) =>
            `${r.nome}: ${r.quantidade} ${r.quantidade === 1 ? 'venda' : 'vendas'}, ${r.pecas} ${r.pecas === 1 ? 'peça' : 'peças'}${quebraPorTipo(r.familias)}, ${moeda(r.valor)}${devolucaoDaLinha(r)}`,
        );

        // As que ainda trabalham aqui e nao venderam, no fim.
        const comVenda = new Set(venderam.map((r) => r.vendedoraId));
        const ativas = await this.vendedoras.listar({ ativo: true });
        for (const v of ativas) {
          if (!v.id || comVenda.has(v.id) || !alcanca(v.id)) continue;
          linhas.push(`${v.nome}: nenhuma venda`);
        }

        return { linhas };
      },

      gestaoAgendar: async ({
        cliente,
        vendedora,
        quandoIso,
        modo,
        tipo,
        assunto,
        lugar,
      }) => {
        const alvo = await this.resolverVendedora.execute(vendedora);
        if (alvo.status === 'AMBIGUA') {
          return {
            mensagem:
              `Mais de uma vendedora com esse nome: ${alvo.nomes.join(', ')}. ` +
              'Pergunte de qual se trata antes de agendar.',
          };
        }
        if (alvo.status === 'NAO_ENCONTRADA') {
          return {
            mensagem:
              'Não há vendedora com esse nome. ' +
              (alvo.sugestoes.length
                ? `A equipe ativa é: ${alvo.sugestoes.join(', ')}.`
                : ''),
          };
        }

        const r = await this.agendarGestao.execute({
          vendedoraId: alvo.id,
          vendedoraNome: alvo.nome,
          vendedoraCodigoErp: alvo.codigoErp,
          nomeCliente: cliente,
          quandoIso,
          modo,
          tipo: tipo ? tipoDoCompromisso(tipo) : undefined,
          assunto,
          lugar,
          solicitanteNome: solicitante ?? null,
          // O NOME e para a vendedora ler; o UUID e para a coluna.
          solicitanteUserId: usuarioId ?? null,
        });

        return { mensagem: mensagemDoAgendamento(r) };
      },

      gestaoFeedbacks: async ({ vendedora, cliente, dias }) => {
        let total = 0;
        const r = await this.comVendedora(equipe, vendedora, async (id) => {
          const desde = new Date();
          desde.setDate(desde.getDate() - (dias ?? DIAS_PADRAO_FEEDBACK) + 1);
          desde.setHours(0, 0, 0, 0);

          const pagina = await this.auditoria.listar({
            vendedoraId: id,
            clienteNome: cliente,
            de: desde,
            limit: MAXIMO_FEEDBACKS,
          });
          total = pagina.total;

          // UM cliente nomeado, UM episodio: vale abrir a linha do tempo
          // inteira. O que ela contou em duas conversas diferentes sao dois
          // relatos, e mostrar so o ultimo esconderia metade da historia.
          if (cliente && pagina.itens.length === 1) {
            const d = await this.auditoria.detalhe(pagina.itens[0].id);
            const falas = d.interacoes.filter((i) => i.relato);
            total = falas.length;
            if (falas.length === 0) {
              return [
                d.clienteNome +
                  ' — ' +
                  rotuloEtapa(d.etapa) +
                  ', sem feedback registrado ainda',
              ];
            }
            return falas.map(
              (i) =>
                d.clienteNome +
                ', ' +
                formatarQuando(i.ocorridoEm ?? i.criadoEm) +
                ' (' +
                rotuloEtapa(d.etapa) +
                '): "' +
                i.relato +
                '"',
            );
          }

          return pagina.itens.map((i) =>
            i.ultimoRelato
              ? i.clienteNome +
                ', ' +
                formatarQuando(i.ultimaAtividadeEm ?? i.abertoEm) +
                ' (' +
                rotuloEtapa(i.etapa) +
                '): "' +
                i.ultimoRelato +
                '"'
              : i.clienteNome +
                ' — ' +
                rotuloEtapa(i.etapa) +
                ', ainda sem feedback' +
                (i.aguardandoRelato
                  ? ' (cobranca enviada, aguardando resposta)'
                  : ''),
          );
        });
        return { ...r, total };
      },

      // A FILA QUE NINGUEM VE. O aviso de lead sai UMA VEZ SO, entao um lead
      // que a usuaria nao encaminhou na hora nao volta a se anunciar — e nao
      // existe tela de leads. Sem isto, ele fica invisivel no banco.
      //
      // A IDADE E O PONTO, e nao os nomes: e ela que separa "chegou agora" de
      // "esta parado desde terca".
      /**
       * ================================================================
       * A FILA INTEIRA, E NAO QUINZE — 28/10/2026.
       *
       * *"Nao quero teto em nenhuma consulta. Ela quer ver o quadro
       * completo."* — Lucas.
       *
       * Eram 15 de 531 leads, e os 516 restantes nao tinham caminho
       * nenhum: esta leitura nao guardava tabela, entao nem o PDF
       * alcancava. A consulta passa a pedir o teto da casa e a tabela
       * guarda tudo; a lista inteira sai sozinha depois da resposta.
       *
       * SEM TELEFONE NA TABELA, como a linha da conversa ja fazia: lead
       * tem `whatsapp`, e um PDF com 531 telefones sai do nosso controle
       * no segundo em que chega no WhatsApp de alguem.
       * ================================================================
       */
      gestaoLeads: async ({ quantas } = {}) => {
        const fila = await this.leads.listarAguardandoGestao(
          quantas ?? TETO_DE_LISTA,
        );
        const espera = (l: (typeof fila)[number]) =>
          esperaLegivel(l.direcionadoGestaoEm ?? l.criadoEm);

        this.ultimoRelatorio.guardar(chaveDaConversa, {
          titulo: 'Leads esperando encaminhamento',
          posicao: `Posição em ${agoraPorExtenso()}`,
          colunas: [
            { chave: 'lead', titulo: 'Lead', peso: 2.4 },
            { chave: 'procura', titulo: 'Procura', peso: 3 },
            { chave: 'espera', titulo: 'Esperando', peso: 1.4, mono: true },
          ],
          linhas: fila.map((l) => ({
            lead: l.nome?.trim() || 'sem nome informado',
            procura: l.produtosDesejados ?? '—',
            espera: espera(l),
          })),
          nota: 'Fila de triagem — sem telefone. Encaminhe pela conversa.',
          geradoPor: solicitante ?? undefined,
        });

        return {
          linhas: fila.slice(0, quantas ?? MAXIMO_LEADS).map((l) => {
            const partes = [l.nome?.trim() || 'sem nome informado'];
            if (l.produtosDesejados) partes.push(l.produtosDesejados);
            partes.push(espera(l));
            return partes.join(' — ');
          }),
          total: fila.length,
          quantasPedidas: quantas,
        };
      },

      // A PERGUNTA QUE O AVISO PROVOCA. Ele termina em "para qual vendedora
      // encaminho?", e sem isto a resposta era "nao tenho como listar" — a
      // pergunta nascendo do sistema e morrendo nele.
      //
      // DISPONIVEL PRIMEIRO, mas ninguem fica de fora: esconder quem esta de
      // ferias faria a usuaria procurar um nome que ela sabe que existe.
      gestaoVendedoras: async () => {
        const todas = await this.vendedoras.listar({ ativo: true });
        // SO AS DA EQUIPE. Esta ferramenta responde "para qual vendedora
        // encaminho?" — oferecer um nome de outro time faria a gerente
        // encaminhar para fora do alcance dela, e o erro so apareceria
        // depois, quando a ferramenta de encaminhar recusasse o mesmo nome.
        //
        // SEM RECORTE, A LISTA PASSA INTEIRA — inclusive registro sem `id`.
        // Escrever `v.id && alcanca(v.id)` parecia equivalente e nao era:
        // derrubava quem nao tem id mesmo quando nao ha equipe nenhuma, o que
        // muda o comportamento historico de todo mundo por causa de uma regra
        // que nao se aplica a ninguem ainda.
        //
        // COM recorte, quem nao tem id fica de fora: nao da para conferir se
        // ela pertence, e o lado seguro do "nao sei" aqui e excluir.
        const ativas =
          equipe === null
            ? todas
            : todas.filter((v) => !!v.id && alcanca(v.id));
        const ordenadas = [
          ...ativas.filter((v) => v.statusDisponibilidade === 'DISPONIVEL'),
          ...ativas.filter((v) => v.statusDisponibilidade !== 'DISPONIVEL'),
        ];
        // ================================================================
        // QUEM ESTA COM O CELULAR CONECTADO — 29/09/2026, pedido do Lucas.
        //
        // "Quantas vendedoras ativas temos, e elas estao conversando com
        // cliente?" era respondido pela metade: a lista dizia quem esta ativa
        // no CADASTRO e calava sobre quem o sistema de fato enxerga.
        //
        // A diferenca e enorme e invisivel. Em 29/09 havia UMA conexao de
        // vendedora em toda a operacao; sem esta linha, quem le conclui que o
        // sistema acompanha seis pessoas quando acompanha uma — e toda
        // metrica de atendimento parece quebrada em vez de vazia.
        //
        // UMA CHAMADA SO ao WAHA (`listarSessoes` devolve todas), e nao uma
        // por vendedora. E se o WAHA nao responder, a LISTA SAI MESMO ASSIM,
        // dizendo que nao deu para verificar: perder os nomes por causa do
        // status seria trocar o principal pelo acessorio.
        // ================================================================
        const conectadas = await this.waha
          .listarSessoes()
          .then(
            (sessoes) =>
              new Set(
                sessoes
                  .filter((s) => s.status === 'WORKING')
                  .map((s) => this.conexoes.vendedoraDaSessao(s.nome))
                  .filter((id): id is string => id !== null),
              ),
          )
          .catch(() => null);

        const linhas = ordenadas.map((v) => {
          const partes = [v.nome];
          if (v.statusDisponibilidade !== 'DISPONIVEL') {
            partes.push(DISPONIBILIDADE_LEGIVEL[v.statusDisponibilidade]);
          }
          if (conectadas !== null) {
            partes.push(
              v.id && conectadas.has(v.id)
                ? 'celular conectado'
                : 'celular NÃO conectado',
            );
          }
          if (v.especialidades.length > 0) {
            partes.push(v.especialidades.join(', '));
          }
          return partes.join(' — ');
        });

        // O RESUMO VEM ANTES DOS NOMES porque e ele que responde a pergunta.
        // Quem pede "quantas temos conectadas" quer o numero; a lista e o
        // detalhe para quem quiser conferir.
        if (conectadas === null) {
          linhas.unshift(
            'Não consegui verificar quais celulares estão conectados agora.',
          );
        } else {
          const n = ordenadas.filter(
            (v) => v.id && conectadas.has(v.id),
          ).length;
          linhas.unshift(
            n === 0
              ? `${ordenadas.length} ativa(s) no cadastro, e NENHUMA com o celular ` +
                  `conectado — o sistema não acompanha as conversas delas com cliente.`
              : `${ordenadas.length} ativa(s) no cadastro, ${n} com o celular conectado.`,
          );
        }

        return { linhas };
      },

      // A RESPOSTA AO AVISO DE LEAD NOVO. Nao passa por aqui nada que decida
      // quem atende: quem escolhe e a usuaria, e o use case so resolve o nome.
      gestaoEncaminharLead: async ({ vendedora, lead, quando }) =>
        // O RECORTE VAI JUNTO — 23/10/2026. Sem ele, a gerente encaminhava
        // para uma vendedora que a lista dela nem mostra.
        this.encaminharLead.execute({ vendedora, lead, quando, equipe }),

      gestaoCarteiraDoCliente: async ({ cliente }) => {
        const achados = await this.clientes.buscarPorNomeParcial(
          cliente,
          MAXIMO_CLIENTES_HOMONIMOS + 1,
        );
        if (achados.length === 0) {
          return { status: 'NAO_ENCONTRADO', linhas: [] };
        }

        const linhas: string[] = [];
        for (const c of achados.slice(0, MAXIMO_CLIENTES_HOMONIMOS)) {
          const codigo = c.vendedoraCodigoErp;
          let dono = 'sem vendedora vinculada';
          if (codigo) {
            const v = await this.vendedoras.buscarPorCodigoErp(codigo);
            dono = v
              ? `carteira de ${v.nome}`
              : `vendedora ${codigo} (não cadastrada)`;
          }
          linhas.push(
            `${c.nome}${c.codigoErp ? ` (código ${c.codigoErp})` : ''} — ${dono}`,
          );
        }

        return { status: achados.length > 1 ? 'AMBIGUO' : 'OK', linhas };
      },

      /**
       * ATRIBUIR UM CLIENTE SEM DONA A UMA VENDEDORA — 09/10/2026.
       *
       * ====================================================================
       * A PRIMEIRA ESCRITA DA AGENTE SOBRE CADASTRO DE CLIENTE.
       *
       * Nasceu da lista de Ouro: 19 dos 48 não têm vendedora, e o primeiro
       * colocado — 39 compras — é um deles. Ver a lista e não poder arrumar
       * ali mesmo é o que o Lucas pediu para resolver.
       *
       * ELA SÓ PREENCHE O QUE ESTÁ EM BRANCO. Transferir cliente de uma
       * vendedora para outra NÃO passa por aqui: carteira é o que define o
       * que cada vendedora vê e recebe, e trocar isso numa frase ambígua é
       * caro demais. Quando o cliente já tem dona, a ferramenta diz QUEM É e
       * não grava nada.
       *
       * A garantia não é este `if`: é o `WHERE vendedora_codigo_erp IS NULL`
       * do `atribuirVendedoraSeSemDona`. O `if` existe para a FRASE ficar
       * boa; a regra existe na escrita.
       * ====================================================================
       */
      // SEM `clientes:write`, A CHAVE NEM EXISTE no objeto devolvido — e por
      // isso a ferramenta nao e declarada ao modelo. Nao ha versao recusavel.
      ...(podeAtribuirCarteira
        ? {
            gestaoAtribuirVendedora: async ({ cliente, vendedora }) => {
              // A VENDEDORA PRIMEIRO, e é de propósito: é ela que decide se a
              // pessoa pode mexer nisso. Resolver o cliente antes faria a resposta
              // falar de um cliente mesmo quando a vendedora está fora da equipe.
              const daVendedora = await this.comVendedora(
                equipe,
                vendedora,
                async (_id, codigoErp) => (codigoErp ? [codigoErp] : []),
              );
              const candidatas = daVendedora.nomes ?? [];
              if (daVendedora.status === 'AMBIGUA') {
                return {
                  mensagem:
                    `Há mais de uma vendedora com esse nome: ${candidatas.join(', ')}. ` +
                    'Pergunte qual delas antes de atribuir. Nada foi alterado.',
                };
              }
              if (daVendedora.status === 'NAO_ENCONTRADA') {
                return {
                  mensagem:
                    'Não encontrei essa vendedora' +
                    (candidatas.length
                      ? `. Parecidas: ${candidatas.join(', ')}`
                      : '') +
                    '. Nada foi alterado.',
                };
              }
              const codigoDaVendedora = daVendedora.linhas[0];
              if (!codigoDaVendedora) {
                // Vendedora sem cadastro no ERP não tem carteira — o mesmo caso que
                // o `ConsultarCarteiraVendedoraUseCase` trata devolvendo vazio.
                return {
                  mensagem:
                    `A ${daVendedora.vendedora} não tem código no ERP, e a carteira ` +
                    'é por esse código. Nada foi alterado — isso precisa ser ' +
                    'corrigido no cadastro dela.',
                };
              }

              const achados = await this.clientes.buscarPorNomeParcial(
                cliente,
                MAXIMO_CLIENTES_HOMONIMOS + 1,
              );
              if (achados.length === 0) {
                return {
                  mensagem: `Não encontrei nenhum cliente com esse nome. Nada foi alterado.`,
                };
              }
              // HOMÔNIMO NÃO VIRA ESCOLHA DO MODELO. Com duas pessoas de nome
              // parecido, gravar na primeira seria pôr o cliente de alguém na
              // carteira de outra pessoa sem ninguém saber.
              if (achados.length > 1) {
                return {
                  mensagem:
                    `Há mais de um cliente com esse nome: ` +
                    `${achados
                      .slice(0, MAXIMO_CLIENTES_HOMONIMOS)
                      .map(
                        (c) =>
                          `${c.nome}${c.codigoErp ? ` (código ${c.codigoErp})` : ''}`,
                      )
                      .join('; ')}. ` +
                    'Pergunte qual deles, pelo código. Nada foi alterado.',
                };
              }

              const alvo = achados[0];
              if (alvo.vendedoraCodigoErp) {
                const dona = await this.vendedoras.buscarPorCodigoErp(
                  alvo.vendedoraCodigoErp,
                );
                return {
                  mensagem:
                    `${alvo.nome} já está na carteira de ` +
                    `${dona?.nome ?? `uma vendedora não cadastrada (${alvo.vendedoraCodigoErp})`}. ` +
                    'NÃO alterei nada: eu só preencho cliente que está sem vendedora. ' +
                    'Para trocar a carteira, isso é feito no painel.',
                };
              }

              // `id` e opcional na entidade (ela existe antes de ser gravada). Aqui
              // ele veio do banco, entao a ausencia seria defeito — e sem id nao ha
              // o que atualizar.
              if (!alvo.id) {
                return {
                  mensagem:
                    'Não consegui identificar esse cliente no cadastro. Nada foi alterado.',
                };
              }
              const gravou = await this.clientes.atribuirVendedoraSeSemDona(
                alvo.id,
                codigoDaVendedora,
              );
              if (!gravou) {
                // Chegou aqui com o `if` acima dizendo que estava vazio: alguém
                // preencheu no meio do caminho — a sincronização do ERP mexe nos
                // clientes com frequência. Dizer "pronto" aqui seria mentir.
                return {
                  mensagem:
                    `${alvo.nome} ganhou uma vendedora enquanto eu gravava, e eu NÃO ` +
                    'sobrescrevi. Peça para conferir de quem é agora.',
                };
              }

              // O LOG É O QUE TORNA UMA REVERSÃO DETECTÁVEL. A integração atualiza
              // cliente com frequência; se um dia ela apagar isto, a única forma de
              // descobrir é ter registrado que nós escrevemos. Sem nome de cliente.
              this.logger.log(
                `Carteira atribuida: cliente ${alvo.id} -> vendedora ${codigoDaVendedora}` +
                  (solicitante ? ` (pedido por ${solicitante})` : ''),
              );
              return {
                mensagem:
                  `Pronto: ${alvo.nome} agora está na carteira da ${daVendedora.vendedora}. ` +
                  'Responda com isso, sem alterar nomes.',
              };
            },
          }
        : {}),
      /**
       * O DIA DE UMA VENDEDORA NUMA FRASE — a pergunta "como esta o canal da
       * Marina hoje".
       *
       * ====================================================================
       * ISTO NAO LE O WHATSAPP DELA. LE O REGISTRO DO QUE PASSOU POR ELE.
       *
       * A diferenca importa e nao e sutil. Os numeros aqui — com quantas
       * clientes falou, o que marcou, o que vendeu, o que ficou devendo — sao
       * EXATOS e custam uma consulta. Dizer O QUE a cliente quer exigiria ler
       * o texto das conversas, que e outra coisa: custa por conversa lida e
       * ainda nao existe.
       *
       * Quem responder "a Marina esta negociando um anel" a partir DESTES
       * dados estaria inventando. O que estes dados sustentam e "a Marina
       * falou com quatro clientes e marcou duas".
       * ====================================================================
       */
      gestaoDiaDaVendedora: async ({ vendedora, dia }) =>
        this.comVendedora(equipe, vendedora, async (id) => {
          // ================================================================
          // O DIA TEM DUAS FONTES, E A SEGUNDA ENTROU EM 29/09/2026.
          //
          // A linha do tempo so enxerga quem esta CADASTRADO como cliente —
          // um atendimento exige `cliente_id`. Entao "a Aline falou com
          // alguem hoje?" respondia NAO num dia em que ela trocou mensagem
          // com uma pessoa nova, que e justamente a conversa que mais
          // interessa: a que ainda pode virar cliente.
          //
          // O ponteiro nao tem esse buraco — ele registra toda conversa do
          // celular dela, cadastrada ou nao. Vai junto, e e dele que sai a
          // contagem de "com quantas pessoas ela falou".
          // ================================================================
          const { de, ate } = janelaDoDia(dia);
          const [pontos, conversas] = await Promise.all([
            this.linha.doDia(id, dia),
            this.conversas.entre(de, ate, id),
          ]);
          if (pontos.length === 0 && conversas.length === 0) return [];
          return resumoDoDia(pontos, await this.comNome(conversas));
        }),

      /**
       * QUEM ESTA CONVERSANDO AGORA — 29/09/2026, pedido do Lucas.
       *
       * ====================================================================
       * A UNICA LEITURA DA GESTAO QUE NAO ESPERA O LEITOR.
       *
       * Todas as outras — inclusive o `dia_da_vendedora` logo acima — leem a
       * linha do tempo, que so existe depois que o leitor roda, e o leitor
       * roda uma hora depois de a conversa PARAR. "A Aline esta com algum
       * cliente?" e uma pergunta sobre o presente sendo respondida por um
       * dado que e, por construcao, de uma hora atras.
       *
       * Em 29/09 o Lucas trocou mensagem com a vendedora as 15:08 e as 15:17
       * a Anastasia respondeu que nao havia registro nenhum. Estava correta e
       * era inutil: o ponteiro sabia da conversa desde as 15:08.
       * ====================================================================
       *
       * TRES COISAS QUE ELA NAO PODE DIZER, e as tres estao na forma da
       * resposta:
       *
       *   - NAO DIZ O ASSUNTO. Isto e ponteiro, nao texto.
       *   - NAO CHAMA DE CLIENTE quem o sistema ainda nao identificou. Sem o
       *     leitor, o numero desconhecido e indistinguivel entre a cliente
       *     nova e o entregador — e contar os dois juntos como "2 clientes"
       *     seria inventar com cara de numero.
       *   - NAO MOSTRA O TELEFONE. Quem pergunta isto nao vai ligar para
       *     ninguem; um numero de contato que nem se sabe se e cliente so
       *     serviria para ser repassado adiante. Mesma regra do aviso de lead.
       *
       * A conversa `IGNORADA` fica de fora no repositorio — ver o comentario
       * da porta. E privacidade: o WAHA le a conta inteira, e a familia da
       * vendedora nao e assunto da gestao.
       */
      gestaoConversasAgora: async ({ vendedora, minutos }) => {
        const janela =
          typeof minutos === 'number' && minutos >= 1 && minutos <= 1440
            ? Math.floor(minutos)
            : MINUTOS_CONVERSA_AGORA;
        const agora = Date.now();
        const desde = new Date(agora - janela * 60_000);

        const responder = async (
          vendedoraId: string | null,
        ): Promise<string[]> => {
          // COM NOME, o repositorio ja recorta. SEM nome, o recorte de equipe
          // e aplicado aqui — a gerente nao ve o celular de outro time.
          const vivas = (
            await this.conversas.entre(desde, new Date(agora), vendedoraId)
          ).filter((c) => vendedoraId !== null || alcanca(c.vendedoraId));

          if (vivas.length === 0) return [];

          // So no caso da loja inteira: com uma vendedora so, o nome dela ja
          // vem do `comVendedora` e repeti-lo em cada linha seria ruido.
          const nomes =
            vendedoraId === null
              ? new Map(
                  (await this.vendedoras.listar({}))
                    .filter((v): v is typeof v & { id: string } => !!v.id)
                    .map((v) => [v.id, v.nome] as [string, string]),
                )
              : null;

          const linhas = [
            `${vivas.length} conversa(s) com mensagem nos últimos ${janela} min.`,
          ];
          for (const c of await this.comNome(vivas)) {
            const ha = Math.max(
              0,
              Math.round((agora - c.ultimaMensagemEm.getTime()) / 60_000),
            );
            const dona = nomes
              ? `${nomes.get(c.vendedoraId) ?? 'vendedora fora do cadastro'}: `
              : '';
            linhas.push(
              `${dona}${c.cliente ?? 'número ainda NÃO identificado'} — última mensagem há ${ha} min`,
            );
          }
          return linhas;
        };

        return vendedora && vendedora.trim()
          ? this.comVendedora(equipe, vendedora, (id) => responder(id))
          : { status: 'OK' as const, linhas: await responder(null) };
      },

      /**
       * O FUNIL AGORA — 21/09/2026. O espelho da carteira da Elena.
       *
       * SEM NOME, A LOJA INTEIRA; com nome, so aquela vendedora. E a
       * assimetria de sempre, e ela e o motivo de esta ferramenta ser OUTRA e
       * nao a mesma da vendedora com um campo a mais: la nao existe "de
       * quem", entao nenhuma frase alcanca a carteira de uma colega.
       *
       * NAO FALA DE VENDA NEM DE VALOR. Este numero e sobre onde as pessoas
       * estao, nao sobre quanto entrou — misturar os dois aqui faria parecer
       * que "5 em negociacao" tem um valor associado, e nao tem.
       */
      /**
       * O PANORAMA DE LEADS — 21/09/2026.
       *
       * ====================================================================
       * A GESTAO VE TUDO, E ISSO E DECISAO DO LUCAS.
       *
       * O AVISO de lead novo omite o telefone de proposito — o ADM nao liga
       * para ninguem, e um numero solto numa lista que ele nao pediu so
       * serviria para ser repassado adiante. Aqui e o oposto: ele PERGUNTOU,
       * e a resposta traz nome, telefone, o que a pessoa procura e a ocasiao.
       *
       * Pedir e receber e diferente de receber sem pedir, e e so isso que
       * separa os dois textos.
       * ====================================================================
       *
       * COM NOME, os leads daquela vendedora. SEM NOME, a fila inteira:
       * quantos em cada estado, quem espera encaminhamento e quantos foram
       * para cada uma.
       */
      /**
       * AS METRICAS DE ATENDIMENTO — ANA-08 a ANA-12, 29/09/2026.
       *
       * ====================================================================
       * AS CINCO NUMA FERRAMENTA SO.
       *
       * "Como foi o mes?" nao e cinco perguntas: e uma. Cinco ferramentas
       * separadas fariam o modelo encadear cinco chamadas — cinco idas ao
       * banco e cinco turnos pagos — para montar cinco linhas de texto.
       *
       * A AMOSTRA VAI EM TODA MEDIA, e isso e o mais importante aqui. Com um
       * lead e um celular conectado na base, toda media desta safra sai de
       * dois ou tres casos: sem o `n` ao lado, a anedota chega com cara de
       * indicador e a gestao decide em cima dela.
       * ====================================================================
       */
      gestaoMetricas: async ({ de, ate, periodo }) => {
        const recorte = datasDeRecorte(de, ate);
        const janela = recorte ?? janelaDoPeriodo(periodo);

        const r = await this.metricas.execute({
          de: janela.de,
          ate: janela.ate,
          vendedoraIds: equipe ?? null,
        });

        const linhas: string[] = [
          fraseDaConversao(r.conversao),
          comAmostra(r.primeiraResposta, 'Tempo médio até a primeira resposta'),
          comAmostra(r.duracaoDoAtendimento, 'Duração média do atendimento'),
          comAmostra(r.ateFecharVenda, 'Tempo médio até fechar a venda'),
        ];

        if (r.leadsPorVendedora.length > 0) {
          linhas.push(
            'Leads por vendedora: ' +
              r.leadsPorVendedora
                .map((l) => `${l.nome} ${l.quantos}`)
                .join(', ') +
              '.',
          );
        } else {
          linhas.push('Nenhum lead novo no período.');
        }

        if (r.interacoesPorVendedora.length > 0) {
          linhas.push(
            'Interações por vendedora: ' +
              r.interacoesPorVendedora
                .map(
                  (i) =>
                    `${i.nome} ${i.total} (${i.daVendedora} dela) em ${i.atendimentos} atendimento(s)`,
                )
                .join(', ') +
              '.',
          );
        } else {
          linhas.push('Nenhuma interação registrada no período.');
        }

        return {
          status: 'OK' as const,
          de: janela.de,
          ate: janela.ate,
          linhas,
        };
      },

      /**
       * OS CINCO RANKINGS — ANA-14, 29/09/2026.
       *
       * ====================================================================
       * O TEMPO DE RESPOSTA SAI NO RELOGIO DA LOJA, COM O CORRIDO AO LADO.
       *
       * Cliente escreve 23h40 e a vendedora responde 8h10: corrido sao 8h30 e
       * ela e a pior da equipe; no relogio da loja sao 10 minutos e ela e a
       * melhor. Como o telefone corporativo recebe a qualquer hora, inclusive
       * no fim de semana, ranquear pelo corrido ordenaria por QUANDO a
       * cliente escreveu — nao por como a vendedora atendeu.
       *
       * O corrido vai junto porque e ele que mostra quem responde fora do
       * expediente: esforco que o relogio da loja apaga.
       * ====================================================================
       */
      gestaoRankings: async ({ eixo, de, ate, periodo }) => {
        const recorte = datasDeRecorte(de, ate);
        const janela = recorte ?? janelaDoPeriodo(periodo);

        const r = await this.rankings.execute({
          de: janela.de,
          ate: janela.ate,
          vendedoraIds: equipe ?? null,
        });

        const tempo = (p: PostoDeRanking) =>
          `${p.nome} ${emPortugues(p.valor)}` +
          (p.corrido !== undefined && p.corrido !== p.valor
            ? ` (${emPortugues(p.corrido)} corridos)`
            : '') +
          ` — ${p.amostra} caso(s)`;

        const contagem = (p: PostoDeRanking, unidade: string) =>
          `${p.nome} ${p.valor} ${unidade}`;

        const eixos: Record<string, () => string> = {
          RESPOSTA: () =>
            r.respondeMaisRapido.length
              ? 'Responde mais rápido: ' +
                r.respondeMaisRapido.map(tempo).join('; ') +
                '.'
              : 'Ainda não há vendedora com casos suficientes para ranquear tempo de resposta.',
          FECHAMENTO: () =>
            r.fechaMaisRapido.length
              ? 'Fecha venda em menos tempo: ' +
                r.fechaMaisRapido.map(tempo).join('; ') +
                '.'
              : 'Nenhum atendimento fechado em venda no período — não dá para ranquear.',
          INTERACOES: () =>
            r.maisInterage.length
              ? 'Mais interage: ' +
                r.maisInterage
                  .map(
                    (p) =>
                      `${p.nome} ${p.valor} interação(ões) em ${p.amostra} atendimento(s)`,
                  )
                  .join('; ') +
                '.'
              : 'Nenhuma interação registrada no período.',
          CONVERSAO: () =>
            r.maisConverte.length
              ? 'Mais converte: ' +
                r.maisConverte
                  .map(
                    (p) =>
                      `${p.nome} ${p.valor}% em ${p.amostra} lead(s) decidido(s)`,
                  )
                  .join('; ') +
                '.'
              : 'Nenhuma vendedora tem leads com desfecho suficientes para ranquear conversão.',
          LEADS: () =>
            r.maisLeads.length
              ? 'Recebe mais leads: ' +
                r.maisLeads.map((p) => contagem(p, 'lead(s)')).join('; ') +
                '.'
              : 'Nenhum lead atribuído no período.',
        };

        const linhas = eixo
          ? [eixos[eixo]()]
          : Object.values(eixos).map((f) => f());

        // ==================================================================
        // QUEM FICOU DE FORA APARECE, E ISSO NAO E DETALHE.
        //
        // Sem esta linha, a vendedora com um unico atendimento simplesmente
        // NAO EXISTE no ranking — e quem le conclui que ela nao trabalhou,
        // quando a verdade e que ela nao tem casos suficientes para uma media
        // significar alguma coisa.
        // ==================================================================
        if (r.semAmostra.length > 0) {
          linhas.push(
            `Fora dos rankings de média por terem menos de ${MINIMO_PARA_RANQUEAR} casos: ` +
              `${r.semAmostra.join(', ')}. Isso não quer dizer que não atenderam.`,
          );
        }

        return {
          status: 'OK' as const,
          de: janela.de,
          ate: janela.ate,
          linhas,
        };
      },

      /**
       * A ANÁLISE DE TOM — ANA-15, 29/09/2026.
       *
       * ====================================================================
       * CADA RECUSA DIZ O MOTIVO, E ISSO NÃO É POLIDEZ.
       *
       * "Não encontrei" cobre quatro situações com consertos diferentes: a
       * vendedora não existe, o celular dela não está conectado, a cliente
       * não está cadastrada, ou não há conversa entre as duas. Quem pergunta
       * age diferente em cada uma — e com uma única frase genérica conclui,
       * quase sempre, que não houve atendimento.
       * ====================================================================
       */
      gestaoTom: async ({ vendedora, cliente }) =>
        this.comVendedora(equipe, vendedora, async (id) => {
          const r = await this.tom.execute(id, cliente);

          switch (r.status) {
            case 'OK':
              return r.linhas;
            case 'VENDEDORA_SEM_CELULAR':
              return [
                'O número dela não está conectado, então não dá para ler a conversa. ' +
                  'Diga isso — não conclua que não houve atendimento.',
              ];
            case 'CLIENTE_NAO_ENCONTRADO':
              return [`Não achei nenhuma cliente com esse nome (${cliente}).`];
            case 'SEM_CONVERSA':
              return [
                'Não há conversa entre as duas no celular dela. Pode ser que ' +
                  'nunca tenha havido, ou que seja antiga demais e já tenha saído do aparelho.',
              ];
            default:
              return [
                'Não consegui ler a conversa agora. Vale tentar de novo.',
              ];
          }
        }),

      /**
       * COMPARAR COM OUTROS ANOS — 29/09/2026.
       *
       * ====================================================================
       * OS DOIS NUMEROS VAO JUNTOS, E ESSA E A DECISAO.
       *
       * Com o mes correndo, a comparacao e cortada no mesmo dia em todos os
       * anos — senao o ano atual parece pior SEMPRE, e mais no comeco do mes.
       * Mas o mes FECHADO dos anos passados vai junto, porque "e quanto
       * fechou setembro passado?" e a pergunta seguinte, sempre.
       *
       * Conferido em 29/09: setembro/2024 ate o dia 29 deu R$ 511 mil, e o
       * mes fechou em R$ 847 mil — 66% de diferenca. Comparar mes parcial
       * com mes inteiro teria dito que 2026 caiu muito mais do que caiu.
       * ====================================================================
       */
      gestaoCompararAnos: async ({ mes, de, ate, vendedora }) => {
        const recorte = datasDeRecorte(de, ate);

        const comVendedora = async (
          fn: (id: string | null) => Promise<GestaoLeituraResultado>,
        ) =>
          vendedora && vendedora.trim()
            ? this.comVendedora(equipe, vendedora, async (id) => {
                const r = await fn(id);
                return r.status === 'OK' ? r.linhas : [];
              })
            : fn(null);

        return comVendedora(async (vendedoraId) => {
          const r =
            mes !== undefined && mes >= 1 && mes <= 12
              ? await this.compararAnos.porMes(mes, vendedoraId)
              : recorte
                ? await this.compararAnos.porPeriodo(
                    recorte.de,
                    recorte.ate,
                    vendedoraId,
                  )
                : null;

          if (r === null) {
            // DATA DADA E NAO ENTENDIDA E DIFERENTE DE DATA NAO DADA.
            //
            // O `datasDeRecorte` devolve null em qualquer duvida — inclusive
            // quando a final vem antes da inicial, que e o caso do intervalo
            // que vira o ano. Sem esta distincao, quem pediu "15/12 a 15/01"
            // ouviria "me diga um recorte" depois de ter dito um, e tentaria
            // de novo do mesmo jeito.
            const tentou = Boolean(de || ate || mes !== undefined);
            return {
              status: 'OK' as const,
              linhas: [
                tentou
                  ? 'Não consegui usar esse recorte. Se for um intervalo que ' +
                    'atravessa a virada do ano (ex.: 15/12 a 15/01), ele ' +
                    'existiria em dois anos ao mesmo tempo e não dá para ' +
                    'comparar — peça um intervalo dentro do mesmo ano. ' +
                    'Para um mês, diga o mês.'
                  : 'Preciso saber QUAL recorte comparar: um mês (ex.: setembro) ' +
                    'ou um intervalo de datas. Pergunte.',
              ],
            };
          }

          if ('erro' in r) {
            return {
              status: 'OK' as const,
              linhas: [
                'Esse intervalo vira o ano (ex.: 15/12 a 15/01), e aí ele ' +
                  'existiria em dois anos ao mesmo tempo — não dá para comparar. ' +
                  'Peça um intervalo dentro do mesmo ano.',
              ],
            };
          }

          if (r.anos.length === 0) {
            return {
              status: 'OK' as const,
              linhas: [`Não há venda registrada em ${r.rotulo} em nenhum ano.`],
            };
          }

          const ordenados = [...r.anos].sort((a, b) => b.ano - a.ano);
          const linhas: string[] = [];

          if (r.cortadoNoDia !== null) {
            linhas.push(
              `Comparação de ${r.rotulo} até o dia ${r.cortadoNoDia} em todos os anos ` +
                `— ${ordenados[0].ano} ainda não fechou.`,
            );
          }

          ordenados.forEach((a, i) => {
            const anterior = ordenados[i + 1];
            const v = anterior ? variacao(a.receita, anterior.receita) : null;
            const delta =
              v === null
                ? ''
                : ` (${v > 0 ? '+' : ''}${v}% vs ${anterior.ano})`;
            const fechado =
              a.receitaFechada !== null
                ? `, mês fechado ${moeda(a.receitaFechada)}`
                : '';

            linhas.push(
              `${a.ano}: ${moeda(a.receita)} em ${a.quantidade} ` +
                `${a.quantidade === 1 ? 'venda' : 'vendas'}, ticket ${moeda(a.ticketMedio)}` +
                `${delta}${fechado}`,
            );
          });

          return { status: 'OK' as const, linhas };
        });
      },

      /**
       * ESTE PERIODO CONTRA O ANTERIOR — 29/09/2026, pedido do Lucas.
       *
       * ====================================================================
       * CLIENTES E VENDAS SAO NUMEROS DIFERENTES, E OS DOIS VAO NA RESPOSTA.
       *
       * A mesma cliente comprando tres vezes conta 1 cliente e 3 vendas. Ate
       * hoje so existia o segundo numero, e a Anastasia respondia "nao tenho
       * como contar quantos clientes diferentes compraram" — ela tinha, e
       * ninguem perguntava ao banco.
       *
       * Conferido em 29/09: 21 clientes em 22 vendas neste mes.
       * ====================================================================
       */
      gestaoCompararAnterior: async ({ periodo, de, ate, vendedora }) => {
        const recorte = datasDeRecorte(de, ate);

        const responder = async (vendedoraId: string | null) => {
          const c = recorte
            ? await this.compararAnterior.porDatas(
                recorte.de,
                recorte.ate,
                vendedoraId,
              )
            : await this.compararAnterior.porRecorte(
                periodo ?? 'MES',
                vendedoraId,
              );

          const linhas: string[] = [
            `${cap(c.rotulo)}: ${c.atual.clientes} cliente(s), ${c.atual.vendas} ` +
              `venda(s), ${moeda(c.atual.receita)} — ticket ${moeda(c.atual.ticketMedio)}`,
            `Período anterior: ${c.anterior.clientes} cliente(s), ${c.anterior.vendas} ` +
              `venda(s), ${moeda(c.anterior.receita)} — ticket ${moeda(c.anterior.ticketMedio)}`,
          ];

          const variacoes = [
            ['clientes', variacaoEntre(c.atual.clientes, c.anterior.clientes)],
            ['vendas', variacaoEntre(c.atual.vendas, c.anterior.vendas)],
            ['receita', variacaoEntre(c.atual.receita, c.anterior.receita)],
          ] as const;

          const ditas = variacoes
            .filter(([, v]) => v !== null)
            .map(
              ([nome, v]) => `${(v as number) > 0 ? '+' : ''}${v}% em ${nome}`,
            );

          linhas.push(
            ditas.length > 0
              ? ditas.join(' · ')
              : 'Não houve venda no período anterior, então não dá para calcular variação.',
          );

          // ================================================================
          // O FECHADO VAI JUNTO QUANDO HOUVE CORTE.
          //
          // Comparar mes parcial com mes inteiro faria o atual parecer pior
          // SEMPRE — no dia 2, 93% de queda aparente. Mas "o mes passado
          // inteiro deu quanto?" e a pergunta seguinte, e sem ela a
          // comparacao justa parece esconder o numero que a gestao conhece.
          // ================================================================
          if (c.anteriorFechado) {
            linhas.push(
              `Para referência, o período anterior FECHADO: ` +
                `${c.anteriorFechado.clientes} cliente(s), ${moeda(c.anteriorFechado.receita)}. ` +
                `A comparação acima corta os dois no mesmo ponto.`,
            );
          }

          return linhas;
        };

        return vendedora && vendedora.trim()
          ? this.comVendedora(equipe, vendedora, responder)
          : { status: 'OK' as const, linhas: await responder(null) };
      },

      gestaoPanoramaLeads: async ({ vendedora, status, dia }) => {
        if (vendedora && vendedora.trim()) {
          // O RECORTE DA GESTAO — 08/10/2026. O status e validado como a etapa
          // do funil: valor inventado vira SEM recorte, nunca filtro por valor
          // inexistente. Ver `statusDeLead`.
          const pedido = statusDeLead(status);
          const janela = oDiaInteiro(dia);
          return this.comVendedora(
            equipe,
            vendedora,
            async (_id, codigoErp) => {
              if (!codigoErp) return [];
              // ============================================================
              // A GESTAO VE TUDO — INCLUSIVE O QUE ELA JA RESOLVEU.
              //
              // O `false` e o que separa esta leitura da lista DELA. A da
              // vendedora e uma FILA ("o que eu tenho para fazer") e por isso
              // esconde o resolvido; esta e uma PRESTACAO DE CONTAS ("como foi
              // com os leads que mandei"), e ali o resolvido E a resposta.
              //
              // Sem isto, perguntar "ele deu baixa em algum?" devolvia "nao tem
              // nenhum lead" — que e verdade sobre a fila e mentira sobre a
              // pergunta. Aconteceu em 22/09/2026, com o Lucas do outro lado.
              // ============================================================
              const achados = await this.leads.listarPorVendedora(
                codigoErp,
                MAXIMO_LEADS + 1,
                false,
                { ...(pedido ? { status: pedido } : {}), ...janela },
              );
              const linhas = achados
                .slice(0, MAXIMO_LEADS)
                .map((l) => linhaDoLead(l, true));
              // Teto silencioso mente por omissao — ver a licao da carteira.
              if (achados.length > MAXIMO_LEADS) {
                linhas.push(
                  `Ha mais de ${MAXIMO_LEADS}; estes sao os mais recentes. Diga isso.`,
                );
              }
              return linhas;
            },
          );
        }

        // ================================================================
        // O RECORTE TAMBEM AQUI — 23/10/2026.
        //
        // O panorama responde pela LOJA, e a quebra por vendedora vinha
        // inteira: para a gerente de vendas, era a lista de quem nao e da
        // equipe dela com o numero de leads ao lado.
        //
        // O panorama trabalha por CODIGO (e a chave do lead) e o recorte vem
        // em ID — a traducao e esta lista, que esta ferramenta ja buscava
        // para trocar codigo por nome.
        // ================================================================
        const todasAsVendedoras = await this.vendedoras.listar({});
        const codigosDaEquipe =
          equipe === null
            ? null
            : todasAsVendedoras
                .filter((v) => !!v.id && alcanca(v.id) && !!v.codigoErp)
                .map((v) => v.codigoErp as string);

        const [panorama, esperando] = await Promise.all([
          this.leads.panoramaDeLeads(codigosDaEquipe),
          this.leads.listarAguardandoGestao(MAXIMO_LEADS),
        ]);

        if (panorama.total === 0) return { status: 'OK', linhas: [] };

        const linhas = [
          `${panorama.total} ${panorama.total === 1 ? 'lead' : 'leads'} no total: ` +
            panorama.porEstado
              .map((e) => `${e.quantos} ${estadoLegivel(e.estado)}`)
              .join(', ') +
            '.',
        ];

        // A FILA VEM COM NOME E TELEFONE: e sobre ela que o ADM decide agora.
        for (const lead of esperando) {
          linhas.push(`Esperando encaminhamento: ${linhaDoLead(lead, true)}`);
        }

        // E o codigo da vendedora vira NOME — ninguem decide olhando "012".
        if (panorama.porVendedora.length > 0) {
          // A LISTA JA VEIO ACIMA. Ela se chamava `equipe` aqui dentro e
          // SOMBREAVA o recorte — foi o que escondeu este furo: dentro deste
          // bloco, `equipe` deixava de ser a equipe.
          const nomePorCodigo = new Map(
            todasAsVendedoras
              .filter((v) => v.codigoErp)
              .map((v) => [v.codigoErp as string, v.nome]),
          );
          // E O LACO CONFERE DE NOVO — 23/10/2026. O recorte ja foi para o
          // banco; isto e o cinto por cima do suspensorio, e custa um `Set`:
          // o dia em que o repositorio esquecer o filtro, a linha nao sai
          // mesmo assim. Dado que atravessa fronteira nao e nosso.
          const permitidos = codigosDaEquipe && new Set(codigosDaEquipe);
          for (const v of panorama.porVendedora) {
            if (permitidos && !permitidos.has(v.codigo)) continue;
            linhas.push(
              `${nomePorCodigo.get(v.codigo) ?? v.codigo}: ${v.quantos} ` +
                `${v.quantos === 1 ? 'lead encaminhado' : 'leads encaminhados'}`,
            );
          }
        }

        return { status: 'OK', linhas };
      },

      gestaoFunil: async ({ vendedora, etapa, dia }) => {
        // O RECORTE VIAJA JUNTO — 08/10/2026. Por ETAPA responde "quem esta SO
        // em negociacao"; por DIA, "o que abriu hoje". Os dois ja existiam no
        // `FiltroAuditoria`; o que faltava era a ferramenta oferece-los.
        const valida = etapaAberta(etapa);
        const recorte = {
          ...(valida ? { etapa: valida } : {}),
          ...oDiaInteiro(dia),
        };

        if (vendedora && vendedora.trim()) {
          return this.comVendedora(equipe, vendedora, async (id) => {
            const [r, lista] = await Promise.all([
              this.auditoria.resumo({
                apenasAbertos: true,
                vendedoraId: id,
                ...recorte,
              }),
              this.auditoria.listar({
                apenasAbertos: true,
                vendedoraId: id,
                ...recorte,
                limit: TETO_FUNIL_NOMEADO,
              }),
            ]);
            const dela = r.vendedoras[0];
            if (!dela) return [];
            const linhas = [fraseDoFunil(dela.total, dela.porEtapa)];
            if (dela.aguardandoRelato > 0) {
              linhas.push(
                dela.aguardandoRelato === 1
                  ? '1 deles esta esperando o relato dela'
                  : `${dela.aguardandoRelato} deles estao esperando o relato dela`,
              );
            }
            return [...linhas, ...nomesDoFunil(lista, false)];
          });
        }

        // A LOJA — OU A EQUIPE. Uma linha do todo, e depois uma por vendedora:
        // e a leitura que a gestao faz, primeiro o tamanho, depois de quem e.
        const r = await this.auditoria.resumo({
          apenasAbertos: true,
          ...recorte,
        });

        // ================================================================
        // O RECORTE E APLICADO DEPOIS DA CONSULTA, e aqui isso e correto —
        // ao contrario do `itens_mais_vendidos`, onde recusar depois de
        // consultar deixaria o dado carregado a um `return` de distancia.
        //
        // A diferenca e o que a consulta traz: ali era o FATURAMENTO da
        // loja; aqui e a contagem de atendimentos abertos por vendedora, ja
        // quebrada por pessoa. Filtrar a lista e a operacao natural, e nao
        // ha um agregado da loja para vazar — o total e recomputado abaixo,
        // a partir das linhas que sobraram.
        // ================================================================
        const daEquipe = r.vendedoras.filter((v) => alcanca(v.vendedoraId));
        const total =
          equipe === null
            ? r.total
            : daEquipe.reduce((soma, v) => soma + v.total, 0);

        if (total === 0) return { status: 'OK', linhas: [] };

        const sujeito = equipe === null ? 'A loja' : 'A equipe';
        const porEtapa =
          equipe === null
            ? r.porEtapa
            : somarEtapas(daEquipe.map((v) => v.porEtapa));

        const linhas = [`${sujeito} tem ${fraseDoFunil(total, porEtapa)}.`];
        const esperando = daEquipe.reduce(
          (soma, v) => soma + v.aguardandoRelato,
          0,
        );
        if (esperando > 0) {
          linhas.push(
            esperando === 1
              ? '1 deles esta esperando o relato da vendedora'
              : `${esperando} deles estao esperando o relato da vendedora`,
          );
        }
        for (const v of [...daEquipe].sort((a, b) => b.total - a.total)) {
          linhas.push(
            `${v.nome}: ${fraseDoFunil(v.total, v.porEtapa)}` +
              (v.aguardandoRelato > 0
                ? ` — ${v.aguardandoRelato} esperando relato`
                : ''),
          );
        }

        // ================================================================
        // OS NOMES, UMA CONSULTA POR VENDEDORA — 08/10/2026.
        //
        // E a diferenca em relacao a contagem logo acima, que busca tudo e
        // filtra depois. Ali o comentario explica por que aquilo e aceitavel:
        // o que vem e contagem por pessoa, e nao ha agregado da loja para
        // vazar.
        //
        // AQUI VEM NOME DE CLIENTE, e isso muda a conta. Buscar a loja
        // inteira e descartar depois faria nomes de outra equipe passarem
        // pela memoria — nao voltam na resposta, mas SAO LIDOS. Perguntar
        // por vendedora deixa a regra ESTRUTURAL: o que esta fora do escopo
        // nao e sequer consultado, e continua certo sozinho no dia em que
        // nascer uma segunda equipe (SP, o RF12).
        //
        // O CUSTO E BAIXO E MEDIDO: a equipe tem 7 ativas, e cada consulta e
        // indexada. Para quem alcanca TODO MUNDO (`equipe === null`, o caso
        // do ADMIN) uma consulta so continua valendo — nao ha escopo para
        // proteger.
        // ================================================================
        const comNome = daEquipe.filter((v) => v.total > 0);
        const paginas = await Promise.all(
          equipe === null
            ? [
                this.auditoria.listar({
                  apenasAbertos: true,
                  ...recorte,
                  limit: TETO_FUNIL_NOMEADO,
                }),
              ]
            : comNome.map((v) =>
                this.auditoria.listar({
                  apenasAbertos: true,
                  vendedoraId: v.vendedoraId,
                  ...recorte,
                  limit: TETO_FUNIL_NOMEADO,
                }),
              ),
        );
        const juntas = {
          itens: paginas.flatMap((p) => p.itens).slice(0, TETO_FUNIL_NOMEADO),
          total: paginas.reduce((s, p) => s + p.total, 0),
        };

        return {
          status: 'OK',
          linhas: [...linhas, ...nomesDoFunil(juntas, true)],
        };
      },

      // ====================================================================
      // CRIAR CATALOGO PELA CONVERSA — 22/10/2026.
      //
      // *"Vamos colocar para ela criar também o catálogo pelo WhatsApp; você
      // pega as informações importantes."*
      //
      // A IMPORTANTE E UMA SO: O NOME — refinado por ele em 22/10, depois de
      // ver a primeira versao pedir tambem o estilo:
      //
      //   *"pergunta o basico, nome do catalogo; o resto deixa padrao e
      //   depois ela muda"*.
      //
      // Entao o catalogo nasce JA LIBERADO para receber foto, com o padrao
      // da casa: tema vazio, formato 9:16 (o do story) e nenhuma observacao
      // — que e o que faz a montagem sair branca, grade de oito, como ele
      // decidiu em 16/09 (*"sem observacao voce deixa branco mesmo"*).
      //
      // O ESTILO CONTINUA ACEITO, e nao e contradicao: se ela ja disser o
      // padrao na mesma frase, guardar e de graca e poupa a ida ao painel.
      // O que caiu foi PERGUNTAR por ele.
      //
      // SEM `catalogo:write`, A CHAVE NEM EXISTE no objeto devolvido, entao
      // a ferramenta nao e declarada ao modelo. Nao ha versao recusavel.
      // ====================================================================
      ...(podeCatalogo
        ? {
            // ================================================================
            // O CATÁLOGO EM PDF — RF47, 22/10/2026.
            //
            // *"As fotos já são a página inteira, e os preços já estão nas
            // fotos. O que falta é pegar a foto e colocar no PDF inteiro. E a
            // capa ela diz qual seria."*
            //
            // O catálogo é achado pelo NÚMERO ou pelo NOME — as duas formas
            // que ela usa na conversa.
            // ================================================================
            gestaoPdfDoCatalogo: async ({ catalogo, capa, textoCapa }) => {
              const alvo = await this.acharCatalogo(catalogo);
              if (!alvo) {
                // ============================================================
                // E SE NÃO ERA CATÁLOGO? — 23/10/2026, visto em produção.
                //
                // Ele pediu as fotos de uma peça e disse "gera um pdf". A
                // agente entendeu CATÁLOGO e respondeu "de qual catálogo?" —
                // a pergunta certa para a frase errada. O que ele queria era a
                // última resposta em arquivo, que é outra ferramenta.
                //
                // A descrição das duas passou a marcar a fronteira; esta
                // mensagem é a segunda rede, para quando o modelo chegar aqui
                // assim mesmo.
                // ============================================================
                return {
                  arquivo: null,
                  mensagem:
                    'Não achei esse catálogo entre os que estão recebendo foto. ' +
                    'Se ela não falou de catálogo nenhum — se pediu o PDF do que ' +
                    'você acabou de mostrar —, use "mandar_relatorio" em vez ' +
                    'desta. Se era catálogo mesmo, pergunte o número ou o nome.',
                };
              }

              const pdf = await this.pdfDeFotos.execute(
                alvo.id,
                capa ?? null,
                textoCapa ?? null,
              );
              return {
                arquivo: {
                  conteudo: pdf.conteudo,
                  mime: 'application/pdf',
                  nome: pdf.nome,
                  legenda: `${alvo.nome} — ${pdf.paginas} ${pdf.paginas === 1 ? 'página' : 'páginas'}`,
                },
                mensagem:
                  `O PDF do catálogo ${alvo.numero} — "${alvo.nome}" saiu com ` +
                  `${pdf.paginas} ${pdf.paginas === 1 ? 'página' : 'páginas'}, uma foto por página. ` +
                  // A CAPA É ESCOLHIDA POR PADRÃO, e escolha calada é escolha
                  // que ninguém revisa: a agente diz qual peça abriu e o que
                  // ficou escrito, e ela corrige numa frase se não era isso.
                  // ESCOLHA CALADA É ESCOLHA QUE NINGUÉM REVISA — e a capa
                  // tem duas origens desde 23/10: a imagem de capa que ela
                  // mandou, ou uma das peças. A frase diz QUAL das duas, e o
                  // convite muda com ela: quem já tem capa própria não precisa
                  // ouvir que pode mandar uma.
                  (pdf.capa
                    ? pdf.capa.enviada
                      ? `A capa é a IMAGEM DE CAPA do catálogo — a que ela mandou dizendo que era a capa —, ` +
                        `com "${pdf.capa.texto}" escrito por cima. DIGA isso, e que dá para trocar o texto. `
                      : `A capa é a foto${pdf.capa.codigo ? ` da ${pdf.capa.codigo}` : ''}, ` +
                        `com "${pdf.capa.texto}" escrito por cima. DIGA isso, e que dá para trocar a foto, ` +
                        `trocar o texto, ou mandar uma imagem dizendo "essa é a capa" — aí a capa deixa de ser peça. `
                    : '') +
                  (pdf.cortadas > 0
                    ? `Ficaram ${pdf.cortadas} de fora, que é o teto do arquivo — DIGA isso a ela. `
                    : '') +
                  'Diga em uma frase curta que mandou, e NÃO repita a lista de peças.',
              };
            },

            // ============================================================
            // O AJUSTE PELA CONVERSA — RF47, 23/10/2026.
            //
            // *"Ela pode pedir algum ajuste igual como ela pede no painel:
            // muda isso, muda aquilo."*
            //
            // O NOME E A CAPA. Mudar o nome do catalogo muda o que vai
            // escrito na capa do proximo PDF — e foi por isso que ele entrou
            // aqui em vez de ficar so no painel: no video ela troca
            // justamente o texto da frente.
            //
            // TIRAR NAO APAGA. A peca sai da edicao e o painel devolve; a
            // imagem fica onde esta, que com o RF32 pode ser a foto do
            // CADASTRO da peca — apagar aquilo estragaria os proximos
            // catalogos, e foi o defeito que ele pegou em 22/10.
            // ============================================================
            gestaoAjustarCatalogo: async ({ catalogo, nome, tirar }) => {
              const alvo = await this.acharCatalogo(catalogo);
              if (!alvo) {
                return {
                  mensagem:
                    'Não achei esse catálogo entre os que estão recebendo foto. ' +
                    'Diga isso e pergunte o número ou o nome dele.',
                };
              }

              const feitos: string[] = [];

              const nomeNovo = String(nome ?? '').trim();
              if (nomeNovo) {
                await this.atualizarCatalogo.execute(alvo.id, {
                  nome: nomeNovo.slice(0, 120),
                });
                feitos.push(
                  `o catálogo ${alvo.numero} passou a se chamar "${nomeNovo}", ` +
                    'e é esse nome que vai escrito na capa do próximo PDF',
                );
              }

              const codigos = (tirar ?? [])
                .map((c) => String(c).trim().toUpperCase())
                .filter(Boolean);
              if (codigos.length > 0) {
                // O DETALHE VEM AGORA, e nao antes: se o nome mudou, e para
                // ler as fotos do catalogo ja atualizado.
                const detalhe = await this.catalogos.buscarPorId(alvo.id);
                const fotos = (detalhe?.fotos ?? []).filter(
                  (f) => f.status !== 'REPROVADA',
                );
                const tiradas: string[] = [];
                const naoAchei: string[] = [];
                for (const codigo of codigos) {
                  // TODAS AS FOTOS DAQUELA PECA, e nao a primeira: com o
                  // RF33 uma peca tem varias, e tirar uma deixaria a peca no
                  // PDF pelas outras.
                  const dela = fotos.filter(
                    (f) => (f.codigoErp ?? '').toUpperCase() === codigo,
                  );
                  if (dela.length === 0) {
                    naoAchei.push(codigo);
                    continue;
                  }
                  // O MESMO QUE O BOTAO DO PAINEL FAZ: status REPROVADA.
                  // Pelo repositorio, e nao pelo `CurarFotoUseCase`, porque a
                  // guarda dele ("a foto e deste catalogo?") aqui ja esta
                  // satisfeita por construcao — as fotos sairam do
                  // `buscarPorId` DESTE catalogo. Injetar o use case custaria
                  // um argumento no construtor, e catorze especificacoes
                  // montam este servico por posicao.
                  for (const f of dela) {
                    await this.catalogos.atualizarFoto(f.id, {
                      status: 'REPROVADA',
                    });
                  }
                  tiradas.push(
                    dela.length > 1
                      ? `${codigo} (${dela.length} fotos)`
                      : codigo,
                  );
                }
                if (tiradas.length > 0) {
                  feitos.push(
                    `tirei ${tiradas.join(', ')} do catálogo — sai do PDF, e dá ` +
                      'para devolver pelo painel',
                  );
                }
                if (naoAchei.length > 0) {
                  feitos.push(
                    `não achei ${naoAchei.join(', ')} nesse catálogo`,
                  );
                }
              }

              if (feitos.length === 0) {
                return {
                  mensagem:
                    'Não entendi o que mudar nesse catálogo — nada foi ' +
                    'alterado. Pergunte se é o nome ou alguma peça para tirar.',
                };
              }

              return {
                mensagem: `Feito: ${feitos.join('; ')}. Diga isso em uma frase curta.`,
              };
            },

            gestaoCriarCatalogo: async ({
              nome,
              tema,
              formato,
              estilo,
              pecas,
              usarUltimaLista,
            }) => {
              const limpo = String(nome ?? '').trim();
              if (!limpo) {
                return {
                  mensagem:
                    'Todo catálogo precisa de um nome. Pergunte como ela quer ' +
                    'chamar este — nada foi criado.',
                };
              }

              const catalogo = await this.criarCatalogo.execute({
                nome: limpo.slice(0, 120),
                tema: tema ? String(tema).trim().slice(0, 200) : null,
                formato: formato === '16:9' ? '16:9' : '9:16',
                criadoPorUserId: usuarioId ?? null,
                criadoPorNomeFallback: solicitante ?? undefined,
              });

              // O ESTILO E UM BONUS, e nunca um passo: se ela descreveu o
              // padrao na mesma frase, fica guardado; se nao, o catalogo sai
              // com o da casa e ela muda quando quiser.
              const descricao = String(estilo ?? '').trim();
              if (descricao) {
                await this.anexarReferencia.texto(
                  catalogo.id,
                  'OBSERVACAO',
                  descricao.slice(0, 2000),
                );
              }

              // LIBERA SEMPRE. Rascunho nao aparece para a agente, e um
              // catalogo que ela acabou de pedir e que nao recebe foto seria
              // pior que nao ter criado.
              await this.atualizarCatalogo.execute(catalogo.id, {
                status: 'COLETANDO',
              });

              // ============================================================
              // E AS PECAS, QUANDO ELA DISSE QUAIS — RF32, 22/10/2026.
              //
              // *"Me lista colar de até 10 mil"* e, quando a lista sai,
              // *"coloca essas peças no catálogo com o nome de under 10k"*.
              //
              // "ESSAS" SAI DA ULTIMA LISTA, E NAO DO MODELO. Os codigos sao
              // lidos da tabela que a propria ferramenta guardou — a mesma
              // que vira PDF. Se o modelo os redigitasse, uma lista de doze
              // poderia voltar com dez, e o catalogo sairia com duas pecas a
              // menos sem ninguem notar: e a Camila de quatro contatos que
              // vira tres, da concepcao de 24/09.
              //
              // Quando ela NOMEIA as pecas ("coloca a AN2568 e a GD5478"),
              // os codigos vem pelo `pecas` — e aí cada um e CONFERIDO no
              // banco. Codigo que o modelo invente nao vira peca: vira "nao
              // achei esse".
              // ============================================================
              const codigos = usarUltimaLista
                ? this.codigosDaUltimaLista(chaveDaConversa)
                : (pecas ?? []).map((c) => String(c).trim().toUpperCase());

              const posto = codigos.length
                ? await this.porPecasNoCatalogo(
                    catalogo.id,
                    codigos,
                    solicitante ?? null,
                  )
                : null;

              return {
                mensagem:
                  `Catálogo ${catalogo.numero} — "${catalogo.nome}" criado e ` +
                  'liberado para receber fotos' +
                  (descricao ? ', com o estilo que ela descreveu' : '') +
                  '.' +
                  (posto ? ` ${posto}` : '') +
                  ' Diga o número e o nome, e que ela já pode mandar mais ' +
                  'fotos dizendo que são deste catálogo' +
                  (descricao
                    ? '.'
                    : '. Se ela quiser um estilo diferente do padrão, é só ' +
                      'dizer depois.'),
              };
            },
          }
        : {}),
    };
  }

  /**
   * ACHA O CATALOGO PELO QUE ELA DISSE — numero ou nome.
   *
   * ========================================================================
   * SO ENTRE OS QUE RECEBEM FOTO, e isso e de proposito: e a mesma lista que
   * a agente ja usa quando a foto chega. Um PDF gerado de um catalogo
   * encerrado ou excluido seria material velho saindo com cara de novo.
   *
   * O NUMERO GANHA DO NOME: "0042" e exato, e nome tem homonimo. E o nome
   * casa por CONTER, porque ela diz "o Under 25k" e o cadastro e "Under 25k
   * — outubro".
   * ========================================================================
   */
  private async acharCatalogo(
    dito: string,
  ): Promise<{ id: string; numero: string; nome: string } | null> {
    const limpo = String(dito ?? '')
      .trim()
      .toLowerCase();
    if (!limpo) return null;

    const abertos = await this.catalogos.listarAbertos();
    const soDigitos = limpo.replace(/\D/g, '');
    if (soDigitos) {
      // "0042", "42", "#0042" — todos chegam no mesmo lugar.
      const porNumero = abertos.find(
        (c) => c.numero.replace(/\D/g, '') === soDigitos.padStart(4, '0'),
      );
      if (porNumero) return porNumero;
    }

    const porNome = abertos.filter((c) => c.nome.toLowerCase().includes(limpo));
    // DOIS COM O MESMO NOME NAO VIRAM PALPITE: quem chama devolve a pergunta.
    return porNome.length === 1 ? porNome[0] : null;
  }

  /**
   * OS CODIGOS DA ULTIMA LISTA — RF32, 22/10/2026.
   *
   * ========================================================================
   * O DADO NAO PASSA PELO MODELO, e aqui isso tem consequencia pratica.
   *
   * A tabela guardada e a mesma que vira PDF: ela foi escrita pela
   * FERRAMENTA, com os codigos que o banco devolveu. Lendo dali, "essas
   * pecas" quer dizer exatamente as que sairam na tela dela.
   *
   * O formato da linha e o que o `consultar_produtos` monta —
   * "DESCRICAO — codigo AN22083: R$ 8.900,00, disponivel" —, e o codigo e o
   * mesmo par de letras e digitos que o canal de fotos ja reconhece. Lista
   * sem codigo nenhum devolve vazio, e quem chama diz que nao entendeu quais
   * eram as pecas.
   * ========================================================================
   */
  private codigosDaUltimaLista(chave: string | null): string[] {
    const tabela = this.ultimoRelatorio.pegar(chave);
    if (!tabela) return [];

    const vistos = new Set<string>();
    for (const linha of tabela.linhas) {
      for (const celula of Object.values(linha)) {
        const achado = String(celula ?? '').match(/\b([A-Za-z]{2}\d{3,})\b/);
        if (achado) vistos.add(achado[1].toUpperCase());
      }
    }
    return [...vistos];
  }

  /**
   * POE AS FOTOS JA CADASTRADAS DA PECA DENTRO DO CATALOGO — RF32.
   *
   * ========================================================================
   * TODAS AS FOTOS DA PECA, e foi escolha dele em 22/10: *"letra A, usa
   * todas; hoje tem poucas fotos, no maximo 3"*.
   *
   * E NAO BAIXA NADA: `produto_fotos` e `catalogo_referencias` guardam a
   * mesma especie de chave de armazenamento, entao por a foto no catalogo e
   * apontar para o arquivo que ja esta la. O risco de 404 e de timeout era
   * da URL da Conexa; a nossa nao tem nenhum dos dois.
   *
   * ========================================================================
   * SO AS NOSSAS, E A FOTO DA CONEXA NAO ENTRA AQUI — decisao dele em 22/10:
   *
   *   *"ta certo, so pra entrar nossas fotos. A foto da conexa e pequena e
   *   sem resolucao; ela ja enviou muitos para producao."*
   *
   * Eu ia implementar a queda para a Conexa, pela ordem decidida no RF40.
   * A ordem continua valendo para MOSTRAR — na lista do painel e na resposta
   * da agente, uma imagem pequena e melhor que nenhuma. NAO vale para MONTAR:
   * das 196 fotos do ERP que respondem, 43 sao miniatura (medido em 07/10 —
   * 73x93, 51x63, 92x97 pixels, ~30 KB), e uma imagem dessas numa pagina de
   * catalogo e pior que a peca nao aparecer.
   *
   * O caminho de ter foto boa ja existe, e e o RF33: ela manda a foto da
   * peca, uma vez, e a peca passa a ter foto nossa para sempre. Por isso a
   * frase de volta CONVIDA a mandar, em vez de so lamentar.
   * ========================================================================
   */
  private async porPecasNoCatalogo(
    catalogoId: string,
    codigos: string[],
    remetente: string | null,
  ): Promise<string> {
    const semFoto: string[] = [];
    const naoAchadas: string[] = [];
    let fotos = 0;
    let pecas = 0;

    for (const codigo of codigos) {
      const produto = await this.produtos.findByCodigoErp(codigo);
      if (!produto?.id) {
        naoAchadas.push(codigo);
        continue;
      }

      const daPeca = await this.fotosDaPeca.listar(produto.id);
      if (daPeca.length === 0) {
        semFoto.push(codigo);
        continue;
      }

      pecas += 1;
      for (const foto of daPeca) {
        await this.catalogos.criarFoto({
          catalogoId,
          codigoErp: produto.codigoErp ?? codigo,
          descricao:
            produto.descricaoEtiqueta?.trim() ||
            `${produto.categoria ?? ''} ${produto.familia ?? ''}`.trim() ||
            null,
          precoAVista: produto.valorVenda ?? null,
          parcelas: PARCELAS_DO_CATALOGO,
          jurosPercentual: null,
          origem: 'UPLOAD',
          remetente,
          // AS DUAS COLUNAS APONTAM PARA A MESMA IMAGEM, como no RF31: a
          // tratada so nasce quando alguem pede tratamento.
          arquivoOriginalId: foto.arquivoId,
          arquivoId: foto.arquivoId,
          mime: foto.mime,
          status: 'APROVADA',
        });
        fotos += 1;
      }
    }

    const partes: string[] = [];
    if (pecas > 0) {
      partes.push(`Entraram ${pecas} peça(s), ${fotos} foto(s), no catálogo.`);
    }
    if (semFoto.length) {
      // O CONVITE VEM JUNTO DA FALTA. Dizer so "ficou de fora" deixa ela sem
      // saber o que fazer; mandar a foto e o caminho, e e de um minuto.
      partes.push(
        `Sem foto nossa, e por isso ficaram de fora: ${semFoto.join(', ')}. ` +
          'Diga que, se ela mandar as fotos dessas peças aqui, elas passam a ' +
          'ter foto e entram no catálogo.',
      );
    }
    if (naoAchadas.length) {
      partes.push(`Não achei no cadastro: ${naoAchadas.join(', ')}.`);
    }
    if (partes.length === 0) {
      partes.push('Nenhuma peça entrou.');
    }
    return `${partes.join(' ')} Repasse isso como está, sem omitir o que ficou de fora.`;
  }

  /**
   * Resolve o nome, confere o alcance e so entao consulta.
   *
   * Um lugar so faz isso para as NOVE leituras por vendedora, entao as nove se
   * comportam igual — inclusive na ambiguidade, que e onde um palpite sairia
   * caro: dar o numero da vendedora errada e um erro que ninguem percebe na
   * hora.
   *
   * ==========================================================================
   * O RECORTE DE EQUIPE ENTRA AQUI, E POR ISSO VALE NAS NOVE DE UMA VEZ —
   * 28/09/2026.
   *
   * Cada handler poderia conferir por conta propria. Seriam nove checagens
   * identicas, e a decima ferramenta — a que alguem acrescentar no ano que vem
   * — nasceria sem nenhuma. Aqui ela nasce protegida sem o autor saber que
   * existe uma regra de equipe.
   *
   * FORA DA EQUIPE RESPONDE `NAO_ENCONTRADA`, e nao um erro de permissao. A
   * gerente de um time nao precisa saber quem esta no outro: "nao achei essa
   * vendedora" e verdade do ponto de vista dela, e "voce nao pode ver a
   * Fulana" confirmaria que a Fulana existe. Mesma escolha do silencio para
   * numero desconhecido no roteador.
   *
   * AS SUGESTOES TAMBEM SAO RECORTADAS pelo mesmo motivo — devolver "voce quis
   * dizer Beatriz?" com uma vendedora de outro time entregaria pela lista o
   * que a recusa acabou de esconder.
   * ==========================================================================
   */
  /**
   * O ponteiro nao guarda nome — guarda `cliente_id`, ou nada.
   *
   * ======================================================================
   * `null` NO `cliente` E UM ESTADO, E NAO UMA FALHA DE BUSCA.
   *
   * Ele quer dizer "o sistema ainda nao sabe de quem e este numero", porque
   * quem sabe e o leitor e ele passa uma hora depois. Nao pode virar "sem
   * nome" nem sumir da contagem: a conversa existe, e e provavelmente a mais
   * interessante do dia — a pessoa nova.
   *
   * Cliente cadastrada mas sem nome preenchido e OUTRO caso, e por isso tem
   * texto proprio: ali o sistema sabe de quem e, e o cadastro e que esta
   * incompleto.
   * ======================================================================
   */
  private async comNome(
    conversas: ConversaEmAndamento[],
  ): Promise<ConversaComNome[]> {
    return Promise.all(
      conversas.map(async (c) => ({
        vendedoraId: c.vendedoraId,
        ultimaMensagemEm: c.ultimaMensagemEm,
        cliente: c.clienteId
          ? ((await this.clientes.buscarPorId(c.clienteId))?.nome ??
            'cliente sem nome no cadastro')
          : null,
      })),
    );
  }

  private async comVendedora(
    equipe: string[] | null,
    nome: string,
    consulta: (
      vendedoraId: string,
      codigoErp: string | null,
      // O NOME RESOLVIDO, para quem precisa ESCREVER sobre ela — a estratégia
      // de vendas fala "a Camila" no meio do texto. Os outros ignoram.
      nome: string,
    ) => Promise<string[]>,
  ): Promise<GestaoLeituraResultado> {
    // ======================================================================
    // NOME AUSENTE NAO PODE VIRAR EXCECAO — 29/09/2026.
    //
    // O `vendedora` e `required` no schema, mas isso e um PEDIDO ao modelo e
    // nao uma garantia. Em 29/09 o Lucas perguntou "quantos clientes tivemos
    // em agosto?" — pergunta sobre a LOJA — e o modelo chamou a ferramenta da
    // VENDEDORA sem nome. O `resolverVendedora` estourou no `normalize` de
    // `undefined`, o `catch` de cima virou "Nao consegui consultar isso
    // agora", e a resposta nao ajudou ninguem: nem quem perguntou, nem quem
    // fosse investigar depois.
    //
    // `NAO_ENCONTRADA` com lista vazia faz o modelo perguntar de qual
    // vendedora se trata — ou perceber que a pergunta era da loja e escolher
    // outra ferramenta. Qualquer um dos dois e melhor que um erro.
    // ======================================================================
    if (typeof nome !== 'string' || nome.trim() === '') {
      return { status: 'NAO_ENCONTRADA', linhas: [], nomes: [] };
    }

    const r = await this.resolverVendedora.execute(nome);
    if (r.status === 'AMBIGUA')
      return { status: 'AMBIGUA', linhas: [], nomes: r.nomes };
    if (r.status === 'NAO_ENCONTRADA') {
      return { status: 'NAO_ENCONTRADA', linhas: [], nomes: r.sugestoes };
    }
    if (equipe !== null && !equipe.includes(r.id)) {
      return { status: 'NAO_ENCONTRADA', linhas: [], nomes: [] };
    }
    return {
      status: 'OK',
      vendedora: r.nome,
      linhas: await consulta(r.id, r.codigoErp, r.nome),
    };
  }
}

/**
 * A frase que volta ao modelo depois de tentar agendar.
 *
 * Pronta do servidor, e nao um objeto para ele descrever: carrega nome de
 * cliente, nome de vendedora e horario — exatamente o que ele completaria ou
 * arredondaria se tivesse liberdade.
 */
export function mensagemDoAgendamento(r: ResultadoAgendamentoGestao): string {
  switch (r.status) {
    case 'AGENDADO': {
      const base = r.transferido
        ? `Pronto: ${r.cliente} foi transferido para a carteira de ${r.vendedora} e o contato ficou marcado para ${formatarQuando(r.quando)}.`
        : `Pronto: contato com ${r.cliente} marcado na agenda de ${r.vendedora} para ${formatarQuando(r.quando)}.`;

      // O QUE ACONTECE COM A VENDEDORA, dito de saida. Quem marca precisa saber
      // se ela ja foi avisada — senao pergunta de novo, ou pior, avisa por
      // fora e ela recebe a mesma coisa duas vezes.
      const lembrete = r.temLembrete
        ? ` Ela recebe um lembrete ${MINUTOS_LEMBRETE} minutos antes e eu pergunto como foi depois.`
        : ' Eu pergunto como foi depois.';

      switch (r.aviso) {
        case 'ENVIADO':
          return `${base} Avisei ${primeiroNome(r.vendedora)} agora.${lembrete}`;
        case 'REMARCADO':
          return `${base} Avisei ${primeiroNome(r.vendedora)} da mudança de horário.${lembrete}`;
        case 'JA_SABIA':
          return `${base} Ela já tinha sido avisada desse mesmo horário, então não mandei de novo.${lembrete}`;
        case 'FALHOU':
          return (
            `${base} ATENÇÃO: não consegui avisar ${primeiroNome(r.vendedora)} agora — o WhatsApp não saiu. ` +
            (r.temLembrete
              ? `Ela ainda recebe o lembrete ${MINUTOS_LEMBRETE} minutos antes, mas avise por fora se for importante.`
              : 'Avise por fora, porque não dá tempo de o lembrete alcançá-la.')
          );
      }
      return base;
    }

    case 'VENDEDORA_SEM_WHATSAPP':
      return (
        `NÃO AGENDADO. ${r.vendedora} não tem WhatsApp interno cadastrado, então ela ` +
        `não receberia nem o aviso nem o lembrete — e o contato ficaria marcado só ` +
        `no sistema. Peça para cadastrarem o número dela antes de marcar.`
      );

    case 'CARTEIRA_DE_OUTRA':
      return (
        `ATENÇÃO, nada foi agendado ainda. ${r.cliente} está na carteira de ${r.donaAtual}, ` +
        `e não de ${r.vendedoraDestino}. Pergunte se é para marcar apenas este atendimento — ` +
        `o cliente continua com ${r.donaAtual} — ou se é para TRANSFERIR o cliente para a ` +
        `carteira de ${r.vendedoraDestino}, o que vale dali em diante para tudo. Depois da ` +
        `resposta, chame a ferramenta de novo com os mesmos dados e o modo escolhido.`
      );

    case 'CLIENTE_NAO_ENCONTRADO':
      return 'Não encontrei esse cliente. Confirme o nome antes de tentar de novo.';

    case 'CLIENTE_AMBIGUO':
      return (
        `Mais de um cliente com esse nome:\n${r.opcoes.map((o) => `- ${o}`).join('\n')}\n\n` +
        'Mostre as opcoes com o codigo e pergunte qual e. Quando responderem, ' +
        'chame a ferramenta de novo passando o CODIGO no lugar do nome.'
      );

    case 'HORARIO_INVALIDO':
      return 'O horário não serve — precisa ser no futuro e dentro de seis meses. Confirme a data e a hora.';

    case 'ATENDIMENTO_DE_OUTRA_PESSOA':
      // O "NAO AGENDADO" na frente nao e enfeite. Em 21/08 este caso voltou
      // com o texto explicando a trava, e o modelo respondeu "Feito,
      // transferida" — anunciou sucesso por cima de um resultado que dizia o
      // contrario. O veredito vem primeiro; a explicacao, depois.
      return (
        `NÃO AGENDADO. ${r.cliente} tem um atendimento em curso com ${r.vendedora}, ` +
        `e não mexi nele para não apagar o histórico. ` +
        (r.transferido
          ? `A CARTEIRA foi transferida, isso sim — o cliente já é da nova vendedora. `
          : `A carteira também não mudou. `) +
        `Diga exatamente isso e pergunte como prosseguir. NUNCA diga que o contato foi marcado.`
      );
  }
}

/**
 * A janela de um periodo dito em palavra — para as metricas (ANA-08 a 12).
 *
 * O PADRAO E O MES, e nao HOJE como nas vendas. Media de tempo de atendimento
 * "de hoje" quase sempre sai de zero ou um caso; o mes e a menor janela em que
 * o numero significa alguma coisa nesta loja, que vende em ~12 dias por mes.
 *
 * MES e ANO sao do CALENDARIO, como no resto do sistema: quem pergunta "como
 * foi o mes" compara com a meta do mes, nao com trinta dias corridos.
 */
function janelaDoPeriodo(
  periodo: string | undefined,
  agora: Date = new Date(),
): { de: Date; ate: Date } {
  const de = new Date(agora);
  de.setHours(0, 0, 0, 0);

  switch (periodo) {
    case 'HOJE':
      break;
    case 'ONTEM': {
      de.setDate(de.getDate() - 1);
      const ate = new Date(de);
      ate.setHours(23, 59, 59, 999);
      return { de, ate };
    }
    case 'SEMANA':
      de.setDate(de.getDate() - 6);
      break;
    case 'ANO':
      de.setMonth(0, 1);
      break;
    case 'MES':
    default:
      de.setDate(1);
      break;
  }
  return { de, ate: agora };
}

/** Primeira maiúscula — os rótulos vêm em minúscula para caber no meio da frase. */
function cap(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}

// A FUNCAO MUDOU DE CASA em 22/10 — ver `shared/formato/moeda.ts`. O
// re-export fica porque meia duzia de arquivos a importa daqui, e trocar o
// import de todos so para mover uma funcao seria barulho sem ganho.
export { moeda };

/**
 * O saldo da peca em palavras, no nivel que quem pergunta pode ver.
 *
 * SEM PERMISSAO A FRASE NAO DIZ QUE HA UMA — ela responde a pergunta que
 * importa ("consigo atender com essa peca?") e para ali. Escrever "disponível
 * (quantidade restrita)" seria pior que o silencio: anuncia que existe um
 * numero, convida a insistir, e a insistencia nao leva a lugar nenhum porque
 * o dado nao chega ate aqui.
 */
/**
 * Soma as contagens por etapa de varias vendedoras numa so.
 *
 * Existe porque o `resumo` da auditoria ja devolve o agregado DA LOJA, e com
 * recorte de equipe ele nao serve: "a equipe tem X em negociacao" precisa somar
 * apenas as linhas que sobraram do filtro. Reaproveitar o total da loja ali
 * diria da equipe um numero que e do todo — e ele seria PLAUSIVEL, que e o
 * pior tipo de numero errado.
 */
/**
 * A ETAPA QUE O MODELO ESCREVEU, validada — 08/10/2026.
 *
 * ==========================================================================
 * VALOR INVENTADO VIRA "SEM RECORTE", E NAO ZERO LINHAS.
 *
 * E a mesma regra do `categoriaDaBusca` e pelo mesmo motivo: o modelo as
 * vezes escreve "NEGOCIACAO", "em negociacao" ou "ABERTO" neste campo.
 * Filtrar por um valor que nao existe devolveria ZERO — e zero e
 * indistinguivel de "nao ha ninguem nessa etapa", que e uma resposta
 * confiante e errada.
 *
 * Sem recorte, a agente devolve o funil inteiro e a gestao ve que a etapa
 * pedida nao esta ali. Erra menos, e o engano aparece.
 *
 * CONCLUIDO e NAO_AVANCOU ficam de fora de proposito: as duas SAO o
 * desfecho, e o funil aqui e `apenasAbertos`. Aceita-las criaria um recorte
 * que sempre devolve vazio.
 * ==========================================================================
 */
/**
 * O STATUS DE LEAD que o modelo escreveu, validado — 08/10/2026.
 *
 * Mesma regra do `etapaAberta` e do `categoriaDaBusca`: valor inventado vira
 * SEM recorte. Aqui os QUATRO valem, inclusive os dois de baixa — a gestao
 * pergunta "quantos viraram cliente" de propósito, e e a diferenca em relacao
 * a fila da vendedora, que esconde o resolvido.
 */
function statusDeLead(status?: string): StatusLeadVendedora | undefined {
  const limpo = (status ?? '').trim().toUpperCase();
  return STATUS_LEAD_VENDEDORA.find((s) => s === limpo);
}

function etapaAberta(etapa?: string): EtapaAtendimento | undefined {
  const abertas: readonly EtapaAtendimento[] = [
    'PRIMEIRO_CONTATO',
    'EM_NEGOCIACAO',
    'REMARCADO',
    'SEM_CONTATO',
  ];
  const limpa = (etapa ?? '').trim().toUpperCase();
  return abertas.find((e) => e === limpa);
}

/**
 * UM DIA INTEIRO, e nao o instante da meia-noite — 08/10/2026.
 *
 * ==========================================================================
 * O `ate` DA AUDITORIA COMPARA `aberto_em <= $N`, E `aberto_em` E TIMESTAMP.
 *
 * Passar o dia nas duas pontas pelo `datasDeRecorte` daria `de` e `ate` as
 * 00:00:00 — e o filtro pegaria so o atendimento aberto exatamente na
 * virada. "O que abriu hoje" voltaria vazio, e vazio aqui e indistinguivel
 * de "nao abriu nada hoje": um numero errado que ninguem confere.
 *
 * O `datasDeRecorte` continua sendo quem VALIDA (ele recusa "2026-02-31",
 * que o `new Date` normalizaria em silencio para 3 de marco). So o fim do
 * dia e empurrado depois.
 * ==========================================================================
 */
function oDiaInteiro(
  dia?: string,
): { de: Date; ate: Date } | Record<string, never> {
  if (!dia) return {};
  const janela = datasDeRecorte(dia, dia);
  if (!janela) return {};
  const ate = new Date(janela.ate);
  ate.setHours(23, 59, 59, 999);
  return { de: janela.de, ate };
}

/**
 * As linhas de QUEM SAO, para a gestao — 08/10/2026.
 *
 * Nasceu do mesmo teste em producao que consertou a Helena: a agente sabia
 * QUANTOS estavam em negociacao e mandava olhar no painel para saber QUEM.
 *
 * `comVendedora` decide se o nome da vendedora entra: na lista da equipe ele
 * e o ponto da pergunta do Lucas ("saber quem e a vendedora"); na carteira de
 * uma pessoa so, repetir o mesmo nome em vinte linhas e ruido.
 *
 * O TETO SE ANUNCIA. Vinte de cinquenta parecem os cinquenta, e ai a gestao
 * cobra metade do time achando que viu o todo.
 */
function nomesDoFunil(
  pagina: { itens: AtendimentoAuditoria[]; total: number },
  comVendedora: boolean,
): string[] {
  if (pagina.itens.length === 0) return [];

  const linhas = pagina.itens.map((a) => {
    const desde = a.abertoEm.toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
    });
    const quem = comVendedora ? ` — ${a.vendedoraNome}` : '';
    const espera = a.aguardandoRelato ? ' — ESPERANDO O RELATO DELA' : '';
    return `${a.clienteNome}${quem} (${rotuloEtapa(a.etapa)}, desde ${desde})${espera}`;
  });

  const cortou = pagina.total - pagina.itens.length;
  return [
    'QUEM SAO:',
    ...linhas,
    ...(cortou > 0
      ? [
          `Sao ${pagina.total} no total e esta lista traz ${pagina.itens.length}: ` +
            'DIGA isso e ofereca o resto.',
        ]
      : []),
    'Quando perguntarem QUEM, responda com estes nomes — NAO mande olhar no painel.',
  ];
}

function somarEtapas(porEtapa: ContagemPorEtapa[]): ContagemPorEtapa {
  return porEtapa.reduce<ContagemPorEtapa>(
    (soma, atual) => {
      for (const chave of Object.keys(soma) as (keyof ContagemPorEtapa)[]) {
        soma[chave] += atual[chave];
      }
      return soma;
    },
    {
      PRIMEIRO_CONTATO: 0,
      EM_NEGOCIACAO: 0,
      REMARCADO: 0,
      SEM_CONTATO: 0,
      CONCLUIDO: 0,
      NAO_AVANCOU: 0,
    },
  );
}

function saldoEmPalavras(estoque: number, verQuantidade: boolean): string {
  if (estoque <= 0) return 'sem estoque';
  return verQuantidade ? `${estoque} em estoque` : 'disponível';
}

/** "Maria Eduarda Lima" -> "Maria". Nome inteiro na frase soa a formulario. */
function primeiroNome(nome: string): string {
  return nome.trim().split(/\s+/)[0];
}

/**
 * Ha quanto tempo o lead espera, como uma pessoa diria.
 *
 * EM DIAS, e nao em horas: a decisao que a lista alimenta e "esse ai eu
 * esqueci?", e para isso a diferenca entre 3h e 5h nao muda nada. "hoje"
 * cobre o dia corrente inteiro.
 *
 * DIA DE CALENDARIO, E NAO PERIODO DE 24 HORAS — mesmo defeito que a lista da
 * vendedora tinha, achado junto com ele em 22/09/2026. Aqui doi mais: e a fila
 * de quem espera APROVACAO, e um lead de ontem as 18h aparecia como "hoje"
 * durante a manha inteira, justamente quando se decide o que ja atrasou.
 */
function esperaLegivel(desde: Date, agora = new Date()): string {
  const dias = diasDeCalendario(new Date(desde), agora);
  if (dias <= 0) return 'hoje';
  if (dias === 1) return 'há 1 dia';
  return `há ${dias} dias`;
}

/**
 * Os pontos de um dia viram as linhas que a gestao le.
 *
 * ==========================================================================
 * CONTA PESSOAS, E NAO MENSAGENS.
 *
 * "Falou com 12" quando foram tres clientes e doze idas e vindas seria uma
 * leitura errada com cara de numero. O que a gestao pergunta e com QUANTAS
 * pessoas, entao o que se conta sao clientes distintos.
 *
 * O QUE FICA DE FORA: o conteudo. Nenhuma linha aqui diz o que a cliente
 * quer — isso sai de LER a conversa, e nao de contar os pontos.
 * ==========================================================================
 */
export function resumoDoDia(
  pontos: PontoDaLinha[],
  conversas: ConversaComNome[] = [],
): string[] {
  const linhas: string[] = [];

  // ========================================================================
  // A CONTAGEM SAI DO PONTEIRO, E NAO DAS INTERACOES — 29/09/2026.
  //
  // A interacao so nasce quando o numero JA E cliente cadastrada; o ponteiro
  // registra toda conversa do celular. Como todo cliente cadastrado aparece
  // nos dois, trocar a fonte nao perde ninguem — so passa a incluir quem
  // ainda nao foi identificado, que antes sumia.
  //
  // Some numa contagem so, e depois separa. "Falou com 3" e a resposta da
  // pergunta; o detalhe de quem e quem vem atras, porque chamar de cliente
  // um numero que o sistema nao identificou seria inventar.
  // ========================================================================
  if (conversas.length > 0) {
    const identificadas = conversas
      .map((c) => c.cliente)
      .filter((n): n is string => n !== null);
    const anonimas = conversas.length - identificadas.length;

    const detalhe: string[] = [];
    if (identificadas.length > 0) {
      detalhe.push(`${identificadas.join(', ')}`);
    }
    if (anonimas > 0) {
      detalhe.push(
        `${anonimas} ${anonimas === 1 ? 'número ainda NÃO identificado' : 'números ainda NÃO identificados'}`,
      );
    }
    linhas.push(
      `Falou com ${conversas.length} ${conversas.length === 1 ? 'pessoa' : 'pessoas'} pelo WhatsApp: ` +
        `${detalhe.join(' e ')}.`,
    );
  }

  const escreveram = new Set(
    pontos
      .filter((p) => p.tipo === 'CONTATO_CLIENTE')
      .map((p) => p.clienteId)
      .filter((id): id is string => Boolean(id)),
  );
  const respondidas = new Set(
    pontos
      .filter((p) => p.tipo === 'RESPOSTA_VENDEDORA')
      .map((p) => p.clienteId)
      .filter((id): id is string => Boolean(id)),
  );

  // QUEM ESCREVEU E NAO FOI RESPONDIDA. E o numero que a gestao procura sem
  // saber pedir, e o unico aqui que aponta uma falha.
  const semResposta = [...escreveram].filter((id) => !respondidas.has(id));
  if (semResposta.length > 0) {
    linhas.push(
      `${semResposta.length} ${semResposta.length === 1 ? 'escreveu' : 'escreveram'} e ainda nao ${semResposta.length === 1 ? 'recebeu' : 'receberam'} resposta dela.`,
    );
  }

  // Os compromissos MARCADOS no dia — com hora, que e o que a pergunta pede.
  const marcados = pontos
    .filter((p) => p.combinadoEm && p.tipo !== 'CONSIGNACAO')
    .map((p) => ({ quando: p.combinadoEm as Date, cliente: p.clienteNome }));
  if (marcados.length > 0) {
    marcados.sort((a, b) => a.quando.getTime() - b.quando.getTime());
    linhas.push(
      `Marcou ${marcados.length} ${marcados.length === 1 ? 'contato' : 'contatos'}: ` +
        marcados
          .map((m) => `${m.cliente ?? 'cliente'} ${formatarQuando(m.quando)}`)
          .join('; ') +
        '.',
    );
  }

  const vendas = pontos.filter((p) => p.tipo === 'VENDA');
  if (vendas.length > 0) {
    const total = vendas.reduce((s, v) => s + (v.valor ?? 0), 0);
    linhas.push(
      `Vendeu ${vendas.length} ${vendas.length === 1 ? 'vez' : 'vezes'}, ${moeda(total)} no total.`,
    );
  }

  const fechados = pontos.filter((p) => p.tipo === 'FECHAMENTO');
  const comVenda = fechados.filter((p) => p.desfecho === 'VENDA').length;
  if (fechados.length > 0) {
    linhas.push(
      `Fechou ${fechados.length} ${fechados.length === 1 ? 'atendimento' : 'atendimentos'}` +
        (comVenda > 0 ? `, ${comVenda} em venda.` : ', nenhum em venda.'),
    );
  }

  // O UNICO PONTO VERMELHO DA REGUA, e por isso vem por ultimo e nomeado: e
  // prazo vencido sem ninguem responder, nao e "deu ruim".
  const vencidos = pontos.filter((p) => p.tipo === 'EXPIRADA');
  if (vencidos.length > 0) {
    const clientes = new Set(
      vencidos.map((p) => p.clienteNome).filter(Boolean),
    );
    linhas.push(
      `${vencidos.length} ${vencidos.length === 1 ? 'cobranca venceu' : 'cobrancas venceram'} sem resposta` +
        (clientes.size > 0 ? ` (${[...clientes].join(', ')}).` : '.'),
    );
  }

  const encaminhados = pontos.filter((p) => p.tipo === 'ENCAMINHADO').length;
  if (encaminhados > 0) {
    linhas.push(
      `Recebeu ${encaminhados} ${encaminhados === 1 ? 'cliente encaminhado' : 'clientes encaminhados'}.`,
    );
  }

  return linhas;
}

/**
 * A linha de um cliente na pergunta de epoca.
 *
 * "EM N ANOS DIFERENTES" E A PARTE QUE IMPORTA: tres compras em tres
 * dezembros e habito; tres no mesmo dezembro e uma tarde de compras. Sem isso
 * a agente apresentaria as duas como a mesma coisa.
 *
 * A MESMA funcao serve a carteira e a loja — o texto nao pode mudar conforme
 * quem pergunta, senao a mesma pessoa aparece descrita de dois jeitos.
 */
function linhaDaEpoca(c: {
  nome: string;
  quantidade: number;
  anos: number;
  valorTotal: number;
  ultimaCompra: Date | null;
}): string {
  const compras = c.quantidade === 1 ? 'compra' : 'compras';
  const repeticao =
    c.anos > 1 ? ` em ${c.anos} anos diferentes` : ' (num ano só)';
  const ultima = c.ultimaCompra
    ? `, a última em ${c.ultimaCompra.toLocaleDateString('pt-BR')}`
    : '';
  return `${c.nome} — ${c.quantidade} ${compras}${repeticao}, ${moeda(c.valorTotal)}${ultima}`;
}

/**
 * Uma venda, com as pecas embaixo.
 *
 * AS PECAS NA MESMA RESPOSTA, e nao numa segunda pergunta: sao 1,6 por venda
 * na media, entao cabem — e "o que ela comprou" e sempre a pergunta seguinte.
 */
/**
 * O TÍTULO DO PAPEL SAI DO RECORTE QUE FOI PEDIDO — RF36/RF37, 21/10/2026.
 *
 * "Vendas da Camila" e não "Listagem de Vendas": o relatório não tem mais
 * subtítulo nem chip de filtro, então o título é o único lugar onde cabe
 * dizer de que recorte aquela tabela é. Quem abre o arquivo três dias depois
 * precisa saber o que pediu.
 */
function tituloDeVendas(
  cliente?: string | null,
  vendedora?: string | null,
  documento?: string | null,
  empresa?: string | null,
  quando?: {
    periodo?: string;
    de?: string;
    ate?: string;
    somente?: 'DEVOLVIDAS' | 'TODAS';
  },
): string {
  // ====================================================================
  // O RECORTE DE TEMPO TAMBEM VAI NO TITULO — 27/10/2026.
  //
  // Um PDF de 130 vendas de dois anos chamado so "Vendas da Ylka" nao diz
  // de quando e. E a decisao de 21/10: *"o recorte, quando existir de
  // verdade, vai no TITULO"* — e a ela faltava o tempo.
  // ====================================================================
  // O PAPEL DIZ O QUE LEVA. "Vendas da Ylka" com cinco devolucoes dentro
  // seria o mesmo defeito da conversa, agora impresso.
  const base = tituloBaseDeVendas(cliente, vendedora, documento, empresa);
  // ====================================================================
  // A ÂNCORA `^` DEIXAVA PASSAR O CASO MAIS COMUM — 18/11/2026.
  //
  // Em produção, às 13:39: *"quantas peças devolvidas em novembro"* saiu
  // num papel intitulado "Listagem de Vendas — novembro de 2026", com as
  // três linhas "Devolvida" dentro. A troca existia desde 27/10 e estava
  // presa a `^Vendas` — e o título padrão, sem recorte de nome, é
  // "LISTAGEM de Vendas", que não começa com "Vendas".
  //
  // A proteção escrita para impedir exatamente este defeito só funcionava
  // quando havia cliente ou vendedora no título. A pergunta geral, que é
  // a mais comum, passava batido.
  //
  // Sem âncora, e com a forma singular junto: o título de um documento é
  // "Venda 1157", e ele também precisa virar "Devolução 1157".
  // ====================================================================
  const trocandoAPalavra = (plural: string, singular: string) =>
    base.replace(/\bVendas?\b/, (m) => (m === 'Venda' ? singular : plural));
  const comStatus =
    quando?.somente === 'DEVOLVIDAS'
      ? trocandoAPalavra('Devoluções', 'Devolução')
      : quando?.somente === 'TODAS'
        ? trocandoAPalavra('Vendas e devoluções', 'Venda e devolução')
        : base;

  return tituloComRecorte(
    comStatus,
    quando
      ? recorteDoPedido({
          periodo: quando.periodo,
          de: quando.de,
          ate: quando.ate,
        })
      : null,
  );
}

function tituloBaseDeVendas(
  cliente?: string | null,
  vendedora?: string | null,
  documento?: string | null,
  empresa?: string | null,
): string {
  if (documento?.trim()) return `Venda ${documento.trim()}`;
  if (cliente?.trim() && vendedora?.trim()) {
    return `Vendas de ${cliente.trim()} com ${vendedora.trim()}`;
  }
  // A EMPRESA MANDA NO TITULO quando e ela o recorte: "Vendas de AT JEWEL
  // LTDA - SP" diz de qual filial o papel fala, e era o que faltava.
  if (empresa?.trim() && vendedora?.trim()) {
    return `Vendas da ${vendedora.trim()} em ${empresa.trim()}`;
  }
  if (empresa?.trim()) return `Vendas de ${empresa.trim()}`;
  if (cliente?.trim()) return `Vendas de ${cliente.trim()}`;
  if (vendedora?.trim()) return `Vendas da ${vendedora.trim()}`;
  return 'Listagem de Vendas';
}

/**
 * A LETRA MIUDA DIZ O QUE ENTROU, E O QUE NAO ENTROU — 27/10/2026.
 *
 * "Receita desconta devolucoes" era a nota de sempre, e ficou enganosa no
 * momento em que a lista passou a trazer SO venda: nao ha devolucao nenhuma
 * para descontar. A nota agora conta o que a tabela e.
 */
function notaDeVendas(somente?: 'DEVOLVIDAS' | 'TODAS'): string {
  if (somente === 'DEVOLVIDAS') {
    return 'Só devoluções. O valor é o do documento devolvido.';
  }
  if (somente === 'TODAS') {
    return 'Vendas e devoluções juntas; a coluna Status diz qual é qual. O total desconta as devolvidas.';
  }
  return 'Só vendas concluídas — devolução não entra. Peça as devoluções para vê-las.';
}

/**
 * OS DOIS ULTIMOS ANOS — 27/10/2026.
 *
 * "As compras dos clientes da Ylka" sem dizer quando e sobre o ano
 * passado e este: e a comparacao que a gestao faz. Do primeiro de
 * janeiro do ano passado ate hoje.
 */
function janelaDosDoisAnos(agora: Date = new Date()): {
  de: Date;
  ate: Date;
} {
  const de = new Date(agora.getFullYear() - 1, 0, 1, 0, 0, 0, 0);
  return { de, ate: agora };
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

function linhaDaVenda(v: {
  documento: string | null;
  data: Date;
  cliente: string | null;
  clienteCodigo: string | null;
  vendedora: string | null;
  valor: number;
  status: string;
  itens: { quantidade: number; nome: string; valor: number }[];
}): string {
  const quem = v.cliente
    ? v.cliente + (v.clienteCodigo ? ` (${v.clienteCodigo})` : '')
    : null;
  const partes = [
    v.data.toLocaleDateString('pt-BR'),
    v.documento ? `doc ${v.documento}` : null,
    quem,
    v.vendedora,
    moeda(v.valor),
    v.status === 'devolvida' ? 'DEVOLVIDA' : null,
  ].filter(Boolean);

  // A QUANTIDADE E DECIMAL no banco (numeric(x,4)) porque peca a granel
  // existe. "1x" e o que se fala; "1.0000x" e o que o banco guarda.
  const pecas = v.itens
    .map(
      (i) =>
        `\n   • ${Number.isInteger(i.quantidade) ? i.quantidade : i.quantidade.toFixed(2)}x ${i.nome} — ${moeda(i.valor)}`,
    )
    .join('');
  return partes.join(' · ') + pecas;
}

/**
 * Uma empresa do grupo, com o que ela faturou.
 *
 * O TICKET SAI DA DIVISAO e nao vem do banco: receita liquida dividida por
 * vendas, igual ao resumo. Empresa sem venda no recorte nao divide por zero.
 */
/**
 * "Colar: 118 peças — R$ 6.718.994,16"  ou
 * "Colar: 118 peças contra 144 — 26 a menos"
 *
 * COMPARANDO, O DINHEIRO SAI DA LINHA. A pergunta virou "caiu ou subiu", e
 * três números por linha — atual, anterior e valor — é linha que ninguém lê
 * numa mensagem de WhatsApp.
 */
export function linhaDoTipo(
  t: {
    tipo: string;
    quantidade: number;
    valor: number;
    quantidadeAnterior: number;
  },
  quebra: {
    comparando: boolean;
    ano: string | null;
    anoAnterior: string | null;
  },
): string {
  const inicio = `${t.tipo}: ${pecas(t.quantidade, 'peça')}`;
  return quebra.comparando
    ? `${inicio}${em(quebra.ano)} contra ${t.quantidadeAnterior}${em(quebra.anoAnterior)} — ${diferencaEmPecas(t.quantidade, t.quantidadeAnterior)}`
    : `${inicio} — ${moeda(t.valor)}`;
}

/**
 * O ANO NA LINHA — 16/11/2026, e não num cabeçalho.
 *
 * No teste local o Lucas leu "119 contra 146" e perguntou quem era quem.
 * A agente reescreve a resposta ao repassar — ela trocou a lista por uma
 * numerada e trocou o cabeçalho por uma frase dela —, e o que sobrevive
 * intacto são os NÚMEROS. Então o ano anda junto deles.
 */
function em(ano: string | null): string {
  return ano ? ` em ${ano}` : '';
}

export function linhaDoTotalDeJoia(quebra: {
  totalDeJoia: number;
  totalDeJoiaAnterior: number;
  comparando: boolean;
  ano: string | null;
  anoAnterior: string | null;
}): string {
  const inicio = `Total de joia: ${pecas(quebra.totalDeJoia, 'peça')}`;
  return quebra.comparando
    ? `${inicio}${em(quebra.ano)} contra ${quebra.totalDeJoiaAnterior}${em(quebra.anoAnterior)} — ${diferencaEmPecas(quebra.totalDeJoia, quebra.totalDeJoiaAnterior)}`
    : inicio;
}

/**
 * A SUBTRAÇÃO É NOSSA, e não do modelo — a regra de 27/10. "igual" existe
 * porque "0 a menos" é frase que ninguém diz.
 */
function diferencaEmPecas(agora: number, antes: number): string {
  const diferenca = agora - antes;
  if (diferenca === 0) return 'igual';
  return `${Math.abs(diferenca)} a ${diferenca > 0 ? 'mais' : 'menos'}`;
}

export function linhaDaPedra(
  p: {
    pedra: string;
    quantidade: number;
    valor: number;
    quantidadeAnterior: number;
  },
  quebra: {
    comparando: boolean;
    ano: string | null;
    anoAnterior: string | null;
  },
): string {
  const inicio = `${p.pedra}: ${pecas(p.quantidade, 'peça')}`;
  return quebra.comparando
    ? `${inicio}${em(quebra.ano)} contra ${p.quantidadeAnterior}${em(quebra.anoAnterior)} — ${diferencaEmPecas(p.quantidade, p.quantidadeAnterior)}`
    : `${inicio} — ${moeda(p.valor)}`;
}

/** "CAMILA BRITO: 56 peças — R$ 2.604.780,00" */
function linhaDaVendedoraComPedra(v: {
  nome: string;
  quantidade: number;
  valor: number;
}): string {
  return `${v.nome}: ${pecas(v.quantidade, 'peça')} — ${moeda(v.valor)}`;
}

/**
 * "Ouro branco: 200 peças — R$ 11.001.864,62"
 *
 * O dinheiro sai pelo `moeda`, o formatador unico da casa (27/10), e a
 * unidade concorda com o numero pelo `pecas`, como as outras linhas.
 */

/**
 * "29 vendas — R$ 1.860.578,00"
 *
 * ==========================================================================
 * UM NÚMERO SÓ, E ELE É A VENDA LIMPA — 18/11/2026.
 *
 * Até 17/11 saíam os dois lados rotulados — bruto e receita —, e a razão era
 * boa: na conversa de 16/11 a gestora recebeu R$ 1.837.916,80 e
 * R$ 1.815.870,80 no mesmo mês e não soube qual era qual. A dupla resolvia a
 * ambiguidade mostrando-a.
 *
 * O Lucas cortou pela outra ponta: EM VEZ DE EXPLICAR A DIFERENÇA, NÃO
 * OFERECER ESCOLHA — *"só quero saber o valor de vendas; quero o resultado"*.
 *
 * E O RESULTADO É A VENDA, NÃO O CAIXA. A primeira versão descontava a
 * devolução. Medindo as 3 de novembro, nenhuma era devolução de venda DO
 * MÊS: uma abatia uma compra de 23/09, e duas eram de clientes cuja venda no
 * período aconteceu DEPOIS da devolução. Descontá-las media quanto entrou no
 * mês, e não quanto o mês vendeu — duas perguntas diferentes.
 *
 * Decisão: *"troca para as vendas limpas — R$ 1.893.544,00. Depois vamos
 * analisar como tratamos essas devoluções"*. Por isso `receita` e
 * `valorDevolvido` seguem no objeto sem ninguém usar: eles voltam a ter dono
 * quando essa conversa acontecer.
 *
 * E É O MESMO NÚMERO QUE A LISTA SOMA. Era essa a queixa de 18/11: *"não
 * adianta uma ferramenta falar um valor e outra falar outra"*.
 * ==========================================================================
 */
/**
 * "Saíram em consignação: 69 — R$ 26.892.660,00"
 *
 * ==========================================================================
 * CADA PONTA SO APARECE SE EXISTIR, E AS DUAS NUNCA SE SUBTRAEM.
 *
 * Zero numa ponta e informacao de que nao houve movimento daquele lado, e
 * "Voltaram: 0" so ocupa linha. Mas o maior cuidado e o outro: NAO existe
 * "em aberto" aqui. No historico ha 3.560 retornos contra 2.822
 * consignacoes, porque a maleta sai num documento e volta em pedacos — uma
 * subtracao daria saldo negativo de mercadoria, que nao quer dizer nada.
 * ==========================================================================
 */
/** "69 documentos" / "1 documento" — a unidade sempre escrita. */
function docs(n: number): string {
  return `${n} ${n === 1 ? 'documento' : 'documentos'}`;
}

/** "294 peças" / "1 peça". */
function pecasDe(n: number): string {
  return `${n} ${n === 1 ? 'peça' : 'peças'}`;
}

function linhasDeConsignacao(c: {
  saidas: { quantidade: number; valor: number; pecas: number };
  retornos: { quantidade: number; valor: number; pecas: number };
  emAberto: { pecas: number; valor: number; doPeriodo: number };
}): string[] {
  // A UNIDADE TEM DE ESTAR ESCRITA — 18/11/2026.
  //
  // A linha saía como "Saíram em consignação: 69 — R$ 26.892.660,00", e a
  // agente escreveu "69 PEÇAS". São 69 DOCUMENTOS; em peças foram 294. O
  // campo estava vazio e o modelo o preencheu, como no "últimos 30 dias".
  const linhas: string[] = [];
  if (c.saidas.quantidade > 0) {
    linhas.push(
      `Saíram em consignação: ${docs(c.saidas.quantidade)} — ` +
        `${pecasDe(c.saidas.pecas)}, ${moeda(c.saidas.valor)}`,
    );
  }
  if (c.retornos.quantidade > 0) {
    linhas.push(
      `Voltaram: ${docs(c.retornos.quantidade)} — ` +
        `${pecasDe(c.retornos.pecas)}, ${moeda(c.retornos.valor)}`,
    );
  }
  // ========================================================================
  // ESTA LINHA É DE OUTRA NATUREZA, E TEM DE DIZER ISSO DUAS VEZES.
  //
  // "69 saíram, 80 voltaram, 146 ainda fora" não fecha na cabeça de quem
  // lê — foi a leitura do Lucas em 18/11, e ele tem razão. São três
  // grandezas diferentes:
  //
  //   69 e 80  -> DOCUMENTOS, do PERÍODO
  //   146      -> PEÇAS, do HISTÓRICO INTEIRO, posição de HOJE
  //
  // As 146 vinham de 11/2026 (110), 10/2026 (9), 07/2026 (12) e até de
  // 02/2024. Por isso o rótulo carrega "hoje" E "todo o histórico": sem o
  // primeiro alguém soma o em aberto de dois meses; sem o segundo, tenta
  // reconciliar com as duas linhas de cima.
  // ========================================================================
  // VOLTOU MAIS DO QUE SAIU é normal, e precisa ser dito: a devolução de
  // novembro pode ser de peça que saiu em outubro. Sem esta linha, 294
  // saíram e 309 voltaram parece erro de conta — foi a leitura do Lucas.
  if (c.retornos.pecas > c.saidas.pecas) {
    linhas.push(
      'Voltou mais do que saiu porque parte do que voltou tinha saído em meses anteriores: as duas linhas acima são o movimento do período, e não um saldo.',
    );
  }
  if (c.emAberto.pecas > 0) {
    // A PONTE, e é ela que faz os três números fecharem: das que estão
    // fora, quantas saíram no período perguntado e quantas vêm de antes.
    const deAntes = c.emAberto.pecas - c.emAberto.doPeriodo;
    const quebra =
      deAntes > 0
        ? ` — sendo ${c.emAberto.doPeriodo} que saíram neste período e ${deAntes} de meses anteriores`
        : '';
    linhas.push(
      `Ainda fora, hoje (todo o histórico): ${pecasDe(c.emAberto.pecas)}, ` +
        `${moeda(c.emAberto.valor)}${quebra}`,
    );
  }
  return linhas;
}

/**
 * A DEVOLUCAO EM UMA LINHA, COM AS DUAS UNIDADES ESCRITAS — 18/11/2026.
 *
 * ==========================================================================
 * "3 PECAS DEVOLVIDAS" ERAM 3 DOCUMENTOS, E ACERTOU POR SORTE.
 *
 * Os tres documentos de novembro tinham uma peca cada, entao a palavra
 * errada deu no numero certo. Em agosto de 2026 foram 7 documentos e 8
 * pecas — ali a mesma frase teria mentido.
 *
 * E o padrao do dia inteiro: campo vazio na ferramenta vira frase inventada
 * pela agente. O conserto nunca e instruir mais; e escrever a unidade.
 * Mesmo desenho do `linhasDeConsignacao`.
 * ==========================================================================
 */
function linhasDeDevolucao(d: {
  documentos: number;
  pecas: number;
  valor: number;
}): string[] {
  if (d.documentos === 0) return [];
  return [
    `Devoluções de venda: ${docs(d.documentos)} — ${pecasDe(d.pecas)}, ${moeda(d.valor)}`,
  ];
}

function linhasDoValor(v: {
  quantidade: number;
  bruto: number;
  devolucoes: number;
  valorDevolvido: number;
  receita: number;
  ticketMedio: number;
}): string[] {
  if (v.quantidade === 0) return [];

  // `bruto`: a VENDA LIMPA, sem abater devolução. O `receita` continua no
  // objeto, sem dono, à espera da conversa adiada — ver o bloco acima.
  return [
    `${v.quantidade} ${v.quantidade === 1 ? 'venda' : 'vendas'} — ${moeda(v.bruto)}`,
    `Ticket médio: ${moeda(v.ticketMedio)}`,
  ];
}

export function linhaDoMetal(m: {
  metal: string;
  quantidade: number;
  valor: number;
}): string {
  return `${m.metal}: ${pecas(m.quantidade, 'peça')} — ${moeda(m.valor)}`;
}

function linhaDaEmpresa(e: {
  empresa: string;
  vendas: number;
  receita: number;
  devolucoes: number;
}): string {
  const ticket = e.vendas > 0 ? e.receita / e.vendas : 0;
  const unidade = e.vendas === 1 ? 'venda' : 'vendas';
  const devolvidas =
    e.devolucoes > 0
      ? `, ${e.devolucoes} ${e.devolucoes === 1 ? 'devolução' : 'devoluções'}`
      : '';
  return `${e.empresa}: ${moeda(e.receita)} em ${e.vendas} ${unidade} (ticket ${moeda(ticket)})${devolvidas}`;
}

/**
 * A QUEBRA POR TIPO na linha do panorama — 02/10/2026.
 *
 * "12 pecas" responde QUEM vendeu mais; "12 pecas (6 colares, 4 aneis, 2
 * solitarios)" responde O QUE ela vende. Era a leitura que a gestora estava
 * montando a mao, somando familia por familia.
 *
 * TETO DE QUATRO TIPOS, com o resto somado em "e mais N": a linha vai para o
 * WhatsApp, e uma vendedora com doze tipos viraria um paragrafo. Os quatro
 * primeiros ja dizem o perfil dela.
 *
 * A SOMA DOS TIPOS TEM DE DAR O NUMERO AO LADO, e isso nao e enfeite: foi
 * assim que a gestao achou o defeito de 02/10 — "6 vendas, 5 pecas" com
 * quatro tipos somando 6. Quem mexer aqui mantem isso verdadeiro.
 *
 * NAO EXISTE MAIS FAMILIA NEGATIVA. Ate 02/10 a quebra era liquida, e a
 * familia que so tinha devolucao vinha com sinal; o teto escondia justamente
 * ela, que continuava descontando no total. Hoje a venda e a devolucao vem
 * em listas separadas do banco, e o negativo deixou de ser representavel.
 */
const TETO_DE_TIPOS = 4;

function tiposDaLinha(
  familias: { familia: string; quantidade: number }[] | undefined,
): string[] {
  if (!familias?.length) return [];

  // O QUINTO APARECE QUANDO E O ULTIMO: esconder um tipo para escrever
  // "e mais 1" ocupa o mesmo espaco na linha e diz menos.
  const teto =
    familias.length === TETO_DE_TIPOS + 1 ? TETO_DE_TIPOS + 1 : TETO_DE_TIPOS;
  const partes = familias
    .slice(0, teto)
    .map((f) => pecas(f.quantidade, f.familia));
  const resto = familias.slice(teto).reduce((s, f) => s + f.quantidade, 0);
  if (resto > 0) {
    partes.push(`e mais ${resto}`);
  }
  return partes;
}

function quebraPorTipo(
  familias: { familia: string; quantidade: number }[] | undefined,
): string {
  // SEM QUEBRA, SEM PARENTESES. A quebra e um detalhe da linha; faltar nao pode
  // derrubar o panorama inteiro, que e a resposta.
  const partes = tiposDaLinha(familias);
  return partes.length ? ` (${partes.join(', ')})` : '';
}

/**
 * ", 2 devolvidas (2 pulseiras, R$ 110.460)" na linha da vendedora — 02/10.
 *
 * SO QUANDO HOUVE: em 236 das 268 linhas (vendedora x mes) da base nao ha
 * devolucao nenhuma, e ali a linha sai exatamente como era.
 *
 * O VALOR ENTRA AQUI porque ele JA SAIU do numero principal. A Ylka aparece
 * com R$ 33.590 em agosto tendo vendido R$ 144.050: sem este pedaco, 77% do
 * mes dela e invisivel e a leitura vira "vendeu pouco" em vez de "teve
 * devolucao" — que e outra conversa inteiramente.
 */
function devolucaoDaLinha(r: {
  devolvidas: number;
  valorDevolvido: number;
  familiasDevolvidas?: { familia: string; quantidade: number }[];
}): string {
  if (!r.devolvidas) return '';
  const dentro = [
    ...tiposDaLinha(r.familiasDevolvidas),
    moeda(r.valorDevolvido),
  ];
  const unidade = r.devolvidas === 1 ? 'devolvida' : 'devolvidas';
  return `, ${r.devolvidas} ${unidade} (${dentro.join(', ')})`;
}
