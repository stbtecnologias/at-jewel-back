import * as fs from 'fs';
import * as path from 'path';
import type { ChatParams } from '../../domain/ports/llm-client.port';
import type { FerramentasGestao } from '../../../atendimentos/application/ferramentas-gestao.service';
import { ANASTASIA_GESTAO_SYSTEM } from '../../application/personas';

/**
 * TODA FERRAMENTA DECLARADA TEM DE TER DESPACHO — 29/09/2026.
 *
 * ==========================================================================
 * O DEFEITO QUE ESTE TESTE EXISTE PARA IMPEDIR NAO APARECE EM LUGAR NENHUM.
 *
 * Declarar a ferramenta ao modelo e LIGAR A EXECUCAO dela sao dois passos, em
 * dois pontos distantes do mesmo arquivo. Fazer so o primeiro compila, passa
 * no `tsc`, passa em todo teste unitario — e quebra em producao do pior jeito:
 *
 *   o modelo chama a ferramenta
 *   nenhum ramo responde
 *   o `tool_result` vai vazio
 *   a API recusa a conversa INTEIRA com
 *     `400 messages.N: user messages must have non-empty content`
 *   e o agente responde "nao consegui consultar isso agora"
 *
 * O 400 nao diz qual ferramenta faltou. Aconteceu em 29/09/2026 com CINCO de
 * uma vez — metricas, rankings, comparacao entre anos, comparacao com o
 * periodo anterior e analise de tom —, e o teste que eu tinha feito chamava os
 * handlers DIRETO, pulando exatamente o passo que faltava.
 *
 * Este teste le o proprio arquivo. E grosseiro de proposito: qualquer coisa
 * mais elegante exigiria carregar o cliente e dubla-lo inteiro, e o que se
 * quer garantir e textual — que os dois lugares citem o mesmo nome.
 * ==========================================================================
 */
