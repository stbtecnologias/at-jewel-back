import { ClienteEventoRepository } from './cliente-evento.repository';

/**
 * AS DATAS DO CLIENTE NA GRAVACAO — RF20.
 *
 * ==========================================================================
 * O QUE ESTE SPEC OLHA: o que o repositorio ENTREGA AO ORM.
 *
 * Mesmo desenho do `o-desconto-na-gravacao.spec.ts`: dubles capturam o que
 * sai daqui, sem banco. O que importa e a FORMA do que e gravado, porque e
 * nela que os defeitos de data moram.
 * ==========================================================================
 *
 * E a substituicao acontece numa TRANSACAO: apagar as antigas e gravar as
 * novas tem de ser uma coisa so. Meia substituicao deixaria o cliente sem as
 * antigas e sem as novas, e ninguem perceberia ate chegar o aniversario.
 */
describe('as datas do cliente na gravacao', () => {
  const CLIENTE = '9ee6f101-0000-4000-8000-000000000001';

  let apagou: { clienteId: string }[];
  let gravou: Record<string, unknown>[];
  let dentroDaTransacao: boolean;
  let repo: ClienteEventoRepository;

  beforeEach(() => {
    apagou = [];
    gravou = [];
    dentroDaTransacao = false;

    const ormRepo = {
      delete: jest.fn(async (where: { clienteId: string }) => {
        apagou.push(where);
        return { affected: 1 };
      }),
      create: jest.fn((linhas: Record<string, unknown>[]) => linhas),
      save: jest.fn(async (linhas: Record<string, unknown>[]) => {
        if (!dentroDaTransacao) throw new Error('gravou FORA da transacao');
        gravou.push(...linhas);
        return linhas;
      }),
      find: jest.fn(async () => []),
    };

    const dataSource = {
      transaction: jest.fn(
        async (fn: (m: unknown) => Promise<unknown>) => {
          dentroDaTransacao = true;
          try {
            return await fn({ getRepository: () => ormRepo });
          } finally {
            dentroDaTransacao = false;
          }
        },
      ),
    };

    repo = new ClienteEventoRepository(
      ormRepo as never,
      dataSource as never,
    );
  });

  /* A DATA E PURA: sem hora, sem fuso. 14 de marco em qualquer lugar. */
  it('grava a data como dia, sem hora', async () => {
    await repo.substituir(CLIENTE, [
      {
        tipoIdErp: '9000000041',
        tipoCodigoErp: 'ANIVER',
        data: '1985-03-14',
        ativo: true,
      },
    ]);

    expect(gravou).toHaveLength(1);
    expect(gravou[0].data).toBe('1985-03-14');
  });

  it('apaga as antigas do cliente antes de gravar as novas', async () => {
    await repo.substituir(CLIENTE, [
      {
        tipoIdErp: '9000000041',
        tipoCodigoErp: null,
        data: '1985-03-14',
        ativo: true,
      },
    ]);

    expect(apagou).toEqual([{ clienteId: CLIENTE }]);
  });

  /* ESTE E O TESTE DA TRANSACAO: o duble estoura se gravar fora dela. */
  it('apaga e grava dentro da MESMA transacao', async () => {
    await expect(
      repo.substituir(CLIENTE, [
        {
          tipoIdErp: '9000000041',
          tipoCodigoErp: null,
          data: '2010-09-02',
          ativo: true,
        },
      ]),
    ).resolves.toBeDefined();
  });

  /* LISTA VAZIA LIMPA: apaga e nao grava nada. Sem save de array vazio. */
  it('lista vazia apaga e nao grava', async () => {
    await repo.substituir(CLIENTE, []);

    expect(apagou).toEqual([{ clienteId: CLIENTE }]);
    expect(gravou).toHaveLength(0);
  });
});
