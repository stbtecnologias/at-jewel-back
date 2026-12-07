/**
 * ==========================================================================
 * A PEÇA QUE VAI COMO IMAGEM, E A LEGENDA QUE VAI COM ELA — 04/12/2026.
 *
 * *"produtos sem fotos: aí vem a listagem que vem hoje. E depois a listagem
 * com fotos. Mas as que têm foto vêm da seguinte forma: foto e a legenda com
 * referência, descrição e valor."* — Lucas, 04/12/2026.
 *
 * DUAS COISAS, UM ARQUIVO, PORQUE OS DOIS CANAIS PRECISAM DAS DUAS. A Helena
 * e a Anastasia têm handlers separados de propósito (escopo diferente), e
 * cada vez que uma regra de apresentação ficou escrita nos dois lugares ela
 * divergiu na primeira mudança — foi o que aconteceu com a lista inteira, que
 * valeu na gestão desde 23/10 e só chegou na Helena em 04/12.
 * ==========================================================================
 */

import { moeda } from '../../../shared/formato/moeda';

/** O que basta saber de uma linha para decidir se ela virou imagem. */
interface LinhaDePeca {
  codigo?: string | null;
}

/** O que basta saber de uma foto baixada. */
interface FotoBaixada {
  codigo: string;
}

/**
 * QUAIS LINHAS DA TABELA JÁ FORAM COMO IMAGEM — os índices de `foraDaLista`.
 *
 * ==========================================================================
 * A MARCA É DE QUEM BAIXOU, NUNCA DE QUEM TINHA URL CADASTRADA.
 *
 * Marcar pela URL era o caminho curto, e ele produz o único defeito que este
 * desenho não pode ter: peça cortada pelo teto de 50, ou cuja imagem a Conexa
 * não respondeu, sairia da lista de texto sem aparecer como foto — some, e
 * ninguém vê que sumiu. É a regra da casa desde 29/09: *recorte que esconde
 * diz que escondeu*.
 *
 * Então a entrada são as fotos QUE EXISTEM na mão, já baixadas, e a
 * correspondência é pelo código da peça.
 *
 * CADA CÓDIGO SÓ MARCA UMA LINHA. Com duas linhas do mesmo código e uma foto
 * só, marcar as duas apagaria uma peça da lista para entregar uma imagem.
 * ==========================================================================
 *
 * @returns os índices, ou `undefined` quando não há nada a esconder — assim
 *          o campo nem aparece na tabela, e nada muda para quem não tem foto.
 */
export function quaisViraramFoto(
  linhas: LinhaDePeca[],
  fotos: FotoBaixada[] | undefined,
): number[] | undefined {
  if (!fotos || fotos.length === 0) return undefined;
  const pendentes = new Map<string, number>();
  for (const f of fotos) {
    const c = (f.codigo ?? '').trim();
    // CÓDIGO VAZIO NÃO CASA COM NADA: a peça sem referência no ERP tem
    // `codigo` vazio na linha também, e '' === '' marcaria a primeira que
    // aparecesse — uma peça escolhida pela ordem do SQL.
    if (!c) continue;
    pendentes.set(c, (pendentes.get(c) ?? 0) + 1);
  }
  if (pendentes.size === 0) return undefined;

  const indices: number[] = [];
  linhas.forEach((l, i) => {
    const c = (l.codigo ?? '').trim();
    if (!c) return;
    const quantas = pendentes.get(c);
    if (!quantas) return;
    if (quantas === 1) pendentes.delete(c);
    else pendentes.set(c, quantas - 1);
    indices.push(i);
  });
  return indices.length > 0 ? indices : undefined;
}

/** O separador da legenda: ponto médio, com espaço dos dois lados. */
const ENTRE = ' · ';

/**
 * A LEGENDA QUE VAI COM A IMAGEM — `CÓDIGO · descrição · R$ valor`.
 *
 * ==========================================================================
 * *"as que têm foto vêm da seguinte forma: foto e a legenda com referência,
 * descrição e valor."* — Lucas, 04/12/2026.
 *
 * A ORDEM É A DA LEITURA DELA: a REFERÊNCIA primeiro, porque é o que ela
 * digita no ERP e repassa ao cliente; depois o que a peça é; depois o que vai
 * custar. Antes de hoje a legenda era `descrição — código` e NÃO tinha valor:
 * o preço só existia na linha de texto, e a linha de texto não acompanha a
 * imagem quando ela chega sozinha na conversa.
 *
 * O VALOR SAI COM CENTAVO, pela decisão de 27/10 (ver `moeda`): é o número
 * que ela fala para o cliente e confere contra a nota.
 *
 * E CADA PEDAÇO SÓ ENTRA SE EXISTIR. Peça sem código no ERP não pode
 * produzir uma legenda que começa com separador, e valor zerado não vira
 * "R$ 0,00" — a casa tem peça com preço não cadastrado, e um zero ali é um
 * preço errado, não um campo vazio.
 * ==========================================================================
 */
export function legendaDaPeca(peca: {
  codigo?: string | null;
  descricao?: string | null;
  valor?: number | null;
}): string {
  const partes: string[] = [];
  const codigo = (peca.codigo ?? '').trim();
  const descricao = (peca.descricao ?? '').trim();
  if (codigo) partes.push(codigo);
  if (descricao) partes.push(descricao);
  if (typeof peca.valor === 'number' && peca.valor > 0) {
    partes.push(moeda(peca.valor));
  }
  return partes.join(ENTRE);
}
