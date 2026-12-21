import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  CLIENTE_EVENTO_REPOSITORY,
  CLIENTE_REPOSITORY,
} from '../../domain/ports/injection-tokens';
import type { IClienteRepository } from '../../domain/ports/repositories/cliente-repository.port';
import type { IClienteEventoRepository } from '../../domain/ports/repositories/cliente-evento-repository.port';

export interface ApagarEventosClienteInput {
  idCliente: string;
  /** Ausente apaga TODAS; presente apaga so aquela linha, pelo uuid dela. */
  eventoId?: string;
}

/**
 * APAGAR AS DATAS DO CLIENTE — 21/12/2026.
 *
 * ========================================================================
 * Ate hoje apagar era `PUT` com `"eventos": []` — ele reclamou com razao:
 * *"envou errado nao quer mandar.. vai ter que mandar vazio so para
 * apagar..???"*. O `PUT` com lista vazia continua funcionando, para nao
 * quebrar o que ja esta em producao; o que entra e o verbo honesto.
 *
 * NAO HA `POST` NEM `PATCH` irmaos deste, e a razao e dele: *"apenas o
 * safira vai colocar esses dados.. entao nao vai ter 2 escritores"*. Rota de
 * escrita por evento criaria dado que o proximo sync apagaria em silencio.
 * O `DELETE` escapa dessa objecao: nao cria dado que o ERP desconhece,
 * remove dado que nao devia estar la.
 *
 * OS DOIS CAMINHOS RESPONDEM DIFERENTE AO VAZIO, e e de proposito:
 *
 *   - Apagar a COLECAO de um cliente sem data nenhuma e 204. E idempotente:
 *     a colecao existe e o estado pedido ja e o estado atual.
 *   - Apagar um TIPO que nao tem linha e 404. Aqui um recurso especifico foi
 *     nomeado, e num endpoint destrutivo "nao achei" precisa ser dito —
 *     mesmo principio do `RemoverMovimentacaoUseCase`.
 * ========================================================================
 */
@Injectable()
export class ApagarEventosClienteUseCase {
  constructor(
    @Inject(CLIENTE_REPOSITORY)
    private readonly clienteRepo: IClienteRepository,
    @Inject(CLIENTE_EVENTO_REPOSITORY)
    private readonly eventoRepo: IClienteEventoRepository,
  ) {}

  async execute(input: ApagarEventosClienteInput): Promise<void> {
    const cliente = await this.clienteRepo.buscarPorId(input.idCliente);
    if (!cliente) {
      throw new NotFoundException(`Cliente ${input.idCliente} nao encontrado.`);
    }

    if (input.eventoId === undefined) {
      await this.eventoRepo.apagarDoCliente(input.idCliente);
      return;
    }

    const apagou = await this.eventoRepo.apagarUm(
      input.idCliente,
      input.eventoId,
    );
    if (!apagou) {
      throw new NotFoundException(
        `Data ${input.eventoId} nao encontrada neste cliente.`,
      );
    }
  }
}
