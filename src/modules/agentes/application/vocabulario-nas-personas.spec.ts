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
  /**
   * AS QUATRO PERSONAS QUE FALAM COM A CASA — e as duas do painel entraram
   * em 08/12, por decisão dele: *"pela Helena e Anastasia, referência é o
   * padrão delas"*. O desenho de 07/12 as tinha deixado fora chamando-as
   * de "canais do cliente", o que elas não são: a Helena do painel é
   * catálogo e estoque, e a Anastasia do painel fala com as proprietárias.
   *
   * ATENÇÃO: estas duas estão em `AGENTES_PROMPT` e aceitam override
   * gravado em `agente_prompts`. Onde houver override, a constante não
   * chega — o texto do banco é que vale.
   */
  it('as personas que falam com a casa carregam o bloco', () => {
    for (const [nome, persona] of [
      ['ELENA_INTERNA_SYSTEM', ELENA_INTERNA_SYSTEM],
      ['ANASTASIA_GESTAO_SYSTEM', ANASTASIA_GESTAO_SYSTEM],
      ['ELENA_SYSTEM (painel)', ELENA_SYSTEM],
      ['ANASTASIA_SYSTEM (painel)', ANASTASIA_SYSTEM],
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
   * ==========================================================================
   * A OUTRA REFERÊNCIA SE DECIDE PELA IMAGEM, E NÃO PELA PALAVRA "CATÁLOGO".
   *
   * A primeira redação deste bloco, em 07/12, terminava em *"se a frase fala
   * de capa, de imagem ou de catálogo, não é código de peça"* — e três linhas
   * acima dava como exemplo de código de peça *"tira a referência AN2568 do
   * catálogo"*, que é o uso diário do `ajustar_catalogo` e está no objetivo 1
   * do desenho. A regra anulava o próprio exemplo.
   *
   * O preço seria este: a gestora pede *"tira a referência AN2568 do catálogo
   * 0042"*, a agente responde *"você quer dizer a imagem de capa?"* em vez de
   * chamar a ferramenta — e a peça fica no PDF que ela vai mandar para as
   * clientes.
   *
   * O que distingue as duas referências é a IMAGEM, não a palavra catálogo.
   * ==========================================================================
   */
  it('a outra referência se decide pela imagem, não pela palavra catálogo', () => {
    // a referência do marketing, nomeada como IMAGEM
    expect(VOCABULARIO_DA_CASA).toMatch(/imagem de referência/i);
    expect(VOCABULARIO_DA_CASA).toMatch(/capa/i);

    // e a peça DENTRO do catálogo dita como peça, com o exemplo que o
    // objetivo 1 do desenho exige que ela entenda
    expect(VOCABULARIO_DA_CASA).toMatch(
      /AN2568 do catálogo.{0,120}é código de peça/is,
    );

    // a regra NÃO pode pender da palavra catálogo
    expect(VOCABULARIO_DA_CASA).not.toMatch(
      /de catálogo, não é código de peça/,
    );
  });

  /**
   * A ÚNICA QUE FICA DE FORA é a que atende a CLIENTE NOVA pelo WhatsApp.
   *
   * Quem diz "referência" é a equipe. Ensinar o jargão da casa a quem está
   * do lado de fora é vazar vocabulário interno para a conversa de venda —
   * e, se a cliente disser a palavra, a descrição da ferramenta já basta
   * para a busca achar a peça.
   */
  it('a persona da CLIENTE fica sem o bloco', () => {
    for (const [nome, persona] of [
      ['ANASTASIA_TRIAGEM_SYSTEM', ANASTASIA_TRIAGEM_SYSTEM],
    ] as const) {
      expect({ nome, tem: persona.includes(VOCABULARIO_DA_CASA) }).toEqual({
        nome,
        tem: false,
      });
    }
  });

  /**
   * ==========================================================================
   * A LICENCA TEM DE SER DE MAO UNICA — 08/12/2026.
   *
   * Primeiro teste pelo WhatsApp, logo depois de subir o build:
   *
   *   — "me manda a referência BR26497"
   *   — "Não achei nenhuma peça com a REFERÊNCIA BR26497. Quer que eu
   *      procure de outro jeito — por descrição ou OUTRO CÓDIGO?"
   *
   * Palavra nova na primeira oração, palavra velha na segunda. O motivo
   * estava neste bloco: ele dizia que "código continua valendo" sem dizer
   * PARA QUEM, e a regra do falar cobria dois casos — perguntar pela peça
   * e rotular o campo. Oferecer outra busca não era nenhum dos dois, então
   * a regra não alcançou e a licença alcançou.
   *
   * Ela ENTENDE as duas palavras; FALA uma só. Isso é o teste.
   * ==========================================================================
   */
  it('o código vale para ela ENTENDER, e não para ela falar', () => {
    // a licença, agora com dono
    expect(VOCABULARIO_DA_CASA).toMatch(/que continua valendo quando ELA fala/);
    expect(VOCABULARIO_DA_CASA).toMatch(/na SUA boca, a palavra é referência/);

    // e a regra do falar deixa de ser uma lista de casos
    expect(VOCABULARIO_DA_CASA).toMatch(
      /TODA vez que você falar do código de uma peça/,
    );

    // o contraexemplo é a frase real que ela escreveu
    expect(VOCABULARIO_DA_CASA).toMatch(/por outra referência/i);
    expect(VOCABULARIO_DA_CASA).toMatch(/nunca.{0,30}por outro código/is);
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