describe('as ferramentas declaradas ao modelo', () => {
  const arquivo = fs.readFileSync(
    path.join(__dirname, 'anthropic.client.ts'),
    'utf8',
  );

  /** Os `name: 'x'` de dentro dos objetos `Anthropic.Tool`. */
  const declaradas = [
    ...arquivo.matchAll(/^\s*name:\s*'([a-z_]+)',$/gm),
  ].map((m) => m[1]);

  /** Os `toolUse.name === 'x'` do laço de despacho. */
  const despachadas = new Set(
    [...arquivo.matchAll(/toolUse\.name === '([a-z_]+)'/g)].map((m) => m[1]),
  );

  it('o arquivo declara ferramentas (o teste não está lendo nada)', () => {
    expect(declaradas.length).toBeGreaterThan(20);
  });

  /*
   * ESTE E O TESTE.
   *
   * Duas ferramentas compartilham nome de proposito (`consultar_produtos` e
   * `itens_mais_vendidos` tem duas versoes cada, uma por canal), e por isso a
   * comparacao e por conjunto e nao por contagem.
   */
  it.each([...new Set(declaradas)])(
    'a ferramenta "%s" tem ramo de despacho',
    (nome) => {
      expect(despachadas.has(nome)).toBe(true);
    },
  );

  /* O contrario tambem importa: um ramo para ferramenta que ninguem declara e
   * codigo morto, e costuma ser resto de renomeacao. */
  it.each([...despachadas])('o despacho de "%s" corresponde a uma declaração', (nome) => {
    expect(declaradas).toContain(nome);
  });

  /**
   * ========================================================================
   * "GERA UM PDF" NAO PODE CAIR NO CATALOGO — 23/10/2026, visto em producao.
   *
   * Ele pediu as fotos de uma peca e disse *"gera um pdf"*. A agente entendeu
   * CATALOGO e respondeu *"de qual catalogo? me passa o numero ou o nome"* —
   * a pergunta certa para a frase errada. O que ele queria era a ultima
   * resposta em arquivo, que e o `mandar_relatorio`.
   *
   * A CULPA ERA DA DESCRICAO, e nao do modelo: a ferramenta do catalogo
   * reivindicava literalmente a frase "gera o pdf", que era do relatorio
   * desde 21/10. Duas ferramentas pedindo a mesma frase e uma moeda girando.
   *
   * ESTE TESTE NAO PROVA QUE O MODELO OBEDECE — isso so o WhatsApp diz. Ele
   * prova que a fronteira CONTINUA ESCRITA: que o relatorio reivindica a
   * frase e que o catalogo aponta para ele em vez de disputa-la.
   * ========================================================================
   */
  describe('a fronteira entre os dois PDFs', () => {
    /** A descricao de uma ferramenta, do `name:` ate o `input_schema`. */
    const descricaoDe = (nome: string): string => {
      const i = arquivo.indexOf(`name: '${nome}',`);
      expect(i).toBeGreaterThan(0);
      const fim = arquivo.indexOf('input_schema', i);
      return arquivo.slice(i, fim);
    };

    /*
     * E O PROMPT TAMBEM — 23/10/2026, a segunda volta.
     *
     * A primeira correcao mexeu so nas DESCRICOES das ferramentas, e o defeito
     * continuou em producao: o prompt da gestao dizia, com todas as letras,
     * *'Pedem "gera o pdf" ... Use "gerar_pdf_do_catalogo"'*. Prompt ganha de
     * descricao de ferramenta, e nenhuma persona falava do relatorio.
     *
     * Entao a fronteira tem de estar escrita NOS DOIS lugares.
     */
    it('a persona da gestao nao reivindica "gera o pdf" para o catalogo', () => {
      const personas = fs.readFileSync(
        path.join(__dirname, '../../application/personas.ts'),
        'utf8',
      );
      const doCatalogo = personas.slice(
        personas.indexOf('Sobre o PDF do catálogo:'),
      );
      const paragrafo = doCatalogo.slice(0, doCatalogo.indexOf('\n\n'));

      expect(paragrafo).not.toContain('"gera o pdf"');
      // E o paragrafo do relatorio existe, e e ele que fica com a frase.
      expect(personas).toContain('mandar_relatorio');
      expect(personas).toContain('"gera um pdf"');
    });

    it('o relatorio reivindica "gera um pdf"', () => {
      expect(descricaoDe('mandar_relatorio').toLowerCase()).toContain(
        'gera um pdf',
      );
    });

    it('e o catalogo devolve a frase, dizendo qual e a outra', () => {
      const catalogo = descricaoDe('gerar_pdf_do_catalogo');

      expect(catalogo).toContain('mandar_relatorio');
      // E diz o caso em que NAO e ele: a consulta que acabou de sair.
      expect(catalogo.toLowerCase()).toContain('consulta');
    });
  });

  /**
   * ========================================================================
   * O NUMERO QUE A DESCRICAO PROMETE TEM DE SER O TETO DE VERDADE —
   * 08/10/2026.
   *
   * Achado ao responder uma pergunta do Lucas sobre o canal da Helena: a
   * descricao de `consultar_produtos` da VENDEDORA dizia "Devolve no maximo
   * SEIS pecas", e o teto real ja era DEZ desde o RF4, em 07/10. A frase
   * ficou para tras quando a constante subiu.
   *
   * E O DEFEITO NAO DA ERRO NENHUM. O modelo acredita na descricao: recebe
   * dez pecas e pode listar seis, ou dizer a vendedora que "so consigo ver
   * seis". E a mesma familia do "ela anunciou vinte e listou dez" de 07/10,
   * agora pelo lado da promessa.
   *
   * Este teste le o numero da FRASE e a constante do CODIGO, e exige que
   * batam. Mudar o teto sem mudar a frase passa a quebrar aqui.
   * ========================================================================
   */
  describe('o teto prometido ao modelo', () => {
    const porExtenso: Record<string, number> = {
      tres: 3,
      cinco: 5,
      seis: 6,
      dez: 10,
      quinze: 15,
      vinte: 20,
    };

    /** O teto de verdade, lido da constante de cada canal. */
    function tetoReal(caminho: string, constante: string): number {
      const fonte = fs.readFileSync(path.join(__dirname, caminho), 'utf8');
      const m = new RegExp(`${constante}\\s*=\\s*(\\d+)`).exec(fonte);
      expect(m).not.toBeNull();
      return Number(m![1]);
    }

    const tetos = [
      tetoReal(
        '../../../atendimentos/application/use-cases/consultar-produtos-vendedora.use-case.ts',
        'MAXIMO',
      ),
      tetoReal(
        '../../../atendimentos/application/ferramentas-gestao.service.ts',
        'TETO_DE_PRODUTOS',
      ),
    ];

    /* ESTE É O TESTE. */
    it('toda promessa de "no maximo N pecas" bate com um teto real', () => {
      // A FRASE MUDOU EM 04/12/2026, o que ela promete não: era "no maximo
      // DEZ pecas por vez" (com a oferta de página seguinte), e passou a ser
      // "uma AMOSTRA de dez pecas" — a lista inteira sai pelo sistema, então
      // dez deixou de ser o teto da resposta e passou a ser o da amostra. O
      // número continua tendo de bater com a constante, que é o que este
      // teste existe para guardar.
      const prometidos = [
        ...arquivo.matchAll(/(?:no maximo|uma AMOSTRA de) ([A-Za-z]+) pecas/gi),
      ].map((m) => m[1].toLowerCase());

      // Se a frase sumir das descricoes este teste perde o que guardar — e
      // isso tambem e uma mudanca que alguem tem de ver.
      expect(prometidos.length).toBeGreaterThan(0);

      for (const palavra of prometidos) {
        expect(porExtenso).toHaveProperty(palavra);
        expect(tetos).toContain(porExtenso[palavra]);
      }
    });

    it('os dois canais tem o mesmo teto, e e dez', () => {
      // Se um dia divergirem, a descricao compartilhada precisa dizer qual e
      // qual — e aqui e o lugar de decidir isso de proposito.
      expect(tetos[0]).toBe(tetos[1]);
      expect(tetos[0]).toBe(10);
    });
  });
});

