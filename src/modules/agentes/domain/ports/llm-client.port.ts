import type { MensagemAgente } from '../entities/conversa.entity';

// Grafico dinamico que a Anastasia pode emitir via tool-use para o painel
// de Analytics renderizar (recharts no front).
export interface GraficoDinamico {
  type: 'bar' | 'line' | 'pie' | 'composed';
  title: string;
  data: Array<Record<string, unknown>>;
  xKey: string;
  yKeys: { key: string; color: string; label: string }[];
}

// Handler injetado pela aplicacao para a tool `registrar_demanda`: recebe
// o input higienizado do modelo e registra a demanda (canal ASSISTENTE),
// devolvendo o id gerado. Mantem o modulo agentes desacoplado da regra de
// negocio de demandas — a implementacao reusa o CriarDemandaUseCase.
export type TipoDemandaLlm = 'RELATORIO' | 'AJUSTE' | 'DUVIDA' | 'OUTRO';

export interface RegistrarDemandaInput {
  tipo: TipoDemandaLlm;
  descricao: string;
}

export type RegistrarDemandaHandler = (
  input: RegistrarDemandaInput,
) => Promise<{ id: string }>;

// Handler da tool `avisar_vendedora`. Recebe o que o modelo extraiu da
// conversa e devolve um resultado FECHADO — a identidade da vendedora e
// resolvida no servidor, a partir da carteira do cliente, e nunca chega aqui
// vinda do texto. O retorno nao carrega telefone.
export interface AvisarVendedoraLlmInput {
  cliente: string;
  assunto?: string;
  quando?: string;
  /** O mesmo horario em ISO 8601 — e o que permite agendar. */
  quandoIso?: string;
  ocasiao?: string;
}

export type StatusAvisoLlm =
  | 'ENVIADO'
  | 'COMPLEMENTADO'
  | 'CLIENTE_NAO_ENCONTRADO'
  | 'CLIENTE_AMBIGUO'
  | 'SEM_VENDEDORA'
  | 'VENDEDORA_NAO_ENCONTRADA'
  | 'VENDEDORA_SEM_WHATSAPP'
  | 'NUMERO_SEM_WHATSAPP'
  | 'FALHA_ENVIO';

export interface AvisarVendedoraLlmResultado {
  status: StatusAvisoLlm;
  /** Frase pronta para o modelo repassar ao ADM. Sem dado sensivel. */
  mensagem: string;
}

export type AvisarVendedoraHandler = (
  input: AvisarVendedoraLlmInput,
) => Promise<AvisarVendedoraLlmResultado>;

// Handler da tool `consultar_agenda`, do canal INTERNO de WhatsApp.
//
// REPARE NO QUE NAO EXISTE AQUI: nao ha `vendedoraId` no input. A identidade
// vem do telefone resolvido na entrada do canal e fica fechada no handler, por
// closure. O modelo escolhe o PERIODO e mais nada — nao existe parametro para
// "a agenda da Beatriz", entao nenhuma frase alcanca outra vendedora.
export type PeriodoAgendaLlm = 'HOJE' | 'AMANHA' | 'SEMANA';

export interface ConsultarAgendaLlmInput {
  periodo: PeriodoAgendaLlm;
}

/**
 * UMA LINHA DA AGENDA — e desde 08/12/2026 ela nao e mais so cliente.
 *
 * Era `{ cliente, quando, ocasiao }`, porque a agenda vinha das interacoes
 * do atendimento e atendimento exige cliente. Agora o compromisso e DELA e o
 * com quem e opcional: pode ser cliente, lead, fornecedor, texto livre
 * ("o contador") ou ninguem ("feira em Sao Paulo").
 */
export interface CompromissoLlm {
  /** "visita", "telefonema", "reuniao", "entrega", "feira". */
  tipo: string;
  /** Nome do cliente, do lead, do fornecedor, ou o texto livre. */
  comQuem?: string;
  /** Ja formatado ("hoje as 15:00", "sexta as 10:00"). */
  quando: string;
  lugar?: string;
  assunto?: string;
  /** So existe quando o com quem e um cliente: ela e do atendimento. */
  ocasiao?: string;
}

export interface ConsultarAgendaLlmResultado {
  compromissos: CompromissoLlm[];
}

export type ConsultarAgendaHandler = (
  input: ConsultarAgendaLlmInput,
) => Promise<ConsultarAgendaLlmResultado>;

// Handler da tool `registrar_relato`, do canal INTERNO.
//
// SEM PARAMETROS, de proposito. O relato guardado tem que ser a FRASE DELA, e
// nao o que o modelo entendeu dela — resumo alucina. O handler le a mensagem
// original e entrega ao extrator de sempre. O modelo aqui decide apenas UMA
// coisa: se a mensagem e sobre o contato pendente ou nao.
export interface RegistrarRelatoLlmResultado {
  status: 'SEM_PENDENCIA' | 'NAO_ENTENDI' | 'REGISTRADO';
  /** Frase pronta para o modelo repassar, quando registrou. */
  mensagem: string;
}

export type RegistrarRelatoHandler = () => Promise<RegistrarRelatoLlmResultado>;

// Handlers das tools de desempenho, do canal INTERNO. Mesma regra das
// outras: sem "de quem" no input. O periodo e a unica escolha do modelo.
export type PeriodoVendasLlm = 'HOJE' | 'SEMANA' | 'MES';

/**
 * O que ela pergunta sobre as PROPRIAS vendas.
 *
 * Ganhou `de`/`ate` em 28/09/2026, pelo mesmo motivo do lado da gestao: ela
 * perguntou "e no ano?" e ouviu "nao consigo puxar por ano, so tenho hoje,
 * ultimos sete dias e ultimos trinta dias". O `ConsultarVendasUseCase` sabe
 * responder por ANO e por datas soltas desde 25/09 — a ferramenta e que nao
 * deixava pedir.
 */
export interface ConsultarVendasLlmInput extends Pick<RecorteDeTempo, 'de' | 'ate'> {
  periodo?: PeriodoVendasLlm | 'ONTEM' | 'ANO';
}

export interface ConsultarVendasLlmResultado {
  /** Ja formatado ("3 vendas, R$ 12.400,00, ticket medio R$ 4.133,33"). */
  resumo: string;
}

export type ConsultarVendasHandler = (
  input: ConsultarVendasLlmInput,
) => Promise<ConsultarVendasLlmResultado>;

export interface MetaLlm {
  /** Uma linha pronta por meta, com alvo, realizado e quanto falta. */
  linha: string;
}

export interface ConsultarMetasLlmResultado {
  metas: MetaLlm[];
}

export type ConsultarMetasHandler = () => Promise<ConsultarMetasLlmResultado>;

// Handler da tool `consultar_produtos`, do canal INTERNO.
//
// Unica ferramenta do canal que nao e restrita a pessoa: catalogo e da loja.
// O corte aqui e por CAMPO — o resultado nao carrega custo nem margem, entao
// nao ha o que revelar mesmo sob instrucao no meio da conversa.
export interface ConsultarProdutosLlmInput {
  busca: string;
  /**
   * So quando ela PEDE o que nao tem em estoque. Sem isto, a consulta
   * devolve apenas o disponivel — decisao do Lucas em 07/10/2026.
   *
   * O codigo exato passa por fora dos dois jeitos: `An24084` acha a peca com
   * ou sem saldo, e sem precisar deste campo.
   */
  incluirSemEstoque?: boolean;
  /**
   * A categoria vinda da PERGUNTA. Vazio significa o padrao — joia —, e nao
   * "sem filtro": ver `categoriaDaBusca`.
   */
  categoria?: string;
  /**
   * A faixa de preco da pergunta. `unknown` porque o modelo manda texto: a
   * leitura e a correcao ficam em `faixaDePreco`.
   */
  precoDe?: unknown;
  precoAte?: unknown;
  /** Quantas pular — a continuacao da lista. Ver `faixaDaLista`. */
  aPartirDe?: number;
  /**
   * Mandar as fotos junto? Decisao do Lucas em 07/10: a foto VEM, e so nao
   * vem quando ela pedir so o texto. Entao o padrao e `true`.
   */
  comFoto?: boolean;
  /** So as que TEM foto conferida — muda a lista, nao so o anexo. */
  soComFoto?: boolean;
}

export interface ProdutoLlm {
  /** Uma linha pronta: descricao, preco e quantidade. */
  linha: string;
}

export interface ConsultarProdutosLlmResultado {
  produtos: ProdutoLlm[];
  /** Quantas o filtro acha de verdade — `produtos` e so o comeco da lista. */
  total: number;
  /**
   * Quantas EXISTEM no catalogo e ficaram de fora por nao ter saldo.
   *
   * E o numero que impede a resposta confiante e errada: sem ele, "nao achei
   * nenhum brinco de diamante" sai no lugar de "achei 22, nenhuma em estoque".
   */
  semEstoque: number;
  /**
   * A lista JA traz as zeradas?
   *
   * Muda a frase inteira: com a lista filtrada, `semEstoque` e o que ficou de
   * FORA; com ela aberta, e quantas das que estao ali nao tem saldo.
   */
  incluiuSemEstoque: boolean;
  /** Em que categoria a lista esta. Vazio = sem recorte (TODAS). */
  categoria?: string;
  /** Quantas casam com o termo e ficaram de fora POR CAUSA da categoria. */
  foraDaCategoria: number;
  /** A faixa de preco aplicada, ja lida e corrigida. */
  faixa?: { de?: number; ate?: number };
  /** Quantas foram puladas antes desta pagina. */
  pulados?: number;
  /** As fotos que EXISTEM, ja baixadas. Vazio e o caso comum na joia. */
  fotos?: FotoDeProdutoLlm[];
  /** Quantas pecas da lista tinham URL de foto cadastrada. */
  tinhamFoto?: number;
  /** A lista inteira e so de pecas com foto conferida? */
  soComFoto?: boolean;
  /** Candidatas que ficaram sem conferir por causa do teto. */
  naoConferidas?: number;
}

export type ConsultarProdutosHandler = (
  input: ConsultarProdutosLlmInput,
) => Promise<ConsultarProdutosLlmResultado>;

// Handler da tool `consultar_minha_carteira`, do canal INTERNO.
//
// SEM PARAMETRO NENHUM, e isso e a regra do canal e nao economia: nao existe
// "de quem". O `vendedoraId` entra por closure, vindo do telefone, entao
// nenhuma frase alcanca a carteira de outra pessoa. Decisao do Lucas em
// 21/09/2026: "cada vendedora ve apenas as suas coisas".
export interface CarteiraAgoraLlmResultado {
  /** Clientes com atendimento EM CURSO agora — nao e o total historico. */
  total: number;
  /** Uma linha pronta por etapa que tenha pelo menos um cliente. */
  linhas: string[];
  /**
   * Quantos desses esperam o relato DELA.
   *
   * E o numero que muda o dia: a distribuicao diz como esta a carteira, este
   * diz o que esta parado esperando ela.
   */
  aguardandoRelato: number;
  /**
   * QUEM SAO — 08/10/2026, e nasceu de um teste em producao.
   *
   * ========================================================================
   * A AGENTE DIZIA O NUMERO E MANDAVA ELA OLHAR NO PAINEL.
   *
   * Conversa da Nathalia com a Helena, 08/10 as 11:21, em PRODUCAO:
   *
   *   — "Quem sao as clientes em negociacao?"
   *   — "Aqui o sistema so me da o numero — sao 5 clientes em negociacao,
   *      mas sem os nomes. Pra ver quem sao (...) o melhor caminho e voce
   *      olhar direto no seu funil de atendimento."
   *
   * E a agente estava certa sobre a ferramenta: ela chamava o `resumo`, que
   * e AGREGADO. Mas o dado existia a um metodo de distancia — o
   * `listarAuditoria` devolve `clienteNome`, etapa, desde quando esta
   * aberto, se espera relato e o ultimo relato dela.
   *
   * O custo disso e alto e nao aparece como erro: a propria agente acabara
   * de dizer que aqueles cinco eram "o foco mais imediato", e a conversa
   * terminou mandando a vendedora para outra tela. O passo seguinte do
   * trabalho dela ficou fora do canal.
   * ========================================================================
   */
  clientes: string[];
  /**
   * Quantos existem, quando a lista foi cortada pelo teto.
   *
   * `undefined` quando veio tudo. Teto que nao se anuncia faz cinco de
   * trinta parecerem os trinta — o mesmo motivo do `total` em toda lista
   * desta casa.
   */
  clientesOcultos?: number;
}

