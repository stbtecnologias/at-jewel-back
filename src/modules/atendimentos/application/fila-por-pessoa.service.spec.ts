import { FilaPorPessoaService } from './fila-por-pessoa.service';

/**
 * A FILA POR PESSOA — 04/12/2026.
 *
 * O incidente: a gestao mandou cinco audios enquanto um turno estava em
 * andamento, e os cinco viraram cinco turnos em paralelo. O que esta suite
 * fixa e o contrato que impede isso — e, com a mesma importancia, o que a
 * fila NUNCA pode fazer: descartar, travar ou emudecer.
 */
describe('FilaPorPessoaService', () => {
  let fila: FilaPorPessoaService;

  beforeEach(() => {
    fila = new FilaPorPessoaService();
  });

  const adiar = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('duas chamadas na MESMA chave rodam em serie', async () => {
    const ordem: string[] = [];

    const a = fila.enfileirar('5511999', async () => {
      ordem.push('a-entrou');
      await adiar(20);
      ordem.push('a-saiu');
    });
    const b = fila.enfileirar('5511999', async () => {
      ordem.push('b-entrou');
      await adiar(1);
      ordem.push('b-saiu');
    });

    await Promise.all([a, b]);

    expect(ordem).toEqual(['a-entrou', 'a-saiu', 'b-entrou', 'b-saiu']);
  });

  it('a segunda chamada devolve o resultado dela, e nao o da primeira', async () => {
    const a = fila.enfileirar('5511999', async () => {
      await adiar(10);
      return 'primeira';
    });
    const b = fila.enfileirar('5511999', async () => 'segunda');

    expect(await a).toBe('primeira');
    expect(await b).toBe('segunda');
  });

  it('chaves diferentes rodam em paralelo', async () => {
    const ordem: string[] = [];

    const a = fila.enfileirar('5511999', async () => {
      ordem.push('a-entrou');
      await adiar(20);
      ordem.push('a-saiu');
    });
    const b = fila.enfileirar('5511888', async () => {
      ordem.push('b-entrou');
      await adiar(1);
      ordem.push('b-saiu');
    });

    await Promise.all([a, b]);

    // A da outra pessoa ENTRA antes da primeira sair: ninguem espera por
    // conversa que nao e a dele.
    expect(ordem).toEqual(['a-entrou', 'b-entrou', 'b-saiu', 'a-saiu']);
  });

  it('trabalho que lanca nao trava a fila', async () => {
    const quebrada = fila.enfileirar('5511999', async () => {
      await adiar(5);
      throw new Error('o turno quebrou');
    });

    const seguinte = fila.enfileirar('5511999', async () => 'fui atendida');

    await expect(quebrada).rejects.toThrow('o turno quebrou');
    // A SEGUNDA NAO PAGA PELA PRIMEIRA: emudecer quem vem depois de um erro
    // seria o mesmo defeito de 04/12 com outro nome.
    expect(await seguinte).toBe('fui atendida');
  });

  it('o anterior que passa do prazo nao cala o seguinte', async () => {
    const travada = new Promise<string>(() => {
      // nunca resolve: e o turno pendurado numa chamada de rede
    });

    const presa = fila.enfileirar('5511999', () => travada);
    void presa;

    const seguinte = fila.enfileirar(
      '5511999',
      async () => 'atendida mesmo assim',
      // O teto entra como argumento so para o teste nao esperar minutos; em
      // producao vale o padrao.
      30,
    );

    // D5: a fila ATRASA, nunca descarta — e quando nao consegue esperar,
    // degrada para o paralelismo de hoje em vez de emudecer.
    expect(await seguinte).toBe('atendida mesmo assim');
  });

  it('a chave sai do mapa quando a fila esvazia', async () => {
    await fila.enfileirar('5511999', async () => 'pronto');

    // Uma entrada por pessoa que ja terminou e vazamento de memoria num
    // processo que nao reinicia.
    expect(fila.tamanho()).toBe(0);
  });

  it('a chave sai do mapa mesmo quando o trabalho lanca', async () => {
    await expect(
      fila.enfileirar('5511999', async () => {
        throw new Error('quebrou');
      }),
    ).rejects.toThrow('quebrou');

    expect(fila.tamanho()).toBe(0);
  });

  it('a chave sobrevive enquanto alguem ainda espera', async () => {
    const a = fila.enfileirar('5511999', () => adiar(20));
    const b = fila.enfileirar('5511999', () => adiar(1));

    expect(fila.tamanho()).toBe(1);

    await Promise.all([a, b]);

    expect(fila.tamanho()).toBe(0);
  });
});
