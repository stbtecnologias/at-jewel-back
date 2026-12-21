import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  CLIENTE_EVENTO_REPOSITORY,
  CLIENTE_REPOSITORY,
} from '../../domain/ports/injection-tokens';
import type { IClienteRepository } from '../../domain/ports/repositories/cliente-repository.port';
import type {
  ClienteEventoComId,
  IClienteEventoRepository,
} from '../../domain/ports/repositories/cliente-evento-repository.port';

/**
 * AS DATAS DO CLIENTE, COM O VERBO CERTO — 21/12/2026.
 *
 * ========================================================================
 * Ate hoje ler era mandar um `PUT` SEM o campo `eventos`: funciona, mas e
 * efeito colateral da decisao *"sem o campo, nao mexe em nada"*, e obriga a
 * montar um corpo com `idCliente` para uma consulta. Ele resumiu melhor:
 * *"pelo PUT nao e o verbo correto para consultar.. nao acha?"*.
 *
 * CADA DATA SAI COM O UUID DA LINHA. Sem ele o DELETE de uma data seria
 * inalcancavel: quem le nao teria como nomear a linha que quer tirar.
 *
 * LISTA VAZIA NAO E 404. O cliente existe; a colecao e que esta vazia.
 * Responder 404 aqui faria o integrador procurar erro no id que mandou.
 * ========================================================================
 */
@Injectable()
export class ListarEventosClienteUseCase {
  constructor(
    @Inject(CLIENTE_REPOSITORY)
    private readonly clienteRepo: IClienteRepository,
    @Inject(CLIENTE_EVENTO_REPOSITORY)
    private readonly eventoRepo: IClienteEventoRepository,
  ) {}

  async execute(idCliente: string): Promise<ClienteEventoComId[]> {
    const cliente = await this.clienteRepo.buscarPorId(idCliente);
    if (!cliente) {
      throw new NotFoundException(`Cliente ${idCliente} nao encontrado.`);
    }

    return this.eventoRepo.listarDoCliente(idCliente);
  }
}
