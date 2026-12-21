import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ehZeroDoDelphi } from '../../../../shared/erp/data-do-erp';
import {
  CLIENTE_EVENTO_REPOSITORY,
  CLIENTE_REPOSITORY,
} from '../../domain/ports/injection-tokens';
import type { IClienteRepository } from '../../domain/ports/repositories/cliente-repository.port';
import type {
  ClienteEvento,
  IClienteEventoRepository,
} from '../../domain/ports/repositories/cliente-evento-repository.port';

export interface EventoDoClienteInput {
  tipoIdErp: string;
  tipoCodigoErp?: string;
  data: string;
}

export interface SincronizarEventosClienteInput {
  idCliente: string;
  eventos?: EventoDoClienteInput[];
}

export interface SincronizarEventosClienteResultado {
  idCliente: string;
  /** O cliente nao tinha data nenhuma antes desta chamada. */
  criada: boolean;
  eventos: ClienteEvento[];
}

/**
 * AS DATAS DO CLIENTE — RF20, destravado em 18/12/2026.
 *
 * ==========================================================================
 * AUSENTE NAO E VAZIA, E ESSA DISTINCAO E O CORACAO DISTO AQUI.
 *
 *   `eventos` AUSENTE  -> nao mexe em nada
 *   `eventos` PRESENTE -> esta lista passa a ser a verdade do cliente
 *
 * E o `PATCH` da casa aplicado a uma colecao. Sem isso, um reenvio parcial
 * apagaria data em silencio — e o silencio aqui e total: quem ia reclamar e a
 * cliente que nao recebeu a mensagem de aniversario, e ela nao sabe que a
 * data existia.
 * ==========================================================================
 *
 * O CLIENTE VEM PELO NOSSO UUID — decisao dele em 18/12: *"o id do cliente e
 * ai apenas o nosso"*. Quem integra traduz antes, no `GET /clientes/iderp/:id`.
 *
 * CLIENTE INEXISTENTE DA 404 em vez de criar um pela metade. Foi a
 * propriedade que ele quis ao separar esta rota do `POST /clientes`: mandando
 * os clientes primeiro e as datas depois, o que chega fora de ordem APARECE.
 */
@Injectable()
export class SincronizarEventosClienteUseCase {
  private readonly logger = new Logger(SincronizarEventosClienteUseCase.name);

  constructor(
    @Inject(CLIENTE_REPOSITORY)
    private readonly clienteRepo: IClienteRepository,
    @Inject(CLIENTE_EVENTO_REPOSITORY)
    private readonly eventoRepo: IClienteEventoRepository,
  ) {}

  async execute(
    input: SincronizarEventosClienteInput,
  ): Promise<SincronizarEventosClienteResultado> {
    const cliente = await this.clienteRepo.buscarPorId(input.idCliente);
    if (!cliente) {
      throw new NotFoundException(
        `Cliente ${input.idCliente} nao encontrado. Envie os clientes antes das datas.`,
      );
    }

    const antes = await this.eventoRepo.listarDoCliente(input.idCliente);
    const criada = antes.length === 0;

    // NAO MEXE EM NADA. Ver o bloco do topo — e o teste que protege o dado.
    if (input.eventos === undefined) {
      return { idCliente: input.idCliente, criada, eventos: antes };
    }

    // ====================================================================
    // O ZERO DO DELPHI NAO VIRA ANIVERSARIO — migracao 46.
    //
    // '1899-12-30' chega do Safira significando "nao tem data", e a linha
    // simplesmente nao nasce: a coluna e NOT NULL porque evento sem data nao
    // e evento.
    //
    // O `dataDoErp` NAO basta aqui, e isso foi medido em 21/12: ele CONVERTE
    // o zero numa data valida, de proposito — o contrato dele e nao explodir.
    // Quem ingere precisa da outra pergunta, que e o `ehZeroDoDelphi`.
    //
    // Gravar o zero faria uma cliente que faz aniversario em 1899, e um dia
    // a agente falaria disso com ela.
    //
    // O DESCARTE E SILENCIOSO PARA QUEM ENVIA e contado no log: o
    // integrador manda o que o ERP deu, e recusar o documento inteiro por
    // causa de uma data vazia obrigaria ele a limpar o que nao e dele.
    // SO A CONTAGEM VAI AO LOG — data de aniversario com cliente e dado
    // pessoal.
    // ====================================================================
    const aGravar: ClienteEvento[] = [];
    for (const e of input.eventos) {
      if (ehZeroDoDelphi(e.data)) continue;
      // SO O DIA. O DTO ja garantiu que e ISO valida; o que vier depois do
      // 'T' e hora, e aniversario nao tem hora. Ver `data` na porta.
      const dia = e.data.trim().slice(0, 10);
      aGravar.push({
        tipoIdErp: e.tipoIdErp,
        tipoCodigoErp: e.tipoCodigoErp ?? null,
        data: dia,
        ativo: true,
      });
    }

    const descartados = input.eventos.length - aGravar.length;
    if (descartados > 0) {
      this.logger.warn(
        `${descartados} de ${input.eventos.length} datas vieram sem data (o zero do Delphi) e nao entraram.`,
      );
    }

    const eventos = await this.eventoRepo.substituir(input.idCliente, aGravar);
    return { idCliente: input.idCliente, criada, eventos };
  }
}
