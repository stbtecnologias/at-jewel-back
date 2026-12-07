import { FotosDeProdutoService } from './fotos-de-produto.service';

/** O armazenamento nao participa destes testes: aqui a foto vem da Conexa. */
const ARMAZENAMENTO_MUDO = { ler: jest.fn().mockResolvedValue(null) } as never;

/**
 * ==========================================================================
 * A URL EXISTE; A FOTO, QUASE NUNCA — medido em 07/10/2026.
 *
 * Baixei as 546 peças com saldo, uma a uma, direto da Conexa:
 *
 *              tem foto   404   sem URL
 *   JEWEL          55     192      73     (17%)
 *   HOME          138      44      28     (66%)
 *   total         196     245     105     (36%)
 *
 * Por isso o 404 aqui é CAMINHO FELIZ, e não exceção: é o caso comum. Nada
 * neste serviço pode lançar, porque a resposta da agente não depende da foto.
 *
 * E o 404 da Conexa vem com PÁGINA HTML. Confiar só no status, ou só no
 * tipo, mandaria 4.900 bytes de HTML para o WhatsApp como se fossem imagem.
 * ==========================================================================
 */

type Resposta = { ok: boolean; status: number; tipo: string; corpo: string };

function conexaQueResponde(mapa: Record<string, Resposta>) {
  return jest.fn(async (url: string) => {
    const r = mapa[url];
    if (!r) throw new Error('fetch failed');
    return {
      ok: r.ok,
      status: r.status,
      headers: { get: (h: string) => (h === 'content-type' ? r.tipo : null) },
      arrayBuffer: async () => Buffer.from(r.corpo),
    } as never;
  });
}

const imagem = (corpo = 'PNGPNGPNG'): Resposta => ({
  ok: true,
  status: 200,
  tipo: 'image/png',
  corpo,
});

const naoAchou: Resposta = {
  ok: false,
  status: 404,
  tipo: 'text/html; charset=utf-8',
  corpo: '<!DOCTYPE html><html>404</html>',
};

describe('FotosDeProdutoService', () => {
  let servico: FotosDeProdutoService;
  const original = global.fetch;

  beforeEach(() => {
    servico = new FotosDeProdutoService(ARMAZENAMENTO_MUDO);
  });

  afterEach(() => {
    global.fetch = original;
  });

  const pedido = (codigo: string, url: string | null = `http://conexa/${codigo}.png`) => ({
    codigo,
    url,
    legenda: `Peça ${codigo}`,
  });

  it('traz a foto que existe', async () => {
    global.fetch = conexaQueResponde({ 'http://conexa/AN22083.png': imagem() });

    const r = await servico.buscar([pedido('AN22083')]);

    expect(r.fotos).toHaveLength(1);
    expect(r.fotos[0].codigo).toBe('AN22083');
    expect(r.fotos[0].mime).toBe('image/png');
    expect(r.tinhamUrl).toBe(1);
  });

  /* ESTE É O TESTE. O resto é contorno. */
  it('o 404 com página HTML não vira imagem', async () => {
    global.fetch = conexaQueResponde({ 'http://conexa/PI25065.png': naoAchou });

    const r = await servico.buscar([pedido('PI25065')]);

    expect(r.fotos).toHaveLength(0);
    // E não lançou: a resposta da agente sai com texto, sem foto.
  });

  /**
   * Um 200 com HTML também acontece quando um proxy se mete no caminho. O
   * tipo manda tanto quanto o status.
   */
  it('200 com HTML também não vira imagem', async () => {
    global.fetch = conexaQueResponde({
      'http://conexa/X1.png': { ok: true, status: 200, tipo: 'text/html', corpo: '<html>' },
    });

    const r = await servico.buscar([pedido('X1')]);

    expect(r.fotos).toHaveLength(0);
  });

  it('peça sem URL nem é procurada', async () => {
    const fetchFalso = conexaQueResponde({});
    global.fetch = fetchFalso;

    const r = await servico.buscar([pedido('CO26307', null)]);

    expect(fetchFalso).not.toHaveBeenCalled();
    expect(r.tinhamUrl).toBe(0);
  });

  it('rede caída não derruba a resposta', async () => {
    global.fetch = jest.fn(async () => {
      throw new Error('ECONNREFUSED');
    }) as never;

    const r = await servico.buscar([pedido('AN1'), pedido('AN2')]);

    expect(r.fotos).toHaveLength(0);
  });

  /**
   * ATÉ 04/12 ERAM CINCO, e este teste guardava o corte. Hoje o teto é 50 e
   * oito peças passam inteiras — o que ele guarda agora é que `cortadas`
   * fica em ZERO quando nada foi cortado, porque é desse número que o texto
   * decide se alguma peça precisa voltar para a lista.
   */
  it('abaixo do teto nao corta, e `cortadas` fica em zero', async () => {
    const mapa: Record<string, Resposta> = {};
    const pedidos = [];
    for (let i = 1; i <= 8; i += 1) {
      mapa[`http://conexa/P${i}.png`] = imagem();
      pedidos.push(pedido(`P${i}`));
    }
    global.fetch = conexaQueResponde(mapa);

    const r = await servico.buscar(pedidos);

    expect(r.fotos).toHaveLength(8);
    expect(r.cortadas).toBe(0);
    expect(r.tinhamUrl).toBe(8);
  });

  /**
   * As fotos são baixadas em paralelo, então chegam fora de ordem. A legenda
   * tem de casar com a ordem do texto que a agente acabou de escrever.
   */
  it('devolve na ordem da lista, não na ordem de chegada', async () => {
    global.fetch = conexaQueResponde({
      'http://conexa/A.png': imagem('a'),
      'http://conexa/B.png': imagem('b'),
      'http://conexa/C.png': imagem('c'),
    });

    const r = await servico.buscar([pedido('A'), pedido('B'), pedido('C')]);

    expect(r.fotos.map((f) => f.codigo)).toEqual(['A', 'B', 'C']);
  });

  it('a legenda da peça acompanha a foto', async () => {
    global.fetch = conexaQueResponde({ 'http://conexa/AN1.png': imagem() });

    const r = await servico.buscar([pedido('AN1')]);

    expect(r.fotos[0].legenda).toBe('Peça AN1');
  });
});