export type ConsultarCarteiraAgoraHandler =
  () => Promise<CarteiraAgoraLlmResultado>;

// Handler da tool `meus_leads`, do canal INTERNO.
//
// SEM "DE QUEM", como todas as dela: o codigo da vendedora entra por closure.
// Decisao do Lucas em 21/09/2026: "a vendedora recebe apenas o que foi
// encaminhado para ela".
//
// O TELEFONE VAI, e aqui ele TEM de ir — e o mesmo motivo do aviso de
// encaminhamento: sem o numero, "entre em contato" nao tem como ser cumprido.
export interface MeusLeadsLlmResultado {
  /** `SEM_CODIGO`: o cadastro dela nao tem codigo, e o filtro nao existe. */
  status: 'OK' | 'SEM_CODIGO';
  /** Uma linha pronta por lead, com telefone. */
  linhas: string[];
  /** QUANTOS existem, e nao quantos vieram — o teto nao pode mentir. */
  total: number;
}

export type ConsultarMeusLeadsHandler =
  () => Promise<MeusLeadsLlmResultado>;

/**
 * A VENDEDORA DA BAIXA NO LEAD — 22/09/2026.
 *
 * ==========================================================================
 * SEM "DE QUEM", como todas as dela — e aqui a ausencia protege ESCRITA, e
 * nao so leitura.
 *
 * Nas outras ferramentas dela, um "de quem" vazaria dados de outra vendedora.
 * Nesta, ele deixaria uma vendedora ESCREVER no lead de outra. O codigo dela
 * entra por closure, e o use case ainda confere se o lead foi mesmo
 * encaminhado para ela antes de tocar em qualquer coisa.
 *
 * O `lead` e o NOME como ela escreveu, e nao um id: ela acabou de ver a lista,
 * e pedir um uuid no WhatsApp seria pedir o impossivel.
 * ==========================================================================
 */
export type StatusLeadLlm =
  | 'NOVO'
  | 'EM_CONTATO'
  | 'VIROU_CLIENTE'
  | 'NAO_VINGOU';

export interface AtualizarLeadLlmInput {
  /** O nome do lead como ela falou. Casa frouxo com a lista dela. */
  lead: string;
  status: StatusLeadLlm;
  /** A frase dela. Ausente nao apaga a que ja estava gravada. */
  observacao?: string;
}

export interface AtualizarLeadLlmResultado {
  /**
   * `NAO_ACHEI` cobre tambem o lead de outra vendedora, de proposito — a
   * mesma frase de nome errado. Dizer "esse e de outra" ja entregaria que ele
   * existe, e e a regra que vale no resto do canal dela.
   */
  status: 'ATUALIZADO' | 'NAO_ACHEI' | 'SEM_CODIGO';
  /** Frase pronta para o modelo repassar, com o VEREDITO na frente. */
  mensagem: string;
}

export type AtualizarLeadHandler = (
  input: AtualizarLeadLlmInput,
) => Promise<AtualizarLeadLlmResultado>;

// Handlers das tools de CARTEIRA, do canal INTERNO. Mesma regra: sem "de
// quem" no input — o codigo da vendedora entra por closure.
export interface ClienteDaCarteiraLlm {
  /** Uma linha pronta: nome, ultima compra, quanto/quantas vezes. */
  linha: string;
}

export interface ConsultarCarteiraLlmResultado {
  /** A PAGINA — no maximo vinte. Carteira grande nao cabe em mensagem. */
  clientes: ClienteDaCarteiraLlm[];
  /** Quantos foram pulados para montar esta pagina. Zero na primeira. */
  aPartirDe?: number;
  /**
   * QUANTOS atendem ao criterio, e nao quantos vieram na amostra.
   *
   * Sem este numero o teto MENTE POR OMISSAO: dez de trezentos parecem os
   * trezentos, e quem le vai embora com a impressao errada. Com ele, a
   * agente diz "dez dos trezentos" e oferece refinar.
   */
  total: number;
}

/**
 * TRES FORMAS DE DIZER O MESMO RECORTE — 01/10/2026.
 *
 * So `meses` existia, e era obrigatorio: "ha 45 dias" e "desde julho" nao
 * tinham como chegar. Todos opcionais agora, e sem nenhum o padrao e seis
 * meses — o mesmo de antes.
 */
export type ClientesSemComprarHandler = (input: {
  meses?: number;
  dias?: number;
  /** `AAAA-MM-DD`. Vence os outros dois: e a forma mais especifica. */
  desde?: string;
  /**
   * Quantos PULAR — a continuacao da lista, desde 05/10/2026.
   *
   * Nao e "numero da pagina": e quantos ja foram mostrados. O modelo le
   * "estes sao o 1o ao 20o de 97" e pede os proximos com 20, sem precisar
   * saber o tamanho da pagina, que e detalhe nosso.
   */
  aPartirDe?: number;
}) => Promise<ConsultarCarteiraLlmResultado>;

/**
 * Quem compra NAQUELA EPOCA, somando todos os anos — 01/10/2026.
 *
 * Um dos dois campos, nunca os dois: mes OU data comemorativa. Sem nenhum a
 * pergunta nao ficou de pe, e o handler devolve vazio em vez de responder
 * outra coisa.
 */
export type ClientesPorEpocaHandler = (input: {
  mes?: number;
  dataComemorativa?: string;
}) => Promise<ConsultarCarteiraLlmResultado>;

export type MelhoresClientesHandler = (input: {
  categoria?: string;
  ultimosMeses?: number;
  /** Inicio do periodo fechado, AAAA-MM-DD — 02/12/2026, como na gestao. */
  de?: string;
  /** Fim do periodo fechado. Sempre junto com `de`. */
  ate?: string;
}) => Promise<ConsultarCarteiraLlmResultado>;

/**
 * OS CLIENTES OURO, PRATA E BRONZE — 09/10/2026.
 *
 * ==========================================================================
 * A MESMA PALAVRA QUE O PAINEL USA, E O MESMO NUMERO.
 *
 * O cartao "Clientes Ouro" da tela de Clientes ja dizia QUANTOS. A gestora
 * pediu QUEM, e a regra do nivel sai de `shared/clientes/fidelidade.ts`, de
 * onde o SQL do cartao tambem sai desde hoje. Dois numeros para a mesma
 * palavra seria pior do que nao ter a ferramenta.
 * ==========================================================================
 */
export interface FidelidadeLlmResultado {
  /** Linhas prontas: nome, nivel, compras, valor liquido, ultima compra. */
  linhas: string[];
  /** Quantos atendem ao recorte — nao quantos vieram. */
  total: number;
  /** Quantos foram pulados para montar esta pagina. */
  deslocamento: number;
  /**
   * Quantos do recorte NAO tem vendedora na carteira.
   *
   * Vai ao modelo de proposito: medido em 09/10, 19 dos 48 clientes Ouro nao
   * tem dona. Sem este numero, "os Ouro de cada vendedora" somaria 29 e a
   * resposta pareceria completa.
   */
  semVendedora: number;
  /** O corte em palavras — "6 compras ou mais". Para ela nao chutar o numero. */
  cortes: string;
  /**
   * O nivel pedido nao existe.
   *
   * O modelo escreve o valor do enum e pode escrever "Diamante". Filtrar por
   * nivel inexistente devolveria lista vazia, e vazio e indistinguivel de
   * "nao ha nenhum" — a forma de erro mais cara deste projeto.
   */
  nivelDesconhecido?: boolean;
  /**
   * O nivel existe, mas NAO SE APLICA a esta medida — 02/12/2026.
   *
   * So acontece com "Sem compras" no canal da vendedora: ali a lista e
   * "quem comprou comigo", e quem esta nela comprou. Devolver vazio soaria
   * como "voce nao tem nenhum", que e o mesmo defeito do `nivelDesconhecido`
   * — e por isso sao dois campos, e nao um: as frases sao diferentes.
   */
  nivelNaoSeAplica?: boolean;
}

/** Da VENDEDORA: so o que ela vendeu, e sem parametro de escopo nenhum. */
export type ClientesPorFidelidadeHandler = (input: {
  nivel?: string;
  mesesSemComprar?: number;
  aPartirDe?: number;
}) => Promise<FidelidadeLlmResultado>;

/**
 * Da GESTAO: a loja inteira, ou uma vendedora quando ela disser o nome.
 *
 * `vendedora` e OPCIONAL aqui, ao contrario das outras ferramentas de gestao:
 * "me lista os clientes Ouro" e uma pergunta da LOJA, e exigir o nome faria o
 * modelo inventar um.
 */
export type GestaoFidelidadeHandler = (input: {
  nivel?: string;
  vendedora?: string;
  mesesSemComprar?: number;
  aPartirDe?: number;
}) => Promise<
  FidelidadeLlmResultado & {
    /** 'OK' | 'AMBIGUA' | 'NAO_ENCONTRADA' — so quando veio nome. */
    status?: string;
    /** As candidatas, quando o nome ficou ambiguo. */
    nomes?: string[];
    /** O nome resolvido, para a resposta citar de quem e a lista. */
    vendedora?: string;
  }
>;

// Handler da tool `agendar_contato`, do canal INTERNO. UNICA ferramenta do
// canal que ESCREVE — por isso o resultado e fechado, com um status por
// caminho, e a frase de volta e montada pelo servidor.
export type StatusAgendamentoLlm =
  | 'AGENDADO'
  | 'CLIENTE_NAO_ENCONTRADO'
  | 'CLIENTE_AMBIGUO'
  | 'HORARIO_INVALIDO'
  | 'ATENDIMENTO_DE_OUTRA_PESSOA'
  /**
   * A AGENDA DELA ESTA NO TETO — 08/12/2026.
   *
   * Novo porque a ferramenta passou a gravar na agenda, que tem teto. Sem
   * status proprio a resposta cairia no ramo de "nao encontrei esse
   * cliente" e mandaria ela procurar o nome errado.
   */
  | 'TETO_ATINGIDO';

/*
 * ========================================================================
 * O 'E_LEAD' SAIU EM 08/12/2026, e vale dizer por que ele existiu.
 *
 * Ele nasceu em 22/09: a Elena ofereceu agendar um lead, o Lucas aceitou, e
 * ela respondeu "com qual cliente?" — porque agendar exigia cliente
 * (`atendimentos.cliente_id` e NOT NULL) e lead nao e cliente. O status
 * existia para a negativa dizer a VERDADE em vez de "nao achei".
 *
 * Agora LEAD PODE SER AGENDADO: o compromisso e dela, e o com quem e
 * opcional. A negativa deixou de existir, e o status com ela.
 * ========================================================================
 */

/**
 * ==========================================================================
 * O QUE O `agendar_contato` ACEITA — e mudou em 08/12/2026.
 *
 * Era `{ cliente, quandoIso }`, porque agendar passava obrigatoriamente pelo
 * atendimento e `atendimentos.cliente_id` e NOT NULL. Agora o compromisso e
 * DELA e o com quem e opcional:
 *
 *   - `comQuem` substitui `cliente` e NAO e obrigatorio — "feira em Sao
 *     Paulo" nao tem com quem, e isso e caso legitimo, nao dado faltando;
 *   - quando vem, o nome pode ser de cliente, de lead, de fornecedor ou de
 *     ninguem no cadastro (o contador, o banco): quem resolve e o servidor;
 *   - `tipo` e OBRIGATORIO, porque "visita" e "telefonema" mudam o que ela
 *     vai fazer no dia, e adivinhar erraria metade.
 * ==========================================================================
 */
export interface AgendarContatoLlmInput {
  /** VISITA, TELEFONEMA, REUNIAO, ENTREGA ou FEIRA. */
  tipo: string;
  /** Horario em ISO 8601 com fuso, calculado a partir da data de hoje. */
  quandoIso: string;
  /** Com quem, como ela falou. Omitido quando nao ha com quem. */
  comQuem?: string;
  /** O que e, nas palavras dela. */
  assunto?: string;
  /** Onde. Omitido quando ela nao disser e o cadastro nao souber. */
  lugar?: string;
}

export interface AgendarContatoLlmResultado {
  status: StatusAgendamentoLlm;
  /** Frase pronta para o modelo repassar. Sem dado de terceiros. */
  mensagem: string;
}