/**
 * ============================================================================
 * NOME REPETIDO SO VALE COM GUARDA DE EXCLUSAO — 09/10/2026.
 *
 * Duas ferramentas podem compartilhar nome de proposito: `consultar_produtos`
 * e `itens_mais_vendidos` tem uma versao por canal. Isso FUNCIONA porque a
 * registracao da versao de gestao carrega `&& !params.<chave da vendedora>` —
 * sem a guarda, as duas entram no mesmo array e a API recebe o mesmo nome
 * duas vezes.
 *
 * ACHADO ESCREVENDO O `clientes_por_fidelidade`, em 09/10. Eu dei o mesmo
 * nome as duas versoes e esqueci a guarda. Nao quebrou `tsc`, nao quebrou
 * teste nenhum, e so apareceria com a NATHALIA — a unica pessoa que recebe os
 * dois conjuntos, porque e gerente de vendas e vendedora com um numero so.
 * Para as outras seis vendedoras e para a gestao, cada canal recebe um
 * conjunto, e o defeito seria invisivel.
 *
 * A correcao foi dar nomes distintos (`meus_clientes_por_fidelidade` para a
 * carteira dela), que e melhor que a guarda: com a guarda ela perderia uma
 * das duas perguntas. Este teste aceita os dois caminhos — o que ele nao
 * aceita e nome repetido SEM nenhum dos dois.
 * ============================================================================
 */
