import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DispararCompromissosUseCase } from '../../application/use-cases/disparar-compromissos.use-case';

/**
 * O relogio da agenda — 08/12/2026.
 *
 * DE MINUTO EM MINUTO porque a pessoa escolheu a hora. Um toque de quinze
 * minutos antes que chega sete minutos atrasado nao e um toque de quinze
 * minutos antes, e a varredura e barata: os dois indices sao parciais, sobre
 * `notificar_em` e `cobrar_em`, filtrados pelo que ainda nao saiu.
 *
 * ==========================================================================
 * SEM CHAVE DE DESLIGAR POR AMBIENTE, ao contrario do `AlertasScheduler`.
 *
 * Aquele nasceu atras de `ALERTAS_ATIVOS` porque ele DECIDE SOZINHO que vale
 * incomodar alguem. Este nao decide nada: entrega o que uma pessoa marcou, na
 * hora que ela marcou, so para ela. Uma chave aqui produziria a pior falha
 * possivel desta funcionalidade — o compromisso guardado, a pessoa confiando,
 * e nada tocando.
 * ==========================================================================
 *
 * REENTRANCIA: guarda propria, e nao compartilhada com as varreduras de
 * lembretes e de pendencias — que rodam noutros modulos. Uma flag para todos
 * faria um job travado calar os outros.
 */
@Injectable()
export class CompromissosScheduler {
  private readonly logger = new Logger(CompromissosScheduler.name);
  private rodando = false;

  constructor(private readonly disparar: DispararCompromissosUseCase) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: 'compromissos' })
  async varrer(): Promise<void> {
    if (this.rodando) {
      this.logger.warn('Rodada anterior ainda em andamento — pulando esta.');
      return;
    }
    this.rodando = true;
    try {
      await this.disparar.execute();
    } catch (err) {
      // O `finally` e o que faz o relogio sobreviver: sem ele, UM erro
      // deixaria a flag presa em verdadeiro e a agenda da casa inteira pararia
      // calada, com os compromissos guardados e ninguem sendo avisado.
      this.logger.error(
        `Varredura de compromissos falhou: ${err instanceof Error ? err.message : err}`,
      );
    } finally {
      this.rodando = false;
    }
  }
}
