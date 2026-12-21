import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  booleanoEntrada,
  idErpEntrada,
  uuidOuAusente,
} from '../../../../../shared/erp/erp-transforms';
import { MovimentacaoItemDto } from './movimentacao-item.dto';
import { MovimentacaoPagamentoDto } from './movimentacao-pagamento.dto';

const VALOR_MAXIMO = 9_999_999_999_999;

/**
 * Corpo de PUT /movimentacoes — a ingestao do documento do ERP.
 *
 * DE-PARA COM AS TABELAS DO SAFIRA:
 *
 *   idErpMovimentacao      <- Movimentacao.iderpmovimentacao  (ou id_mest)
 *   numero                 <- Movimentacao.numero
 *   dataMovimentacao       <- Movimentacao.data               (SEM FUSO)
 *   idErpOperacao          <- Movimentacao.operacaoid
 *   idErpEmpresa           <- Movimentacao.empresaid
 *   idErpGrupoOrigem       <- Movimentacao.grupoid_origem
 *   idErpGrupoDestino      <- Movimentacao.grupoid_destino
 *   idErpEntidadeOrigem    <- Movimentacao.entidadeidorigem
 *   idErpEntidadeDestino   <- Movimentacao.entidadeiddestino
 *   idErpVendedora         <- Movimentacao.vendedorid
 *   valor                  <- Movimentacao.valor
 *   entrada / saida        <- Movimentacao.entrada / .saida   (1.0 / 0.0)
 *   itens                  <- MovimentacaoProduto do documento
 *   pagamentos             <- MovimentacaoPagamento do documento
 *
 * NAO EXISTE `codigoErp` AQUI, e nao e esquecimento: o ERP nao da codigo de
 * negocio ao documento. O mais proximo e `numero`, que tem campo proprio e nao
 * e unico sozinho — vendas e devolucoes correm em sequencias separadas.
 *
 * `atualizadoem` do ERP tambem nao entra: vem '1899-12-30' em 100% das linhas,
 * que e o zero do Delphi. Aceitar um campo que nunca e preenchido so daria a
 * impressao de que ele serve para sincronizacao incremental.
 */
