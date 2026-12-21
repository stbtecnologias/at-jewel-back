/**
 * A CHAMADA DE FERRAMENTA ESCRITA COMO TEXTO — 19/12/2026.
 *
 * ==========================================================================
 * ACONTECEU EM PRODUÇÃO, E A GESTORA RECEBEU AS TRIPAS DO SISTEMA.
 *
 *   — "Qual acumulado de vendas de 01 a até hoje de dezembro"
 *   — <invoke name="vendas_de_vendedora">
 *       <parameter name="de">2026-12-01</parameter>
 *       ...
 *
 * Chegou assim, no WhatsApp dela, às 15:43, como se fosse a resposta. O
 * modelo queria rodar a ferramenta e, em vez de PEDIR, escreveu o pedido:
 * nenhuma consulta foi feita, o banco não foi tocado, e não havia número
 * nenhum na resposta porque não houve número nenhum.
 * ==========================================================================
 *
 * É A TERCEIRA IRMÃ DA MESMA FAMÍLIA, e as três enganam igual:
 *
 *   21/10 — o turno não escreveu nada            (`resposta-sem-texto.ts`)
 *   26/10 — escreveu que ia consultar, e não foi (`promessa-sem-consulta.ts`)
 *   19/12 — escreveu a própria chamada            (aqui)
 *
 * Nas três, o código vê uma resposta perfeitamente formada — tem bloco de
 * texto, tem `end_turn` — e entrega. O laço só olha `tool_use`, e aqui não
 * havia `tool_use` nenhum.
 *
 * DUAS CAUSAS POSSÍVEIS, E O PORTÃO NÃO PRECISA ESCOLHER. Pode ser falha do
 * modelo, ou pode ser a segunda chance de 21/10, que chama de novo com
 * `tool_choice: none` — um modelo proibido de chamar ferramenta tende a
 * escrever a chamada. Não dá para saber qual foi: não temos log de produção.
 * Por isso o portão fica no ÚLTIMO ponto antes do retorno, depois das duas.
 *
 * A REGRA É LITERAL E ESTREITA DE PROPÓSITO, como a da promessa. Um falso
 * positivo custa uma ida a mais ao modelo; marcar uma resposta de verdade
 * custaria a resposta da gestora. Na dúvida, deixa passar — o estrago de
 * engolir uma resposta boa é maior que o de deixar passar um vazamento raro.
 *
 * Por isso NÃO basta achar um `<`, e NÃO basta achar o nome de uma
 * ferramenta: "consultei vendas_de_vendedora e não achei nada" é frase
 * legítima, e a agente escreve dessas.
 */

/**
 * As marcas do formato interno de chamada, com e sem o prefixo.
 *
 * O `\s*` existe porque o que vaza é TEXTO ESCRITO pelo modelo, e não saída
 * gerada: o espaçamento varia. A caixa idem — daí o `i`.
 */
const MARCAS: RegExp[] = [
  /<\s*(antml:)?invoke\s+name\s*=/i,
  /<\s*(antml:)?parameter\s+name\s*=/i,
  /<\s*(antml:)?function_calls\s*>/i,
];

/**
 * O texto que o modelo escreveu é, na verdade, uma chamada de ferramenta?
 *
 * Verdadeiro aqui significa UMA COISA SÓ: isto não pode sair para ninguém.
 * Não significa que o modelo errou a pergunta, nem que a conversa acabou —
 * quem chama decide o que fazer, e o certo é cobrar e tentar de novo.
 */
export function pareceChamadaDeFerramenta(texto: string): boolean {
  if (typeof texto !== 'string') return false;
  const limpo = texto.trim();
  if (!limpo) return false;

  return MARCAS.some((marca) => marca.test(limpo));
}

/**
 * O QUE SE DIZ AO MODELO quando ele escreveu a chamada em vez de fazê-la.
 *
 * Mesma lição do `COBRANCA_DA_PROMESSA`: diz o que FAZER, e não que ele
 * errou. "Você escreveu errado" sem o imperativo seguinte costuma render um
 * pedido de desculpas no lugar do dado — e quem perguntou continua sem o
 * número.
 *
 * Sem acento, como as outras instruções que viajam para o modelo.
 */
export const COBRANCA_DA_CHAMADA_ESCRITA =
  'Voce ESCREVEU a chamada da ferramenta como texto, em vez de executa-la: ' +
  'nenhuma ferramenta foi chamada e nenhum dado foi consultado. CHAME a ' +
  'ferramenta de verdade agora e responda com o dado na mesma mensagem. ' +
  'Nao escreva a chamada de novo, e nao peca desculpa.';
