import { MetaRepository } from './meta.repository';
import type { MetaOrmEntity } from '../entities/meta.orm-entity';

/**
 * O CARTAO DE META PASSA A DIZER DE QUEM ELE E — 21/12/2026.
 *
 * ==========================================================================
 * O PEDIDO: *"as metas eu nao sei de quem sao.. e isso mesmo?"*, diante de
 * tres cartoes identicos na tela, dois deles com o MESMO alvo e o MESMO
 * prazo. E depois, fechando o recorte: *"eu so quero ver o nome da vendedora
 * na tela"*.
 *
 * O DONO SEMPRE ESTEVE CERTO NO BANCO — e a coluna `referencia_id`, gravada
 * quando ele escolhe a pessoa no combo. O que nao existia era a TRADUCAO:
 * o `GET /metas` devolvia a entidade crua e a tela nunca virava aquele uuid
 * em nome.
 *
 * O NOME E DECORACAO DE LEITURA, nao invariante: por isso ele nao entra na
 * entidade `Meta`, que valida no `create` que meta especifica tem referencia.
 * Mesmo principio do `clientes_eventos`.
 *
 * SO META DE VENDEDORA GANHA NOME. Cliente e produto ficam como estao —
 * decisao dele. Cortar produto tirou de cima do back a regra de montar nome
 * de peca (etiqueta -> codigo -> categoria+familia), que a tabela `produtos`
 * nao tem em coluna nenhuma.
 * ==========================================================================
 */

const PRAZO = new Date('2026-12-31T23:59:59.999Z');
const CRIADO = new Date('2026-12-21T16:21:15.711Z');

/** Uma linha da tabela `metas`, do jeito que o TypeORM a entrega. */
function linha(over: Partial<MetaOrmEntity>): MetaOrmEntity {
  return {
    id: 'm-1',
    tipo: 'GLOBAL',
    referenciaId: null,
    valorAlvo: '60000.00',
    prazo: PRAZO,
    descricao: null,
    criadoEm: CRIADO,
    atualizadoEm: CRIADO,
    ...over,
  } as MetaOrmEntity;
}

/**
 * O dublê do repositório do TypeORM. `find` devolve as metas; `manager.query`
 * responde a busca dos nomes, e guarda quantas vezes foi chamada — e com quê.
 */
function dublar(metas: MetaOrmEntity[], nomes: { id: string; nome: string }[]) {
  const query = jest.fn().mockResolvedValue(nomes);
  const repo = {
    find: jest.fn().mockResolvedValue(metas),
    manager: { query },
  };
  return { repo, query, alvo: new MetaRepository(repo as never) };
}

