import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import type {
  ClienteEvento,
  IClienteEventoRepository,
} from '../../../../domain/ports/repositories/cliente-evento-repository.port';
import { ClienteEventoOrmEntity } from '../entities/cliente-evento.orm-entity';

/**
 * As datas do cliente — RF20, migracao 85.
 *
 * ==========================================================================
 * A DATA ATRAVESSA ESTA FRONTEIRA COMO DIA, E NUNCA COMO INSTANTE.
 *
 * A coluna e `date` e o dominio carrega o dia como STRING 'YYYY-MM-DD'.
 * Entao aqui nao ha conversao nenhuma a fazer — e esse e o ponto.
 *
 * Entregar um `Date` ao driver deixaria a conversao por conta dele, e e ai
 * que o aniversario anda um dia: o classico 14/03 virando 13/03 porque o
 * processo converteu para UTC. Nao se escolhe o fuso certo para uma data que
 * nao tem fuso — tira-se o fuso do caminho.
 * ==========================================================================
 */
@Injectable()
export class ClienteEventoRepository implements IClienteEventoRepository {
  constructor(
    @InjectRepository(ClienteEventoOrmEntity)
    private readonly repo: Repository<ClienteEventoOrmEntity>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async listarDoCliente(clienteId: string): Promise<ClienteEvento[]> {
    const linhas = await this.repo.find({ where: { clienteId } });
    return linhas.map((l) => this.toDomain(l));
  }

  /**
   * SUBSTITUI a lista inteira do cliente, numa transacao.
   *
   * Apagar e gravar tem de ser uma coisa so: meia substituicao deixaria o
   * cliente sem as antigas e sem as novas, e ninguem perceberia ate chegar o
   * aniversario. Mesmo desenho dos itens do `PUT /movimentacoes`.
   */
  async substituir(
    clienteId: string,
    eventos: ClienteEvento[],
  ): Promise<ClienteEvento[]> {
    return this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(ClienteEventoOrmEntity);

      await repo.delete({ clienteId });

      // LISTA VAZIA E LIMPAR, e limpar ja aconteceu no delete. Um `save([])`
      // nao faz mal, mas gastar ida ao banco para nao gravar nada e ruido.
      if (eventos.length === 0) return [];

      const linhas = repo.create(
        eventos.map((e) => ({
          clienteId,
          tipoIdErp: e.tipoIdErp,
          tipoCodigoErp: e.tipoCodigoErp,
          data: e.data,
          ativo: e.ativo,
        })),
      );

      const salvas = await repo.save(linhas);
      return salvas.map((l) => this.toDomain(l));
    });
  }

  /**
   * O driver devolve `date` como 'YYYY-MM-DD', e e assim que ele segue.
   *
   * O `slice` existe porque driver e duble nem sempre concordam no formato: o
   * que importa e o DIA, e ele esta sempre nos dez primeiros caracteres.
   */
  private toDomain(linha: ClienteEventoOrmEntity): ClienteEvento {
    return {
      tipoIdErp: linha.tipoIdErp,
      tipoCodigoErp: linha.tipoCodigoErp,
      data: String(linha.data).slice(0, 10),
      ativo: linha.ativo,
    };
  }
}
