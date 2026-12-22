import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { VENDAS_LEITURA_REPOSITORY } from '../../domain/ports/repositories/vendas-leitura-repository.port';
import type {
  IVendasLeituraRepository,
  VendaDetalhe,
} from '../../domain/ports/repositories/vendas-leitura-repository.port';

/**
 * O DETALHE DE UMA VENDA — reescrito em 22/12/2026.
 *
 * ==========================================================================
 * ESTE CASO DE USO ESTAVA MORTO, E NINGUEM TINHA PERCEBIDO.
 *
 * Ele lia pelo `VENDA_REPOSITORY` -> tabela `vendas`, que tem ZERO linhas
 * desde 25/09/2026, quando a tela passou a ler a movimentacao. Resultado:
 * `GET /vendas/:id` respondia 404 para TODA venda que a tela conseguia
 * listar. Como a tela nunca chamava a rota, o defeito ficou mudo por tres
 * meses.
 *
 * Passa a ler o `VENDAS_LEITURA_REPOSITORY`, a mesma fonte da listagem. O
 * `VENDA_REPOSITORY` continua inteiro ao lado — o `POST /vendas` do
 * integrador ainda escreve por ele, via `RegistrarVendaUseCase`.
 * ==========================================================================
 */
@Injectable()
export class BuscarVendaUseCase {
  constructor(
    @Inject(VENDAS_LEITURA_REPOSITORY)
    private readonly vendaRepo: IVendasLeituraRepository,
  ) {}

  /**
   * O documento com as pecas e as parcelas.
   *
   * `vendedoraIds` e o recorte de equipe, vindo do `EscopoVendasService` —
   * `undefined` para quem ve a loja inteira. Fora do recorte o repositorio
   * devolve `null`, e aqui isso vira 404, igual ao id que nao existe: um 403
   * contaria que a venda existe.
   */
  async execute(id: string, vendedoraIds?: string[]): Promise<VendaDetalhe> {
    const venda = await this.vendaRepo.detalhe(id, vendedoraIds);
    if (!venda) {
      throw new NotFoundException('Venda nao encontrada');
    }
    return venda;
  }
}
