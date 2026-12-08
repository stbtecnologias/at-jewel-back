import {
  ANASTASIA_GESTAO_SYSTEM,
  ANASTASIA_SYSTEM,
  ANASTASIA_TRIAGEM_SYSTEM,
  ELENA_INTERNA_SYSTEM,
  ELENA_SYSTEM,
  RECADO_PARA_AS_VENDEDORAS,
  VOCABULARIO_DA_CASA,
} from './personas';
import { REFERENCIA_TERMO } from '../../../shared/catalogo/vocabulario';

/**
 * ENTENDER E FALAR REFERÊNCIA — 07/12/2026.
 *
 * ============================================================================
 * O pedido do Yerlon tem duas metades, e a segunda é do Lucas:
 *
 *   "Fazer com que a Helena e a Anastasia entendam o jargão referência, que é
 *    o código do produto."
 *   "Precisa entender e falar também: qual a referência do produto. Hoje elas
 *    não têm a palavra código no dia a dia, é referência."
 *
 * ENTENDER a busca já resolvia sozinha desde 06/10 (`codigosNaBusca`: palavra
 * com letra e dígito vira código e entra por fora do AND). FALAR é prompt — e
 * é só o prompt.
 *
 * ============================================================================
 * E ESTE ARQUIVO EXISTE, SOBRETUDO, PELO ÚLTIMO TESTE.
 *
 * São TRÊS códigos diferentes nesta base e só um é a peça. O do RECADO é o
 * único fluxo irreversível da casa: `preparar_aviso` devolve um código,
 * `enviar_aviso` o consome, e dezessete celulares recebem. Um `replace` de
 * "código" por "referência" no projeto — a coisa mais natural do mundo para
 * quem chegar depois e ler só o pedido — quebraria exatamente aquilo.
 *
 * O último `it` é a trava contra esse dia.
 * ============================================================================
 */
describe('o vocabulário da casa nas personas', () => {
  it('as duas personas INTERNAS carregam o bloco', () => {
    for (const [nome, persona] of [
      ['ELENA_INTERNA_SYSTEM', ELENA_INTERNA_SYSTEM],
      ['ANASTASIA_GESTAO_SYSTEM', ANASTASIA_GESTAO_SYSTEM],
    ] as const) {
      expect({ nome, tem: persona.includes(VOCABULARIO_DA_CASA) }).toEqual({
        nome,
        tem: true,
      });
    }
  });

  it('o bloco ensina as duas coisas: entender e falar', () => {
    expect(VOCABULARIO_DA_CASA).toMatch(new RegExp(REFERENCIA_TERMO, 'i'));
    // a tradução, dita com as duas palavras
    expect(VOCABULARIO_DA_CASA).toMatch(/código da peça/i);
    // a abreviação que elas escrevem com pressa no WhatsApp
    expect(VOCABULARIO_DA_CASA).toMatch(/\bref\b/i);
    // a OUTRA referência: a imagem de referência do catálogo
    expect(VOCABULARIO_DA_CASA).toMatch(/catálogo/i);
  });

  /**
   * Quem diz "referência" é a EQUIPE. Se uma cliente disser, a descrição da
   * ferramenta já basta — e ensinar o jargão da casa a quem está do lado de
   * fora é vazar o vocabulário interno para a conversa de venda.
   */
  it('as personas da CLIENTE ficam de fora', () => {
    for (const [nome, persona] of [
      ['ELENA_SYSTEM', ELENA_SYSTEM],
      ['ANASTASIA_SYSTEM', ANASTASIA_SYSTEM],
      ['ANASTASIA_TRIAGEM_SYSTEM', ANASTASIA_TRIAGEM_SYSTEM],
    ] as const) {
      expect({ nome, tem: persona.includes(VOCABULARIO_DA_CASA) }).toEqual({
        nome,
        tem: false,
      });
    }
  });

  it('as frases que pediam o código da peça agora pedem a referência', () => {
    expect(ANASTASIA_GESTAO_SYSTEM).not.toMatch(/pergunte o código antes/);
    expect(ANASTASIA_GESTAO_SYSTEM).toMatch(/pergunte a referência antes/);
    expect(ANASTASIA_GESTAO_SYSTEM).not.toMatch(
      /o código da peça que ela quer na frente/,
    );
    expect(ANASTASIA_GESTAO_SYSTEM).toMatch(
      /a referência da peça que ela quer na frente/,
    );
  });

  // A REGRESSÃO QUE IMPEDE O REPLACE CEGO — ver o cabeçalho deste arquivo.
  it('o recado continua tendo CÓDIGO, e não referência', () => {
    expect(RECADO_PARA_AS_VENDEDORAS).toMatch(/com o código/);
    expect(RECADO_PARA_AS_VENDEDORAS).not.toMatch(/referência/i);
  });
});
