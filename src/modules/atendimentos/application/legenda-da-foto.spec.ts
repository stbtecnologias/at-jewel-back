import { legendaDaPeca } from './pecas-com-foto';
import { FerramentasGestaoService } from './ferramentas-gestao.service';
import { ConsultarProdutosVendedoraUseCase } from './use-cases/consultar-produtos-vendedora.use-case';

/**
 * ==========================================================================
 * A LEGENDA DA FOTO — 04/12/2026, pedido dele.
 *
 * *"Mas as que têm foto vêm da seguinte forma: foto e a legenda com
 * referência, descrição e valor."*
 *
 * Três coisas, nesta ordem, porque é nela que a vendedora lê: a REFERÊNCIA é
 * o que ela digita no ERP e repassa ao cliente, a descrição diz o que é, e o
 * valor é o que ela vai falar. Antes de hoje a legenda era
 * `descrição — código`, sem valor nenhum — o preço só existia na linha de
 * texto, que a foto não acompanha.
 *
 * E O VALOR SAI COM CENTAVO, pela decisão de 27/10: *"se a função moeda()
 * está arredondando, tem que ajustar antes de mostrar na tela do Whats ou PDF
 * para o cliente"*.
 *
 * UM LUGAR SÓ, para os dois canais. A Helena e a Anastasia montavam a legenda
 * cada uma no seu handler, com a mesma ordem escrita duas vezes — e regra de
 * apresentação escrita duas vezes diverge na primeira mudança.
 * ==========================================================================
 */

/**
 * O "R$" VEM COLADO AO NÚMERO COM ESPAÇO INQUEBRÁVEL (U+00A0) — é o que o
 * `toLocaleString('pt-BR')` produz, e por isso os esperados abaixo o
 * escrevem como `R$ `. Com espaço comum o teste compara duas coisas
 * que se desenham igual e não são.
 */
describe('legendaDaPeca', () => {
  /* ESTE É O TESTE. */
  it('é `CÓDIGO · descrição · R$ valor`', () => {
    expect(
      legendaDaPeca({
        codigo: 'AN24084',
        descricao: 'ANEL ESMERALDA 18K',
        valor: 12345.67,
      }),
    ).toBe('AN24084 · ANEL ESMERALDA 18K · R$ 12.345,67');
  });

  it('o valor redondo também sai com centavo', () => {
    expect(
      legendaDaPeca({ codigo: 'AN1', descricao: 'ANEL', valor: 1000 }),
    ).toBe('AN1 · ANEL · R$ 1.000,00');
  });

  it('peça sem código não deixa a legenda começar com separador', () => {
    expect(legendaDaPeca({ descricao: 'ANEL', valor: 1000 })).toBe(
      'ANEL · R$ 1.000,00',
    );
    expect(
      legendaDaPeca({ codigo: '  ', descricao: 'ANEL', valor: 1000 }),
    ).toBe('ANEL · R$ 1.000,00');
  });

  it('valor zerado não entra — peça sem preço não ganha `R$ 0,00`', () => {
    expect(legendaDaPeca({ codigo: 'AN1', descricao: 'ANEL', valor: 0 })).toBe(
      'AN1 · ANEL',
    );
  });

  it('sem descrição, sobram as duas pontas e nenhum separador solto', () => {
    expect(legendaDaPeca({ codigo: 'AN1', descricao: '', valor: 1000 })).toBe(
      'AN1 · R$ 1.000,00',
    );
  });
});

/* ======================================================================
 * E OS DOIS CANAIS USAM ESTA, e não uma cópia parecida.
 * ==================================================================== */

const PECA = {
  id: 'p-1',
  descricaoEtiqueta: 'ANEL ESMERALDA 18K',
  categoria: 'JOIA',
  familia: 'ANEL',
  codigoErp: 'AN24084',
  valorVenda: 12345.67,
  estoqueAtual: 1,
  fotoArquivoId: null,
  fotoUrl: 'http://conexa/AN24084.png',
};

const OUTRA = {
  ...PECA,
  id: 'p-2',
  codigoErp: 'AN24085',
  descricaoEtiqueta: 'ANEL SAFIRA 18K',
  valorVenda: 980,
  fotoUrl: 'http://conexa/AN24085.png',
};

const SEM_GALERIA = { listar: jest.fn().mockResolvedValue([]) } as never;

function fotosQueAnotam() {
  return {
    buscar: jest
      .fn()
      .mockResolvedValue({ fotos: [], tinhamUrl: 0, cortadas: 0 }),
    quaisTemFoto: jest.fn(async (p: { codigo: string }[]) => ({
      comFoto: p,
      cortadas: 0,
    })),
  };
}

/** Qualquer colaborador que este teste não toca. Tocar nele estoura. */
function naoParaTudo(nome: string) {
  return new Proxy(
    {},
    {
      get: () => {
        throw new Error(`o teste encostou em ${nome}, e não devia`);
      },
    },
  );
}

describe('a legenda é a mesma nos dois números', () => {
  it('Helena: a legenda da foto leva código, descrição e valor', async () => {
    const fotos = fotosQueAnotam();
    const uc = new ConsultarProdutosVendedoraUseCase(
      {
        execute: jest.fn(async () => [PECA, OUTRA]),
        contar: jest.fn(async () => 2),
      } as never,
      fotos as never,
      SEM_GALERIA,
    );

    await uc.execute('esmeralda');

    const pedidos = fotos.buscar.mock.calls[0][0] as { legenda: string }[];
    expect(pedidos[0].legenda).toBe(
      'AN24084 · ANEL ESMERALDA 18K · R$ 12.345,67',
    );
  });

  it('Anastasia: a mesma legenda, pelo mesmo caminho', async () => {
    const fotos = fotosQueAnotam();
    const deps = Array.from({ length: 32 }, (_, i) =>
      naoParaTudo(`colaborador ${i}`),
    );
    deps[9] = {
      execute: async () => [PECA, OUTRA],
      contar: async () => 2,
    } as never;
    deps[10] = fotos as never;
    deps[23] = { guardar: jest.fn(), guardarTexto: jest.fn() } as never;
    const svc = new FerramentasGestaoService(
      ...(deps as unknown as ConstructorParameters<
        typeof FerramentasGestaoService
      >),
    );

    await svc
      .montar({ chaveDaConversa: 'gestao:ad-1' })
      .gestaoProdutos({ busca: 'esmeralda' });

    const pedidos = fotos.buscar.mock.calls[0][0] as { legenda: string }[];
    expect(pedidos[0].legenda).toBe(
      'AN24084 · ANEL ESMERALDA 18K · R$ 12.345,67',
    );
  });
});