export type AgendarContatoHandler = (
  input: AgendarContatoLlmInput,
) => Promise<AgendarContatoLlmResultado>;

// ===========================================================================
// GESTAO — o espelho das ferramentas da vendedora, COM o parametro "de quem".
//
// SAO TIPOS SEPARADOS, e nao um parametro opcional nos handlers da vendedora.
// A diferenca e a coisa toda: se `consultarAgenda` aceitasse um `vendedora?`,
// bastaria o modelo preencher esse campo no canal dela para o escopo cair. Aqui
// nao ha o que preencher — o canal da vendedora recebe handlers que nao tem o
// parametro, e o da gestao recebe outros. A separacao e por AUSENCIA DE
// CAMINHO, nao por regra de prompt.
// ===========================================================================

/**
 * Resposta comum das leituras de gestao.
 *
 * Carrega o resultado da RESOLUCAO DO NOME junto com os dados, porque as duas
 * coisas chegam ao modelo pelo mesmo caminho: "achei a Marina e a agenda dela e
 * esta" ou "tem duas Marinas, pergunte qual". Sem isso o modelo teria que
 * adivinhar o que aconteceu a partir de uma lista vazia.
 */
export interface GestaoLeituraResultado {
  status: 'OK' | 'NAO_ENCONTRADA' | 'AMBIGUA';
  /** Nome como esta cadastrado, quando resolveu. */
  vendedora?: string;
  /** Uma linha pronta por item. Vazio e resultado legitimo: nao ha nada. */
  linhas: string[];
  /**
   * O RECORTE DE TEMPO QUE A CONSULTA USOU — 18/11/2026.
   *
   * Sem ele o modelo inventa a moldura: perguntada *"quanto a Bianca
   * vendeu esse mes"*, a agente respondeu *"nos ultimos 30 dias"* com os
   * numeros certos de 01 a 18/11. Um buraco na instrucao vira uma frase
   * inventada, e a inventada soa igual as verdadeiras.
   *
   * Ausente nas leituras que nao tem recorte (agenda, carteira).
   */
  periodo?: string;
  /** Nomes para desambiguar (AMBIGUA) ou sugerir (NAO_ENCONTRADA). */
  nomes?: string[];
}

/**
 * A agenda de UMA vendedora — ou da equipe inteira, quando o nome nao vem.
 *
 * A mesma assimetria de `funil_de_atendimentos` e `panorama_de_leads`: o "de
 * quem" so existe porque quem pergunta e a administracao, e "sem nome" nao e
 * falta de dado, e o pedido pela equipe.
 */
export type GestaoAgendaHandler = (input: {
  /** OMITIDO = a equipe inteira (a da gerente, quando houver recorte). */
  vendedora?: string;
  periodo: PeriodoAgendaLlm;
}) => Promise<GestaoLeituraResultado>;

/**
 * O RECORTE DE TEMPO DE UMA PERGUNTA DE VENDA — 28/09/2026.
 *
 * ==========================================================================
 * O ATALHO **OU** AS DATAS, E FOI O SEGUNDO QUE FALTAVA.
 *
 * Ate hoje as ferramentas de venda so aceitavam o enum. O Lucas perguntou "o
 * que a Camila mais vendeu nos ultimos 6 meses" e recebeu:
 *
 *   "Nao da para escolher exatamente seis meses — as opcoes sao hoje,
 *    ontem, semana, mes ou ano."
 *
 * Uma recusa por limitacao NOSSA, numa pergunta que o banco responde sem
 * esforco: o `ConsultarVendasUseCase` ja tinha `resumoEntre`, `itensEntre` e
 * `rankingEntre` desde 25/09, prontos e sem ninguem chamando.
 *
 * QUEM CALCULA AS DATAS E O MODELO, e isso ja e pratica aqui: o system prompt
 * diz que horas sao agora, e e assim que ele converte "amanha as 17h" para
 * agendar. "Ultimos 6 meses" e a mesma conta.
 *
 * O ATALHO NAO SAIU, e nao e redundancia: `MES` e `ANO` sao o mes e o ano do
 * CALENDARIO, que e o que se compara com a meta. O modelo calculando "o mes"
 * chutaria trinta dias para tras e daria um numero que nao bate com nada que
 * a gestao acompanha.
 * ==========================================================================
 */
export interface RecorteDeTempo {
  /**
   * O atalho. Ignorado quando `de` e `ate` vem preenchidos.
   *
   * ONTEM e ANO entraram em 28/09/2026: o `ConsultarVendasUseCase` sempre
   * respondeu os cinco, e eram os TIPOS que andavam mais estreitos que ele.
   */
  periodo?: PeriodoVendasLlm | 'ONTEM' | 'ANO';
  /** Inicio, `AAAA-MM-DD`. So vale junto com `ate`. */
  de?: string;
  /** Fim, `AAAA-MM-DD`, INCLUSIVE — o dia inteiro conta. */
  ate?: string;
}

export type GestaoVendasHandler = (
  input: { vendedora: string } & RecorteDeTempo,
) => Promise<GestaoLeituraResultado>;

export type GestaoMetasHandler = (input: {
  vendedora: string;
}) => Promise<GestaoLeituraResultado>;

/**
 * OS COMBINADOS — ANA-16 e ANA-18, 28/09/2026.
 *
 * Tres verbos porque sao tres coisas que a equipe faz com eles: combinar,
 * conferir o que ja combinou e desfazer. O documento pede os tres ("ver e
 * corrigir as instrucoes que a Anastasia guardou").
 */
/**
 * QUEM MAIS VENDE UM TIPO DE PECA — 28/09/2026.
 *
 * A pergunta do Lucas: "qual a vendedora que mais vende brinco?". Nenhuma das
 * ferramentas respondia — o ranking somava tudo sem separar tipo, e os itens
 * separavam tipo sem agrupar por quem vendeu.
 */
export type GestaoPorFamiliaHandler = (
  input: {
    familia: string;
    limite?: number;
    /**
     * 1 a 12 — "esse mes, em TODOS os anos".
     *
     * Quando vem, manda em tudo: nao e uma janela `de`/`ate`, e sim um corte
     * que atravessa os anos, e a resposta vem quebrada por ano. Ver
     * `rankingPorFamiliaNoMes`.
     */
    mes?: number;
  } & RecorteDeTempo,
) => Promise<{
  status: 'OK' | 'FAMILIA_DESCONHECIDA';
  linhas: string[];
  /** As familias que existem, quando o nome nao casou. */
  familias?: string[];
}>;

export type GuardarCombinadoHandler = (input: {
  texto: string;
}) => Promise<{ status: 'OK' | 'VAZIO' | 'LONGO' | 'CHEIO'; teto?: number }>;

export type ListarCombinadosHandler = () => Promise<{
  /** Uma linha por combinado, ja numerada — e o numero serve ao esquecer. */
  linhas: string[];
}>;

export type EsquecerCombinadoHandler = (input: {
  /** A posicao na lista que `listar_combinados` mostrou, comecando em 1. */
  numero: number;
}) => Promise<{ status: 'OK' | 'NAO_ACHEI'; texto?: string }>;

/**
 * OS LEMBRETES PESSOAIS — 30/09/2026.
 *
 * ==========================================================================
 * TRES DELES DEVOLVEM `mensagem` PRONTA, e nao um status para o cliente do
 * LLM traduzir.
 *
 * E a forma do `agendar_para_vendedora`, e pelo mesmo motivo: a frase depende
 * de coisas que so o servico sabe — a hora ja interpretada e formatada, o
 * texto exato do lembrete, e a lista numerada quando o pedido ficou ambiguo.
 * Reconstruir isso no despacho seria manter duas versoes da mesma frase.
 *
 * Nenhum deles aceita "de quem": o dono entra por closure, do telefone ja
 * reconhecido. Nao ha campo para o modelo preencher errado.
 * ==========================================================================
 */
export type GuardarLembreteHandler = (input: {
  texto: string;
  quandoIso: string;
}) => Promise<{ mensagem: string }>;

/**
 * O RECADO DA GESTAO PARA A EQUIPE — 30/11/2026.
 *
 * ==========================================================================
 * SAO TRES, E A SEGUNDA NAO ANDA SEM A PRIMEIRA.
 *
 *   preparar_aviso   -> a previa montada, para quantas vai, e um CODIGO
 *   enviar_aviso     -> so envia com o codigo que o preparo devolveu
 *   consultar_avisos -> os que sairam, para quem cada um foi, e o texto
 *
 * O codigo e o que impede o modelo de mandar o que ninguem viu: ele nao
 * consegue inventar um, porque so o preparo devolve. AJUSTAR E PREPARAR DE
 * NOVO — cada preparo substitui o anterior, e o codigo velho morre com ele.
 *
 * Nenhuma delas aceita "de quem" nem "para qual equipe": o dono, o nome e o
 * alcance entram por closure, como nos lembretes. O unico jeito de a conversa
 * influir no destino e NOMEAR vendedoras, e isso so SUBTRAI.
 * ==========================================================================
 */
export type PrepararAvisoHandler = (input: {
  /** O recado como a gestao escreveu. Vai BYTE A BYTE, sem reescrita. */
  texto: string;
  /** Nomes, SO quando ela estreitar: "so para a Maria e a Joana". */
  vendedoras?: string[];
}) => Promise<{
  mensagem: string;
  /**
   * O codigo, SO quando ele acabou de nascer.
   *
   * ======================================================================
   * AUSENTE QUANDO O PREPARO REAPROVEITOU O RASCUNHO, e essa ausencia e o
   * que faz a confirmacao dela andar.
   *
   * A descricao da ferramenta manda preparar sempre antes de enviar. Se
   * cada preparo contasse como "texto que ninguem viu", o envio seria
   * recusado para sempre — foi o laco de 30/11: "Pode" -> "precisa de uma
   * segunda confirmacao" -> "sim" -> "confirma que posso enviar?".
   *
   * Entao: texto NOVO devolve codigo e o envio dele espera a previa ser
   * lida; texto IGUAL ao do rascunho vivo nao devolve nada, porque aquele
   * codigo ela JA viu.
   * ======================================================================
   */
  codigoNovo?: string;
}>;

export type EnviarAvisoHandler = (input: {
  /**
   * O codigo da previa — OPCIONAL.
   *
   * Omitido significa "manda a previa que ela acabou de aprovar": o unico
   * rascunho vivo dela. Existe porque a memoria da conversa guarda o texto
   * das mensagens e NAO o resultado das ferramentas — no turno do "pode" o
   * modelo ja nao tem o codigo, e exigi-lo obrigava uma volta inteira de
   * preparo so para reave-lo.
   */
  codigo?: string;
}) => Promise<{ mensagem: string }>;

export type ConsultarAvisosHandler = (input: {
  dias?: number;
}) => Promise<{ mensagem: string }>;

/**
 * ATRIBUIR UM CLIENTE SEM DONA A UMA VENDEDORA — 09/10/2026.
 *
 * A PRIMEIRA ESCRITA DA AGENTE SOBRE CADASTRO DE CLIENTE, e ela e estreita
 * de proposito: SO PREENCHE O QUE ESTA EM BRANCO. Transferir carteira de uma
 * vendedora para outra nao passa por aqui — carteira decide o que cada
 * vendedora ve e recebe, e trocar isso por uma frase ambigua e caro demais.
 *
 * A frase de volta e montada no SERVIDOR, como nas outras escritas: ela
 * carrega nome de cliente e de vendedora, que e exatamente o que o modelo
 * inventaria.
 */
export type GestaoAtribuirVendedoraHandler = (input: {
  cliente: string;
  vendedora: string;
}) => Promise<{ mensagem: string }>;

/**
 * CRIAR CATALOGO PELA CONVERSA — 22/10/2026.
 *
 * Ate aqui o catalogo so nascia no painel, e o WhatsApp sabia apenas pendurar
 * foto num catalogo que JA existia. Pedido do Lucas: *"vamos colocar para ela
 * criar tambem o catalogo pelo whats; voce pega as informacoes importantes"*.
 *
 * E as importantes sao duas — o NOME e o ESTILO. O resto tem padrao. Sem ao
 * menos uma referencia o catalogo nao pode ser liberado para receber foto, e
 * essa regra nao nasce aqui: ela ja valia no painel, porque sem referencia a
 * IA nao tem o que seguir e a foto volta tratada em qualquer estilo.
 *
 * A frase de volta e montada no SERVIDOR, como em toda escrita: ela carrega o
 * NUMERO do catalogo, que e exatamente o que o modelo inventaria.
 */
