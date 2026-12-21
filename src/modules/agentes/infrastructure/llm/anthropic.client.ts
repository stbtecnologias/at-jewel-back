import Anthropic from '@anthropic-ai/sdk';
import { moeda } from '../../../../shared/formato/moeda';
import {
  COBRANCA_DA_PROMESSA,
  ehPromessaSemDado,
} from '../../domain/promessa-sem-consulta';
import {
  COBRANCA_DA_CHAMADA_ESCRITA,
  pareceChamadaDeFerramenta,
} from '../../domain/ferramenta-escrita-em-texto';
import { Injectable, Logger } from '@nestjs/common';
import {
  CATEGORIAS,
  categoriaEmPalavras,
} from '../../../../shared/catalogo/categorias';
import { faixaEmPalavras } from '../../../../shared/catalogo/faixa-de-preco';
import {
  NIVEIS_DE_FIDELIDADE,
  nivelEmPalavras,
} from '../../../../shared/clientes/fidelidade';
import { siglasEmTexto } from '../../../../shared/catalogo/sinonimos';
import { ConfigService } from '@nestjs/config';
import type {
  ArquivoDoAgenteLlm,
  ChatComFerramentasResultado,
  ListaEmMensagensLlm,
  RelatorioEntregue,
  ChatParams,
  GestaoLeituraResultado,
  ChatResultado,
  FidelidadeLlmResultado,
  PecasPorValorLlmResultado,
  FotoDeProdutoLlm,
  GraficoDinamico,
  ILlmClient,
  PeriodoAgendaLlm,
  StatusLeadLlm,
  PeriodoVendasLlm,
} from '../../domain/ports/llm-client.port';

// Ferramenta de geracao de grafico (Anthropic tool-use). Vive aqui porque o
// schema e especifico do SDK; o dominio so conhece GraficoDinamico.
const CHART_TOOL: Anthropic.Tool = {
  name: 'gerar_grafico',
  description:
    'Gera um gráfico interativo exibido no painel de Analytics. Use quando dados ficam mais claros com visualização — comparações, tendências, distribuições.',
  input_schema: {
    type: 'object',
    properties: {
      tipo: {
        type: 'string',
        enum: ['bar', 'line', 'pie', 'composed'],
        description:
          'bar = barras; line = linha; pie = pizza; composed = barras + linha',
      },
      titulo: { type: 'string', description: 'Título descritivo do gráfico' },
      dados: {
        type: 'array',
        items: { type: 'object' },
        description: 'Array de objetos — cada objeto é um ponto no gráfico',
      },
      chave_x: { type: 'string', description: 'Propriedade que vai no eixo X' },
      chaves_y: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            chave: { type: 'string' },
            cor: { type: 'string', description: 'Cor hex, ex: #f59e0b' },
            rotulo: { type: 'string' },
          },
          required: ['chave', 'cor', 'rotulo'],
        },
        description: 'Uma ou mais séries de dados para o eixo Y',
      },
    },
    required: ['tipo', 'titulo', 'dados', 'chave_x', 'chaves_y'],
  },
};

interface ChartToolInput {
  tipo: GraficoDinamico['type'];
  titulo: string;
  dados: Array<Record<string, unknown>>;
  chave_x: string;
  chaves_y: { chave: string; cor: string; rotulo: string }[];
}

// Ferramenta de registro de demanda (RF-24). So e enviada ao modelo quando a
// aplicacao fornece um handler (ChatParams.registrarDemanda) — a persona da
// Anastasia no painel. O efeito colateral (gravar a demanda) roda no handler.
const DEMANDA_TOOL: Anthropic.Tool = {
  name: 'registrar_demanda',
  description:
    'Registra uma solicitação (demanda) da usuária para a equipe técnica quando você não consegue resolver na conversa ou quando a usuária pedir explicitamente para registrar. Use para pedidos de relatório novo, ajuste no sistema, dúvida técnica ou outro. Não use para responder algo que você mesma já consegue resolver.',
  input_schema: {
    type: 'object',
    properties: {
      tipo: {
        type: 'string',
        enum: ['RELATORIO', 'AJUSTE', 'DUVIDA', 'OUTRO'],
        description:
          'RELATORIO = pedido de relatório/visão nova; AJUSTE = ajuste ou correção no sistema; DUVIDA = dúvida operacional; OUTRO = não se encaixa',
      },
      descricao: {
        type: 'string',
        description:
          'Descrição objetiva do que a usuária precisa, em uma ou duas frases. Sem dados pessoais de clientes.',
      },
    },
    required: ['tipo', 'descricao'],
  },
};

const AGENDA_TOOL: Anthropic.Tool = {
  name: 'consultar_agenda',
  description:
    'Consulta os compromissos JA AGENDADOS de quem esta falando com voce. Use quando ela perguntar sobre a agenda dela — "como esta minha agenda hoje", "tenho algum contato amanha", "o que tenho essa semana". Devolve a lista com o tipo de cada um (visita, telefonema, reuniao, entrega, feira), o horario, com quem e — cliente, lead, fornecedor, um nome sem cadastro ou ninguem —, o lugar e o assunto quando houver. Nao e so sobre FALAR com gente: visita e feira estao nela. Voce NAO escolhe de quem e a agenda: esta aqui e sempre a de quem esta na conversa, resolvida pelo telefone. A agenda de OUTRA pessoa sai por "agenda_de_vendedora" — se essa ferramenta estiver na sua caixa, use-a; se nao estiver, voce so enxerga a desta conversa, e e isso que voce responde.',
  input_schema: {
    type: 'object',
    properties: {
      periodo: {
        type: 'string',
        enum: ['HOJE', 'AMANHA', 'SEMANA'],
        description:
          'HOJE = o que ainda vem hoje; AMANHA = o dia seguinte inteiro; SEMANA = os proximos sete dias. Na duvida, use HOJE.',
      },
    },
    required: ['periodo'],
  },
};

/**
 * O PERIODO LIVRE, nas tres ferramentas de venda — 28/09/2026.
 *
 * ==========================================================================
 * NASCEU DE UMA RECUSA QUE NAO DEVIA EXISTIR.
 *
 * O Lucas perguntou "o que a Camila mais vendeu nos ultimos 6 meses" e a
 * Anastasia respondeu que "nao da para escolher exatamente seis meses — as
 * opcoes sao hoje, ontem, semana, mes ou ano".
 *
 * Era limitacao NOSSA, numa pergunta que o banco responde sem esforco: os
 * metodos `resumoEntre`, `itensEntre` e `rankingEntre` existiam desde 25/09 e
 * ninguem os chamava. A ferramenta so sabia falar o enum.
 *
 * O ENUM FICA, e nao e redundancia: `MES` e `ANO` sao os do CALENDARIO, que e
 * o que se compara com a meta. O modelo calculando "o mes" chutaria trinta
 * dias para tras e daria um numero que nao bate com nada que a gestao segue.
 *
 * DUPLICADO NAS TRES de proposito — a descricao de `periodo` e diferente em
 * cada uma (enums diferentes, padroes diferentes), entao so este par e comum.
 *
 * UM PERIODO POR CHAMADA — 02/10/2026.
 *
 * "Quantos pingentes foram vendidos em agosto e setembro?" teve duas
 * respostas certas e diferentes na mesma tarde: as 15h52 ela consultou mes a
 * mes ("2 em agosto, 7 em setembro") e as 16h01 consultou 01/08 a 30/09 de
 * uma vez ("9 no total, 8 da Camila"). Os numeros batem — 2 + 6 = 8 —, mas a
 * segunda apaga o que a pergunta procurava: a Camila TRIPLICOU de um mes para
 * o outro, e isso nao esta em lugar nenhum do "8".
 *
 * A instrucao mora aqui, e nao na ferramenta de familia onde o sintoma
 * apareceu, porque o par `de`/`ate` e o mesmo em doze ferramentas e a escolha
 * de recorte e a mesma em todas.
 * ==========================================================================
 */
const DATAS_LIVRES = {
  de: {
    type: 'string' as const,
    description:
      'Inicio do periodo, AAAA-MM-DD. Use com `ate` quando o recorte pedido nao couber no `periodo`: "ultimos 6 meses", "de janeiro a marco", "agosto", "do dia 10 ate hoje". VOCE calcula as datas a partir da data de hoje, que esta no inicio desta conversa. SE A PERGUNTA CITAR MAIS DE UM PERIODO ("agosto e setembro", "2024 e 2025"), CHAME A FERRAMENTA UMA VEZ POR PERIODO e responda um de cada vez, em vez de abrir uma janela unica que vai de um ate o outro: a janela unica devolve a SOMA, e a soma apaga a comparacao que a pergunta pediu. AS DUAS CHAMADAS ENTRAM NO MESMO ARQUIVO: pedindo PDF ou planilha depois, o documento sai com os dois periodos juntos — nunca diga que so da para exportar um deles, nem mande ninguem ao painel por causa disso.',
  },
  ate: {
    type: 'string' as const,
    description:
      'Fim do periodo, AAAA-MM-DD, e ele CONTA INTEIRO. So vale junto com `de` — mandando um so, ele e ignorado. Com os dois preenchidos, o `periodo` nao e usado.',
  },
};

/**
 * A ORDEM DE COPIAR O VALOR — 18/11/2026.
 *
 * ==========================================================================
 * ELA REESCREVEU UM NUMERO QUE RECEBEU PRONTO. Producao, 15:17:
 *
 *   a frase dela:       "3 devolucoes em novembro, somando R$ 31.566,00"
 *   a tabela, embaixo:  "Total | -R$ 32.966,00"
 *
 * Uma mensagem, dois valores. A tabela e escrita pelo nosso codigo; a frase,
 * por ela. As tres devolucoes de novembro somam R$ 32.966,00 — medidas na
 * copia documento por documento —, e e o que a ferramenta devolveu.
 *
 * Ela acertou tudo o que consertamos naquele dia: chamou a ferramenta de
 * "quantas", nao imprimiu tabela para quem pediu um numero, acertou
 * documentos e pecas. E corrompeu o valor.
 *
 * O REMEDIO E O QUE JA FUNCIONOU COM O PERIODO. "Repasse como veio" e brando
 * e nao segurou; a ordem NOMEADA segurou — ver o fim do
 * `textoDaLeituraDeGestao`, que mandou dizer o periodo "com essas palavras" e
 * acabou com o "ultimos 30 dias".
 *
 * NAO E O CONSERTO DEFINITIVO. Enquanto o numero falado passar pelo modelo,
 * isto e remendo: o conserto e o numero sair do nosso codigo, como a lista de
 * 27/10 ja faz.
 * ==========================================================================
 */
export const COPIE_OS_VALORES =
  ' E COPIE OS VALORES EXATAMENTE COMO ESTAO ACIMA, digito por digito: nao refaca a conta, nao arredonde e nao some as linhas de novo — o valor ja vem somado. Se um numero que voce escrever nao for identico ao de cima, O DE CIMA E O CERTO.';

const VENDAS_TOOL: Anthropic.Tool = {
  name: 'consultar_vendas',
  description:
    'Consulta quantas vendas ELA fez e quanto faturou num periodo. Use quando ela perguntar sobre o proprio desempenho — "quantas vendas eu fiz hoje", "como foi minha semana", "quanto vendi no mes", "e no ano?". Sao sempre as vendas DELA: voce nao escolhe de quem, o sistema resolve pelo telefone de quem esta falando.',
  input_schema: {
    type: 'object',
    properties: {
      periodo: {
        type: 'string',
        // ONTEM e ANO entraram em 28/09/2026 — o use case sempre respondeu os
        // cinco, e so a ferramenta era estreita.
        enum: ['HOJE', 'ONTEM', 'SEMANA', 'MES', 'ANO'],
        description:
          // A DESCRICAO ANTIGA MENTIA: dizia "MES = os ultimos trinta dias", e
          // a janela sempre foi do dia 1. A agente repetia isso na resposta
          // ("nos ultimos trinta dias voce nao fechou nenhuma venda") enquanto
          // o numero era do mes do calendario.
          'HOJE = desde a meia-noite; ONTEM = o dia anterior inteiro; SEMANA = os ultimos sete dias; MES = do dia 1 ate agora; ANO = de 1o de janeiro ate agora. MES e ANO sao os do CALENDARIO, nao janelas moveis.',
      },
      ...DATAS_LIVRES,
    },
    required: [],
  },
};

const METAS_TOOL: Anthropic.Tool = {
  name: 'consultar_metas',
  description:
    'Consulta as metas DELA: qual o alvo, quanto ja realizou, quanto falta e se ja bateu. Use quando ela perguntar sobre meta — "bati minha meta?", "quanto falta pra minha meta", "quais metas eu tenho". Nao precisa passar nada.',
  input_schema: { type: 'object', properties: {} },
};

const PRODUTOS_TOOL: Anthropic.Tool = {
  name: 'consultar_produtos',
  description:
    'Procura pecas no catalogo e devolve descricao, preco de venda e SE A PECA ESTA DISPONIVEL (disponivel/indisponivel). Pode ser chamada SEM termo de busca, so com os recortes — e assim que se monta uma tabela por faixa de preco. POR PADRAO SO TRAZ O QUE TEM EM ESTOQUE — e o que ela pode oferecer ao cliente hoje. NAO ha quantidade: se perguntarem quantas tem, diga que voce ve apenas se a peca esta disponivel. Use quando ela perguntar sobre produto — "quanto custa o brinco de esmeralda", "tem alianca de ouro 18k", "quantos pingentes de zirconia temos". O despacho traz uma AMOSTRA de dez pecas e diz quantas existem no total. A LISTA SAI PELO SISTEMA, EM DOIS BLOCOS, logo depois da sua resposta: primeiro as pecas SEM foto em texto, depois UMA IMAGEM POR PECA com foto, com a legenda pronta. NAO LISTE AS PECAS NA SUA RESPOSTA. Nao numere, nao enumere, nao escreva "1. AN24084 — R$ 1.500": a lista vem logo depois com as mesmas pecas, e repetir entrega tudo DUAS vezes. Diga so o resumo — quantas sao, quantas na lista e quantas com foto — e para. E NAO OFERECA CONTINUACAO: nao existe pagina seguinte, a lista sai inteira. Nao pergunte se ela quer o resto, e nunca mande ela ao painel. Voce nao tem acesso a custo nem margem: se ela perguntar isso, diga que nao consegue ver.',
  input_schema: {
    type: 'object',
    properties: {
      busca: {
        type: 'string',
        description:
          'O que procurar, nas palavras dela: nome da peca, categoria, familia, colecao, pedra, cor ou codigo do ERP da peca — que a equipe chama de REFERENCIA. Ex.: "esmeralda", "alianca ouro 18k", "SEED-P0002".' +
          'Se ela citar um CODIGO, mande SO o codigo neste campo — nao repita a frase dela em volta. E ELA VAI CHAMAR DE REFERENCIA, ou de "ref": "qual a referencia desse produto", "me manda a referencia BR26497", "o CO24022" sao a mesma coisa, e o que vai neste campo e so o codigo/a referencia.' +
          'AS SIGLAS DO CATALOGO SAO TERMO VALIDO, e sao o jeito que a equipe fala: OB e ouro branco, OA ouro amarelo, DTS e DMT sao diamante, ESM esmeralda. Se ela escrever uma sigla, MANDE A SIGLA neste campo e NAO pergunte o que significa — a busca entende. Sigla NAO e codigo do ERP. As que o catalogo conhece: ' +
          siglasEmTexto() +
          '. ' +
          'OMITA este campo quando a pergunta nao tiver termo — "uma tabela de pecas ate 20 mil", "o que temos em estoque", "as mais caras". NAO invente palavra generica como "peca" ou "joia": isso nao casa com nada e devolve lista vazia.',
      },
      incluir_sem_estoque: {
        type: 'boolean',
        description:
          'SO quando ela pedir o que NAO esta disponivel: "tem alguma sem estoque", "me mostra as indisponiveis tambem", "e as que acabaram". NAO mande nas demais perguntas — sem este campo a busca ja traz so o que a loja tem para vender. Codigo exato ("An24084") sempre acha a peca, com estoque ou sem, e nao precisa deste campo.',
      },
      categoria: {
        type: 'string',
        enum: [...CATEGORIAS, 'TODAS'],
        description:
          'O PADRAO E JOIA (JEWEL): nao mande nada em pergunta comum de peca. Mande HOME quando a pergunta for de DECORACAO — vaso, copo, bandeja, bowl, cinzeiro, abajur, castical, porta-joia. Mande a categoria que ela citar quando citar uma. Mande TODAS quando ela quiser ver tudo junto ("de qualquer categoria", "me mostra tudo"). Codigo exato acha a peca em qualquer categoria e nao precisa deste campo.',
      },
      preco_de: {
        type: 'number',
        description:
          'Piso de preco em reais. "acima de 10 mil" -> 10000. Omita quando ela nao citar piso.',
      },
      preco_ate: {
        type: 'number',
        description:
          'Teto de preco em reais, e vale QUALQUER valor que ela disser: "ate 20 mil" -> 20000, "ate 75.985,25" -> 75985.25. Use sempre que ela citar um limite de preco. Com faixa, a lista vem do mais barato para o mais caro.',
      },
      a_partir_de: {
        type: 'integer',
        description:
          'QUASE NUNCA. A lista inteira sai sozinha, entao nao ha pagina seguinte para pedir: omita este campo. Mande um numero SO se ela disser explicitamente de onde quer comecar ("a partir da 50a").',
      },
      com_foto: {
        type: 'boolean',
        description:
          'A FOTO VAI JUNTO POR PADRAO — nao mande este campo em pergunta comum. Mande false SO quando ela pedir sem foto: "so o texto", "sem as fotos", "nao precisa de imagem". ATENCAO: a maioria das pecas NAO tem foto cadastrada, entao a resposta da ferramenta diz quantas foram de verdade — fale desse numero, nao prometa foto de peca que nao tem.',
      },
      so_com_foto: {
        type: 'boolean',
        description:
          'SO AS PECAS QUE TEM FOTO. Mande true quando ela pedir a lista FILTRADA por isso: "as que tiverem foto", "so as que tem imagem", "monta a tabela com as que tem foto". E diferente de com_foto: aquele diz se a imagem acompanha; este MUDA A LISTA, deixando de fora as pecas sem foto. A conferencia e feita peca a peca na hora, entao a resposta demora alguns segundos a mais.',
      },
    },
    // BUSCA DEIXOU DE SER OBRIGATORIA EM 07/10/2026. "Me monta uma tabela de
    // pecas ate 20 mil" nao tem termo nenhum: o modelo era obrigado a
    // inventar um ("pecas", "joia"), que nao casa com campo nenhum, e a
    // consulta voltava vazia. O recorte sozinho — preco, categoria, estoque —
    // ja e uma pergunta legitima.
    required: [],
  },
};

/**
 * O MESMO NOME, OUTRO CONTEUDO — e os dois nunca convivem.
 *
 * A vendedora ve disponivel/indisponivel; a gestao ve a quantidade. Sao dois
 * handlers diferentes e dois canais diferentes, entao so um deles e
 * registrado por chamada. O registro abaixo confere isso explicitamente.
 */
const GESTAO_PRODUTOS_TOOL: Anthropic.Tool = {
  name: 'consultar_produtos',
  description:
    'Procura pecas no catalogo e devolve descricao, preco de venda e QUANTIDADE em estoque. Pode ser chamada SEM termo de busca, so com os recortes — e assim que se monta uma tabela por faixa de preco. POR PADRAO SO TRAZ O QUE TEM EM ESTOQUE. Use quando perguntarem sobre produto — "quanto custa o brinco de esmeralda", "quantos aneis de diamante temos", "tem o CO25413". A LISTA SAI PELO SISTEMA, EM DOIS BLOCOS, logo depois da sua resposta: primeiro as pecas SEM foto em texto, depois UMA IMAGEM POR PECA com foto, com a legenda pronta. NAO LISTE AS PECAS NA SUA RESPOSTA. Nao numere, nao enumere, nao escreva "1. AN24084 — R$ 1.500": a lista vem logo depois com as mesmas pecas, e repetir entrega tudo DUAS vezes. Diga so o resumo — quantas sao, quantas na lista e quantas com foto — e para. E NAO OFERECA CONTINUACAO: nao existe pagina seguinte, a lista sai inteira. Nao pergunte se ela quer o resto, e nunca mande ela ao painel.',
  input_schema: {
    type: 'object',
    properties: {
      busca: {
        type: 'string',
        description:
          'O que procurar: nome da peca, categoria, familia, colecao, pedra, cor ou codigo do ERP da peca — que a equipe chama de REFERENCIA.' +
          'Se ela citar um CODIGO, mande SO o codigo neste campo — nao repita a frase dela em volta. E ELA VAI CHAMAR DE REFERENCIA, ou de "ref": "qual a referencia desse produto", "me manda a referencia BR26497", "o CO24022" sao a mesma coisa, e o que vai neste campo e so o codigo/a referencia.' +
          'AS SIGLAS DO CATALOGO SAO TERMO VALIDO, e sao o jeito que a equipe fala: OB e ouro branco, OA ouro amarelo, DTS e DMT sao diamante, ESM esmeralda. Se ela escrever uma sigla, MANDE A SIGLA neste campo e NAO pergunte o que significa — a busca entende. Sigla NAO e codigo do ERP. As que o catalogo conhece: ' +
          siglasEmTexto() +
          '. ' +
          'OMITA este campo quando a pergunta nao tiver termo — "uma tabela de pecas ate 20 mil", "o que temos em estoque", "as mais caras". NAO invente palavra generica como "peca" ou "joia": isso nao casa com nada e devolve lista vazia.',
      },
      incluir_sem_estoque: {
        type: 'boolean',
        description:
          'SO quando perguntarem pelo que NAO esta disponivel: "tem alguma sem estoque", "me mostra as indisponiveis tambem", "quais pecas zeraram". NAO mande nas demais perguntas — sem este campo a busca ja traz so o que tem estoque. Codigo exato ("An24084") sempre acha a peca, com estoque ou sem, e nao precisa deste campo.',
      },
      categoria: {
        type: 'string',
        enum: [...CATEGORIAS, 'TODAS'],
        description:
          'O PADRAO E JOIA (JEWEL): nao mande nada em pergunta comum de peca. Mande HOME quando a pergunta for de DECORACAO — vaso, copo, bandeja, bowl, cinzeiro, abajur, castical, porta-joia. Mande a categoria que ela citar quando citar uma. Mande TODAS quando ela quiser ver tudo junto ("de qualquer categoria", "me mostra tudo"). Codigo exato acha a peca em qualquer categoria e nao precisa deste campo.',
      },
      preco_de: {
        type: 'number',
        description:
          'Piso de preco em reais. "acima de 10 mil" -> 10000. Omita quando ela nao citar piso.',
      },
      preco_ate: {
        type: 'number',
        description:
          'Teto de preco em reais, e vale QUALQUER valor que ela disser: "ate 20 mil" -> 20000, "ate 75.985,25" -> 75985.25. Use sempre que ela citar um limite de preco. Com faixa, a lista vem do mais barato para o mais caro.',
      },
      a_partir_de: {
        type: 'integer',
        description:
          'QUASE NUNCA. A lista inteira sai sozinha, entao nao ha pagina seguinte para pedir: omita este campo. Mande um numero SO se ela disser explicitamente de onde quer comecar ("a partir da 50a").',
      },
      com_foto: {
        type: 'boolean',
        description:
          'A FOTO VAI JUNTO POR PADRAO — nao mande este campo em pergunta comum. Mande false SO quando ela pedir sem foto: "so o texto", "sem as fotos", "nao precisa de imagem". ATENCAO: a maioria das pecas NAO tem foto cadastrada, entao a resposta da ferramenta diz quantas foram de verdade — fale desse numero, nao prometa foto de peca que nao tem.',
      },
      so_com_foto: {
        type: 'boolean',
        description:
          'SO AS PECAS QUE TEM FOTO. Mande true quando ela pedir a lista FILTRADA por isso: "as que tiverem foto", "so as que tem imagem", "monta a tabela com as que tem foto". E diferente de com_foto: aquele diz se a imagem acompanha; este MUDA A LISTA, deixando de fora as pecas sem foto. A conferencia e feita peca a peca na hora, entao a resposta demora alguns segundos a mais.',
      },
    },
    // BUSCA DEIXOU DE SER OBRIGATORIA EM 07/10/2026. "Me monta uma tabela de
    // pecas ate 20 mil" nao tem termo nenhum: o modelo era obrigado a
    // inventar um ("pecas", "joia"), que nao casa com campo nenhum, e a
    // consulta voltava vazia. O recorte sozinho — preco, categoria, estoque —
    // ja e uma pergunta legitima.
    required: [],
  },
};

const MEUS_LEADS_TOOL: Anthropic.Tool = {
  name: 'meus_leads',
  description:
    'Lista os LEADS que a gestao encaminhou PARA ELA: nome, o que a pessoa procura, a ocasiao, ha quanto tempo chegou e o TELEFONE para ela entrar em contato. Use quando ela perguntar "tem lead para mim", "o que me mandaram", "quais clientes novos eu recebi", "me passa o contato daquele lead". Nao precisa passar nada. So enxerga os leads encaminhados para ela. Lead NAO e cliente da carteira: para atendimento em curso, use consultar_minha_carteira. LEAD PODE SER AGENDADO desde 08/12/2026: para marcar uma visita ou um telefonema com um deles, chame agendar_contato com o nome como esta na lista.',
  input_schema: { type: 'object', properties: {} },
};

const ATUALIZAR_LEAD_TOOL: Anthropic.Tool = {
  name: 'atualizar_lead',
  description:
    'Muda o STATUS de um lead que foi encaminhado para ela, e guarda uma observacao dela junto. Use quando ela contar o que aconteceu com um lead — "ja falei com o Aslan", "o Aslan comprou", "esse nao quis nada", "pode dar baixa nesse", "nao atendeu tres vezes". LEAD, e nao cliente: para cliente da carteira use registrar_relato ou agendar_contato. So alcanca os leads encaminhados para ela. Identifique o lead pelo NOME como ela falou — nao invente nome nem peca codigo. Se ela nao disser em que pe ficou, PERGUNTE antes de chamar; nao escolha o status por ela. Em NAO_VINGOU, pergunte o MOTIVO junto da confirmacao e mande a resposta em `observacao` — uma vez so, e sem insistir se ela nao quiser dizer.',
  input_schema: {
    type: 'object',
    properties: {
      lead: {
        type: 'string',
        description:
          'O nome do lead como ela escreveu. Nao complete nem corrija o sobrenome.',
      },
      status: {
        type: 'string',
        enum: ['NOVO', 'EM_CONTATO', 'VIROU_CLIENTE', 'NAO_VINGOU'],
        description:
          'EM_CONTATO = ela ja falou com a pessoa e aquilo esta andando. VIROU_CLIENTE = comprou, ou virou cadastro. NAO_VINGOU = a baixa, por qualquer motivo. NOVO = so para DESFAZER uma baixa dada por engano.',
      },
      observacao: {
        type: 'string',
        description:
          'SO O QUE ELA ACABOU DE FALAR — o sistema soma isto ao que ja estava anotado, com a data. Nao repita observacao antiga: ela apareceria duas vezes. Em NAO_VINGOU, e aqui que vai o MOTIVO ("achou caro", "nao atende", "comprou em outro lugar"). Omita se ela so mudou o status; mandar vazio APAGA o historico inteiro.',
      },
    },
    required: ['lead', 'status'],
  },
};

const CARTEIRA_AGORA_TOOL: Anthropic.Tool = {
  name: 'consultar_minha_carteira',
  description:
    'Diz como esta a carteira DELA agora: quantos clientes ela tem com atendimento em curso, em que pe cada grupo esta (em negociacao, remarcado, sem conseguir falar, primeiro contato), quantos estao esperando o relato dela — e QUEM SAO, com nome, etapa e desde quando. Use quando ela perguntar "como esta minha carteira", "quantos clientes eu tenho em aberto", "o que esta parado comigo", "de quem eu preciso dar noticia", "quantos atendimentos eu tenho" — e tambem quando perguntar QUEM sao ("quem esta em negociacao?", "quais clientes?"): os nomes vem aqui, NAO mande ela olhar no painel. Nao precisa passar nada. So enxerga a carteira dela. E o estado de AGORA, nao um periodo — nao diga "hoje" nem "esta semana" ao repassar. Nao traz venda, valor nem telefone: se ela perguntar quanto vendeu, use consultar_vendas.',
  input_schema: { type: 'object', properties: {} },
};

const SEM_COMPRAR_TOOL: Anthropic.Tool = {
  name: 'clientes_sem_comprar',
  description:
    'Lista clientes DA CARTEIRA DELA que estao ha algum tempo sem comprar COM ELA, do mais parado para o menos. Use quando ela perguntar quem esta sumido, parado, ha quanto tempo alguem nao compra, ou quem ela deveria procurar. Inclui quem nunca comprou com ela. As datas e as contagens sao sempre das vendas dela, nunca das de outra vendedora.',
  input_schema: {
    type: 'object',
    properties: {
      meses: {
        type: 'integer',
        description:
          'Quantos MESES sem comprar. O padrao quando ela nao disser nada: 6.',
      },
      dias: {
        type: 'integer',
        description:
          'Quantos DIAS sem comprar. Use quando ela falar em dias ou semanas ("ha 45 dias", "ha duas semanas"), em vez de arredondar para meses.',
      },
      desde: {
        type: 'string',
        description:
          'Data no formato AAAA-MM-DD, quando ela der uma data ou um mes ("desde julho", "desde 10/03"). Mais especifico que os outros dois.',
      },
      a_partir_de: {
        type: 'integer',
        description:
          'Quantos clientes PULAR, para continuar uma lista ja comecada. Omita na primeira vez. Quando a resposta disser "estes sao o 1o ao 20o de 97", peca os proximos com 20; depois 40, e assim ate acabar.',
      },
    },
  },
};

/**
 * OS CAMPOS DA PERGUNTA DE EPOCA, escritos uma vez — 01/10/2026.
 *
 * Tres schemas os usam: a da vendedora e as duas da gestao. A lista de datas
 * tem de ser a mesma nos tres, e a mesma do calculo em
 * `datas-comemorativas.ts` — data que o modelo oferece e o calculo nao conhece
 * devolve janela vazia, sem erro nenhum.
 */
const CAMPOS_DE_EPOCA = {
  mes: {
    type: 'integer' as const,
    description: 'O mes, de 1 a 12. Use quando citarem um mes do ano.',
  },
  dataComemorativa: {
    type: 'string' as const,
    enum: [
      'Carnaval',
      'Páscoa',
      'Dia das Mães',
      'Dia dos Namorados',
      'Dia dos Pais',
      'Natal',
    ],
    description:
      'A data comemorativa. A janela considerada sao os 15 dias que antecedem a data, em cada ano — e quando a joia e comprada.',
  },
};

/**
 * QUEM COMPRA NAQUELA EPOCA — 01/10/2026.
 *
 * UMA ferramenta para mes E data comemorativa, e nao duas: para quem conversa
 * e a mesma pergunta, e duas ferramentas parecidas e o que faz o modelo
 * escolher a errada.
 */
const EPOCA_TOOL: Anthropic.Tool = {
  name: 'clientes_por_epoca',
  description:
    'Lista os clientes que mais compram COM ELA numa EPOCA do ano, somando TODOS OS ANOS do historico e contando so as vendas que ela mesma fez. Use para "quem mais compra em outubro", "quem compra no Dia das Maes", "quem some no Natal". Informe UM dos dois: o mes OU a data comemorativa. Nao mostra o que o cliente comprou com outra vendedora.',
  input_schema: {
    type: 'object',
    properties: { ...CAMPOS_DE_EPOCA },
  },
};

/**
 * OS MELHORES CLIENTES DELA — e "dela" mudou de sentido em 02/12/2026.
 *
 * Era a CARTEIRA, com o total do cliente somando a venda de todas. Agora e
 * QUEM COMPROU COM ELA, com o valor que ela fez. A descricao tem de dizer
 * isso: ela e o que faz o modelo escolher esta ferramenta e e o que ele
 * repete quando explica a resposta.
 */
const MELHORES_TOOL: Anthropic.Tool = {
  name: 'melhores_clientes',
  description:
    'Lista os clientes que mais compraram COM ELA, do maior para o menor, contando so as vendas que ela mesma fez. Sem categoria conta COMPRAS ("quem mais compra de mim"); com categoria conta PECAS daquele tipo ("quem comprou mais aneis comigo"). Nao mostra o que o cliente comprou com outra vendedora.',
  input_schema: {
    type: 'object',
    properties: {
      categoria: {
        type: 'string',
        description:
          'Categoria da peca, no singular, como aparece no catalogo: "Anel", "Colar", "Brinco", "Pulseira", "Pingente", "Alianca". Omita para contar todas as compras.',
      },
      ultimos_meses: {
        type: 'integer',
        description:
          'Recorte de periodo, em meses, contado de hoje para tras. Para um ano ou um mes FECHADO use `de` e `ate`.',
      },
      de: {
        type: 'string',
        description:
          'Inicio do periodo, AAAA-MM-DD. Com `ate`, faz o recorte fechado: "este ano" e de=2026-01-01, ate=2026-12-31.',
      },
      ate: {
        type: 'string',
        description: 'Fim do periodo, AAAA-MM-DD. Sempre junto com `de`.',
      },
    },
  },
};

/**
 * OS CAMPOS DA FIDELIDADE, compartilhados pelos dois canais — 09/10/2026.
 *
 * ==========================================================================
 * O ENUM SAI DA CONSTANTE, E NAO DE UMA LISTA ESCRITA A MAO AQUI.
 *
 * Se amanha nascer um nivel, ou um sumir, o schema acompanha no mesmo commit.
 * Enum de schema que diverge do codigo e o defeito que nao da erro: o modelo
 * escreve um valor que a consulta nao conhece, o filtro nao casa nada, e lista
 * vazia e indistinguivel de "nao ha nenhum".
 * ==========================================================================
 */
const CAMPOS_DE_FIDELIDADE = {
  nivel: {
    type: 'string' as const,
    enum: [...NIVEIS_DE_FIDELIDADE],
    description:
      'O nivel pedido. Omita para trazer todos, do mais fiel para o menos. ' +
      `Ouro e ${nivelEmPalavras('Ouro')}, Prata ${nivelEmPalavras('Prata')}, ` +
      `Bronze ${nivelEmPalavras('Bronze')}.`,
  },
  meses_sem_comprar: {
    type: 'integer' as const,
    description:
      // ====================================================================
      // O EXEMPLO QUE ROUBAVA A PERGUNTA DO VIZINHO — 02/12/2026.
      //
      // Este campo dava como exemplo "quem nao compra ha mais de seis
      // meses", que e literalmente a pergunta do `clientes_sem_comprar`. Em
      // teste local o modelo escolheu a fidelidade para ela, e as duas
      // respondem UNIVERSOS DIFERENTES: aqui sao os que compraram com ela
      // (231 na Keyciane, 184 parados), la e a carteira (156, 131 parados).
      //
      // E a gestao perguntando o mesmo cai no `gestao_carteira`, que e a
      // carteira — dois numeros para a mesma pergunta, em canais
      // diferentes. O exemplo saiu; o deste campo e o Ouro que esfriou.
      // ====================================================================
      'So quem NAO compra ha pelo menos tantos meses, DENTRO DE UM NIVEL — o ' +
      'Ouro que esfriou. Use para "quais Ouro pararam de comprar", "algum dos ' +
      'meus melhores sumiu". Para a pergunta solta "quem esta sem comprar ha ' +
      'N meses" ou "quem eu deveria procurar", use a ferramenta de clientes ' +
      'sem comprar: ela olha a carteira e inclui quem nunca comprou, que esta ' +
      'nao alcanca. Omita para todos.',
  },
  a_partir_de: {
    type: 'integer' as const,
    description:
      'Quantos ja foram mostrados, para pedir a pagina seguinte. O despacho ' +
      'diz o valor exato. Omita na primeira chamada.',
  },
};

/**
 * OS CLIENTES OURO DA CARTEIRA DELA — 09/10/2026.
 *
 * A VERSAO DA VENDEDORA nao tem escopo nenhum no schema, de proposito: a
 * carteira dela e decidida pelo telefone antes da conversa comecar, e nao por
 * um parametro que o modelo possa escrever.
 *
 * ==========================================================================
 * "MEUS" NO NOME, E NAO O MESMO NOME DA DE GESTAO — e isso e deliberado.
 *
 * A Nathalia e gerente de vendas E vendedora, com um numero so: ela recebe os
 * DOIS conjuntos de ferramentas. Com o mesmo nome, as duas versoes seriam
 * declaradas de uma vez e o conjunto teria nome repetido. O
 * `clientes_por_epoca` e o `consultar_produtos` resolvem isso DESLIGANDO uma
 * das duas — e aqui isso custaria metade da pergunta dela: ou a carteira
 * dela, ou a loja, nunca as duas.
 *
 * Com nomes distintos ela tem as duas, e o modelo escolhe pela palavra que
 * ela usou: "meus clientes Ouro" ou "os clientes Ouro da loja". E o mesmo par
 * que `melhores_clientes` e `melhores_da_vendedora` ja formam.
 * ==========================================================================
 */
/**
 * ==========================================================================
 * "SEM COMPRAS" SAI DO ENUM DELA — 02/12/2026.
 *
 * Desde hoje a lista do canal da vendedora e "quem comprou COM ELA", e o
 * nivel conta as compras dela. Nessa medida "Sem compras" nao existe: quem
 * esta na lista comprou. Oferecer o valor ao modelo seria convidar uma
 * pergunta que a ferramenta so pode recusar.
 *
 * O enum continua saindo da constante, filtrado — e nunca escrito a mao,
 * pelo motivo documentado em `CAMPOS_DE_FIDELIDADE`.
 * ==========================================================================
 */
const CAMPOS_DE_FIDELIDADE_DELA = {
  ...CAMPOS_DE_FIDELIDADE,
  nivel: {
    ...CAMPOS_DE_FIDELIDADE.nivel,
    enum: NIVEIS_DE_FIDELIDADE.filter((n) => n !== 'Sem compras'),
    description:
      'O nivel pedido, contando SO as compras feitas com ela. Omita para ' +
      `trazer todos, do mais fiel para o menos. Ouro e ${nivelEmPalavras('Ouro')}, ` +
      `Prata ${nivelEmPalavras('Prata')}, Bronze ${nivelEmPalavras('Bronze')}.`,
  },
};

const FIDELIDADE_TOOL: Anthropic.Tool = {
  name: 'meus_clientes_por_fidelidade',
  description:
    'Lista os clientes que compraram COM ELA por nivel de fidelidade — Ouro, Prata, Bronze — com quantas compras fizeram com ela, quanto gastaram com ela e quando foi a ultima. ' +
    `O nivel e por NUMERO DE COMPRAS COM ELA: Ouro e ${nivelEmPalavras('Ouro')}. ` +
    'POR ISSO PODE DIVERGIR DO PAINEL, que conta as compras do cliente na loja inteira — se ela comparar, explique a diferenca. ' +
    'Use para "quais sao meus clientes Ouro", "quem sao meus melhores clientes por fidelidade", "algum Ouro parou de comprar". ' +
    'O valor mostrado JA ABATE devolucao. Nao traz telefone.',
  input_schema: {
    type: 'object',
    properties: { ...CAMPOS_DE_FIDELIDADE_DELA },
  },
};

// ===========================================================================
// GESTAO. Espelham as de cima, mas pedem DE QUEM — e por isso sao ferramentas
// distintas, e nao as mesmas com um parametro a mais. Um canal recebe um
// conjunto, o outro recebe o outro; nunca os dois.
// ===========================================================================

/**
 * O FATURAMENTO DE CADA EMPRESA DO GRUPO — 02/10/2026.
 *
 * SEM PARAMETRO DE NOME: devolve a quebra inteira. Sao oito CNPJs e duas com
 * movimento — resolver "MP", "a de metais" e "MP Comercio" para a mesma
 * empresa seria trabalho para responder menos.
 */
const GESTAO_POR_EMPRESA_TOOL: Anthropic.Tool = {
  name: 'faturamento_por_empresa',
  description:
    'O faturamento de CADA EMPRESA do grupo (os CNPJs: AT JEWEL, MP COMERCIO, AT HOME, AT JEWEL SP e as demais), com numero de vendas e ticket medio. Use para "qual a receita da MP Comercio", "faturamento por empresa", "quanto a filial de SP vendeu", "as vendas da AT HOME". Devolve TODAS as empresas com movimento — leia na lista a que ela perguntou. Sem periodo, e o historico inteiro.',
  input_schema: {
    type: 'object',
    properties: {
      periodo: {
        type: 'string',
        enum: ['HOJE', 'ONTEM', 'SEMANA', 'MES', 'ANO'],
        description:
          'Recorte de tempo. Omita para o historico inteiro — "qual o faturamento da MP" costuma ser sobre a vida da empresa.',
      },
      ...DATAS_LIVRES,
    },
    required: [],
  },
};

/**
 * QUANTAS PEÇAS DE CADA TIPO — 16/11/2026.
 *
 * ==========================================================================
 * A GESTORA PEDIU QUANTIDADE E RECEBEU VALOR.
 *
 * Em 15/11: *"não quero código de nada, quero por quantidade de peças"*. O
 * que saiu foi a lista de 60 itens ordenada por valor, com quantidade 1 em
 * 58 das 60 linhas — e a Anastasia explicou com precisão o que faltava:
 * *"só consigo contar um tipo de cada vez"*.
 *
 * A COMPARAÇÃO É UM PARÂMETRO, E NÃO DUAS CHAMADAS: assim o corte no mesmo
 * dia dos dois anos é fato, e não promessa escrita nesta descrição.
 * ==========================================================================
 */
const GESTAO_POR_TIPO_TOOL: Anthropic.Tool = {
  name: 'vendas_por_tipo_de_peca',
  description:
    'Quantas PEÇAS DE CADA TIPO a loja vendeu — colar, brinco, anel, pulseira, pingente, piercing —, com o total de joia ja somado. Use para "quantas pecas de cada tipo", "foram quantos colares e quantos aneis", "o que mais saiu em QUANTIDADE", "a quebra por tipo de peca". Devolve TODOS os tipos de uma vez, do que mais saiu para o que menos saiu. Sem periodo, e o historico inteiro. ' +
    'PARA COMPARAR COM O ANO PASSADO use `compararAnoAnterior: true`, e NAO chame duas vezes: a comparacao ja vem cortada no mesmo dia e mes dos dois anos, e a diferenca de cada tipo ja vem calculada em pecas. Repasse como esta. ' +
    'CADA LINHA JA DIZ O ANO DE CADA LADO: "119 pecas em 2026 contra 146 em 2025". REPASSE OS ANOS, e nao troque por "contra o ano passado" — sem eles quem le ve dois numeros e nao sabe qual e qual. ' +
    'SEM `periodo` E SEM DATAS E O HISTORICO INTEIRO, e e o padrao CERTO quando ela nao disser recorte. NAO escolha MES por conta propria: o mes corrente pode estar vazio e a resposta parece dizer que nunca houve venda. ' +
    'O TOTAL DE JOIA JA VEM PRONTO em `total` — nunca some os tipos a mao. ' +
    'O que NAO e joia (vaso, vela, corset, saia, livro) vem separado em `foraDaJoia`, fora da lista principal: mencione so se perguntarem, ou em uma frase curta no fim. ' +
    'Para QUEM vendeu cada tipo, use `quem_mais_vende`. Para quanto FATUROU, use `consultar_vendas`.',
  input_schema: {
    type: 'object',
    properties: {
      periodo: {
        type: 'string',
        enum: ['HOJE', 'ONTEM', 'SEMANA', 'MES', 'ANO'],
        description: 'Recorte de tempo. Omita para o historico inteiro.',
      },
      compararAnoAnterior: {
        type: 'boolean',
        description:
          'true quando ela quiser comparar com o ano passado — "e no ano passado?", "esse ano contra o ano passado". O mesmo dia e mes sao usados nos dois anos, automaticamente.',
      },
      ...DATAS_LIVRES,
    },
    required: [],
  },
};

/**
 * QUAL PEDRA SAI MAIS — 16/11/2026.
 *
 * A pedra sai do dicionario da casa (as 21 do `PEDRAS`), lida do campo
 * `tipo_pedra` E da etiqueta. Medido nas 582 pecas vendidas em 2026: juntas
 * reconhecem pedra em 337; o campo sozinho perderia 43, a etiqueta sozinha
 * perderia 49.
 */
const GESTAO_POR_PEDRA_TOOL: Anthropic.Tool = {
  name: 'vendas_por_pedra',
  description:
    'Quanto a loja vendeu de CADA PEDRA — diamante, esmeralda, safira, rubi, topazio, opala, turquesa e as demais —, com quantidade de pecas e valor. Use para "qual pedra sai mais", "quanto vendemos de esmeralda", "a quebra por pedra". Devolve TODAS as pedras de uma vez, da que mais saiu para a que menos saiu. Sem periodo, e o historico inteiro. ' +
    'SEM `periodo` E SEM DATAS E O HISTORICO INTEIRO, e e o padrao CERTO quando ela nao disser recorte. NAO escolha MES por conta propria: o mes corrente pode estar vazio e a resposta parece dizer que nunca houve venda. UMA PECA COM DUAS PEDRAS CONTA NAS DUAS — um colar com esmeralda e diamante entra nas duas linhas —, entao a soma das linhas PASSA do numero de pecas. A `nota` diz quantas pecas foram, e REPASSE A NOTA sempre que ela vier: sem ela quem somar acha que a conta esta errada. ' +
    'NEM TODA PECA TEM PEDRA, e e correto: corrente, elo e fio de ouro liso nao entram em nenhuma linha. Nao diga que faltou dado. ' +
    'PARA COMPARAR COM O ANO PASSADO use `compararAnoAnterior: true`, e NAO chame duas vezes: os dois anos vem cortados no mesmo dia, cada linha ja diz o ano de cada lado e a diferenca ja vem calculada. REPASSE OS ANOS. ' +
    'Para QUEM vendeu uma pedra, use quem_mais_vende_pedra.',
  input_schema: {
    type: 'object',
    properties: {
      periodo: {
        type: 'string',
        enum: ['HOJE', 'ONTEM', 'SEMANA', 'MES', 'ANO'],
        description: 'Recorte de tempo. Omita para o historico inteiro.',
      },
      compararAnoAnterior: {
        type: 'boolean',
        description:
          'true para comparar com o ano passado. O mesmo dia e mes sao usados nos dois anos, automaticamente.',
      },
      ...DATAS_LIVRES,
    },
    required: [],
  },
};

/**
 * QUEM VENDEU MAIS UMA PEDRA — 16/11/2026.
 *
 * Nasceu no teste local, quando o Lucas perguntou "quem vendeu mais
 * diamante esse ano?" e a Anastasia respondeu com precisao que nao
 * conseguia: o ranking dela conta por TIPO de peca, e nao por pedra.
 *
 * A PEDRA NAO E COLUNA: o filtro acontece no caso de uso, pelo dicionario.
 * Por isso o nome aceita acento, plural e sigla — e, quando nao existe,
 * volta a lista em vez de zero.
 */
const GESTAO_QUEM_VENDE_PEDRA_TOOL: Anthropic.Tool = {
  name: 'quem_mais_vende_pedra',
  description:
    'O ranking das vendedoras para UMA PEDRA — "quem vendeu mais diamante", "qual vendedora mais vendeu esmeralda esse ano", "quem vende mais perola". Conta PECAS e traz o valor de cada uma. ' +
    'O NOME DA PEDRA VAI COMO ELA FALOU: diamante, esmeralda, safira, rubi, topazio, opala, perola, turquesa, ametista, citrino, agua marinha e outras. Acento e plural nao atrapalham. Se a pedra nao existir no catalogo, a resposta traz a LISTA das que existem — repasse e pergunte qual. ' +
    'UMA PECA COM DUAS PEDRAS CONTA NAS DUAS: quem vendeu um colar de esmeralda e diamante aparece nos dois rankings. ' +
    'SEM `periodo` E SEM DATAS E O HISTORICO INTEIRO, e e o padrao CERTO quando ela nao disser recorte. NAO escolha MES por conta propria: o mes corrente pode estar vazio e a resposta parece dizer que nunca houve venda. ' +
    'Para a quebra de TODAS as pedras de uma vez, sem vendedora, use vendas_por_pedra. Para ranking por TIPO de peca, use quem_mais_vende.',
  input_schema: {
    type: 'object',
    properties: {
      pedra: {
        type: 'string',
        description:
          'A pedra, como a pessoa falou. Nao traduza nem corrija: mande o termo dela.',
      },
      periodo: {
        type: 'string',
        enum: ['HOJE', 'ONTEM', 'SEMANA', 'MES', 'ANO'],
        description: 'Recorte de tempo. Omita para o historico inteiro.',
      },
      limite: {
        type: 'number',
        description:
          'Quantas vendedoras listar. Omita para a lista inteira, que e o padrao.',
      },
      ...DATAS_LIVRES,
    },
    required: ['pedra'],
  },
};

/**
 * DE QUEM E O NUMERO — 17/11/2026.
 *
 * A gerente de vendas ve O TIME DELA, que cobre 77% das pecas de 2026. Um
 * total rotulado como "a loja" seria numero errado parecendo certo, e e o
 * mesmo defeito do periodo vazio que mordeu em 16/11: a resposta que nao diz
 * de quem e convida o modelo a decidir por conta.
 *
 * Entra no CABECALHO do resultado, junto do periodo, e nao numa instrucao
 * solta — a agente reescreve a resposta ao repassar, e o que sobrevive
 * intacto e o que esta colado nos numeros.
 */
function deQuem(escopo: 'LOJA' | 'EQUIPE' | 'VENDEDORA'): string {
  if (escopo === 'EQUIPE') return 'a sua equipe';
  if (escopo === 'VENDEDORA') return 'as suas vendas';
  return 'a loja';
}
/**
 * AS CONSIGNACOES DO PERIODO — 18/11/2026.
 *
 * ==========================================================================
 * A PERGUNTA NASCEU DO CONSERTO.
 *
 * Ate 17/11 a consignacao entrava no total de vendas, e por isso a gestao
 * nunca precisou perguntar por ela: ja estava la, errada. Tira-la do numero
 * abriu a pergunta legitima, e o Lucas a nomeou na hora: *"quantas
 * consignacoes tivemos no mes de novembro"* e *"quantas ja foram
 * devolvidas"*.
 *
 * E O MAIOR MOVIMENTO DA CASA: 149 documentos e R$ 52,6 milhoes em 01 a
 * 17/11, trinta vezes o que a loja vendeu no mesmo periodo.
 * ==========================================================================
 */
const GESTAO_CONSIGNACOES_TOOL: Anthropic.Tool = {
  name: 'consignacoes',
  description:
    'A MERCADORIA EM CONSIGNACAO: quanto saiu e quanto voltou no periodo, e quanto segue fora hoje. ' +
    'REPASSE A UNIDADE QUE VEM ESCRITA. A linha diz "69 documentos — 294 pecas": sao DUAS grandezas, e trocar uma pela outra muda a resposta em cinco vezes. Nao diga "69 pecas". ' +
    'A TERCEIRA LINHA E DE OUTRA NATUREZA: "Ainda fora, hoje (todo o historico)" nao e do periodo perguntado e NAO se reconcilia com as duas de cima — sao pecas acumuladas de meses, algumas de anos atras. Repasse-a com o rotulo inteiro, inclusive o "hoje" e o "todo o historico". ' +
    'E A FERRAMENTA DE "CONSIGNACAO": "quantas consignacoes tivemos em novembro", "quanto saiu em consignacao", "quantas ja foram devolvidas", "quanto voltou". ' +
    'NAO E VENDA, E NUNCA FOI. Consignacao e joia saindo para a cliente ver ou para a mao da vendedora; retorno e ela voltando. Nenhum dos dois entra no faturamento. Se perguntarem o VALOR DAS VENDAS, e o valor_das_vendas, e la a consignacao ja esta fora. ' +
    'O QUE ESTA EM ABERTO JA VEM PRONTO, na linha "Ainda fora, hoje" — use ELA e nao faca conta. E um saldo POR PECA (saiu menos voltou menos vendida) e vale PARA HOJE, nao para o periodo: diga "hoje" ao repassar. Se a linha nao vier, nao ha nada fora. ' +
    'E NUNCA SUBTRAIA AS DUAS PRIMEIRAS LINHAS uma da outra: documento nao casa com documento, a maleta sai num e volta em pedacos, e no historico ha MAIS retornos que consignacoes. A diferenca entre elas nao e saldo de nada. ' +
    'E O VALOR E A PRECO DE VENDA, de mercadoria que circulou — nao e dinheiro que entrou. Se o numero parecer alto demais, e porque e isso mesmo: a mesma peca conta de novo cada vez que sai.',
  input_schema: {
    type: 'object',
    properties: {
      periodo: {
        type: 'string',
        enum: ['HOJE', 'ONTEM', 'SEMANA', 'MES', 'ANO'],
        description: 'Recorte de tempo. O padrao e MES.',
      },
      ...DATAS_LIVRES,
    },
    required: [],
  },
};
/**
 * AS DEVOLUCOES EM NUMERO, SEM A TABELA — 18/11/2026.
 *
 * ==========================================================================
 * ELE PERGUNTOU UM NUMERO E LEVOU UMA TABELA COM NOME DE CLIENTE.
 *
 *   — "Quantas pecas devolvidas em Novembro de 2026"
 *   — "foram 3 pecas devolvidas, somando R$ 32.966,00"
 *   — e logo abaixo, sozinha, a listagem inteira, cliente por cliente.
 *
 * *"Pedi uma coisa.. acho que veio mais coisas.. so pedi devolucao e veio
 * listagem de vendas?"*
 *
 * A AGENTE NAO ESCOLHEU MANDAR A TABELA: nao havia outra porta. Devolucao so
 * existia dentro do `vendas_detalhadas`, que imprime a lista como efeito de
 * ser chamado. E o mesmo buraco que a consignacao tinha ate 18/11 de manha,
 * e o mesmo conserto.
 * ==========================================================================
 */
const GESTAO_DEVOLUCOES_TOOL: Anthropic.Tool = {
  name: 'devolucoes',
  description:
    'QUANTAS devolucoes de venda houve no periodo, em NUMEROS e SEM LISTA: documentos, pecas e valor. Nao imprime tabela nenhuma. ' +
    'E ESTA A FERRAMENTA DO "QUANTAS": "quantas devolucoes tivemos em novembro", "quantas pecas foram devolvidas", "teve devolucao esse mes", "quanto foi devolvido". ' +
    'NAO E A FERRAMENTA DE "QUAIS": "quais as devolucoes", "me lista as devolucoes", "me traga o que foi devolvido" pedem as LINHAS, e ai e o vendas_detalhadas com somente=DEVOLVIDAS, que imprime a tabela. A pergunta com QUANTAS, QUANTO ou TEVE pede numero; a com QUAIS, LISTA ou TRAGA pede linhas. ' +
    'REPASSE A UNIDADE QUE VEM ESCRITA. A linha diz "3 documentos — 3 pecas": sao DUAS grandezas e podem ser diferentes. Em agosto de 2026 foram 7 documentos e 8 pecas. Nao troque uma palavra pela outra. ' +
    'DEVOLUCAO DE VENDA NAO E RETORNO DE CONSIGNACAO, e misturar os dois erra por vinte vezes. Devolucao e peca que foi VENDIDA e voltou; retorno de consignacao e peca que NUNCA foi vendida, saiu para a cliente ver e voltou. Em novembro de 2026 foram 3 devolucoes contra 80 retornos. Se perguntarem por consignacao ou por retorno, e a ferramenta consignacoes. ' +
    'E O VALOR E O DO DOCUMENTO DEVOLVIDO, positivo. Nao o subtraia do valor das vendas por conta propria: o valor_das_vendas ja responde o numero que a gestao usa.',
  input_schema: {
    type: 'object',
    properties: {
      periodo: {
        type: 'string',
        enum: ['HOJE', 'ONTEM', 'SEMANA', 'MES', 'ANO'],
        description: 'Recorte de tempo. O padrao e MES.',
      },
      ...DATAS_LIVRES,
    },
    required: [],
  },
};
/**
 * O VALOR DAS VENDAS, SEM A LISTA — 17/11/2026.
 *
 * ==========================================================================
 * A GESTORA PEDIU O TOTAL QUATRO VEZES E LEVOU 25 LINHAS QUATRO VEZES.
 *
 * E nao era o modelo insistindo: NAO EXISTIA ferramenta para o valor da loja
 * sem lista. O `vendas_de_vendedora` exige nome, o `consultar_vendas` e da
 * propria vendedora, e o `vendas_detalhadas` imprime a tabela como efeito de
 * ser chamado — nao da para consulta-lo em silencio.
 *
 * O Lucas separou as duas perguntas em 17/11: *"valor das vendas desse mes e
 * diferente de quais as vendas desse mes"*.
 * ==========================================================================
 */
const GESTAO_VALOR_DAS_VENDAS_TOOL: Anthropic.Tool = {
  name: 'valor_das_vendas',
  description:
    'QUANTO a loja vendeu num periodo, em NUMEROS e SEM LISTA: quantas vendas, o valor e o ticket medio. ' +
    'E ESTA A FERRAMENTA DO "VALOR": "valor das vendas desse mes", "quanto vendemos esse ano", "o total das vendas", "o somatorio", "qual o faturamento de novembro". Nao imprime tabela nenhuma. ' +
    'NAO E A FERRAMENTA DE "AS VENDAS": "quais as vendas desse mes", "me lista as vendas", "me traga as vendas da Camila" pedem a LISTA, e a lista e o vendas_detalhadas. A pergunta com QUAIS, LISTA ou TRAGA pede linhas; a com VALOR, QUANTO, TOTAL ou SOMATORIO pede numero. ' +
    'SE ELA JA RECEBEU A LISTA e depois pedir so o total, venha para ca — ou responda com o numero que ja esta na conversa. NAO chame o vendas_detalhadas de novo: ele reimprime as linhas todas. ' +
    'E UM NUMERO SO, E ELE JA VEM PRONTO — decisao do Lucas em 18/11/2026. Responda "O total das N vendas do periodo e R$ X" e pare. ' +
    'NAO mencione devolucao, NAO mencione consignacao, NAO explique como o numero foi calculado e NAO ofereca a quebra. O desconto da devolucao JA ESTA FEITO no valor que vem; dizer isso so faz quem le duvidar do numero. ' +
    'SE ELA QUISER AS DEVOLUCOES, ela pede — e ai e o vendas_detalhadas com somente=DEVOLVIDAS.',
  input_schema: {
    type: 'object',
    properties: {
      periodo: {
        type: 'string',
        enum: ['HOJE', 'ONTEM', 'SEMANA', 'MES', 'ANO'],
        description: 'Recorte de tempo. O padrao e MES.',
      },
      ...DATAS_LIVRES,
    },
    required: [],
  },
};
/**
 * O QUE VENDE MAIS, OURO BRANCO OU AMARELO — 16/11/2026.
 *
 * ==========================================================================
 * A PERGUNTA DA GESTORA QUE A AGENTE NAO SABIA RESPONDER.
 *
 * Em 15/11 ela perguntou, e a Anastasia respondeu com precisao que nao
 * conseguia: o `quem_mais_vende` recebe UM parametro, `familia`, e conta
 * por tipo de peca. O metal estava na base o tempo todo, em `produtos.cor`
 * e na etiqueta — faltava alcance, nao dado.
 *
 * A QUEBRA VEM INTEIRA, e nao um metal por chamada: a pergunta e sempre
 * comparativa, e duas chamadas fariam o modelo somar de cabeca.
 * ==========================================================================
 */
const GESTAO_POR_METAL_TOOL: Anthropic.Tool = {
  name: 'vendas_por_metal',
  description:
    'Quanto a loja vendeu de CADA TIPO DE OURO — branco, amarelo, rose, negro e tambem platina —, com quantidade de pecas e valor. Use para "o que vende mais, ouro branco ou amarelo", "quanto saiu de OB esse ano", "a quebra por metal", "qual ouro sai mais". Devolve TODOS os metais de uma vez, do que mais faturou para o que menos. Sem periodo, e o historico inteiro. ' +
    'SEM `periodo` E SEM DATAS E O HISTORICO INTEIRO, e e o padrao CERTO quando ela nao disser recorte. NAO escolha MES por conta propria: o mes corrente pode estar vazio e a resposta parece dizer que nunca houve venda. A LINHA "Sem classificacao de metal" NAO E UM METAL: sao pecas cujo cadastro nao diz o material, quase todas decoracao e roupa. REPASSE ESSA LINHA SEMPRE que ela vier, porque sem ela a soma dos metais nao fecha com o faturamento e quem le acha que o numero esta errado. Nunca a chame de "outros metais". ' +
    'NAO SOME OS METAIS A MAO para dar um total: esta consulta ja traz todos, e o faturamento do periodo tem ferramenta propria.',
  input_schema: {
    type: 'object',
    properties: {
      periodo: {
        type: 'string',
        enum: ['HOJE', 'ONTEM', 'SEMANA', 'MES', 'ANO'],
        description:
          'Recorte de tempo. Omita para o historico inteiro. Para comparar dois anos, chame UMA VEZ POR ANO com `de` e `ate`, e use o MESMO dia e mes nos dois — comparar o ano passado inteiro com o ano corrente ate hoje infla o passado.',
      },
      ...DATAS_LIVRES,
    },
    required: [],
  },
};

/**
 * AS VENDAS UMA A UMA — 02/10/2026.
 *
 * TRES PERGUNTAS NUMA FERRAMENTA, porque sao a mesma consulta com filtros
 * diferentes: as compras de um cliente, as vendas de uma vendedora num
 * periodo, as pecas de um documento.
 *
 * As PECAS vem junto, sem precisar de uma segunda pergunta — "e o que ela
 * comprou?" e sempre o que vem depois.
 */
/**
 * MANDAR EM PDF OU PLANILHA — RF36 e RF37, 21/10/2026.
 *
 * ==========================================================================
 * ELA NAO RECEBE DADOS, E ISSO E O DESENHO INTEIRO.
 *
 * O modelo diz o FORMATO e, se quiser, o TITULO. A tabela vem do que a
 * ferramenta anterior guardou — a mesma que acabou de responder na tela.
 * Decisao do Lucas em 24/09: "o modelo decide o que vai no papel; o dado nao
 * passa por ele".
 *
 * A descricao diz "a ULTIMA lista" de proposito: sem isso o modelo tenta
 * usa-la para qualquer coisa, inclusive para o que nunca foi consultado.
 * ==========================================================================
 */
const MANDAR_RELATORIO_TOOL: Anthropic.Tool = {
  name: 'mandar_relatorio',
  description:
    'Manda a ULTIMA resposta por onde ela pedir: a LISTA INTEIRA aqui na conversa, PDF para ver e repassar, ou planilha para trabalhar (ordenar, filtrar, somar). ' +
    'Use LISTA quando pedirem "manda a lista toda", "lista todos", "quero todos", "manda tudo" — a lista sai COMPLETA, escrita pelo sistema, e voce nao precisa repeti-la. ' +
    'Use quando pedirem "manda em pdf", "GERA UM PDF", "gera o pdf", "faz um pdf disso", "me manda a planilha", "exporta isso", "manda esse relatorio". ' +
    'DEPOIS DE QUALQUER CONSULTA — pecas, clientes, vendas, agenda, metas — "gera um pdf" E AQUI, e nao no catalogo: ela esta falando do que voce acabou de mostrar. ' +
    'NAO use para montar lista nova: consulte primeiro e so entao ofereca o arquivo. ' +
    'NA DUVIDA, CHAME ESTA FERRAMENTA em vez de perguntar: sem lista recente ela mesma avisa, e so entao voce pergunta do que era.',
  input_schema: {
    type: 'object',
    properties: {
      formato: {
        type: 'string',
        enum: ['LISTA', 'PDF', 'PLANILHA'],
        description:
          'LISTA manda a lista INTEIRA aqui na conversa, em mensagem — use quando pedirem "manda tudo", "a lista inteira", "lista todos", "quero todos". PDF para ler e repassar. PLANILHA (xlsx) para trabalhar os numeros. Se a lista for grande demais para mensagem, o sistema manda o PDF por conta propria e te avisa — nao escolha PDF por medo do tamanho.',
      },
    },
    required: ['formato'],
  },
};

const GESTAO_VENDAS_DETALHADAS_TOOL: Anthropic.Tool = {
  name: 'vendas_detalhadas',
  description:
    'Lista as vendas UMA A UMA, com data, documento, cliente, vendedora, valor e AS PECAS de cada uma — e ja diz quantas sao e quanto somam. ' +
    'E ESTA A FERRAMENTA DE "AS VENDAS": "me traga as vendas da Camila em 2025", "as vendas da Ylka", "me lista as vendas", "quais as compras da cliente X", "quais vendas a Camila fez em setembro", "quais pecas tinha a venda 1157", "o que o cliente Y comprou". ' +
    'QUANDO ELA PEDE SO O VALOR, NAO E AQUI: "valor das vendas desse mes", "quanto vendemos", "o total", "o somatorio" vao para o valor_das_vendas, que responde em numeros e NAO imprime tabela. Esta ferramenta imprime a lista inteira sempre que e chamada, entao chama-la para entregar um numero manda 25 linhas para quem pediu um. ' +
    'PEDIR "AS VENDAS" E PEDIR A LISTA, e nao o total: quem quer so o numero pergunta QUANTO ou QUANTAS ("quanto a Camila vendeu em 2025"), e ai e o vendas_de_vendedora. Na duvida entre os dois, venha para ca — a lista ja vem com o total dentro, e o resumo nao vem com a lista. ' +
    'O PERIODO SOZINHO JA SERVE: "as vendas de outubro", "a lista de vendas de todas as vendedoras do mes" sao a LOJA INTEIRA naquela janela, numa chamada SO. Nao pergunte de qual vendedora, e NUNCA CHAME UMA VEZ POR VENDEDORA — a lista ja traz a coluna Vendedora, e uma chamada por nome emenda oito recortes no titulo e repete o rodape. ' +
    'So pergunte o recorte quando nao vier NADA: nem nome, nem documento, nem janela de tempo. ' +
    'SO VENDA CONCLUIDA ENTRA: devolucao fica de fora, e e por isso que a CONTAGEM desta lista fecha com a do resumo. O VALOR nao fecha — o resumo desconta devolucao e esta soma nao —, e a resposta tem de dizer qual e qual quando os dois aparecerem. ' +
    'A LISTA COMPLETA SAI SOZINHA na conversa, escrita pelo sistema, logo depois da sua resposta — e ela SAI SEMPRE, com 1 venda ou com 300. ' +
    'NAO LISTE AS VENDAS NA SUA RESPOSTA. Nao numere, nao enumere, nao escreva "1. 09/11 — R$ 1.500": a tabela vem logo depois com as mesmas linhas, e repetir entrega a lista DUAS VEZES. Diga so o resumo — quantas vendas e quanto somam — e para. ' +
    'E NAO ANUNCIE A LISTA: nao escreva "a lista completa sai logo abaixo". Ela sai, e quem le vai ver. ',
  input_schema: {
    type: 'object',
    properties: {
      cliente: {
        type: 'string',
        description:
          'Nome do cliente como veio na conversa, ou o CODIGO dele ("00376"). So digitos = codigo.',
      },
      vendedora: {
        type: 'string',
        description: 'Nome da vendedora, como veio na conversa.',
      },
      documento: {
        type: 'string',
        description:
          'Numero do documento da venda, quando ela citar um ("1157").',
      },
      periodo: {
        type: 'string',
        enum: ['HOJE', 'ONTEM', 'SEMANA', 'MES', 'ANO'],
        description:
          'Recorte de tempo. Omita para pegar o historico inteiro — "quais as compras da cliente X" e sobre a vida toda dela, nao sobre este mes.',
      },
      quantas: {
        type: 'integer',
        description:
          'QUANTAS ela pediu. OMITA quando ela nao disser numero — sem isto a lista sai INTEIRA, que e o padrao. Mande o numero so quando ele estiver no pedido: "traga as ultimas 10", "me da as 5 maiores", "so as tres primeiras". Nao invente numero para a lista ficar curta: lista longa sai completa de proposito.',
      },
      somente: {
        type: 'string',
        enum: ['DEVOLVIDAS', 'TODAS'],
        description:
          'OMITA SEMPRE, menos nestes dois casos: "quais as devolucoes", "me lista o que foi devolvido" sao DEVOLVIDAS; "vendas e devolucoes juntas", "tudo junto, com as devolvidas" sao TODAS. Pergunta sobre VENDA nao leva este parametro — devolucao nao e venda. E QUANTAS devolucoes houve NAO E AQUI: "quantas devolucoes", "quantas pecas devolvidas", "teve devolucao esse mes" vao para a ferramenta devolucoes, que responde em numero e nao imprime tabela — chamar esta manda a listagem inteira para quem pediu um numero.',
      },
      ...DATAS_LIVRES,
    },
    required: [],
  },
};

/**
 * QUEM COMPRA NAQUELA EPOCA, pela gestao — 01/10/2026.
 *
 * SEM `vendedora` e a LOJA INTEIRA, e e por isso que existe a segunda versao
 * logo abaixo: a pergunta geral e de quem administra, e a da carteira e de quem
 * gerencia uma vendedora. Decisao do Lucas: "geral seria se fosse os admin".
 */
const GESTAO_EPOCA_TOOL: Anthropic.Tool = {
  name: 'clientes_por_epoca',
  description:
    'Os clientes que mais compram numa EPOCA do ano, somando TODOS OS ANOS do historico. Use para "quem mais compra em outubro", "quem compra no Dia das Maes", "quem some no Natal". Informe UM dos dois: o mes OU a data comemorativa. Com \`vendedora\`, so quem comprou COM ELA, contando so as vendas dela; sem, a loja inteira.',
  input_schema: {
    type: 'object',
    properties: {
      vendedora: {
        type: 'string',
        description:
          'Nome de uma vendedora, como veio na conversa, para contar so as vendas dela. Omita para a loja inteira.',
      },
      ...CAMPOS_DE_EPOCA,
    },
    required: [],
  },
};

/** A mesma, para quem NAO ve a loja — mesmo desenho do `itens_mais_vendidos`. */
/**
 * ==========================================================================
 * NOME PROPRIO DESDE 03/12/2026, e a razao e a Nathalia.
 *
 * Enquanto esta se chamava `clientes_por_epoca`, igual a da vendedora, quem
 * acumula os dois papeis perdia AS DUAS: so a dela era declarada (sem campo
 * `vendedora`) e a chamada caia no handler da gestao, que sem o nome devolve
 * EXIGE_VENDEDORA. Ela nao conseguia perguntar da equipe nem de si.
 *
 * E o mesmo par que `melhores_clientes` / `melhores_da_vendedora` ja formam,
 * pelo mesmo motivo escrito no cabecalho do `FIDELIDADE_TOOL`. A versao da
 * LOJA continua `clientes_por_epoca`: la o conjunto da vendedora nao existe.
 * ==========================================================================
 */
const GESTAO_EPOCA_DA_VENDEDORA_TOOL: Anthropic.Tool = {
  name: 'epoca_de_vendedora',
  description:
    'Os clientes que mais compram COM UMA VENDEDORA numa EPOCA do ano, somando TODOS OS ANOS e contando so as vendas dela. Use para "quem mais compra no Natal com a Bianca". Informe UM dos dois: o mes OU a data comemorativa. SEMPRE exige a vendedora — esta consulta nao responde pela loja inteira. Se perguntarem sem dizer de quem, pergunte de qual vendedora.',
  input_schema: {
    type: 'object',
    properties: {
      vendedora: {
        type: 'string',
        description: 'Nome da vendedora, como veio na conversa.',
      },
      ...CAMPOS_DE_EPOCA,
    },
    required: ['vendedora'],
  },
};

const GESTAO_AGENDA_TOOL: Anthropic.Tool = {
  name: 'agenda_de_vendedora',
  description:
    'Consulta os compromissos ja agendados DE UMA VENDEDORA, ou da equipe. NAO e a sua agenda: a sua sai por "consultar_agenda", e ela nao aparece aqui. COM "vendedora", a agenda daquela pessoa — "como esta o dia da Marina", "a Beatriz tem contato amanha". SEM "vendedora", a agenda de TODA a equipe de uma vez, uma linha por pessoa — use assim para "a agenda de hoje da equipe toda", "quem tem contato marcado hoje", "como esta o dia do time". NAO peca os nomes um a um e NAO diga que so da para consultar uma por vez: omitir o campo ja traz todas. CHAME MESMO SEM SABER O PERIODO: a ferramenta tambem e quem confirma se a vendedora existe, e perguntar o periodo antes daria a entender que ela existe. Passe o nome como veio na conversa; se houver mais de uma com aquele nome, ou nenhuma, a ferramenta avisa e ai voce pergunta.',
  input_schema: {
    type: 'object',
    properties: {
      vendedora: {
        type: 'string',
        description:
          'Nome da vendedora, como falado. OMITA para a equipe inteira — nao invente um nome quando a pergunta for do time.',
      },
      periodo: {
        type: 'string',
        enum: ['HOJE', 'AMANHA', 'SEMANA'],
        description:
          'HOJE = o que ainda vem hoje; AMANHA = o dia seguinte inteiro; SEMANA = os proximos sete dias. Omita se nao souber — assume HOJE, e voce diz na resposta que olhou o dia de hoje.',
      },
    },
  },
};

const GESTAO_VENDAS_TOOL: Anthropic.Tool = {
  name: 'vendas_de_vendedora',
  description:
    'Consulta QUANTAS vendas uma vendedora fez e QUANTO faturou num periodo — tres numeros, nenhuma linha. ' +
    'Use para "quanto a Marina vendeu essa semana", "como foi o mes da Beatriz", "qual o faturamento dela". ' +
    'NAO E A FERRAMENTA DE "AS VENDAS": "me traga as vendas da Camila", "as vendas da Ylka em 2025" e "me lista as vendas" pedem a LISTA, e a lista e o vendas_detalhadas — que ja traz o total junto. Responder com o resumo a quem pediu as vendas obriga a pessoa a pedir de novo. ' +
    'CHAME MESMO SEM SABER O PERIODO: e tambem esta ferramenta que confirma se a vendedora existe. Para comparar a equipe inteira, use panorama_da_equipe.',
  input_schema: {
    type: 'object',
    properties: {
      vendedora: {
        type: 'string',
        description: 'Nome da vendedora, como falado.',
      },
      periodo: {
        type: 'string',
        enum: ['HOJE', 'SEMANA', 'MES'],
        description:
          'HOJE = desde a meia-noite; SEMANA = os ultimos sete dias; MES = os ultimos trinta dias. Omita se nao souber — assume SEMANA, e voce diz na resposta qual recorte usou.',
      },
      ...DATAS_LIVRES,
    },
    required: ['vendedora'],
  },
};

const GESTAO_METAS_TOOL: Anthropic.Tool = {
  name: 'metas_de_vendedora',
  description:
    'Consulta as metas de UMA vendedora: alvo, quanto realizou, quanto falta e se bateu. Use para "a Marina bateu a meta?", "quanto falta pra meta da Beatriz".',
  input_schema: {
    type: 'object',
    properties: {
      vendedora: {
        type: 'string',
        description: 'Nome da vendedora, como falado.',
      },
    },
    required: ['vendedora'],
  },
};

/**
 * A MESMA FERRAMENTA, COM A EMPRESA — 26/10/2026.
 *
 * Duas versoes do mesmo `name`, como no `itens_mais_vendidos`: quem ve a
 * loja recebe a que aceita `empresa`; quem nao ve, a de sempre. A primeira
 * barreira do escopo e esta, e a segunda esta no handler.
 */
const GESTAO_VENDAS_DETALHADAS_COM_EMPRESA_TOOL: Anthropic.Tool = {
  ...GESTAO_VENDAS_DETALHADAS_TOOL,
  description:
    GESTAO_VENDAS_DETALHADAS_TOOL.description +
    ' A EMPRESA DO GRUPO TAMBEM SERVE DE RECORTE, sozinha: "as vendas de SP", "o que a MP vendeu esse ano". Informe `empresa` com o nome como a pessoa falou.',
  input_schema: {
    ...GESTAO_VENDAS_DETALHADAS_TOOL.input_schema,
    properties: {
      ...(GESTAO_VENDAS_DETALHADAS_TOOL.input_schema.properties as Record<
        string,
        unknown
      >),
      empresa: {
        type: 'string',
        description:
          'Nome da empresa ou filial do grupo como veio na conversa ("SP", "MP Comercio"). Serve de recorte sozinho.',
      },
    },
  },
};

const GESTAO_PANORAMA_TOOL: Anthropic.Tool = {
  name: 'panorama_da_equipe',
  description:
    'Compara a equipe num periodo, da maior para a menor, com VENDAS, PECAS e faturamento de cada uma. Use quando a pergunta for sobre a equipe e nao sobre uma pessoa — "como foi a semana da equipe", "quem vendeu mais esse mes", "quem vendeu mais pecas", "quem esta atras". Responde as tres perguntas de uma vez: quem fez mais VENDAS, quem vendeu mais PECAS e quem FATUROU mais podem ser pessoas diferentes. Quem vendeu no periodo aparece, mesmo tendo saido depois; quem continua na equipe e nao vendeu aparece no fim.',
  input_schema: {
    type: 'object',
    properties: {
      periodo: {
        type: 'string',
        enum: ['HOJE', 'SEMANA', 'MES'],
        description:
          'HOJE, SEMANA (sete dias) ou MES — o mes do CALENDARIO, do dia 1 ate agora, que e o que se compara com a meta.',
      },
      ...DATAS_LIVRES,
    },
    required: [],
  },
};

/**
 * O QUE MAIS SAIU — 25/09/2026, e ela nao existia.
 *
 * Das 29 ferramentas, a unica que falava de produto era `consultar_produtos`,
 * que responde preco e estoque: catalogo, nao historico. "Qual peca mais
 * vendeu em agosto" nao tinha como ser respondido.
 *
 * ORDENA POR VALOR, e nao por quantidade: numa joalheria a peca que sai dez
 * vezes costuma ser a mais barata da vitrine, e "o que mais vendeu" no sentido
 * que interessa a gestao e o que mais FATUROU.
 */
const GESTAO_ITENS_TOOL: Anthropic.Tool = {
  name: 'itens_mais_vendidos',
  description:
    'As pecas que mais faturaram num periodo, da maior para a menor, com quantidade e valor. Use para "qual peca mais vendeu", "o que mais saiu esse mes", "quais as pecas do mes". Devolve 10 por padrao; se ela pedir outro numero ("me da o top 5"), passe em `limite`. Com `vendedora`, so as pecas que AQUELA vendedora vendeu.',
  input_schema: {
    type: 'object',
    properties: {
      periodo: {
        type: 'string',
        enum: ['HOJE', 'ONTEM', 'SEMANA', 'MES', 'ANO'],
        description:
          'HOJE (o padrao), ONTEM, SEMANA (sete dias), MES ou ANO — mes e ano sao os do CALENDARIO, nao janelas moveis.',
      },
      limite: {
        type: 'number',
        description: 'Quantas pecas listar. Padrao 10, teto 30.',
      },
      vendedora: {
        type: 'string',
        description:
          'Nome de uma vendedora, como veio na conversa, para recortar so as pecas dela. Omita para a loja inteira.',
      },
      ...DATAS_LIVRES,
    },
    required: [],
  },
};

/**
 * A MESMA FERRAMENTA, PARA QUEM NAO VE A LOJA — 28/09/2026.
 *
 * Quem gerencia as vendedoras (papel GERENTE_VENDAS, sem `analytics:read`)
 * pergunta "o que a Camila mais vendeu" e nunca "o que a loja mais vendeu": o
 * `itens_mais_vendidos` sem vendedora e a unica das 17 ferramentas de gestao
 * que responde sobre a loja inteira, em dinheiro.
 *
 * ==========================================================================
 * E UMA SEGUNDA TOOL, E NAO UM AVISO NO SYSTEM PROMPT.
 *
 * Instruir o modelo a "nao perguntar pela loja" seria regra de prompt, e prompt
 * nao e permissao: basta a conversa tomar outro rumo para ele tentar. Aqui a
 * pergunta nao chega a existir — o `required` faz a propria API recusar a
 * chamada sem vendedora.
 *
 * E o mesmo principio do canal da vendedora, onde o escopo e AUSENCIA DE
 * CAMINHO e nao regra escrita: la nenhuma ferramenta aceita "de quem".
 * ==========================================================================
 *
 * A descricao tambem muda, e nao so o `required`. Ela e o que o modelo le para
 * decidir se a ferramenta serve: deixar "omita para a loja inteira" ali faria
 * ele oferecer a quem nao pode, e depois se desculpar.
 */
const GESTAO_ITENS_DA_VENDEDORA_TOOL: Anthropic.Tool = {
  name: 'itens_mais_vendidos',
  description:
    'As pecas que uma VENDEDORA mais faturou num periodo, da maior para a menor, com quantidade e valor. Use para "o que a Camila mais vendeu esse mes", "quais pecas sairam com a Marina". Devolve 10 por padrao; se ela pedir outro numero ("me da o top 5"), passe em `limite`. SEMPRE exige a vendedora — esta consulta nao responde pela loja inteira. Se ela perguntar "o que mais vendeu" sem dizer de quem, pergunte de qual vendedora.',
  input_schema: {
    type: 'object',
    properties: {
      periodo: {
        type: 'string',
        enum: ['HOJE', 'ONTEM', 'SEMANA', 'MES', 'ANO'],
        description:
          'HOJE (o padrao), ONTEM, SEMANA (sete dias), MES ou ANO — mes e ano sao os do CALENDARIO, nao janelas moveis.',
      },
      limite: {
        type: 'number',
        description: 'Quantas pecas listar. Padrao 10, teto 30.',
      },
      vendedora: {
        type: 'string',
        description: 'Nome da vendedora, como veio na conversa.',
      },
      ...DATAS_LIVRES,
    },
    required: ['vendedora'],
  },
};

/**
 * QUEM MAIS VENDE UM TIPO DE PECA — 28/09/2026.
 *
 * ==========================================================================
 * A PERGUNTA QUE NENHUMA DAS OUTRAS RESPONDIA.
 *
 * "Qual a vendedora que mais vende brinco?" caia num vao: o
 * `panorama_da_equipe` soma TUDO que cada uma vendeu, sem separar tipo, e o
 * `itens_mais_vendidos` separa tipo mas agrupa por PECA. A agente respondia
 * "nao da para cruzar", e estava certa.
 *
 * ORDENADO POR QUANTIDADE, ao contrario das outras: "quem mais vende brinco"
 * espera "a Aline, 23 brincos". O valor vai na mesma linha.
 * ==========================================================================
 */
const GESTAO_POR_FAMILIA_TOOL: Anthropic.Tool = {
  name: 'quem_mais_vende',
  description:
    'O ranking das vendedoras para UM tipo de peca, da que mais vendeu para a que menos vendeu, com quantidade e valor. Conta PECAS, nao faturamento — e a devolucao ja esta abatida. Aceita QUALQUER tipo do catalogo, que tem dezenas: alem de brinco, anel, colar e pulseira, existem pingente, piercing, solitario, argolas e tambem decoracao (vaso, vela, livro, bowl). Se o nome nao existir, a resposta traz a lista. NUNCA SOME VARIOS TIPOS A MAO para chegar a um total por vendedora: para isso existe o panorama_da_equipe, que ja conta TODAS as pecas de TODAS as familias numa consulta so. ' +
    'O ESTILO CONTA COMO O TIPO DA PECA: um colar riviera conta como COLAR, um brinco solitario conta como BRINCO. Se ela estranhar que o numero de colares subiu em relacao a uma resposta antiga, foi isso — antes o estilo era contado a parte, e as pecas ficavam de fora do proprio tipo. Para contar um ESTILO sozinho, peca "riviera" ou "solitario" como familia. ' +
    'PARA A QUEBRA INTEIRA por tipo, sem vendedora, use vendas_por_tipo_de_peca.',
  input_schema: {
    type: 'object',
    properties: {
      familia: {
        type: 'string',
        description:
          'O tipo de peca, como a pessoa falou. Vale QUALQUER um do catalogo, e os exemplos sao so exemplos: brinco, anel, colar, pulseira, pingente, piercing, solitario, argolas, e tambem decoracao como vaso, vela e livro. Se o nome nao existir, a resposta traz a lista dos que existem — repasse e pergunte qual.',
      },
      periodo: {
        type: 'string',
        enum: ['HOJE', 'ONTEM', 'SEMANA', 'MES', 'ANO'],
        description:
          'MES (o padrao) e ANO sao os do CALENDARIO. Para um mes especifico de um ano passado — "outubro de 2025" — use `de` e `ate`.',
      },
      mes: {
        type: 'number',
        description:
          'De 1 a 12 — use quando ela disser um mes SEM ano: "em outubro", "nos meses de dezembro", "no natal". Traz TODOS os anos, quebrado por ano ("outubro/2025 — Fulana: 4 brincos"). Com `mes`, o `periodo` e as datas sao ignorados. Para UM outubro especifico — "outubro de 2025" — use `de` e `ate` em vez deste campo.',
      },
      limite: {
        type: 'number',
        description:
          'Quantas vendedoras listar. Padrao 10. Com `mes`, e quantas POR ANO, e o padrao e 1 — so a campea de cada ano.',
      },
      ...DATAS_LIVRES,
    },
    required: ['familia'],
  },
};

/**
 * OS COMBINADOS — ANA-16 e ANA-18, 28/09/2026.
 *
 * ==========================================================================
 * "GUARDAR" E O VERBO, E ELE E DELIBERADO.
 *
 * Nao e "criar alerta" nem "configurar aviso": a agente guarda e LEMBRA, e nao
 * dispara sozinha. Chamar a ferramenta de alerta faria o modelo prometer o que
 * ela nao faz — e quem combinasse "me avise as 8h" esperaria o telefone tocar.
 *
 * A descricao diz isso com todas as letras porque e a unica coisa que o modelo
 * le antes de decidir usar.
 * ==========================================================================
 */
const GUARDAR_COMBINADO_TOOL: Anthropic.Tool = {
  name: 'guardar_combinado',
  description:
    'Guarda uma instrucao que a equipe combinou com voce, para nao esquecer entre conversas nem depois de o sistema reiniciar. Use quando disserem "de agora em diante...", "sempre que...", "lembre que...", "combinado: ...". VOCE GUARDA E LEMBRA — nao passa a avisar ninguem sozinha, porque voce so age quando alguem escreve. Se o combinado for um aviso automatico, guarde e diga isso.',
  input_schema: {
    type: 'object',
    properties: {
      texto: {
        type: 'string',
        description:
          'O combinado, na forma mais curta que preserve o sentido. Ate 300 caracteres. Escreva do jeito que a pessoa reconheceria depois — e o texto que ela vai ver quando pedir a lista.',
      },
    },
    required: ['texto'],
  },
};

const LISTAR_COMBINADOS_TOOL: Anthropic.Tool = {
  name: 'listar_combinados',
  description:
    'Lista o que ja foi combinado com voce, numerado. Use quando perguntarem "o que voce lembra?", "quais combinados a gente tem?", "o que eu ja te pedi?" — e SEMPRE antes de esquecer algum, porque o numero para esquecer vem desta lista.',
  input_schema: { type: 'object', properties: {} },
};

const ESQUECER_COMBINADO_TOOL: Anthropic.Tool = {
  name: 'esquecer_combinado',
  description:
    'Desfaz um combinado, pelo numero que apareceu em `listar_combinados`. Use quando pedirem "esquece aquilo", "pode tirar o segundo", "nao precisa mais me avisar disso". CHAME `listar_combinados` ANTES se voce nao acabou de mostrar a lista — o numero e a posicao nela, e chutar apaga o combinado errado.',
  input_schema: {
    type: 'object',
    properties: {
      numero: {
        type: 'number',
        description: 'A posicao na lista, comecando em 1.',
      },
    },
    required: ['numero'],
  },
};

/**
 * ==========================================================================
 * OS LEMBRETES PESSOAIS — 30/09/2026.
 *
 * A DESCRICAO PRECISA SEPARAR LEMBRETE DE COMBINADO, porque a agente
 * confundia os dois. Em 30/09 pediram "me lembra de falar com as vendedoras
 * daqui a 20 minutos" e ela ofereceu guardar um COMBINADO — que e regra
 * permanente e so faria ela repetir a frase quando a pessoa voltasse.
 *
 *   combinado — vale SEMPRE, em toda conversa, ate mandarem esquecer
 *   lembrete  — toca UMA vez, na hora marcada, e vai atras da pessoa
 *
 * A persona tem uma linha dizendo o mesmo. As duas existem porque a descricao
 * da ferramenta e o que o modelo le na hora de ESCOLHER, e a persona e o que
 * ele leu antes de comecar.
 * ==========================================================================
 */
const GUARDAR_LEMBRETE_TOOL: Anthropic.Tool = {
  name: 'guardar_lembrete',
  description:
    'Guarda um lembrete PESSOAL de quem esta falando com voce, e voce manda a mensagem na hora marcada. Use para "me lembra amanha de...", "me avisa as 15h que...", "nao me deixa esquecer de...". VOCE VAI MANDAR SOZINHA na hora — isto nao e combinado, que so vale quando a pessoa volta a perguntar. O lembrete e so dela: ninguem mais ve nem recebe. Serve para qualquer assunto, de trabalho ou nao. ' +
    'CHAME VARIAS VEZES NA MESMA MENSAGEM, ate vinte, quando ela colar uma agenda com varios compromissos: UM LEMBRETE PARA CADA UM, de uma vez. NUNCA peca para ela repetir um por um. ' +
    'ANTES DE GUARDAR, quando houver mais de tres, DIGA O QUE ENTENDEU: quantos compromissos achou, quais tem hora e quais nao tem — e pergunte as horas que faltam TODAS DE UMA VEZ, nao uma pergunta por compromisso. ' +
    'NAO GUARDE o que nao e compromisso: "feriado", "sem evento", "nao tem aula nesse dia" e observacao sao contexto, nao lembrete.',
  input_schema: {
    type: 'object',
    properties: {
      texto: {
        type: 'string',
        description:
          'O que lembrar, nas palavras DELA. Ate 400 caracteres. Nao reescreva em linguagem formal — ela vai receber isto de volta e precisa reconhecer. Inclua a HORA DO COMPROMISSO aqui quando o aviso for antes dele ("16:30h consulta da Stella"), senao ela recebe o aviso sem saber para quando e.',
      },
      quandoIso: {
        type: 'string',
        description:
          'A HORA DE AVISAR — nao a hora do compromisso. ISO 8601 com fuso (ex.: 2026-10-01T09:00:00-03:00), calculado a partir da data e hora de hoje informadas acima. ' +
          'O DESLOCAMENTO E O QUE ELA DISSER, e voce faz a conta: "me avisa uma hora antes" de um compromisso as 16:30 e 15:30; "15 minutos antes" das 7:40 e 7:25. ' +
          'Quando ela mandar uma LISTA e um unico horario de aviso ("me avisa amanha as 08 de tudo isso"), use esse horario em todos. ' +
          'Se ela nao disser a hora do compromisso NEM a do aviso, PERGUNTE antes de chamar — nunca escolha uma.',
      },
    },
    required: ['texto', 'quandoIso'],
  },
};

const MEUS_LEMBRETES_TOOL: Anthropic.Tool = {
  name: 'meus_lembretes',
  description:
    'Lista os lembretes que a pessoa falando com voce tem guardados, numerados e com a hora de cada um. Use para "quais meus lembretes?", "o que eu tenho marcado?" — e sempre que precisar do numero para remarcar ou cancelar. So aparecem os dela.',
  input_schema: { type: 'object', properties: {} },
};

const REMARCAR_LEMBRETE_TOOL: Anthropic.Tool = {
  name: 'remarcar_lembrete',
  description:
    'Muda a hora de um lembrete que ela ja guardou. Use para "adia aquele da Faby para sexta", "muda o horario do lembrete das 9". Se mais de um lembrete casar com o que ela disse, a ferramenta NAO escolhe: devolve a lista para voce perguntar qual.',
  input_schema: {
    type: 'object',
    properties: {
      qual: {
        type: 'string',
        description:
          'Qual lembrete: um trecho do texto dele ("o da Faby") ou a POSICAO na lista de meus_lembretes ("2"). Prefira o trecho de texto quando ela disse do que se trata.',
      },
      quandoIso: {
        type: 'string',
        description:
          'A nova hora, em ISO 8601 com fuso. Se ela nao disser a hora, PERGUNTE — nunca escolha uma.',
      },
    },
    required: ['qual', 'quandoIso'],
  },
};

const CANCELAR_LEMBRETE_TOOL: Anthropic.Tool = {
  name: 'cancelar_lembrete',
  description:
    'Cancela um lembrete dela, que entao nao toca mais. Use para "pode tirar aquele do bolo", "cancela o lembrete de sexta", "nao precisa mais me avisar disso". Se mais de um casar, a ferramenta devolve a lista em vez de escolher — pergunte qual.',
  input_schema: {
    type: 'object',
    properties: {
      qual: {
        type: 'string',
        description:
          'Qual lembrete: um trecho do texto dele ou a POSICAO na lista de meus_lembretes.',
      },
    },
    required: ['qual'],
  },
};

const GESTAO_CARTEIRA_TOOL: Anthropic.Tool = {
  name: 'carteira_de_vendedora',
  description:
    'Lista os clientes DA CARTEIRA de uma vendedora que estao ha tempo sem comprar, do mais parado para o menos, e diz QUANTOS existem no total. Use para "quem esta parado na carteira do Thiago", "quem a Marina deveria procurar". Inclui quem nunca comprou. Vem ate 20 por vez: havendo mais, continue com `a_partir_de` ate acabar a lista.',
  input_schema: {
    type: 'object',
    properties: {
      vendedora: {
        type: 'string',
        description: 'Nome da vendedora, como falado.',
      },
      meses: {
        type: 'integer',
        description: 'Quantos meses sem comprar. Omita para usar 6.',
      },
      a_partir_de: {
        type: 'integer',
        description:
          'Quantos clientes PULAR, para continuar uma lista ja comecada. Omita na primeira vez. Quando a resposta disser "estes sao o 1o ao 20o de 97", peca os proximos com 20; depois 40, e assim ate acabar.',
      },
    },
    required: ['vendedora'],
  },
};

/**
 * AS COMPRAS DE CADA CLIENTE, ANO A ANO — 27/10/2026.
 *
 * A DESCRICAO AVISA PARA NAO CHAMAR DUAS VEZES, e isso nao e zelo: a
 * regra de 02/10 manda chamar uma vez por periodo quando a pergunta cita
 * dois ("agosto e setembro"), porque a janela unica devolve a soma. Aqui
 * a quebra ja vem dentro — e duas chamadas fariam a segunda tabela
 * escrever por cima da primeira, deixando o PDF com um ano so.
 */
const GESTAO_CLIENTES_POR_ANO_TOOL: Anthropic.Tool = {
  name: 'compras_por_ano',
  description:
    'Lista, por CLIENTE que comprou com uma vendedora, quantas pecas ele comprou DELA em CADA ANO, o valor de cada ano e o total. Use para "as compras dos clientes da Ylka em 2025 e 2026", "quanto cada cliente dela comprou por ano", "a lista dos clientes dela com as pecas de cada ano". Vem em ordem ALFABETICA, e o arquivo leva a lista inteira. Sem periodo, traz o ano passado e este. NAO CHAME UMA VEZ POR ANO: a quebra por ano ja vem dentro, numa tabela so.',
  input_schema: {
    type: 'object',
    properties: {
      vendedora: {
        type: 'string',
        description: 'Nome da vendedora, como falado.',
      },
      de: {
        type: 'string',
        description:
          'Inicio do periodo, AAAA-MM-DD. "2025 e 2026" e de=2025-01-01 e ate=2026-12-31 — os dois anos de uma vez, e nao duas chamadas.',
      },
      ate: {
        type: 'string',
        description: 'Fim do periodo, AAAA-MM-DD. Sempre junto com `de`.',
      },
    },
    required: ['vendedora'],
  },
};

const GESTAO_MELHORES_TOOL: Anthropic.Tool = {
  name: 'melhores_da_vendedora',
  description:
    'Lista os clientes que mais compraram COM uma vendedora, do maior para o menor, contando so as vendas dela, e diz quantos compraram no total. Sem categoria conta COMPRAS; com categoria conta PECAS daquele tipo ("quem comprou mais aneis com a Marina"). A lista vem curta — havendo mais, diga o total e ofereca refinar.',
  input_schema: {
    type: 'object',
    properties: {
      vendedora: {
        type: 'string',
        description: 'Nome da vendedora, como falado.',
      },
      categoria: {
        type: 'string',
        description:
          'Categoria da peca, no singular: "Anel", "Colar", "Brinco", "Pulseira", "Pingente", "Alianca". Omita para contar todas as compras.',
      },
      ultimos_meses: {
        type: 'integer',
        description:
          'Recorte de periodo, em meses, contado de hoje para tras. Para um ano ou um mes FECHADO use `de` e `ate`.',
      },
      de: {
        type: 'string',
        description:
          'Inicio do periodo, AAAA-MM-DD. Com `ate`, faz o recorte fechado: "em 2025" e de=2025-01-01, ate=2025-12-31.',
      },
      ate: {
        type: 'string',
        description: 'Fim do periodo, AAAA-MM-DD. Sempre junto com `de`.',
      },
    },
    required: ['vendedora'],
  },
};

/**
 * OS CLIENTES OURO DA LOJA — 09/10/2026.
 *
 * ==========================================================================
 * `vendedora` E OPCIONAL AQUI, AO CONTRARIO DAS OUTRAS DA GESTAO.
 *
 * "Me lista os clientes Ouro" e uma pergunta da LOJA, e foi assim que a
 * gestora pediu. As outras ferramentas de gestao exigem o nome porque a
 * pergunta e sempre sobre alguem; esta nao. Exigir o nome aqui faria o modelo
 * INVENTAR uma vendedora para poder chamar a ferramenta.
 * ==========================================================================
 *
 * E O DESPACHO DIZ QUANTOS NAO TEM VENDEDORA: medido em 09/10, 19 dos 48
 * clientes Ouro nao tem dona na carteira — 40% deles, e metade do valor.
 * Somar "os Ouro de cada vendedora" da 29. Sem esse numero a resposta
 * pareceria completa e estaria errada.
 */
const GESTAO_FIDELIDADE_TOOL: Anthropic.Tool = {
  name: 'clientes_por_fidelidade',
  description:
    'Lista os clientes por nivel de fidelidade — Ouro, Prata, Bronze — com quantas compras, quanto ja gastou, quando comprou pela ultima vez e de quem e a lista. ' +
    `O nivel e por NUMERO DE COMPRAS: Ouro e ${nivelEmPalavras('Ouro')}. E a MESMA classificacao do cartao "Clientes Ouro" do painel, e o numero bate com ele. ` +
    'Use para "me lista os clientes Ouro", "quem sao os clientes mais fieis", "quais Ouro pararam de comprar", "os Ouro da Marina". ' +
    'Sem nome de vendedora traz a LOJA INTEIRA, e o nivel conta as compras do cliente na loja — e o numero do painel. ' +
    'COM nome, conta so as vendas DAQUELA vendedora, entao o nivel pode divergir do painel; a excecao e "Sem compras", que volta a olhar a lista dela inteira, senao a resposta seria sempre nenhum. ' +
    'O valor mostrado JA ABATE devolucao. Nao traz telefone.',
  input_schema: {
    type: 'object',
    properties: {
      ...CAMPOS_DE_FIDELIDADE,
      vendedora: {
        type: 'string',
        description:
          'Nome da vendedora, como falado, para ver so a carteira dela. ' +
          'OMITA para a loja inteira — e o padrao, e a maioria das perguntas.',
      },
    },
  },
};

/**
 * ATRIBUIR UM CLIENTE SEM DONA A UMA VENDEDORA — 09/10/2026.
 *
 * ==========================================================================
 * UMA DAS POUCAS QUE ESCREVEM, E A DESCRICAO PRECISA DIZER O LIMITE.
 *
 * Se ela nao disser "SO quem esta sem vendedora", o modelo vai OFERECER
 * transferencia — "quer que eu passe a Maria para a Beatriz?" — e a gestao
 * vai pedir. A ferramenta recusaria depois, mas a oferta ja teria sido feita,
 * e quem ouviu "posso fazer isso" nao entende o "nao" que vem em seguida.
 *
 * A recusa existe de verdade no `WHERE` da escrita. Isto aqui e para a
 * conversa nao prometer o que o banco nao vai cumprir.
 * ==========================================================================
 */
const GESTAO_ATRIBUIR_VENDEDORA_TOOL: Anthropic.Tool = {
  name: 'atribuir_vendedora_ao_cliente',
  description:
    'Coloca um cliente QUE ESTA SEM VENDEDORA na carteira de uma vendedora. ' +
    'Use quando a gestao disser de quem e um cliente que apareceu "sem vendedora" numa lista — "esse cliente e da Marina", "a primeira da lista e da Ylka". ' +
    'SO PREENCHE QUEM ESTA EM BRANCO: se o cliente ja tem vendedora, ela NAO e trocada e a ferramenta responde de quem e. ' +
    'NUNCA ofereca transferir cliente de uma vendedora para outra — isso e feito no painel, nao por aqui. ' +
    'Use o nome do cliente o mais completo possivel: com homonimo a ferramenta nao grava e pede para escolher.',
  input_schema: {
    type: 'object',
    properties: {
      cliente: {
        type: 'string',
        description:
          'Nome do cliente, como aparece na lista. Quanto mais completo, menos chance de homonimo.',
      },
      vendedora: {
        type: 'string',
        description: 'Nome da vendedora que recebe o cliente, como falado.',
      },
    },
    required: ['cliente', 'vendedora'],
  },
};

/**
 * A ESTRATEGIA DE VENDAS — RF38, 22/10/2026.
 *
 * ==========================================================================
 * SAO DUAS FERRAMENTAS COM O MESMO DOSSIE POR TRAS, e a diferenca nao e
 * cosmetica: a da VENDEDORA nao tem parametro, e e isso que mantem o escopo
 * — nao ha onde dizer de quem. A da GESTAO exige o nome, e passa pelo mesmo
 * portao das outras leituras por vendedora: quem gerencia um time so alcanca
 * o time dela.
 *
 * A DESCRICAO DIZ QUE ELA ESCREVE O PLANO, e nao que a ferramenta o escreve.
 * O que volta e materia-prima — vendas do mes, meta, clientes parados, quem
 * compra neste mes, o que ela mais vendeu. O plano e a redacao em cima disso,
 * e e trabalho do modelo. O dado e nosso; a opiniao e dele.
 * ==========================================================================
 */
/**
 * O QUE SE PEDE AO MODELO DEPOIS DO DOSSIE — RF38.
 *
 * Fica numa constante porque as duas ferramentas pedem a MESMA coisa, e duas
 * copias divergiriam no dia em que uma fosse ajustada. E a ultima frase e a
 * que mais importa: o plano e opiniao, os nomes e numeros nao sao.
 */
const PEDIDO_DO_PLANO =
  'Agora ESCREVA O PLANO em cima disto: por quem comecar e por que, o que ' +
  'oferecer a cada grupo, e onde esta a chance mais proxima. Fale como quem ' +
  'conhece a carteira, e nao como relatorio. Os nomes, as datas e os numeros ' +
  'sao os de cima — nao invente nenhum, e nao arredonde valor.';

const ESTRATEGIA_VENDEDORA_TOOL: Anthropic.Tool = {
  name: 'estrategia_de_vendas',
  description:
    'Traz a materia-prima para montar o PLANO DE VENDAS dela: como ela esta no mes, a meta, os clientes da carteira dela parados ha mais de 90 dias, os que costumam comprar NESTE mes do ano, e o que ela mais vendeu nos ultimos 12 meses. ' +
    'Use quando ela pedir "monte uma estrategia de venda para mim", "o que eu foco esta semana", "me ajuda a vender mais", "quem eu devo procurar". ' +
    'Depois de receber, ESCREVA O PLANO: quem procurar primeiro e por que, o que oferecer a cada grupo, e onde esta a chance mais proxima. Use os nomes e numeros como vieram, sem inventar nenhum. ' +
    'Nao e consulta de numero solto: para "quantas vendas eu fiz" use consultar_vendas.',
  input_schema: { type: 'object', properties: {} },
};

const GESTAO_ESTRATEGIA_TOOL: Anthropic.Tool = {
  name: 'estrategia_de_vendedora',
  description:
    'A mesma materia-prima do plano de vendas, de UMA vendedora da equipe: como ela esta no mes, a meta, os clientes parados da carteira dela, os que compram neste mes do ano, e o que ela mais vendeu. ' +
    'Use quando pedirem "monte uma estrategia de vendas para a Camila", "o que a Fernanda deveria focar", "ajuda a montar o plano dela". ' +
    'Depois de receber, ESCREVA O PLANO com base no perfil dela — quem procurar, o que oferecer, onde esta a chance mais proxima. Use os nomes e numeros exatamente como vieram. ' +
    'Informe SEMPRE de qual vendedora e: sem nome nao ha plano.',
  input_schema: {
    type: 'object',
    properties: {
      vendedora: {
        type: 'string',
        description: 'Nome da vendedora, como veio na conversa.',
      },
    },
    required: ['vendedora'],
  },
};

/**
 * CRIAR CATALOGO PELA CONVERSA — 22/10/2026.
 *
 * ==========================================================================
 * PERGUNTA SO O NOME. O RESTO E PADRAO, E ELA MUDA DEPOIS.
 *
 * A primeira versao pedia tambem o estilo, e o Lucas cortou no mesmo dia:
 * *"pergunta o basico, nome do catalogo; o resto deixa padrao e depois ela
 * muda"*. Uma pergunta a mais por catalogo parece pouca coisa — e e
 * exatamente o que transforma conversa em formulario.
 *
 * O padrao nao e ausencia: sem observacao a montagem sai branca, grade de
 * oito, que foi decisao dele em 16/09.
 * ==========================================================================
 */
/**
 * O CATALOGO EM PDF — RF47, 22/10/2026.
 *
 * ==========================================================================
 * É O TRABALHO QUE HOJE SAI DO SISTEMA E VAI PARA O CHATGPT.
 *
 * Ela sobe as fotos la, pede "cria um pdf para enviar para as clientes" e
 * recebe o arquivo. Aqui as fotos JA ESTAO no catalogo, e o PDF e so
 * empilha-las — *"as fotos ja sao a pagina inteira, e os precos ja estao nas
 * fotos"*.
 *
 * A DESCRICAO DIZ QUE A CAPA E UMA DAS FOTOS, e nao um desenho novo: o
 * modelo nao gera imagem. Se ela pedir uma capa que nao existe, a resposta
 * certa e perguntar qual das fotos ela quer na frente.
 * ==========================================================================
 */
const GESTAO_PDF_CATALOGO_TOOL: Anthropic.Tool = {
  name: 'gerar_pdf_do_catalogo',
  description:
    'Monta o PDF de um CATALOGO, UMA FOTO POR PAGINA, e manda na conversa. ' +
    'Use quando a conversa for sobre um catalogo: "monta o catalogo em pdf", "manda o catalogo para eu enviar as clientes", "gera o pdf do 0042", ou logo depois de criar um catalogo ou por pecas nele. ' +
    'SO ESTA QUANDO HOUVER CATALOGO. Se a ultima coisa foi uma CONSULTA — as fotos de uma peca, uma lista de clientes, as vendas —, "gera um pdf" NAO e esta ferramenta: e o "mandar_relatorio", que manda em arquivo o que voce acabou de mostrar. Nao pergunte "de qual catalogo?" quando ninguem falou de catalogo. ' +
    'As fotos ja estao no catalogo e ja trazem o preco na imagem — este PDF nao escreve nada por cima delas. ' +
    'A CAPA E PADRAO: a primeira foto do catalogo abre o PDF com a marca e o nome do catalogo escritos por cima, e a peca continua aparecendo na pagina dela. NAO pergunte nada disso. ' +
    'SE O CATALOGO JA TIVER UMA IMAGEM DE CAPA — aquela que ela mandou dizendo "essa e a capa" —, e essa que abre o PDF, e ela NAO se repete como pagina de peca. ' +
    'So preencha quando ela PEDIR: "capa" com o CODIGO da peca que ela quer na frente — a REFERENCIA, no jargao dela —, e "texto_capa" com o que ela quer escrito ("tira o Under 25k e poe News"). ' +
    'Voce NAO cria imagem nova: se ela pedir uma capa desenhada, diga que da para escolher uma das fotos como abertura.',
  input_schema: {
    type: 'object',
    properties: {
      catalogo: {
        type: 'string',
        description: 'O numero ("0042") ou o nome do catalogo, como ela disse.',
      },
      capa: {
        type: 'string',
        description:
          'O CODIGO da peca cuja foto abre o PDF — a REFERENCIA, como ela chama —, SO se ela escolher outra. Sem isso, e a primeira do catalogo.',
      },
      texto_capa: {
        type: 'string',
        description:
          'O que vai ESCRITO sobre a capa, SO quando ela disser — "News", "New Opala". Sem isso vale o nome do catalogo.',
      },
    },
    required: ['catalogo'],
  },
};

const GESTAO_CRIAR_CATALOGO_TOOL: Anthropic.Tool = {
  name: 'criar_catalogo',
  description:
    'Cria um catalogo NOVO, ja liberado para receber fotos, e opcionalmente ja POE as pecas dentro, com as fotos que elas tem cadastradas. ' +
    'Use quando pedirem "cria um catalogo", "abre um catalogo de dia das maes", "coloca essas pecas num catalogo chamado X". ' +
    'PERGUNTE SO O NOME, e so se ela nao disser — todo catalogo precisa de um. ' +
    'NAO pergunte estilo, tema nem formato: tudo isso tem padrao e ela muda depois. So preencha se ela mesma falar. ' +
    'Se ela disser "ESSAS pecas", "as que voce listou", "as da lista", mande usar_ultima_lista=true e NAO redigite os codigos: eu os leio da lista que acabei de devolver, inteira. ' +
    'Use "pecas" so quando ela NOMEAR os codigos na frase ("coloca a AN2568 e a GD5478") — e ela chama o codigo da peca de REFERENCIA: "poe as referencias AN2568 e GD5478" e a mesma coisa. ' +
    'Nao use para mandar foto para um catalogo que ja existe — para isso ela so manda a foto dizendo de qual catalogo e.',
  input_schema: {
    type: 'object',
    properties: {
      nome: {
        type: 'string',
        description:
          'Como o catalogo se chama — "Dia das Maes 2026", "Alianças". E por ele que ela manda as fotos depois.',
      },
      tema: {
        type: 'string',
        description: 'O assunto da campanha, se ela disser. Opcional.',
      },
      formato: {
        type: 'string',
        enum: ['9:16', '16:9'],
        description:
          '9:16 e o padrao (story, vertical). So mande 16:9 se ela pedir horizontal.',
      },
      estilo: {
        type: 'string',
        description:
          'O padrao visual EM PALAVRAS, SO se ela descrever por conta propria (fundo, luz, enquadramento, fonte). NAO pergunte por ele: sem estilo o catalogo sai com o padrao da casa.',
      },
      usar_ultima_lista: {
        type: 'boolean',
        description:
          'true quando ela se referir as pecas da ULTIMA lista ("essas", "as que voce listou", "essas referencias"). Os codigos — as REFERENCIAS, no jargao dela — saem da lista guardada, inteira: nao os redigite.',
      },
      pecas: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Codigos das pecas que ELA nomeou na frase, como vieram ("AN2568") — e ela chama isso de REFERENCIA. Nao use junto de usar_ultima_lista.',
      },
    },
    required: ['nome'],
  },
};

/**
 * O RECADO DA GESTAO PARA A EQUIPE — 30/11/2026.
 *
 * ==========================================================================
 * DUAS FERRAMENTAS PARA UMA ACAO, E ISSO E O DESENHO.
 *
 * `preparar_aviso` devolve a previa e um CODIGO; `enviar_aviso` so anda com
 * aquele codigo. O modelo nao consegue inventar um, porque so o preparo
 * devolve — e e isso que impede o recado de sair para sete celulares sem
 * ninguem ter visto o texto. Nao ha como desfazer um WhatsApp entregue.
 *
 * AJUSTAR E PREPARAR DE NOVO. Nao existe "editar o rascunho": cada preparo
 * substitui o anterior no banco (indice unico parcial) e o codigo velho morre
 * com ele. E o que da "muda quantas vezes quiser" sem estado nenhum na
 * conversa.
 * ==========================================================================
 */
const PREPARAR_AVISO_TOOL: Anthropic.Tool = {
  name: 'preparar_aviso',
  description:
    'Monta a PREVIA de um recado da gestao para as vendedoras e devolve um codigo. NAO ENVIA NADA. ' +
    'Use quando ela quiser avisar a equipe: "avisa as meninas que...", "manda um recado para as vendedoras", "comunica o recesso". ' +
    'E PARA UMA SO TAMBEM: "manda uma mensagem para a Aline: Feliz Natal", "avisa a Keyciane que o pedido chegou" — e recado de uma pessoa, com ela em "vendedoras". NAO recuse dizendo que o canal e so da administracao: o recado sai POR VOCE, pela Helena. ' +
    'Use quando ela DER o texto: na primeira vez, e de novo quando ela AJUSTAR. "ajusta o texto para X", "muda o texto", "troca para X", "deixa X em vez de Y" DEPOIS de uma previa de recado sao AJUSTE DO RECADO: prepare de novo com o texto novo, SEM PERGUNTAR se e recado ou capa de catalogo — a conversa ja disse. ' +
    'NAO prepare de novo so para enviar — para enviar, use o enviar_aviso com o codigo que eu ja devolvi. ' +
    'NAO REESCREVA O TEXTO DELA: mande em "texto" exatamente o que ela digitou, com a pontuacao e o espacamento dela. Nao corrija, nao resuma, nao melhore. Eu monto o envelope ("Aviso de Fernanda:") e as aspas — nao os escreva. ' +
    'Depois mostre a previa a ela do jeito que eu devolver e pergunte UMA VEZ se pode enviar. Uma confirmacao basta: nao invente segunda checagem, nao repita a previa, nao peca para ela confirmar de novo. ' +
    'Use "vendedoras" SO quando ela ESTREITAR ("so para a Maria e a Joana"). Se ela nao disser para quem, e para TODAS — nao pergunte para quem. ' +
    'E NAO QUESTIONE A CONTAGEM que eu devolver: se ela pediu para todas e so uma alcanca, manda e ponto, e DEPOIS do envio voce diz quantas receberam. Nao compare o plural da frase dela com o numero, e nunca ofereca "verificar a situacao das outras".',
  input_schema: {
    type: 'object',
    properties: {
      texto: {
        type: 'string',
        description:
          'O recado como ELA escreveu, palavra por palavra. Sem o "Aviso da ..." e sem aspas: eu ponho.',
      },
      vendedoras: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Nomes, SO quando ela limitar a algumas. Omita quando for para todas — e o caso normal.',
      },
    },
    required: ['texto'],
  },
};

const ENVIAR_AVISO_TOOL: Anthropic.Tool = {
  name: 'enviar_aviso',
  description:
    'Envia, pela Helena, o recado que o preparar_aviso ja montou. Use ASSIM QUE ela confirmar a previa ("pode", "pode mandar", "manda", "isso mesmo", "sim") — e so isso, sem preparar de novo e sem pedir mais nenhuma confirmacao. ' +
    'NA CONFIRMACAO DELA, CHAME SEM ARGUMENTO NENHUM: eu mando a previa que ela acabou de aprovar. Passe o codigo apenas se tiver um na mao e quiser ser explicito — e nunca INVENTE um. ' +
    'Se nao houver previa, chame preparar_aviso primeiro e mostre a previa — nao envie direto. ' +
    'Depois, repasse o resultado como eu devolver, inclusive quem nao recebeu: nao diga que foi para todas se eu disser que uma ficou de fora.',
  input_schema: {
    type: 'object',
    properties: {
      codigo: {
        type: 'string',
        description:
          'O codigo que o preparar_aviso devolveu, como veio. OMITA na confirmacao dela: sem codigo eu mando a previa aprovada.',
      },
    },
  },
};

const CONSULTAR_AVISOS_TOOL: Anthropic.Tool = {
  name: 'consultar_avisos',
  description:
    'Os recados que a gestao ja enviou para as vendedoras: quando saiu, para quem foi, quem nao recebeu, e o texto que saiu. ' +
    'Use para "o recado de ontem foi para quem?", "o que eu avisei essa semana?", "a Maria recebeu o aviso?". ' +
    'Nao serve para enviar nem para preparar. E NAO diz se a vendedora LEU — so se a mensagem saiu do nosso lado.',
  input_schema: {
    type: 'object',
    properties: {
      dias: {
        type: 'number',
        description:
          'Quantos dias para tras. Omita para os ultimos 7, que e o padrao.',
      },
    },
  },
};

/**
 * O AJUSTE DO CATALOGO PELA CONVERSA — RF47, 23/10/2026.
 *
 * ==========================================================================
 * O QUE ESTE CATALOGO TEM PARA AJUSTAR SAO DUAS COISAS: o NOME, que e o texto
 * da capa, e QUAIS PECAS ficam. Nada de tema, formato ou cor — o PDF empilha
 * as fotos como elas sao, e os precos ja estao nelas.
 *
 * A CAPA NAO ESTA AQUI DE PROPOSITO. Trocar a capa por imagem nova e mandar a
 * imagem dizendo que e a capa; escolher uma das PECAS como abertura e
 * parametro do `gerar_pdf_do_catalogo`. Um terceiro caminho so faria o modelo
 * escolher errado entre tres.
 * ==========================================================================
 */
const GESTAO_AJUSTAR_CATALOGO_TOOL: Anthropic.Tool = {
  name: 'ajustar_catalogo',
  description:
    'Muda um catalogo que JA EXISTE: o nome dele, e as pecas que ficam de fora. ' +
    'Use quando pedirem "muda o nome do catalogo para X", "troca o nome desse catalogo", "tira a AN2568 desse catalogo", "nao quero mais essa peca no catalogo". ' +
    'O NOME E O QUE VAI ESCRITO NA CAPA do PDF — mudar o nome muda a capa do proximo PDF. ' +
    'Em "tirar" mande os CODIGOS das pecas — a REFERENCIA, no jargao dela: "tira a referencia AN2568 desse catalogo". Elas saem da edicao e do PDF, e da para devolver pelo painel: nada e apagado. ' +
    'NAO use para criar catalogo (criar_catalogo), para gerar o PDF (gerar_pdf_do_catalogo) nem para trocar a capa — a capa nova ela manda como imagem, dizendo que e a capa. ' +
    'E NAO use para ajustar o texto de um RECADO para as vendedoras: "ajusta o texto" depois de uma previa de recado e preparar_aviso de novo, e nao mexe em catalogo nenhum. So entre aqui quando houver um CATALOGO na conversa.',
  input_schema: {
    type: 'object',
    properties: {
      catalogo: {
        type: 'string',
        description: 'O numero ("0042") ou o nome do catalogo, como ela disse.',
      },
      nome: {
        type: 'string',
        description:
          'O nome NOVO do catalogo, so quando ela pedir para trocar. E ele que vai escrito na capa.',
      },
      tirar: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Codigos das pecas que saem do catalogo, como ela disse ("AN2568") — e ela chama o codigo da peca de REFERENCIA. So o que ela nomear.',
      },
    },
    required: ['catalogo'],
  },
};

/**
 * OS CAMPOS DA FAIXA DE VALOR, dos dois canais — 13/10/2026.
 *
 * O PERIODO E EM DATAS, e nao num enum de "trimestre"/"semestre": o modelo ja
 * converte "primeiro trimestre de 2025" em 01/01 e 31/03, do mesmo jeito que
 * converte "amanha as 17h" para agendar. Um enum novo cobriria quatro casos e
 * deixaria de fora "de maio a setembro", que e a mesma pergunta.
 */
const CAMPOS_DE_FAIXA_DE_VALOR = {
  valor_minimo: {
    type: 'integer' as const,
    description:
      'Valor minimo DA PECA, em reais. "acima de 100 mil" e 100000. A faixa e da PECA e nao da venda: um documento de 120 mil com duas pecas de 60 NAO tem peca acima de 100 mil.',
  },
  valor_maximo: {
    type: 'integer' as const,
    description:
      'Valor maximo DA PECA, em reais. Use junto com o minimo para "entre 50 e 100 mil", ou sozinho para "ate 50 mil".',
  },
  de: {
    type: 'string' as const,
    description:
      'Inicio do periodo, AAAA-MM-DD. Converta o que ela disser: "2025" comeca em 2025-01-01, "agosto de 2024" em 2024-08-01, "primeiro trimestre de 2025" em 2025-01-01, "segundo semestre de 2024" em 2024-07-01. SEMPRE junto com o fim.',
  },
  ate: {
    type: 'string' as const,
    description:
      'Fim do periodo, AAAA-MM-DD, INCLUSIVO. "2025" termina em 2025-12-31, "agosto de 2024" em 2024-08-31, "primeiro trimestre" em 2025-03-31, "primeiro semestre" em 2025-06-30. SEMPRE junto com o inicio.',
  },
  a_partir_de: {
    type: 'integer' as const,
    description:
      'Quantas pecas ja foram mostradas, para pedir a pagina seguinte. O despacho diz o valor exato. Omita na primeira chamada.',
  },
};

/**
 * AS QUEBRAS DA PROPRIA VENDEDORA — 17/11/2026.
 *
 * ==========================================================================
 * "QUANTAS PEROLAS VENDI?"
 *
 * Pedido do Lucas ao corrigir o roteiro: pela Helena a vendedora pergunta das
 * PROPRIAS vendas. Nenhuma das tres tem campo de vendedora — o escopo sai do
 * contexto, como no `minhas_pecas_por_valor` e nos lembretes.
 * ==========================================================================
 */
const MINHAS_VENDAS_POR_PEDRA_TOOL: Anthropic.Tool = {
  name: 'minhas_vendas_por_pedra',
  description:
    'Quanto VOCE, a vendedora com quem estou falando, vendeu de CADA PEDRA — diamante, esmeralda, safira, rubi, topazio, perola e as demais. Use para "quantas perolas vendi", "quantos diamantes vendi", "quantas pedras eu vendi", "vendi mais esmeralda ou safira". Devolve TODAS as pedras de uma vez: para uma pedra so, leia a linha dela. ' +
    'UMA PECA COM DUAS PEDRAS CONTA NAS DUAS, e a `nota` explica isso com o numero de pecas — REPASSE A NOTA. ' +
    'SO AS VENDAS DELA. Se ela perguntar das de outra pessoa, diga que por aqui voce ve as dela — sem falar de permissao nem de acesso. ' +
    'Sem periodo e o historico inteiro dela, e e o padrao certo quando ela nao disser recorte. Para comparar com o ano passado use `compararAnoAnterior`.',
  input_schema: {
    type: 'object',
    properties: {
      periodo: {
        type: 'string',
        enum: ['HOJE', 'ONTEM', 'SEMANA', 'MES', 'ANO'],
        description: 'Recorte de tempo. Omita para o historico inteiro.',
      },
      compararAnoAnterior: {
        type: 'boolean',
        description:
          'true para comparar com o ano passado. O mesmo dia e mes nos dois anos, automaticamente.',
      },
      ...DATAS_LIVRES,
    },
    required: [],
  },
};

/** "Quantos colares eu vendi?" — a irma por tipo de peca. */
const MINHAS_VENDAS_POR_TIPO_TOOL: Anthropic.Tool = {
  name: 'minhas_vendas_por_tipo',
  description:
    'Quantas PECAS DE CADA TIPO voce vendeu — colar, brinco, anel, pulseira, pingente, piercing —, com o total de joia ja somado. Use para "quantos colares eu vendi", "quantas pecas vendi de cada tipo", "o que eu mais vendi em quantidade". ' +
    'O TOTAL DE JOIA JA VEM PRONTO: nunca some os tipos a mao. O que nao e joia vem separado em `foraDaJoia`. ' +
    'SO AS VENDAS DELA. Sem periodo e o historico inteiro dela. Para comparar com o ano passado use `compararAnoAnterior`, e NAO chame duas vezes.',
  input_schema: {
    type: 'object',
    properties: {
      periodo: {
        type: 'string',
        enum: ['HOJE', 'ONTEM', 'SEMANA', 'MES', 'ANO'],
        description: 'Recorte de tempo. Omita para o historico inteiro.',
      },
      compararAnoAnterior: {
        type: 'boolean',
        description: 'true para comparar com o ano passado.',
      },
      ...DATAS_LIVRES,
    },
    required: [],
  },
};

/** "Vendi mais ouro branco ou amarelo?" — a irma por metal. */
const MINHAS_VENDAS_POR_METAL_TOOL: Anthropic.Tool = {
  name: 'minhas_vendas_por_metal',
  description:
    'Quanto VOCE vendeu de cada tipo de ouro — branco, amarelo, rose, negro e platina —, com quantidade de pecas e valor. Use para "vendi mais ouro branco ou amarelo", "quanto saiu de OB para mim esse ano". ' +
    'A LINHA "Sem classificacao de metal" NAO E UM METAL: sao pecas cujo cadastro nao diz o material. REPASSE ESSA LINHA sempre que ela vier. ' +
    'SO AS VENDAS DELA. Sem periodo e o historico inteiro dela.',
  input_schema: {
    type: 'object',
    properties: {
      periodo: {
        type: 'string',
        enum: ['HOJE', 'ONTEM', 'SEMANA', 'MES', 'ANO'],
        description: 'Recorte de tempo. Omita para o historico inteiro.',
      },
      ...DATAS_LIVRES,
    },
    required: [],
  },
};
/**
 * AS PECAS DELA NUMA FAIXA DE VALOR — 13/10/2026.
 *
 * Sem escopo no schema, como as outras da vendedora: o recorte vem do telefone
 * dela, resolvido antes de a conversa comecar.
 */
const MINHAS_PECAS_POR_VALOR_TOOL: Anthropic.Tool = {
  name: 'minhas_pecas_por_valor',
  description:
    'Conta e lista as PECAS QUE ELA VENDEU numa faixa de valor, num periodo. Use para "quantas pecas acima de 100 mil eu vendi em 2025", "minhas vendas acima de 50 mil no primeiro trimestre". ' +
    'A faixa e do valor DA PECA. Diz quantas pecas, quanto somaram e quantas voltaram por devolucao. So enxerga as vendas dela.',
  input_schema: {
    type: 'object',
    properties: { ...CAMPOS_DE_FAIXA_DE_VALOR },
    quantas: {
      type: 'integer',
      description:
        'QUANTAS ela pediu. OMITA quando ela nao disser numero — sem isto a lista inteira sai, que e o padrao. Mande o numero so no pedido explicito: "me mostra as 5 maiores".',
    },
  },
};

/**
 * AS PECAS DA LOJA NUMA FAIXA DE VALOR — 13/10/2026.
 *
 * ==========================================================================
 * UMA FERRAMENTA, DUAS PERGUNTAS — e e de proposito.
 *
 * "Quantas pecas acima de 100 mil vendemos em 2025" e "qual vendedora vendeu
 * mais pecas acima de 150 mil" sao a MESMA consulta vista de dois angulos. Por
 * isso a resposta traz SEMPRE a quebra por vendedora junto do total: duas
 * ferramentas para isso seriam duas chances de divergir no mesmo numero.
 *
 * E `vendedora` e OPCIONAL, como no `clientes_por_fidelidade`: a pergunta da
 * loja e a mais comum, e exigir o nome faria o modelo inventar um.
 * ==========================================================================
 */
const GESTAO_PECAS_POR_VALOR_TOOL: Anthropic.Tool = {
  name: 'pecas_por_valor',
  description:
    'Conta e lista as PECAS VENDIDAS numa faixa de valor, num periodo, e quebra por vendedora. Use para "quantas pecas acima de 100 mil vendemos em 2025", "qual vendedora vendeu mais pecas acima de 150 mil", "pecas entre 50 e 100 mil em agosto de 2024". ' +
    'A faixa e do valor DA PECA, e nao do documento. Diz quantas pecas, quanto somaram, quantas voltaram por devolucao e quanto cada vendedora fez. ' +
    'Sem nome de vendedora traz a LOJA INTEIRA — e e assim na maioria das perguntas.',
  input_schema: {
    type: 'object',
    properties: {
      quantas: {
        type: 'integer',
        description:
          'QUANTAS ela pediu. OMITA quando ela nao disser numero — sem isto a lista inteira sai, que e o padrao. Mande o numero so no pedido explicito: "me mostra as 5 maiores".',
      },
      ...CAMPOS_DE_FAIXA_DE_VALOR,
      vendedora: {
        type: 'string',
        description:
          'Nome da vendedora, como falado, para ver so as vendas dela. OMITA para a loja inteira.',
      },
    },
  },
};

const GESTAO_LEADS_TOOL: Anthropic.Tool = {
  name: 'listar_leads',
  description:
    'Lista os LEADS que terminaram a triagem e ainda esperam ser encaminhados a uma vendedora, com o que cada um procura e ha quanto tempo espera. Use para "que leads estao esperando", "tem lead pendente?", "o que ficou para encaminhar". Nao traz telefone.',
  input_schema: {
    type: 'object' as const,
    properties: {},
  },
};

const GESTAO_VENDEDORAS_TOOL: Anthropic.Tool = {
  name: 'listar_vendedoras',
  description:
    'Lista as vendedoras ATIVAS da equipe — a lista JA VEM FILTRADA, entao diga "vendedoras ativas" e nunca apresente o numero como se fosse o cadastro inteiro. Traz, de cada uma, a disponibilidade, as especialidades e SE O CELULAR DELA ESTA CONECTADO ao sistema. A primeira linha da resposta e o resumo (quantas ativas, quantas conectadas): repasse-o. ESTAR ATIVA NO CADASTRO E DIFERENTE DE TER O CELULAR CONECTADO — sem a conexao o sistema nao enxerga as conversas dela com cliente, e toda metrica de atendimento dela fica vazia. Quando a resposta disser que NENHUMA esta conectada, diga isso com todas as letras: e a explicacao de por que nao ha dado de atendimento. Use para "quais sao as minhas vendedoras", "quem esta disponivel", "para quem eu posso encaminhar" — e sempre que a usuaria precisar escolher uma pessoa e nao souber os nomes. Nao traz venda, meta nem telefone.',
  input_schema: {
    type: 'object' as const,
    properties: {},
  },
};

const GESTAO_ENCAMINHAR_LEAD_TOOL: Anthropic.Tool = {
  name: 'encaminhar_lead',
  description:
    'Encaminha para uma vendedora um LEAD que terminou a triagem — a resposta ao aviso "Chegou um lead novo... para qual vendedora encaminho?". Use quando a usuaria disser para quem mandar: "manda pro Thiago", "encaminha a Marina para a Cintia". Passe o nome da vendedora como ela falou; o nome do lead so se ela disser qual, porque com um unico lead esperando o sistema ja sabe de quem se trata. ISTO E PARA LEAD, nao para cliente da casa: cliente com carteira usa avisar_vendedora.',
  input_schema: {
    type: 'object' as const,
    properties: {
      vendedora: {
        type: 'string',
        description: 'Nome da vendedora, como a usuaria falou.',
      },
      lead: {
        type: 'string',
        description:
          'Nome do lead, quando a usuaria disser qual. Omita se ela nao disse.',
      },
      quando: {
        type: 'string',
        description:
          'Horario combinado, COMO A USUARIA FALOU: "hoje as 14h", "amanha de manha". Vai como recado para a vendedora — NAO agenda nem cobra nada. Omita se ela nao mencionou horario; nunca invente um.',
      },
    },
    required: ['vendedora'],
  },
};

const GESTAO_CARTEIRA_CLIENTE_TOOL: Anthropic.Tool = {
  name: 'de_quem_e_o_cliente',
  description:
    'Diz em qual carteira um cliente esta, ou seja, de qual vendedora ele e. Use para "de quem e a Renata Gomes", "quem atende esse cliente". Esta informacao e exclusiva da administracao.',
  input_schema: {
    type: 'object',
    properties: {
      cliente: { type: 'string', description: 'Nome do cliente, como falado.' },
    },
    required: ['cliente'],
  },
};

/**
 * `AAAA-MM-DD` — a data que o modelo manda, conferida antes de virar consulta.
 *
 * ==========================================================================
 * CONSTANTE COM NOME, E NAO LITERAL EMBUTIDO, PORQUE ELA JA ESTEVE ERRADA.
 *
 * Ate 29/09/2026 o teste era `/^d{4}-d{2}-d{2}$/` — as barras do `\d` tinham
 * sumido. Aquilo casa com o texto literal "dddd-dd-dd" e com data nenhuma:
 * TODA data pedida caia no `undefined` EM SILENCIO e virava hoje. Perguntar
 * "como foi o dia da Aline no dia 25?" devolvia os numeros de HOJE, sem aviso
 * de que a data tinha sido ignorada — a pior forma de errar, porque a resposta
 * parece certa.
 *
 * Um literal enfiado no meio de uma chamada nao tem como ser testado; uma
 * constante exportada tem, e o teste esta em `data-iso.spec.ts`.
 * ==========================================================================
 */
export const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

const GESTAO_DIA_DA_VENDEDORA_TOOL: Anthropic.Tool = {
  name: 'dia_da_vendedora',
  description:
    'O DIA DE UMA VENDEDORA num resumo: com quantas PESSOAS ela falou pelo WhatsApp — clientes cadastradas E numeros que o sistema ainda nao identificou —, quantas escreveram e ainda nao foram respondidas, os contatos que ela marcou e para que horas, o que vendeu, o que fechou e o que venceu sem resposta. Use para "como esta o canal da Marina", "como foi o dia da Bianca", "a Renata falou com alguem hoje". DUAS ATENCOES: (1) isto NAO le o texto das conversas dela — os numeros sao exatos, mas nao ha como dizer O QUE a pessoa quer, entao nao invente conteudo de conversa; (2) numero "ainda NAO identificado" NAO pode ser chamado de cliente: repasse como esta. Para saber quem esta conversando NESTE MOMENTO, use conversas_agora.',
  input_schema: {
    type: 'object',
    properties: {
      vendedora: {
        type: 'string',
        description: 'Nome da vendedora, como falado.',
      },
      dia: {
        type: 'string',
        description:
          'Dia no formato AAAA-MM-DD. Omita para hoje. Nao recua sozinho para um dia com movimento: dia parado responde "nada".',
      },
    },
    required: ['vendedora'],
  },
};

/**
 * A DESCRICAO PRECISA DISPUTAR COM O `dia_da_vendedora` — 29/09/2026.
 *
 * As duas respondem a frases parecidas ("a Aline esta com algum cliente?") e o
 * modelo escolhe pela descricao. A diferenca que importa esta na primeira
 * linha de cada uma: esta e AGORA, aquela e O DIA — e o dia leva uma hora para
 * existir, porque so o leitor o escreve.
 */
const GESTAO_CONVERSAS_AGORA_TOOL: Anthropic.Tool = {
  name: 'conversas_agora',
  description:
    'QUEM ESTA CONVERSANDO NESTE MOMENTO no WhatsApp corporativo, ao vivo. Use SEMPRE que a pergunta for sobre o presente: "a Aline esta com algum cliente", "quem esta atendendo agora", "tem alguem conversando", "a Marina esta ocupada". COM "vendedora", so o celular dela; SEM, a loja inteira. IMPORTANTE: esta e a UNICA ferramenta que enxerga a conversa enquanto ela acontece — todas as outras (dia_da_vendedora, funil_de_atendimentos, metricas_de_atendimento) so enxergam depois que o sistema le a conversa, o que acontece uma hora DEPOIS da ultima mensagem. Entao se aqui aparece conversa e la nao aparece nada, NAO ha defeito nenhum: a leitura ainda nao rodou, e e isso que voce deve explicar. LIMITES: nao diz o assunto da conversa (isto e ponteiro, nao texto) e nao afirma que um numero ainda nao identificado e cliente — repasse "nao identificado" como esta.',
  input_schema: {
    type: 'object',
    properties: {
      vendedora: {
        type: 'string',
        description:
          'Nome da vendedora, como falado. OMITA para a loja inteira — nao invente um nome quando a pergunta for geral.',
      },
      minutos: {
        type: 'number',
        description:
          'Quanto tempo atras ainda conta como "agora". Omita para 30 minutos. Use apenas se pedirem outra janela ("na ultima hora" = 60).',
      },
    },
  },
};

const GESTAO_PANORAMA_LEADS_TOOL: Anthropic.Tool = {
  name: 'panorama_de_leads',
  description:
    'A fila de leads da triagem. SEM "vendedora": quantos em cada estado, quem esta esperando encaminhamento (com nome e telefone) e quantos leads foram para cada vendedora. COM "vendedora": TODOS os leads que foram encaminhados para ela — os que ainda estao abertos E os que ela ja resolveu —, cada um com nome, telefone, o que procura, a ocasiao, EM QUE PE ESTA (ainda sem contato, em contato, virou cliente, nao vingou) e a ULTIMA ANOTACAO que ela escreveu. Use quando perguntarem "como estao os leads", "quantos leads a Marina recebeu", "tem lead esperando", "me passa o contato dos leads dela" e TAMBEM para "ela deu baixa em algum lead", "o que aconteceu com os leads dela", "como foi com aquele lead", "algum lead virou cliente". A baixa de lead esta AQUI — nao confunda com atendimento fechado, que e outra coisa e sai no funil. Para encaminhar um lead, use encaminhar_lead.',
  input_schema: {
    type: 'object',
    properties: {
      vendedora: {
        type: 'string',
        description:
          'Nome da vendedora, como falado. OMITA para a fila inteira — nao invente um nome quando a pergunta for geral.',
      },
      status: {
        type: 'string',
        enum: ['NOVO', 'EM_CONTATO', 'VIROU_CLIENTE', 'NAO_VINGOU'],
        description:
          'So os leads neste status da VENDEDORA. `NOVO` e quem ela ainda nao encostou; `EM_CONTATO`, quem ela esta tratando; `VIROU_CLIENTE` e `NAO_VINGOU` sao os que ela JA DEU BAIXA. Use quando a pergunta nomear um ("quem esta apenas em Leads", "quem ela nao tocou ainda", "quantos viraram cliente"). SO VALE COM "vendedora" — sem ela, a fila geral nao e por vendedora. OMITA para os que estao em aberto.',
      },
      dia: {
        type: 'string',
        description:
          'Um dia so, em AAAA-MM-DD, calculado a partir da data de hoje informada no system prompt. Filtra por QUANDO O LEAD ENTROU — nao por quando foi encaminhado. Use para "os leads que entraram hoje". SO VALE COM "vendedora". OMITA para sem recorte de tempo.',
      },
    },
  },
};

/**
 * AS METRICAS DE ATENDIMENTO — ANA-08 a ANA-12, 29/09/2026.
 *
 * ==========================================================================
 * A DESCRICAO DIZ O QUE ELA *NAO* RESPONDE, E ISSO E METADE DO TRABALHO.
 *
 * "Tempo", "media" e "quantos" sao palavras que aparecem em perguntas de
 * VENDA tambem. Sem a fronteira escrita, o modelo chamaria esta ferramenta
 * para "qual o ticket medio" e responderia com numero de atendimento — que e
 * plausivel, errado, e ninguem confere.
 * ==========================================================================
 */
const GESTAO_METRICAS_TOOL: Anthropic.Tool = {
  name: 'metricas_de_atendimento',
  description:
    'Como a equipe ATENDE: tempo medio ate a primeira resposta, duracao media do atendimento, tempo medio ate fechar a venda, quantos leads cada vendedora recebeu e quantas interacoes cada uma registrou. Use para "quanto tempo demoramos para responder", "a equipe esta respondendo rapido", "quanto tempo leva um atendimento", "quantos leads a Marina recebeu", "quem mais interage com cliente", "como foi o atendimento este mes". NAO responde faturamento, ticket medio, quantas pecas foram vendidas nem quem vendeu mais — isso e venda, e sai nas ferramentas de venda. TODA media vem com o TAMANHO DA AMOSTRA junto: repasse esse numero sempre, porque a base ainda e pequena e uma media de dois casos nao e um indicador. Quando vier "sem nenhum caso no periodo", diga exatamente isso — nao invente que foi rapido nem que foi zero.',
  input_schema: {
    type: 'object',
    properties: {
      ...DATAS_LIVRES,
      periodo: {
        type: 'string',
        enum: ['HOJE', 'ONTEM', 'SEMANA', 'MES', 'ANO'],
        description:
          'O atalho, quando nao houver datas. Padrao MES — em HOJE a media quase sempre sai de zero casos e nao diz nada.',
      },
    },
  },
};

/**
 * OS CINCO RANKINGS — ANA-14, 29/09/2026.
 *
 * O `eixo` e o que separa "quem responde mais rapido" (uma linha) de "como
 * esta a equipe" (cinco). Sem ele o modelo devolveria os cinco rankings para
 * uma pergunta que queria um nome.
 */
const GESTAO_RANKINGS_TOOL: Anthropic.Tool = {
  name: 'rankings_de_atendimento',
  description:
    'Quem e a melhor da equipe em CADA aspecto do atendimento: quem responde mais rapido, quem fecha venda em menos tempo, quem mais interage com cliente, quem mais converte lead em venda e quem recebe mais leads. Use para "quem responde mais rapido", "qual vendedora converte melhor", "quem recebe mais lead", "quem atende melhor", "ranking da equipe". NAO responde quem vendeu mais em dinheiro nem quem vendeu mais pecas — isso e venda, e sai nas ferramentas de venda. O tempo de resposta vem no RELOGIO DA LOJA (08h-19h) com o tempo corrido ao lado: repasse os dois quando houver diferenca, porque a diferenca significa que a cliente escreveu fora do horario. Toda posicao vem com o numero de casos: repasse sempre, e quando a resposta disser que alguem ficou de fora por ter poucos casos, diga isso tambem — nao e que ela nao atendeu.',
  input_schema: {
    type: 'object',
    properties: {
      eixo: {
        type: 'string',
        enum: ['RESPOSTA', 'FECHAMENTO', 'INTERACOES', 'CONVERSAO', 'LEADS'],
        description:
          'Qual ranking. OMITA so quando a pergunta for geral ("como esta a equipe") — para uma pergunta especifica, escolha o eixo e devolva uma linha.',
      },
      ...DATAS_LIVRES,
      periodo: {
        type: 'string',
        enum: ['HOJE', 'ONTEM', 'SEMANA', 'MES', 'ANO'],
        description: 'O atalho, quando nao houver datas. Padrao MES.',
      },
    },
  },
};

/**
 * A ANALISE DE TOM — ANA-15, 29/09/2026.
 *
 * A DESCRICAO AVISA DO LIMITE PORQUE ELE E INVISIVEL. A ferramenta le do
 * celular da vendedora na hora, e conversa antiga sai do aparelho: "esta
 * semana" responde, "marco" nao. Sem esse aviso o modelo trataria um
 * "nao encontrei" como "nao houve conversa".
 */
const GESTAO_TOM_TOOL: Anthropic.Tool = {
  name: 'tom_da_conversa',
  description:
    'Como foi o TOM de uma vendedora com uma cliente especifica: atenciosa, seca, apressada, se respondeu o que perguntaram. Use para "como a Marina falou com a dona Cida", "o atendimento dela foi bom", "ela tratou bem essa cliente". EXIGE as duas: o nome da vendedora E o nome da cliente — sem a cliente nao da para responder, e voce deve PERGUNTAR qual em vez de escolher uma. Le a conversa no celular da vendedora NA HORA: so funciona se o numero dela estiver conectado, e so alcanca conversa recente, porque mensagem antiga sai do aparelho e nao fica guardada aqui. Quando a resposta disser isso, repasse — nao conclua que nao houve atendimento. NAO serve para comparar vendedoras nem para ranquear: para isso use rankings_de_atendimento.',
  input_schema: {
    type: 'object',
    properties: {
      vendedora: {
        type: 'string',
        description: 'Nome da vendedora, como falado.',
      },
      cliente: { type: 'string', description: 'Nome da cliente, como falado.' },
    },
    required: ['vendedora', 'cliente'],
  },
};

/**
 * COMPARAR COM OUTROS ANOS — 29/09/2026.
 *
 * A DESCRICAO INSISTE NO CORTE PORQUE ELE E A PARTE QUE ENGANA. Quando o mes
 * ainda corre, a resposta compara ate o MESMO DIA em todos os anos — e traz o
 * mes fechado dos anos passados ao lado. Repassar so um dos dois numeros da
 * uma leitura errada da operacao.
 */
const GESTAO_COMPARAR_ANOS_TOOL: Anthropic.Tool = {
  name: 'comparar_com_outros_anos',
  description:
    'Compara o MESMO recorte atraves dos anos: "como esta setembro comparado aos outros anos", "esse mes foi melhor que ano passado", "como foi esse periodo em 2024". Devolve, por ano: receita, numero de vendas e ticket medio. A base tem de 2023 em diante. Quando o mes ainda esta correndo, a comparacao e CORTADA NO MESMO DIA em todos os anos — repasse isso, porque comparar mes parcial com mes inteiro faz o ano atual sempre parecer pior. Nesses casos vem tambem o MES FECHADO dos anos anteriores: diga os dois ("ate o dia 29 estamos X% abaixo; setembro passado fechou em Y"). Use `mes` para um mes inteiro, ou `de`/`ate` para um intervalo de dias que se repete em cada ano. Sem `vendedora`, e a loja.',
  input_schema: {
    type: 'object',
    properties: {
      mes: {
        type: 'integer',
        minimum: 1,
        maximum: 12,
        description:
          'O mes, de 1 a 12. Use quando a pergunta for sobre um mes.',
      },
      ...DATAS_LIVRES,
      vendedora: {
        type: 'string',
        description:
          'Nome da vendedora, como falado. OMITA para a loja inteira.',
      },
    },
  },
};

/**
 * COMPARAR COM O PERIODO ANTERIOR — 29/09/2026.
 *
 * A DESCRICAO PRECISA SEPARAR ESTA DE `comparar_com_outros_anos`, porque as
 * duas respondem "comparado com o que?" e a escolha errada devolve um numero
 * plausivel para outra pergunta.
 */
const GESTAO_COMPARAR_ANTERIOR_TOOL: Anthropic.Tool = {
  name: 'comparar_com_periodo_anterior',
  description:
    'Compara o periodo ATUAL com o IMEDIATAMENTE ANTERIOR: esta semana contra a semana passada, este mes contra o mes passado, este ano contra o ano passado. Traz CLIENTES DISTINTOS, numero de vendas, receita e ticket dos dois lados. Use para "quantos clientes tive essa semana e em relacao a semana passada", "esse mes foi melhor que o passado", "estamos crescendo". NAO confunda com comparar_com_outros_anos, que compara o MESMO mes em ANOS diferentes (setembro/2026 contra setembro/2025) — aqui e sempre contra o periodo logo antes. CLIENTES e VENDAS sao numeros diferentes: a mesma cliente comprando tres vezes conta 1 cliente e 3 vendas; repasse o que perguntaram. Quando o periodo atual ainda esta correndo (mes ou ano), o anterior vem CORTADO NO MESMO PONTO e o total fechado dele vem junto: diga os dois, porque comparar periodo parcial com periodo inteiro faz o atual parecer pior sempre.',
  input_schema: {
    type: 'object',
    properties: {
      periodo: {
        type: 'string',
        enum: ['SEMANA', 'MES', 'ANO'],
        description:
          'SEMANA sao sete dias contando hoje (os dois lados cheios, sem corte). MES e ANO sao do calendario, e o atual esta correndo.',
      },
      ...DATAS_LIVRES,
      vendedora: {
        type: 'string',
        description: 'Nome da vendedora. OMITA para a loja inteira.',
      },
    },
  },
};

const GESTAO_FUNIL_TOOL: Anthropic.Tool = {
  name: 'funil_de_atendimentos',
  description:
    'Como estao os atendimentos EM CURSO agora, por etapa: em negociacao, remarcado, sem conseguir falar, primeiro contato. SEM "vendedora", traz a equipe inteira mais uma linha por vendedora. COM "vendedora", traz so a carteira dela. ' +
    'E TRAZ QUEM SAO — nome do cliente, de qual VENDEDORA, em que etapa, desde quando e quem espera o relato dela. Quando perguntarem QUEM ("quem esta em negociacao?", "quais clientes a Marina tem parados?"), responda com os nomes: eles vem aqui. ' +
    'Use para "como esta o funil", "quantos clientes em negociacao", "o que esta parado", "como esta a carteira da Marina", "quantos atendimentos abertos temos". ' +
    'O recorte por ETAPA responde "quem esta SO em negociacao"; o por DIA responde "o que abriu hoje". Sem etapa e sem dia e o estado de AGORA, e ai nao diga "hoje" nem "esta semana" ao repassar. Nao traz venda, valor nem telefone: para dinheiro use as ferramentas de vendas.',
  input_schema: {
    type: 'object',
    properties: {
      vendedora: {
        type: 'string',
        description:
          'Nome da vendedora, como falado. OMITA para a equipe inteira — nao invente um nome quando a pergunta for geral.',
      },
      etapa: {
        type: 'string',
        enum: ['EM_NEGOCIACAO', 'REMARCADO', 'SEM_CONTATO', 'PRIMEIRO_CONTATO'],
        description:
          'So os atendimentos nesta etapa. Use quando a pergunta nomear uma ("quem esta em negociacao", "quem nao conseguiu falar"). OMITA para todas as etapas.',
      },
      dia: {
        type: 'string',
        description:
          'Um dia so, em AAAA-MM-DD, calculado a partir da data de hoje informada no system prompt. Use para "o que abriu hoje", "os de ontem". Filtra pela data de ABERTURA do atendimento — omita para o estado de agora, sem recorte de tempo.',
      },
    },
  },
};

const GESTAO_FEEDBACKS_TOOL: Anthropic.Tool = {
  name: 'feedbacks_de_vendedora',
  description:
    'Mostra O QUE A VENDEDORA CONTOU sobre os atendimentos dela, nas palavras dela. Use para "qual foi o feedback do Thiago hoje", "o que a Marina disse do atendimento", "como foi com a Luana". Passando o nome do CLIENTE, traz o episodio daquele cliente; sem ele, traz os ultimos feedbacks dela no periodo. Esta informacao e exclusiva da administracao.',
  input_schema: {
    type: 'object',
    properties: {
      vendedora: {
        type: 'string',
        description: 'Nome da vendedora, como falado.',
      },
      cliente: {
        type: 'string',
        description:
          'Nome do cliente, quando a pergunta for sobre UM atendimento especifico. Omita para ver os ultimos feedbacks dela.',
      },
      dias: {
        type: 'number',
        description:
          'Janela em dias. Hoje = 1, esta semana = 7. Omita para os ultimos sete dias.',
      },
    },
    required: ['vendedora'],
  },
};

const GESTAO_AGENDAR_TOOL: Anthropic.Tool = {
  name: 'agendar_para_vendedora',
  description:
    'Marca um contato na agenda de uma vendedora, com um CLIENTE CADASTRADO. SO cliente: e esta ferramenta que decide a CARTEIRA (marcar sem mexer nela ou transferir o cliente para sempre), e lead e fornecedor nao tem carteira — quem marca esses e a propria vendedora, pela Helena. Use quando pedirem para agendar alguem — "agenda a Luana com a Cintia amanha as 15h". Se o cliente for da carteira de OUTRA vendedora, a ferramenta NAO agenda: devolve a pergunta a ser feita, voce repassa e espera a escolha. Depois que a pessoa responder, chame de novo com os MESMOS cliente, vendedora e horario, agora com o `modo`. NUNCA escolha o modo por conta propria — transferir muda a carteira do cliente para sempre.',
  input_schema: {
    type: 'object',
    properties: {
      cliente: {
        type: 'string',
        description:
          'Nome do cliente, como falado — ou o CODIGO dele, quando a ferramenta ja tiver pedido para desempatar homonimos.',
      },
      vendedora: {
        type: 'string',
        description: 'Nome da vendedora que vai atender.',
      },
      quandoIso: {
        type: 'string',
        description:
          'Data e hora combinadas, em ISO 8601 com fuso (ex.: 2026-08-22T15:00:00-03:00). Se nao disserem o horario, PERGUNTE antes de chamar — nunca escolha um.',
      },
      tipo: {
        type: 'string',
        enum: ['VISITA', 'TELEFONEMA', 'REUNIAO', 'ENTREGA', 'FEIRA'],
        description:
          'O que a vendedora vai fazer. VISITA = ela vai ate o cliente; TELEFONEMA = ela liga; REUNIAO = os dois se encontram; ENTREGA = levar ou buscar peca. OMITA se nao disserem: fica TELEFONEMA, que e o caso de sempre.',
      },
      assunto: {
        type: 'string',
        description:
          'O que ela precisa levar na cabeca, nas palavras de quem pediu ("levar o anel para a cliente ver"). Omita se nao disserem — nao resuma nem invente.',
      },
      lugar: {
        type: 'string',
        description:
          'Onde, se disserem ("na loja", "na casa da cliente"). Omita se nao disserem.',
      },
      modo: {
        type: 'string',
        enum: ['OCASIONAL', 'TRANSFERIR'],
        description:
          'So na SEGUNDA chamada, depois de a pessoa responder sobre a carteira. OCASIONAL = marca o contato e o cliente CONTINUA na carteira de origem. TRANSFERIR = marca e MOVE o cliente para a carteira da nova vendedora, valendo dali em diante para tudo. Omita na primeira chamada.',
      },
    },
    required: ['cliente', 'vendedora', 'quandoIso'],
  },
};

/**
 * ==========================================================================
 * A AGENDA DELA — e desde 08/12/2026 ela nao e mais so de cliente.
 *
 * A descricao mudou porque a ferramenta mudou: antes ela exigia um cliente da
 * carteira e MANDAVA RECUSAR nome vindo de `meus_leads` ("lead nao
 * tem cadastro de cliente e a chamada vai falhar"). Era verdade — o
 * compromisso morava nas interacoes do atendimento, e `cliente_id` e NOT
 * NULL.
 *
 * Agora o compromisso e DELA, e o com quem e opcional. Entao a descricao
 * ensina o que a ferramenta FAZ (resolve sozinha entre cliente, lead e
 * fornecedor, e pergunta quando ha dois) em vez de listar o que recusar.
 * ==========================================================================
 */
const AGENDAR_TOOL: Anthropic.Tool = {
  name: 'agendar_contato',
  description:
    'Coloca um compromisso na agenda DELA, e manda o aviso quinze minutos antes. Use quando ela pedir para marcar, agendar ou ser lembrada de algo COM ALGUEM DO TRABALHO ou de um evento de trabalho — "marca a Carla pra sexta as 15h", "agenda uma visita na Safira quinta de manha", "me lembra de ligar pro Aslan amanha as 10", "tem feira em Sao Paulo dia 20". ' +
    'VOCE NAO PRECISA SABER QUEM E: a ferramenta procura o nome na carteira dela, nos leads dela e nos fornecedores, nessa ordem. Se nao achar em nenhum, ela guarda o nome como foi dito ("o contador") e marca igual. Se mais de um casar, ela NAO escolhe: devolve a lista para voce perguntar qual. ' +
    'LEAD PODE, FORNECEDOR PODE, e pessoa sem cadastro tambem — nao recuse nenhum, e nao peca codigo. ' +
    'NAO USE para o que nao tem ninguem do trabalho no meio: "me lembra do dentista as 14h", "me lembra de pagar o boleto" sao LEMBRETE, use "guardar_lembrete". ' +
    'Preencha quandoIso SEMPRE em ISO 8601 com fuso, calculado a partir da data de hoje informada acima. Se ela nao disser um horario, PERGUNTE antes de chamar — nao invente.',
  input_schema: {
    type: 'object',
    properties: {
      tipo: {
        type: 'string',
        enum: ['VISITA', 'TELEFONEMA', 'REUNIAO', 'ENTREGA', 'FEIRA'],
        description:
          'O que e. VISITA = ela vai ate a pessoa; TELEFONEMA = ela liga ("ligar", "me lembra de chamar"); REUNIAO = os dois se encontram para tratar de algo; ENTREGA = levar ou buscar peca; FEIRA = evento. NA DUVIDA ENTRE VISITA E TELEFONEMA, escolha pelo verbo dela, e se ela nao deu verbo nenhum use TELEFONEMA.',
      },
      quandoIso: {
        type: 'string',
        description:
          'O horario combinado em ISO 8601 com fuso, ex.: "2026-08-21T10:00:00-03:00".',
      },
      comQuem: {
        type: 'string',
        description:
          'Com quem, como ela escreveu — cliente, lead, fornecedor ou alguem sem cadastro. Nao complete nem corrija o sobrenome. OMITA quando nao houver com quem: feira, entrega na transportadora, evento.',
      },
      assunto: {
        type: 'string',
        description:
          'O que e, nas palavras dela ("levar o anel para ela ver"). Omita se ela nao disser — nao resuma nem invente.',
      },
      lugar: {
        type: 'string',
        description:
          'Onde, como ela disser ("na casa dela", "na loja", "no ateliê deles"). SE FOR VISITA E ELA NAO DISSER ONDE, PERGUNTE antes de marcar — nem o cliente nem o fornecedor tem endereco no cadastro, e visita sem lugar nao serve para ela se organizar. Para telefonema, reuniao por telefone ou feira, omita sem perguntar.',
      },
    },
    required: ['tipo', 'quandoIso'],
  },
};

/**
 * ==========================================================================
 * REMARCAR E CANCELAR — no molde dos dois de lembrete, de 30/09.
 *
 * Mesma forma de apontar ("o da Rosangela" ou "2"), mesma regra no empate: a
 * ferramenta devolve a lista em vez de escolher. Cancelar o compromisso errado
 * e pior do que perguntar.
 * ==========================================================================
 */
const REMARCAR_COMPROMISSO_TOOL: Anthropic.Tool = {
  name: 'remarcar_compromisso',
  description:
    'Muda a hora de um compromisso que ja esta na agenda dela. Use para "adia a visita da Safira para sexta", "muda a Rosangela para as 16h", "o cliente pediu para remarcar". O compromisso NAO e duplicado: ele muda de hora, e o aviso muda com ele. Se mais de um casar com o que ela disse, a ferramenta devolve a lista — pergunte qual. NO CANAL DA GESTAO ALCANCA TAMBEM A AGENDA DAS VENDEDORAS que ela enxerga: aponte pelo nome da vendedora ("remarca o da Camila para as 16h"), e a vendedora e avisada no WhatsApp dela. A resposta diz de quem era a agenda e se o aviso saiu — repasse as duas coisas.',
  input_schema: {
    type: 'object',
    properties: {
      qual: {
        type: 'string',
        description:
          'Qual compromisso: um trecho do que ela disse ("o da Rosangela", "a visita na Safira", "o da Camila" na gestao) ou a POSICAO na lista que acabou de sair ("2"). Prefira o trecho quando ela disse de quem se trata.',
      },
      quandoIso: {
        type: 'string',
        description:
          'A nova hora, em ISO 8601 com fuso. Se ela nao disser a hora, PERGUNTE — nunca escolha uma.',
      },
    },
    required: ['qual', 'quandoIso'],
  },
};

const CANCELAR_COMPROMISSO_TOOL: Anthropic.Tool = {
  name: 'cancelar_compromisso',
  description:
    'Cancela um compromisso da agenda dela, e o aviso nao sai mais. Use para "desmarca a visita de quinta", "cancela o telefonema da Carla", "nao vou mais na Safira". Se mais de um casar, devolve a lista em vez de escolher — pergunte qual. NO CANAL DA GESTAO ALCANCA TAMBEM A AGENDA DAS VENDEDORAS que ela enxerga: aponte pelo nome da vendedora ("cancela o da Camila"), e a vendedora e avisada no WhatsApp dela. A resposta diz de quem era a agenda e se o aviso saiu — repasse as duas coisas.',
  input_schema: {
    type: 'object',
    properties: {
      qual: {
        type: 'string',
        description:
          'Qual compromisso: um trecho do que ela disse ou a POSICAO na lista de consultar_agenda.',
      },
    },
    required: ['qual'],
  },
};

const RELATO_TOOL: Anthropic.Tool = {
  name: 'registrar_relato',
  description:
    'Registra o que a vendedora acabou de contar sobre o contato dela com o cliente que esta pendente. Use quando a mensagem dela responder "como foi com o cliente" — se falou, se nao conseguiu falar, se o cliente pediu para remarcar, se fechou venda ou desistiu. NAO use para outros assuntos: pergunta sobre agenda, sobre numeros, ou conversa solta nao sao relato. Voce nao precisa passar nada: o sistema le a mensagem original dela.',
  input_schema: { type: 'object', properties: {} },
};

const AVISAR_TOOL: Anthropic.Tool = {
  name: 'avisar_vendedora',
  description:
    'Avisa pelo WhatsApp a vendedora responsavel por um cliente de que ele pediu atendimento. Use quando a usuaria disser algo como "o cliente Henrique quer atendimento, avise a vendedora dele". Voce NAO escolhe a vendedora: o sistema descobre quem e a partir da carteira do cliente. Passe apenas o nome do cliente como a usuaria falou, e o assunto e o horario se ela mencionar.',
  input_schema: {
    type: 'object',
    properties: {
      cliente: {
        type: 'string',
        description:
          'Nome do cliente como a usuaria escreveu. Nao invente sobrenome nem complete o nome.',
      },
      assunto: {
        type: 'string',
        description:
          'O que o cliente procura, em poucas palavras (ex.: "colar de safira"). Omita se a usuaria nao disser.',
      },
      quando: {
        type: 'string',
        description:
          'Horario ou momento combinado, nas palavras da usuaria (ex.: "hoje no fim da tarde"). Omita se ela nao disser.',
      },
      quando_iso: {
        type: 'string',
        description:
          'O MESMO horario em ISO 8601 com fuso (ex.: "2026-08-19T17:00:00-03:00"), calculado a partir da data de hoje informada no system prompt. E o que permite agendar a cobranca. Preencha SEMPRE que houver um horario identificavel; omita se a usuaria falou algo vago como "mais tarde".',
      },
      ocasiao: {
        type: 'string',
        enum: [
          'CASAMENTO',
          'NOIVADO',
          'ANIVERSARIO',
          'FORMATURA',
          'DATA_COMEMORATIVA',
          'AUTOPRESENTE',
          'OUTRO',
        ],
        description:
          'Para qual acontecimento o cliente procura a peca, se a usuaria disser. Nao adivinhe: omita quando ela nao mencionar.',
      },
    },
    required: ['cliente'],
  },
};

interface AvisarToolInput {
  cliente?: unknown;
  assunto?: unknown;
  quando?: unknown;
  quando_iso?: unknown;
  ocasiao?: unknown;
}

// Tetos defensivos para o que vem do modelo e entra no texto enviado a
// vendedora — o `assunto` e o `quando` sao os unicos trechos originados na
// conversa, e uma mensagem de WhatsApp nao tem por que ser longa.
const AVISO_CLIENTE_MAX = 120;
const AVISO_TRECHO_MAX = 160;

interface DemandaToolInput {
  tipo: 'RELATORIO' | 'AJUSTE' | 'DUVIDA' | 'OUTRO';
  descricao: string;
}

// Limite defensivo para a descricao vinda do modelo (espelha o MaxLength do DTO).
const DEMANDA_DESCRICAO_MAX = 4000;

/**
 * Quantas voltas de ferramenta um turno pode dar.
 *
 * ==========================================================================
 * CINCO PORQUE O CUSTO E LINEAR E O SILENCIO ERA TOTAL.
 *
 * Cada volta e uma chamada ao modelo, entao teto alto transforma pergunta mal
 * formulada em conta cara. Mas teto baixo corta pergunta legitima: "e das
 * outras vendedoras?" precisa de duas voltas — uma para saber quem sao, outra
 * para as agendas delas.
 *
 * Cinco cobre com folga o que apareceu na pratica (nenhuma pergunta real
 * passou de tres) e para antes de a conta doer. E o numero nao e o que
 * importa: e que estourar o teto NAO descarta pedido calado, como acontecia
 * — obriga o modelo a responder com o que ja tem.
 * ==========================================================================
 */
const MAX_VOLTAS = 5;

/**
 * As travas de ESCRITA, que valem para o TURNO e nao para a volta.
 *
 * Elas existem contra criacao em massa — inclusive por injecao no texto que um
 * cliente escreveu. Se nascessem a cada volta, um turno de cinco voltas daria
 * cinco demandas, cinco avisos e cinco agendamentos, e a trava viraria enfeite.
 * Por isso viajam por fora do despacho, e nao dentro dele.
 */
/**
 * Quantos compromissos uma mensagem pode marcar.
 *
 * Dez. O do lembrete e vinte, e a diferenca nao e arbitraria: lembrete e uma
 * linha; compromisso com cliente abre ou reaproveita um atendimento e escreve
 * interacoes. Dez cobre a colagem de uma agenda de semana sem transformar uma
 * mensagem em trinta escritas.
 */
const TETO_CONTATOS_POR_TURNO = 10;

interface TetosPorTurno {
  demandaRegistrada: boolean;
  avisoEnviado: boolean;
  /**
   * Quantos compromissos este turno ja marcou. CONTADOR, e nao booleano —
   * virou contador em 08/12/2026 pela MESMA razao que o do lembrete virou em
   * 08/10: "um por mensagem" quebra no uso real. Ela diz "marca a visita na
   * Safira quinta e o telefonema da Carla sexta" numa frase, e o segundo era
   * ignorado em silencio.
   */
  contatosAgendados: number;
  relatoGravado: boolean;
  /**
   * Quantos lembretes este turno ja guardou. CONTADOR, e nao booleano.
   *
   * ========================================================================
   * ERA UM SO POR TURNO, E ISSO QUEBRAVA O USO REAL — 08/10/2026.
   *
   * A gestora mandou a agenda da SEMANA inteira numa colada — sete dias,
   * quatro compromissos com hora — e pediu aviso uma hora antes de cada um.
   * Com o booleano, o primeiro era guardado e os outros recebiam "voce ja
   * guardou um lembrete neste turno": ela teria de repetir um por um, que e
   * exatamente o que ela evitou ao colar o bloco.
   *
   * O TETO CONTINUA EXISTINDO, e pelo motivo de sempre: criacao em massa,
   * inclusive por injecao no texto que um cliente escreveu. Vinte atende uma
   * semana cheia com folga e segue longe de "fila infinita" — e estourar
   * NAO descarta calado: o modelo recebe quantos entraram e o que falta.
   *
   * Remarcar e cancelar continuam FORA de teto: os dois mexem em linha que
   * ja existe, e quem pede "adia esses dois" merece que os dois sejam
   * adiados.
   * ========================================================================
   */
  lembretesGuardados: number;
  /**
   * Quantas carteiras este turno ja atribuiu. CONTADOR, pelo mesmo motivo do
   * lembrete: "a primeira, a terceira e a quinta sao da Ylka" e uso legitimo,
   * e um booleano faria a gestao repetir uma por uma.
   *
   * O TETO existe porque isto ESCREVE em cadastro, e escrita em massa a
   * partir de texto e exatamente o que injecao explora. Dez cobre qualquer
   * pedido real — sao 19 clientes Ouro sem dona na loja inteira.
   */
  carteirasAtribuidas: number;
  /**
   * Os codigos de recado que NASCERAM neste turno.
   *
   * ========================================================================
   * A TRAVA DO "PREPAROU E MANDOU SEM NINGUEM VER" — 30/11/2026.
   *
   * O codigo impede o modelo de INVENTAR um envio. Nao impedia ENCADEAR: numa
   * so mensagem, o laco de rodadas deixava ele preparar, LER O CODIGO no
   * resultado da ferramenta e enviar. A previa que ninguem leu chegaria em
   * sete celulares, sem desfazer — a anti-meta numero um do desenho.
   *
   * ERA UM BOOLEANO, E O BOOLEANO TRAVOU A CONVERSA NO MESMO DIA.
   *
   * A descricao da ferramenta manda PREPARAR SEMPRE antes de enviar, entao
   * todo turno preparava, a flag ficava ligada, e o envio era recusado para
   * sempre. O Lucas viu no local: "Pode" -> "precisa de uma segunda
   * confirmacao" -> "sim" -> "confirma que posso enviar?" -> sem fim.
   *
   * CONJUNTO DE CODIGOS, E NAO FLAG. Preparar de novo com o MESMO texto
   * reaproveita o rascunho e devolve o MESMO codigo — que nao nasceu neste
   * turno, entao o envio passa: e a confirmacao dela. Texto NOVO gera codigo
   * novo, e esse nao sai sem alguem ter lido a previa.
   * ========================================================================
   */
  codigosNascidosAgora: Set<string>;
}

/**
 * Quantos lembretes um turno pode CRIAR.
 *
 * Vinte cobre a agenda de uma semana colada de uma vez (o caso que motivou o
 * numero) e para muito antes de uma injecao conseguir encher a fila — o teto
 * de pendentes por pessoa, no servico, e 50.
 */
const MAX_LEMBRETES_POR_TURNO = 20;

/** Quantas carteiras um turno pode atribuir. Ver `TetosPorTurno`. */
const MAX_CARTEIRAS_POR_TURNO = 10;

/**
 * Os erros que NAO passam sozinhos — ver `executarLeitura`.
 *
 * `QueryFailedError` e do TypeORM e cobre o caso que motivou isto: SQL
 * malformado. Os outros tres sao defeito de codigo puro. Tudo o mais — rede,
 * timeout, WAHA fora do ar, limite da API — e tratado como passageiro, que e
 * o lado seguro de errar: mandar tentar de novo algo que era defeito custa
 * uma tentativa; dizer "esta quebrado" sobre um timeout assusta a toa.
 */
const ERROS_DE_DEFEITO = new Set([
  'QueryFailedError',
  'TypeError',
  'ReferenceError',
  'SyntaxError',
]);

function ehDefeitoDeCodigo(err: unknown): boolean {
  return err instanceof Error && ERROS_DE_DEFEITO.has(err.name);
}

/**
 * O `stop_reason` traduzido no que o canal precisa saber — 09/10/2026.
 *
 * Tres casos, porque tres frases diferentes: o teto cortou antes da primeira
 * palavra, o modelo recusou, ou nenhum dos dois (so blocos nao-texto, que e
 * defeito nosso de montagem). Qualquer outro valor cai em 'outro': a frase
 * generica e honesta, e o log guarda o valor exato.
 */
function motivoDoVazio(
  stop: string | null | undefined,
): 'max_tokens' | 'refusal' | 'outro' {
  if (stop === 'max_tokens') return 'max_tokens';
  if (stop === 'refusal') return 'refusal';
  return 'outro';
}

/** A linha em branco entre dois blocos de texto do modelo. */
const NL_DUPLO = String.fromCharCode(10) + String.fromCharCode(10);

@Injectable()
export class AnthropicClient implements ILlmClient {
  private readonly logger = new Logger(AnthropicClient.name);
  private readonly client: Anthropic;

  constructor(private readonly config: ConfigService) {
    const apiKey = this.config.get<string>('ANTHROPIC_API_KEY');
    // O SDK aceita apiKey vazia na construcao; falha so no request. Logamos
    // para deixar claro em ambiente sem chave (dev) que os agentes nao operam.
    if (!apiKey) {
      this.logger.warn(
        'ANTHROPIC_API_KEY ausente — agentes nao conseguirao responder.',
      );
    }
    this.client = new Anthropic({ apiKey: apiKey ?? '' });
  }

  async chat(params: ChatParams): Promise<ChatResultado> {
    const resp = await this.client.messages.create({
      model: params.model,
      max_tokens: params.maxTokens,
      system: params.system,
      messages: this.toApiMessages(params.mensagens, params.anexos),
    });
    return { texto: this.extrairTexto(resp), tokens: resp.usage.output_tokens };
  }

  async chatComFerramentas(
    params: ChatParams,
  ): Promise<ChatComFerramentasResultado> {
    const apiMessages = this.toApiMessages(params.mensagens, params.anexos);

    // Cada ferramenta so entra quando a aplicacao fornece o handler. O
    // grafico e a excecao historica: nasceu antes dos handlers e vale por
    // padrao, mas o canal de WhatsApp desliga (ver ChatParams.graficos).
    const tools: Anthropic.Tool[] = [];
    if (params.graficos ?? true) tools.push(CHART_TOOL);
    if (params.registrarDemanda) tools.push(DEMANDA_TOOL);
    if (params.avisarVendedora) tools.push(AVISAR_TOOL);
    if (params.consultarAgenda) tools.push(AGENDA_TOOL);
    // SEM RECORTE CONHECIDO, A AGENDA NEM E OFERECIDA — ver
    // `gestaoAgendaDisponivel`. Oferecer e recusar depois seria pior: a
    // agente anuncia o que nao pode entregar.
    if (params.gestaoAgenda && params.gestaoAgendaDisponivel) {
      tools.push(GESTAO_AGENDA_TOOL);
    }
    if (params.gestaoVendas) tools.push(GESTAO_VENDAS_TOOL);
    if (params.gestaoMetas) tools.push(GESTAO_METAS_TOOL);
    if (params.gestaoPorFamilia) tools.push(GESTAO_POR_FAMILIA_TOOL);
    if (params.guardarCombinado) tools.push(GUARDAR_COMBINADO_TOOL);
    if (params.listarCombinados) tools.push(LISTAR_COMBINADOS_TOOL);
    if (params.esquecerCombinado) tools.push(ESQUECER_COMBINADO_TOOL);
    if (params.guardarLembrete) tools.push(GUARDAR_LEMBRETE_TOOL);
    if (params.meusLembretes) tools.push(MEUS_LEMBRETES_TOOL);
    if (params.remarcarLembrete) tools.push(REMARCAR_LEMBRETE_TOOL);
    if (params.cancelarLembrete) tools.push(CANCELAR_LEMBRETE_TOOL);
    if (params.gestaoPanorama) tools.push(GESTAO_PANORAMA_TOOL);
    // Uma OU outra, nunca as duas: elas tem o mesmo `name`, e declarar as duas
    // deixaria o modelo com dois contratos para a mesma ferramenta.
    if (params.gestaoItens) {
      tools.push(
        params.gestaoItensExigeVendedora
          ? GESTAO_ITENS_DA_VENDEDORA_TOOL
          : GESTAO_ITENS_TOOL,
      );
    }
    if (params.gestaoVendasDetalhadas)
      tools.push(
        params.gestaoVendasPorEmpresaDisponivel
          ? GESTAO_VENDAS_DETALHADAS_COM_EMPRESA_TOOL
          : GESTAO_VENDAS_DETALHADAS_TOOL,
      );
    if (params.mandarRelatorio) tools.push(MANDAR_RELATORIO_TOOL);
    // SO PARA QUEM VE A LOJA. O faturamento do grupo nao tem versao estreita,
    // entao a ferramenta nao e oferecida em vez de ser oferecida e recusada.
    if (params.gestaoPorEmpresa && params.gestaoPorEmpresaDisponivel) {
      tools.push(GESTAO_POR_EMPRESA_TOOL);
    }
    // SO PARA QUEM VE A LOJA, pelo mesmo motivo do faturamento por empresa:
    // a quebra do grupo nao tem versao estreita.
    if (params.gestaoValorDasVendas && params.gestaoValorDasVendasDisponivel) {
      tools.push(GESTAO_VALOR_DAS_VENDAS_TOOL);
    }
    if (params.gestaoConsignacoes && params.gestaoConsignacoesDisponivel) {
      tools.push(GESTAO_CONSIGNACOES_TOOL);
    }
    if (params.gestaoDevolucoes && params.gestaoDevolucoesDisponivel) {
      tools.push(GESTAO_DEVOLUCOES_TOOL);
    }
    if (params.gestaoPorMetal && params.gestaoPorMetalDisponivel) {
      tools.push(GESTAO_POR_METAL_TOOL);
    }
    // AS DUAS IRMAS DA QUEBRA POR METAL, e a mesma trava: so para quem ve a
    // loja, porque a quebra do grupo nao tem versao estreita.
    if (params.gestaoPorTipo && params.gestaoPorTipoDisponivel) {
      tools.push(GESTAO_POR_TIPO_TOOL);
    }
    if (params.gestaoPorPedra && params.gestaoPorPedraDisponivel) {
      tools.push(GESTAO_POR_PEDRA_TOOL);
    }
    if (params.gestaoQuemVendePedra && params.gestaoQuemVendePedraDisponivel) {
      tools.push(GESTAO_QUEM_VENDE_PEDRA_TOOL);
    }
    // ====================================================================
    // AS DUAS EPOCAS CONVIVEM — 03/12/2026.
    //
    // A que EXIGE vendedora tem nome proprio, entao entra sempre que o
    // handler existe: quem acumula os dois papeis fica com a dela E com a
    // da equipe, e o modelo escolhe pelo nome que a pessoa usou.
    //
    // A DA LOJA mantem `clientes_por_epoca`, e nela a guarda continua
    // valendo — e o mesmo nome da versao da vendedora, e as duas nunca
    // podem ser declaradas no mesmo turno.
    // ====================================================================
    if (params.gestaoEpoca) {
      if (params.gestaoEpocaExigeVendedora) {
        tools.push(GESTAO_EPOCA_DA_VENDEDORA_TOOL);
      } else if (!params.clientesPorEpoca) {
        tools.push(GESTAO_EPOCA_TOOL);
      }
    }
    // So quando o canal NAO e o da vendedora — os dois usam o mesmo nome.
    if (params.gestaoProdutos && !params.consultarProdutos) {
      tools.push(GESTAO_PRODUTOS_TOOL);
    }
    if (params.gestaoCarteiraDoCliente)
      tools.push(GESTAO_CARTEIRA_CLIENTE_TOOL);
    if (params.gestaoEncaminharLead) tools.push(GESTAO_ENCAMINHAR_LEAD_TOOL);
    if (params.gestaoVendedoras) tools.push(GESTAO_VENDEDORAS_TOOL);
    if (params.gestaoLeads) tools.push(GESTAO_LEADS_TOOL);
    if (params.gestaoCarteira) tools.push(GESTAO_CARTEIRA_TOOL);
    if (params.gestaoMelhores) tools.push(GESTAO_MELHORES_TOOL);
    if (params.gestaoClientesPorAno) tools.push(GESTAO_CLIENTES_POR_ANO_TOOL);
    if (params.gestaoFidelidade) tools.push(GESTAO_FIDELIDADE_TOOL);
    if (params.gestaoPecasPorValor) tools.push(GESTAO_PECAS_POR_VALOR_TOOL);
    if (params.gestaoAtribuirVendedora)
      tools.push(GESTAO_ATRIBUIR_VENDEDORA_TOOL);
    if (params.gestaoCriarCatalogo) tools.push(GESTAO_CRIAR_CATALOGO_TOOL);
    if (params.prepararAviso) tools.push(PREPARAR_AVISO_TOOL);
    if (params.enviarAviso) tools.push(ENVIAR_AVISO_TOOL);
    if (params.consultarAvisos) tools.push(CONSULTAR_AVISOS_TOOL);
    if (params.gestaoPdfDoCatalogo) tools.push(GESTAO_PDF_CATALOGO_TOOL);
    if (params.gestaoAjustarCatalogo) tools.push(GESTAO_AJUSTAR_CATALOGO_TOOL);
    if (params.gestaoEstrategia) tools.push(GESTAO_ESTRATEGIA_TOOL);
    if (params.estrategiaDeVendas) tools.push(ESTRATEGIA_VENDEDORA_TOOL);
    if (params.gestaoAgendar) tools.push(GESTAO_AGENDAR_TOOL);
    if (params.gestaoFeedbacks) tools.push(GESTAO_FEEDBACKS_TOOL);
    if (params.gestaoFunil) tools.push(GESTAO_FUNIL_TOOL);
    if (params.gestaoPanoramaLeads) tools.push(GESTAO_PANORAMA_LEADS_TOOL);
    if (params.gestaoMetricas) tools.push(GESTAO_METRICAS_TOOL);
    if (params.gestaoRankings) tools.push(GESTAO_RANKINGS_TOOL);
    if (params.gestaoTom) tools.push(GESTAO_TOM_TOOL);
    if (params.gestaoCompararAnos) tools.push(GESTAO_COMPARAR_ANOS_TOOL);
    if (params.gestaoCompararAnterior)
      tools.push(GESTAO_COMPARAR_ANTERIOR_TOOL);
    if (params.gestaoDiaDaVendedora) tools.push(GESTAO_DIA_DA_VENDEDORA_TOOL);
    if (params.gestaoConversasAgora) tools.push(GESTAO_CONVERSAS_AGORA_TOOL);
    if (params.registrarRelato) tools.push(RELATO_TOOL);
    if (params.consultarVendas) tools.push(VENDAS_TOOL);
    if (params.consultarMetas) tools.push(METAS_TOOL);
    if (params.consultarProdutos) tools.push(PRODUTOS_TOOL);
    if (params.consultarCarteiraAgora) tools.push(CARTEIRA_AGORA_TOOL);
    if (params.consultarMeusLeads) tools.push(MEUS_LEADS_TOOL);
    if (params.atualizarLead) tools.push(ATUALIZAR_LEAD_TOOL);
    if (params.clientesSemComprar) tools.push(SEM_COMPRAR_TOOL);
    if (params.clientesPorEpoca) tools.push(EPOCA_TOOL);
    if (params.melhoresClientes) tools.push(MELHORES_TOOL);
    if (params.clientesPorFidelidade) tools.push(FIDELIDADE_TOOL);
    if (params.minhasPecasPorValor) tools.push(MINHAS_PECAS_POR_VALOR_TOOL);
    // AS QUEBRAS DELA — 17/11. A presenca do handler e o portao: so o canal
    // da vendedora monta esses tres.
    if (params.minhasVendasPorPedra) {
      tools.push(MINHAS_VENDAS_POR_PEDRA_TOOL);
    }
    if (params.minhasVendasPorTipo) {
      tools.push(MINHAS_VENDAS_POR_TIPO_TOOL);
    }
    if (params.minhasVendasPorMetal) {
      tools.push(MINHAS_VENDAS_POR_METAL_TOOL);
    }
    if (params.agendarContato) tools.push(AGENDAR_TOOL);
    if (params.remarcarCompromisso) tools.push(REMARCAR_COMPROMISSO_TOOL);
    if (params.cancelarCompromisso) tools.push(CANCELAR_COMPROMISSO_TOOL);

    const first = await this.client.messages.create({
      model: params.model,
      max_tokens: params.maxTokens,
      system: params.system,
      tools,
      messages: apiMessages,
    });

    let tokens = first.usage.output_tokens;

    // ======================================================================
    // O LACO DAVA UMA VOLTA SO, E ISSO SUMIA COM PERGUNTA ENCADEADA.
    //
    // Era: pede ferramentas -> roda -> pergunta de novo -> devolve o texto.
    // Se a SEGUNDA resposta tambem pedisse ferramentas, os pedidos eram
    // descartados em silencio, porque `extrairTexto` le so o bloco de texto.
    //
    // O Lucas viu em 29/09: "como esta a agenda da Aline hoje?" respondeu, e
    // "e das outras vendedoras?" devolveu "Vou olhar a agenda de hoje das
    // outras sete." e mais nada. O modelo tinha pedido as outras seis agendas
    // na segunda volta, e ninguem rodou.
    //
    // O sintoma engana: pergunta simples sempre funciona, entao parece
    // instabilidade em vez de desenho. E vale para toda pergunta que precisa
    // olhar duas vezes — "e da outra?", "compara com...", "e quanto ela
    // vendeu disso?".
    // ======================================================================
    const tetos: TetosPorTurno = {
      demandaRegistrada: false,
      avisoEnviado: false,
      contatosAgendados: 0,
      relatoGravado: false,
      lembretesGuardados: 0,
      carteirasAtribuidas: 0,
      codigosNascidosAgora: new Set<string>(),
    };

    // Cobrei a promessa nesta mensagem? Uma vez por turno — ver
    // `ehPromessaSemDado`.
    let jaCobrei = false;
    // E a chamada escrita como texto? Trava propria, pelo mesmo motivo —
    // ver `pareceChamadaDeFerramenta`.
    let jaCobreiAChamada = false;
    let grafico: GraficoDinamico | undefined;
    // As fotos das pecas, se a busca encontrou alguma. Mesmo desenho do
    // grafico: artefato que nao cabe no dialogo e viaja por fora.
    let fotos: FotoDeProdutoLlm[] | undefined;
    // O arquivo pedido, pelo mesmo caminho das fotos.
    let arquivo: ArquivoDoAgenteLlm | undefined;
    // E A LISTA INTEIRA EM MENSAGENS, pelo mesmo caminho — 28/10/2026.
    let lista: ListaEmMensagensLlm | undefined;
    const conversa: Anthropic.MessageParam[] = [...apiMessages];
    let resp = first;

    for (let volta = 1; ; volta += 1) {
      const pedidos = resp.content.filter(
        (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use',
      );
      if (pedidos.length === 0) {
        let texto = this.extrairTexto(resp);

        // ==================================================================
        // PROMESSA NAO E RESPOSTA — 26/10/2026.
        //
        // "Vou olhar o faturamento por empresa deste ano." e o turno acabou
        // ali, sem ferramenta nenhuma. Ver `ehPromessaSemDado`.
        //
        // `volta === 1` E PARTE DA REGRA: se ele ja consultou alguma coisa
        // nesta mensagem, a frase dele e conclusao e nao promessa. E
        // `jaCobrei` existe para isto acontecer UMA vez — cobrar em laco
        // seria trocar uma resposta ruim por uma conversa travada.
        // ==================================================================
        if (
          texto &&
          !jaCobrei &&
          volta === 1 &&
          tools.length > 0 &&
          ehPromessaSemDado(texto)
        ) {
          jaCobrei = true;
          this.logger.warn(
            'O turno terminou em promessa sem consultar — cobrando o dado.',
          );
          conversa.push(
            { role: 'assistant', content: resp.content },
            {
              role: 'user',
              content: [{ type: 'text', text: COBRANCA_DA_PROMESSA }],
            },
          );
          resp = await this.client.messages.create({
            model: params.model,
            max_tokens: Math.max(params.maxTokens, 1024),
            system: params.system,
            tools,
            messages: conversa,
          });
          tokens += resp.usage.output_tokens;
          // A VOLTA SEGUINTE TRATA O QUE VIER: se ele finalmente pedir a
          // ferramenta, o laco despacha; se responder em texto, sai texto.
          continue;
        }

        // ==================================================================
        // UMA SEGUNDA CHANCE ANTES DE PEDIR QUE ELA REPITA — 21/10/2026.
        //
        // "Me perdi no meio da resposta. Pode repetir a pergunta?" e a pior
        // saida possivel, porque a pergunta esta AQUI: ela foi escrita, foi
        // lida e esta na conversa que eu acabei de mandar. Mandar a pessoa
        // digitar de novo o que eu ja tenho em maos e fazer ela trabalhar
        // pela minha falha.
        //
        // Pedido do Lucas em 21/10: *"so nao quero que o cliente fique
        // falando a mesma coisa, principalmente quando esta dentro do mesmo
        // assunto e em poucos minutos"*.
        //
        // UMA vez so, e com `tool_choice: none`: o turno ja consultou o que
        // tinha de consultar — o que faltou foi ESCREVER. Forcando texto, a
        // segunda chamada nao pode repetir o silencio pedindo ferramenta.
        //
        // NAO VALE PARA `max_tokens` NEM `refusal`: nesses dois o silencio
        // tem causa, e repetir daria o mesmo resultado cobrando outra vez.
        // ==================================================================
        if (!texto && motivoDoVazio(resp.stop_reason) === 'outro') {
          this.logger.warn(
            'Turno sem texto — tentando mais uma vez antes de pedir que ela repita.',
          );
          resp = await this.client.messages.create({
            model: params.model,
            max_tokens: Math.max(params.maxTokens, 1024),
            system: params.system,
            tools,
            ...(tools.length > 0
              ? { tool_choice: { type: 'none' as const } }
              : {}),
            messages: conversa,
          });
          tokens += resp.usage.output_tokens;
          texto = this.extrairTexto(resp);
        }

        // ==================================================================
        // O PORTAO DE SAIDA — 19/12/2026, EM PRODUCAO.
        //
        // A gestora recebeu no WhatsApp, as 15:43, o XML da chamada de
        // ferramenta como se fosse a resposta: o modelo ESCREVEU a chamada
        // em vez de faze-la. Nenhuma consulta aconteceu, e o laco acima nao
        // viu nada de errado — nao havia `tool_use`, entao o turno parecia
        // encerrado. Ver `ferramenta-escrita-em-texto.ts`.
        //
        // ESTE E O ULTIMO PONTO ANTES DO RETORNO, E ISSO E O DESENHO: ficar
        // DEPOIS da cobranca da promessa e DEPOIS da segunda chance de 21/10
        // cobre as duas causas possiveis do vazamento — a falha do modelo e
        // o `tool_choice: none` logo acima, que e a principal suspeita. Nao
        // da para saber qual foi (nao temos log de producao), e com o portao
        // aqui nao precisa saber.
        //
        // A ORDEM DAS REACOES E O PEDIDO DELE EM 21/12: *"ou verifica se
        // saiu com xml para refazer a busca da cliente"*. Primeiro COBRAR e
        // refazer — o dado que ela pediu continua sendo o melhor resultado
        // —, e so depois falar. O XML nao sai em nenhum dos dois caminhos.
        //
        // A COBRANCA VAI COM AS FERRAMENTAS LIGADAS, nunca com
        // `tool_choice: none`: pedir que ele chame a ferramenta proibindo
        // que ele chame ferramenta e pedir o mesmo erro de novo.
        //
        // SO METADADOS NO LOG. O que vaza aqui e mensagem de gestora.
        // ==================================================================
        if (pareceChamadaDeFerramenta(texto)) {
          if (!jaCobreiAChamada && tools.length > 0) {
            jaCobreiAChamada = true;
            this.logger.warn(
              `O modelo escreveu a chamada da ferramenta como texto na volta ` +
                `${volta} — cobrando a execucao. O texto foi descartado.`,
            );
            conversa.push(
              { role: 'assistant', content: resp.content },
              {
                role: 'user',
                content: [{ type: 'text', text: COBRANCA_DA_CHAMADA_ESCRITA }],
              },
            );
            resp = await this.client.messages.create({
              model: params.model,
              max_tokens: Math.max(params.maxTokens, 1024),
              system: params.system,
              tools,
              messages: conversa,
            });
            tokens += resp.usage.output_tokens;
            // A VOLTA SEGUINTE TRATA O QUE VIER: se ele finalmente pedir a
            // ferramenta, o laco despacha e o dado sai.
            continue;
          }

          // DESISTIU — e mesmo assim o XML NAO SAI. O texto existe e vai
          // para o lixo de proposito; o canal diz a frase de
          // `respostaQuandoNaoVeioTexto`, que nao mostra as tripas.
          this.logger.warn(
            'O modelo insistiu em escrever a chamada — nada foi enviado.',
          );
          return {
            texto: '',
            tokens,
            grafico,
            fotos,
            arquivo,
            lista,
            semTexto: 'ferramenta_em_texto',
          };
        }

        // O MOTIVO SOBE JUNTO quando nao ha texto — ver `semTexto` no port.
        // O log de 29/09 ja contava isto ao servidor; quem perguntou e que
        // ficava sem nada.
        return {
          texto,
          tokens,
          grafico,
          fotos,
          arquivo,
          lista,
          ...(texto ? {} : { semTexto: motivoDoVazio(resp.stop_reason) }),
        };
      }

      const rodada = await this.despachar(pedidos, params, tetos);
      // O grafico e um so por turno: o ultimo pedido vence, e nao ha
      // acumulo — a tela mostra um.
      grafico = rodada.grafico ?? grafico;
      // A ULTIMA BUSCA VENCE, como no grafico: se ela refinou a pergunta, as
      // fotos que vao junto sao as da lista que ela acabou de receber.
      fotos = rodada.fotos ?? fotos;
      // O ULTIMO PEDIDO VENCE tambem aqui: se ela pediu PDF e depois planilha,
      // vai a planilha — e nao os dois.
      arquivo = rodada.arquivo ?? arquivo;
      lista = rodada.lista ?? lista;

      // ====================================================================
      // O TETO NAO DESCARTA PEDIDO EM SILENCIO — foi esse o defeito.
      //
      // Na ultima volta as ferramentas continuam declaradas (a conversa ja
      // tem `tool_result` dentro, e some-las confundiria a API), mas o
      // `tool_choice: none` obriga o modelo a RESPONDER com o que ja tem.
      // Assim o turno sempre termina em texto, mesmo quando ele pediria mais.
      // ====================================================================
      const ultima = volta >= MAX_VOLTAS;
      const conteudo: Anthropic.ContentBlockParam[] = [...rodada.toolResults];
      if (ultima) {
        this.logger.warn(
          `O modelo pediu ferramentas por ${MAX_VOLTAS} voltas seguidas — ` +
            'fechando o turno com o que ja foi consultado.',
        );
        conteudo.push({
          type: 'text',
          text:
            'Pare de consultar e responda AGORA com o que ja tem em maos. Se ' +
            'faltou alguma coisa, diga o que faltou e ofereca buscar em ' +
            'seguida — NAO invente o que nao consultou.',
        });
      }

      conversa.push(
        { role: 'assistant', content: resp.content },
        { role: 'user', content: conteudo },
      );

      resp = await this.client.messages.create({
        model: params.model,
        // Era 1024 fixo, ignorando o teto de quem chamou. Quem pede 2048 para
        // a resposta tinha a continuacao — que e a resposta de verdade —
        // cortada pela metade.
        max_tokens: Math.max(params.maxTokens, 1024),
        system: params.system,
        tools,
        ...(ultima ? { tool_choice: { type: 'none' as const } } : {}),
        messages: conversa,
      });
      tokens += resp.usage.output_tokens;
    }
  }

  /**
   * Roda as ferramentas de UMA volta e devolve os `tool_result`.
   *
   * Vivia solto dentro do `chatComFerramentas` ate 29/09/2026, e por isso o
   * laco so podia dar uma volta. Virou metodo para poder ser chamado de novo.
   *
   * As travas de ESCRITA chegam por `tetos` e valem para o TURNO, nao para a
   * volta: se elas nascessem aqui, o modelo teria uma demanda, um aviso e um
   * agendamento novos a cada volta do laco — que e exatamente o que elas
   * existem para impedir.
   */
  private async despachar(
    toolUses: Anthropic.ToolUseBlock[],
    params: ChatParams,
    tetos: TetosPorTurno,
  ): Promise<{
    toolResults: Anthropic.ToolResultBlockParam[];
    arquivo?: ArquivoDoAgenteLlm;
    lista?: ListaEmMensagensLlm;
    grafico?: GraficoDinamico;
    fotos?: FotoDeProdutoLlm[];
  }> {
    // Processa cada tool_use, acumulando o resultado (grafico) e os
    // tool_result que voltam ao modelo na volta seguinte.
    let grafico: GraficoDinamico | undefined;
    let fotos: FotoDeProdutoLlm[] | undefined;
    const toolResults: Anthropic.ToolResultBlockParam[] = [];
    // O ARQUIVO viaja por fora do dialogo, como o grafico e as fotos.
    let arquivo: ArquivoDoAgenteLlm | undefined;
    let lista: ListaEmMensagensLlm | undefined;

    for (const toolUse of toolUses) {
      if (toolUse.name === 'gerar_grafico') {
        const input = toolUse.input as ChartToolInput;
        grafico = {
          type: input.tipo,
          title: input.titulo,
          data: input.dados,
          xKey: input.chave_x,
          yKeys: input.chaves_y.map((y) => ({
            key: y.chave,
            color: y.cor,
            label: y.rotulo,
          })),
        };
        toolResults.push({
          type: 'tool_result',
          tool_use_id: toolUse.id,
          content:
            'Gráfico gerado com sucesso e já apareceu no painel de Analytics.',
        });
      } else if (
        toolUse.name === 'registrar_demanda' &&
        params.registrarDemanda
      ) {
        if (tetos.demandaRegistrada) {
          toolResults.push({
            type: 'tool_result',
            tool_use_id: toolUse.id,
            content:
              'Ignorado: apenas uma demanda pode ser registrada por mensagem. Oriente a usuária a enviar as demais separadamente.',
            is_error: true,
          });
          continue;
        }
        tetos.demandaRegistrada = true;
        toolResults.push(
          await this.executarRegistrarDemanda(toolUse, params.registrarDemanda),
        );
      } else if (
        toolUse.name === 'registrar_relato' &&
        params.registrarRelato
      ) {
        if (tetos.relatoGravado) {
          toolResults.push({
            type: 'tool_result',
            tool_use_id: toolUse.id,
            content: 'Ignorado: o relato desta mensagem ja foi registrado.',
            is_error: true,
          });
          continue;
        }
        tetos.relatoGravado = true;
        toolResults.push(
          await this.executarRegistrarRelato(toolUse, params.registrarRelato),
        );
      } else if (
        toolUse.name === 'carteira_de_vendedora' &&
        params.gestaoCarteira
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                vendedora?: string;
                meses?: number;
                a_partir_de?: number;
              };
              return textoDaLeituraDeGestao(
                await params.gestaoCarteira!({
                  vendedora: String(e.vendedora ?? '').slice(0, 80),
                  meses: Number(e.meses) > 0 ? Number(e.meses) : undefined,
                  aPartirDe:
                    Number(e.a_partir_de) > 0 ? Number(e.a_partir_de) : 0,
                }),
                'cliente parado',
                {
                  paginavel: true,
                  arquivoLevaTudo: !!params.mandarRelatorio,
                },
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'compras_por_ano' &&
        params.gestaoClientesPorAno
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                vendedora?: string;
                de?: string;
                ate?: string;
              };
              return textoDaLeituraDeGestao(
                await params.gestaoClientesPorAno!({
                  vendedora: String(e.vendedora ?? '').slice(0, 80),
                  de: e.de ? String(e.de) : undefined,
                  ate: e.ate ? String(e.ate) : undefined,
                }),
                'cliente',
                { arquivoLevaTudo: !!params.mandarRelatorio },
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'melhores_da_vendedora' &&
        params.gestaoMelhores
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                vendedora?: string;
                categoria?: string;
                ultimos_meses?: number;
                de?: string;
                ate?: string;
              };
              return textoDaLeituraDeGestao(
                await params.gestaoMelhores!({
                  vendedora: String(e.vendedora ?? '').slice(0, 80),
                  categoria: e.categoria,
                  ultimosMeses: e.ultimos_meses,
                  de: e.de ? String(e.de) : undefined,
                  ate: e.ate ? String(e.ate) : undefined,
                }),
                'comprador',
                { arquivoLevaTudo: !!params.mandarRelatorio },
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'clientes_por_fidelidade' &&
        params.gestaoFidelidade
      ) {
        // DOIS NOMES, E O DESPACHO RAMIFICA PELO NOME — nao por qual handler
        // existe. A Nathalia tem OS DOIS, e um `if` por handler sempre
        // escolheria o mesmo, mandando "meus clientes Ouro" para a loja.
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                nivel?: string;
                vendedora?: string;
                meses_sem_comprar?: number;
                a_partir_de?: number;
              };
              const r = await params.gestaoFidelidade!({
                nivel: e.nivel,
                mesesSemComprar: e.meses_sem_comprar,
                aPartirDe: e.a_partir_de,
                vendedora: e.vendedora
                  ? String(e.vendedora).slice(0, 80)
                  : undefined,
              });
              return textoDaFidelidade(r, { daLoja: !e.vendedora });
            },
          ),
        );
      } else if (
        toolUse.name === 'meus_clientes_por_fidelidade' &&
        params.clientesPorFidelidade
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                nivel?: string;
                meses_sem_comprar?: number;
                a_partir_de?: number;
              };
              return textoDaFidelidade(
                await params.clientesPorFidelidade!({
                  nivel: e.nivel,
                  mesesSemComprar: e.meses_sem_comprar,
                  aPartirDe: e.a_partir_de,
                }),
                { daLoja: false },
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'atribuir_vendedora_ao_cliente' &&
        params.gestaoAtribuirVendedora
      ) {
        // O TETO VEM ANTES DA CHAMADA, e nao depois: depois ja teria escrito.
        if (tetos.carteirasAtribuidas >= MAX_CARTEIRAS_POR_TURNO) {
          toolResults.push({
            type: 'tool_result',
            tool_use_id: toolUse.id,
            content:
              `Voce ja atribuiu ${MAX_CARTEIRAS_POR_TURNO} carteiras nesta ` +
              'mensagem, que e o limite. DIGA quais ficaram de fora e peca ' +
              'para ela mandar os restantes numa proxima mensagem.',
            is_error: true,
          });
        } else {
          tetos.carteirasAtribuidas += 1;
          toolResults.push(
            await this.executarLeitura(
              toolUse,
              params.aoResponderConsulta,
              async () => {
                const e = toolUse.input as {
                  cliente?: string;
                  vendedora?: string;
                };
                const r = await params.gestaoAtribuirVendedora!({
                  cliente: String(e.cliente ?? '').slice(0, 120),
                  vendedora: String(e.vendedora ?? '').slice(0, 80),
                });
                return `${r.mensagem}\n\nResponda com isso, sem alterar nomes.`;
              },
            ),
          );
        }
      } else if (
        toolUse.name === 'estrategia_de_vendas' &&
        params.estrategiaDeVendas
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const r = await params.estrategiaDeVendas!();
              return `${r.texto}\n\n${PEDIDO_DO_PLANO}`;
            },
          ),
        );
      } else if (
        toolUse.name === 'estrategia_de_vendedora' &&
        params.gestaoEstrategia
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as { vendedora?: string };
              const r = await params.gestaoEstrategia!({
                vendedora: String(e.vendedora ?? '').slice(0, 80),
              });
              if (r.status === 'AMBIGUA') {
                return (
                  `Ha mais de uma vendedora com esse nome: ${(r.nomes ?? []).join(', ')}. ` +
                  'Pergunte qual delas. Nada foi montado.'
                );
              }
              if (r.status === 'NAO_ENCONTRADA') {
                return 'Nao achei essa vendedora na equipe que voce alcanca. Diga isso e pergunte o nome de novo.';
              }
              // AS SECOES VAO INTEIRAS, sem `- ` por cima: o dossie ja traz
              // titulo e marcador proprios, e prefixar aqui quebraria os
              // titulos no meio.
              return `Plano de ${r.vendedora ?? 'ela'}:\n\n${r.linhas.join('\n')}\n\n${PEDIDO_DO_PLANO}`;
            },
          ),
        );
      } else if (
        toolUse.name === 'gerar_pdf_do_catalogo' &&
        params.gestaoPdfDoCatalogo
      ) {
        toolResults.push(
          // NAO AVISA O OUVINTE: isto nao e consulta. A frase de confirmacao
          // viraria "a ultima tabela", e o PDF seguinte sairia com ela.
          await this.executarLeitura(toolUse, undefined, async () => {
            const e = toolUse.input as {
              catalogo?: string;
              capa?: string;
              texto_capa?: string;
            };
            const r = await params.gestaoPdfDoCatalogo!({
              catalogo: String(e.catalogo ?? '').slice(0, 120),
              capa: e.capa ? String(e.capa).slice(0, 40) : undefined,
              textoCapa: e.texto_capa
                ? String(e.texto_capa).slice(0, 40)
                : undefined,
            });
            // O ARQUIVO VIAJA POR FORA, como o relatorio e as fotos: mandar
            // bytes pelo dialogo seria pagar o PDF inteiro em token, duas
            // vezes — na ida e no historico.
            if (r.arquivo) arquivo = r.arquivo;
            return r.mensagem;
          }),
        );
      } else if (
        toolUse.name === 'criar_catalogo' &&
        params.gestaoCriarCatalogo
      ) {
        toolResults.push(
          // NAO AVISA O OUVINTE DE RELATORIO: isto nao e consulta, e a frase
          // de confirmacao viraria "a ultima tabela" — o PDF seguinte sairia
          // com uma linha dizendo que um catalogo foi criado.
          await this.executarLeitura(toolUse, undefined, async () => {
            const e = toolUse.input as {
              nome?: string;
              tema?: string;
              formato?: string;
              estilo?: string;
              pecas?: unknown;
              usar_ultima_lista?: unknown;
            };
            const r = await params.gestaoCriarCatalogo!({
              nome: String(e.nome ?? '').slice(0, 120),
              tema: e.tema ? String(e.tema).slice(0, 200) : undefined,
              formato: e.formato ? String(e.formato) : undefined,
              estilo: e.estilo ? String(e.estilo).slice(0, 2000) : undefined,
              // TETO DE CODIGOS: lista nomeada a mao nao passa de vinte, e o
              // caso grande vem pela ultima lista, que ja tem teto proprio.
              pecas: Array.isArray(e.pecas)
                ? e.pecas.slice(0, 20).map((c) => String(c))
                : undefined,
              usarUltimaLista: e.usar_ultima_lista === true,
            });
            return `${r.mensagem}\n\nNao invente numero de catalogo: use o que esta aqui.`;
          }),
        );
      } else if (toolUse.name === 'preparar_aviso' && params.prepararAviso) {
        toolResults.push(
          // NAO AVISA O OUVINTE DE RELATORIO: isto nao e consulta, e a frase
          // de confirmacao viraria "a ultima tabela".
          await this.executarLeitura(toolUse, undefined, async () => {
            const e = toolUse.input as {
              texto?: unknown;
              vendedoras?: unknown;
            };
            const r = await params.prepararAviso!({
              // O TETO CORTA, MAS NAO MEXE NO RESTO. Nem `trim`, nem
              // normalizacao de espaco: o recado sai byte a byte, e o que
              // couber tem de chegar igual ao servico.
              texto: String(e.texto ?? '').slice(0, 400),
              // Teto de 30 nomes de 120: a casa tem sete vendedoras, e uma
              // lista maior que isso e o modelo enchendo campo, nao pedido.
              vendedoras: Array.isArray(e.vendedoras)
                ? e.vendedoras.slice(0, 30).map((n) => String(n).slice(0, 120))
                : undefined,
            });
            // SO CODIGO NOVO ENTRA NO CONJUNTO. Preparo que reaproveitou o
            // rascunho nao devolve `codigoNovo`, e e isso que faz a
            // confirmacao dela passar em vez de virar laco.
            if (r.codigoNovo) tetos.codigosNascidosAgora.add(r.codigoNovo);
            return r.mensagem;
          }),
        );
      } else if (toolUse.name === 'enviar_aviso' && params.enviarAviso) {
        const codigoPedido = String(
          (toolUse.input as { codigo?: unknown }).codigo ?? '',
        )
          .trim()
          .toUpperCase()
          .slice(0, 12);

        // ================================================================
        // CODIGO QUE NASCEU NESTE TURNO NAO SAI NESTE TURNO.
        //
        // O codigo impede inventar; isto impede ENCADEAR — a mesma mensagem
        // preparando, lendo o codigo no resultado da ferramenta e enviando,
        // com a previa chegando em sete celulares sem ninguem ter lido.
        //
        // OLHA O CODIGO, E NAO "SE PREPAROU". Era um booleano, e travou a
        // conversa: a descricao manda preparar sempre antes de enviar, entao
        // todo turno preparava e nenhum envio passava. Preparar de novo com o
        // mesmo texto reaproveita o rascunho e devolve o MESMO codigo, que
        // nao esta neste conjunto — e a confirmacao dela anda.
        // ================================================================
        // SEM CODIGO, A TRAVA OLHA SE NASCEU ALGUM AGORA. Rascunho vivo e no
        // maximo UM por pessoa, entao se um codigo nasceu neste turno o
        // rascunho vivo E ele — e mandar sem codigo mandaria justamente a
        // previa que ninguem leu.
        const semCodigoEAcabouDePreparar =
          !codigoPedido && tetos.codigosNascidosAgora.size > 0;

        if (
          semCodigoEAcabouDePreparar ||
          tetos.codigosNascidosAgora.has(codigoPedido)
        ) {
          toolResults.push({
            type: 'tool_result',
            tool_use_id: toolUse.id,
            content:
              'NÃO ENVIEI — esse texto é novo e ela ainda não viu a prévia. ' +
              'Mostre a prévia agora, com o texto exatamente como eu devolvi, ' +
              'e pergunte UMA vez se pode enviar. Quando ela responder, use o ' +
              'enviar_aviso com o mesmo código, sem preparar de novo.',
            is_error: true,
          });
          continue;
        }
        toolResults.push(
          await this.executarLeitura(toolUse, undefined, async () => {
            const r = await params.enviarAviso!({
              // Vazio segue vazio: e o "manda a previa aprovada".
              codigo: codigoPedido || undefined,
            });
            return r.mensagem;
          }),
        );
      } else if (
        toolUse.name === 'consultar_avisos' &&
        params.consultarAvisos
      ) {
        toolResults.push(
          await this.executarLeitura(toolUse, undefined, async () => {
            const e = toolUse.input as { dias?: unknown };
            const r = await params.consultarAvisos!({
              dias: typeof e.dias === 'number' ? e.dias : undefined,
            });
            return r.mensagem;
          }),
        );
      } else if (
        toolUse.name === 'ajustar_catalogo' &&
        params.gestaoAjustarCatalogo
      ) {
        toolResults.push(
          // NAO AVISA O OUVINTE DE RELATORIO: isto e escrita, nao consulta —
          // a frase de confirmacao viraria "a ultima tabela".
          await this.executarLeitura(toolUse, undefined, async () => {
            const e = toolUse.input as {
              catalogo?: string;
              nome?: string;
              tirar?: unknown;
            };
            const r = await params.gestaoAjustarCatalogo!({
              catalogo: String(e.catalogo ?? '').slice(0, 120),
              nome: e.nome ? String(e.nome).slice(0, 120) : undefined,
              // TETO DE CODIGOS, como no criar: lista nomeada a mao nao passa
              // de vinte, e aqui ela nomeia uma ou duas.
              tirar: Array.isArray(e.tirar)
                ? e.tirar.slice(0, 20).map((c) => String(c))
                : undefined,
            });
            return r.mensagem;
          }),
        );
      } else if (
        toolUse.name === 'pecas_por_valor' &&
        params.gestaoPecasPorValor
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                valor_minimo?: number;
                valor_maximo?: number;
                de?: string;
                ate?: string;
                vendedora?: string;
                a_partir_de?: number;
                quantas?: number;
              };
              const r = await params.gestaoPecasPorValor!({
                valorMinimo: e.valor_minimo,
                valorMaximo: e.valor_maximo,
                de: e.de,
                ate: e.ate,
                aPartirDe: e.a_partir_de,
                quantas: inteiroPositivo(e.quantas),
                vendedora: e.vendedora
                  ? String(e.vendedora).slice(0, 80)
                  : undefined,
              });
              return textoDasPecasPorValor(r, { daLoja: !e.vendedora });
            },
          ),
        );
      } else if (
        toolUse.name === 'minhas_pecas_por_valor' &&
        params.minhasPecasPorValor
      ) {
        // DOIS NOMES, e o despacho ramifica pelo NOME — a Nathalia tem os
        // dois conjuntos, e um `if` por handler sempre escolheria o mesmo.
        // Mesma decisao do `clientes_por_fidelidade`, em 09/10.
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                valor_minimo?: number;
                valor_maximo?: number;
                de?: string;
                ate?: string;
                a_partir_de?: number;
                quantas?: number;
              };
              return textoDasPecasPorValor(
                await params.minhasPecasPorValor!({
                  valorMinimo: e.valor_minimo,
                  valorMaximo: e.valor_maximo,
                  de: e.de,
                  ate: e.ate,
                  aPartirDe: e.a_partir_de,
                  quantas: inteiroPositivo(e.quantas),
                }),
                { daLoja: false },
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'agendar_para_vendedora' &&
        params.gestaoAgendar
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                cliente?: string;
                vendedora?: string;
                quandoIso?: string;
                modo?: 'OCASIONAL' | 'TRANSFERIR';
                tipo?: string;
                assunto?: string;
                lugar?: string;
              };
              const r = await params.gestaoAgendar!({
                cliente: String(e.cliente ?? '').slice(0, 120),
                vendedora: String(e.vendedora ?? '').slice(0, 80),
                quandoIso: String(e.quandoIso ?? ''),
                modo: e.modo,
                tipo: e.tipo ? String(e.tipo).slice(0, 20) : undefined,
                assunto: e.assunto
                  ? String(e.assunto).slice(0, 400)
                  : undefined,
                lugar: e.lugar ? String(e.lugar).slice(0, 200) : undefined,
              });
              return `${r.mensagem}\n\nResponda com isso, sem alterar nomes nem horarios.`;
            },
          ),
        );
      } else if (
        toolUse.name === 'panorama_de_leads' &&
        params.gestaoPanoramaLeads
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as { vendedora?: string };
              return textoDosLeads(
                await params.gestaoPanoramaLeads!({
                  vendedora:
                    String(e.vendedora ?? '').slice(0, 80) || undefined,
                }),
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'funil_de_atendimentos' &&
        params.gestaoFunil
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as { vendedora?: string };
              return textoDoFunil(
                await params.gestaoFunil!({
                  vendedora:
                    String(e.vendedora ?? '').slice(0, 80) || undefined,
                }),
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'agenda_de_vendedora' &&
        params.gestaoAgenda
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                vendedora?: string;
                periodo?: PeriodoAgendaLlm;
              };
              // VAZIO VIRA `undefined`, e nao string vazia: e o que distingue
              // "a agenda da Marina" de "a agenda da equipe". Com `''` o
              // handler cairia no caminho de UMA vendedora sem nome nenhum.
              const nome = String(e.vendedora ?? '').slice(0, 80);
              return textoDaLeituraDeGestao(
                await params.gestaoAgenda!({
                  vendedora: nome || undefined,
                  periodo: e.periodo ?? 'HOJE',
                }),
                'compromisso',
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'vendas_de_vendedora' &&
        params.gestaoVendas
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                vendedora?: string;
                periodo?: PeriodoVendasLlm;
                de?: string;
                ate?: string;
              };
              return textoDaLeituraDeGestao(
                await params.gestaoVendas!({
                  vendedora: String(e.vendedora ?? '').slice(0, 80),
                  // O ATALHO SO VALE SEM AS DATAS. Mandando `de` e `ate`, o
                  // enum e ignorado la dentro — e por isso o padrao nao entra
                  // aqui: fixar um valor faria o handler achar que houve
                  // escolha de periodo quando nao houve.
                  periodo: e.periodo,
                  de: e.de,
                  ate: e.ate,
                }),
                'venda',
              );
            },
          ),
        );
      } else if (
        // ==================================================================
        // OS CINCO DESPACHOS DE 29/09/2026.
        //
        // Declarar a ferramenta ao modelo e LIGAR A EXECUCAO sao duas coisas,
        // e eu fiz so a primeira: as cinco apareciam na lista, o modelo as
        // chamava, e nenhum ramo respondia. O `tool_result` ia vazio e a API
        // recusava a conversa inteira com "user messages must have non-empty
        // content" — um 400 que nao diz qual ferramenta falhou.
        //
        // O teste que eu fiz chamava os handlers DIRETO, e por isso passou nos
        // cinco casos. O caminho que faltava era justamente este.
        // ==================================================================
        toolUse.name === 'metricas_de_atendimento' &&
        params.gestaoMetricas
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                de?: string;
                ate?: string;
                periodo?: PeriodoVendasLlm | 'ONTEM' | 'ANO';
              };
              return textoDeLinhas(
                await params.gestaoMetricas!({
                  de: e.de,
                  ate: e.ate,
                  periodo: e.periodo,
                }),
                'Repasse os numeros com o TAMANHO DA AMOSTRA junto: media de dois casos nao e indicador.',
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'rankings_de_atendimento' &&
        params.gestaoRankings
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                eixo?:
                  | 'RESPOSTA'
                  | 'FECHAMENTO'
                  | 'INTERACOES'
                  | 'CONVERSAO'
                  | 'LEADS';
                de?: string;
                ate?: string;
                periodo?: PeriodoVendasLlm | 'ONTEM' | 'ANO';
              };
              return textoDeLinhas(
                await params.gestaoRankings!({
                  eixo: e.eixo,
                  de: e.de,
                  ate: e.ate,
                  periodo: e.periodo,
                }),
                'O tempo vem no relogio da loja (08h-19h) com o corrido ao lado: ' +
                  'diga os dois quando diferirem, porque a diferenca significa que a ' +
                  'cliente escreveu fora do horario.',
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'comparar_com_outros_anos' &&
        params.gestaoCompararAnos
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                mes?: number;
                de?: string;
                ate?: string;
                vendedora?: string;
              };
              return textoDeLinhas(
                await params.gestaoCompararAnos!({
                  mes: e.mes,
                  de: e.de,
                  ate: e.ate,
                  vendedora: e.vendedora,
                }),
                'Quando a resposta disser que o mes atual ainda nao fechou, DIGA ISSO: ' +
                  'comparar mes parcial com mes inteiro faz o ano atual parecer pior sempre.',
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'comparar_com_periodo_anterior' &&
        params.gestaoCompararAnterior
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                periodo?: 'SEMANA' | 'MES' | 'ANO';
                de?: string;
                ate?: string;
                vendedora?: string;
              };
              return textoDeLinhas(
                await params.gestaoCompararAnterior!({
                  periodo: e.periodo,
                  de: e.de,
                  ate: e.ate,
                  vendedora: e.vendedora,
                }),
                'CLIENTES e VENDAS sao numeros diferentes: repasse o que perguntaram. ' +
                  'E se vier o periodo anterior FECHADO, diga os dois.',
              );
            },
          ),
        );
      } else if (toolUse.name === 'tom_da_conversa' && params.gestaoTom) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                vendedora?: string;
                cliente?: string;
              };
              return textoDeLinhas(
                await params.gestaoTom!({
                  vendedora: String(e.vendedora ?? '').slice(0, 80),
                  cliente: String(e.cliente ?? '').slice(0, 80),
                }),
                'Se a resposta disser que o celular dela nao esta conectado ou que ' +
                  'a conversa e antiga demais, REPASSE — nao conclua que nao houve atendimento.',
              );
            },
          ),
        );
      } else if (toolUse.name === 'metas_de_vendedora' && params.gestaoMetas) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as { vendedora?: string };
              return textoDaLeituraDeGestao(
                await params.gestaoMetas!({
                  vendedora: String(e.vendedora ?? '').slice(0, 80),
                }),
                'meta',
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'quem_mais_vende' &&
        params.gestaoPorFamilia
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                familia?: string;
                limite?: number;
                mes?: number;
                periodo?: PeriodoVendasLlm | 'ONTEM' | 'ANO';
                de?: string;
                ate?: string;
              };
              const r = await params.gestaoPorFamilia!({
                familia: String(e.familia ?? '').slice(0, 40),
                limite: e.limite,
                mes: e.mes,
                periodo: e.periodo,
                de: e.de,
                ate: e.ate,
              });

              // A FAMILIA QUE NAO EXISTE VIRA PERGUNTA, e nao 'ninguem vendeu':
              // zero linhas seria indistinguivel de um periodo sem venda, e a
              // pessoa concluiria que ninguem vendeu brinco naquele mes.
              if (r.status === 'FAMILIA_DESCONHECIDA') {
                return (
                  'Esse tipo de peca nao existe no catalogo. Os que existem: ' +
                  (r.familias ?? []).join(', ') +
                  '. Diga isso e pergunte qual deles ela quer.'
                );
              }
              if (r.linhas.length === 0) {
                return 'Ninguem vendeu esse tipo de peca no periodo. Diga isso em uma frase.';
              }
              return (
                `Ranking no periodo:\n${r.linhas.map((l) => `- ${l}`).join('\n')}\n\n` +
                'A primeira linha e a resposta. Repasse os numeros exatamente como estao. ' +
                // A RESSALVA QUE A AGENTE INVENTAVA — 02/10/2026. Somando quatro
                // familias a mao, ela avisou que "isso cobre so essas quatro" e
                // citou tipos que ela mesma escolheu nao consultar; um deles
                // ("alianca") nem existe no catalogo. O recorte e de UM tipo, e
                // dizer isso e diferente de alegar que o resto ficou de fora.
                'Este ranking e de UM tipo de peca, o que foi pedido. Nao diga que outros tipos "ficaram de fora da conta" nem invente nomes de tipos: se ela quiser o total de pecas por vendedora, some nada — peca o panorama_da_equipe, que ja traz todas as familias.' +
                // O TRAVESSAO SE LE COMO MENOS — 02/10/2026. Perguntada quantos
                // pingentes sairam em agosto e setembro, ela respondeu "Em
                // setembro, 7 — 6 da Camila Brito e 1 da Ylka Franck". O 7 esta
                // certo e o travessao era de aposto, mas o Lucas leu "7 - 6" e
                // perguntou o que era. Quem le no WhatsApp nao tem a lista ao
                // lado para conferir.
                ' MAIS DE UMA VENDEDORA SE LE EM LISTA, uma por linha, com o numero de cada uma. E nunca separe um total da quebra dele com travessao, porque travessao entre dois numeros se le como subtracao: escreva "7 pingentes: 6 da Camila Brito e 1 da Ylka Franck", nunca "7 — 6 da Camila Brito".'
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'guardar_combinado' &&
        params.guardarCombinado
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const { texto } = toolUse.input as { texto?: string };
              const r = await params.guardarCombinado!({
                texto: String(texto ?? '').slice(0, 400),
              });

              // CADA RECUSA DIZ O QUE FAZER, e nao so o que houve. "Nao deu" faz
              // a agente pedir desculpa e parar; dizendo o teto, ela devolve a
              // conversa para quem pode resolver.
              if (r.status === 'VAZIO') {
                return 'Nao veio combinado nenhum. Pergunte o que ela quer que voce lembre.';
              }
              if (r.status === 'LONGO') {
                return `Longo demais (teto de ${r.teto} caracteres). Peca para resumir, ou proponha voce uma versao curta e confirme antes de guardar.`;
              }
              if (r.status === 'CHEIO') {
                return `Ja ha ${r.teto} combinados guardados, que e o maximo. Mostre a lista com listar_combinados e pergunte qual sai para este entrar.`;
              }
              return (
                'Guardado. Confirme em uma frase, com as SUAS palavras, e diga que ' +
                'vale daqui em diante. Se o combinado for um aviso automatico, diga ' +
                'tambem que voce nao dispara sozinha — que precisa que perguntem.'
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'listar_combinados' &&
        params.listarCombinados
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const { linhas } = await params.listarCombinados!();
              if (linhas.length === 0) {
                return 'Nao ha combinado guardado. Diga isso em uma frase.';
              }
              return (
                `Combinados guardados:\n${linhas.join('\n')}\n\n` +
                'Repasse a lista com os numeros — eles sao o que ela usa para pedir ' +
                'para esquecer algum.'
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'esquecer_combinado' &&
        params.esquecerCombinado
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const { numero } = toolUse.input as { numero?: number };
              const r = await params.esquecerCombinado!({
                numero: Number(numero ?? 0),
              });

              if (r.status === 'NAO_ACHEI') {
                // O numero errado NAO apaga nada, e a agente tem de dizer isso —
                // "pronto, esqueci" sobre um combinado que continua valendo e o
                // pior desfecho possivel aqui.
                return 'Nao ha combinado nessa posicao. Mostre a lista de novo e pergunte qual e.';
              }
              return `Esquecido: "${r.texto}". Confirme em uma frase, dizendo qual era.`;
            },
          ),
        );
      } else if (
        toolUse.name === 'guardar_lembrete' &&
        params.guardarLembrete
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              // O TETO E DO TURNO, e e CONTADO. Ver `TetosPorTurno`: vinte,
              // para a agenda de uma semana colada de uma vez caber.
              //
              // E ELE DIZ O QUE FALTOU. "Voce ja guardou um lembrete" fazia o
              // modelo confirmar UM e calar sobre os outros seis; dizer quantos
              // entraram e que o resto precisa de outra mensagem deixa a conta
              // visivel para quem pediu.
              if (tetos.lembretesGuardados >= MAX_LEMBRETES_POR_TURNO) {
                return (
                  `Voce ja guardou ${MAX_LEMBRETES_POR_TURNO} lembretes nesta ` +
                  'mensagem, que e o maximo de uma vez. DIGA a ela quantos ' +
                  'foram guardados e QUAIS faltaram, e peca para mandar o resto ' +
                  'numa mensagem nova — nao finja que guardou tudo.'
                );
              }
              const e = toolUse.input as { texto?: string; quandoIso?: string };
              const r = await params.guardarLembrete!({
                texto: String(e.texto ?? '').slice(0, 400),
                quandoIso: String(e.quandoIso ?? ''),
              });
              tetos.lembretesGuardados += 1;
              return `${r.mensagem}\n\nResponda com isso, sem mudar o texto nem o horario.`;
            },
          ),
        );
      } else if (toolUse.name === 'meus_lembretes' && params.meusLembretes) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const { linhas } = await params.meusLembretes!();
              return (
                `Lembretes dela:\n${linhas.join('\n')}\n\n` +
                'Repasse com os numeros — sao eles que ela usa para remarcar ou cancelar.'
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'remarcar_lembrete' &&
        params.remarcarLembrete
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as { qual?: string; quandoIso?: string };
              const r = await params.remarcarLembrete!({
                qual: String(e.qual ?? '').slice(0, 400),
                quandoIso: String(e.quandoIso ?? ''),
              });
              return `${r.mensagem}\n\nResponda com isso, sem mudar o texto nem o horario.`;
            },
          ),
        );
      } else if (
        toolUse.name === 'cancelar_lembrete' &&
        params.cancelarLembrete
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as { qual?: string };
              const r = await params.cancelarLembrete!({
                qual: String(e.qual ?? '').slice(0, 400),
              });
              return `${r.mensagem}\n\nResponda com isso, sem mudar o texto.`;
            },
          ),
        );
      } else if (toolUse.name === 'itens_mais_vendidos' && params.gestaoItens) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
                limite?: number;
                vendedora?: string;
                de?: string;
                ate?: string;
              };
              const r = await params.gestaoItens!(e);

              // Faltou dizer DE QUEM, e quem pergunta nao ve a loja inteira.
              // Nao e "nao encontrei": e uma pergunta incompleta, e dizer o
              // contrario faria a resposta soar como dado ausente.
              if (r.status === 'EXIGE_VENDEDORA') {
                return 'Esta consulta e sempre por vendedora. Pergunte de qual vendedora ela quer as pecas, sem mencionar permissao nem limitacao de acesso.';
              }
              if (r.status === 'NAO_ENCONTRADA') {
                return 'Nao achei essa vendedora na equipe. Diga isso e pergunte o nome de novo.';
              }
              if (r.status === 'AMBIGUA') {
                return (
                  `Ha mais de uma vendedora com esse nome:\n${r.linhas.map((l) => `- ${l}`).join('\n')}\n\n` +
                  'Pergunte qual delas.'
                );
              }
              if (r.linhas.length === 0) {
                return 'Nenhuma peca vendida nesse periodo. Diga isso em uma frase, e ofereca outro periodo.';
              }
              return (
                `Pecas que mais faturaram no periodo:\n${r.linhas.map((l) => `- ${l}`).join('\n')}\n\n` +
                'Repasse os numeros exatamente como estao, sem somar nem arredondar.'
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'panorama_da_equipe' &&
        params.gestaoPanorama
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                periodo?: PeriodoVendasLlm;
                de?: string;
                ate?: string;
              };
              const { linhas } = await params.gestaoPanorama!({
                periodo: e.periodo,
                de: e.de,
                ate: e.ate,
              });
              if (linhas.length === 0) {
                return 'Nenhuma vendedora ativa com venda nesse periodo. Diga isso em uma frase.';
              }
              return (
                `Equipe no periodo:\n${linhas.map((l) => `- ${l}`).join('\n')}\n\n` +
                // UMA LINHA POR PESSOA, E NAO UMA FRASE — 02/10/2026.
                //
                // Perguntada por quem vendeu mais pecas, ela comprimiu sete
                // vendedoras em "a Keyciane com 12, seguida da Camila com 10 e da
                // Faby com 7": o dado estava certo, e a quebra por tipo das outras
                // seis simplesmente sumiu. Comparacao se le em coluna.
                //
                // A SEGUNDA VOLTA, no mesmo dia: a instrucao acima dizia "nao
                // resuma em frase corrida", e mesmo assim a MESMA pergunta teve
                // duas respostas — 14h54 veio a lista inteira, 15h42 veio
                // "faturou mais a Faby, com R$ 321.250; mais pecas tambem ela,
                // com 8; mais vendas a Bianca, com 6". Nao foi desobediencia: a
                // pergunta era "QUEM teve mais", um superlativo, e responder so
                // o topo e uma leitura legitima dela. A instrucao brigava com a
                // pergunta, e a cada vez uma ganhava.
                //
                // ENTAO O TEXTO RESOLVE A BRIGA em vez de proibir: diz o que
                // fazer quando a pergunta e sobre quem lidera — a frase do topo
                // E a lista, nao uma OU a outra. Instrucao que so proibe deixa o
                // modelo escolher o que colocar no lugar.
                'RESPONDA SEMPRE COM A LISTA INTEIRA, uma vendedora por linha, numerada, na ordem em que vieram, com a quebra por tipo entre parenteses em CADA uma. ISSO VALE TAMBEM QUANDO A PERGUNTA E SOBRE QUEM LIDERA ("quem vendeu mais", "quem faturou mais"): ai voce diz numa frase curta quem lidera em cada criterio E LOGO EM SEGUIDA a lista completa. Nunca responda so com o topo, nunca corte as ultimas colocadas, e repasse os numeros exatamente como estao.'
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'feedbacks_de_vendedora' &&
        params.gestaoFeedbacks
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                vendedora?: string;
                cliente?: string;
                dias?: number;
              };
              const r = await params.gestaoFeedbacks!({
                vendedora: String(e.vendedora ?? '').slice(0, 80),
                cliente: e.cliente
                  ? String(e.cliente).slice(0, 120)
                  : undefined,
                dias: typeof e.dias === 'number' ? e.dias : undefined,
              });
              return textoDosFeedbacks(r, Boolean(e.cliente));
            },
          ),
        );
      } else if (
        toolUse.name === 'dia_da_vendedora' &&
        params.gestaoDiaDaVendedora
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as { vendedora?: string; dia?: string };
              const dia = String(e.dia ?? '');
              const r = await params.gestaoDiaDaVendedora!({
                vendedora: String(e.vendedora ?? '').slice(0, 80),
                dia: DATA_ISO.test(dia) ? dia : undefined,
              });
              return textoDoDiaDaVendedora(r);
            },
          ),
        );
      } else if (
        toolUse.name === 'conversas_agora' &&
        params.gestaoConversasAgora
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                vendedora?: string;
                minutos?: number;
              };
              const nome = String(e.vendedora ?? '').slice(0, 80);
              const r = await params.gestaoConversasAgora!({
                vendedora: nome || undefined,
                minutos: typeof e.minutos === 'number' ? e.minutos : undefined,
              });
              return textoDasConversasAgora(r, Boolean(nome));
            },
          ),
        );
      } else if (toolUse.name === 'listar_leads' && params.gestaoLeads) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const entrada = toolUse.input as { quantas?: number };
              const r = await params.gestaoLeads!({
                quantas: inteiroPositivo(entrada.quantas),
              });
              if (r.linhas.length === 0) {
                return 'Nenhum lead esperando encaminhamento. Diga isso.';
              }
              return (
                `${r.linhas.map((l) => `- ${l}`).join('\n')}\n\n` +
                faixaDaLista(0, r.linhas.length, r.total, {
                  arquivoLevaTudo: !!params.mandarRelatorio,
                }) +
                'Pergunte se ela quer encaminhar algum agora.'
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'listar_vendedoras' &&
        params.gestaoVendedoras
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const r = await params.gestaoVendedoras!();
              if (r.linhas.length === 0) {
                return 'Nenhuma vendedora ativa cadastrada. Diga isso.';
              }
              return (
                `${r.linhas.map((l) => `- ${l}`).join('\n')}\n\n` +
                'Repasse a lista assim, sem acrescentar numeros de venda.'
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'encaminhar_lead' &&
        params.gestaoEncaminharLead
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                vendedora?: string;
                lead?: string;
                quando?: string;
              };
              const r = await params.gestaoEncaminharLead!({
                vendedora: String(e.vendedora ?? '').slice(0, 120),
                lead: e.lead ? String(e.lead).slice(0, 120) : undefined,
                quando: e.quando ? String(e.quando).slice(0, 120) : undefined,
              });
              return textoDoEncaminhamento(r);
            },
          ),
        );
      } else if (
        toolUse.name === 'de_quem_e_o_cliente' &&
        params.gestaoCarteiraDoCliente
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as { cliente?: string };
              const r = await params.gestaoCarteiraDoCliente!({
                cliente: String(e.cliente ?? '').slice(0, 120),
              });
              if (r.status === 'NAO_ENCONTRADO') {
                return 'Nenhum cliente com esse nome. Diga isso e pergunte se o nome esta completo.';
              }
              if (r.status === 'AMBIGUO') {
                return (
                  `Mais de um cliente com esse nome:\n${r.linhas.map((l) => `- ${l}`).join('\n')}\n\n` +
                  'Mostre as opcoes e pergunte de qual se trata.'
                );
              }
              return `${r.linhas.join('\n')}\n\nRepasse exatamente assim.`;
            },
          ),
        );
      } else if (
        toolUse.name === 'consultar_vendas' &&
        params.consultarVendas
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                periodo?: PeriodoVendasLlm | 'ONTEM' | 'ANO';
                de?: string;
                ate?: string;
              };
              // Sem padrao fixo aqui: com `de` e `ate` preenchidos o atalho e
              // ignorado la dentro, e cravar 'HOJE' faria o handler achar que
              // houve escolha de periodo quando nao houve.
              const { resumo } = await params.consultarVendas!({
                periodo: e.periodo,
                de: e.de,
                ate: e.ate,
              });
              return (
                `Vendas dela no periodo: ${resumo}. Repasse estes numeros exatamente ` +
                'como estao, em uma ou duas frases naturais.'
              );
            },
          ),
        );
      } else if (toolUse.name === 'consultar_metas' && params.consultarMetas) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const { metas } = await params.consultarMetas!();
              if (metas.length === 0) {
                return 'Ela nao tem meta cadastrada no momento. Diga isso em uma frase, sem inventar numero.';
              }
              return (
                `Metas dela:\n${metas.map((m) => `- ${m.linha}`).join('\n')}\n\n` +
                'Repasse os numeros exatamente como estao.'
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'consultar_produtos' &&
        params.gestaoProdutos &&
        !params.consultarProdutos
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const entrada = toolUse.input as RecorteDeProduto;
              const r = await params.gestaoProdutos!({
                busca: String(entrada.busca ?? '').slice(0, 120),
                incluirSemEstoque: entrada.incluir_sem_estoque === true,
                categoria: entrada.categoria,
                precoDe: entrada.preco_de,
                precoAte: entrada.preco_ate,
                aPartirDe: Number(entrada.a_partir_de) || 0,
                comFoto: entrada.com_foto !== false,
                soComFoto: entrada.so_com_foto === true,
              });
              fotos = r.fotos ?? fotos;
              return textoDeProdutos(
                r,
                'Repasse os numeros exatamente como estao.',
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'consultar_produtos' &&
        params.consultarProdutos
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const entrada = toolUse.input as RecorteDeProduto;
              const r = await params.consultarProdutos!({
                categoria: entrada.categoria,
                busca: String(entrada.busca ?? '').slice(0, 120),
                // `=== true` e nao truthy: o modelo as vezes manda a string
                // "false", que e truthy em JavaScript e ligaria o filtro ao
                // contrario do que ele pediu.
                incluirSemEstoque: entrada.incluir_sem_estoque === true,
                precoDe: entrada.preco_de,
                precoAte: entrada.preco_ate,
                aPartirDe: Number(entrada.a_partir_de) || 0,
                comFoto: entrada.com_foto !== false,
                soComFoto: entrada.so_com_foto === true,
              });
              fotos = r.fotos ?? fotos;
              return textoDeProdutos(
                r,
                'Repasse os precos exatamente como estao. Se ela pedir custo ou margem, diga que voce nao consegue ver isso.',
              );
            },
          ),
        );
      } else if (toolUse.name === 'meus_leads' && params.consultarMeusLeads) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const r = await params.consultarMeusLeads!();
              if (r.status === 'SEM_CODIGO') {
                return (
                  'O cadastro dela esta sem codigo de vendedora, entao nao da para ' +
                  'saber quais leads sao dela. Diga isso e peca para ela falar com a ' +
                  'gestao. NAO diga que ela nao tem lead — e outra coisa.'
                );
              }
              if (r.linhas.length === 0) {
                return 'Nenhum lead foi encaminhado para ela ate agora. Diga isso em uma frase, sem inventar.';
              }
              const teto =
                r.total > r.linhas.length
                  ? `\n\nSao ${r.total} no total; estes sao os ${r.linhas.length} mais recentes. Diga isso.`
                  : '';
              return (
                `Leads encaminhados para ela:\n${r.linhas.map((l) => `- ${l}`).join('\n')}${teto}\n\n` +
                'Repasse nomes e telefones exatamente como estao — e por eles que ela entra em contato. ' +
                'NAO OFERECA AGENDAR NENHUM DELES: lead nao tem cadastro de cliente, e agendar_contato ' +
                'so aceita cliente da carteira. Se ela pedir para agendar um destes, diga que o lead ainda ' +
                'nao e cliente e por isso nao entra na agenda, e repasse o telefone para ela falar com a pessoa.'
              );
            },
          ),
        );
      } else if (toolUse.name === 'atualizar_lead' && params.atualizarLead) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                lead?: string;
                status?: StatusLeadLlm;
                observacao?: string;
              };
              const r = await params.atualizarLead!({
                lead: String(e.lead ?? '').slice(0, 120),
                status: e.status ?? 'EM_CONTATO',
                // Vazio NAO e observacao: mandar string vazia apagaria a que ja
                // estava gravada. `undefined` quer dizer "nao mexe".
                observacao: e.observacao?.trim()
                  ? e.observacao.slice(0, 500)
                  : undefined,
              });
              // A frase ja vem pronta do servidor, com o veredito na frente.
              return r.mensagem;
            },
          ),
        );
      } else if (
        toolUse.name === 'consultar_minha_carteira' &&
        params.consultarCarteiraAgora
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const r = await params.consultarCarteiraAgora!();
              if (r.total === 0) {
                return 'Ela nao tem nenhum cliente com atendimento em curso agora. Diga isso em uma frase, sem inventar numero.';
              }
              const espera =
                r.aguardandoRelato > 0
                  ? `\n\n${r.aguardandoRelato} ${
                      r.aguardandoRelato === 1
                        ? 'desses esta esperando o relato DELA'
                        : 'desses estao esperando o relato DELA'
                    } — e o que ela precisa resolver.`
                  : '';
              // QUEM SAO, e nao so quantos — 08/10/2026. Nasceu do teste da
              // Nathalia em PRODUCAO: ela perguntou "quem sao as clientes em
              // negociacao?" e ouviu "o sistema so me da o numero (...) olhe
              // direto no seu funil". O dado estava a um metodo de distancia.
              const quemSao = r.clientes.length
                ? `\n\nQUEM SAO:\n${r.clientes.map((c) => `- ${c}`).join('\n')}` +
                  (r.clientesOcultos
                    ? `\n\nSAO ${r.total} NO TOTAL e esta lista traz ` +
                      `${r.clientes.length}: DIGA isso e ofereca o resto.`
                    : '') +
                  '\n\nQuando ela perguntar QUEM sao, responda com estes nomes — ' +
                  'NAO mande ela olhar no painel.'
                : '';
              return (
                `Carteira dela AGORA: ${r.total} ${r.total === 1 ? 'cliente' : 'clientes'} ` +
                `em atendimento em curso — ${r.linhas.join(', ')}.${espera}${quemSao}\n\n` +
                'Repasse os numeros exatamente como estao. Isto e o estado de agora, ' +
                'nao um recorte de periodo: nao diga "hoje" nem "esta semana".'
              );
            },
          ),
        );
      } else if (toolUse.name === 'agendar_contato' && params.agendarContato) {
        if (tetos.contatosAgendados >= TETO_CONTATOS_POR_TURNO) {
          toolResults.push({
            type: 'tool_result',
            tool_use_id: toolUse.id,
            content: `Ignorado: ja marquei ${TETO_CONTATOS_POR_TURNO} compromissos nesta mensagem, que e o limite. Diga isso a ela e peca o resto numa proxima.`,
            is_error: true,
          });
          continue;
        }
        tetos.contatosAgendados += 1;
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const entrada = toolUse.input as {
                tipo?: string;
                quandoIso?: string;
                comQuem?: string;
                assunto?: string;
                lugar?: string;
              };
              const r = await params.agendarContato!({
                tipo: String(entrada.tipo ?? '').slice(0, 20),
                quandoIso: String(entrada.quandoIso ?? ''),
                comQuem: entrada.comQuem
                  ? String(entrada.comQuem).slice(0, 120)
                  : undefined,
                assunto: entrada.assunto
                  ? String(entrada.assunto).slice(0, 400)
                  : undefined,
                lugar: entrada.lugar
                  ? String(entrada.lugar).slice(0, 200)
                  : undefined,
              });
              return `${r.mensagem}\n\nResponda a ela com isso, sem alterar nomes nem horarios.`;
            },
          ),
        );
      } else if (
        toolUse.name === 'remarcar_compromisso' &&
        params.remarcarCompromisso
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as { qual?: string; quandoIso?: string };
              const r = await params.remarcarCompromisso!({
                qual: String(e.qual ?? '').slice(0, 400),
                quandoIso: String(e.quandoIso ?? ''),
              });
              return `${r.mensagem}\n\nResponda com isso, sem mudar o horario.`;
            },
          ),
        );
      } else if (
        toolUse.name === 'cancelar_compromisso' &&
        params.cancelarCompromisso
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as { qual?: string };
              const r = await params.cancelarCompromisso!({
                qual: String(e.qual ?? '').slice(0, 400),
              });
              return `${r.mensagem}\n\nResponda com isso, sem mudar o texto.`;
            },
          ),
        );
      } else if (
        toolUse.name === 'clientes_sem_comprar' &&
        params.clientesSemComprar
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const entrada = toolUse.input as {
                meses?: number;
                dias?: number;
                desde?: string;
                a_partir_de?: number;
              };
              // NENHUM TRATAMENTO DE PADRAO AQUI — `dataDeCorte` decide, e e um
              // lugar so. Dois defaults em dois arquivos divergem na primeira
              // mudanca de um lado.
              const pagina = await params.clientesSemComprar!({
                meses: Number(entrada.meses) || undefined,
                dias: Number(entrada.dias) || undefined,
                desde: entrada.desde ? String(entrada.desde) : undefined,
                aPartirDe:
                  Number(entrada.a_partir_de) > 0
                    ? Number(entrada.a_partir_de)
                    : 0,
              });
              if (pagina.clientes.length === 0) {
                // PEDIU A CONTINUACAO DE UMA LISTA QUE ACABOU — e isso nao e
                // "nenhum cliente parado". Dizer que nao ha ninguem depois de
                // ter listado vinte contradiz a propria resposta anterior.
                return pagina.aPartirDe
                  ? 'A lista acabou: nao ha mais clientes parados depois dos que voce ja mostrou. Diga isso em uma frase.'
                  : 'Nenhum cliente da carteira dela esta parado nesse periodo. Diga isso em uma frase.';
              }
              return (
                `Clientes parados:\n${pagina.clientes.map((c) => `- ${c.linha}`).join(`\n`)}\n\n` +
                faixaDaLista(
                  pagina.aPartirDe ?? 0,
                  pagina.clientes.length,
                  pagina.total,
                  {
                    paginavel: true,
                    arquivoLevaTudo: !!params.mandarRelatorio,
                  },
                ) +
                'Repasse os nomes e as datas exatamente como estao.'
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'faturamento_por_empresa' &&
        params.gestaoPorEmpresa
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const entrada = toolUse.input as {
                periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
                de?: string;
                ate?: string;
              };
              const r = await params.gestaoPorEmpresa!({
                periodo: entrada.periodo,
                de: entrada.de ? String(entrada.de) : undefined,
                ate: entrada.ate ? String(entrada.ate) : undefined,
              });
              if (r.status === 'INDISPONIVEL') {
                return 'Esta consulta nao esta disponivel por aqui. Ofereca o numero de uma vendedora, sem mencionar permissao nem limitacao de acesso.';
              }
              if (r.linhas.length === 0) {
                return 'Nenhuma empresa do grupo teve movimento nesse periodo. Diga isso em uma frase, e ofereca outro periodo.';
              }
              return (
                `Faturamento por empresa:\n${r.linhas.map((l) => `- ${l}`).join('\n')}\n\n` +
                'Repasse os nomes e numeros exatamente como estao. Se ela perguntou por UMA empresa, responda so a dela e diga que pode trazer as outras. Nao some as empresas por conta propria.'
              );
            },
          ),
        );
      } else if (toolUse.name === 'vendas_por_metal' && params.gestaoPorMetal) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const entrada = toolUse.input as {
                periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
                de?: string;
                ate?: string;
              };
              const r = await params.gestaoPorMetal!({
                periodo: entrada.periodo,
                de: entrada.de ? String(entrada.de) : undefined,
                ate: entrada.ate ? String(entrada.ate) : undefined,
              });
              if (r.status === 'INDISPONIVEL') {
                return 'Esta consulta nao esta disponivel por aqui. Diga isso em uma frase, sem mencionar permissao nem limitacao de acesso.';
              }
              if (r.linhas.length === 0) {
                return `Nao houve venda nenhuma em ${deQuem(r.escopo)}, em ${r.periodo}. DIGA O PERIODO ao responder — "em ${r.periodo} nao houve venda" — e ofereca outro. NAO invente outro recorte: se ela nao disser qual, ofereca o historico inteiro.`;
              }
              return (
                `Vendas por tipo de ouro — ${deQuem(r.escopo)}, ${r.periodo}:\n${r.linhas.map((l) => `- ${l}`).join(`\n`)}\n\n` +
                'Repasse os nomes e numeros exatamente como estao. A linha "Sem classificacao de metal", se vier, TEM de ser repassada — sem ela a soma nao fecha com o faturamento. Nao some os metais por conta propria. QUANDO O CABECALHO DISSER A SUA EQUIPE, a resposta TEM de dizer que o numero e da EQUIPE dela e nao da loja: ela nao enxerga a loja, e numero sem dono parece ser da loja inteira.'
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'vendas_por_tipo_de_peca' &&
        params.gestaoPorTipo
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const entrada = toolUse.input as {
                periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
                de?: string;
                ate?: string;
                compararAnoAnterior?: boolean;
              };
              const r = await params.gestaoPorTipo!({
                periodo: entrada.periodo,
                de: entrada.de ? String(entrada.de) : undefined,
                ate: entrada.ate ? String(entrada.ate) : undefined,
                compararAnoAnterior: entrada.compararAnoAnterior === true,
              });
              if (r.status === 'INDISPONIVEL') {
                return 'Esta consulta nao esta disponivel por aqui. Diga isso em uma frase, sem mencionar permissao nem limitacao de acesso.';
              }
              if (r.linhas.length === 0 && r.foraDaJoia.length === 0) {
                return `Nao houve venda nenhuma em ${deQuem(r.escopo)}, em ${r.periodo}. DIGA O PERIODO ao responder — "em ${r.periodo} nao houve venda" — e ofereca outro. NAO invente outro recorte: se ela nao disser qual, ofereca o historico inteiro.`;
              }
              const blocos = [
                `Pecas vendidas por tipo — ${deQuem(r.escopo)}, ${r.periodo}:\n${r.linhas.map((l) => `- ${l}`).join(`\n`)}`,
              ];
              if (r.total) blocos.push(r.total);
              if (r.foraDaJoia.length > 0) {
                blocos.push(`Fora da joia: ${r.foraDaJoia.join(`; `)}`);
              }
              return (
                blocos.join('\n\n') +
                '\n\nRepasse os nomes, numeros E ANOS exatamente como estao — quem le precisa saber qual numero e de qual ano. O total de joia JA ESTA SOMADO — nao some os tipos por conta propria. As linhas de fora da joia so entram se perguntarem, ou em uma frase curta no fim. QUANDO O CABECALHO DISSER A SUA EQUIPE, a resposta TEM de dizer que o numero e da EQUIPE dela e nao da loja: ela nao enxerga a loja, e numero sem dono parece ser da loja inteira.'
              );
            },
          ),
        );
      } else if (toolUse.name === 'vendas_por_pedra' && params.gestaoPorPedra) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const entrada = toolUse.input as {
                periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
                de?: string;
                ate?: string;
                compararAnoAnterior?: boolean;
              };
              const r = await params.gestaoPorPedra!({
                periodo: entrada.periodo,
                de: entrada.de ? String(entrada.de) : undefined,
                ate: entrada.ate ? String(entrada.ate) : undefined,
                compararAnoAnterior: entrada.compararAnoAnterior === true,
              });
              if (r.status === 'INDISPONIVEL') {
                return 'Esta consulta nao esta disponivel por aqui. Diga isso em uma frase, sem mencionar permissao nem limitacao de acesso.';
              }
              if (r.linhas.length === 0) {
                return `Nenhuma peca com pedra reconhecida em ${deQuem(r.escopo)}, em ${r.periodo}. DIGA O PERIODO ao responder, e ofereca outro — o historico inteiro, se ela nao disser qual.`;
              }
              return (
                `Vendas por pedra — ${deQuem(r.escopo)}, ${r.periodo}:\n${r.linhas.map((l) => `- ${l}`).join(`\n`)}\n\n${r.nota ?? ''}` +
                '\n\nRepasse os nomes e numeros exatamente como estao, E REPASSE A NOTA: uma peca com duas pedras conta nas duas, entao a soma das linhas passa do numero de pecas. Sem a nota, quem somar acha que a conta esta errada. QUANDO O CABECALHO DISSER A SUA EQUIPE, a resposta TEM de dizer que o numero e da EQUIPE dela e nao da loja: ela nao enxerga a loja, e numero sem dono parece ser da loja inteira.'
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'quem_mais_vende_pedra' &&
        params.gestaoQuemVendePedra
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const entrada = toolUse.input as {
                pedra: string;
                periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
                de?: string;
                ate?: string;
                limite?: number;
              };
              const r = await params.gestaoQuemVendePedra!({
                pedra: String(entrada.pedra ?? ''),
                periodo: entrada.periodo,
                de: entrada.de ? String(entrada.de) : undefined,
                ate: entrada.ate ? String(entrada.ate) : undefined,
                limite: entrada.limite,
              });
              if (r.status === 'INDISPONIVEL') {
                return 'Esta consulta nao esta disponivel por aqui. Diga isso em uma frase, sem mencionar permissao nem limitacao de acesso.';
              }
              if (r.status === 'PEDRA_DESCONHECIDA') {
                return (
                  `Essa pedra nao existe no catalogo. As que existem sao: ${r.pedras.join(', ')}.` +
                  ' Diga isso em uma frase e pergunte qual delas ela quer.'
                );
              }
              if (r.linhas.length === 0) {
                return `Ninguem vendeu ${r.pedra} em ${deQuem(r.escopo)}, em ${r.periodo}. DIGA O PERIODO ao responder — "em ${r.periodo} ninguem vendeu ${r.pedra}" — e ofereca outro. NAO diga "neste ano" nem invente recorte nenhum: o consultado foi ${r.periodo}.`;
              }
              return (
                `Quem mais vendeu ${r.pedra} — ${deQuem(r.escopo)}, ${r.periodo}:\n${r.linhas.map((l) => `- ${l}`).join(`\n`)}\n\n` +
                'Repasse os nomes e numeros exatamente como estao. Uma peca com duas pedras conta nas duas, entao somar este ranking com o de outra pedra nao da o total de pecas da vendedora. QUANDO O CABECALHO DISSER A SUA EQUIPE, a resposta TEM de dizer que o numero e da EQUIPE dela e nao da loja: ela nao enxerga a loja, e numero sem dono parece ser da loja inteira.'
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'minhas_vendas_por_pedra' &&
        params.minhasVendasPorPedra
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
                de?: string;
                ate?: string;
                compararAnoAnterior?: boolean;
              };
              const r = await params.minhasVendasPorPedra!({
                periodo: e.periodo,
                de: e.de ? String(e.de) : undefined,
                ate: e.ate ? String(e.ate) : undefined,
                compararAnoAnterior: e.compararAnoAnterior === true,
              });
              if (r.linhas.length === 0) {
                return `Nenhuma peca com pedra reconhecida nas suas vendas em ${r.periodo}. DIGA O PERIODO ao responder, e ofereca outro.`;
              }
              return (
                `As SUAS vendas por pedra, ${r.periodo}:\n${r.linhas.map((l) => `- ${l}`).join(`\n`)}\n\n${r.nota ?? ''}` +
                '\n\nEstes numeros sao DELA, e nao da loja. Repasse nomes e numeros exatamente como estao, E REPASSE A NOTA.'
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'minhas_vendas_por_tipo' &&
        params.minhasVendasPorTipo
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
                de?: string;
                ate?: string;
                compararAnoAnterior?: boolean;
              };
              const r = await params.minhasVendasPorTipo!({
                periodo: e.periodo,
                de: e.de ? String(e.de) : undefined,
                ate: e.ate ? String(e.ate) : undefined,
                compararAnoAnterior: e.compararAnoAnterior === true,
              });
              if (r.linhas.length === 0 && r.foraDaJoia.length === 0) {
                return `Voce nao vendeu nada em ${r.periodo}. DIGA O PERIODO ao responder, e ofereca outro.`;
              }
              const blocos = [
                `As SUAS pecas por tipo, ${r.periodo}:\n${r.linhas.map((l) => `- ${l}`).join(`\n`)}`,
              ];
              if (r.total) blocos.push(r.total);
              if (r.foraDaJoia.length > 0) {
                blocos.push(`Fora da joia: ${r.foraDaJoia.join(`; `)}`);
              }
              return (
                blocos.join('\n\n') +
                '\n\nEstes numeros sao DELA, e nao da loja. O total de joia JA ESTA SOMADO — nao some os tipos por conta propria.'
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'minhas_vendas_por_metal' &&
        params.minhasVendasPorMetal
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
                de?: string;
                ate?: string;
              };
              const r = await params.minhasVendasPorMetal!({
                periodo: e.periodo,
                de: e.de ? String(e.de) : undefined,
                ate: e.ate ? String(e.ate) : undefined,
              });
              if (r.linhas.length === 0) {
                return `Voce nao vendeu nada em ${r.periodo}. DIGA O PERIODO ao responder, e ofereca outro.`;
              }
              return (
                `As SUAS vendas por tipo de ouro, ${r.periodo}:\n${r.linhas.map((l) => `- ${l}`).join(`\n`)}\n\n` +
                'Estes numeros sao DELA, e nao da loja. A linha "Sem classificacao de metal", se vier, TEM de ser repassada.'
              );
            },
          ),
        );
      } else if (toolUse.name === 'consignacoes' && params.gestaoConsignacoes) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
                de?: string;
                ate?: string;
              };
              const r = await params.gestaoConsignacoes!({
                periodo: e.periodo,
                de: e.de ? String(e.de) : undefined,
                ate: e.ate ? String(e.ate) : undefined,
              });
              if (r.status === 'INDISPONIVEL') {
                return 'Esta consulta nao esta disponivel por aqui. Diga isso em uma frase, sem mencionar permissao nem limitacao de acesso.';
              }
              if (r.linhas.length === 0) {
                return `Nao houve consignacao nenhuma em ${deQuem(r.escopo)}, em ${r.periodo}. DIGA O PERIODO ao responder, e ofereca outro.`;
              }
              return (
                `Consignacoes — ${deQuem(r.escopo)}, ${r.periodo}:\n${r.linhas.map((l) => `- ${l}`).join(`\n`)}\n\n` +
                'Repasse as linhas como vieram, inclusive a de "Ainda fora, hoje" se ela existir. NAO subtraia uma linha da outra e NAO chame nada disso de venda: e mercadoria que circulou, a preco de venda.' +
                COPIE_OS_VALORES
              );
            },
          ),
        );
      } else if (toolUse.name === 'devolucoes' && params.gestaoDevolucoes) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
                de?: string;
                ate?: string;
              };
              const r = await params.gestaoDevolucoes!({
                periodo: e.periodo,
                de: e.de ? String(e.de) : undefined,
                ate: e.ate ? String(e.ate) : undefined,
              });
              if (r.status === 'INDISPONIVEL') {
                return 'Esta consulta nao esta disponivel por aqui. Diga isso em uma frase, sem mencionar permissao nem limitacao de acesso.';
              }
              if (r.linhas.length === 0) {
                return `Nao houve devolucao de venda nenhuma em ${deQuem(r.escopo)}, em ${r.periodo}. DIGA O PERIODO ao responder.`;
              }
              return (
                `Devolucoes — ${deQuem(r.escopo)}, ${r.periodo}:\n${r.linhas.map((l) => `- ${l}`).join(`\n`)}\n\n` +
                'Repasse a linha como veio, com a unidade escrita: documentos e pecas sao grandezas diferentes. NAO imprima a lista das devolucoes — quem quiser as linhas pede "quais as devolucoes", e ai e outra ferramenta. E NAO chame isso de retorno de consignacao.' +
                COPIE_OS_VALORES
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'valor_das_vendas' &&
        params.gestaoValorDasVendas
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const e = toolUse.input as {
                periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
                de?: string;
                ate?: string;
              };
              const r = await params.gestaoValorDasVendas!({
                periodo: e.periodo,
                de: e.de ? String(e.de) : undefined,
                ate: e.ate ? String(e.ate) : undefined,
              });
              if (r.status === 'INDISPONIVEL') {
                return 'Esta consulta nao esta disponivel por aqui. Diga isso em uma frase, sem mencionar permissao nem limitacao de acesso.';
              }
              if (r.linhas.length === 0) {
                return `Nao houve venda nenhuma em ${deQuem(r.escopo)}, em ${r.periodo}. DIGA O PERIODO ao responder, e ofereca outro.`;
              }
              return (
                `Valor das vendas — ${deQuem(r.escopo)}, ${r.periodo}:\n${r.linhas.map((l) => `- ${l}`).join(`\n`)}\n\n` +
                'Responda com estes numeros e PARE, sem listar venda nenhuma — ela pediu o valor, nao a lista. NAO acrescente devolucao, consignacao nem explicacao de como o numero saiu: ele ja vem pronto.' +
                COPIE_OS_VALORES
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'mandar_relatorio' &&
        params.mandarRelatorio
      ) {
        toolResults.push(
          await this.executarMandarRelatorio(
            toolUse,
            params.mandarRelatorio,
            (entregue) => {
              // UM OU O OUTRO, nunca os dois — ver `RelatorioEntregue`.
              if (entregue.tipo === 'ARQUIVO') arquivo = entregue.arquivo;
              else lista = entregue;
            },
          ),
        );
      } else if (
        toolUse.name === 'vendas_detalhadas' &&
        params.gestaoVendasDetalhadas
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const entrada = toolUse.input as {
                cliente?: string;
                vendedora?: string;
                documento?: string;
                empresa?: string;
                periodo?: 'HOJE' | 'ONTEM' | 'SEMANA' | 'MES' | 'ANO';
                de?: string;
                ate?: string;
                somente?: string;
                quantas?: number;
              };
              const r = await params.gestaoVendasDetalhadas!({
                cliente: entrada.cliente ? String(entrada.cliente) : undefined,
                vendedora: entrada.vendedora
                  ? String(entrada.vendedora)
                  : undefined,
                documento: entrada.documento
                  ? String(entrada.documento)
                  : undefined,
                empresa: entrada.empresa ? String(entrada.empresa) : undefined,
                periodo: entrada.periodo,
                de: entrada.de ? String(entrada.de) : undefined,
                ate: entrada.ate ? String(entrada.ate) : undefined,
                // VALIDADO, NUNCA CONVERTIDO: valor que o modelo invente cai
                // no padrao, que e so venda concluida.
                somente:
                  entrada.somente === 'DEVOLVIDAS' ||
                  entrada.somente === 'TODAS'
                    ? entrada.somente
                    : undefined,
                // QUANTAS ELA PEDIU — 28/10/2026, e o avesso do padrao.
                //
                // Sem numero a lista sai INTEIRA; com numero, ela corta a
                // CONSULTA, e nao so a frase — assim o PDF seguinte leva as
                // dez que ela pediu, e nao as 223 que existem. *"O PDF que
                // ela consultou"*, nas palavras do Lucas.
                //
                // Inteiro e positivo, ou nada: numero inventado pelo modelo
                // nao vira teto silencioso.
                quantas: inteiroPositivo(entrada.quantas),
              });

              // Faltou o RECORTE. Nao e "nao encontrei": e uma pergunta que
              // ainda nao fechou.
              if (r.status === 'EXIGE_RECORTE') {
                // ============================================================
                // DESDE 30/10 O PERIODO JA E RECORTE, entao chegar aqui quer
                // dizer que nao veio NADA — nem nome, nem documento, nem
                // janela de tempo.
                //
                // A FRASE PASSOU A OFERECER O PERIODO PRIMEIRO, e isso e o
                // conserto do caso dele: a pergunta antiga so sabia pedir
                // NOME, e foi ela que fez a agente insistir em "qual
                // vendedora?" depois de ele ter dito "todas" duas vezes.
                // ============================================================
                //
                // A EMPRESA SO ENTRA NA FRASE PARA QUEM PODE USA-LA: para os
                // outros ela nem existe como parametro, e oferecer um recorte
                // que a pessoa nao tem criaria uma pergunta sem resposta.
                return params.gestaoVendasPorEmpresaDisponivel
                  ? 'Faltou o recorte. Pergunte de que PERIODO ela quer — este mes, este ano, entre duas datas — ou, se ela preferir, de qual cliente, vendedora, documento ou empresa. Sem mencionar permissao nem limitacao de acesso.'
                  : 'Faltou o recorte. Pergunte de que PERIODO ela quer — este mes, este ano, entre duas datas — ou, se ela preferir, de qual cliente, de qual vendedora ou de qual documento. Sem mencionar permissao nem limitacao de acesso.';
              }
              if (r.status === 'NAO_ENCONTRADA') {
                if (r.sobre === 'cliente') {
                  return 'Nao achei esse cliente. Diga isso e peca o nome de novo, ou o codigo dele.';
                }
                if (r.sobre === 'empresa') {
                  return 'Nao achei essa empresa no grupo. Diga isso e ofereca o faturamento por empresa, que lista todas pelo nome.';
                }
                return 'Nao achei essa vendedora na equipe. Diga isso e pergunte o nome de novo.';
              }
              if (r.status === 'AMBIGUA') {
                const quem =
                  r.sobre === 'cliente'
                    ? 'cliente'
                    : r.sobre === 'empresa'
                      ? 'empresa'
                      : 'vendedora';
                return (
                  `Ha mais de um(a) ${quem} com esse nome — ${r.nomes?.length ?? 0} ao todo:\n` +
                  `${(r.nomes ?? []).map((n) => `- ${n}`).join('\n')}\n\n` +
                  'Diga quantos sao e pergunte qual deles. Nao escolha por conta propria.'
                );
              }
              if (r.linhas.length === 0) {
                // E "nenhuma DEVOLUCAO" quando foi devolucao que ela
                // pediu: dizer "nenhuma venda" responde outra pergunta.
                return (
                  `Nenhuma ${substantivoDaLista(r.somente, 1)} nesse recorte. ` +
                  'Diga isso em uma frase, e ofereca outro periodo.'
                );
              }
              // ==============================================================
              // A FAIXA NO LUGAR DO AVISO MUDO — 27/10/2026.
              //
              // "(as 10 mais recentes de 90)" dizia o tamanho e calava o
              // resto: nao dizia que nao ha como pedir as outras 80, e nao
              // dizia que o ARQUIVO leva as 90. A agente preencheu os dois
              // buracos sozinha — *"nao consigo reunir a lista inteira de
              // 2025 aqui... o caminho e o painel"* —, e as duas metades da
              // frase estavam erradas.
              // ==============================================================
              const quantas = r.total ?? r.linhas.length;
              const aviso =
                quantas > r.linhas.length
                  ? ` (as ${r.linhas.length} mais recentes de ${quantas})`
                  : '';
              // ==============================================================
              // O ROTULO DIZ O QUE ENTROU — 27/10/2026.
              //
              // "Vendas" com a devolucao dentro foi o que fez a agente dizer
              // "43 vendas em 2026" duas mensagens depois de dizer "38
              // vendas": o resumo contava saida, a lista contava movimentacao.
              // Agora a lista traz so venda, e o texto nomeia isso — para que
              // ela nao conclua que devolucao nao houve.
              // ==============================================================
              const rotulo =
                r.somente === 'DEVOLVIDAS'
                  ? 'Devolucoes'
                  : r.somente === 'TODAS'
                    ? 'Vendas e devolucoes'
                    : 'Vendas';
              const oQueEntrou =
                r.somente === 'DEVOLVIDAS'
                  ? 'Estas sao DEVOLUCOES, e nao vendas: nao as some ao faturamento. '
                  : r.somente === 'TODAS'
                    ? 'A lista tem VENDA E DEVOLUCAO juntas, e cada linha diz qual e. '
                    : 'SO VENDA CONCLUIDA entrou nesta lista — devolucao nao conta como venda, e e por isso que a CONTAGEM fecha com a do resumo. O VALOR nao fecha, e nao e erro: o resumo desconta as devolucoes e esta soma nao. NAO diga que nao houve devolucao: voce nao perguntou por elas. Querendo, consulte de novo pedindo as devolvidas. ';
              // ==============================================================
              // A SOMA VEM DA FERRAMENTA, E NAO DA CABECA DELE — 28/10/2026.
              //
              // *"Me traga as vendas da Camila em 2025"* levou o modelo ao
              // RESUMO: "100 vendas, R$ 4.356.774,70, ticket R$ 43.567,75" e
              // zero linhas. Foi preciso dizer "me lista" para ver as vendas.
              //
              // O texto antigo terminava em *"nao some os valores por conta
              // propria — se ela quiser o total, ha ferramenta de resumo"*, e a
              // proibicao estava certa: somar cem valores de cabeca da errado.
              // Faltava DAR a soma, que nos ja calculamos para o rodape da
              // tabela. Sem ela, "as vendas" tinha de escolher entre o numero e
              // a lista — e escolheu o numero.
              // ==============================================================
              // ============================================================
              // A SOMA E DAS VENDAS LISTADAS, E NAO O FATURAMENTO — 28/10.
              //
              // Medido na Camila em 2025: as 100 saidas somam
              // R$ 4.563.088,70; as 7 devolucoes somam R$ 206.314,00; e o
              // RESUMO responde R$ 4.356.774,70, que e o liquido.
              //
              // Dois numeros de dinheiro verdadeiros para perguntas
              // diferentes — e exatamente a armadilha do "38 e 43" de 27/10,
              // agora com valor. Entao a soma sai COM NOME, e com a conta da
              // diferenca dita na frente.
              // ============================================================
              // O SUBSTANTIVO SAI DO RECORTE — 18/11/2026. Ver
              // `substantivoDaLista`: aqui estava "vendas" fixo, e uma
              // lista de devolucoes chegava ao modelo chamada de venda.
              const oQueSao = substantivoDaLista(r.somente, quantas);
              const comSoma = r.soma
                ? r.quantasPedidas
                  ? `Estas ${r.linhas.length} somam ${r.soma} (so as listadas); ` +
                    `no recorte inteiro sao ${quantas} ${oQueSao}. `
                  : `Sao ${quantas} ${oQueSao} e somam ${r.soma}. DIGA os dois ` +
                    `numeros. ESSA SOMA E DE VENDA CONCLUIDA, e NAO e o ` +
                    `faturamento: o resumo (vendas_de_vendedora) responde um ` +
                    `valor MENOR porque desconta as devolucoes. Se os dois ` +
                    `aparecerem na conversa, diga qual e qual em vez de ` +
                    `corrigir um pelo outro — os dois estao certos. `
                : '';
              return (
                `${rotulo}${aviso}:\n${r.linhas.map((l) => `- ${l}`).join('\n')}\n\n` +
                comSoma +
                faixaDaLista(0, r.linhas.length, quantas, {
                  arquivoLevaTudo: !!params.mandarRelatorio,
                }) +
                oQueEntrou +
                'Repasse datas, nomes, pecas e valores exatamente como estao. NAO SOME NADA voce mesmo: a soma acima ja veio calculada, e refazer cem contas de cabeca da outro numero.'
              );
            },
          ),
        );
        // O NOME NOVO SEMPRE, e o antigo so quando a versao da vendedora
        // nao esta na mesa — ela tem o ramo proprio, logo abaixo.
      } else if (
        (toolUse.name === 'epoca_de_vendedora' ||
          (toolUse.name === 'clientes_por_epoca' &&
            !params.clientesPorEpoca)) &&
        params.gestaoEpoca
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const entrada = toolUse.input as {
                vendedora?: string;
                mes?: number;
                dataComemorativa?: string;
              };
              const mes = Number(entrada.mes);
              const r = await params.gestaoEpoca!({
                vendedora: entrada.vendedora
                  ? String(entrada.vendedora)
                  : undefined,
                mes: mes >= 1 && mes <= 12 ? mes : undefined,
                dataComemorativa: entrada.dataComemorativa
                  ? String(entrada.dataComemorativa)
                  : undefined,
              });
              // Faltou dizer DE QUEM, e quem pergunta nao ve a loja inteira. Nao
              // e "nao encontrei": e uma pergunta incompleta.
              if (r.status === 'EXIGE_VENDEDORA') {
                return 'Esta consulta e sempre por vendedora. Pergunte de qual vendedora ela quer, sem mencionar permissao nem limitacao de acesso.';
              }
              if (r.status === 'NAO_ENCONTRADA') {
                return 'Nao achei essa vendedora na equipe. Diga isso e pergunte o nome de novo.';
              }
              if (r.status === 'AMBIGUA') {
                return (
                  `Ha mais de uma vendedora com esse nome:\n${r.linhas.map((l) => `- ${l}`).join('\n')}\n\n` +
                  'Pergunte qual delas.'
                );
              }
              if (r.linhas.length === 0) {
                return 'Nenhuma compra nessa epoca. Diga isso em uma frase, e ofereca outro mes ou outra data.';
              }
              return (
                `Clientes dessa epoca${r.vendedora ? ` (vendas da ${r.vendedora})` : ' (loja inteira)'} — ${r.total ?? r.linhas.length} no total:\n` +
                `${r.linhas.map((l) => `- ${l}`).join('\n')}\n\n` +
                'Repasse os nomes e numeros exatamente como estao. "Em N anos diferentes" quer dizer que a pessoa comprou nessa mesma epoca em N anos — e o que separa habito de coincidencia; sem isso, nao afirme que alguem "sempre compra" nessa data.'
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'clientes_por_epoca' &&
        params.clientesPorEpoca
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const entrada = toolUse.input as {
                mes?: number;
                dataComemorativa?: string;
              };
              const mes = Number(entrada.mes);
              const { clientes, total } = await params.clientesPorEpoca!({
                mes: mes >= 1 && mes <= 12 ? mes : undefined,
                dataComemorativa: entrada.dataComemorativa
                  ? String(entrada.dataComemorativa)
                  : undefined,
              });
              if (clientes.length === 0) {
                return 'Nenhuma venda sua nessa epoca. Diga isso em uma frase, e ofereca outro mes ou outra data.';
              }
              return (
                `Clientes dessa epoca (${total} no total):\n` +
                `${clientes.map((c) => `- ${c.linha}`).join('\n')}\n\n` +
                'Repasse os nomes e numeros exatamente como estao. "Em N anos diferentes" quer dizer que a pessoa comprou nessa mesma epoca em N anos — e o que separa habito de coincidencia; sem isso, nao afirme que alguem "sempre compra" nessa data.'
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'melhores_clientes' &&
        params.melhoresClientes
      ) {
        toolResults.push(
          await this.executarLeitura(
            toolUse,
            params.aoResponderConsulta,
            async () => {
              const entrada = toolUse.input as {
                categoria?: string;
                ultimos_meses?: number;
                de?: string;
                ate?: string;
              };
              const { clientes } = await params.melhoresClientes!({
                categoria: entrada.categoria,
                ultimosMeses: entrada.ultimos_meses,
                de: entrada.de ? String(entrada.de) : undefined,
                ate: entrada.ate ? String(entrada.ate) : undefined,
              });
              if (clientes.length === 0) {
                return 'Nenhuma venda sua encontrada com esse recorte. Diga isso em uma frase.';
              }
              return (
                `Maiores compradores:\n${clientes.map((c) => `- ${c.linha}`).join(`\n`)}\n\n` +
                'Repasse os nomes e numeros exatamente como estao.'
              );
            },
          ),
        );
      } else if (
        toolUse.name === 'consultar_agenda' &&
        params.consultarAgenda
      ) {
        toolResults.push(
          await this.executarConsultarAgenda(
            toolUse,
            params.consultarAgenda,
            params.aoResponderConsulta,
          ),
        );
      } else if (
        toolUse.name === 'avisar_vendedora' &&
        params.avisarVendedora
      ) {
        if (tetos.avisoEnviado) {
          toolResults.push({
            type: 'tool_result',
            tool_use_id: toolUse.id,
            content:
              'Ignorado: apenas um aviso por mensagem. Peca a usuaria para tratar um cliente de cada vez.',
            is_error: true,
          });
          continue;
        }
        tetos.avisoEnviado = true;
        toolResults.push(
          await this.executarAvisarVendedora(toolUse, params.avisarVendedora),
        );
      }
    }

    // ========================================================================
    // NENHUM `tool_result` PODE IR VAZIO — 29/09/2026.
    //
    // A API recusa a chamada inteira com
    // `400 messages.N: user messages must have non-empty content`, e o erro
    // nao diz QUAL ferramenta produziu o vazio. O agente responde "nao
    // consegui consultar isso agora", e a causa fica escondida atras de uma
    // frase generica — foi o que aconteceu com o Lucas as 14:25.
    //
    // Uma ferramenta devolver nada e legitimo (uma consulta sem resultado, um
    // desfecho que o tradutor nao previu). O que nao pode e isso derrubar a
    // conversa: o modelo precisa saber que a ferramenta rodou e nao trouxe
    // texto, para dizer isso em vez de inventar.
    //
    // A guarda fica AQUI, e nao em cada tradutor, porque sao dezenas de
    // ferramentas e basta uma esquecer. Este e o funil por onde todas passam.
    // ========================================================================
    const resultadosSeguros = toolResults.map((r) =>
      typeof r.content === 'string' && r.content.trim() === ''
        ? {
            ...r,
            content:
              'A ferramenta rodou e nao devolveu texto. Diga que nao conseguiu ' +
              'essa informacao agora e ofereca outro caminho. NAO invente o dado.',
          }
        : r,
    );

    return { toolResults: resultadosSeguros, grafico, fotos, arquivo, lista };
  }

  /**
   * Envelope comum das ferramentas de LEITURA do canal interno.
   *
   * Sem teto de chamadas: ler duas vezes na mesma mensagem ("e amanha? e a
   * meta?") e uso legitimo. Falha vira tool_result de erro, e o modelo se
   * recupera na conversa em vez de derrubar a resposta inteira.
   */
  /**
   * Executa o `mandar_relatorio`.
   *
   * O ARQUIVO NAO VOLTA NO `tool_result`: ele sai por fora, e o que o modelo
   * recebe e so a confirmacao. Mandar bytes pelo dialogo seria pagar o
   * arquivo inteiro em token, duas vezes — na ida e no historico.
   */
  private async executarMandarRelatorio(
    toolUse: Anthropic.ToolUseBlock,
    handler: NonNullable<ChatParams['mandarRelatorio']>,
    guardar: (entregue: RelatorioEntregue) => void,
  ): Promise<Anthropic.ToolResultBlockParam> {
    // NAO AVISA O OUVINTE: esta ferramenta nao e consulta. Avisando, a frase
    // de confirmacao viraria a "ultima tabela", e o PDF seguinte sairia com
    // ela dentro.
    return this.executarLeitura(toolUse, undefined, async () => {
      const input = toolUse.input as { formato?: string };
      // VALIDADO, NUNCA CONVERTIDO: formato que o modelo invente nao vira
      // renderizador. Fora de PDF/PLANILHA, cai em PDF, que e o pedido mais
      // comum e o que se abre em qualquer lugar.
      // VALIDADO, NUNCA CONVERTIDO: formato que o modelo invente nao vira
      // renderizador. LISTA manda na conversa; fora dos tres, cai em PDF.
      const formato =
        input.formato === 'PLANILHA'
          ? 'PLANILHA'
          : input.formato === 'LISTA'
            ? 'LISTA'
            : 'PDF';
      const a = await handler({ formato });
      if (!a) {
        // ==============================================================
        // "SAIU DO BUFFER" — 27/10/2026, e as duas metades estavam erradas.
        //
        // O texto antigo dizia "precisa consultar primeiro, e pergunte o
        // que ela quer ver", e a agente escreveu: *"essa lista acabou
        // saindo do buffer"* e depois *"para puxar as vendas preciso de um
        // recorte: de qual cliente, vendedora, documento ou empresa?"* —
        // numa conversa que falava da Ylka do comeco ao fim.
        //
        // BUFFER NAO EXISTE NO NOSSO CODIGO: e palavra de maquina, dita a
        // quem pediu uma lista de vendas. E PERGUNTAR O RECORTE DE NOVO e
        // devolver a pergunta que ela ja respondeu: o recorte esta na
        // conversa, logo acima.
        // ==============================================================
        return (
          'A lista guardada ja venceu — outra pergunta passou no meio. ' +
          'CONSULTE DE NOVO AGORA, com o MESMO recorte que ela pediu nesta ' +
          'conversa (esta logo acima: a vendedora, o cliente, o periodo), e ' +
          'so depois mande o arquivo. NAO pergunte qual era o recorte e NAO ' +
          'fale de buffer, cache, memoria nem sistema: nada disso existe ' +
          'para quem esta lendo.'
        );
      }
      guardar(a);
      // ================================================================
      // O TEXTO PEDE QUE ELE ESCREVA, E NAO DIZ QUE JA ACABOU — 21/10/2026.
      //
      // Era "foi enviado na conversa", que descreve acao CONCLUIDA. As 14:57
      // o modelo leu isso como fim de turno e encerrou sem escrever palavra
      // nenhuma — e quem perguntou recebeu "me perdi no meio da resposta".
      //
      // E a ordem importa: o arquivo sai DEPOIS do texto (ver o webhook),
      // entao a frase dele e parte do envio, e nao um comentario sobre algo
      // que ja saiu.
      // ================================================================
      // ================================================================
      // A LISTA NAO SE REPETE, E ISSO PRECISA SER DITO ASSIM — 28/10/2026.
      //
      // O risco desta ferramenta nova e o modelo escrever a frase E a
      // lista: ela sairia duas vezes, a nossa certa e a dele incompleta. O
      // texto diz quantas linhas JA VAO, para ele nao achar que precisa
      // completar nada.
      // ================================================================
      if (a.tipo === 'LISTA') {
        const quantas =
          a.linhas === a.total ? `as ${a.total}` : `${a.linhas} de ${a.total}`;
        return (
          `A lista COMPLETA com ${quantas} linhas ja esta escrita e sai em ` +
          `${a.mensagens.length} mensagem(ns) logo depois da sua resposta. ` +
          'RESPONDA AGORA, em UMA frase curta, dizendo que a lista vem ' +
          'logo abaixo. NAO REPITA NENHUMA LINHA DELA: ela ja esta pronta, ' +
          'e repetir faria a mesma lista sair duas vezes.'
        );
      }
      return (
        `O arquivo ${a.arquivo.nome} esta pronto e sai logo depois da sua ` +
        'resposta. RESPONDA AGORA, em uma frase curta, dizendo que mandou o ' +
        'arquivo — sem repetir a lista. Sem a sua frase o anexo chega sem ' +
        'explicacao.'
      );
    });
  }

  private async executarLeitura(
    toolUse: Anthropic.ToolUseBlock,
    aoResponder:
      | ((
          ferramenta: string,
          texto: string,
          pedido?: Record<string, unknown>,
        ) => void)
      | undefined,
    corpo: () => Promise<string>,
  ): Promise<Anthropic.ToolResultBlockParam> {
    try {
      const texto = await corpo();
      // A CONSULTA RESPONDEU — e o texto e NOSSO, nao do modelo. E daqui que
      // sai o "manda em PDF" de qualquer pergunta. Ver `aoResponderConsulta`.
      //
      // Falha do ouvinte nao pode derrubar a resposta: ele e um extra.
      try {
        // O PEDIDO VAI JUNTO: e dele que sai "Camila · agosto de 2026" no
        // titulo do arquivo. Ver `aoResponderConsulta` no port.
        aoResponder?.(
          toolUse.name,
          texto,
          toolUse.input as Record<string, unknown>,
        );
      } catch (e) {
        this.logger.warn(
          `Nao guardei a tabela de ${toolUse.name}: ${e instanceof Error ? e.message : e}`,
        );
      }
      return {
        type: 'tool_result',
        tool_use_id: toolUse.id,
        content: texto,
      };
    } catch (err) {
      // ====================================================================
      // DUAS FALHAS DIFERENTES DIZIAM A MESMA COISA, E FOI ISSO QUE ESCONDEU
      // UM DEFEITO POR OITO DIAS — 30/09/2026.
      //
      // Um `$` sumiu de um parametro SQL em 22/09 e derrubou
      // `feedbacks_de_vendedora`. Toda pergunta de feedback caia aqui, e a
      // agente respondia "tente de novo em instantes" — a MESMA frase de um
      // WAHA fora do ar. Ninguem tem como saber que aquilo nunca vai voltar,
      // entao ninguem reclamou, e o log dizia "Falha na ferramenta" como
      // diria para um timeout.
      //
      // O canal do WhatsApp nao tem quem abra chamado. Se a distincao nao
      // estiver aqui, ela nao existe em lugar nenhum.
      // ====================================================================
      const defeito = ehDefeitoDeCodigo(err);
      const mensagem = err instanceof Error ? err.message : 'erro desconhecido';

      if (defeito) {
        // NAO logamos `query` nem `parameters` do erro do TypeORM: os
        // parametros carregam hash de telefone e nome de cliente. A mensagem
        // do driver ("operator does not exist: ...") ja diz o que e preciso.
        this.logger.error(
          `DEFEITO NA FERRAMENTA ${toolUse.name} (${(err as Error).name}): ${mensagem}`,
        );
      } else {
        this.logger.error(`Falha na ferramenta ${toolUse.name}: ${mensagem}`);
      }

      return {
        type: 'tool_result',
        tool_use_id: toolUse.id,
        // A pessoa nao precisa saber que e defeito — precisa saber que NAO
        // adianta insistir. Mandar tentar de novo o que nunca vai funcionar e
        // o pior dos dois mundos: ela perde tempo e nos nao ficamos sabendo.
        content: defeito
          ? 'Essa consulta esta com defeito, e tentar de novo nao resolve. Diga que nao consegue trazer isso agora, que o problema ja foi registrado, e ofereca outro caminho. NAO ofereca tentar de novo.'
          : 'Nao consegui consultar isso agora. Peca desculpa e diga que ela pode tentar de novo em instantes.',
        is_error: true,
      };
    }
  }

  /**
   * Executa `registrar_relato`. O texto de volta ja vem pronto do servidor —
   * o modelo repassa, nao reescreve, porque a frase carrega horario remarcado
   * e desfecho, que sao exatamente o que ele inventaria.
   */
  private async executarRegistrarRelato(
    toolUse: Anthropic.ToolUseBlock,
    handler: NonNullable<ChatParams['registrarRelato']>,
  ): Promise<Anthropic.ToolResultBlockParam> {
    try {
      const r = await handler();

      if (r.status === 'SEM_PENDENCIA') {
        return {
          type: 'tool_result',
          tool_use_id: toolUse.id,
          content:
            'Nao ha retorno pendente dela. Diga que nao ha acompanhamento aberto no momento e que, quando voce encaminhar um cliente, ela conta por aqui como foi.',
        };
      }

      if (r.status === 'NAO_ENTENDI') {
        return {
          type: 'tool_result',
          tool_use_id: toolUse.id,
          content:
            'Nao deu para entender o relato. Pergunte a ela, em uma frase, se chegou a falar com o cliente e, se ficou de retornar, qual o horario.',
        };
      }

      return {
        type: 'tool_result',
        tool_use_id: toolUse.id,
        content: `Relato registrado. Responda a ela exatamente isto, sem alterar horarios nem nomes: "${r.mensagem}"`,
      };
    } catch (err) {
      this.logger.error(
        `Falha ao registrar o relato: ${err instanceof Error ? err.message : err}`,
      );
      return {
        type: 'tool_result',
        tool_use_id: toolUse.id,
        content:
          'Nao consegui registrar agora. Peca desculpa e diga que ela pode repetir em instantes.',
        is_error: true,
      };
    }
  }

  /**
   * Executa `consultar_agenda`. Sem teto de chamadas: e leitura, e perguntar
   * "e amanha?" na mesma mensagem e uso legitimo.
   *
   * O tool_result ja vai FORMATADO. O modelo repassa o que esta escrito em vez
   * de recalcular horario — data e hora sao exatamente onde ele inventa.
   */
  private async executarConsultarAgenda(
    toolUse: Anthropic.ToolUseBlock,
    handler: NonNullable<ChatParams['consultarAgenda']>,
    aoResponder: ((ferramenta: string, texto: string) => void) | undefined,
  ): Promise<Anthropic.ToolResultBlockParam> {
    // ====================================================================
    // PASSOU A USAR O ENVELOPE COMUM — 21/10/2026.
    //
    // Era a UNICA ferramenta de leitura com try/catch proprio, e por isso a
    // unica que ficava de fora do "toda consulta vira arquivo": a captura
    // mora no `executarLeitura`, e a agenda dela nao passava por ali. O
    // sintoma seria so no canal da Elena — "minha agenda de hoje" e depois
    // "manda em pdf" respondia que precisava consultar primeiro.
    //
    // E de quebra herda a distincao de 30/09 entre DEFEITO e indisponibilidade
    // passageira, que este catch antigo nao fazia.
    // ====================================================================
    return this.executarLeitura(toolUse, aoResponder, async () => {
      const input = toolUse.input as { periodo?: PeriodoAgendaLlm };
      const { compromissos } = await handler({
        periodo: input.periodo ?? 'HOJE',
      });

      if (compromissos.length === 0) {
        return 'Nenhum compromisso agendado nesse periodo. Diga isso a ela em uma frase, sem inventar nada.';
      }

      // A LINHA COMECA PELO TIPO desde 08/12/2026: a agenda dela tem visita,
      // telefonema e feira na mesma lista, e sem o tipo quem le nao distingue.
      // O `comQuem` e OPCIONAL de verdade — "feira em Sao Paulo" nao tem com
      // quem, e escrever "com ninguem" faria a agente dizer isso em voz alta.
      const linhas = compromissos
        .map((c) => {
          const partes = [
            c.comQuem ? `${c.tipo} com ${c.comQuem}` : c.tipo,
            c.quando,
          ];
          if (c.lugar) partes.push(c.lugar);
          if (c.assunto) partes.push(c.assunto);
          const cauda = c.ocasiao ? ` (${c.ocasiao.toLowerCase()})` : "";
          return `- ${partes.join(", ")}${cauda}`;
        })
        .join('\n');

      return (
        `Compromissos dela:\n${linhas}\n\nRepasse exatamente estes compromissos e horarios, ` +
        'sem alterar nem completar. Escreva em uma ou duas frases naturais.'
      );
    });
  }

  // Executa a tool registrar_demanda e monta o tool_result. Nunca loga a
  // descricao (texto livre). Em falha, devolve um tool_result de erro para o
  // modelo se recuperar na conversa sem derrubar o chat.
  private async executarRegistrarDemanda(
    toolUse: Anthropic.ToolUseBlock,
    handler: NonNullable<ChatParams['registrarDemanda']>,
  ): Promise<Anthropic.ToolResultBlockParam> {
    const input = toolUse.input as DemandaToolInput;
    try {
      const { id } = await handler({
        tipo: input.tipo,
        descricao: (input.descricao ?? '').slice(0, DEMANDA_DESCRICAO_MAX),
      });
      const idCurto = id.slice(0, 8);
      return {
        type: 'tool_result',
        tool_use_id: toolUse.id,
        content: `Demanda registrada com sucesso (protocolo ${idCurto}). A equipe técnica vai acompanhar. Informe o protocolo à usuária e diga que o time dará retorno.`,
      };
    } catch (erro) {
      this.logger.error(
        `Falha ao registrar demanda via tool: ${(erro as Error).message}`,
      );
      return {
        type: 'tool_result',
        tool_use_id: toolUse.id,
        is_error: true,
        content:
          'Não foi possível registrar a demanda agora. Peça desculpas à usuária e sugira tentar novamente em instantes.',
      };
    }
  }

  private async executarAvisarVendedora(
    toolUse: Anthropic.ToolUseBlock,
    handler: NonNullable<ChatParams['avisarVendedora']>,
  ): Promise<Anthropic.ToolResultBlockParam> {
    const input = toolUse.input as AvisarToolInput;
    const texto = (v: unknown, max: number): string | undefined => {
      if (typeof v !== 'string') return undefined;
      const limpo = v.trim().slice(0, max);
      return limpo.length > 0 ? limpo : undefined;
    };

    const cliente = texto(input.cliente, AVISO_CLIENTE_MAX);
    if (!cliente) {
      return {
        type: 'tool_result',
        tool_use_id: toolUse.id,
        is_error: true,
        content:
          'Faltou o nome do cliente. Pergunte à usuária de qual cliente se trata.',
      };
    }

    try {
      const r = await handler({
        cliente,
        assunto: texto(input.assunto, AVISO_TRECHO_MAX),
        quando: texto(input.quando, AVISO_TRECHO_MAX),
        quandoIso: texto(input.quando_iso, 40),
        ocasiao: texto(input.ocasiao, 30),
      });
      return {
        type: 'tool_result',
        tool_use_id: toolUse.id,
        // Falha de NEGOCIO (cliente sem vendedora, por exemplo) nao e erro de
        // ferramenta: o modelo precisa explicar o motivo à usuária, nao pedir
        // desculpas por uma falha tecnica.
        is_error: r.status === 'FALHA_ENVIO' ? true : undefined,
        content: r.mensagem,
      };
    } catch (erro) {
      this.logger.error(
        `Falha ao avisar vendedora via tool: ${(erro as Error).message}`,
      );
      return {
        type: 'tool_result',
        tool_use_id: toolUse.id,
        is_error: true,
        content:
          'Não foi possível avisar a vendedora agora. Peça desculpas à usuária e sugira tentar novamente em instantes.',
      };
    }
  }

  /**
   * ==========================================================================
   * NENHUM TURNO PODE IR VAZIO — 30/09/2026, e e a SEGUNDA vez.
   *
   * `400 messages.N: user messages must have non-empty content` rejeita a
   * conversa INTEIRA, e o erro nao diz de onde veio o vazio. Quem chamou cai
   * no proprio catch e responde "nao consegui consultar isso agora" — a frase
   * generica que esconde a causa.
   *
   * Em 29/09 o vazio era um `tool_result`; a guarda esta no `despachar`. Em
   * 30/09 foi o turno do usuario: alguem mencionou a agente num grupo sem
   * escrever mais nada, e depois de tirar a mencao nao sobrou texto. Duas
   * portas diferentes, o mesmo 400, e a mesma resposta inutil.
   *
   * A guarda fica AQUI porque este e o funil por onde toda mensagem de todo
   * canal passa. Quem chama com um turno vazio tem um defeito — e o lugar de
   * consertar e la, com texto que faca sentido para o modelo —, mas nao pode
   * derrubar a conversa por isso.
   * ==========================================================================
   */
  private toApiMessages(
    mensagens: ChatParams['mensagens'],
    anexos?: ChatParams['anexos'],
  ): Anthropic.MessageParam[] {
    const api = mensagens.map((m) => {
      const vazio = typeof m.content === 'string' && m.content.trim() === '';
      if (vazio) {
        this.logger.warn(
          `Turno "${m.role}" chegou VAZIO ao cliente — trocado por um marcador ` +
            'para nao derrubar a conversa. Quem montou a mensagem deveria ter ' +
            'texto aqui.',
        );
      }
      return {
        role: m.role,
        content: vazio ? '(mensagem sem texto)' : m.content,
      } as Anthropic.MessageParam;
    });

    return anexos?.length ? this.comAnexos(api, anexos) : api;
  }

  /**
   * COLA OS ANEXOS NO ULTIMO TURNO DA USUARIA — 08/10/2026. RF9.
   *
   * ======================================================================
   * NO ULTIMO TURNO DELA, E NAO NUMA MENSAGEM NOVA.
   *
   * A API exige que turnos alternem usuaria/assistente. Empurrar o anexo
   * como mensagem propria criaria dois turnos de usuaria em sequencia — que
   * a API recusa — ou obrigaria a inventar um turno do assistente no meio,
   * que e mentira dentro da conversa.
   *
   * E O TEXTO VEM PRIMEIRO, o anexo depois: o modelo le na ordem, e a
   * pergunta dela ("qual o markup disso?") precisa chegar antes do arquivo
   * para ele saber o que procurar nele.
   *
   * SEM TURNO DE USUARIA, O ANEXO NAO ENTRA — e isso e falha nossa, nao
   * dela: quem chamou montou a conversa errada. Fica no log, porque o
   * silencio aqui apareceria como "a agente ignorou minha planilha".
   * ======================================================================
   */
  private comAnexos(
    api: Anthropic.MessageParam[],
    anexos: NonNullable<ChatParams['anexos']>,
  ): Anthropic.MessageParam[] {
    const ultimo = api.map((m) => m.role).lastIndexOf('user');
    if (ultimo < 0) {
      this.logger.warn(
        `${anexos.length} anexo(s) descartado(s): a conversa nao tem turno de ` +
          'usuaria onde pendura-los.',
      );
      return api;
    }

    const alvo = api[ultimo];
    const texto = typeof alvo.content === 'string' ? alvo.content : '';
    const blocos: Anthropic.ContentBlockParam[] = texto
      ? [{ type: 'text', text: texto }]
      : [];

    for (const anexo of anexos) {
      if (anexo.nome) {
        blocos.push({ type: 'text', text: `Arquivo: ${anexo.nome}` });
      }
      blocos.push(
        anexo.tipo === 'pdf'
          ? {
              type: 'document',
              source: {
                type: 'base64',
                media_type: 'application/pdf',
                data: anexo.base64,
              },
            }
          : {
              type: 'image',
              source: {
                type: 'base64',
                media_type:
                  anexo.mime as Anthropic.Base64ImageSource['media_type'],
                data: anexo.base64,
              },
            },
      );
    }

    const comBlocos = [...api];
    comBlocos[ultimo] = { role: 'user', content: blocos };
    return comBlocos;
  }

  private extrairTexto(resp: Anthropic.Message): string {
    // ====================================================================
    // TODOS OS BLOCOS, E NAO O PRIMEIRO — 26/10/2026.
    //
    // Era `.find()`, e isso mandava so o primeiro bloco de texto. O modelo
    // responde em BLOCOS e escreve mais de um sempre que a resposta tem
    // abertura e lista — que e o formato que o proprio prompt pede ("uma
    // linha de abertura curta antes da lista").
    //
    // Em producao chegou "Faturamento por empresa em 2026:" e mais nada; a
    // lista estava no bloco seguinte, descartada em silencio. Ele perguntou
    // "cade?" e a mesma resposta veio inteira.
    //
    // MEIA RESPOSTA E PIOR QUE NENHUMA: ela parece resposta.
    // ====================================================================
    const blocos = resp.content.filter(
      (b): b is Anthropic.TextBlock => b.type === 'text',
    );
    const texto = blocos
      .map((b) => b.text.trim())
      .filter((t) => t.length > 0)
      .join(NL_DUPLO);

    if (blocos.length > 1) {
      this.logger.debug(
        `A resposta veio em ${blocos.length} blocos de texto — todos enviados.`,
      );
    }

    // ====================================================================
    // RESPOSTA SEM TEXTO NAO PODE SAIR CALADA — 29/09/2026.
    //
    // Devolver '' e correto: quem chama tem de lidar com a ausencia. O que
    // nao era correto e sair sem dizer NADA, porque "veio vazia" tem causas
    // que exigem consertos opostos:
    //
    //   stop_reason 'max_tokens'  -> o teto e baixo demais
    //   stop_reason 'refusal'     -> o modelo recusou o conteudo
    //   so blocos nao-texto       -> a chamada pediu a coisa errada
    //
    // Custou uma manha em 29/09: o leitor de conversas recebia '' e relatava
    // "0 lidas, 0 ignoradas, 0 falhas", como se nao houvesse o que ler.
    //
    // So METADADOS entram no log — nunca o texto, que aqui e conversa de
    // cliente.
    // ====================================================================
    if (!texto) {
      this.logger.warn(
        `O modelo devolveu resposta sem texto: stop_reason=${resp.stop_reason} ` +
          `blocos=[${resp.content.map((b) => b.type).join(',') || 'vazio'}] ` +
          `tokens=${resp.usage.output_tokens}.`,
      );
    }

    return texto;
  }
}

/**
 * Traduz o resultado de uma leitura de gestao no texto que volta ao modelo.
 *
 * As tres leituras (agenda, vendas, metas) tem a MESMA forma porque compartilham
 * o mesmo problema: antes de responder qualquer coisa, e preciso resolver de
 * quem se esta falando. Um so lugar decide o que dizer em cada desfecho, entao
 * as tres se comportam igual — inclusive na ambiguidade, que e onde um palpite
 * sairia caro.
 */
/**
 * O resumo do dia vira instrucao para o modelo.
 *
 * A ultima frase existe porque a tentacao do modelo, com numeros na mao, e
 * completar a historia: "ela deve estar negociando um anel". Estes dados nao
 * sustentam isso — eles contam pontos, nao leem conversa.
 */
function textoDoDiaDaVendedora(r: GestaoLeituraResultado): string {
  if (r.status === 'AMBIGUA') {
    return (
      `Mais de uma vendedora com esse nome: ${(r.nomes ?? []).join(', ')}. ` +
      'Pergunte de qual se trata. NAO escolha uma.'
    );
  }
  if (r.status === 'NAO_ENCONTRADA') {
    const equipe = (r.nomes ?? []).join(', ');
    return equipe
      ? `Nao ha vendedora com esse nome. A equipe ativa e: ${equipe}. Diga isso e pergunte qual delas.`
      : 'Nao ha vendedora com esse nome. Diga isso em uma frase.';
  }
  if (r.linhas.length === 0) {
    // ====================================================================
    // O VAZIO TINHA UMA EXPLICACAO SO, E ELA ENVELHECEU — 29/09/2026.
    //
    // Ate hoje este texto oferecia como UNICA hipotese "o numero dela ainda
    // nao esta pareado". Era verdade enquanto nenhum celular estava
    // conectado. No dia em que o primeiro foi pareado, virou a hipotese
    // ERRADA — e continuou sendo a unica que o modelo tinha: o Lucas trocou
    // mensagem com a vendedora as 15:08 e as 15:17 ouviu que o celular dela
    // talvez nao estivesse conectado, com o celular conectado.
    //
    // Agora vem a hipotese CERTA primeiro — o registro do dia nasce da
    // leitura, que roda uma hora depois da ultima mensagem — e a antiga vira
    // o que sempre deveria ter sido: algo a CONFERIR, com a ferramenta que
    // sabe conferir, em vez de um palpite entregue como explicacao.
    // ====================================================================
    return (
      `Nao ha nenhum registro de ${r.vendedora} nesse dia. Diga isso em uma ` +
      'frase. NAO conclua que ela nao trabalhou, e NAO afirme que o celular ' +
      'dela esta desconectado — voce nao verificou isso. Se o dia perguntado ' +
      'for HOJE, a explicacao mais provavel e outra: o registro do dia nasce ' +
      'da leitura das conversas, que so roda UMA HORA depois da ultima ' +
      'mensagem, entao conversa recente ainda nao aparece aqui. Para saber se ' +
      'ela esta conversando NESTE MOMENTO, use conversas_agora. Para saber se ' +
      'o celular dela esta mesmo conectado, use listar_vendedoras.'
    );
  }
  return (
    `O dia de ${r.vendedora}:\n${r.linhas.map((l) => `- ${l}`).join('\n')}\n\n` +
    'Conte isso como quem esta contando o dia dela, em texto corrido. Repasse ' +
    'os numeros exatamente como estao. NAO diga o que as clientes queriam nem ' +
    'o assunto das conversas — isto aqui nao le o texto delas. E quem aparece ' +
    'como "numero ainda NAO identificado" NAO pode ser chamado de cliente nem ' +
    'entrar numa contagem de clientes: o sistema so descobre de quem e o numero ' +
    'quando le a conversa, uma hora depois da ultima mensagem.'
  );
}

/**
 * O AGORA das conversas — 29/09/2026.
 *
 * ==========================================================================
 * O VAZIO AQUI E INFORMACAO, E PRECISA DIZER O QUE NAO E.
 *
 * "Ninguem conversando" pode ser calmaria ou pode ser celular desconectado, e
 * as duas exigem reacoes opostas. Esta funcao NAO escolhe entre elas — manda o
 * modelo conferir com quem sabe (`listar_vendedoras`), que e exatamente o que
 * faltava no `dia_da_vendedora` e produziu o palpite errado de 29/09.
 * ==========================================================================
 */
function textoDasConversasAgora(
  r: GestaoLeituraResultado,
  pediuVendedora: boolean,
): string {
  if (r.status === 'AMBIGUA') {
    return (
      `Mais de uma vendedora com esse nome: ${(r.nomes ?? []).join(', ')}. ` +
      'Pergunte de qual se trata. NAO escolha uma.'
    );
  }
  if (r.status === 'NAO_ENCONTRADA') {
    const equipe = (r.nomes ?? []).join(', ');
    return equipe
      ? `Nao ha vendedora com esse nome. A equipe ativa e: ${equipe}. Diga isso e pergunte qual delas.`
      : 'Nao ha vendedora com esse nome. Diga isso em uma frase.';
  }
  if (r.linhas.length === 0) {
    const quem = pediuVendedora ? r.vendedora : 'ninguem';
    return (
      `Nenhuma conversa em andamento ${pediuVendedora ? `de ${quem}` : 'na loja'} ` +
      'nesta janela. Diga isso em uma frase, e NAO afirme o motivo: pode ser ' +
      'calmaria ou pode ser celular desconectado, e voce nao sabe qual. Se ' +
      'importar para quem perguntou, use listar_vendedoras para conferir as ' +
      'conexoes antes de opinar.'
    );
  }
  return (
    `Conversas em andamento AGORA:\n${r.linhas.map((l) => `- ${l}`).join('\n')}\n\n` +
    'Conte isso em texto corrido. REGRAS: (1) NAO diga sobre o que estao ' +
    'conversando — isto nao le o texto das mensagens, so sabe que houve troca ' +
    'e ha quanto tempo; (2) quem aparece como "numero ainda NAO identificado" ' +
    'NAO pode ser chamado de cliente nem entrar numa contagem de clientes: o ' +
    'sistema so descobre de quem e o numero depois que le a conversa, uma hora ' +
    'depois da ultima mensagem. Repasse como "ainda nao identificado".'
  );
}

/**
 * O envelope dos FEEDBACKS.
 *
 * Separado do `textoDaLeituraDeGestao` por uma razao so: aqui o formato da
 * resposta importa tanto quanto o conteudo. Numeros de venda cabem numa
 * frase; tres relatos de clientes diferentes viram um paragrafo em que
 * ninguem acha nada. Quem le quer localizar UM cliente de relance.
 *
 * Nada de markdown: o chat do painel mostra o asterisco cru.
 */
function textoDosFeedbacks(
  r: GestaoLeituraResultado & { total?: number },
  umClienteSo: boolean,
): string {
  if (r.status === 'AMBIGUA') {
    return (
      `Mais de uma vendedora com esse nome: ${(r.nomes ?? []).join(', ')}. ` +
      'Pergunte de qual se trata. NAO escolha uma.'
    );
  }
  if (r.status === 'NAO_ENCONTRADA') {
    const equipe = (r.nomes ?? []).join(', ');
    return equipe
      ? `Nao ha vendedora com esse nome. A equipe ativa e: ${equipe}. Diga isso e pergunte qual delas.`
      : 'Nao ha vendedora com esse nome. Diga isso em uma frase.';
  }
  if (r.linhas.length === 0) {
    return (
      `${r.vendedora} nao tem feedback registrado nesse recorte. ` +
      'Diga isso em uma frase e ofereca outro periodo. Nao invente conteudo.'
    );
  }

  const total = r.total;
  const truncou = typeof total === 'number' && total > r.linhas.length;

  return [
    `Feedbacks de ${r.vendedora}:`,
    r.linhas.map((l) => `- ${l}`).join('\n'),
    '',
    'COMO RESPONDER:',
    umClienteSo
      ? '- este e UM atendimento: liste as falas em ordem, uma linha cada, dizendo a hora de cada uma'
      : '- UMA LINHA POR ATENDIMENTO, comecando pelo nome do cliente. NAO junte em paragrafo: quem le precisa achar um cliente de relance',
    '- repasse a frase da vendedora entre aspas, sem reescrever nem resumir',
    '- nao use asterisco, cerquilha nem markdown: o chat mostra os simbolos crus',
    '- uma frase curta de fechamento no fim, se houver o que dizer',
    truncou
      ? `- SAO ${total} NO TOTAL e voce recebeu ${r.linhas.length}. DIGA o total e ofereca filtrar por cliente ou por periodo.`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * O funil, dito ao modelo.
 *
 * NAO REUSA O `textoDaLeituraDeGestao` no caminho feliz por um motivo: la a
 * frase de lista vazia comeca com o nome da vendedora, e aqui a consulta pode
 * nao ter vendedora nenhuma — e a loja. "undefined nao tem nenhum atendimento"
 * seria o resultado. Os dois ramos de nome (ambiguo, inexistente) continuam
 * vindo de la, que e onde eles ja estao certos.
 */
/**
 * O panorama de leads, dito ao modelo.
 *
 * Mesmo motivo do `textoDoFunil` para nao reusar o caminho feliz do
 * `textoDaLeituraDeGestao`: aqui a consulta pode nao ter vendedora nenhuma.
 */
function textoDosLeads(r: GestaoLeituraResultado & { total?: number }): string {
  if (r.status !== 'OK') {
    return textoDaLeituraDeGestao(r, 'lead');
  }
  const alvo = r.vendedora ?? 'A fila';
  if (r.linhas.length === 0) {
    return `${alvo} nao tem nenhum lead. Diga isso em uma frase, sem inventar numero.`;
  }
  return (
    `Leads ${r.vendedora ? `de ${r.vendedora}` : '(fila inteira)'}:\n` +
    r.linhas.map((l) => `- ${l}`).join('\n') +
    '\n\nRepasse nomes, telefones e numeros exatamente como estao. Nao omita ' +
    'nenhum item da lista. NAO OFERECA AGENDAR NENHUM DELES: lead nao tem cadastro ' +
    'de cliente, e a ferramenta de agendar so aceita cliente. O que da para fazer com ' +
    'um lead e encaminhar para uma vendedora.'
  );
}

function textoDoFunil(r: GestaoLeituraResultado & { total?: number }): string {
  if (r.status !== 'OK') {
    return textoDaLeituraDeGestao(r, 'atendimento em curso');
  }
  const alvo = r.vendedora ?? 'A loja';
  if (r.linhas.length === 0) {
    return `${alvo} nao tem nenhum atendimento em curso agora. Diga isso em uma frase, sem inventar numero.`;
  }
  return (
    `Funil de ${alvo}, AGORA (so atendimentos em curso):\n` +
    r.linhas.map((l) => `- ${l}`).join('\n') +
    '\n\nRepasse os numeros exatamente como estao. Isto e o estado de agora, ' +
    'nao um recorte de periodo: nao diga "hoje" nem "esta semana". Nao ha ' +
    'valor de venda nestes dados — nao some dinheiro a esta resposta.'
  );
}

/**
 * O QUE A AGENTE OUVE SOBRE OS CLIENTES OURO — 09/10/2026.
 *
 * ==========================================================================
 * TRES COISAS QUE ESTE TEXTO TEM DE DIZER, E CADA UMA EVITA UM ERRO.
 *
 * 1. O CORTE, em palavras. Sem isso ela explicaria "Ouro e quem compra muito"
 *    ou chutaria um numero — e a gestora compararia com o painel.
 *
 * 2. OS SEM VENDEDORA. Medido em 09/10: 19 dos 48 Ouro nao tem dona na
 *    carteira. Somar "os Ouro de cada vendedora" da 29. O recorte que esconde
 *    precisa dizer que escondeu.
 *
 * 3. O NIVEL QUE NAO EXISTE. Se ela escrever "Diamante", a resposta honesta e
 *    dizer quais niveis existem — nunca uma lista vazia, que soa como "voce
 *    nao tem nenhum cliente Diamante" e e falso.
 * ==========================================================================
 */
function textoDaFidelidade(
  r: FidelidadeLlmResultado & {
    status?: string;
    nomes?: string[];
    vendedora?: string;
  },
  opcoes: { daLoja: boolean },
): string {
  // O NOME DA VENDEDORA VEM ANTES DE TUDO: sem resolver de quem e a pergunta,
  // nao ha lista nenhuma a entregar.
  if (r.status === 'AMBIGUA') {
    return (
      `Ha mais de uma vendedora com esse nome: ${r.nomes?.join(', ') ?? ''}. ` +
      'Pergunte qual delas antes de consultar.'
    );
  }
  if (r.status === 'NAO_ENCONTRADA') {
    return (
      'Nao encontrei essa vendedora' +
      (r.nomes?.length ? `. Parecidas: ${r.nomes.join(', ')}` : '') +
      '. Pergunte de quem e a lista, ou chame de novo SEM vendedora para a loja inteira.'
    );
  }

  if (r.nivelDesconhecido) {
    return (
      `Esse nivel nao existe. Os que existem sao: ${NIVEIS_DE_FIDELIDADE.join(', ')} ` +
      `— Ouro e ${nivelEmPalavras('Ouro')}. Diga isso e pergunte qual ela quer. ` +
      'NAO responda que nao ha clientes nesse nivel: a lista nao foi consultada.'
    );
  }

  // O NIVEL EXISTE E NAO SE APLICA — 02/12/2026, so no canal da vendedora.
  // "Sem compras" nao cabe numa lista de quem comprou com ela.
  if (r.nivelNaoSeAplica) {
    return (
      'Esta lista conta so as vendas DELA, entao "Sem compras" nao se aplica: ' +
      'quem aparece aqui comprou com ela. Diga isso em uma frase e ofereca os ' +
      `outros niveis — Ouro e ${nivelEmPalavras('Ouro')} com ela. ` +
      'NAO responda que nao ha clientes nesse nivel: a lista nao foi consultada.'
    );
  }

  const deQuem = r.vendedora
    ? ` nas vendas da ${r.vendedora}`
    : opcoes.daLoja
      ? ' na loja'
      : '';

  if (r.linhas.length === 0) {
    return (
      `Nenhum cliente${deQuem} com esse recorte (${r.cortes}). ` +
      'Diga isso em uma frase, e diga qual era o corte.'
    );
  }

  // OS SEM DONA SO IMPORTAM NA PERGUNTA DA LOJA. Na carteira de alguem, todo
  // mundo da lista tem dona por definicao — avisar ali seria ruido.
  const semDona =
    opcoes.daLoja && r.semVendedora > 0
      ? `${r.semVendedora} destes ${r.total} NAO tem vendedora na carteira. ` +
        'Se perguntarem por vendedora, avise que a soma por vendedora NAO ' +
        'fecha com este total, e que esses clientes estao sem dona.\n\n'
      : '';

  return (
    `Clientes${deQuem} — o corte: ${r.cortes}.\n` +
    `${r.linhas.map((l: string) => `- ${l}`).join('\n')}\n\n` +
    faixaDaLista(r.deslocamento, r.linhas.length, r.total, {
      paginavel: true,
    }) +
    semDona +
    'Repasse os nomes e numeros exatamente como estao. O valor JA ABATE ' +
    'devolucao, e a contagem de compras NAO abate — se perguntarem, e essa a ' +
    'regra. Voce NAO tem o telefone deles.'
  );
}

/**
 * O QUE A AGENTE OUVE SOBRE AS PECAS DE UMA FAIXA DE VALOR — 13/10/2026.
 *
 * ==========================================================================
 * QUATRO COISAS, E CADA UMA EVITA UM ERRO.
 *
 * 1. O RECORTE EM PALAVRAS. "59 pecas" sem dizer de que faixa e de que
 *    periodo e um numero solto: a gestora compara com outro mes e nao sabe
 *    que mudou o corte.
 *
 * 2. AS DEVOLVIDAS. Sao 3 das 59 em 2025. A contagem NAO as desconta, pela
 *    convencao do `receitaLiquida` — mas omitir seria esconder.
 *
 * 3. A QUEBRA POR VENDEDORA, sempre. "Qual vendedora vendeu mais acima de
 *    150 mil" e a mesma consulta, e vem junto para nao haver duas respostas
 *    para o mesmo numero.
 *
 * 4. A FAIXA QUE NAO FICOU DE PE. Sem valor nenhum, a consulta nao roda — a
 *    resposta honesta e pedir o valor, nao devolver o historico inteiro como
 *    se alguem tivesse perguntado isso.
 * ==========================================================================
 */
function textoDasPecasPorValor(
  r: PecasPorValorLlmResultado & {
    status?: string;
    nomes?: string[];
    vendedora?: string;
  },
  opcoes: { daLoja: boolean },
): string {
  if (r.status === 'AMBIGUA') {
    return (
      `Ha mais de uma vendedora com esse nome: ${(r.nomes ?? []).join(', ')}. ` +
      'Pergunte qual delas antes de consultar.'
    );
  }
  if (r.status === 'NAO_ENCONTRADA') {
    return (
      'Nao encontrei essa vendedora' +
      ((r.nomes ?? []).length
        ? `. Parecidas: ${(r.nomes ?? []).join(', ')}`
        : '') +
      '. Pergunte de quem e, ou chame de novo SEM vendedora para a loja inteira.'
    );
  }

  if (r.faixaInvalida) {
    return (
      'Faltou o valor da faixa, ou ele veio invertido. PERGUNTE a partir de ' +
      'quanto ela quer contar ("acima de 100 mil", "entre 50 e 100 mil") e ' +
      'chame de novo. NAO responda com numero nenhum: a consulta nao rodou.'
    );
  }

  const deQuem = r.vendedora
    ? ` da ${r.vendedora}`
    : opcoes.daLoja
      ? ' da loja'
      : '';

  if (r.pecas === 0) {
    return (
      `Nenhuma peca${deQuem} ${r.recorte}. Diga isso em uma frase, e DIGA O ` +
      'RECORTE — qual faixa e qual periodo —, porque "nenhuma" sem o corte ' +
      'soa como "a loja nao vendeu nada".'
    );
  }

  const devolvidas =
    r.devolvidas > 0
      ? `E ${r.devolvidas} peca(s) da MESMA faixa voltaram por devolucao no ` +
        'periodo. Esse numero NAO esta descontado da contagem acima — se ' +
        'perguntarem, e essa a regra.\n\n'
      : '';

  const porVendedora =
    opcoes.daLoja && r.porVendedora.length > 0
      ? `Por vendedora:\n${r.porVendedora.map((l) => `- ${l}`).join('\n')}\n\n`
      : '';

  const lista =
    r.linhas.length > 0
      ? `As maiores:\n${r.linhas.map((l) => `- ${l}`).join('\n')}\n\n`
      : '';

  return (
    // O ultimo dos sete formatadores de dinheiro da casa — era um
    // `toLocaleString` solto aqui. Um formatador so, em 28/10/2026.
    `${r.pecas} peca(s)${deQuem} ${r.recorte}, somando ${moeda(r.valor)}.\n\n` +
    devolvidas +
    porVendedora +
    lista +
    faixaDaLista(r.deslocamento, r.linhas.length, r.totalDeLinhas, {
      paginavel: true,
    }) +
    'Repasse os numeros exatamente como estao, e DIGA O RECORTE na resposta ' +
    '— a faixa e o periodo. O valor da peca e o unitario, nao o do documento.'
  );
}

/**
 * "estes sao o 21o ao 40o de 97" — a frase que faz a lista longa andar.
 *
 * NASCEU DE UMA CONVERSA REAL, em 05/10/2026. A gestora pediu quem estava
 * parado na carteira da Keyciane; eram 97, a ferramenta devolvia dez e nao
 * havia como pedir o resto. A agente respondeu "nao consigo avancar por
 * aqui" — verdade, e inutil.
 *
 * O NUMERO SOZINHO NAO BASTA. Dizer "97 no total" ja existia e nao resolvia:
 * faltava dizer ONDE a lista parou e COMO continuar. Por isso o texto traz
 * os tres: a faixa, quantos faltam, e o valor exato do proximo pedido.
 *
 * QUANDO ACABA, DIZ QUE ACABOU. Sem isso a agente ofereceria "os proximos"
 * de uma lista que terminou, e quem le pediria por nada.
 */
/**
 * O SUBSTANTIVO DA LISTA — 18/11/2026.
 *
 * ==========================================================================
 * A FRASE DIZIA "VENDAS" PARA UMA LISTA DE DEVOLUCOES.
 *
 * As 13:39, em producao: *"quantas pecas devolvidas em Novembro de 2026"*.
 * O texto entregue ao modelo trazia o rotulo certo ("Devolucoes") e, tres
 * linhas abaixo, a soma com a palavra fixa:
 *
 *   "Sao 3 VENDAS e somam R$ 32.966,00."
 *
 * Dois substantivos para a mesma lista, um deles errado. O modelo nao
 * repetiu nenhum dos dois: escolheu um terceiro, "pecas", e acertou o
 * numero por sorte — os tres documentos tinham uma peca cada.
 * ==========================================================================
 */
export function substantivoDaLista(
  somente: 'DEVOLVIDAS' | 'TODAS' | undefined,
  n: number,
): string {
  const um = n === 1;
  if (somente === 'DEVOLVIDAS') return um ? 'devolução' : 'devoluções';
  if (somente === 'TODAS') {
    // SEM ESCOLHER UM DOS DOIS: a lista tem os dois tipos dentro, e
    // chama-la de "vendas" e o defeito de 27/10 de volta.
    return um
      ? 'linha entre venda e devolução'
      : 'linhas entre vendas e devoluções';
  }
  return um ? 'venda' : 'vendas';
}

export function faixaDaLista(
  pulados: number,
  mostrados: number,
  total?: number,
  opcoes: OpcoesDaFaixa = {},
): string {
  if (typeof total !== 'number' || total <= mostrados + pulados) {
    return pulados > 0
      ? 'ESTES SAO OS ULTIMOS — a lista acabou. Diga isso ao entregar.\n\n'
      : '';
  }
  const primeiro = pulados + 1;
  const ultimo = pulados + mostrados;

  // ======================================================================
  // A LISTA INTEIRA JA VAI SAIR — ENTAO NAO SE PEDE QUE ELE LISTE.
  //
  // 28/10/2026, e e a inversao que o Lucas pediu: *"por padrao toda lista ou
  // consulta deve listar tudo... se nao tiver [quantidade] deve vir tudo de
  // uma vez no WhatsApp"*.
  //
  // Quando o canal pode entregar (`arquivoLevaTudo`), o `oQueFaltou` manda a
  // lista COMPLETA logo depois da resposta dele — escrita pelo nosso codigo,
  // da tabela que a consulta guardou. Entao TODO o assunto antigo deste
  // texto deixa de existir:
  //
  //   "LISTE AS 20 ACIMA"  -> listar seria mandar a lista DUAS vezes;
  //   "FALTAM 16"          -> nao falta nada, elas estao saindo;
  //   "a_partir_de = 20"   -> paginar deixou de ser necessario;
  //   "ofereca o PDF"      -> a conversa ja leva tudo; o arquivo e opcao.
  //
  // E O RISCO NOVO E A LISTA DUPLICADA, e nao a lista faltando: por isso a
  // proibicao de listar vem primeiro, antes de qualquer outra coisa.
  //
  // Os CINCO pontos que passam `arquivoLevaTudo` foram conferidos um por um
  // em 28/10: todos guardam tabela rica, entao a entrega acontece sempre que
  // este ramo e alcancado. Ponto novo que esqueca a opcao erra para o lado
  // seguro — cai nos ramos de baixo, e o modelo lista como antes.
  // ======================================================================
  if (opcoes.arquivoLevaTudo) {
    return (
      `SAO ${total} NO TOTAL, e a LISTA COMPLETA com as ${total} sai logo ` +
      `depois da sua resposta, escrita pelo sistema. ` +
      `NAO LISTE NENHUMA LINHA e NAO repita as de cima: a lista sairia duas ` +
      `vezes. NAO diga que faltam, nao ofereca continuacao e NUNCA mande ela ` +
      `ao painel. ` +
      `RESPONDA EM UMA FRASE: diga o que a lista e e que sao ${total}. Se ela ` +
      `preferir arquivo, ofereca PDF ou planilha.` +
      `\n\n`
    );
  }

  // ======================================================================
  // QUEM NAO PAGINA NAO OFERECE PAGINA — 27/10/2026.
  //
  // Este texto serve OITO leituras de gestao e so UMA delas tem
  // `a_partir_de` no schema. As outras recebiam "chame de novo com
  // a_partir_de = 10", ofereciam a continuacao, e no "sim" nao tinham como
  // cumprir: *"a ferramenta devolve so 10 por chamada... nao consigo
  // reunir a lista inteira de 2025 aqui"* — em PRODUCAO, as 10:13 de
  // 27/10/2026.
  //
  // E A SAIDA EXISTIA. O arquivo leva 500 linhas desde 20/10: as 90 vendas
  // caberiam num PDF inteiro. Ela mandou a gestora ao PAINEL porque
  // ninguem lhe disse que o arquivo ja tinha tudo.
  //
  // O PADRAO E O SEGURO — sem dizer nada, nao se oferece pagina. Leitura
  // nova que esquecer o parametro erra para o lado de nao prometer.
  // ======================================================================
  if (!opcoes.paginavel) {
    return (
      `SAO ${total} NO TOTAL, e estes sao do ${primeiro}o ao ${ultimo}o. ` +
      `LISTE AS ${mostrados} LINHAS ACIMA, TODAS, e DIGA a faixa e o total. ` +
      'NAO HA COMO PEDIR AS SEGUINTES por aqui: nao ofereca continuacao, ' +
      'nao peca para a pessoa esperar e NUNCA mande ela ao painel. ' +
      // ================================================================
      // A LISTA INTEIRA CABE AQUI DESDE 28/10/2026, e o texto tinha de
      // dizer isso.
      //
      // Ate ontem a unica saida era o arquivo, e era isso que estava
      // escrito. Com o `mandar_relatorio` aceitando LISTA, a lista inteira
      // sai NA CONVERSA — escrita por nos, nao por ele. Deixar o texto
      // antigo faria a agente seguir dizendo que nao ha como, de novo com
      // uma saida existindo e ninguem lhe contando: foi exatamente o
      // defeito de 27/10, quando ela mandou a gestora ao painel.
      // ================================================================
      (opcoes.arquivoLevaTudo
        ? `A LISTA INTEIRA PODE SAIR AQUI: as ${total} cabem na conversa ` +
          'pelo mandar_relatorio com formato LISTA, e tambem em PDF ou planilha. Ofereca os dois, e NUNCA diga que nao da.'
        : 'Ofereca RECORTAR mais — periodo menor, categoria, um cliente — ' +
          'para a lista caber.') +
      '\n\n'
    );
  }

  return (
    `SAO ${total} NO TOTAL, e estes sao do ${primeiro}o ao ${ultimo}o. ` +
    // ====================================================================
    // "LISTE AS N" COM O NUMERO, E DIZENDO O QUE ACONTECE SE NAO LISTAR —
    // 09/10/2026, achado em PRODUCAO no primeiro dia.
    //
    // A ferramenta devolveu 20 clientes Ouro, este texto disse "do 1o ao
    // 20o, faltam 28", e a agente LISTOU DEZ e repetiu "faltam 28". Para
    // quem leu, faltavam 38.
    //
    // E o numero errado nao e o pior. Se ela mostra dez e a pessoa diz
    // "continua", a proxima chamada vai com `a_partir_de = 20` — o valor
    // que ESTE texto mandou usar — e os clientes 11 a 20 somem para
    // sempre, sem nada na conversa indicando que sumiram.
    //
    // "Repasse os nomes exatamente como estao" nao bastava: o modelo leu
    // como "seja fiel aos que voce escolher repetir". O `consultar_produtos`
    // aprendeu isso em 08/10 e ganhou um "LISTE TODAS"; a licao nao tinha
    // chegado aqui, que e por onde QUATRO ferramentas paginam.
    // ====================================================================
    `LISTE AS ${mostrados} LINHAS ACIMA, TODAS — se mostrar menos, a ` +
    `continuacao comeca no ${ultimo + 1}o e as que voce omitiu nao aparecem ` +
    'nunca mais. ' +
    `FALTAM ${total - ultimo}. DIGA a faixa e o total na resposta, e PERGUNTE ` +
    'se quer a continuacao — se disser que sim, chame a ferramenta de novo ' +
    `com a_partir_de = ${ultimo}. Nunca deixe parecer que a lista acabou. ` +
    (opcoes.arquivoLevaTudo
      ? `E AS ${total} SAEM DE UMA VEZ, sem paginar: pelo ` +
        'mandar_relatorio com formato LISTA elas vem aqui na conversa, e ' +
        'em PDF ou planilha se ela preferir arquivo.'
      : '') +
    '\n\n'
  );
}

/**
 * O que a leitura sabe de si, e o texto nao tem como adivinhar.
 *
 * `paginavel`: o schema dela tem `a_partir_de`, entao "os proximos" existe.
 * `arquivoLevaTudo`: ela guardou a lista INTEIRA no `UltimoRelatorioService`,
 * e nao a pagina que foi para a conversa — e ai o PDF e a resposta completa.
 */
interface OpcoesDaFaixa {
  paginavel?: boolean;
  arquivoLevaTudo?: boolean;
}

/**
 * O QUE A AGENTE OUVE DEPOIS DE UMA BUSCA DE PRODUTO — 07/10/2026.
 *
 * ==========================================================================
 * DUAS RESPOSTAS ERRADAS DO MESMO DIA, no primeiro teste do filtro de saldo.
 *
 *   — "tem alguma esmeralda sem estoque?"
 *   — "Nenhuma esmeralda esta sem estoque — todas as SEIS pecas que aparecem
 *      no catalogo estao disponiveis."     (sao 112; 9 com saldo)
 *
 *   — "brinco de diamante"
 *   — "Nao achei nenhum brinco de diamante em estoque."   (existem 22)
 *
 * Nos dois casos o modelo nao tinha como acertar: recebeu a lista JA CORTADA
 * e nenhum numero em volta dela. Um teto sem total vira resposta confiante e
 * errada — a mesma licao da carteira em 21/08, e da faixa da lista em 05/10.
 *
 * Entao o texto carrega os tres: as pecas, QUANTAS existem no recorte, e
 * QUANTAS ficaram de fora por nao ter saldo. Com isso ela responde certo
 * mesmo quando nao pensou em ligar o `incluir_sem_estoque`.
 * ==========================================================================
 */
/**
 * O recorte como o MODELO manda — nomes em snake_case e valores que podem
 * vir como texto. A correcao fica em `faixaDePreco` e `categoriaDaBusca`.
 */
type RecorteDeProduto = {
  busca?: string;
  incluir_sem_estoque?: boolean;
  categoria?: string;
  preco_de?: unknown;
  preco_ate?: unknown;
  a_partir_de?: unknown;
  com_foto?: boolean;
  so_com_foto?: boolean;
};

export function textoDeProdutos(
  r: {
    produtos: { linha: string }[];
    total: number;
    semEstoque: number;
    incluiuSemEstoque?: boolean;
    categoria?: string;
    foraDaCategoria?: number;
    faixa?: { de?: number; ate?: number };
    pulados?: number;
    fotos?: { codigo: string }[];
    tinhamFoto?: number;
    soComFoto?: boolean;
    naoConferidas?: number;
  },
  fecho: string,
): string {
  const foraDaCategoria = r.foraDaCategoria ?? 0;

  // O QUE EXISTE E NAO ESTA NA LISTA, em uma frase por motivo. Os dois
  // recortes escondem peca do mesmo jeito: o saldo e a categoria.
  const escondidas: string[] = [];
  if (r.semEstoque > 0 && !r.incluiuSemEstoque) {
    escondidas.push(
      `${r.semEstoque} existem mas estao SEM ESTOQUE — para ve-las, chame a ` +
        'ferramenta de novo com incluir_sem_estoque',
    );
  }
  if (foraDaCategoria > 0 && r.categoria) {
    escondidas.push(
      `${foraDaCategoria} existem em OUTRAS categorias, fora de ` +
        `${categoriaEmPalavras(r.categoria)} — para ve-las, chame de novo com ` +
        'categoria = TODAS, ou com a categoria certa',
    );
  }

  if (r.produtos.length === 0) {
    if (escondidas.length > 0) {
      return (
        'Nenhuma peca com esse termo DENTRO do recorte da busca — mas o ' +
        `catalogo TEM pecas que casam: ${escondidas.join('; e ')}. NAO diga ` +
        'que nao encontrou nada, porque encontrou: diga o que existe e ' +
        'pergunte o que ela quer ver.'
      );
    }
    // OS JEITOS SAO NOMEADOS AQUI — 08/12/2026.
    //
    // Ate hoje esta frase terminava em "pergunte se quer procurar de outro
    // jeito", e quem escolhia as palavras era o modelo. No primeiro teste
    // da referencia ele escolheu a velha: *"por descricao ou outro codigo"*.
    // Lacuna nossa, nao defeito dele: quem deixa o jeito em aberto recebe a
    // palavra que vier.
    return ('Nenhuma peca encontrada com esse termo. Diga isso e pergunte se ela ' +
      'quer procurar por descricao ou por outra referencia.');
  }

  // ========================================================================
  // A LISTA NAO E ESCRITA PELO MODELO — 04/12/2026.
  //
  // Ate aqui este cabecalho dizia "LISTE TODAS ELAS", e era a instrucao
  // certa para o desenho de 07/10: a conversa mostrava a pagina, e quem a
  // escrevia era ele. Desde 28/10 a lista inteira sai do nosso codigo, e
  // desde hoje ela sai DIVIDIDA — texto para quem nao tem foto, imagem
  // para quem tem. Pedir que ele liste agora entrega a lista duas vezes, e
  // a versao dele e a que perde linha: em 09/10 ele anunciou "os 20
  // primeiros" e escreveu dez.
  //
  // AS LINHAS CONTINUAM AQUI porque ele precisa delas para responder "qual
  // a mais barata?" — o que muda e que elas sao contexto, e nao rascunho.
  // ========================================================================
  const partes = [
    `Pecas encontradas: ${r.produtos.length} nesta amostra. A LISTA ` +
      'COMPLETA sai logo depois da sua resposta, escrita pelo sistema. NAO ' +
      'LISTE NENHUMA PECA, nao numere e nao repita as linhas abaixo — elas ' +
      `estao aqui so para voce saber do que se trata:\n${r.produtos
        .map((p) => `- ${p.linha}`)
        .join('\n')}`,
  ];

  const recortes: string[] = [];
  if (r.categoria) recortes.push(categoriaEmPalavras(r.categoria));
  const rotuloDaFaixa = r.faixa ? faixaEmPalavras(r.faixa) : '';
  if (rotuloDaFaixa) recortes.push(rotuloDaFaixa);
  if (recortes.length > 0) {
    partes.push(`A lista esta recortada em ${recortes.join(', ')}.`);
  }

  // A MESMA FAIXA DA CARTEIRA, de 05/10 — e agora os produtos tambem tem como
  // continuar. Ela diz onde a lista parou, quantas faltam e o valor exato do
  // proximo `a_partir_de`; quando acaba, diz que acabou.
  // O ARQUIVO — E A CONVERSA — LEVAM TUDO, ENTAO NAO SE PAGINA MAIS.
  //
  // Era `paginavel: true` desde 05/10, e fazia sentido enquanto a resposta
  // era uma pagina de dez: a faixa dizia onde parou e qual o proximo
  // `a_partir_de`. Com a lista inteira saindo sozinha, "FALTAM 18. Quer que
  // eu mande a continuacao?" descreve um estado que nao existe — e foi
  // exatamente o que o print de 04/12 mostrou.
  const faixaDaPagina = faixaDaLista(
    r.pulados ?? 0,
    r.produtos.length,
    r.total,
    { arquivoLevaTudo: true },
  ).trim();
  if (faixaDaPagina) partes.push(faixaDaPagina);

  if (r.semEstoque > 0 && r.incluiuSemEstoque) {
    // A LISTA JA VEM ABERTA, e o numero muda de significado: nao e o que
    // ficou de fora, e quantas das que casam com o termo estao zeradas.
    //
    // Corrigido no segundo teste de 07/10. Ela respondeu "as 6 primeiras
    // estao todas com estoque, mas sao 112 no total — nao da para afirmar
    // que nenhuma zerou", para uma pergunta que era exatamente essa. Sao
    // 103 zeradas, e ela nao tinha esse numero.
    partes.push(
      `DESTAS ${r.total}, ${r.semEstoque} estao SEM ESTOQUE e ` +
        `${Math.max(0, r.total - r.semEstoque)} tem saldo. A lista acima JA ` +
        'INCLUI as zeradas, e cada linha diz qual e qual. Se ela perguntou ' +
        'QUANTAS estao sem estoque, responda com esse numero — nao diga que ' +
        'nao da para saber.',
    );
  }

  for (const frase of escondidas) {
    partes.push(`Fora da lista: ${frase}.`);
  }

  // A FOTO E EXCECAO, E O TEXTO TEM DE DIZER ISSO — 07/10/2026.
  //
  // Baixadas as 546 pecas com saldo, uma a uma: 196 tem foto (36%), e na
  // JOIA sao 55 de 320 (17%). Prometer "mando as fotos" e quebrar a palavra
  // em oito de cada dez pecas.
  // A LISTA FILTRADA POR FOTO E OUTRA CONVERSA: aqui nao existe "peca sem
  // foto nesta lista", porque todas tem. O que precisa ser dito e de onde
  // elas sairam — senao "41 pecas" parece o catalogo, e sao 41 DE 169
  // conferidas.
  if (r.soComFoto) {
    partes.push(
      `Esta lista ja esta FILTRADA: so pecas com foto CONFERIDA na hora. ` +
        `Sao ${r.total} com foto, de ${r.tinhamFoto ?? 0} candidatas que tinham ` +
        'imagem cadastrada. Diga que a lista e so das que tem foto.' +
        (r.naoConferidas
          ? ` Outras ${r.naoConferidas} nao deu tempo de conferir — avise que ` +
            'pode haver mais.'
          : ''),
    );
  }

  // ========================================================================
  // A RESPOSTA SAI EM DOIS BLOCOS — 04/12/2026, pedido dele.
  //
  // *"produtos sem fotos: ai vem a listagem que vem hoje. E depois a
  // listagem com fotos. Mas as que tem foto vem da seguinte forma: foto e a
  // legenda com referencia, descricao e valor."*
  //
  // Ate aqui a foto era um ANEXO da lista, e o texto dizia "vou mandar 2
  // foto(s)". Agora ela E a forma de apresentar a peca: a lista de texto
  // leva quem nao tem imagem, e cada peca com imagem vai numa mensagem
  // propria, com a legenda pronta. O que o modelo escreve e so o resumo.
  //
  // UMA PECA SO E OUTRA CONVERSA: ali as N fotos sao da MESMA joia, nao ha
  // lista para dividir, e a ficha dela ja vai no texto (ver `fichaDaPeca`).
  // ========================================================================
  if (r.fotos && r.fotos.length > 0 && r.total > 1) {
    const comFoto = r.fotos.length;
    const semFoto = Math.max(0, r.total - comFoto);
    partes.push(
      'A RESPOSTA SAI EM DOIS BLOCOS, nesta ordem, escritos pelo sistema: ' +
        `primeiro a LISTA DE TEXTO com as ${semFoto} peca(s) SEM foto; ` +
        `depois ${comFoto} IMAGEM(NS), uma por peca, cada uma com a legenda ` +
        'pronta (referencia, descricao e valor). ' +
        `RESUMA EM UMA FRASE: sao ${r.total} pecas no recorte, ${semFoto} ` +
        `na lista e ${comFoto} com foto em seguida. NAO liste nenhuma, NAO ` +
        'descreva as imagens (voce nao as viu) e NAO repita as legendas.',
    );
  } else if (r.fotos && r.fotos.length > 0) {
    // Uma peca, varias fotos dela: o texto diz quantas vao, e nada mais.
    partes.push(
      `VOU MANDAR ${r.fotos.length} foto(s) desta peca logo apos o seu ` +
        'texto. NAO descreva a imagem, voce nao a viu.',
    );
  } else if (r.produtos.length > 0 && r.fotos && !r.soComFoto) {
    partes.push(
      'NENHUMA peca desta lista tem foto disponivel — a maioria do catalogo ' +
        'nao tem. Se ela pediu foto, diga isso com todas as letras e NAO ' +
        'prometa mandar depois.',
    );
  }

  partes.push(fecho);
  return partes.join('\n\n');
}

function textoDaLeituraDeGestao(
  r: GestaoLeituraResultado,
  substantivo: string,
  opcoes: OpcoesDaFaixa = {},
): string {
  if (r.status === 'AMBIGUA') {
    return (
      `Mais de uma vendedora com esse nome: ${(r.nomes ?? []).join(', ')}. ` +
      'Pergunte de qual se trata. NAO escolha uma.'
    );
  }
  if (r.status === 'NAO_ENCONTRADA') {
    const equipe = (r.nomes ?? []).join(', ');
    return equipe
      ? `Nao ha vendedora com esse nome. A equipe ativa e: ${equipe}. Diga isso e pergunte qual delas.`
      : 'Nao ha vendedora com esse nome. Diga isso em uma frase.';
  }
  if (r.linhas.length === 0) {
    return `${r.vendedora} nao tem nenhum(a) ${substantivo} nesse recorte. Diga isso em uma frase, sem inventar numero.`;
  }

  // O TETO PRECISA SER DITO. Mostrar vinte de noventa e sete sem falar dos
  // noventa e sete faz a resposta parecer completa — e quem le vai embora
  // com o numero errado na cabeca.
  //
  // E DESDE 05/10/2026 ELE VEM COM A SAIDA: a faixa, quantos faltam e o
  // valor do proximo pedido. Ver `faixaDaLista`.
  const total = (r as { total?: number }).total;
  const pulados = (r as { aPartirDe?: number }).aPartirDe ?? 0;

  // ========================================================================
  // O PERIODO ENTRA NO CABECALHO — 18/11/2026.
  //
  // Sem ele o modelo inventa a moldura: perguntada "quanto a Bianca vendeu
  // esse mes", a agente respondeu "nos ultimos 30 dias" com os numeros
  // certos de 01 a 18/11. Ela repassou os numeros exatamente como estavam,
  // como manda a linha abaixo, e preencheu sozinha o que ninguem disse.
  //
  // Nem toda leitura tem recorte (agenda, carteira), entao ele e opcional.
  // ========================================================================
  const quando = r.periodo ? `, ${r.periodo}` : '';

  return (
    `${r.vendedora}${quando}:\n${r.linhas.map((l) => `- ${l}`).join('\n')}\n\n` +
    faixaDaLista(pulados, r.linhas.length, total, opcoes) +
    'Repasse os nomes, horarios e numeros exatamente como estao.' +
    (r.periodo
      ? ' E DIGA O PERIODO que esta no cabecalho, com essas palavras: nao troque por "ultimos 30 dias", "este mes" nem nenhuma outra moldura sua.'
      : '')
  );
}

/**
 * O status do encaminhamento virando instrucao para a Anastasia.
 *
 * CADA ERRO JA VEM COM A SAIDA. "Nao encaminhei" sozinho deixa a usuaria sem
 * o proximo passo, e ela responde ao aviso de novo — a mesma armadilha de
 * criar uma pergunta sem resposta possivel.
 */
function textoDoEncaminhamento(r: {
  status: string;
  leadNome?: string;
  vendedoraNome?: string;
  termo?: string;
  nomes?: string[];
  sugestoes?: string[];
}): string {
  const lista = (xs?: string[]) => (xs ?? []).map((x) => `- ${x}`).join('\n');

  switch (r.status) {
    case 'ENCAMINHADO':
      return (
        `Encaminhado: ${r.leadNome} foi para ${r.vendedoraNome}, que ja recebeu os dados e o telefone no WhatsApp. ` +
        'Confirme isso em uma frase.'
      );
    case 'NENHUM_LEAD':
      return 'Nenhum lead esperando encaminhamento agora. Diga isso.';
    case 'LEAD_AMBIGUO':
      return (
        `Ha mais de um lead esperando:\n${lista(r.nomes)}\n\n` +
        'Mostre os nomes e pergunte qual deles encaminhar.'
      );
    case 'LEAD_NAO_ENCONTRADO':
      return (
        `Nenhum lead com o nome "${r.termo}". Os que esperam sao:\n${lista(r.nomes)}\n\n` +
        'Mostre a lista e pergunte qual e.'
      );
    case 'VENDEDORA_NAO_ENCONTRADA':
      return (
        `Nenhuma vendedora ativa com o nome "${r.termo}". As ativas sao:\n${lista(r.sugestoes)}\n\n` +
        'Mostre a lista e pergunte para qual encaminhar.'
      );
    case 'VENDEDORA_AMBIGUA':
      return (
        `Mais de uma vendedora com esse nome:\n${lista(r.nomes)}\n\n` +
        'Pergunte qual delas.'
      );
    case 'VENDEDORA_SEM_CODIGO':
      return (
        `${r.vendedoraNome} nao tem codigo do ERP no cadastro, e sem ele nao da para registrar o encaminhamento. ` +
        'Diga isso e sugira completar o cadastro dela.'
      );
    case 'VENDEDORA_SEM_WHATSAPP':
      return (
        `${r.vendedoraNome} nao tem WhatsApp interno cadastrado. ` +
        'Diga que o lead continua esperando e que o numero dela precisa ser cadastrado.'
      );
    case 'NUMERO_SEM_WHATSAPP':
      return (
        `O numero cadastrado de ${r.vendedoraNome} nao corresponde a uma conta de WhatsApp. ` +
        'Diga que o lead continua esperando.'
      );
    default:
      return (
        `Nao consegui avisar ${r.vendedoraNome ?? 'a vendedora'} agora. ` +
        'Diga que o lead continua esperando e que da para tentar de novo.'
      );
  }
}

/**
 * O texto de uma leitura que devolve LINHAS, e nao uma vendedora — 29/09/2026.
 *
 * ==========================================================================
 * NUNCA DEVOLVE STRING VAZIA, E ESSE E O PONTO.
 *
 * Um `tool_result` vazio faz a API recusar a conversa inteira com
 * `400 user messages must have non-empty content` — e o erro nao diz qual
 * ferramenta produziu o vazio. O agente responde "nao consegui consultar isso
 * agora" e a causa fica escondida atras de uma frase generica.
 *
 * Aconteceu em 29/09/2026, as 14:25, com o Lucas do outro lado.
 * ==========================================================================
 *
 * @param orientacao o que o modelo precisa saber para NAO deturpar o dado.
 *        Vive aqui, e nao no prompt, porque e especifica da ferramenta e
 *        so importa quando ela foi usada.
 */
function textoDeLinhas(
  r: { status?: string; linhas?: string[]; nomes?: string[] },
  orientacao: string,
): string {
  if (r.status === 'AMBIGUA') {
    return (
      `Mais de uma vendedora com esse nome: ${(r.nomes ?? []).join(', ')}. ` +
      'Pergunte de qual se trata. NAO escolha uma.'
    );
  }
  if (r.status === 'NAO_ENCONTRADA') {
    const equipe = (r.nomes ?? []).join(', ');
    return equipe
      ? `Nao ha vendedora com esse nome. A equipe ativa e: ${equipe}. Diga isso e pergunte qual delas.`
      : 'Nao ha vendedora com esse nome, ou nao veio nome nenhum. Pergunte de quem se trata — ou, se a pergunta era sobre a loja inteira, use a ferramenta correspondente.';
  }

  const linhas = r.linhas ?? [];
  if (linhas.length === 0) {
    return 'A consulta rodou e nao devolveu nada nesse recorte. Diga isso em uma frase, sem inventar numero.';
  }

  return `${linhas.join('\n')}\n\n${orientacao}`;
}

/**
 * O numero que o modelo mandou, se for numero de verdade.
 *
 * ==========================================================================
 * SO INTEIRO POSITIVO PASSA. Zero, negativo, fracao ou texto viram
 * `undefined` — e `undefined` aqui significa "ela nao pediu quantidade", que
 * desde 28/10/2026 quer dizer A LISTA INTEIRA.
 *
 * Converter o lixo em algum numero seria pior que ignora-lo: um `quantas: 0`
 * aceito cortaria a lista em nada, e a resposta sairia vazia com cara de
 * "nao ha nenhuma".
 * ==========================================================================
 */
function inteiroPositivo(valor: unknown): number | undefined {
  const n = Number(valor);
  if (!Number.isFinite(n)) return undefined;
  const inteiro = Math.trunc(n);
  return inteiro > 0 ? inteiro : undefined;
}
