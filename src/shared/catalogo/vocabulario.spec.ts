import { readFileSync } from 'fs';
import PDFDocument from 'pdfkit';
import { REFERENCIA_ROTULO, REFERENCIA_TERMO } from './vocabulario';
import { RelatorioPdfService } from '../../modules/relatorios/infrastructure/relatorio-pdf.service';
import type { ColunaDoRelatorio } from '../../modules/relatorios/domain/relatorio';

/**
 * REFERÊNCIA É A PALAVRA DA CASA — 07/12/2026.
 *
 * ============================================================================
 * O pedido é do Yerlon: *"fazer com que a Helena e a Anastasia entendam o
 * jargão referência, que é o código do produto"*, e o Lucas acrescentou o
 * outro lado — *"precisa entender e falar também: qual a referência do
 * produto. Hoje elas não têm a palavra código no dia a dia, é referência"*.
 *
 * O rótulo não é aposta: desde 20/10/2026 a tabela de UMA peça já diz
 * "Referência" (`fotos-de-peca-pelo-whatsapp.use-case.ts`), escrita depois de
 * alguém pedir em produção *"me envia as fotos que você tem da referência
 * BR26318"*. O que esta entrega faz é os outros seis conjuntos de colunas
 * alcançarem esse, e os sete lerem a MESMA constante.
 *
 * POR QUE UMA CONSTANTE E NÃO SEIS LITERAIS: esta base já tem o precedente
 * dos sete formatadores de dinheiro que discordam entre si. Seis literais
 * iguais são seis chances de um ficar para trás — e o que ficar para trás sai
 * impresso no PDF que vai para a cliente.
 *
 * O teste lê os ARQUIVOS, e não uma cópia dos rótulos: copiar o texto para o
 * teste é testar a cópia.
 * ============================================================================
 */