/**
 * O PLANO DE VENDAS DE UMA VENDEDORA — RF38, 22/10/2026.
 *
 * Devolve o DOSSIE, e nao o plano: cinco leituras que ja existiam, com nome,
 * data e numero como o banco os deu. Quem escreve o plano e a agente, em cima
 * disto — a mesma divisao de 24/09, aplicada a outra coisa: o dado nao passa
 * pelo modelo, a redacao passa.
 *
 * O resultado e o mesmo das outras leituras por vendedora, entao nome ambiguo
 * vira pergunta e quem gerencia um time so alcanca o time dela.
 */
/**
 * O MESMO DOSSIE, no canal DELA — RF38, 22/10/2026.
 *
 * Sem parametro: o plano e o dela porque nao ha onde dizer de quem. Escopo
 * por ausencia de caminho, como toda ferramenta da vendedora.
 */
export type EstrategiaDeVendasHandler = () => Promise<{ texto: string }>;

export type GestaoEstrategiaHandler = (input: {
  vendedora: string;
}) => Promise<GestaoLeituraResultado>;

export type GestaoCriarCatalogoHandler = (input: {
  nome: string;
  tema?: string;
  formato?: string;
  /** O padrao visual, em palavras, quando ela mesma descrever. */
  estilo?: string;
  /** Codigos de peca que ela NOMEOU — conferidos um a um no cadastro. */
  pecas?: string[];
  /**
   * "Essas pecas" — as da ULTIMA lista que a ferramenta devolveu.
   *
   * Os codigos saem da tabela guardada, e nao do modelo: lista de doze que
   * voltasse com dez faria um catalogo menor sem ninguem notar.
   */
  usarUltimaLista?: boolean;
}) => Promise<{ mensagem: string }>;

/**
 * O AJUSTE DO CATALOGO PELA CONVERSA — RF47, 23/10/2026.
 *
 * ==========================================================================
 * *"Ela pode pedir algum ajuste igual como ela pede no painel: muda isso,
 * muda aquilo."*
 *
 * SAO DOIS AJUSTES, E NAO UM FORMULARIO INTEIRO. O que o catalogo de fotos
 * tem para mudar e o NOME — que e o texto da capa — e QUAIS PECAS ficam. Tema
 * e formato nao mudam nada neste produto: ele empilha as fotos como elas sao.
 *
 * E NAO E O AJUSTE DO PAINEL. Aquele (`interpretar`/`aplicar`) refaz arte
 * gerada pagina por pagina e exige o plano da montagem; o PDF do RF47 nao tem
 * plano nem arte. Declarar aquele aqui ofereceria a ela uma ferramenta que
 * recusaria todo catalogo deste tipo.
 *
 * TIRAR NAO APAGA: a peca sai da edicao (`REPROVADA`) e volta pelo painel. A
 * imagem continua no lugar — e, com o RF32, a foto pode ser a do CADASTRO da
 * peca, que serve os proximos catalogos.
 * ==========================================================================
 */
export type GestaoAjustarCatalogoHandler = (input: {
  catalogo: string;
  /** O nome novo — e o que vai escrito na capa do proximo PDF. */
  nome?: string;
  /** Codigos de peca que saem da edicao. */
  tirar?: string[];
}) => Promise<{ mensagem: string }>;

export type MeusLembretesHandler = () => Promise<{
  /** Uma linha por lembrete, ja numerada — o numero serve ao remarcar e ao cancelar. */
  linhas: string[];
}>;

export type RemarcarLembreteHandler = (input: {
  /** O lembrete, por texto ("o da Faby") ou pela posicao na lista ("2"). */
  qual: string;
  quandoIso: string;
}) => Promise<{ mensagem: string }>;

export type CancelarLembreteHandler = (input: {
  qual: string;
}) => Promise<{ mensagem: string }>;

// ==========================================================================
// REMARCAR E CANCELAR COMPROMISSO — 08/12/2026.
//
// Mesma forma dos dois de lembrete, e de proposito: quem aprendeu a apontar
// "o da Rosangela" ou "o 2" num, aponta igual no outro. O que muda e a
// gaveta, e a gaveta e o que a gerente ve.
// ==========================================================================
export type RemarcarCompromissoHandler = (input: {
  /** O compromisso, por texto ("o da Rosangela") ou pela posicao ("2"). */
  qual: string;
  quandoIso: string;
}) => Promise<{ mensagem: string }>;

export type CancelarCompromissoHandler = (input: {
  qual: string;
}) => Promise<{ mensagem: string }>;

/** Comparativo da equipe inteira — nao resolve nome, entao nao tem status. */
/**
 * A carteira de UMA vendedora, vista pela gestao.
 *
 * Reusa o `GestaoLeituraResultado` das outras leituras — mesma forma, mesmo
 * tratamento de nome ambiguo. O `total` entra porque carteira e a consulta que
 * mais estoura: mil clientes nao cabem numa mensagem, e dez sem o total
 * pareceriam os mil.
 */
export type GestaoCarteiraHandler = (input: {
  vendedora: string;
  /** Meses sem comprar. Default 6. */
  meses?: number;
  /**
   * Quantos PULAR — a continuacao da lista, desde 05/10/2026.
   *
   * Nao e "numero da pagina": e quantos ja foram mostrados. O modelo le
   * "estes sao o 1o ao 20o de 97" e pede os proximos com 20, sem precisar
   * saber o tamanho da pagina, que e detalhe nosso.
   */
  aPartirDe?: number;
}) => Promise<
  GestaoLeituraResultado & { total?: number; aPartirDe?: number }
>;

/**
 * QUEM COMPRA NAQUELA EPOCA, pela gestao — 01/10/2026.
 *
 * COM `vendedora`, a carteira dela; SEM, a loja inteira — e e por isso que
 * carrega `EXIGE_VENDEDORA`: quem nao ve a loja (GERENTE_VENDAS, sem
 * `analytics:read`) e nao disse de quem quer nao recebeu "nenhum resultado",
 * recebeu uma pergunta incompleta. Dizer "nao encontrei" faria soar como dado
 * ausente.
 *
 * A UNIAO E DECLARADA AQUI, e nao no `GestaoLeituraResultado`: aquele tipo e
 * compartilhado por uma duzia de handlers e quatro formatadores, e alargar o
 * compartilhado para um caso e superficie que nao precisa ser tocada. Mesmo
 * desenho do `GestaoItensHandler`.
 */
export type GestaoEpocaHandler = (input: {
  /** Omitido = a loja inteira, quando quem pergunta pode ve-la. */
  vendedora?: string;
  mes?: number;
  dataComemorativa?: string;
}) => Promise<{
  status: 'OK' | 'AMBIGUA' | 'NAO_ENCONTRADA' | 'EXIGE_VENDEDORA';
  vendedora?: string;
  linhas: string[];
  nomes?: string[];
  total?: number;
}>;

/**
 * AS COMPRAS DE CADA CLIENTE, ANO A ANO — 27/10/2026.
 *
 * "Organizar por cliente, em ordem alfabetica, mostrando a quantidade de
 * pecas compradas em cada ano, o valor das compras e o total dos dois
 * anos" — o pedido que nenhuma ferramenta respondia.
 *
 * SEM `de`/`ate`, os dois ultimos anos.
 */
export type GestaoClientesPorAnoHandler = (input: {
  vendedora: string;
  de?: string;
  ate?: string;
}) => Promise<GestaoLeituraResultado & { total?: number }>;

export type GestaoMelhoresHandler = (input: {
  vendedora: string;
  categoria?: string;
  ultimosMeses?: number;
  /**
   * O PERIODO FECHADO — 27/10/2026. `ultimosMeses` conta de hoje para
   * tras, e com ele nao se pergunta "2025": ano fechado precisa das duas
   * pontas.
   */
  de?: string;
  ate?: string;
}) => Promise<GestaoLeituraResultado & { total?: number }>;

/**
 * AS VENDAS UMA A UMA — 02/10/2026.
 *
 * Pedido do Lucas depois de ver a Anastasia dizer "em setembro o Marco Abreu
 * fez 2 vendas, R$ 217.520" e, perguntada quem comprou, responder que nao
 * conseguia puxar. Todas as consultas de venda eram agregadas.
 *
 * TRES PERGUNTAS, UM FILTRO CADA: as compras de um cliente, as vendas de uma
 * vendedora num periodo, as pecas de um documento.
 *
 * `EXIGE_RECORTE` nao fala de dado: e a pergunta sem cliente, sem vendedora e
 * sem documento, que devolveria a loja inteira. Nao e "nao encontrei" — e uma
 * pergunta incompleta, e dizer o contrario faria soar como dado ausente.
 *
 * `sobre` diz de QUEM e a duvida quando o nome nao resolve: ha 17 clientes
 * chamadas Mariana e o modelo precisa saber se pergunta de qual CLIENTE ou de
 * qual VENDEDORA.
 */
export type GestaoVendasDetalhadasHandler = (input: {
  cliente?: string;
  vendedora?: string;
  documento?: string;
  /**
   * A EMPRESA DO GRUPO COMO RECORTE — 26/10/2026.
   *
   * *"Nao posso simplesmente buscar as vendas de uma empresa."* A coluna
   * ja existia (e a mesma do faturamento por empresa); o caminho ate ela,
   * nao. So chega preenchida para quem ve a loja.
   */
  empresa?: string;
  periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
  de?: string;
  ate?: string;
  /**
   * DEVOLUCAO SO SE PERGUNTAREM — 27/10/2026.
   *
   * Omitido, a lista traz so venda concluida. `DEVOLVIDAS` e a pergunta
   * propria ("quais devolucoes da Ylka"); `TODAS` e quando pedirem os dois
   * juntos. Ver `FiltroVendasDetalhadas.status`.
   */
  somente?: 'DEVOLVIDAS' | 'TODAS';
  /**
   * QUANTAS ELA PEDIU — 28/10/2026, e e o avesso do padrao.
   *
   * ======================================================================
   * *"Por padrao toda lista deve listar tudo. Se ela pedir 'traga os
   * ultimos 10', ai voce limita a quantidade."* — Lucas, 27/10/2026.
   *
   * Omitido, a lista sai INTEIRA — na conversa e no arquivo. Com numero, o
   * corte entra na CONSULTA, e nao na frase: assim o "manda em PDF"
   * seguinte leva as dez que ela pediu, e nao as 223 que existem.
   * ======================================================================
   */
  quantas?: number;
}) => Promise<{
  status: 'OK' | 'AMBIGUA' | 'NAO_ENCONTRADA' | 'EXIGE_RECORTE';
  /** De quem e a ambiguidade. */
  sobre?: 'cliente' | 'vendedora' | 'empresa';
  /** Um bloco por venda, com as pecas ja embaixo. */
  linhas: string[];
  /** Nomes para desambiguar. */
  nomes?: string[];
  /** Quantas vendas existem no recorte — o teto so e honesto com o total. */
  total?: number;
  /** O que foi listado, para quem escreve o texto poder nomear. */
  somente?: 'DEVOLVIDAS' | 'TODAS';
  /**
   * A SOMA DAS LINHAS QUE SAIRAM, ja em reais escritos — 28/10/2026.
   *
   * ======================================================================
   * *"Me traga as vendas da Camila em 2025"* levou o modelo ao RESUMO, que
   * respondeu "100 vendas, R$ 4.356.774,70, ticket R$ 43.567,75" e nenhuma
   * linha. Foi preciso dizer "me lista" para ver as vendas. — teste do
   * Lucas, 28/10/2026.
   *
   * O texto desta ferramenta PROIBIA o modelo de somar ("se ela quiser o
   * total, ha ferramenta de resumo") — e estava certo em proibir: ele
   * somaria errado. O erro era nao DAR a soma, que nos ja calculamos para o
   * rodape da tabela. Sem ela, "as vendas" tinha de escolher entre o numero
   * e a lista.
   *
   * Com `quantas` pedido, e a soma DAS QUE SAIRAM, e nao a do recorte: so
   * essas foram consultadas.
   * ======================================================================
   */
  soma?: string;
  /** Quantas ela pediu, quando pediu — para o texto nao prometer o resto. */
  quantasPedidas?: number;
}>;

