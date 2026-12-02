import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  booleanoEntrada,
  idErpEntrada,
  uuidOuAusente,
} from '../../../../../shared/erp/erp-transforms';

// Teto defensivo alinhado ao DECIMAL(15,2) do schema — o mesmo de
// `ItemVendaDto`.
const VALOR_MAXIMO = 9_999_999_999_999;

/**
 * Uma linha de `MovimentacaoProduto`.
 *
 *   nItem          <- nitem
 *   idErpItem      <- id_mesti      (repete no documento: NAO e identidade)
 *   idErpProduto   <- produtoid
 *   quantidade     <- quantidade
 *   valorUnitario  <- unitario      (ja com desconto aplicado)
 */
export class MovimentacaoItemDto {
  // Parte da chave natural (movimentacao, nItem) — a unica que o ERP da para a
  // linha. Comeca em 1 no Safira.
  @IsInt()
  @Min(1)
  @Max(10_000)
  nItem: number;

  @IsOptional()
  @Transform(({ value }) => idErpEntrada(value))
  @IsString()
  @MaxLength(50)
  idErpItem?: string;

  @IsOptional()
  @Transform(({ value }) => idErpEntrada(value))
  @IsString()
  @MaxLength(50)
  idErpProduto?: string;

  /**
   * O NOSSO UUID do produto — pedido do integrador em 15/09/2026. Vence o
   * `idErpProduto` quando os dois vierem, e UUID inexistente e erro (400).
   *
   * O `idErpItem` acima NAO ganhou par em UUID de proposito: aquela linha
   * nasce com este envio, entao nao existe id nosso para ela antes.
   */
  @IsOptional()
  // VAZIO VIRA AUSENTE — o mesmo conserto do pai, 17/11/2026.
  @Transform(({ value }) => uuidOuAusente(value))
  @IsUUID()
  idProduto?: string;

  // SEM @Min(0): devolucao e ajuste podem trazer quantidade negativa, e a
  // migracao 32 ja firmou que "quantidade negativa e estado valido" para o
  // estoque. Recusar aqui faria o documento sumir por causa de um sinal.
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(-VALOR_MAXIMO)
  @Max(VALOR_MAXIMO)
  quantidade: number;

  /**
   * ========================================================================
   * SEIS CASAS, E NAO DUAS — 02/12/2026, pedido do integrador.
   *
   * O ERP RATEIA O DESCONTO DO DOCUMENTO ENTRE OS ITENS, e com duas casas a
   * soma dos itens nao fecha com o total da venda. Ele mandou `504.092085`
   * e levou 400 em tres itens de um documento so.
   *
   * O TETO CONTINUA EXISTINDO, e e a coluna que o define: `numeric(19,6)`
   * desde a migracao 82. Sem teto aqui, a setima casa seria arredondada
   * pelo Postgres em silencio — e silencio e exatamente o que este conserto
   * veio tirar do caminho. As duas pontas andam juntas: se um dia a coluna
   * mudar de escala, este numero muda no mesmo commit.
   * ========================================================================
   */
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(-VALOR_MAXIMO)
  @Max(VALOR_MAXIMO)
  valorUnitario: number;

  @IsOptional()
  @Transform(({ value }) => booleanoEntrada(value))
  @IsBoolean()
  ativo?: boolean;
}
