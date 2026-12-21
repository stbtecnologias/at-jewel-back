import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';

/**
 * AS DATAS DO CLIENTE — RF20, destravado em 18/12/2026.
 *
 * ==========================================================================
 * A GRAFIA E A DA CASA, camelCase — e isso nao e preferencia estetica.
 *
 * O `main.ts` roda a ValidationPipe com `forbidNonWhitelisted: true`: campo
 * que este DTO nao declara NAO e ignorado, derruba o corpo inteiro com 400.
 * Em 18/12, no desconto, a grafia colada do integrador (`descontovalor`) fez
 * exatamente isso — e a decisao dele foi consertar quem envia, nao reabrir a
 * porta.
 *
 * Entao a grafia precisa ser combinada ANTES do primeiro envio. Esta e uma
 * das duas coisas que o integrador tem de saber de antemao; a outra e que o
 * cliente vem pelo NOSSO UUID.
 * ==========================================================================
 */

/** Uma data do cliente: o aniversario dele, o casamento dele. */
export class EventoDoClienteDto {
  /**
   * O idErp do TIPO no Safira, e e POR ELE que a linha se casa.
   *
   * O codigo abaixo e rotulo e pode ser renomeado; o id nao muda. Trocar os
   * dois de papel faria o upsert criar linha nova no dia em que o Safira
   * renomeasse ANIVER.
   */
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  tipoIdErp: string;

  /** O rotulo legivel: 'ANIVER', 'CASAMENTO'. Opcional — serve para ler. */
  @IsOptional()
  @IsString()
  @MaxLength(50)
  tipoCodigoErp?: string;

  /**
   * A data pessoal, em ISO.
   *
   * O '1899-12-30' que o Safira manda quando nao ha data — o zero do Delphi,
   * documentado na migracao 46 — passa por aqui (e data ISO valida) e e
   * barrado depois, pelo `dataDoErp()`. O DTO confere FORMATO; o significado
   * e do caso de uso.
   */
  @IsDateString()
  data: string;
}

export class SincronizarEventosClienteDto {
  /**
   * O cliente, pelo NOSSO UUID — decisao do Lucas em 18/12: *"o id do cliente
   * e ai apenas o nosso"*.
   *
   * A consequencia, e ela e do integrador: ele faz um `GET /clientes/iderp/:id`
   * antes, para traduzir o id do Safira no nosso. A rota existe e e isso que
   * ela faz.
   */
  @IsUUID()
  idCliente: string;

  /**
   * AUSENTE NAO E VAZIA, E A DIFERENCA E O QUE PROTEGE O DADO.
   *
   * Sem o campo, as datas do cliente ficam exatamente como estao — e o
   * `PATCH` da casa aplicado a uma colecao. Com o campo, esta lista passa a
   * ser a verdade daquele cliente: o que nao veio, sai.
   *
   * Sem essa distincao, um reenvio parcial apagaria data em silencio. E
   * silencio aqui e total: quem ia reclamar e a cliente que nao recebeu a
   * mensagem de aniversario, e ela nao sabe que a data existia.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => EventoDoClienteDto)
  eventos?: EventoDoClienteDto[];
}
