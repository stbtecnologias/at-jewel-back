import { readFileSync } from 'fs';

/**
 * AS PALAVRAS ACOMPANHAM O DADO — 02/12/2026.
 *
 * ==========================================================================
 * POR QUE ISTO E TESTE, E NAO REVISAO DE TEXTO.
 *
 * Em 02/12 nove consultas passaram a contar SO A VENDA DELA onde antes
 * contavam o total do cliente na carteira. Os numeros mudaram; as frases que
 * os apresentam ficariam dizendo "carteira" sobre dados que viraram "quem
 * comprou com ela".
 *
 * Nao e detalhe de redacao: a descricao da ferramenta e o que faz o modelo
 * ESCOLHER a ferramenta, e e o que ele repete quando explica a resposta. A
 * gestora pediria os melhores da Keyciane, receberia 231 linhas anunciadas
 * como "a carteira dela" — que tem 156 — e decidiria sobre tamanho de
 * carteira com base nisso. O numero certo com o rotulo errado nao e menos
 * perigoso que o numero errado.
 *
 * O teste le o ARQUIVO, e nao uma copia das frases: copiar o texto para o
 * teste e testar a copia.
 * ==========================================================================
 */
describe('as palavras das ferramentas, depois que o escopo mudou', () => {
  const fonte: string = readFileSync(
    require.resolve('./anthropic.client.ts'),
    'utf8',
  );

  /**
   * TODAS as `description` daquele nome, e nao a primeira: `clientes_por_epoca`
   * existe TRES vezes no arquivo — a da vendedora e duas da gestao (com e sem
   * permissao de ver a loja). Pegar so a primeira deixaria as outras duas
   * dizendo "carteira" sem ninguem notar.
   */
  function descricoesDe(nomeDaFerramenta: string): string[] {
    const re = new RegExp(
      `name: '${nomeDaFerramenta}',\\s*\\n\\s*description:([\\s\\S]*?)\\n\\s*input_schema:`,
      'g',
    );
    const achados = [...fonte.matchAll(re)].map((m) => m[1]);
    if (achados.length === 0) {
      throw new Error(`ferramenta ${nomeDaFerramenta} nao achada`);
    }
    return achados;
  }

  /**
   * As que passaram a contar a venda dela nos DOIS canais. Nenhuma pode
   * prometer carteira: a lista e "quem comprou com ela".
   */
  const PELA_VENDA = [
    'melhores_clientes',
    'melhores_da_vendedora',
    'clientes_por_epoca',
    'meus_clientes_por_fidelidade',
    'clientes_por_fidelidade',
    'compras_por_ano',
  ];

  it.each(PELA_VENDA)('%s nao promete carteira', (ferramenta) => {
    for (const d of descricoesDe(ferramenta)) {
      expect(d.toLowerCase()).not.toContain('carteira');
    }
  });

  /**
   * `clientes_sem_comprar` E A EXCECAO, e por isso esta aqui ao contrario:
   * a lista dela continua sendo a carteira (D4), e so a MEDIDA virou a dela.
   * Se um dia alguem "uniformizar" as quatro, este teste cai.
   */
  it('clientes_sem_comprar continua falando de carteira, e diz "com ela"', () => {
    const [d] = descricoesDe('clientes_sem_comprar').map((x) => x.toLowerCase());
    expect(d).toContain('carteira');
    expect(d).toContain('com ela');
  });

  /**
   * ======================================================================
   * CADA PERGUNTA NA SUA FERRAMENTA — 02/12/2026, achado em teste local.
   *
   * "Quem esta sem comprar ha 6 meses?" caiu na FIDELIDADE, e nao no
   * `clientes_sem_comprar`. O motivo estava escrito: o campo
   * `meses_sem_comprar` da fidelidade dava como exemplo a frase
   * "quem nao compra ha mais de seis meses" — que e a pergunta do outro.
   *
   * E as duas respondem UNIVERSOS DIFERENTES: a fidelidade conta quem
   * comprou com ela (231 na Keyciane, 184 parados), o `sem_comprar` conta
   * a carteira dela (156, 131 parados). Pior: a gestao perguntando o mesmo
   * pela Anastasia cai no `gestao_carteira`, que e a carteira — dois
   * numeros para a mesma pergunta, que e o defeito que este trabalho
   * inteiro existiu para fechar.
   *
   * O campo da fidelidade fica com o que e dela: "quais Ouro pararam".
   * ======================================================================
   */
  it('a fidelidade nao se oferece para "quem nao compra ha N meses"', () => {
    const campo = /meses_sem_comprar: \{[\s\S]*?\n  \},/.exec(fonte);
    expect(campo).toBeTruthy();
    // SEM OS COMENTARIOS: o modelo le a `description`, e o comentario que
    // explica a mudanca cita a frase velha de proposito.
    const d = campo![0]
      .split(/\r?\n/)
      .filter((l) => !l.trim().startsWith('//'))
      .join(' ')
      .toLowerCase();
    expect(d).toContain('ouro');
    expect(d).not.toContain('quem nao compra ha mais de');
  });

  it('o sem_comprar se oferece para "quem procurar" e para o tempo parado', () => {
    const [d] = descricoesDe('clientes_sem_comprar').map((x) => x.toLowerCase());
    expect(d).toContain('deveria procurar');
    expect(d).toContain('ha quanto tempo');
  });
});