/**
 * ==========================================================================
 * "MONTA UMA TABELA ATÉ 50 MIL, AS QUE TIVEREM FOTOS" — 07/10/2026.
 *
 * A agente respondeu com as dez primeiras POR PREÇO e avisou que nenhuma
 * tinha foto. Fez o que dava: a existência da foto não está no banco.
 *
 * Confere por `HEAD`, e é isso que torna o filtro possível — o servidor
 * responde status e tipo sem mandar a imagem. Medido: das 200 joias com
 * saldo até 50 mil, 169 têm URL e **41 têm foto**; conferir as 169 leva
 * 4,3s, contra os 26 MB que o GET traria.
 * ==========================================================================
 */
describe('FotosDeProdutoService — quais têm foto', () => {
  let servico: FotosDeProdutoService;
  const original = global.fetch;

  beforeEach(() => {
    servico = new FotosDeProdutoService(ARMAZENAMENTO_MUDO);
  });

  afterEach(() => {
    global.fetch = original;
  });

  const pedido = (codigo: string, url: string | null = `http://conexa/${codigo}.png`) => ({
    codigo,
    url,
    legenda: codigo,
  });

  /* ESTE É O TESTE. O resto é contorno. */
  it('separa quem tem foto de quem só tem URL', async () => {
    global.fetch = conexaQueResponde({
      'http://conexa/TEM.png': imagem(),
      'http://conexa/NAO.png': naoAchou,
    });

    const r = await servico.quaisTemFoto([
      pedido('TEM'),
      pedido('NAO'),
      pedido('SEM_URL', null),
    ]);

    expect(r.comFoto.map((p) => p.codigo)).toEqual(['TEM']);
    expect(r.conferidas).toBe(2);
  });

  it('confere pelo cabeçalho, sem baixar a imagem', async () => {
    const fetchFalso = conexaQueResponde({ 'http://conexa/A.png': imagem() });
    global.fetch = fetchFalso;

    await servico.quaisTemFoto([pedido('A')]);

    expect(fetchFalso).toHaveBeenCalledWith(
      'http://conexa/A.png',
      expect.objectContaining({ method: 'HEAD' }),
    );
  });

  /**
   * Foto nova é cadastro, não é evento de minuto. Sem memória, cada "me traz
   * a continuação" conferiria as mesmas 169 URLs de novo — medido: 3,9s na
   * primeira pergunta, 0,5s na segunda.
   */
  it('lembra o que a Conexa já respondeu', async () => {
    const fetchFalso = conexaQueResponde({ 'http://conexa/A.png': imagem() });
    global.fetch = fetchFalso;

    await servico.quaisTemFoto([pedido('A')]);
    await servico.quaisTemFoto([pedido('A')]);

    expect(fetchFalso).toHaveBeenCalledTimes(1);
  });

  /** Rede caída não pode virar "essa peça não tem foto" para sempre. */
  it('erro de rede não entra na memória', async () => {
    let tentativas = 0;
    global.fetch = jest.fn(async () => {
      tentativas += 1;
      throw new Error('ECONNRESET');
    }) as never;

    await servico.quaisTemFoto([pedido('A')]);
    await servico.quaisTemFoto([pedido('A')]);

    expect(tentativas).toBe(2);
  });

  it('a ordem da lista é a ordem do preço, não a de quem respondeu antes', async () => {
    global.fetch = conexaQueResponde({
      'http://conexa/A.png': imagem(),
      'http://conexa/B.png': naoAchou,
      'http://conexa/C.png': imagem(),
    });

    const r = await servico.quaisTemFoto([pedido('A'), pedido('B'), pedido('C')]);

    expect(r.comFoto.map((p) => p.codigo)).toEqual(['A', 'C']);
  });
});