describe('o nome da vendedora na meta', () => {
  it('a meta de vendedora sai com o nome dela', async () => {
    const { alvo } = dublar(
      [linha({ id: 'm-1', tipo: 'POR_VENDEDORA', referenciaId: 'v-1' })],
      [{ id: 'v-1', nome: 'BIANCA' }],
    );

    const metas = await alvo.listar({});

    expect(metas[0].referenciaNome).toBe('BIANCA');
  });

  it('cada meta recebe o nome da SUA vendedora, e nao o da vizinha', async () => {
    const { alvo } = dublar(
      [
        linha({ id: 'm-1', tipo: 'POR_VENDEDORA', referenciaId: 'v-1' }),
        linha({ id: 'm-2', tipo: 'POR_VENDEDORA', referenciaId: 'v-2' }),
      ],
      // De proposito fora de ordem: casar por indice daria o nome trocado.
      [
        { id: 'v-2', nome: 'YLKA' },
        { id: 'v-1', nome: 'BIANCA' },
      ],
    );

    const metas = await alvo.listar({});

    expect(metas.map((m) => [m.id, m.referenciaNome])).toEqual([
      ['m-1', 'BIANCA'],
      ['m-2', 'YLKA'],
    ]);
  });

  it('a meta GLOBAL sai com nome nulo', async () => {
    const { alvo } = dublar([linha({ id: 'm-1', tipo: 'GLOBAL' })], []);

    const metas = await alvo.listar({});

    expect(metas[0].referenciaNome).toBeNull();
  });

  it('meta de cliente e de produto nao ganham nome', async () => {
    const { alvo } = dublar(
      [
        linha({ id: 'm-1', tipo: 'POR_CLIENTE', referenciaId: 'c-1' }),
        linha({ id: 'm-2', tipo: 'POR_PRODUTO', referenciaId: 'p-1' }),
      ],
      [],
    );

    const metas = await alvo.listar({});

    expect(metas.map((m) => m.referenciaNome)).toEqual([null, null]);
  });

  /*
   * O CASO QUE SEPARA O `LEFT` DO JOIN COMUM. Vendedora apagada, uuid digitado
   * errado, base restaurada pela metade: a meta fica apontando para ninguem.
   * Ela nao pode SUMIR da lista por causa de um rotulo — o alvo e o progresso
   * dela continuam valendo.
   */
  it('meta apontando para vendedora que nao existe FICA na lista, sem nome', async () => {
    const { alvo } = dublar(
      [
        linha({ id: 'm-1', tipo: 'POR_VENDEDORA', referenciaId: 'orfa' }),
        linha({ id: 'm-2', tipo: 'POR_VENDEDORA', referenciaId: 'v-1' }),
      ],
      [{ id: 'v-1', nome: 'BIANCA' }],
    );

    const metas = await alvo.listar({});

    expect(metas).toHaveLength(2);
    expect(metas[0].referenciaNome).toBeNull();
    expect(metas[1].referenciaNome).toBe('BIANCA');
  });

  /*
   * UMA CONSULTA SO PARA TODOS OS NOMES. Com uma por cartao, a tela de metas
   * viraria N+1 — o mesmo defeito que o painel ja paga no progresso.
   */
  it('busca os nomes numa consulta so, mesmo com varias metas', async () => {
    const { alvo, query } = dublar(
      [
        linha({ id: 'm-1', tipo: 'POR_VENDEDORA', referenciaId: 'v-1' }),
        linha({ id: 'm-2', tipo: 'POR_VENDEDORA', referenciaId: 'v-2' }),
        linha({ id: 'm-3', tipo: 'POR_VENDEDORA', referenciaId: 'v-3' }),
      ],
      [
        { id: 'v-1', nome: 'BIANCA' },
        { id: 'v-2', nome: 'YLKA' },
        { id: 'v-3', nome: 'CAMILA' },
      ],
    );

    await alvo.listar({});

    expect(query).toHaveBeenCalledTimes(1);
  });

  it('sem nenhuma meta de vendedora, nao vai ao banco buscar nome', async () => {
    const { alvo, query } = dublar(
      [linha({ id: 'm-1', tipo: 'GLOBAL' })],
      [],
    );

    await alvo.listar({});

    expect(query).not.toHaveBeenCalled();
  });

  it('nao pergunta duas vezes pela mesma vendedora', async () => {
    const { alvo, query } = dublar(
      [
        linha({ id: 'm-1', tipo: 'POR_VENDEDORA', referenciaId: 'v-1' }),
        linha({ id: 'm-2', tipo: 'POR_VENDEDORA', referenciaId: 'v-1' }),
      ],
      [{ id: 'v-1', nome: 'BIANCA' }],
    );

    await alvo.listar({});

    const ids = (query.mock.calls[0] as unknown[])[1] as string[][];
    expect(ids[0]).toEqual(['v-1']);
  });

  /* O resto da meta continua chegando inteiro — o nome e um acrescimo. */
  it('os campos da meta continuam todos la', async () => {
    const { alvo } = dublar(
      [
        linha({
          id: 'm-1',
          tipo: 'POR_VENDEDORA',
          referenciaId: 'v-1',
          valorAlvo: '60000.00',
          descricao: 'Teste',
        }),
      ],
      [{ id: 'v-1', nome: 'BIANCA' }],
    );

    const [meta] = await alvo.listar({});

    expect(meta.tipo).toBe('POR_VENDEDORA');
    expect(meta.referenciaId).toBe('v-1');
    expect(meta.valorAlvo).toBe(60000);
    expect(meta.descricao).toBe('Teste');
    expect(meta.prazo).toEqual(PRAZO);
    expect(meta.criadoEm).toEqual(CRIADO);
  });
});
