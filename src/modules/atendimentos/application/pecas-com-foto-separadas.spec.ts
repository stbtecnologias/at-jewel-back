import { ConsultarProdutosVendedoraUseCase } from './use-cases/consultar-produtos-vendedora.use-case';
import { FerramentasVendedoraService } from './ferramentas-vendedora.service';
import { TETO_DE_LISTA } from '../../../shared/limites/teto-de-lista';

/**
 * ==========================================================================
 * A FOTO DEIXOU DE ILUSTRAR A LISTA — 04/12/2026, pedido dele.
 *
 * *"todo produto que for solicitado vai ser dividido assim: produtos sem
 * fotos — aí vem a listagem que vem hoje — e depois a listagem com fotos.
 * Mas as que têm foto vêm da seguinte forma: foto e a legenda com
 * referência, descrição e valor."*
 *
 * O que muda de concepção: até aqui a foto era um anexo das primeiras peças
 * da PÁGINA, com teto de cinco. Agora ela é a forma de apresentar a peça, e
 * quem decide quem vai como imagem é a LISTA INTEIRA — não a página.
 * ==========================================================================
 */

/** Uma peça do banco, no formato que o repositório devolve. */
const PECA = (i: number) => ({
  id: 'p-' + i,
  descricaoEtiqueta: 'Anel esmeralda ' + i,
  categoria: 'JOIA',
  familia: 'ANEL',
  codigoErp: 'AN' + i,
  valorVenda: 100000 + i,
  estoqueAtual: 1,
  fotoArquivoId: null,
  fotoUrl: `http://conexa/AN${i}.png`,
});

/** O repositório: a página tem dez, a lista inteira tem 28. */
function listarCom(total: number) {
  const todas = Array.from({ length: total }, (_, i) => PECA(i + 1));
  return {
    execute: jest.fn(async (f: { limit?: number; deslocamento?: number }) =>
      f.limit === TETO_DE_LISTA
        ? todas
        : todas.slice(
            f.deslocamento ?? 0,
            (f.deslocamento ?? 0) + (f.limit ?? 10),
          ),
    ),
    contar: jest.fn(async () => total),
  };
}

const SEM_GALERIA = { listar: jest.fn().mockResolvedValue([]) } as never;

describe('quem vai como foto sai da lista inteira', () => {
  /* ESTE É O TESTE. O resto é contorno. */
  it('as 28 são conferidas, e não as dez da página', async () => {
    const fotos = {
      buscar: jest.fn().mockResolvedValue({
        fotos: [],
        tinhamUrl: 0,
        cortadas: 0,
      }),
    };
    const uc = new ConsultarProdutosVendedoraUseCase(
      listarCom(28) as never,
      fotos as never,
      SEM_GALERIA,
    );

    await uc.execute('esmeralda');

    const pedidos = fotos.buscar.mock.calls[0][0] as { codigo: string }[];
    expect(pedidos).toHaveLength(28);
    expect(pedidos[27].codigo).toBe('AN28');
  });

  it('na segunda página também: a conferência não anda com a janela', async () => {
    const fotos = {
      buscar: jest.fn().mockResolvedValue({
        fotos: [],
        tinhamUrl: 0,
        cortadas: 0,
      }),
    };
    const uc = new ConsultarProdutosVendedoraUseCase(
      listarCom(28) as never,
      fotos as never,
      SEM_GALERIA,
    );

    await uc.execute('esmeralda', { aPartirDe: 10 });

    const pedidos = fotos.buscar.mock.calls[0][0] as { codigo: string }[];
    expect(pedidos[0].codigo).toBe('AN1');
    expect(pedidos).toHaveLength(28);
  });
});

describe('o filtro "so as que tem foto" tambem confere a lista inteira', () => {
  it('28 confirmadas: as 28 vao para o download, e nao as dez da pagina', async () => {
    const todas = Array.from({ length: 28 }, (_, i) => PECA(i + 1));
    const fotos = {
      quaisTemFoto: jest.fn(async (p: { codigo: string }[]) => ({
        comFoto: p,
        cortadas: 0,
      })),
      buscar: jest.fn().mockResolvedValue({
        fotos: [],
        tinhamUrl: 0,
        cortadas: 0,
      }),
    };
    const uc = new ConsultarProdutosVendedoraUseCase(
      {
        execute: jest.fn(async () => todas),
        contar: jest.fn(async () => 28),
      } as never,
      fotos as never,
      SEM_GALERIA,
    );

    const r = await uc.execute('esmeralda', { soComFoto: true });

    // A PAGINA continua com dez — o que muda e quem vira imagem.
    expect(r.produtos).toHaveLength(10);
    const pedidos = fotos.buscar.mock.calls[0][0] as { codigo: string }[];
    expect(pedidos).toHaveLength(28);
    expect(pedidos[27].codigo).toBe('AN28');
  });
});