describe('nome de ferramenta repetido', () => {
  const arquivo = fs.readFileSync(
    path.join(__dirname, 'anthropic.client.ts'),
    'utf8',
  );
  const linhas = arquivo.split('\n');

  /** Cada constante `X_TOOL` e o `name:` que ela declara. */
  const nomePorConstante = new Map<string, string>();
  for (const m of arquivo.matchAll(
    /const (\w+_TOOL): Anthropic\.Tool = \{\s*\n\s*name:\s*'([a-z_]+)'/g,
  )) {
    nomePorConstante.set(m[1], m[2]);
  }

  /**
   * ONDE cada constante e empurrada, e sob qual `if`.
   *
   * ======================================================================
   * DUAS FORMAS DE EXCLUSAO CONVIVEM NESTE ARQUIVO, e as duas valem:
   *
   *   GUARDA   `if (params.gestaoProdutos && !params.consultarProdutos)` —
   *            separa CANAIS. A de gestao nao entra quando a da vendedora
   *            esta presente.
   *
   *   TERNARIO `tools.push(exige ? A_TOOL : B_TOOL)` — separa ESCOPOS dentro
   *            do mesmo canal. Um `push` so, duas candidatas, uma entra.
   *
   * O primeiro resultado deste teste acusou o `itens_mais_vendidos`, que usa
   * ternario e nao guarda. Nao era defeito: era o criterio estreito demais.
   * ======================================================================
   */
  const sitesPorConstante = new Map<
    string,
    { site: number; guarda: string }[]
  >();
  linhas.forEach((linha, i) => {
    if (!linha.includes('tools.push(')) return;

    // A constante pode estar nas linhas SEGUINTES — o ternario quebra em tres.
    const alcance = linhas.slice(i, i + 5).join(' ');
    let guarda = '';
    for (let j = i; j >= 0 && j > i - 8; j--) {
      // ================================================================
      // A GUARDA NEGATIVA TAMBEM CONTA — 03/12/2026. O detector estava estreito.
      //
      // A epoca da gestao passou a ser escolhida por `else if
      // (!params.clientesPorEpoca)`, que e uma guarda negativa legitima —
      // e esta busca, procurando so `if (params.`, passava por cima dela e
      // achava o `if` de fora. O teste acusava codigo exclusivo.
      //
      // NAO AFROUXA NADA: a exigencia continua sendo que a linha achada
      // tenha `!params.`. O que mudou e QUAIS linhas contam como guarda.
      // ================================================================
      if (
        linhas[j].includes('if (params.') ||
        linhas[j].includes('if (!params.')
      ) {
        guarda = linhas[j];
        break;
      }
    }
    for (const m of alcance.matchAll(/(\w+_TOOL)\b/g)) {
      const lista = sitesPorConstante.get(m[1]) ?? [];
      lista.push({ site: i, guarda });
      sitesPorConstante.set(m[1], lista);
    }
  });

  it('o teste está lendo as constantes de verdade', () => {
    expect(nomePorConstante.size).toBeGreaterThan(20);
    expect(sitesPorConstante.size).toBeGreaterThan(20);
  });

  /** Os nomes declarados por MAIS DE UMA constante. */
  const nomes = [...nomePorConstante.values()];
  const repetidos = [
    ...new Set(nomes.filter((n) => nomes.filter((o) => o === n).length > 1)),
  ];

  it('há nomes repetidos para conferir (senão o teste não testa nada)', () => {
    expect(repetidos.length).toBeGreaterThan(0);
  });

  /* ESTE É O TESTE. */
  it.each(repetidos)(
    'o nome repetido "%s" é exclusivo — por guarda ou por ternário',
    (nome) => {
      const constantes = [...nomePorConstante.entries()]
        .filter(([, n]) => n === nome)
        .map(([c]) => c);

      for (const a of constantes) {
        for (const b of constantes) {
          if (a === b) continue;
          const sitesA = sitesPorConstante.get(a) ?? [];
          const sitesB = sitesPorConstante.get(b) ?? [];
          // Mesmo `push`: o ternário escolhe uma e só uma.
          const mesmoSite = sitesA.some((x) =>
            sitesB.some((y) => y.site === x.site),
          );
          // Ou alguma das duas só entra quando a outra NÃO está.
          const comGuarda = [...sitesA, ...sitesB].some((s) =>
            s.guarda.includes('!params.'),
          );
          expect(mesmoSite || comGuarda).toBe(true);
        }
      }
    },
  );

  /**
   * E O CAMINHO QUE A FIDELIDADE ESCOLHEU: nenhum dos dois.
   *
   * Nomes DISTINTOS, para a Nathalia — que recebe os dois conjuntos — poder
   * perguntar as duas coisas. Com guarda ela perderia uma delas; com o mesmo
   * nome e sem guarda, o conjunto sairia com nome repetido, que foi o defeito
   * que eu escrevi em 09/10 e este arquivo pegou.
   */
  it('as duas versões da fidelidade têm nomes DISTINTOS', () => {
    expect(nomePorConstante.get('FIDELIDADE_TOOL')).toBe(
      'meus_clientes_por_fidelidade',
    );
    expect(nomePorConstante.get('GESTAO_FIDELIDADE_TOOL')).toBe(
      'clientes_por_fidelidade',
    );
  });
});

/**
 * ============================================================================
 * O QUE A BUSCA ENTENDE, A DESCRIÇÃO PRECISA DIZER — 09/10/2026.
 *
 * Em 08/10 o dicionário ensinou a busca a traduzir "ouro branco" em OB. Em
 * 09/10 o caminho de volta: digitar "OB" passou a achar 3.452 peças. Fui
 * testar e a agente continuou sem achar:
 *
 *   — "Quais peças temos em OB"
 *   — "OB não é um tipo de peça que eu reconheça — você quis dizer alguma
 *      família específica, ou foi um código?"
 *
 * NÃO ERA A BUSCA. Ela nunca chamava a ferramenta. A descrição listava
 * "nome, categoria, família, coleção, pedra, cor ou código do ERP" e não
 * dizia uma palavra sobre sigla — pior, falava em CÓDIGO, e foi para lá que
 * o modelo foi.
 *
 * Consertar o encanamento sem conferir se a água chega. Três testes meus
 * passavam, a conferência contra a base passava, e nenhuma pergunta real
 * alcançava o conserto.
 *
 * ESTE TESTE LIGA OS DOIS LADOS: o que a busca implementa tem de aparecer na
 * descrição que o modelo lê.
 * ============================================================================
 */
describe('a descrição conta ao modelo o que a busca sabe', () => {
  const arquivo = fs.readFileSync(
    path.join(__dirname, 'anthropic.client.ts'),
    'utf8',
  );

  /** As descrições do campo `busca`, nas duas ferramentas de produto. */
  const descricoesDeBusca = [
    ...arquivo.matchAll(/busca: \{\s*\n\s*type: 'string',\s*\n\s*description:([\s\S]*?)\n\s*\},/g),
  ].map((m) => m[1]);

  it('as duas ferramentas de produto têm campo de busca', () => {
    expect(descricoesDeBusca.length).toBe(2);
  });

  /* ESTE É O TESTE. */
  it.each([0, 1])('a descrição %i fala em SIGLA', (i) => {
    expect(descricoesDeBusca[i].toUpperCase()).toContain('SIGLA');
  });

  it('e manda MANDAR a sigla, em vez de perguntar o que é', () => {
    // Sem isto o modelo pergunta — foi exatamente o que ele fez três vezes
    // em produção, com três frases diferentes.
    for (const d of descricoesDeBusca) {
      expect(d).toMatch(/NAO pergunte/i);
    }
  });

  it('a lista de siglas é GERADA, e não escrita na descrição', () => {
    // Escrita à mão, ela envelhece: sigla nova entraria no dicionário e o
    // modelo continuaria sem saber. `siglasEmTexto()` sai da tabela.
    for (const d of descricoesDeBusca) {
      expect(d).toContain('siglasEmTexto()');
    }
  });

  it('separa sigla de CÓDIGO DO ERP — a confusão que o modelo fez', () => {
    // "Você quer dizer um código que começa com OB?" foi a primeira
    // resposta em produção. A descrição falava em código e não em sigla.
    for (const d of descricoesDeBusca) {
      expect(d).toMatch(/Sigla NAO e codigo/i);
    }
  });

  /**
   * ==========================================================================
   * O NOME DO HANDLER TEM DE SER O MESMO NOS DOIS LADOS — 22/10/2026.
   *
   * O `FerramentasGestaoService` devolve um objeto que é ESPALHADO dentro do
   * `ChatParams`. Espalhamento NÃO passa pela checagem de propriedade
   * excedente do TypeScript: um handler chamado `pdfDoCatalogo` de um lado e
   * `gestaoPdfDoCatalogo` do outro **compila** — e o resultado é a ferramenta
   * nunca ser declarada ao modelo. Ela simplesmente não existe, em silêncio.
   *
   * Aconteceu comigo neste mesmo dia, com o PDF do catálogo: o `tsc` passou, a
   * suíte passou, e a agente teria respondido "não sei fazer isso".
   *
   * A asserção abaixo é de TIPO, e quem a executa é o `tsc`: se um nome sair
   * do par, `Orfaos` deixa de ser `never` e o projeto não compila.
   * ==========================================================================
   */
  it('todo handler da gestão existe com o MESMO nome no ChatParams', () => {
    type Orfaos = Exclude<keyof FerramentasGestao, keyof ChatParams>;

    // `SoNever` só aceita `never`. Com um nome órfão, `Orfaos` vira o literal
    // do nome e esta linha deixa de compilar, dizendo qual é.
    //
    // E NÃO BASTA DECLARAR UM ARRAY: `const x: Orfaos[] = []` compila sempre,
    // porque array vazio serve a qualquer tipo de elemento. Foi a primeira
    // versão desta guarda, e ela não pegou a sabotagem de teste.
    type SoNever<T extends never> = T;
    type Conferido = SoNever<Orfaos>;

    const conferido: Conferido[] = [];
    expect(conferido).toEqual([]);
  });
});

/**
 * "AJUSTA O TEXTO" NÃO PODE CAIR NO CATÁLOGO — 30/11/2026, visto em produção
 * local, no meio de um recado que estava sendo preparado.
 *
 * ============================================================================
 *   "Quero enviar para as vendedoras: Feliz Natal!"
 *   -> prévia pronta, "Posso enviar?"
 *   "Ajusta o texto para Feliz Natal genteeee!"
 *   -> "Isso é um recado para a equipe ou o texto de capa de algum catálogo?"
 *
 * A pergunta certa para a frase errada — exatamente a forma do defeito de
 * 23/10 com o "gera um pdf". E a culpa foi da DESCRIÇÃO, de novo: ao consertar
 * o laço da confirmação, eu tirei a palavra AJUSTAR da descrição do recado
 * ("ajustar é preparar de novo"), e quem ficou dono dela foi o
 * `ajustar_catalogo` — que, por cima, fala do "texto da capa".
 *
 * Duas ferramentas pedindo a mesma frase é uma moeda girando. Então a
 * fronteira volta a estar escrita nos dois lugares: o recado reivindica
 * "ajusta o texto", e o catálogo devolve a frase dizendo qual é a outra.
 *
 * ESTE TESTE NÃO PROVA QUE O MODELO OBEDECE — isso só o WhatsApp diz. Ele
 * prova que a fronteira CONTINUA ESCRITA.
 * ============================================================================
 */
describe('a fronteira entre ajustar o recado e ajustar o catálogo', () => {
  const arquivo = fs.readFileSync(
    path.join(__dirname, 'anthropic.client.ts'),
    'utf8',
  );

  /** A `description` de uma ferramenta declarada. */
  function descricaoDa(nome: string): string {
    const i = arquivo.indexOf(`name: '${nome}',`);
    expect(i).toBeGreaterThan(-1);
    const j = arquivo.indexOf('input_schema', i);
    return arquivo.slice(i, j);
  }

  it('o recado reivindica "ajusta o texto"', () => {
    const d = descricaoDa('preparar_aviso').toLowerCase();
    expect(d).toContain('ajusta');
    // E diz o que fazer com ele: preparar de novo, sem perguntar o que ela quis.
    expect(d).toContain('sem perguntar');
  });

  it('o catálogo devolve a frase, dizendo qual é a outra', () => {
    const d = descricaoDa('ajustar_catalogo');
    expect(d).toContain('preparar_aviso');
  });

  /* E o envelope citado na descrição é o que o código monta de verdade. */
  it('a descrição não cita um envelope que não existe mais', () => {
    const d = descricaoDa('preparar_aviso');
    expect(d).not.toContain('Aviso da Fernanda');
    expect(d).toContain('Aviso de');
  });
});

/**
 * ============================================================================
 * O FECHAMENTO DA PERSONA NEGAVA O RECADO QUE ELA MESMA ENSINA —
 * 01/12/2026, visto em PRODUCAO no primeiro teste depois do deploy.
 *
 * Ele escreveu, pela Anastasia:
 *
 *   "envia uma mensagem para a ALINE LOBATO: Feliz Natal!!!"
 *
 * e ela recusou:
 *
 *   "Esse canal e so da administracao, Lucas — eu nao envio mensagem para
 *    vendedora como se fosse voce."
 *
 * ...para so entao se lembrar do recado e oferecer. Uma viagem inteira
 * desperdicada numa frase que nao tinha ambiguidade nenhuma.
 *
 * DUAS CAUSAS, as duas minhas.
 *
 * A primeira: o ultimo paragrafo da `ANASTASIA_GESTAO_SYSTEM` — *"Nao
 * conversa com clientes nem com vendedoras — este canal e so da
 * administracao"* — e ANTERIOR ao recado. Em 30/11 eu acrescentei a secao do
 * recado, que diz exatamente o contrario, e nao toquei no fechamento. Duas
 * instrucoes minhas se contradizendo no mesmo prompt, e o modelo resolveu
 * pela mais categorica.
 *
 * A segunda: todos os exemplos do recado estao no PLURAL — "avisa as
 * meninas", "manda um recado para as vendedoras", "comunica o recesso".
 * Recado para UMA pessoa nao se parecia com recado.
 *
 * A casa ja sabia a forma do conserto desde o "gera um pdf" de 23/10: a
 * fronteira tem de estar escrita NOS DOIS lados, persona e ferramenta.
 * ============================================================================
 */
describe('o fechamento da persona da gestão e o recado para UMA pessoa', () => {
  const personas = fs.readFileSync(
    path.join(__dirname, '../../application/personas.ts'),
    'utf8',
  );
  const arquivo = fs.readFileSync(
    path.join(__dirname, 'anthropic.client.ts'),
    'utf8',
  );

  /** Só o texto da persona da gestão — o "O que você não faz:" existe em três. */
  const daGestao = personas.slice(personas.indexOf('ANASTASIA_GESTAO_SYSTEM'));

  const fechamento = daGestao.slice(daGestao.indexOf('O que você não faz:'));

  it('o fechamento não nega, sem ressalva, o que a própria persona ensina', () => {
    // Ele PODE continuar dizendo que ela não conversa com vendedora — desde
    // que diga, ali mesmo, qual é a exceção. Quem lê o parágrafo sozinho é o
    // modelo, e foi lendo esse parágrafo sozinho que ele recusou.
    expect(fechamento).toMatch(/recado/i);
    expect(fechamento).toMatch(/Helena/);
  });

  it('a persona reivindica o recado para UMA vendedora', () => {
    // LE O PROMPT RENDERIZADO, e nao o arquivo — 04/12/2026. Naquele dia o
    // corpo desta secao saiu para `RECADO_PARA_AS_VENDEDORAS`, porque passou
    // a ser colado em tres canais, e no ARQUIVO sobrou a interpolacao. O que
    // importa aqui e o que o modelo recebe, que e isto.
    const doRecado = ANASTASIA_GESTAO_SYSTEM.slice(
      ANASTASIA_GESTAO_SYSTEM.indexOf(
        'Sobre mandar um recado para as vendedoras:',
      ),
    );
    const secao = doRecado.slice(0, doRecado.indexOf('\n\nSegurança:'));

    expect(secao.toLowerCase()).toContain('manda uma mensagem para a');
  });

  it('e a descrição do preparar_aviso também', () => {
    const i = arquivo.indexOf("name: 'preparar_aviso',");
    const d = arquivo.slice(i, arquivo.indexOf('input_schema', i)).toLowerCase();

    expect(d).toContain('manda uma mensagem para a');
  });
});

/**
 * ============================================================================
 * A FRASE DO LEMBRETE NA HELENA NAO FALA MAIS EM ACUMULAR GESTAO —
 * 01/12/2026, migracao 79.
 *
 * Ate 30/11 o lembrete so existia para quem tinha login de painel, e a frase
 * dizia "porque ela acumula a gestao de vendas". Com a 79 toda vendedora tem
 * a ferramenta, e a frase passaria a explicar errado para a maioria.
 *
 * O MECANISMO DE COLAR A FRASE NAO MUDOU, e e ele que este teste protege de
 * verdade: ela e anexada perguntando pelo HANDLER, nunca pelo papel. E o que
 * garante que a promessa e a ferramenta nunca se separem.
 * ============================================================================
 */
describe('a frase do lembrete na Helena', () => {
  const personas = fs.readFileSync(
    path.join(__dirname, '../../application/personas.ts'),
    'utf8',
  );
  const usoInterno = fs.readFileSync(
    path.join(
      __dirname,
      '../../../atendimentos/application/use-cases/processar-mensagem-interna.use-case.ts',
    ),
    'utf8',
  );

  const extra = personas.slice(
    personas.indexOf('export const ELENA_LEMBRETE_EXTRA'),
  );
  const corpo = extra.slice(0, extra.indexOf('`;'));

  it('não explica o lembrete por acumular gestão', () => {
    expect(corpo).not.toContain('acumula a gestão de vendas');
  });

  it('e continua prometendo que quem avisa é ela', () => {
    expect(corpo).toContain('LEMBRETE toca UMA vez');
    expect(corpo).toContain('Nunca mande usar o despertador do celular');
  });

  /* A FRONTEIRA DE VERDADE: a frase é colada perguntando pelo HANDLER. Se um
   * dia alguém trocar isso por um teste de papel, a promessa passa a poder
   * existir sem a ferramenta — e é esse o defeito caro. */
  it('é colada perguntando pelo handler, e não pelo papel', () => {
    expect(usoInterno).toContain("'guardarLembrete' in deLembrete");
    expect(usoInterno).toContain('ELENA_LEMBRETE_EXTRA');
  });
});