/**
 * REFERÊNCIA, O JARGÃO DA CASA — 07/12/2026.
 *
 * ============================================================================
 * O pedido do Yerlon é que a Helena e a Anastasia entendam "referência" como o
 * código da peça, e o do Lucas é que elas FALEM assim. O prompt é metade; a
 * outra metade é AQUI, porque a `description` da ferramenta é o que faz o
 * modelo ESCOLHER a ferramenta e o que ele repete quando explica a resposta.
 *
 * A palavra "codigo" NÃO SAI de nenhuma descrição, e isso é a regra, não
 * descuido: metade das conversas desta base diz código, e a agente não pode
 * deixar de entender quem fala assim. As duas convivem.
 *
 * E o `enviar_aviso` fica de fora — ele é o único fluxo irreversível da casa,
 * e o código dele não é o da peça.
 *
 * Como lá em cima: o teste lê o ARQUIVO, e sem as linhas de comentário — o
 * modelo lê a descrição, não o comentário que explica a mudança.
 * ============================================================================
 */
describe('referência, o jargão da casa', () => {
  const fonte: string = readFileSync(
    require.resolve('./anthropic.client.ts'),
    'utf8',
  );

  /**
   * O BLOCO INTEIRO da ferramenta, e não só a `description`: a palavra entra
   * também nos campos do `input_schema` (`busca`, `pecas`, `tirar`). E TODAS
   * as cópias daquele nome — `consultar_produtos` existe DUAS vezes neste
   * arquivo, uma para a vendedora e uma para a gestão.
   */
  function blocosDaFerramenta(nomeDaFerramenta: string): string[] {
    const re = new RegExp(String.raw`name: '${nomeDaFerramenta}',[\s\S]*?\n\};`, 'g');
    const achados = [...fonte.matchAll(re)].map((m) =>
      m[0]
        .split(/\r?\n/)
        .filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*'))
        .join('\n'),
    );
    if (achados.length === 0) {
      throw new Error(`ferramenta ${nomeDaFerramenta} nao achada`);
    }
    return achados;
  }

  it('as duas buscas de produto ensinam a palavra', () => {
    const blocos = blocosDaFerramenta('consultar_produtos');
    expect(blocos).toHaveLength(2);
    for (const bloco of blocos) {
      expect(bloco).toMatch(/referencia/i);
      // as duas convivem — ver o cabeçalho
      expect(bloco).toMatch(/codigo/i);
    }
  });

  it('o catálogo também', () => {
    for (const nome of ['criar_catalogo', 'ajustar_catalogo']) {
      for (const bloco of blocosDaFerramenta(nome)) {
        expect({ nome, tem: /referencia/i.test(bloco) }).toEqual({
          nome,
          tem: true,
        });
        expect({ nome, tem: /codigo/i.test(bloco) }).toEqual({
          nome,
          tem: true,
        });
      }
    }
  });

  /**
   * O CAMPO, e não só o bloco inteiro.
   *
   * O desenho nomeia TRÊS pontos do `criar_catalogo` — a descrição, o
   * `usar_ultima_lista` e o `pecas` — e um teste de bloco passa com a
   * palavra num canto só. Foi exatamente assim que o `usar_ultima_lista`
   * ficou para trás na primeira volta desta entrega, em silêncio.
   */
  function campoDaFerramenta(bloco: string, campo: string): string {
    const i = bloco.indexOf(campo + ': {');
    if (i === -1) throw new Error(`campo ${campo} nao achado`);
    const resto = bloco.slice(i);
    const fim = resto.indexOf('\n      },');
    return fim === -1 ? resto : resto.slice(0, fim);
  }

  it('o criar_catalogo ensina a palavra nos TRÊS pontos do desenho', () => {
    const [bloco] = blocosDaFerramenta('criar_catalogo');
    const descricao = bloco.slice(0, bloco.indexOf('input_schema:'));
    expect(descricao).toMatch(/referencia/i);
    for (const campo of ['usar_ultima_lista', 'pecas']) {
      expect({
        campo,
        tem: /referencia/i.test(campoDaFerramenta(bloco, campo)),
      }).toEqual({ campo, tem: true });
    }
  });

  /**
   * A CAPA DO PDF é a quinta frase da mesma família, e a persona já foi
   * trocada: `ANASTASIA_GESTAO_SYSTEM` agora diz "a referência da peça que
   * ela quer na frente". A ferramenta dizia só "o CODIGO da peca".
   */
  it('a capa do PDF do catálogo também', () => {
    for (const bloco of blocosDaFerramenta('gerar_pdf_do_catalogo')) {
      expect(bloco).toMatch(/referencia/i);
      expect(bloco).toMatch(/codigo/i);
      expect(campoDaFerramenta(bloco, 'capa')).toMatch(/referencia/i);
    }
  });

  it('o enviar_aviso NÃO aprende a palavra', () => {
    for (const bloco of blocosDaFerramenta('enviar_aviso')) {
      expect(bloco).not.toMatch(/referencia/i);
      expect(bloco).toMatch(/codigo/i);
    }
  });
});