/**
 * O FATURAMENTO DE CADA EMPRESA DO GRUPO — 02/10/2026.
 *
 * A A.T tem oito CNPJs e a venda sai por um deles. Perguntada pela receita da
 * MP Comercio, a agente procurou "MP" na lista de CLIENTES — empresa nao
 * existia para ferramenta nenhuma, e todo numero que ela dava era a soma de
 * todas.
 *
 * SEM NOME DE EMPRESA NO PARAMETRO, de proposito: sao oito, e duas com
 * movimento. Devolver a quebra inteira evita resolver nome — "MP", "a de
 * metais" e "MP Comercio" chegariam de tres jeitos — e ja responde a
 * pergunta seguinte, que e sempre "e as outras?".
 *
 * INDISPONIVEL e para quem nao enxerga a loja: o faturamento do grupo nao
 * tem versao estreita.
 */
export type GestaoPorEmpresaHandler = (input: {
  periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
  de?: string;
  ate?: string;
}) => Promise<{
  status: 'OK' | 'INDISPONIVEL';
  linhas: string[];
}>;

/**
 * A QUEBRA DAS VENDAS POR TIPO DE OURO — 16/11/2026.
 *
 * Nasceu de uma pergunta da gestora em 15/11 que a agente nao sabia
 * responder: o dado estava na base e nenhuma ferramenta alcancava.
 *
 * SEM PARAMETRO DE METAL, de proposito: sao cinco, e a pergunta e sempre
 * comparativa. Devolver a quebra inteira evita resolver nome ("branco",
 * "OB", "ouro branco" chegariam de tres jeitos) e ja responde a pergunta
 * seguinte, que e "e o amarelo?".
 *
 * INDISPONIVEL e para quem nao enxerga a loja: a quebra do grupo nao tem
 * versao estreita.
 */
/**
 * A QUEBRA DAS VENDAS POR TIPO DE PEÇA — 16/11/2026.
 *
 * Nasceu do pedido da gestora em 15/11 — *"não quero código de nada, quero
 * por quantidade de peças"* —, respondido com a lista de 60 itens ordenada
 * por valor, onde a quantidade era 1 em 58 das 60 linhas.
 *
 * SEM PARÂMETRO DE TIPO, pelo mesmo motivo da quebra por metal: a pergunta é
 * "quantos de cada", e devolver um tipo por chamada faria o modelo somar.
 *
 * `total` E `foraDaJoia` VIAJAM SEPARADOS da lista: o total vem calculado
 * para o modelo não somar, e o que não é joia sai da lista principal porque
 * numa lista única o corset (28 peças) apareceria acima do piercing (23).
 */
export type GestaoPorTipoHandler = (input: {
  periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
  de?: string;
  ate?: string;
  compararAnoAnterior?: boolean;
}) => Promise<{
  status: 'OK' | 'INDISPONIVEL';
  linhas: string[];
  total: string | null;
  foraDaJoia: string[];
  /** O recorte consultado, por extenso — a resposta vazia precisa dele. */
  periodo: string;
  /** Ver `escopo` no `GestaoPorMetalHandler`. */
  escopo: 'LOJA' | 'EQUIPE' | 'VENDEDORA';
}>;

/**
 * A QUEBRA DAS VENDAS POR PEDRA — 16/11/2026.
 *
 * A `nota` NÃO É DECORAÇÃO: uma peça com duas pedras conta nas duas, então a
 * soma das linhas passa do número de peças — 404 contra 337 em 2026. Sem a
 * nota, quem somar conclui que o número está errado.
 */
export type GestaoPorPedraHandler = (input: {
  periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
  de?: string;
  ate?: string;
  compararAnoAnterior?: boolean;
}) => Promise<{
  status: 'OK' | 'INDISPONIVEL';
  linhas: string[];
  nota: string | null;
  periodo: string;
  /** Ver `escopo` no `GestaoPorMetalHandler`. */
  escopo: 'LOJA' | 'EQUIPE' | 'VENDEDORA';
}>;

/**
 * QUEM VENDEU MAIS UMA PEDRA — 16/11/2026.
 *
 * Nasceu no teste local: perguntada *"quem vendeu mais diamante esse
 * ano?"*, a Anastasia respondeu com razão que o ranking dela conta por
 * TIPO de peça, não por pedra.
 *
 * `PEDRA_DESCONHECIDA` VEM COM A LISTA, e não é erro: é o caminho de
 * "brilhante", que não está no dicionário. Mesmo desenho do
 * `FAMILIA_DESCONHECIDA` do `quem_mais_vende`.
 */
export type GestaoQuemVendePedraHandler = (input: {
  pedra: string;
  periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
  de?: string;
  ate?: string;
  limite?: number;
}) => Promise<{
  status: 'OK' | 'INDISPONIVEL' | 'PEDRA_DESCONHECIDA';
  pedra: string | null;
  linhas: string[];
  pedras: string[];
  periodo: string;
  /** Ver `escopo` no `GestaoPorMetalHandler`. */
  escopo: 'LOJA' | 'EQUIPE' | 'VENDEDORA';
}>;

/**
 * O VALOR DAS VENDAS, SEM A LISTA — 17/11/2026.
 *
 * ==========================================================================
 * "VALOR DAS VENDAS DESSE MES" NAO E "QUAIS AS VENDAS DESSE MES".
 *
 * A gestora pediu o total quatro vezes e levou as 25 linhas quatro vezes. A
 * causa nao era o modelo insistir: NAO EXISTIA ferramenta para o valor da
 * loja sem lista. O `vendas_de_vendedora` exige nome (`required`), o
 * `consultar_vendas` e da propria vendedora, e o `vendas_detalhadas` imprime
 * a tabela como efeito de ser chamado.
 *
 * AS LINHAS TRAZEM OS DOIS LADOS quando ha devolucao no periodo — bruto e
 * receita liquida —, porque a lista nao desconta e o resumo desconta: na
 * conversa de 16/11 sairam R$ 1.837.916,80 e R$ 1.815.870,80 no mesmo mes.
 */
/**
 * AS CONSIGNACOES DO PERIODO — 18/11/2026.
 *
 * ==========================================================================
 * "QUANTAS CONSIGNACOES TIVEMOS EM NOVEMBRO" E "QUANTAS JA FORAM DEVOLVIDAS".
 *
 * Consignacao e joia saindo para ficar com alguem; retorno e ela voltando.
 * Nenhum dos dois e venda — foi o conserto de 18/11 que os tirou do total.
 *
 * AS DUAS PONTAS NAO SE SUBTRAEM: no historico ha 3.560 retornos contra
 * 2.822 consignacoes, porque a maleta sai num documento e volta em pedacos.
 * Nao ha "em aberto" calculavel aqui.
 */
export type GestaoConsignacoesHandler = (input: {
  periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
  de?: string;
  ate?: string;
}) => Promise<{
  status: 'OK' | 'INDISPONIVEL';
  linhas: string[];
  periodo: string;
  escopo: 'LOJA' | 'EQUIPE' | 'VENDEDORA';
}>;
/**
 * AS DEVOLUCOES EM NUMERO, SEM A TABELA — 18/11/2026.
 *
 * Em producao, as 13:39, *"quantas pecas devolvidas em novembro"* trouxe
 * a resposta E a listagem inteira com nome de cliente. Nao foi escolha do
 * modelo: devolucao so existia dentro do `vendas_detalhadas`, que imprime
 * a tabela como efeito de ser chamado.
 *
 * Mesmo desenho do `GestaoConsignacoesHandler`.
 */
export type GestaoDevolucoesHandler = (input: {
  periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
  de?: string;
  ate?: string;
}) => Promise<{
  status: 'OK' | 'INDISPONIVEL';
  linhas: string[];
  periodo: string;
  escopo: 'LOJA' | 'EQUIPE' | 'VENDEDORA';
}>;
export type GestaoValorDasVendasHandler = (input: {
  periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
  de?: string;
  ate?: string;
}) => Promise<{
  status: 'OK' | 'INDISPONIVEL';
  linhas: string[];
  periodo: string;
  escopo: 'LOJA' | 'EQUIPE' | 'VENDEDORA';
}>;
export type GestaoPorMetalHandler = (input: {
  periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
  de?: string;
  ate?: string;
}) => Promise<{
  status: 'OK' | 'INDISPONIVEL';
  linhas: string[];
  /** O recorte consultado, por extenso — a resposta vazia precisa dele. */
  periodo: string;
  /**
   * DE QUEM E O NUMERO — 17/11/2026.
   *
   * A gerente de vendas ve O TIME DELA, que cobre 77% das pecas de 2026. Um
   * total rotulado como da LOJA seria um numero errado parecendo certo — o
   * mesmo defeito do periodo vazio que mordeu em 16/11.
   */
  escopo: 'LOJA' | 'EQUIPE' | 'VENDEDORA';
}>;

export type GestaoPanoramaHandler = (
  input: RecorteDeTempo,
) => Promise<{ linhas: string[] }>;

/**
 * As pecas que mais faturaram. `vendedora` recorta so as dela.
 *
 * O `status` existe pelo mesmo motivo das outras ferramentas que resolvem
 * nome: pedir "as pecas da Marina" com duas Marinas na equipe nao pode virar
 * um chute.
 */
/**
 * A peca no catalogo, COM A QUANTIDADE — so para a gestao.
 *
 * O espelho da `consultarProdutos` da vendedora, que desde 25/09/2026 ve
 * apenas disponivel/indisponivel. A gestao pode ver o numero: decisao do
 * Lucas no mesmo dia, respondendo a pergunta de quem podia ver o que.
 */
export type GestaoProdutosHandler = (input: {
  busca: string;
  /** Ver `ConsultarProdutosLlmInput.incluirSemEstoque` — mesma regra. */
  incluirSemEstoque?: boolean;
  /** Ver `ConsultarProdutosLlmInput.categoria` — mesma regra. */
  categoria?: string;
  /** Ver `ConsultarProdutosLlmInput` — a faixa e a pagina, mesmas regras. */
  precoDe?: unknown;
  precoAte?: unknown;
  aPartirDe?: number;
  comFoto?: boolean;
  soComFoto?: boolean;
}) => Promise<{
  produtos: { linha: string }[];
  /** Ver `ConsultarProdutosLlmResultado` — amostra e total andam juntos. */
  total: number;
  semEstoque: number;
  incluiuSemEstoque: boolean;
  categoria?: string;
  foraDaCategoria: number;
  faixa?: { de?: number; ate?: number };
  pulados?: number;
  fotos?: FotoDeProdutoLlm[];
  tinhamFoto?: number;
  soComFoto?: boolean;
  naoConferidas?: number;
}>;

/**
 * O que mais saiu, por valor.
 *
 * `EXIGE_VENDEDORA` e o unico status que nao fala de dado: quem pergunta nao
 * pode ver a loja inteira (falta `analytics:read`) e nao disse de qual
 * vendedora quer. Nao e erro nem vazio — e um pedido de complemento, e a
 * resposta ao modelo tem que dizer isso, senao ele anuncia "nao encontrei" para
 * uma pergunta que so faltou um nome.
 */
export type GestaoItensHandler = (
  input: {
    periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
    limite?: number;
    vendedora?: string;
  } & Pick<RecorteDeTempo, 'de' | 'ate'>,
) => Promise<{
  status: 'OK' | 'AMBIGUA' | 'NAO_ENCONTRADA' | 'EXIGE_VENDEDORA';
  linhas: string[];
}>;

/**
 * De quem e este cliente. EXCLUSIVA DA GESTAO — e literalmente a pergunta que
 * a vendedora nao pode fazer (ver ELENA_INTERNA_SYSTEM).
 */
/**
 * "Que leads estao esperando encaminhamento?"
 *
 * A IDADE VAI EM CADA LINHA, e e a informacao que justifica a ferramenta.
 * Uma lista de nomes diz quem esta na fila; a idade diz QUEM ESTA PARADO —
 * e lead esquecido nao gera aviso nenhum, porque o aviso sai uma vez so.
 *
 * SEM TELEFONE, igual ao aviso: o ADM nao liga para ninguem, e o numero
 * solto numa lista so serviria para ser repassado adiante sem controle.
 */