/**
 * ==========================================================================
 * "COLOCA 50 COM FOTOS DA LISTA QUE TIVER" — Lucas, 04/12/2026.
 *
 * A história tem dois capítulos. Em 07/10 ele perguntou *"pq as 5
 * primeiras?"* e o teto passou a depender do pedido: cinco numa busca comum,
 * dez quando ela filtrava por foto. Os dois números nasceram da mesma
 * premissa — a foto ILUSTRA uma lista de texto.
 *
 * Em 04/12 a premissa caiu: para as peças que têm foto, a foto É a lista. Um
 * teto só, 50, e o que passa dele volta para o texto pelo `cortadas`.
 * ==========================================================================
 */
describe('FotosDeProdutoService — quantas imagens vão', () => {
  let servico: FotosDeProdutoService;
  const original = global.fetch;

  beforeEach(() => {
    servico = new FotosDeProdutoService(ARMAZENAMENTO_MUDO);
    const mapa: Record<string, Resposta> = {};
    for (let i = 1; i <= 12; i += 1) mapa[`http://conexa/P${i}.png`] = imagem();
    global.fetch = conexaQueResponde(mapa);
  });

  afterEach(() => {
    global.fetch = original;
  });

  const doze = Array.from({ length: 12 }, (_, i) => ({
    codigo: `P${i + 1}`,
    url: `http://conexa/P${i + 1}.png`,
    legenda: `Peça ${i + 1}`,
  }));

  /**
   * ======================================================================
   * CINCO E DEZ VIRARAM CINQUENTA — 04/12/2026, decisao dele.
   *
   * Os dois tetos de 07/10 existiam porque a foto era ILUSTRACAO de uma
   * lista de texto: dez imagens de 156 KB para quem so queria a tabela era
   * enxurrada. Desde 04/12 a foto nao ilustra a lista — ELA E A LISTA, para
   * as pecas que tem: *"coloca 50 com fotos da lista que tiver"*.
   *
   * E o que passa do teto NAO SOME: volta para a lista de texto. Quem
   * chama le `cortadas` e as devolve — ver os handlers das duas agentes.
   * ======================================================================
   */
  it('abaixo do teto, vem todas', async () => {
    const r = await servico.buscar(doze);

    expect(r.fotos).toHaveLength(12);
    expect(r.cortadas).toBe(0);
  });

  /* ESTE E O TESTE. O resto e contorno. */
  it('o teto e 50, e o que passa volta em `cortadas`', async () => {
    const mapa: Record<string, Resposta> = {};
    const sessenta = [];
    for (let i = 1; i <= 60; i += 1) {
      mapa[`http://conexa/P${i}.png`] = imagem();
      sessenta.push({
        codigo: `P${i}`,
        url: `http://conexa/P${i}.png`,
        legenda: `Peça ${i}`,
      });
    }
    global.fetch = conexaQueResponde(mapa);

    const r = await servico.buscar(sessenta);

    expect(r.fotos).toHaveLength(50);
    expect(r.cortadas).toBe(10);
  });
});
