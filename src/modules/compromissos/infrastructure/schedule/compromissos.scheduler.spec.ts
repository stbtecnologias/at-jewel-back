import { CompromissosScheduler } from './compromissos.scheduler';

/**
 * ===========================================================================
 * O AGENDADOR DA AGENDA — 08/12/2026.
 *
 * Tres coisas, e todas aprendidas com os vizinhos:
 *
 * 1. REENTRANCIA COM GUARDA PROPRIA. Uma rodada que demora (WAHA lento, lote
 *    cheio) nao pode ser atropelada pela seguinte: o toque sairia duas vezes.
 *    A guarda e deste agendador e nao compartilhada — uma flag para os dois
 *    faria um job travado calar o outro.
 *
 * 2. FALHA NAO MATA O RELOGIO. Se a varredura explode, a flag volta a falso e
 *    a proxima rodada acontece. Sem o `finally`, UM erro pararia a agenda da
 *    casa inteira, calado.
 *
 * 3. SEM CHAVE DE DESLIGAR POR AMBIENTE, pela razao escrita no dos lembretes:
 *    este agendador nao decide incomodar ninguem, ele entrega o que a pessoa
 *    marcou. Uma chave aqui produziria a pior falha possivel — o compromisso
 *    guardado, a pessoa confiando, e nada tocando.
 * ===========================================================================
 */
describe('CompromissosScheduler', () => {
  let disparar: { execute: jest.Mock };
  let scheduler: CompromissosScheduler;

  beforeEach(() => {
    disparar = {
      execute: jest.fn().mockResolvedValue({ tocados: 0, cobrados: 0 }),
    };
    scheduler = new CompromissosScheduler(disparar as never);
  });

  it('varre a cada minuto chamando o caso de uso', async () => {
    await scheduler.varrer();

    expect(disparar.execute).toHaveBeenCalledTimes(1);
  });

  it('rodada anterior em andamento pula a varredura', async () => {
    let soltar: () => void = () => {};
    disparar.execute.mockImplementationOnce(
      () => new Promise<void>((ok) => (soltar = () => ok())),
    );

    const primeira = scheduler.varrer();
    await scheduler.varrer();

    expect(disparar.execute).toHaveBeenCalledTimes(1);

    soltar();
    await primeira;

    // E depois que ela termina, a seguinte roda normalmente.
    await scheduler.varrer();
    expect(disparar.execute).toHaveBeenCalledTimes(2);
  });

  it('falha na varredura nao trava o relogio', async () => {
    disparar.execute.mockRejectedValueOnce(new Error('banco fora'));

    await expect(scheduler.varrer()).resolves.toBeUndefined();

    await scheduler.varrer();
    expect(disparar.execute).toHaveBeenCalledTimes(2);
  });

  /**
   * NAO HA CHAVE DE AMBIENTE: o construtor recebe o caso de uso e mais nada.
   * O dia em que alguem acrescentar um `ConfigService` aqui, este teste cai e
   * a pergunta volta para a mesa.
   */
  it('nao tem chave de desligar — o construtor recebe so o caso de uso', () => {
    expect(CompromissosScheduler.length).toBe(1);
  });
});