/**
 * A FILA DE LEADS — e ela sai INTEIRA desde 28/10/2026.
 *
 * Eram 15 de 531, e os 516 restantes nao tinham caminho nenhum: esta
 * leitura nao guardava tabela, entao nem o PDF alcancava. Agora a consulta
 * pede o teto da casa e a lista inteira sai sozinha. Ver `quantas`.
 */
export type GestaoLeadsHandler = (p?: { quantas?: number }) => Promise<{
  linhas: string[];
  /** Quantos esperam na fila, mesmo acima do que a conversa mostrou. */
  total?: number;
  /** Quantas ela pediu, quando pediu. */
  quantasPedidas?: number;
}>;

/**
 * "Quais sao as minhas vendedoras?" — a pergunta que o aviso de lead provoca.
 *
 * Devolve UMA LINHA POR VENDEDORA, ja pronta para ser repassada. O status
 * vem junto porque a pergunta real e "para quem eu posso mandar agora", e
 * uma lista sem isso convida a encaminhar para quem esta de ferias.
 */
export type GestaoVendedorasHandler = () => Promise<{ linhas: string[] }>;

/**
 * "Manda pro Thiago" — a resposta ao aviso de lead novo.
 *
 * O RESULTADO E FECHADO, e nao um texto livre: quem transforma status em
 * frase e o cliente do LLM, para a Anastasia nunca improvisar sobre um erro
 * que ela nao entende. Nenhuma variante carrega telefone de cliente.
 */
export type GestaoEncaminharLeadHandler = (input: {
  vendedora: string;
  lead?: string;
  /** Horario combinado em texto livre. Vai como RECADO, nao vira agenda. */
  quando?: string;
}) => Promise<{
  status: string;
  leadNome?: string;
  vendedoraNome?: string;
  termo?: string;
  nomes?: string[];
  sugestoes?: string[];
}>;

export type GestaoCarteiraDoClienteHandler = (input: {
  cliente: string;
}) => Promise<{
  status: 'OK' | 'NAO_ENCONTRADO' | 'AMBIGUO';
  linhas: string[];
}>;

/**
 * O QUE A VENDEDORA CONTOU sobre os atendimentos dela. EXCLUSIVA DA GESTAO.
 *
 * Devolve o texto INTEGRAL do relato — decisao do Lucas em 24/08/2026: o
 * relato E o feedback, e quem escreve responde pelo que escreve. Isso
 * significa que a frase dela viaja para a API do modelo a cada pergunta, e a
 * ferramenta so existe no canal da gestao por causa disso.
 *
 * Com `cliente`, traz o episodio daquele cliente inteiro. Sem, traz os
 * ultimos feedbacks dela no periodo, com teto — e o `total` junto, porque dez
 * de trinta pareceriam os trinta.
 */
/**
 * O DIA DE UMA VENDEDORA numa frase — "como esta o canal da Marina hoje".
 *
 * NAO le o WhatsApp dela: le o REGISTRO do que passou por ele. Os numeros
 * sao exatos e custam uma consulta; dizer O QUE a cliente quer exigiria ler
 * o texto das conversas, que e outra frente.
 */
export type GestaoDiaDaVendedoraHandler = (input: {
  vendedora: string;
  /** `YYYY-MM-DD`. Sem ele, hoje. NAO recua para um dia com movimento. */
  dia?: string;
}) => Promise<GestaoLeituraResultado>;

/**
 * QUEM ESTA CONVERSANDO AGORA — 29/09/2026, pedido do Lucas.
 *
 * ==========================================================================
 * A UNICA FERRAMENTA DA GESTAO QUE NAO ESPERA O LEITOR.
 *
 * Todas as outras leem a linha do tempo, que nasce do leitor, que roda uma
 * hora depois de a conversa PARAR. Esta le o ponteiro, que o webhook atualiza
 * a cada mensagem — e por isso responde "esta conversando?" enquanto a
 * conversa acontece, que e quando a pergunta e feita.
 *
 * O PRECO E O QUE ELA NAO SABE, e esta na forma da resposta: sem o leitor nao
 * ha assunto, nao ha resumo, e o numero desconhecido e so um numero
 * desconhecido. Ela conta conversas; nao diz do que tratam nem afirma que sao
 * clientes.
 * ==========================================================================
 *
 * Com `vendedora`, so o celular daquela pessoa. SEM ela, a loja inteira.
 */
export type GestaoConversasAgoraHandler = (input: {
  vendedora?: string;
  /** Quanto tempo atras ainda conta como "agora". Sem ele, 30 minutos. */
  minutos?: number;
}) => Promise<GestaoLeituraResultado>;

/**
 * O FUNIL AGORA, pela gestao — o espelho de `consultar_minha_carteira`.
 *
 * Com `vendedora`, a carteira daquela pessoa. SEM ela, a loja inteira, e ai
 * as linhas trazem tambem uma por vendedora. E a assimetria de sempre: aqui o
 * "de quem" existe porque quem pergunta e a administracao.
 */
/**
 * O PANORAMA DE LEADS, pela gestao — o espelho de `meus_leads`.
 *
 * Com `vendedora`, os leads daquela pessoa, com telefone e tudo. SEM ela, a
 * fila inteira: quantos em cada estado, quem esta esperando encaminhamento e
 * quantos foram para cada vendedora.
 *
 * A GESTAO VE TUDO — decisao do Lucas em 21/09/2026. O AVISO que sai sozinho
 * continua sem telefone (ninguem pediu por ele); quando o ADM PERGUNTA, ele
 * recebe o dado completo.
 */
export type GestaoPanoramaLeadsHandler = (input: {
  /** Nome (ou parte). Ausente = a fila inteira. */
  vendedora?: string;
  /**
   * O status DA VENDEDORA: `NOVO`, `EM_CONTATO`, `VIROU_CLIENTE`,
   * `NAO_VINGOU` — 08/10/2026.
   *
   * So vale com `vendedora`: a fila geral nao e por pessoa, e o status e o
   * que ELA fez com o lead.
   */
  status?: string;
  /** Um dia so, `AAAA-MM-DD`, por QUANDO O LEAD ENTROU. So com `vendedora`. */
  dia?: string;
}) => Promise<GestaoLeituraResultado & { total?: number }>;

/**
 * AS METRICAS DE ATENDIMENTO — ANA-08 a ANA-12, 29/09/2026.
 *
 * As cinco numa ferramenta so, porque sao sempre perguntadas juntas ("como foi
 * o mes?") e saem das mesmas duas tabelas. Separadas, o modelo encadearia
 * cinco chamadas — cinco idas ao banco e cinco turnos pagos — para montar
 * cinco linhas.
 *
 * Aceita as DUAS formas de recorte, como o resto das consultas de numero: o
 * atalho em palavra (`periodo`) ou as datas soltas, que ganham quando vem.
 */
export type GestaoMetricasHandler = (input: {
  /** Data inicial `AAAA-MM-DD`. Com `ate`, manda no `periodo`. */
  de?: string;
  /** Data final `AAAA-MM-DD`. */
  ate?: string;
  /** O atalho. Default MES — em HOJE a media quase sempre sai de zero casos. */
  periodo?: PeriodoVendasLlm | 'ONTEM' | 'ANO';
}) => Promise<GestaoLeituraResultado>;

/**
 * OS CINCO RANKINGS — ANA-14, 29/09/2026.
 *
 * O `eixo` existe para a resposta nao virar um relatorio: quem pergunta
 * "quem responde mais rapido" quer UMA linha, e nao os cinco rankings da
 * equipe. Sem eixo, vem um resumo dos cinco.
 */
export type GestaoRankingsHandler = (input: {
  eixo?:
    | 'RESPOSTA'
    | 'FECHAMENTO'
    | 'INTERACOES'
    | 'CONVERSAO'
    | 'LEADS';
  de?: string;
  ate?: string;
  periodo?: PeriodoVendasLlm | 'ONTEM' | 'ANO';
}) => Promise<GestaoLeituraResultado>;

/**
 * A ANALISE DE TOM — ANA-15, 29/09/2026.
 *
 * As DUAS entradas sao obrigatorias, e isso e desenho: "como a Cida tem
 * tratado os clientes" nao e respondivel sem arbitrar de quais conversas, e
 * arbitrar aqui produziria um veredito sobre a pessoa a partir de uma amostra
 * que ninguem escolheu.
 */
export type GestaoTomHandler = (input: {
  vendedora: string;
  cliente: string;
}) => Promise<GestaoLeituraResultado>;

/**
 * A COMPARACAO ANO A ANO — 29/09/2026.
 *
 * Nasceu de uma pergunta que a Anastasia nao sabia responder: "como esta o
 * nosso mes comparado aos outros anos?". O dado estava na base desde 2023; o
 * que faltava era a pergunta.
 */
export type GestaoCompararAnosHandler = (input: {
  /** 1 a 12. O mes inteiro, em cada ano que tiver dado. */
  mes?: number;
  /** Com `ate`: o mesmo intervalo de dias em cada ano. */
  de?: string;
  ate?: string;
  /** Nome da vendedora. Ausente = a loja. */
  vendedora?: string;
}) => Promise<GestaoLeituraResultado>;

/**
 * ESTE PERIODO CONTRA O ANTERIOR — 29/09/2026.
 *
 * NAO CONFUNDIR com `GestaoCompararAnosHandler`, que compara o MESMO recorte
 * em anos diferentes. Aqui e "esta semana contra a semana passada". As duas
 * perguntas se parecem e sao diferentes; a descricao de cada ferramenta e o
 * que impede o modelo de trocar uma pela outra.
 */
export type GestaoCompararAnteriorHandler = (input: {
  periodo?: 'SEMANA' | 'MES' | 'ANO';
  de?: string;
  ate?: string;
  vendedora?: string;
}) => Promise<GestaoLeituraResultado>;

export type GestaoFunilHandler = (input: {
  /** Nome (ou parte). Ausente = a equipe inteira de quem pergunta. */
  vendedora?: string;
  /**
   * So os atendimentos nesta etapa — 08/10/2026.
   *
   * Responde "quem esta SO em negociacao", que era a pergunta da gestao que
   * o agregado nao alcancava.
   */
  etapa?: string;
  /** Um dia so, `AAAA-MM-DD`, pela data de ABERTURA do atendimento. */
  dia?: string;
}) => Promise<GestaoLeituraResultado & { total?: number }>;

export type GestaoFeedbacksHandler = (input: {
  vendedora: string;
  /** Nome (ou parte) do cliente. Restringe a UM episodio. */
  cliente?: string;
  /** Janela em dias sobre a abertura do atendimento. Default 7. */
  dias?: number;
}) => Promise<GestaoLeituraResultado & { total?: number }>;

/**
 * Agendar pela gestao. Diferente do `AgendarContatoHandler` da vendedora em
 * duas coisas: aceita PARA QUEM, e pode voltar SEM TER ESCRITO NADA quando o
 * cliente e de outra carteira e ninguem decidiu o que fazer.
 *
 * O `modo` chega na SEGUNDA chamada, depois de a pessoa responder. Quem
 * relembra os outros parametros e a memoria de conversa — por isso nao ha
 * ferramenta separada de confirmacao, nem estado guardado no servidor.
 */
export type GestaoAgendarHandler = (input: {
  cliente: string;
  vendedora: string;
  quandoIso: string;
  modo?: 'OCASIONAL' | 'TRANSFERIR';
  /**
   * O QUE VAI SER, O ASSUNTO E O LUGAR — 08/12/2026.
   *
   * Entraram quando o contato marcado por aqui passou a virar linha na
   * agenda: "telefonema" e "visita" aparecem diferente para quem le, e a
   * gestao e quem sabe qual dos dois pediu. Texto livre, nao tipo fechado:
   * quem valida e o caso de uso, e o que nao casar vira TELEFONEMA.
   */
  tipo?: string;
  assunto?: string;
  lugar?: string;
}) => Promise<{ mensagem: string }>;

/**
 * UM ARQUIVO QUE A USUARIA MANDOU, PARA O MODELO LER — 08/10/2026. RF9.
 *
 * ==========================================================================
 * A PRIMEIRA COISA QUE NAO E TEXTO A CHEGAR AO MODELO NESTE PROJETO.
 *
 * Ate aqui nenhuma chamada era multimodal — nem a foto do catalogo, que pede
 * o CODIGO da peca a vendedora e trabalha so em texto. Entao isto nao e
 * "mais um campo": e a porta aceitando conteudo de outra natureza.
 *
 * MORA EM `ChatParams`, E NAO EM `MensagemAgente`, DE PROPOSITO. A mensagem e
 * PERSISTIDA na tabela `conversas` e e o que a memoria da conversa relembra;
 * alargar o `content` para bloco arrastaria persistencia e memoria junto, e
 * guardaria base64 de planilha no banco. O anexo vale para ESTA chamada:
 * viaja ao lado, cola no ultimo turno da usuaria e nao fica.
 *
 * O XLSX NAO VEM POR AQUI. O modelo le PDF e imagem nativamente, mas `.xlsx`
 * e um zip de XML — ele e convertido em TABELA antes, e entra como texto.
 * ==========================================================================
 */
