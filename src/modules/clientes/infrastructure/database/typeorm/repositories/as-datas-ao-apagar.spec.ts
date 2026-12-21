import { ClienteEventoRepository } from './cliente-evento.repository';

/**
 * AS DATAS DO CLIENTE AO APAGAR — 21/12/2026.
 *
 * ==========================================================================
 * Irmao do `as-datas-na-gravacao.spec.ts`, e pelo mesmo metodo: dubles
 * capturam o FILTRO que sai daqui, sem banco.
 *
 * O QUE SE OLHA AQUI E O `where`. Um delete sem filtro, ou com filtro
 * incompleto, nao quebra nem avisa — ele apaga certo nos testes com um
 * cliente so e apaga a base inteira em producao. Por isso cada teste afirma
 * o filtro COMPLETO, e nao apenas que o delete foi chamado.
 * ==========================================================================
 */
describe('as datas do cliente ao apagar', () => {
  const CLIENTE = '9ee6f101-0000-4000-8000-000000000001';
  /** O uuid DA LINHA, que o GET devolveu e o DELETE recebe de volta. */
  const LINHA = '7f1c0a3e-0000-4000-8000-000000000001';

  let apagou: Record<string, unknown>[];
  let repo: ClienteEventoRepository;
  let linhasAfetadas: number;
  let linhasEncontradas: Record<string, unknown>[];

  beforeEach(() => {
    apagou = [];
    linhasAfetadas = 1;
    linhasEncontradas = [];

    const ormRepo = {
      delete: jest.fn(async (where: Record<string, unknown>) => {
        apagou.push(where);
        return { affected: linhasAfetadas };
      }),
      create: jest.fn(),
      save: jest.fn(),
      find: jest.fn(async () => linhasEncontradas),
    };

    repo = new ClienteEventoRepository(ormRepo as never, {} as never);
  });

  describe('a colecao inteira', () => {
    it('apaga filtrando PELO CLIENTE', async () => {
      await repo.apagarDoCliente(CLIENTE);

      expect(apagou).toEqual([{ clienteId: CLIENTE }]);
    });

    /*
     * O FILTRO NAO PODE SER VAZIO. Este e o teste que existe para o dia em
     * que alguem "simplificar" o delete: `{}` apagaria as datas de todos os
     * 1.096 clientes sem um erro sequer.
     */
    it('nunca manda filtro vazio', async () => {
      await repo.apagarDoCliente(CLIENTE);

      expect(Object.keys(apagou[0])).toContain('clienteId');
      expect(Object.keys(apagou[0]).length).toBeGreaterThan(0);
    });
  });

  /*
   * O ID TEM DE VIR NA LEITURA, e e o repositorio de VERDADE que precisa
   * prova-lo: o teste do caso de uso afirma isso sobre um duble, que devolve
   * o que mandaram ele devolver. Aqui o que se olha e o `toDomain`.
   *
   * Sem o id na leitura o DELETE de uma data fica inalcancavel — ninguem tem
   * como nomear a linha que quer tirar.
   */
  describe('a leitura', () => {
    it('devolve o uuid da linha junto com a data', async () => {
      linhasEncontradas = [
        {
          id: LINHA,
          tipoIdErp: '9000000042',
          tipoCodigoErp: 'CASAMENTO',
          data: '2010-09-02',
          ativo: true,
        },
      ];

      const [lida] = await repo.listarDoCliente(CLIENTE);

      expect(lida.id).toBe(LINHA);
      expect(lida.data).toBe('2010-09-02');
    });
  });

  describe('uma data so', () => {
    it('apaga filtrando pelo cliente E pelo id da linha', async () => {
      await repo.apagarUm(CLIENTE, LINHA);

      expect(apagou).toEqual([{ clienteId: CLIENTE, id: LINHA }]);
    });

    /*
     * O CLIENTE TEM DE ESTAR NO FILTRO. O uuid da linha ja seria unico, mas
     * sem o cliente um id adivinhado apagaria data de OUTRA pessoa — e a
     * rota promete apagar uma data DAQUELE cliente.
     */
    it('o filtro de uma data carrega o cliente junto', async () => {
      await repo.apagarUm(CLIENTE, LINHA);

      expect(apagou[0]).toHaveProperty('clienteId', CLIENTE);
    });

    it('diz que apagou quando saiu linha', async () => {
      linhasAfetadas = 1;

      await expect(repo.apagarUm(CLIENTE, LINHA)).resolves.toBe(true);
    });

    /* E o que vira 404 la em cima, em vez de um 204 mentiroso. */
    it('diz que NAO apagou quando nao saiu linha', async () => {
      linhasAfetadas = 0;

      await expect(repo.apagarUm(CLIENTE, LINHA)).resolves.toBe(false);
    });

    /* Driver que nao informa `affected` nao pode virar 404 falso. */
    it('affected indefinido conta como apagou', async () => {
      linhasAfetadas = undefined as never;

      await expect(repo.apagarUm(CLIENTE, LINHA)).resolves.toBe(true);
    });
  });
});
