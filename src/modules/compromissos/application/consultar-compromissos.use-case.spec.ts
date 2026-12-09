import {
  ConsultarCompromissosUseCase,
  janelaDoPeriodo,
} from './consultar-compromissos.use-case';
import type {
  CompromissoDeVendedora,
  CompromissoNaAgenda,
} from '../domain/ports/repositories/compromissos-repository.port';

/**
 * ===========================================================================
 * A LEITURA DA AGENDA — 08/12/2026.
 *
 * Dois leitores e um escopo cada:
 *
 *   - `daPessoa` — a agenda DELA. O dono entra no WHERE do repositorio, nao
 *     num filtro depois. Nao ha parametro de "de quem".
 *   - `daEquipe` — a leitura da gestao, com o recorte que a gerente ja tem
 *     (`null` = a loja inteira, a mesma convencao do `recorteDeVendedoras`).
 *
 * O QUE ESTE ARQUIVO PROTEGE E A JANELA e a forma do que sai. O recorte em si
 * e provado na spec do repositorio, que e onde o SQL mora.
 * ===========================================================================
 */
describe('ConsultarCompromissosUseCase', () => {
  // Uma quarta-feira as 15h, para as contas de janela serem conferiveis.
  const AGORA = new Date('2026-12-09T15:00:00-03:00');

  function linha(
    parcial: Partial<CompromissoNaAgenda> = {},
  ): CompromissoNaAgenda {
    return {
      id: 'k1',
      tipo: 'VISITA',
      quando: new Date('2026-12-09T17:00:00-03:00'),
      comQuem: { tipo: 'CLIENTE', id: 'c-1', nome: 'Rosangela Lima' },
      assunto: 'levar o anel para ela ver',
      lugar: 'casa dela',
      estado: 'MARCADO',
      ocasiao: 'NOIVADO',
      // O atendimento atras, quando ha: e por ele que a linha do tempo e o
      // relato continuam valendo no caminho do cliente.
      atendimentoId: null,
      ...parcial,
    };
  }

  let repo: { listarDoDono: jest.Mock; listarDeVendedoras: jest.Mock };
  let uc: ConsultarCompromissosUseCase;

  beforeEach(() => {
    repo = {
      listarDoDono: jest.fn().mockResolvedValue([linha()]),
      listarDeVendedoras: jest.fn().mockResolvedValue([]),
    };
    uc = new ConsultarCompromissosUseCase(repo as never);
  });

  describe('a janela de cada periodo', () => {
    it('HOJE comeca AGORA — a agenda e o que ainda vem', () => {
      const { de, ate } = janelaDoPeriodo('HOJE', AGORA);

      expect(de).toEqual(AGORA);
      expect(ate.getHours()).toBe(23);
      expect(ate.getDate()).toBe(AGORA.getDate());
    });

    it('AMANHA e o dia seguinte INTEIRO, da meia-noite ao fim', () => {
      const { de, ate } = janelaDoPeriodo('AMANHA', AGORA);

      expect(de.getDate()).toBe(10);
      expect(de.getHours()).toBe(0);
      expect(ate.getDate()).toBe(10);
      expect(ate.getHours()).toBe(23);
    });

    it('SEMANA sao os proximos sete dias, e nao "ate domingo"', () => {
      const { de, ate } = janelaDoPeriodo('SEMANA', AGORA);

      expect(de).toEqual(AGORA);
      expect(ate.getDate()).toBe(16);
    });
  });

  it('a agenda dela traz tipo, com quem, hora, lugar e assunto', async () => {
    const r = await uc.daPessoa({ tipo: 'VENDEDORA', id: 'vd-1' }, 'HOJE', AGORA);

    expect(r).toHaveLength(1);
    expect(r[0].tipo).toBe('VISITA');
    expect(r[0].comQuem).toEqual({
      tipo: 'CLIENTE',
      id: 'c-1',
      nome: 'Rosangela Lima',
    });
    expect(r[0].lugar).toBe('casa dela');
    expect(r[0].assunto).toBe('levar o anel para ela ver');
    expect(r[0].ocasiao).toBe('NOIVADO');
  });

  it('o dono vai ao repositorio como ele veio — nao ha "de quem" aqui', async () => {
    await uc.daPessoa({ tipo: 'USUARIO', id: 'u-9' }, 'AMANHA', AGORA);

    const [dono, de, ate] = repo.listarDoDono.mock.calls[0];
    expect(dono).toEqual({ tipo: 'USUARIO', id: 'u-9' });
    expect(de.getDate()).toBe(10);
    expect(ate.getDate()).toBe(10);
  });

  /**
   * O compromisso SEM com quem nenhum ("feira em Sao Paulo") e caso legitimo,
   * e nao linha pela metade: ele tem de aparecer na agenda dela.
   */
  it('compromisso sem com quem nenhum aparece na agenda dela', async () => {
    repo.listarDoDono.mockResolvedValue([
      linha({
        tipo: 'FEIRA',
        comQuem: { tipo: 'NINGUEM' },
        lugar: 'São Paulo',
        ocasiao: null,
      }),
    ]);

    const r = await uc.daPessoa({ tipo: 'VENDEDORA', id: 'vd-1' }, 'SEMANA', AGORA);

    expect(r).toHaveLength(1);
    expect(r[0].comQuem).toEqual({ tipo: 'NINGUEM' });
    expect(r[0].lugar).toBe('São Paulo');
  });

  /**
   * =========================================================================
   * OS DOIS CHAPEUS — Review Focus 2, e a licao do `adotar` dos lembretes.
   *
   * A vendedora que tem login de painel e UMA pessoa com duas chaves. Se a
   * agenda fosse lida por chave, ela veria meia agenda em cada uma — e foi
   * exatamente o que aconteceu com os lembretes antes da migracao 79, que
   * precisou de uma rotina de ADOCAO para mover linhas depois do fato.
   *
   * Aqui a juncao e feita no SQL (`donoNoWhere`, provado na spec do
   * repositorio). O que ESTE teste trava e o degrau de cima: a leitura e UMA
   * consulta so. O defeito, se voltasse, teria esta cara — duas chamadas e
   * duas listas emendadas, com ordenacao quebrada no meio.
   * =========================================================================
   */
  it('os dois chapeus dao UMA lista so — uma consulta, nao duas emendadas', async () => {
    await uc.daPessoa({ tipo: 'USUARIO', id: 'u-9' }, 'SEMANA', AGORA);

    expect(repo.listarDoDono).toHaveBeenCalledTimes(1);
    const chamadosComVendedora = repo.listarDoDono.mock.calls.filter(
      ([dono]) => dono.tipo === 'VENDEDORA',
    );
    expect(chamadosComVendedora).toHaveLength(0);
  });

  /**
   * LEMBRETE PESSOAL NAO APARECE EM AGENDA NENHUMA, e isso nao e filtro: e
   * ausencia de caminho. Este caso de uso conhece UM repositorio, e nao e o de
   * lembretes. O dia em que alguem acrescentar outra dependencia aqui, este
   * teste cai e a pergunta volta para a mesa.
   */
  it('lembrete pessoal nao aparece em agenda nenhuma — nao ha por onde', () => {
    expect(ConsultarCompromissosUseCase.length).toBe(1);
  });

  describe('a leitura da gestao', () => {
    function daEquipe(parcial: Partial<CompromissoDeVendedora> = {}) {
      return {
        ...linha(),
        vendedoraId: 'vd-1',
        vendedoraNome: 'Camila',
        ...parcial,
      } as CompromissoDeVendedora;
    }

    it('o recorte da gerente vai inteiro ao repositorio', async () => {
      repo.listarDeVendedoras.mockResolvedValue([daEquipe()]);

      const r = await uc.daEquipe(['vd-1', 'vd-2'], 'HOJE', AGORA);

      expect(repo.listarDeVendedoras).toHaveBeenCalledWith(
        ['vd-1', 'vd-2'],
        AGORA,
        expect.any(Date),
      );
      expect(r[0].vendedoraNome).toBe('Camila');
    });

    it('recorte NULO e a loja inteira', async () => {
      await uc.daEquipe(null, 'HOJE', AGORA);

      const [ids] = repo.listarDeVendedoras.mock.calls[0];
      expect(ids).toBeNull();
    });

    /**
     * Equipe cadastrada e VAZIA nao e a loja inteira — e a diferenca entre
     * "ninguem nesta equipe" e "sem recorte". O repositorio e quem devolve
     * vazio; aqui so se prova que o `[]` nao e trocado por `null` no caminho.
     */
    it('equipe vazia continua vazia — nao virou a loja', async () => {
      await uc.daEquipe([], 'HOJE', AGORA);

      const [ids] = repo.listarDeVendedoras.mock.calls[0];
      expect(ids).toEqual([]);
    });
  });
});
