import type { TipoDeEnvio } from '../../application/limite-de-envio.service';

import type { AgenteDaCasa } from '../agente-da-casa';

// Porta que abstrai o gateway de WhatsApp (implementada via WAHA na infra).
// Mantem a aplicacao livre do provedor concreto — trocar WAHA por outro
// gateway no futuro nao toca no use case.
export interface IWhatsappGateway {
  /**
   * Envia uma mensagem de texto para um chat.
   *
   * @param chatId identificador do chat no formato do WhatsApp (ex.: `5585...@c.us`).
   * @param texto  conteudo da mensagem.
   * @param agente DE QUAL NUMERO a mensagem sai. Omitido, sai pelo da
   *   Anastasia — que ate 25/09/2026 era o unico. Quem escreve para uma
   *   VENDEDORA passa `'ELENA'`: o aviso tem que chegar pelo numero em que
   *   ela pode responder, senao a resposta dela cai no canal errado e ouve
   *   "me chama no outro numero".
   */
  /**
   * `tipo`: RESPOSTA quando isto e o que a agente devolve a uma mensagem que
   * acabou de chegar. Omitido, vale AVULSO — ver `TipoDeEnvio`, que explica
   * por que a distincao existe e o que ela muda no teto de envio.
   */
  enviarTexto(
    chatId: string,
    texto: string,
    agente?: AgenteDaCasa,
    tipo?: TipoDeEnvio,
  ): Promise<void>;

  /**
   * Envia uma imagem com legenda.
   *
   * O arquivo vai em BASE64 no corpo, e nao por URL: a imagem tratada mora num
   * bucket privado, e mandar a URL faria o WhatsApp tentar baixar de um lugar
   * a que ele nao tem acesso.
   */
  enviarImagem(
    chatId: string,
    conteudo: Buffer,
    mime: string,
    legenda: string,
    agente?: AgenteDaCasa,
    tipo?: TipoDeEnvio,
  ): Promise<void>;

  /**
   * ENVIA UM ARQUIVO — PDF, planilha, o que for — 21/10/2026.
   *
   * ==========================================================================
   * O QUE FALTAVA PARA O RF36 E O RF37, E ERA SO ISTO.
   *
   * A reuniao de 19/10 pediu duas coisas que pareciam diferentes: "a lista
   * inteira de uma vez" e "as agentes mandarem PDF e planilha na conversa".
   * Sao a mesma: a lista inteira NAO CABE em texto — medido em 21/10, as 261
   * joias com saldo dao 21.222 caracteres, seis mensagens de WhatsApp, e
   * gastariam um quinto da cota de envio da pessoa.
   *
   * GERAR NOS JA SABIAMOS: `pdfkit` monta o catalogo em producao, `exceljs`
   * esta no projeto, o CSV de vendas existe. **Entregar e que nao existia** —
   * e era um metodo.
   *
   * O caminho e `POST /api/sendFile`, sondado no WAHA local em 24/09:
   * `/api/sendDocument` responde 404, e o `sendFile` responde 400 a corpo
   * vazio, que e a resposta de quem existe.
   * ==========================================================================
   *
   * `nome` e o que a pessoa VE, e o que ela vai procurar depois no celular:
   * "produtos-21-10-2026.pdf" se acha, "relatorio.pdf" nao.
   *
   * Conta no MESMO teto de envio do texto e da imagem — para a Meta e uma
   * mensagem, e o que dispara bloqueio e o volume, nao o formato.
   */
  enviarArquivo(
    chatId: string,
    conteudo: Buffer,
    mime: string,
    nome: string,
    legenda: string,
    agente?: AgenteDaCasa,
    tipo?: TipoDeEnvio,
  ): Promise<void>;

  /**
   * O TELEFONE conectado num dos numeros da casa, so com digitos, ou `null`
   * se aquela sessao nao esta conectada.
   *
   * Existe para o desvio educado de 25/09/2026: quem escreve para o numero
   * errado ouve "me chama no outro numero", e a frase so serve se disser QUAL.
   * O numero vem do WAHA, e nao de um env — trocou o chip, a frase acompanha,
   * e nao ha variavel para esquecer de atualizar.
   */
  numeroDoAgente(agente: AgenteDaCasa): Promise<string | null>;

  /**
   * O `@lid` da propria sessao, so digitos, ou `null` se nao deu para saber.
   *
   * Existe para uma pergunta so: num grupo, FUI EU a mencionada? A mencao
   * chega como `@lid` e nao como telefone, e a sessao sabe o proprio lid —
   * entao a comparacao e direta, sem traduzir nada e sem uma ida ao provedor
   * por mencao.
   *
   * `null` deixa a agente CALADA no grupo, que e o lado seguro do "nao sei":
   * o erro possivel e ela deixar de responder, nunca responder a quem nao
   * chamou.
   */
  lidDoAgente(agente: AgenteDaCasa): Promise<string | null>;