export interface AnexoDaConversa {
  /** O que o modelo recebe: bloco de imagem ou bloco de documento. */
  tipo: 'imagem' | 'pdf';
  /** O arquivo em base64 — a API nao aceita URL para isto. */
  base64: string;
  /** `image/jpeg`, `image/png`, `application/pdf`. */
  mime: string;
  /**
   * O nome do arquivo, quando o WhatsApp manda. Entra como texto ao lado do
   * bloco: "Posicao de estoque.pdf" diz ao modelo o que ele esta lendo, e um
   * PDF sem nome fica indistinguivel de outro na mesma conversa.
   */
  nome?: string;
}

export interface ChatParams {
  model: string;
  system: string;
  maxTokens: number;
  mensagens: MensagemAgente[];
  /**
   * Arquivos desta chamada, colados no ULTIMO turno da usuaria — RF9.
   *
   * Nao sao persistidos e nao entram na memoria da conversa: quem manda
   * planilha pergunta sobre ela agora. Ver `AnexoDaConversa`.
   */
  anexos?: AnexoDaConversa[];
  // Quando presente, habilita a tool `registrar_demanda` no chatComFerramentas.
  registrarDemanda?: RegistrarDemandaHandler;
  // Idem para `avisar_vendedora`.
  avisarVendedora?: AvisarVendedoraHandler;
  // Idem para `consultar_agenda` — canal interno da vendedora.
  consultarAgenda?: ConsultarAgendaHandler;
  // Idem para `registrar_relato` — canal interno da vendedora.
  registrarRelato?: RegistrarRelatoHandler;
  // Idem para `consultar_vendas` e `consultar_metas`.
  consultarVendas?: ConsultarVendasHandler;
  consultarMetas?: ConsultarMetasHandler;
  /**
   * MANDAR A ULTIMA RESPOSTA EM ARQUIVO — RF36 e RF37, 21/10/2026.
   *
   * ======================================================================
   * O MODELO ESCOLHE O FORMATO E O TITULO. O DADO NAO PASSA POR ELE.
   *
   * Decisao do Lucas em 24/09, quando havia dois caminhos: ou o modelo
   * redigita a tabela dentro do arquivo — e ai a Camila tem 4 contatos e o
   * PDF sai com 3 —, ou o arquivo e montado do RESULTADO DA FERRAMENTA. Ele
   * escolheu o segundo.
   *
   * Entao este handler nao RECEBE dados: ele pega o que a ferramenta
   * anterior guardou, e devolve o arquivo pronto. `null` quando nao ha nada
   * guardado — e ai a agente diz isso, em vez de inventar um papel vazio.
   * ======================================================================
   */
  mandarRelatorio?: MandarRelatorioHandler;
  /**
   * UMA CONSULTA ACABOU DE RESPONDER — RF36 e RF37, 21/10/2026.
   *
   * ======================================================================
   * E O QUE FAZ *TODA* CONSULTA PODER VIRAR ARQUIVO.
   *
   * Pedido do Lucas: "queria que todas as consultas virassem PDF ou CSV,
   * assim elas podem pedir quando quiser".
   *
   * A alternativa era uma linha em cada uma das ~30 ferramentas. Isso nao
   * e so trabalhoso: e uma linha que a ferramenta numero 31 vai esquecer, e
   * ninguem descobre ate alguem pedir o PDF dela e ouvir "preciso consultar
   * antes".
   *
   * Aqui e o FUNIL por onde toda leitura passa — o mesmo lugar onde mora a
   * guarda de `tool_result` vazio, e pelo mesmo motivo.
   * ======================================================================
   *
   * Recebe o nome da ferramenta e O TEXTO QUE ELA PRODUZIU — que e nosso, e
   * nao do modelo. Quem escuta decide o que fazer com isso.
   */
  /**
   * O PEDIDO VAI JUNTO — 26/10/2026.
   *
   * Sem ele o ouvinte sabe QUAL ferramenta respondeu e nao sabe O QUE foi
   * perguntado: o mesmo "Itens mais vendidos" servia para agosto da Camila e
   * para hoje da loja, e o arquivo saia sem dizer de quem era.
   *
   * Vai cru, como o modelo mandou. Escrever "agosto de 2026" a partir de
   * `de`/`ate` e trabalho de quem monta o papel, e mora no modulo de
   * relatorios — este aqui nao conhece relatorio nenhum, e continua assim.
   */
  aoResponderConsulta?: (
    ferramenta: string,
    texto: string,
    pedido?: Record<string, unknown>,
  ) => void;
  // Idem para `consultar_produtos`.
  consultarProdutos?: ConsultarProdutosHandler;
  // Idem para `consultar_minha_carteira`.
  consultarCarteiraAgora?: ConsultarCarteiraAgoraHandler;
  // Idem para `meus_leads`.
  consultarMeusLeads?: ConsultarMeusLeadsHandler;
  // Idem para `atualizar_lead` — a UNICA escrita dela sobre lead.
  atualizarLead?: AtualizarLeadHandler;
  // Idem para as duas de carteira.
  clientesSemComprar?: ClientesSemComprarHandler;
  clientesPorEpoca?: ClientesPorEpocaHandler;
  gestaoEpoca?: GestaoEpocaHandler;
  gestaoVendasDetalhadas?: GestaoVendasDetalhadasHandler;
  gestaoPorEmpresa?: GestaoPorEmpresaHandler;
  gestaoPorMetal?: GestaoPorMetalHandler;
  gestaoValorDasVendas?: GestaoValorDasVendasHandler;
  gestaoConsignacoes?: GestaoConsignacoesHandler;
  gestaoDevolucoes?: GestaoDevolucoesHandler;
  gestaoPorTipo?: GestaoPorTipoHandler;
  gestaoPorPedra?: GestaoPorPedraHandler;
  gestaoQuemVendePedra?: GestaoQuemVendePedraHandler;
  /** So quem ve a loja recebe a ferramenta — o grupo nao tem versao estreita. */
  gestaoPorEmpresaDisponivel?: boolean;
  gestaoPorMetalDisponivel?: boolean;
  gestaoValorDasVendasDisponivel?: boolean;
  gestaoConsignacoesDisponivel?: boolean;
  gestaoDevolucoesDisponivel?: boolean;
  gestaoPorTipoDisponivel?: boolean;
  gestaoPorPedraDisponivel?: boolean;
  gestaoQuemVendePedraDisponivel?: boolean;
  /**
   * A AGENDA PEDE UM RECORTE CONHECIDO — 09/12/2026.
   *
   * `equipe = null` e "sem recorte", e sem recorte a leitura e a LOJA
   * INTEIRA. Para quem nao ve a loja isso nao e permissao, e cadastro
   * incompleto: um GERENTE_VENDAS sem `equipe_id` enxergaria a agenda de
   * todas. Mesma trava do faturamento (`podeQuebrar`), e o handler recusa
   * de novo por dentro.
   */
  gestaoAgendaDisponivel?: boolean;
  /**
   * A EMPRESA COMO RECORTE DAS VENDAS UMA A UMA — 26/10/2026.
   *
   * Mesma logica do `gestaoItensExigeVendedora`: decide QUAL versao do
   * `vendas_detalhadas` e declarada ao modelo. Sem `verLoja` o parametro
   * `empresa` nem aparece — e o handler recusa de novo, por dentro.
   */
  gestaoVendasPorEmpresaDisponivel?: boolean;
  /** Espelha o `gestaoItensExigeVendedora`: sem `verLoja`, o schema obriga. */
  gestaoEpocaExigeVendedora?: boolean;
  melhoresClientes?: MelhoresClientesHandler;
  // Idem para `clientes_por_fidelidade` — os Ouro, Prata e Bronze da carteira.
  clientesPorFidelidade?: ClientesPorFidelidadeHandler;
  // Idem para `minhas_pecas_por_valor` — so as vendas dela.
  minhasPecasPorValor?: MinhasPecasPorValorHandler;
  /**
   * AS QUEBRAS DA PROPRIA VENDEDORA — 17/11/2026.
   *
   * A FORMA E A MESMA DA GESTAO, e os tipos tambem: muda o recorte, nao o
   * formato. O `escopo` da resposta sai VENDEDORA, e e o que impede o
   * modelo de repassar o numero dela como se fosse da loja.
   */
  minhasVendasPorPedra?: GestaoPorPedraHandler;
  minhasVendasPorTipo?: GestaoPorTipoHandler;
  minhasVendasPorMetal?: GestaoPorMetalHandler;
  // Idem para `agendar_contato` — a unica que escreve.
  agendarContato?: AgendarContatoHandler;
  // Canal da GESTAO. Nunca convivem com os de cima: quem monta os handlers e o
  // use case, e cada canal monta so o seu conjunto.
  gestaoAgenda?: GestaoAgendaHandler;
  gestaoVendas?: GestaoVendasHandler;
  gestaoMetas?: GestaoMetasHandler;
  gestaoPorFamilia?: GestaoPorFamiliaHandler;
  guardarCombinado?: GuardarCombinadoHandler;
  listarCombinados?: ListarCombinadosHandler;
  esquecerCombinado?: EsquecerCombinadoHandler;
  // Os lembretes pessoais — do SOLICITANTE, e de mais ninguem.
  guardarLembrete?: GuardarLembreteHandler;
  meusLembretes?: MeusLembretesHandler;
  remarcarLembrete?: RemarcarLembreteHandler;
  cancelarLembrete?: CancelarLembreteHandler;
  // A agenda: remarcar e cancelar o que ELA marcou. O dono entra por closure
  // no servico, como nos lembretes — nao ha campo "de quem".
  remarcarCompromisso?: RemarcarCompromissoHandler;
  cancelarCompromisso?: CancelarCompromissoHandler;
  gestaoPanorama?: GestaoPanoramaHandler;
  gestaoItens?: GestaoItensHandler;
  /**
   * Declara a versao ESTREITA do `itens_mais_vendidos`, em que `vendedora` e
   * obrigatoria — para quem gerencia as vendedoras e nao ve o faturamento da
   * loja (sem `analytics:read`).
   *
   * Vem junto com os handlers, do `FerramentasGestaoService.montar`, e nao de
   * um parametro proprio de quem chama: assim nenhuma porta pode montar as
   * ferramentas e esquecer de dizer qual escopo e.
   */
  gestaoItensExigeVendedora?: boolean;
  gestaoProdutos?: GestaoProdutosHandler;
  gestaoCarteiraDoCliente?: GestaoCarteiraDoClienteHandler;
  gestaoEncaminharLead?: GestaoEncaminharLeadHandler;
  gestaoVendedoras?: GestaoVendedorasHandler;
  gestaoLeads?: GestaoLeadsHandler;
  gestaoCarteira?: GestaoCarteiraHandler;
  gestaoMelhores?: GestaoMelhoresHandler;
  // Idem para `compras_por_ano`: o que cada cliente comprou em cada ano.
  gestaoClientesPorAno?: GestaoClientesPorAnoHandler;
  // Idem para `clientes_por_fidelidade` da gestao: a loja, ou uma vendedora.
  gestaoFidelidade?: GestaoFidelidadeHandler;
  // Idem para `pecas_por_valor` da gestao: a loja, ou uma vendedora.
  gestaoPecasPorValor?: GestaoPecasPorValorHandler;
  // Idem para `atribuir_vendedora_ao_cliente` — a escrita de carteira.
  gestaoAtribuirVendedora?: GestaoAtribuirVendedoraHandler;
  // Idem para `criar_catalogo` — so existe com `catalogo:write`.
  gestaoCriarCatalogo?: GestaoCriarCatalogoHandler;
  /**
   * O recado da gestao para a equipe — 30/11/2026.
   *
   * Os tres vem do `RecadoDaGestaoService.handlers`, que devolve `{}` sem
   * `usuarioId`: a ferramenta nao e declarada, em vez de ser declarada e
   * recusar.
   */
  prepararAviso?: PrepararAvisoHandler;
  enviarAviso?: EnviarAvisoHandler;
  consultarAvisos?: ConsultarAvisosHandler;
  // RF38 — o plano de vendas de uma vendedora, pedido pela gestao.
  gestaoEstrategia?: GestaoEstrategiaHandler;
  // RF38 — a versao do canal dela, sem parametro nenhum.
  estrategiaDeVendas?: EstrategiaDeVendasHandler;
  // RF47 — o catalogo em PDF, uma foto por pagina.
  gestaoPdfDoCatalogo?: PdfDoCatalogoHandler;
  // RF47 — mudar o nome do catalogo e tirar peca, pela conversa.
  gestaoAjustarCatalogo?: GestaoAjustarCatalogoHandler;
  gestaoAgendar?: GestaoAgendarHandler;
  gestaoFeedbacks?: GestaoFeedbacksHandler;
  gestaoDiaDaVendedora?: GestaoDiaDaVendedoraHandler;
  gestaoConversasAgora?: GestaoConversasAgoraHandler;
  gestaoFunil?: GestaoFunilHandler;
  gestaoPanoramaLeads?: GestaoPanoramaLeadsHandler;
  gestaoMetricas?: GestaoMetricasHandler;
  gestaoRankings?: GestaoRankingsHandler;
  gestaoTom?: GestaoTomHandler;
  gestaoCompararAnos?: GestaoCompararAnosHandler;
  gestaoCompararAnterior?: GestaoCompararAnteriorHandler;
  /**
   * Habilita `gerar_grafico`. Default true, que preserva o painel.
   *
   * O canal de WhatsApp passa `false`: nao ha onde renderizar grafico numa
   * conversa, e oferecer a ferramenta so convida o modelo a tentar.
   */
  graficos?: boolean;
}