describe('referência é a palavra da casa', () => {
  /** Os seis arquivos que escrevem o rótulo da peça. O de gestão tem DOIS. */
  const CAMINHOS = [
    '../../modules/atendimentos/application/ferramentas-gestao.service.ts',
    '../../modules/atendimentos/application/pecas-por-valor.ts',
    '../../modules/atendimentos/application/ferramentas-vendedora.service.ts',
    '../../modules/relatorios/application/relatorio-de-produtos.use-case.ts',
    '../../modules/catalogos/application/use-cases/exportar-catalogo.use-case.ts',
    '../../modules/atendimentos/application/use-cases/fotos-de-peca-pelo-whatsapp.use-case.ts',
  ];

  const FONTES = CAMINHOS.map((caminho) => ({
    caminho,
    texto: readFileSync(require.resolve(caminho), 'utf8'),
  }));

  /**
   * ==========================================================================
   * A LINHA DA PEÇA TAMBÉM FALA — nos DOIS canais.
   *
   * A tabela diz "Referência" na coluna, mas o que o MODELO lê é a `linha`
   * que a ferramenta devolve, e é a palavra dela que ele repete. Com a linha
   * dizendo "— código AN24084" a agente responde "o código é AN24084" na
   * mesma mensagem em que a tabela embaixo diz Referência: é a metade que
   * desmente a outra, que é exatamente o motivo pelo qual a abordagem só-de-
   * prompt foi recusada no desenho.
   *
   * O CANAL DA VENDEDORA é o do pedido — "hoje elas não têm a palavra código
   * no dia a dia" —, então ele não podia ficar de fora.
   *
   * E o `codigoErp` de CLIENTE, nas outras listas dos mesmos arquivos,
   * continua "código": é outro código, e o pedido não é sobre ele.
   * ==========================================================================
   */
  it('a linha da peça diz referência nos dois canais', () => {
    const CANAIS = [
      '../../modules/atendimentos/application/ferramentas-gestao.service.ts',
      '../../modules/atendimentos/application/ferramentas-vendedora.service.ts',
    ];
    for (const caminho of CANAIS) {
      const texto = readFileSync(require.resolve(caminho), 'utf8');
      // a linha da PEÇA é a de `p.`; a do cliente é `c.` e fica como está
      expect({ caminho, acha: /— código \${p./.test(texto) }).toEqual({
        caminho,
        acha: false,
      });
      expect({ caminho, usa: texto.includes('REFERENCIA_TERMO') }).toEqual({
        caminho,
        usa: true,
      });
    }
  });

  /**
   * ========================================================================
   * REFERENCIA E O PADRAO DELAS — decisao do Lucas em 08/12/2026.
   *
   * *"Pela Helena e Anastasia, referencia e o padrao delas."* O desenho de
   * 07/12 era silencioso sobre as respostas que o NOSSO codigo monta — as
   * `resposta:` dos fluxos de foto e de catalogo, que nao passam pelo
   * modelo e que a persona nao alcanca. Eram umas sessenta frases pedindo
   * "o codigo da peca" na mesma conversa em que a tabela dizia Referencia.
   *
   * No mesmo dia ele decidiu o outro lado: *"no front deixa o codigo mesmo
   * ainda"* — o painel, os rotulos de tabela e as mensagens de erro de
   * cadastro ficam como estao. O que muda e o que SAI PELAS AGENTES.
   * ========================================================================
   */
  const FLUXOS_DA_PECA = [
    '../../modules/atendimentos/application/use-cases/processar-foto-catalogo.use-case.ts',
    '../../modules/atendimentos/application/use-cases/fotos-de-peca-pelo-whatsapp.use-case.ts',
    '../../modules/atendimentos/application/use-cases/recepcionar.use-case.ts',
    '../../modules/atendimentos/application/use-cases/prompt-de-imagem.use-case.ts',
    '../../modules/atendimentos/application/prompt-de-imagem.service.ts',
    '../../modules/catalogos/application/ajustes-do-catalogo.ts',
  ];

  it('nos fluxos da peça a agente não escreve mais "código"', () => {
    for (const caminho of FLUXOS_DA_PECA) {
      const linhas = readFileSync(require.resolve(caminho), 'utf8')
        .split('\n')
        .map((linha, i) => ({ n: i + 1, linha }))
        .filter(({ linha }) => {
          const l = linha.trim();
          return !l.startsWith('//') && !l.startsWith('*') && !l.startsWith('/*');
        })
        // A REGEX DE GATILHO fica: ela ENTENDE as duas palavras, e tem de
        // continuar entendendo quem escreve "código" — metade da base.
        .filter(({ linha }) => !linha.includes('|codigo|código|'))
        .filter(({ linha }) => linha.toLowerCase().includes('código'))
        .map(({ n }) => n);
      expect({ caminho, linhas }).toEqual({ caminho, linhas: [] });
    }
  });

  /**
   * O CONTRAPESO: o arquivo do recado NAO pode aprender a palavra. Ele e o
   * unico fluxo sem desfazer, e e para onde um replace cego iria primeiro.
   */
  it('o recado da gestão continua falando em código', () => {
    const texto = readFileSync(
      require.resolve(
        '../../modules/agentes/application/recado-da-gestao.service.ts',
      ),
      'utf8',
    );
    expect(texto.includes('código')).toBe(true);
    expect(texto.toLowerCase().includes('referência')).toBe(false);
  });
  it('a palavra tem uma fonte só', () => {
    expect(REFERENCIA_ROTULO).toBe('Referência');
    expect(REFERENCIA_TERMO).toBe('referência');
  });

  /**
   * Nenhum literal novo. Se alguém escrever 'Referência' à mão no sétimo
   * lugar, este teste é quem avisa — e é o que impede a volta dos seis
   * literais que discordam.
   */
  it('nenhum arquivo escreve o rótulo da peça à mão', () => {
    for (const { caminho, texto } of FONTES) {
      expect({ caminho, acha: /['"]Código['"]/.test(texto) }).toEqual({
        caminho,
        acha: false,
      });
      expect({ caminho, acha: /['"]Referência['"]/.test(texto) }).toEqual({
        caminho,
        acha: false,
      });
    }
  });

  /**
   * ==========================================================================
   * "REFERÊNCIA" CABE NO CABEÇALHO? — a pergunta que o desenho mandou medir.
   *
   * São 10 caracteres onde havia 6, e o cabeçalho da tabela é CORTADO na
   * largura da coluna (`relatorio-pdf.service.ts`, `cabecalhoDaTabela`:
   * `cortar(doc, c.titulo.toUpperCase(), larguras[i] - 16)`). Sem medir, quem
   * abrisse o PDF leria "REFERÊN…" — e a coluna mais apertada da casa é a do
   * relatório de produtos, que sai PELO PAINEL.
   *
   * Duas medidas, porque são duas coisas diferentes:
   *
   *  - a do `cortar`, SEM `characterSpacing` — é com ela que o serviço decide
   *    pôr reticência, então é ela que diz se o cabeçalho sai inteiro;
   *  - a do desenho de verdade, COM o `characterSpacing: 0.8` do cabeçalho —
   *    essa não pode passar da largura da coluna, senão a palavra invade a
   *    vizinha.
   *
   * As larguras saem do PRÓPRIO serviço (`larguras`), e não de uma cópia da
   * fórmula: copiar `(peso / soma) * util` para cá seria testar a cópia.
   *
   * OS PESOS, SIM, SÃO CÓPIA — e cópia se mantém à mão. Dois dos seis
   * conjuntos são locais a um método e não há como importá-los. Quem mexer em
   * peso na produção precisa mexer aqui; o teste não avisa sozinho.
   * ==========================================================================
   */
  const CONJUNTOS_DE_COLUNAS: {
    onde: string;
    paisagem: boolean;
    colunas: ColunaDoRelatorio[];
  }[] = [
    {
      onde: 'ferramentas-gestao.service.ts — COLUNAS_DE_PECAS',
      paisagem: false,
      colunas: [
        { chave: 'peca', titulo: 'Peça', peso: 2.9 },
        { chave: 'codigo', titulo: REFERENCIA_ROTULO, peso: 1, mono: true },
        { chave: 'valor', titulo: 'Valor', peso: 1.1, mono: true },
        { chave: 'estoque', titulo: 'Estoque', peso: 0.8 },
      ],
    },
    {
      onde: 'ferramentas-gestao.service.ts — itens mais vendidos',
      paisagem: false,
      colunas: [
        { chave: 'codigo', titulo: REFERENCIA_ROTULO, peso: 1, mono: true },
        { chave: 'item', titulo: 'Item', peso: 3.4 },
        { chave: 'quantidade', titulo: 'Qtd', peso: 0.6, mono: true },
        { chave: 'valor', titulo: 'Valor', peso: 1.5, mono: true },
      ],
    },
    {
      onde: 'pecas-por-valor.ts — peças vendidas (paisagem)',
      paisagem: true,
      colunas: [
        { chave: 'data', titulo: 'Data', peso: 1, mono: true },
        { chave: 'codigo', titulo: REFERENCIA_ROTULO, peso: 1, mono: true },
        { chave: 'peca', titulo: 'Peça', peso: 3.2 },
        { chave: 'quantidade', titulo: 'Qtd', peso: 0.5, mono: true },
        { chave: 'valor', titulo: 'Valor', peso: 1.35, mono: true },
        { chave: 'cliente', titulo: 'Cliente', peso: 2 },
        { chave: 'vendedora', titulo: 'Vendedora', peso: 1.4 },
      ],
    },
    {
      onde: 'ferramentas-vendedora.service.ts — as peças dela',
      paisagem: false,
      colunas: [
        { chave: 'codigo', titulo: REFERENCIA_ROTULO, peso: 1.1, mono: true },
        { chave: 'descricao', titulo: 'Descrição', peso: 3.25 },
        { chave: 'categoria', titulo: 'Categoria', peso: 1.2 },
        { chave: 'saldo', titulo: 'Saldo', peso: 1 },
        { chave: 'valor', titulo: 'Valor', peso: 1.55, mono: true },
      ],
    },
    {
      // A MAIS APERTADA DAS SEIS, e a que sai pelo painel.
      onde: 'relatorio-de-produtos.use-case.ts — lista de produtos',
      paisagem: false,
      colunas: [
        { chave: 'codigo', titulo: REFERENCIA_ROTULO, peso: 1.2, mono: true },
        { chave: 'descricao', titulo: 'Descrição', peso: 2.9 },
        { chave: 'categoria', titulo: 'Categoria', peso: 1.1 },
        { chave: 'empresa', titulo: 'Empresa', peso: 1.3 },
        { chave: 'qtd', titulo: 'Qtd', peso: 0.5, mono: true },
        { chave: 'valor', titulo: 'Valor', peso: 1.6, mono: true },
      ],
    },
    {
      onde: 'fotos-de-peca-pelo-whatsapp.use-case.ts — uma peça',
      paisagem: false,
      colunas: [
        { chave: 'referencia', titulo: REFERENCIA_ROTULO, peso: 1, mono: true },
        { chave: 'descricao', titulo: 'Descrição', peso: 3 },
        { chave: 'valor', titulo: 'Valor', peso: 1, mono: true },
      ],
    },
  ];

  function larguraDaColunaDaPeca(conjunto: {
    paisagem: boolean;
    colunas: ColunaDoRelatorio[];
  }): number {
    const servico = new RelatorioPdfService() as unknown as {
      largura: number;
      larguras: (c: ColunaDoRelatorio[]) => number[];
    };
    // A4 em pontos, como o serviço faz ao escolher a orientação.
    servico.largura = conjunto.paisagem ? 841.89 : 595.28;
    const larguras = servico.larguras(conjunto.colunas);
    const i = conjunto.colunas.findIndex(
      (c) => c.chave === 'codigo' || c.chave === 'referencia',
    );
    return larguras[i];
  }

  /**
   * O AVANÇO VERTICAL depois de desenhar o cabeçalho na caixa real, com as
   * MESMAS opções do `cabecalhoDaTabela`. Uma linha de 6,5pt avança 7,73pt;
   * duas, 15,47. É o jeito de perguntar ao pdfkit quantas linhas ele usou.
   */
  function avancoNaCaixa(texto: string, caixa: number): number {
    const doc = new PDFDocument({ size: [595.28, 841.89], margin: 48 });
    doc.font('Helvetica-Bold').fontSize(6.5);
    const y = doc.y;
    doc.text(texto, 56, y, {
      width: caixa,
      align: 'left',
      characterSpacing: 0.8,
      lineBreak: false,
    });
    const avanco = doc.y - y;
    doc.end();
    return avanco;
  }

  it('REFERÊNCIA cabe no cabeçalho dos seis conjuntos de colunas', () => {
    // A mesma fonte e corpo do `cabecalhoDaTabela`.
    const doc = new PDFDocument({ size: [595.28, 841.89], margin: 48 });
    doc.font('Helvetica-Bold').fontSize(6.5);
    const cabecalho = REFERENCIA_ROTULO.toUpperCase();

    for (const conjunto of CONJUNTOS_DE_COLUNAS) {
      const largura = larguraDaColunaDaPeca(conjunto);

      // Sai inteiro: é esta a medida que o `cortar` usa para pôr reticência.
      expect({
        onde: conjunto.onde,
        cabe: doc.widthOfString(cabecalho) <= largura - 16,
      }).toEqual({ onde: conjunto.onde, cabe: true });

      // E SAI EM UMA LINHA SÓ — não mais do que a palavra que ele
      // substituiu. Esta é a asserção que importa: o `cortar` mede SEM
      // `characterSpacing`, e o desenho é COM, então a palavra pode passar
      // da caixa sem ganhar reticência nenhuma — e aí o pdfkit quebra, mesmo
      // com `lineBreak: false`.
      expect({
        onde: conjunto.onde,
        avanco: avancoNaCaixa(cabecalho, largura - 16),
      }).toEqual({
        onde: conjunto.onde,
        avanco: avancoNaCaixa('CÓDIGO', largura - 16),
      });
    }
  });
});
