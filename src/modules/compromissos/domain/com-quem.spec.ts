import { resolverComQuem, type BuscasParaResolver } from './com-quem';

/**
 * ===========================================================================
 * O COM QUEM — 08/12/2026.
 *
 * A ordem e cliente da carteira -> lead dela -> fornecedor -> texto livre, e
 * para na primeira que acha.
 *
 * O QUE ESTA FUNCAO NAO FAZ: escolher. Dois achados no mesmo degrau param o
 * fluxo e devolvem a lista, pela regra que o `agendar-contato-vendedora` ja
 * segue desde agosto — "agendar no cliente errado e pior do que perguntar".
 *
 * E O FILTRO DE VALIDO NAO MORA AQUI: quem monta as `buscas` e que filtra
 * fornecedor inativo e lead fechado. Os dois testes do fim provam o contrato
 * desse lado — alimentada so com registro valido, ela cai no texto livre em
 * vez de inventar vinculo.
 * ===========================================================================
 */

const nada: BuscasParaResolver = {
  clientesDaCarteira: async () => [],
  leadsDela: async () => [],
  fornecedores: async () => [],
};

describe('resolverComQuem', () => {
  it('sem termo, não é com ninguém', async () => {
    await expect(resolverComQuem(null, nada)).resolves.toEqual({
      status: 'RESOLVIDO',
      comQuem: { tipo: 'NINGUEM' },
    });

    await expect(resolverComQuem('   ', nada)).resolves.toEqual({
      status: 'RESOLVIDO',
      comQuem: { tipo: 'NINGUEM' },
    });
  });

  /* ESTE É O TESTE: a ordem, e parar na primeira. */
  it('acha o cliente da carteira dela antes de qualquer outro', async () => {
    const leads = jest.fn().mockResolvedValue([{ id: 'l1', nome: 'Rosangela' }]);
    const resultado = await resolverComQuem('Rosangela', {
      ...nada,
      clientesDaCarteira: async () => [{ id: 'cl1', nome: 'Rosangela Lima' }],
      leadsDela: leads,
    });

    expect(resultado).toEqual({
      status: 'RESOLVIDO',
      comQuem: { tipo: 'CLIENTE', id: 'cl1', nome: 'Rosangela Lima' },
    });
    // Não achou só primeiro: nem chegou a perguntar aos leads.
    expect(leads).not.toHaveBeenCalled();
  });

  it('não achando cliente, procura nos leads DELA', async () => {
    await expect(
      resolverComQuem('Marcos', {
        ...nada,
        leadsDela: async () => [{ id: 'l1', nome: 'Marcos' }],
      }),
    ).resolves.toEqual({
      status: 'RESOLVIDO',
      comQuem: { tipo: 'LEAD', id: 'l1', nome: 'Marcos' },
    });
  });

  it('não achando lead, procura fornecedor — e traz o lugar do cadastro', async () => {
    await expect(
      resolverComQuem('Safira', {
        ...nada,
        fornecedores: async () => [
          { id: 'f1', nome: 'SAFIRA JOIAS', lugar: 'Av. Central, 200 — Belém' },
        ],
      }),
    ).resolves.toEqual({
      status: 'RESOLVIDO',
      comQuem: {
        tipo: 'FORNECEDOR',
        id: 'f1',
        nome: 'SAFIRA JOIAS',
        lugar: 'Av. Central, 200 — Belém',
      },
    });
  });

  it('não achando nada, vira texto livre — e guarda o que ela escreveu', async () => {
    await expect(resolverComQuem('o contador', nada)).resolves.toEqual({
      status: 'RESOLVIDO',
      comQuem: { tipo: 'TEXTO', nome: 'o contador' },
    });
  });

  it('dois clientes com o mesmo nome param e devolvem a lista', async () => {
    await expect(
      resolverComQuem('Ana', {
        ...nada,
        clientesDaCarteira: async () => [
          { id: 'cl1', nome: 'Ana Paula' },
          { id: 'cl2', nome: 'Ana Lúcia' },
        ],
      }),
    ).resolves.toEqual({ status: 'AMBIGUO', nomes: ['Ana Paula', 'Ana Lúcia'] });
  });

  it('a ambiguidade de fornecedor também para — não é privilégio do cliente', async () => {
    await expect(
      resolverComQuem('Joias', {
        ...nada,
        fornecedores: async () => [
          { id: 'f1', nome: 'SAFIRA JOIAS', lugar: null },
          { id: 'f2', nome: 'BELA JOIAS', lugar: null },
        ],
      }),
    ).resolves.toEqual({ status: 'AMBIGUO', nomes: ['SAFIRA JOIAS', 'BELA JOIAS'] });
  });

  /* Review Focus 4 — registro inativo não vira vínculo. */
  it('fornecedor inativo não entra como com quem — cai para texto livre', async () => {
    // Quem monta as buscas filtra `ativo: true`; para o resolvedor, inativo
    // simplesmente NÃO EXISTE. A diferença importa: recusar contaria que ele
    // existe, e aqui a resposta é idêntica à de nome errado.
    await expect(
      resolverComQuem('Safira', { ...nada, fornecedores: async () => [] }),
    ).resolves.toEqual({
      status: 'RESOLVIDO',
      comQuem: { tipo: 'TEXTO', nome: 'Safira' },
    });
  });

  it('lead já fechado não entra como com quem — cai para texto livre', async () => {
    await expect(
      resolverComQuem('Marcos', { ...nada, leadsDela: async () => [] }),
    ).resolves.toEqual({
      status: 'RESOLVIDO',
      comQuem: { tipo: 'TEXTO', nome: 'Marcos' },
    });
  });

  it('o nome do texto livre vem aparado, e não cru', async () => {
    await expect(resolverComQuem('  a gráfica  ', nada)).resolves.toEqual({
      status: 'RESOLVIDO',
      comQuem: { tipo: 'TEXTO', nome: 'a gráfica' },
    });
  });
});
