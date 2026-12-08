/**
 * O VOCABULÁRIO DA CASA — a palavra da peça num lugar só.
 *
 * ============================================================================
 * Pedido do Yerlon em 07/12/2026:
 *
 *   "Fazer com que a Helena e a Anastasia entendam o jargão referência, que é
 *    o código do produto. Hoje ela só entende 'código' ou 'produto'."
 *
 * E o Lucas acrescentou o outro lado, que é o que dobra o tamanho da entrega:
 *
 *   "Precisa entender e falar também: qual a referência do produto. Hoje elas
 *    não têm a palavra código no dia a dia, é referência."
 *
 * O rótulo não é aposta nova: a tabela de UMA peça já diz "Referência" desde
 * 20/10/2026 (`fotos-de-peca-pelo-whatsapp.use-case.ts`), escrita depois de
 * alguém pedir em produção "me envia as fotos que você tem da referência
 * BR26318". Está rodando há quase dois meses. O que mudou agora é que os
 * outros seis conjuntos de colunas alcançaram esse — e os sete leem daqui.
 *
 * MORA AO LADO DO `sinonimos.ts` de propósito: é onde o vocabulário do
 * catálogo já mora.
 *
 * ATENÇÃO — SÃO TRÊS CÓDIGOS DIFERENTES NESTA BASE, e só um é a peça:
 *
 *  1. o código da PEÇA (`codigo_erp` de produto) — é este, e é o que vira
 *     "referência";
 *  2. o código do RECADO (`preparar_aviso` -> `enviar_aviso`) — continua
 *     sendo código, e é o único fluxo irreversível da casa: trocar a palavra
 *     ali quebraria o envio para dezessete celulares;
 *  3. o `codigo_erp` de CLIENTE e de VENDEDORA — outra coisa, e o pedido não
 *     é sobre isso.
 *
 * Por isso a palavra sai daqui e não de um `replace` no projeto.
 * ============================================================================
 */

/** Cabeçalho de coluna, de tabela, de PDF e de planilha. */
export const REFERENCIA_ROTULO = 'Referência';

/** A palavra no meio de uma frase — "a referência BR26497". */
export const REFERENCIA_TERMO = 'referência';