/* ========================================================================
 * A MARCA NA TABELA: quem virou imagem sai da lista de texto.
 *
 * Quem marca é quem BAIXOU a foto — e não quem tinha URL. Peça cortada pelo
 * teto de 50, ou que a Conexa não respondeu, fica na lista: peça que não sai
 * nem como linha nem como imagem é o que este desenho não pode produzir.
 * ====================================================================== */

/** Uma linha do caso de uso, no formato que o handler recebe. */
const LINHA = (i: number) => ({
  descricao: 'Anel esmeralda ' + i,
  categoria: 'JOIA',
  familia: 'ANEL',
  codigo: 'AN' + i,
  precoVenda: 100000 + i,
  disponivel: true,
  fotoChave: null,
  fotoUrl: `http://conexa/AN${i}.png`,
});

/** O caso de uso, com o recorte inteiro e as fotos que desceram. */
function produtosQueDevolvem(quantas: number, comFoto: number[]) {
  const paraTabela = Array.from({ length: quantas }, (_, i) => LINHA(i + 1));
  return {
    execute: jest.fn(async () => ({
      produtos: paraTabela.slice(0, 10),
      paraTabela,
      total: quantas,
      semEstoque: 0,
      incluiuSemEstoque: false,
      categoria: undefined,
      foraDaCategoria: 0,
      faixa: {},
      pulados: 0,
      tinhamFoto: comFoto.length,
      fotos: comFoto.map((i) => ({
        codigo: 'AN' + i,
        legenda: 'Anel esmeralda ' + i,
        conteudo: Buffer.from('x'),
        mime: 'image/png',
      })),
    })),
  };
}

function helenaCom(produtos: unknown) {
  const relatorio = { guardar: jest.fn(), pegar: jest.fn() };
  const servico = new FerramentasVendedoraService(
    { execute: jest.fn() } as never,
    { vendas: jest.fn(), metas: jest.fn() } as never,
    produtos as never,
    {} as never,
    { execute: jest.fn() } as never,
    { execute: jest.fn() } as never,
    { resumo: jest.fn(), listar: jest.fn() } as never,
    { listarPorVendedora: jest.fn().mockResolvedValue([]) } as never,
    { execute: jest.fn() } as never,
    { pecasPorFaixa: jest.fn() } as never,
    relatorio as never,
    { montar: jest.fn() } as never,
    // A agenda: remarcar e cancelar compromisso.
    { handlers: () => ({}) } as never,
  );
  const ferramentas = servico.montar({
    vendedoraId: 'vd-1',
    codigoErp: 'SEED-VD01',
    chaveDaConversa: 'vendedora:vd-1',
  });
  return { ferramentas, relatorio };
}

describe('a tabela diz quem vai como foto', () => {
  /* ESTE É O TESTE. */
  it('as 12 que desceram entram em foraDaLista; as 28 ficam na tabela', async () => {
    const doze = Array.from({ length: 12 }, (_, i) => i + 1);
    const { ferramentas, relatorio } = helenaCom(produtosQueDevolvem(28, doze));

    await ferramentas.consultarProdutos({ busca: 'esmeralda' });

    const tabela = relatorio.guardar.mock.calls[0][1] as {
      linhas: unknown[];
      foraDaLista?: number[];
    };
    expect(tabela.linhas).toHaveLength(28);
    expect(tabela.foraDaLista).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it('a que passou do teto de fotos NAO e marcada — ela fica na lista', async () => {
    // 60 peças com URL, só 50 desceram: as dez últimas continuam texto.
    const cinquenta = Array.from({ length: 50 }, (_, i) => i + 1);
    const { ferramentas, relatorio } = helenaCom(
      produtosQueDevolvem(60, cinquenta),
    );

    await ferramentas.consultarProdutos({ busca: 'esmeralda' });

    const tabela = relatorio.guardar.mock.calls[0][1] as {
      foraDaLista?: number[];
    };
    expect(tabela.foraDaLista).toHaveLength(50);
    expect(tabela.foraDaLista).not.toContain(50);
    expect(tabela.foraDaLista).not.toContain(59);
  });

  it('a lista guardada e marcada como NAO mostrada na conversa', async () => {
    const { ferramentas, relatorio } = helenaCom(produtosQueDevolvem(28, []));

    await ferramentas.consultarProdutos({ busca: 'esmeralda' });

    expect(relatorio.guardar.mock.calls[0][2]).toEqual({
      listaNaoAparece: true,
    });
  });
});
