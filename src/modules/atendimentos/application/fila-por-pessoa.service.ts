import { Injectable, Logger } from '@nestjs/common';

/**
 * Quanto tempo uma mensagem espera pela anterior DA MESMA PESSOA antes de
 * desistir de esperar e rodar junto.
 *
 * Dois minutos: um turno honesto e lento — a lista inteira, as fotos, o
 * modelo — cabe de sobra; um turno pendurado numa chamada de rede (o
 * `undici` desiste em 300 s) nao prende ninguem por mais que isto.
 */
const TETO_DE_ESPERA_MS = 120_000;

/**
 * ==========================================================================
 * UMA PESSOA DE CADA VEZ — 04/12/2026.
 *
 * O INCIDENTE. A gestao confirmou um recado, a Anastasia nao respondeu, e
 * ela mandou cinco audios. Os cinco chegaram por webhooks diferentes e
 * viraram CINCO TURNOS EM PARALELO: cinco transcricoes pagas, cinco
 * chamadas ao modelo, e uma memoria de conversa que cada um leu no inicio e
 * reescreveu no fim — a ultima gravacao apagando as outras quatro.
 *
 * O QUE ISTO FAZ. Encadeia por chave: a nova espera a anterior e assume o
 * lugar dela. Nada mais. Nao e lock distribuido, nao e Redis, nao sai do
 * processo — e por isso tambem nao e defesa contra duas instancias do back.
 * Com UMA instancia, que e o que roda, resolve o caso real.
 *
 * TRES COISAS QUE ELA NUNCA FAZ, e as tres sao decisoes:
 *
 *   NAO DESCARTA. Quem mandou cinco mensagens recebe cinco respostas, em
 *   ordem. Descarte calado e a falha que esta casa combateu em 29/09.
 *
 *   NAO TRAVA. `trabalho` que lanca libera a fila igual — a seguinte nao
 *   paga pelo erro da anterior, que seria o defeito de 04/12 com outro nome.
 *
 *   NAO EMUDECE. Passado o teto de espera, ela DEGRADA PARA O PARALELISMO
 *   DE HOJE em vez de recusar o turno. O pior desfecho aceitavel e voltar a
 *   ser o que era antes desta classe existir.
 *
 * O `Map` ESVAZIA, e isso nao e zelo: num processo que nao reinicia, uma
 * entrada por pessoa que ja terminou e vazamento. Quem termina so apaga a
 * entrada se ela ainda for a dele.
 * ==========================================================================
 */
@Injectable()
export class FilaPorPessoaService {
  private readonly logger = new Logger(FilaPorPessoaService.name);

  /** chave -> promessa que resolve quando o ULTIMO da fila terminar. */
  private readonly fila = new Map<string, Promise<void>>();

  /**
   * Roda `trabalho` depois de tudo o que ja estava na fila desta `chave`.
   *
   * O `tetoMs` existe para o teste nao esperar dois minutos; em producao
   * vale o padrao.
   */
  async enfileirar<T>(
    chave: string,
    trabalho: () => Promise<T>,
    tetoMs: number = TETO_DE_ESPERA_MS,
  ): Promise<T> {
    const anterior = this.fila.get(chave);

    // A MINHA VEZ, que a proxima vai esperar. Resolvida no `finally` abaixo
    // — e so la, para que nenhum caminho de erro deixe a fila pendurada.
    let liberar!: () => void;
    const minhaVez = new Promise<void>((resolver) => {
      liberar = resolver;
    });
    this.fila.set(chave, minhaVez);

    if (anterior) await this.esperar(anterior, tetoMs);

    try {
      return await trabalho();
    } finally {
      liberar();
      // SO SE AINDA FOR A MINHA: se outra mensagem ja chegou, a entrada e
      // dela e apagar aqui soltaria a fila dela sem que ninguem tivesse
      // terminado.
      if (this.fila.get(chave) === minhaVez) this.fila.delete(chave);
    }
  }

  /** Quantas pessoas tem turno em andamento ou esperando. */
  tamanho(): number {
    return this.fila.size;
  }

  /**
   * Espera a anterior, com prazo. A anterior NUNCA rejeita (ver `liberar`
   * no `finally`), mas o `catch` fica: uma promessa rejeitada sem tratamento
   * derruba o processo no Node, e o preco de uma linha e barato demais para
   * depender de uma invariante escrita em outro metodo.
   */
  private async esperar(anterior: Promise<void>, tetoMs: number) {
    let alarme: NodeJS.Timeout | undefined;
    const prazo = new Promise<'prazo'>((resolver) => {
      alarme = setTimeout(() => resolver('prazo'), tetoMs);
    });

    try {
      const quem = await Promise.race([
        anterior.then(
          () => 'anterior' as const,
          () => 'anterior' as const,
        ),
        prazo,
      ]);
      if (quem === 'prazo') {
        this.logger.warn(
          `O turno anterior passou de ${tetoMs} ms — seguindo em paralelo ` +
            `para nao deixar esta mensagem sem resposta.`,
        );
      }
    } finally {
      // O temporizador de dois minutos seguraria o processo acordado — e, em
      // teste, a suite inteira aberta esperando por ele.
      if (alarme) clearTimeout(alarme);
    }
  }
}
