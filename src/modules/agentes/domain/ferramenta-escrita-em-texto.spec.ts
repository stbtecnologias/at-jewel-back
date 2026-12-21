import {
  pareceChamadaDeFerramenta,
  COBRANCA_DA_CHAMADA_ESCRITA,
} from './ferramenta-escrita-em-texto';

/**
 * A CHAMADA ESCRITA COMO TEXTO — 19/12/2026, EM PRODUÇÃO.
 *
 * ==========================================================================
 * A GESTORA RECEBEU ISTO NO WHATSAPP, ÀS 15:43, COMO SE FOSSE RESPOSTA.
 *
 *   — "Qual acumulado de vendas de 01 a até hoje de dezembro"
 *   — <invoke name="vendas_de_vendedora"> ... </invoke>
 *
 * O modelo queria rodar a ferramenta e, em vez de PEDIR, escreveu o pedido.
 * Nenhuma consulta foi feita: o banco não foi tocado, e não havia número
 * nenhum na resposta porque não houve número nenhum.
 *
 * É A TERCEIRA IRMÃ. Em 21/10 o turno não escreveu nada; em 26/10 escreveu
 * que ia consultar e não consultou; aqui escreveu a própria chamada. Nos
 * três, o código viu uma resposta perfeitamente formada — tem texto, tem
 * `end_turn` — e entregou.
 * ==========================================================================
 *
 * A REGRA É LITERAL E ESTREITA DE PROPÓSITO, como a da promessa: um falso
 * positivo custa uma ida a mais ao modelo, e marcar uma resposta de verdade
 * custaria a resposta da gestora. Na dúvida, deixa passar.
 */
describe('a chamada de ferramenta escrita como texto', () => {
  /** O TEXTO EXATO que saiu em 19/12, sem uma vírgula a mais. */
  const DE_19_12 = [
    '<invoke name="vendas_de_vendedora">',
    '<parameter name="vendedora">Anastácia</parameter>',
    '<parameter name="de">2026-12-01</parameter>',
    '<parameter name="ate">2026-12-19</parameter>',
    '</invoke>',
  ].join('\n');

  describe('o que ela reconhece', () => {
    it('o texto exato que a gestora recebeu em 19/12', () => {
      expect(pareceChamadaDeFerramenta(DE_19_12)).toBe(true);
    });

    /* O MESMO VAZAMENTO TEM MAIS DE UMA GRAFIA, e nenhuma pode passar. */
    it('o bloco de chamadas', () => {
      expect(
        pareceChamadaDeFerramenta(
          '<function_calls>\n<invoke name="metas_de_vendedora">\n</invoke>',
        ),
      ).toBe(true);
    });

    it('a grafia com prefixo', () => {
      expect(
        pareceChamadaDeFerramenta('<invoke name="consultar_vendas">'),
      ).toBe(true);
    });

    /* O VAZAMENTO VEM DEPOIS DE UMA FRASE, e a frase não o inocenta. */
    it('a chamada escondida depois de um texto normal', () => {
      expect(
        pareceChamadaDeFerramenta(
          'Deixa eu ver.\n<invoke name="consultar_vendas">',
        ),
      ).toBe(true);
    });

    it('o parâmetro sozinho, sem a abertura', () => {
      expect(
        pareceChamadaDeFerramenta('<parameter name="vendedora">Aline'),
      ).toBe(true);
    });

    /* A CAIXA NÃO É GARANTIA DE NADA — o modelo escreveu, não gerou. */
    it('ignora a caixa', () => {
      expect(
        pareceChamadaDeFerramenta('<INVOKE NAME="vendas_de_vendedora">'),
      ).toBe(true);
    });
  });

  describe('o que ela NÃO pode marcar', () => {
    it('uma resposta de verdade da Anastasia', () => {
      expect(
        pareceChamadaDeFerramenta(
          'Em dezembro a loja vendeu R$ 180.600,00 em 1 venda. ' +
            'Quer que eu abra por vendedora?',
        ),
      ).toBe(false);
    });

    /* ELA FALA DAS PRÓPRIAS FERRAMENTAS às vezes, e isso é frase legítima. */
    it('a resposta que cita o nome de uma ferramenta em prosa', () => {
      expect(
        pareceChamadaDeFerramenta(
          'Consultei vendas_de_vendedora e não achei nada no período.',
        ),
      ).toBe(false);
    });

    /* O SINAL DE MENOR APARECE EM TEXTO NORMAL: "menos de 5 < 10". */
    it('um sinal de menor solto', () => {
      expect(pareceChamadaDeFerramenta('A meta ficou < 50% do alvo.')).toBe(
        false,
      );
    });

    it('texto vazio', () => {
      expect(pareceChamadaDeFerramenta('')).toBe(false);
      expect(pareceChamadaDeFerramenta('   ')).toBe(false);
    });
  });

  /**
   * DIZ O QUE FAZER, E NÃO QUE ELE ERROU — a lição de 26/10 escrita em
   * `promessa-sem-consulta.ts`: acusação rende pedido de desculpa no lugar
   * do dado.
   */
  describe('a cobrança que volta ao modelo', () => {
    it('manda chamar a ferramenta de verdade', () => {
      expect(COBRANCA_DA_CHAMADA_ESCRITA.toLowerCase()).toContain('chame');
    });

    it('manda NÃO pedir desculpa', () => {
      expect(COBRANCA_DA_CHAMADA_ESCRITA.toLowerCase()).toContain(
        'nao peca desculpa',
      );
    });
  });
});