export interface ChatResultado {
  texto: string;
  tokens: number;
}

/** O que o `mandar_relatorio` devolve, pronto para o gateway enviar. */
export interface ArquivoDoAgenteLlm {
  conteudo: Buffer;
  mime: string;
  nome: string;
  legenda: string;
}

/**
 * O CATALOGO EM PDF, PELA CONVERSA — RF47, 22/10/2026.
 *
 * Devolve o arquivo E a frase: o arquivo viaja por fora do dialogo, como o
 * relatorio e as fotos; a frase diz quantas paginas foram e o que ficou de
 * fora, porque PDF cortado em silencio e pior que PDF grande.
 *
 * Arquivo `null` quando nao deu — catalogo nao achado, nenhuma foto —, e ai a
 * mensagem explica. PDF vazio parece resposta.
 */
export type PdfDoCatalogoHandler = (input: {
  catalogo: string;
  capa?: string;
  /** O que vai ESCRITO na capa. Ausente, vale o nome do catalogo. */
  textoCapa?: string;
}) => Promise<{ arquivo: ArquivoDoAgenteLlm | null; mensagem: string }>;

/**
 * O TERCEIRO DESTINO: A PROPRIA CONVERSA — 28/10/2026.
 *
 * ========================================================================
 * *"Se nao tiver [quantidade] deve vir tudo de uma vez no WhatsApp."*
 * — Lucas, 27/10/2026.
 *
 * `LISTA` manda a lista inteira em MENSAGENS, escritas pelo nosso codigo e
 * nao pelo modelo. O motivo esta medido em `MontarMensagensUseCase`: as
 * 1.412 vendas desde 2023 reescritas por ele custariam 73 mil tokens de
 * saida, vinte minutos e US$ 1,83 — e ele PERDE LINHAS ao recopiar.
 *
 * As tres saidas leem da MESMA tabela guardada. O modelo escolhe por onde
 * a lista sai, e nunca o que vai dentro dela.
 * ========================================================================
 */
export type MandarRelatorioHandler = (p: {
  formato: 'PDF' | 'PLANILHA' | 'LISTA';
}) => Promise<RelatorioEntregue | null>;

/**
 * O que o canal tem de entregar: um arquivo, ou a lista em mensagens.
 *
 * NUNCA OS DOIS: quem pediu "manda a lista" nao quer tambem um anexo, e
 * quem pediu o PDF nao quer mil linhas na tela antes dele.
 */
/**
 * A LISTA INTEIRA, EM MENSAGENS PRONTAS — 28/10/2026.
 *
 * Viaja por FORA do dialogo, como o grafico, as fotos e o arquivo: o
 * modelo nao escreve nenhuma destas linhas e nao as ve voltar. Ele escreve
 * a frase que as apresenta, e o envio e nosso.
 */
export interface ListaEmMensagensLlm {
  /** Prontas para o envio, na ordem. */
  mensagens: string[];
  /** Quantas linhas foram escritas. */
  linhas: number;
  /** Quantas existem. Igual a `linhas` quando a lista saiu inteira. */
  total: number;
}

export type RelatorioEntregue =
  | { tipo: 'ARQUIVO'; arquivo: ArquivoDoAgenteLlm }
  | ({ tipo: 'LISTA' } & ListaEmMensagensLlm);

export interface ChatComFerramentasResultado extends ChatResultado {
  /**
   * A LISTA INTEIRA EM MENSAGENS, quando ela pediu por aqui — 28/10/2026.
   *
   * Mutuamente exclusiva com `arquivo` por construcao: ver
   * `RelatorioEntregue`. Quem pediu a lista nao recebe tambem um anexo.
   */
  lista?: ListaEmMensagensLlm;
  grafico?: GraficoDinamico;
  /**
   * As fotos das pecas que a busca encontrou, JA BAIXADAS — 07/10/2026.
   *
   * Mesmo desenho do `grafico`: a ferramenta produz um artefato que nao cabe
   * no texto, e ele viaja por fora do dialogo ate quem sabe envia-lo.
   *
   * Vem com bytes, e nao com URL: a origem e HTTP e o envio exige base64 —
   * e, mais importante, metade das URLs responde 404. Quem baixou ja sabe
   * quais existem; mandar a URL adiante empurraria essa descoberta para
   * depois da resposta.
   */
  fotos?: FotoDeProdutoLlm[];
  /**
   * O ARQUIVO PEDIDO, JA RENDERIZADO — RF36 e RF37, 21/10/2026.
   *
   * Mesmo desenho do `grafico` e das `fotos`: a ferramenta produz um
   * artefato que nao cabe no texto, e ele viaja por fora do dialogo ate quem
   * sabe envia-lo. Vai DEPOIS do texto, como as fotos.
   */
  arquivo?: ArquivoDoAgenteLlm;
  /**
   * POR QUE A RESPOSTA VEIO SEM TEXTO — 09/10/2026.
   *
   * ==========================================================================
   * TEXTO VAZIO VIRAVA SILENCIO, E SILENCIO NAO E RESPOSTA.
   *
   * O webhook trata `!resposta` como "nao ha o que responder" — regra certa
   * para audio vazio no canal do cliente. No canal interno ela e outra coisa:
   * a pessoa perguntou, a agente mostrou "digitando...", e nao chegou nada.
   *
   * Aconteceu em producao em 09/10. A gestora perguntou "quem tem leads
   * hoje", a agente explicou o recorte e perguntou "geral, ou de uma
   * vendedora?", ela respondeu "geral" — e entao o silencio.
   *
   * O cliente JA LOGAVA o motivo desde 29/09 ("resposta sem texto:
   * stop_reason=..."), mas o log fica no servidor e quem perguntou fica sem
   * nada. Agora o motivo sobe junto, e o canal decide o que dizer.
   * ==========================================================================
   *
   * Ausente quando ha texto. `max_tokens` e o caso esperado: o teto cortou a
   * resposta antes de o modelo escrever a primeira palavra.
   *
   * `ferramenta_em_texto` NAO E UM VAZIO DE VERDADE — 19/12/2026. O modelo
   * escreveu, e escreveu bastante: escreveu a CHAMADA da ferramenta em vez de
   * executa-la. O texto existe e foi DESCARTADO de proposito, porque nao pode
   * sair para ninguem. Ver `ferramenta-escrita-em-texto.ts`.
   */
  semTexto?: 'max_tokens' | 'refusal' | 'outro' | 'ferramenta_em_texto';
}


/**
 * AS PECAS VENDIDAS NUMA FAIXA DE VALOR — 13/10/2026.
 *
 * ==========================================================================
 * "QUANTAS PECAS ACIMA DE 100 MIL FORAM VENDIDAS EM 2025?"
 *
 * A Anastasia respondeu que nao conseguia, e estava certa: havia total,
 * ranking e as vendas por cliente ou vendedora, e nenhum corte por FAIXA DE
 * VALOR no historico. O filtro de preco so existia no catalogo — o estoque
 * de hoje, que e outra pergunta.
 * ==========================================================================
 *
 * A FAIXA E DO VALOR DA PECA, e nao do documento: um documento de 120 mil
 * com duas pecas de 60 nao tem nenhuma peca acima de 100 mil.
 *
 * O PERIODO VEM EM DATAS, que o modelo converte — "2025", "agosto de 2024",
 * "primeiro trimestre" viram `de` e `ate`. E o mesmo caminho das outras
 * ferramentas, e por isso trimestre e semestre nao precisam de campo proprio.
 */
export interface PecasPorValorLlmResultado {
  /** Soma de quantidade, e nao de linhas. */
  pecas: number;
  valor: number;
  /**
   * Quantas pecas da mesma faixa voltaram no periodo.
   *
   * NAO foi descontado de `pecas`: a contagem de venda nao abate, pela
   * convencao do `receitaLiquida`. Vai ao modelo para a resposta poder dizer
   * — sao 3 das 59 em 2025, e omitir isso seria esconder.
   */
  devolvidas: number;
  /** Uma linha por vendedora, da que mais vendeu para a que menos. */
  porVendedora: string[];
  /** As maiores da faixa, ja formatadas. */
  linhas: string[];
  totalDeLinhas: number;
  deslocamento: number;
  /** O recorte em palavras, para a resposta dizer o que foi medido. */
  recorte: string;
  /** A faixa nao ficou de pe — sem valor nenhum, ou invertida. */
  faixaInvalida?: boolean;
}

/** Da VENDEDORA: so as vendas dela, sem parametro de escopo. */
export type MinhasPecasPorValorHandler = (input: {
  valorMinimo?: number;
  valorMaximo?: number;
  de?: string;
  ate?: string;
  aPartirDe?: number;
  /**
   * QUANTAS ela pediu. Omitido, a lista inteira — 28/10/2026.
   *
   * Medido: uma faixa ampla em 2026 tem 582 pecas, e a conversa mostrava
   * dez. Com numero, o corte entra na CONSULTA, para o PDF seguinte levar o
   * que ela pediu.
   */
  quantas?: number;
}) => Promise<PecasPorValorLlmResultado>;

/** Da GESTAO: a loja, ou uma vendedora quando ela disser o nome. */
export type GestaoPecasPorValorHandler = (input: {
  valorMinimo?: number;
  valorMaximo?: number;
  de?: string;
  ate?: string;
  vendedora?: string;
  aPartirDe?: number;
  /**
   * QUANTAS ela pediu. Omitido, a lista inteira — 28/10/2026.
   *
   * Medido: uma faixa ampla em 2026 tem 582 pecas, e a conversa mostrava
   * dez. Com numero, o corte entra na CONSULTA, para o PDF seguinte levar o
   * que ela pediu.
   */
  quantas?: number;
}) => Promise<
  PecasPorValorLlmResultado & {
    status?: string;
    nomes?: string[];
    vendedora?: string;
  }
>;

/** Uma foto pronta para enviar, com a legenda que acompanha a peca. */
export interface FotoDeProdutoLlm {
  codigo: string;
  legenda: string;
  conteudo: Buffer;
  mime: string;
}

// Porta que abstrai o provedor de LLM (implementada via @anthropic-ai/sdk na
// infraestrutura). Mantem o dominio/aplicacao livre de tipos do SDK.
export interface ILlmClient {
  chat(params: ChatParams): Promise<ChatResultado>;
  // Variante que habilita a ferramenta gerar_grafico e resolve o ciclo
  // tool_use -> tool_result -> continuacao internamente.
  chatComFerramentas(params: ChatParams): Promise<ChatComFerramentasResultado>;
}