export class SincronizarMovimentacaoDto {
  // A identidade. Obrigatoria porque e a chave de idempotencia — sem ela o
  // reenvio duplicaria o documento em vez de atualiza-lo.
  @Transform(({ value }) => idErpEntrada(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  idErpMovimentacao: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  numero?: number;

  // Aceita ISO com ou sem fuso. Sem fuso, e lida como hora de parede da loja —
  // ver `dataDoErp`. O Safira manda sem.
  @IsDateString()
  dataMovimentacao: string;

  @IsOptional()
  @Transform(({ value }) => idErpEntrada(value))
  @IsString()
  @MaxLength(50)
  idErpOperacao?: string;

  /**
   * O NOSSO UUID, quando o integrador ja o tem — pedido dele em 15/09/2026,
   * para o payload ficar igual ao de `/estoque`.
   *
   * VENCE o `idErp` do mesmo campo quando os dois vierem: o UUID e resposta
   * desta API, e o id do ERP e chave estrangeira que ainda pode nao ter
   * cadastro deste lado.
   *
   * UUID que nao existe e ERRO (400), e nao pendencia — ver
   * `ReferenciaInexistenteError`.
   */
  @IsOptional()
  // VAZIO VIRA AUSENTE — ver `uuidOuAusente`.
  @Transform(({ value }) => uuidOuAusente(value))
  @IsUUID()
  idOperacao?: string;

  @IsOptional()
  @Transform(({ value }) => idErpEntrada(value))
  @IsString()
  @MaxLength(50)
  idErpEmpresa?: string;

  /** O nosso UUID — vence o `idErpEmpresa`. Ver `idOperacao`. */
  @IsOptional()
  // VAZIO VIRA AUSENTE — ver `uuidOuAusente`.
  @Transform(({ value }) => uuidOuAusente(value))
  @IsUUID()
  idEmpresa?: string;

  @IsOptional()
  @Transform(({ value }) => idErpEntrada(value))
  @IsString()
  @MaxLength(50)
  idErpGrupoOrigem?: string;

  /** O nosso UUID — vence o `idErpGrupoOrigem`. Ver `idOperacao`. */
  @IsOptional()
  // VAZIO VIRA AUSENTE — ver `uuidOuAusente`.
  @Transform(({ value }) => uuidOuAusente(value))
  @IsUUID()
  idGrupoOrigem?: string;

  @IsOptional()
  @Transform(({ value }) => idErpEntrada(value))
  @IsString()
  @MaxLength(50)
  idErpGrupoDestino?: string;

  /** O nosso UUID — vence o `idErpGrupoDestino`. Ver `idOperacao`. */
  @IsOptional()
  // VAZIO VIRA AUSENTE — ver `uuidOuAusente`.
  @Transform(({ value }) => uuidOuAusente(value))
  @IsUUID()
  idGrupoDestino?: string;

  // As duas pontas do documento. Uma delas e a propria loja; qual e o terceiro
  // sai de `entrada`/`saida`, nao de comparar com um id chumbado aqui.
  @IsOptional()
  @Transform(({ value }) => idErpEntrada(value))
  @IsString()
  @MaxLength(50)
  idErpEntidadeOrigem?: string;

  @IsOptional()
  @Transform(({ value }) => idErpEntrada(value))
  @IsString()
  @MaxLength(50)
  idErpEntidadeDestino?: string;

  /**
   * As duas pontas pelo NOSSO UUID — pedido do Lucas em 16/09/2026, no lugar
   * do `clienteId` de 15/09.
   *
   * POLIMORFICAS: cada uma pode ser um cliente, um fornecedor, uma empresa do
   * grupo, um LOCAL DE ESTOQUE (24/09/2026) ou uma VENDEDORA (03/12/2026, a
   * consignacao que sai para ela). O UUID nao diz de qual tabela e, entao o
   * back procura nas cinco — UUID nao se repete entre tabelas, e no maximo uma
   * acha. Nao achando em nenhuma e 400, como todo UUID desta API.
   *
   * Vindo, VENCE o `idErpEntidade*` da mesma ponta e a deducao por
   * entrada/saida: o tipo encontrado ja diz qual ponta e o cliente.
   */
  @IsOptional()
  // VAZIO VIRA AUSENTE — ver `uuidOuAusente`.
  @Transform(({ value }) => uuidOuAusente(value))
  @IsUUID()
  idEntidadeOrigem?: string;

  /** A outra ponta. Ver `idEntidadeOrigem`. */
  @IsOptional()
  // VAZIO VIRA AUSENTE — ver `uuidOuAusente`.
  @Transform(({ value }) => uuidOuAusente(value))
  @IsUUID()
  idEntidadeDestino?: string;

  @IsOptional()
  @Transform(({ value }) => idErpEntrada(value))
  @IsString()
  @MaxLength(50)
  idErpVendedora?: string;

  /** O nosso UUID — vence o `idErpVendedora`. Ver `idOperacao`. */
  @IsOptional()
  // VAZIO VIRA AUSENTE — ver `uuidOuAusente`.
  @Transform(({ value }) => uuidOuAusente(value))
  @IsUUID()
  idVendedora?: string;

  // SEM @Min(0): documento de estorno pode vir negativo, e recusar por sinal
  // faria a movimentacao sumir.
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(-VALOR_MAXIMO)
  @Max(VALOR_MAXIMO)
  valor: number;

  /**
   * ========================================================================
   * O DESCONTO DO DOCUMENTO — 18/12/2026.
   *
   * A migração 46 dizia "o ERP não manda campo de desconto separado". Ele
   * passou a mandar, e as contas fecham nos dois níveis
   * (64.280 − 6.428 = 57.852 = `valor`).
   *
   * `valor` CONTINUA SENDO O LÍQUIDO. Isto aqui só ACRESCENTA o que não
   * existia — nenhuma leitura de receita, meta ou ranking muda de número.
   *
   * A GRAFIA É A DA CASA, e só ela. Ver o bloco em `MovimentacaoItemDto`: a
   * regra é a mesma, e lá está escrita por extenso, com o que acontece se o
   * integrador mandar a grafia antiga.
   * ========================================================================
   */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(-VALOR_MAXIMO)
  @Max(VALOR_MAXIMO)
  descontoValor?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(-VALOR_MAXIMO)
  @Max(VALOR_MAXIMO)
  valorSemDesconto?: number;

  @IsOptional()
  @Transform(({ value }) => booleanoEntrada(value))
  @IsBoolean()
  entrada?: boolean;

  @IsOptional()
  @Transform(({ value }) => booleanoEntrada(value))
  @IsBoolean()
  saida?: boolean;

  @IsOptional()
  @Transform(({ value }) => booleanoEntrada(value))
  @IsBoolean()
  ativo?: boolean;

  // SEM `ArrayMinSize(1)`, ao contrario de `RegistrarVendaDto`. La o minimo e
  // regra de negocio; aqui a tabela e espelho, e um documento sem linha e
  // informacao — inclusive a informacao de que algo esta errado do lado de la.
  // Recusar so o faria sumir.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => MovimentacaoItemDto)
  itens?: MovimentacaoItemDto[];

  // Idem. Das 24 movimentacoes do dump, OITO nao tem pagamento nenhum: as 6
  // devolucoes e duas vendas (1311720 e 1323919). Exigir ao menos um recusaria
  // um terco do que o ERP manda.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => MovimentacaoPagamentoDto)
  pagamentos?: MovimentacaoPagamentoDto[];
}