  /**
   * Descobre o `chatId` real de um telefone, perguntando ao provedor.
   *
   * NAO MONTE O chatId CONCATENANDO. O identificador de uma conta de WhatsApp
   * nem sempre e o telefone: contas brasileiras criadas antes do nono digito
   * mantem o identificador ANTIGO. O celular 5585 9 8646 7241 e conhecido pelo
   * WhatsApp como 5585 8646 7241 — comprovado em 17/08/2026, quando mensagens
   * enviadas para a forma com o 9 foram aceitas com `ack: 1 (SERVER)` e nunca
   * chegaram. Sem erro nenhum: o envio "funciona" e a mensagem some.
   *
   * @returns o chatId (ex.: `558586467241@c.us`), ou `null` se o numero nao
   *          tem WhatsApp.
   */
  resolverChatId(telefone: string): Promise<string | null>;

  /**
   * Traduz o remetente que chega no webhook para um identificador que CONTEM
   * telefone.
   *
   * POR QUE EXISTE: o WhatsApp deixou de mandar o numero de quem escreve. O
   * campo `from` chega como LID — `Linked ID`, um identificador interno da
   * conta:
   *
   *     from: 2782...6435@lid        e nao     558586467241@c.us
   *
   * Descoberto em 20/08/2026, depurando por que a resposta da vendedora
   * chegava no back e ele nao a reconhecia: o codigo tirava os nao-digitos do
   * `from` e calculava o HMAC — do LID. Nenhum hash de telefone bateria nunca.
   * Na sessao de producao ja havia 48 LIDs mapeados, entao nao e excecao.
   *
   * E o mesmo erro de `resolverChatId`, na direcao contraria: supor que o
   * identificador do provedor e um telefone. A regra vale para os dois lados —
   * PERGUNTE AO PROVEDOR, nao deduza.
   *
   * Quem nao e LID volta como veio. Falha de consulta tambem devolve a entrada
   * original: o efeito e o remetente nao ser reconhecido, que e o lado seguro
   * de errar num canal com default-deny.
   *
   * O `agente` DIZ POR ONDE A MENSAGEM CHEGOU, e nao e opcional por capricho
   * — o mapa de LIDs e POR CONTA. Perguntar a conta errada devolve 404, e um
   * 404 aqui vira silencio no canal. Ver o bloco em `WahaGateway`.
   */
  resolverRemetente(de: string, agente?: AgenteDaCasa): Promise<string>;

  /**
   * Baixa um arquivo de midia que o provedor ja descriptografou.
   *
   * POR QUE PRECISA DE UM METODO: o arquivo que chega no webhook NAO e
   * baixavel por quem so tem a URL. O WhatsApp entrega midia cifrada ponta a
   * ponta — o payload traz `URL`, `directPath`, `mediaKey` e `fileEncSHA256`,
   * e buscar aquela URL direto devolve bytes cifrados. Quem descriptografa e o
   * WAHA, que republica o arquivo em claro num endereco proprio.
   *
   * E ESSE ENDERECO E UMA ARMADILHA. Ele vem como
   *
   *     http://waha:3000/api/files/default/AC50....oga
   *
   * onde `waha` e o nome do container DENTRO da rede Docker do WAHA. O back
   * roda em OUTRA maquina (WAHA na `.151`, nos na `.137`), entao esse hostname
   * nao resolve aqui e o download falharia sempre. A implementacao aproveita
   * apenas o CAMINHO e o recompoe sobre o `WAHA_BASE_URL`.
   *
   * @returns bytes e mimetype, ou `null` se nao deu para baixar.
   */
  baixarMidia(
    url: string,
  ): Promise<{ conteudo: Buffer; mimetype: string } | null>;

  /**
   * "DIGITANDO..." NO CHAT DELA — 08/10/2026.
   *
   * ========================================================================
   * QUEM MANDA E ESPERA NAO SABE SE CHEGOU.
   *
   * Uma resposta pode levar vários segundos: cada volta de ferramenta é uma
   * chamada ao modelo, e o caminho com foto faz `HEAD` em até 250 URLs antes
   * de baixar até dez imagens. Sem sinal nenhum, o silêncio e a falha são
   * indistinguíveis — e a pessoa manda de novo.
   *
   * DOIS CUIDADOS, E OS DOIS IMPORTAM:
   *
   * 1. O INDICADOR EXPIRA. No WhatsApp ele cai sozinho em 10 a 25 segundos,
   *    então um disparo só não cobre a espera: quem chama RENOVA enquanto a
   *    resposta não sai.
   *
   * 2. ELE CONFIRMA QUE EXISTE ALGUEM AQUI. O roteador fica calado de
   *    propósito para número desconhecido — responder qualquer coisa
   *    "confirmaria a quem sondasse que existe um canal aqui". "Digitando"
   *    é essa confirmação, então só pode começar DEPOIS do reconhecimento.
   *
   * NAO LANCA NUNCA. Falhar em mostrar que está pensando não pode impedir a
   * resposta de sair; o pior desfecho aceitável é a pessoa esperar sem ver o
   * aviso, que é exatamente como era antes.
   * ========================================================================
   */
  iniciarDigitando(chatId: string, agente?: AgenteDaCasa): Promise<void>;

  /**
   * Apaga o "digitando...".
   *
   * Chamado num `finally`: resposta, falha e exceção TODAS têm de apagar o
   * indicador, senão ela fica vendo a agente digitar uma mensagem que nunca
   * vem. Ele expira sozinho, mas 25 segundos de "digitando" depois de um
   * erro é tempo de sobra para ela mandar de novo.
   */
  pararDigitando(chatId: string, agente?: AgenteDaCasa): Promise<void>;
}
