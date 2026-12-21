import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { FindOptionsWhere, Repository } from 'typeorm';
import { Meta } from '../../../../domain/entities/meta.entity';
import type {
  AtualizarMetaData,
  FiltroMeta,
  IMetaRepository,
  MetaComNome,
} from '../../../../domain/ports/repositories/meta-repository.port';
import { MetaOrmEntity } from '../entities/meta.orm-entity';
import {
  itemAssinado,
  totalVendido,
} from '../../../../../../shared/database/sql/movimentacao-como-venda';

@Injectable()
export class MetaRepository implements IMetaRepository {
  constructor(
    @InjectRepository(MetaOrmEntity)
    private readonly repo: Repository<MetaOrmEntity>,
  ) {}

  async criar(meta: Meta): Promise<Meta> {
    const entity = this.repo.create(this.toOrm(meta));
    const saved = await this.repo.save(entity);
    return this.toDomain(saved);
  }

  /**
   * A LISTA LEVA O NOME DA VENDEDORA JUNTO — 21/12/2026.
   *
   * Tres cartoes iguais na tela, dois com o mesmo alvo e o mesmo prazo, e
   * nenhum jeito de saber de quem era qual: *"as metas eu nao sei de quem
   * sao"*. O dono sempre esteve certo no banco — faltava a traducao.
   *
   * SAO DUAS CONSULTAS, e nao um join: a primeira segue sendo o `find` de
   * sempre, para que `toDomain` continue cuidando dos tipos (o `valor_alvo`
   * volta do Postgres como texto), e a segunda busca TODOS os nomes de uma
   * vez. Uma por cartao faria desta tela mais um N+1.
   */
  async listar(filtro: FiltroMeta): Promise<MetaComNome[]> {
    const where: FindOptionsWhere<MetaOrmEntity> = {};
    if (filtro.tipo !== undefined) where.tipo = filtro.tipo;
    if (filtro.referenciaId !== undefined) where.referenciaId = filtro.referenciaId;

    const rows = await this.repo.find({ where, order: { prazo: 'ASC' } });
    const nomes = await this.nomesDasVendedoras(rows);

    return rows.map((r) => ({
      ...this.toDomain(r),
      // Ausente no mapa = vendedora que nao existe mais. Fica `null`, e a meta
      // continua na lista: o alvo e o progresso dela nao dependem do rotulo.
      referenciaNome:
        r.tipo === 'POR_VENDEDORA' && r.referenciaId
          ? (nomes.get(r.referenciaId) ?? null)
          : null,
    }));
  }

  /**
   * Os nomes das vendedoras apontadas por estas metas, numa consulta so.
   *
   * Sem nenhuma meta de vendedora a consulta nem acontece — o caso comum de
   * uma casa que so tem meta global.
   */
  private async nomesDasVendedoras(
    rows: MetaOrmEntity[],
  ): Promise<Map<string, string>> {
    const ids = [
      ...new Set(
        rows
          .filter((r) => r.tipo === 'POR_VENDEDORA' && r.referenciaId)
          .map((r) => r.referenciaId as string),
      ),
    ];
    if (ids.length === 0) return new Map();

    const achadas = await this.repo.manager.query<
      { id: string; nome: string }[]
    >(`SELECT id, nome FROM vendedoras WHERE id = ANY($1::uuid[])`, [ids]);

    return new Map(achadas.map((v) => [v.id, v.nome]));
  }

  async buscarPorId(id: string): Promise<Meta | null> {
    const row = await this.repo.findOneBy({ id });
    return row ? this.toDomain(row) : null;
  }

  async atualizar(id: string, dados: AtualizarMetaData): Promise<Meta> {
    const patch: Partial<MetaOrmEntity> = {};
    if (dados.tipo !== undefined) patch.tipo = dados.tipo;
    if (dados.referenciaId !== undefined) patch.referenciaId = dados.referenciaId;
    if (dados.valorAlvo !== undefined) patch.valorAlvo = dados.valorAlvo.toString();
    if (dados.prazo !== undefined) patch.prazo = dados.prazo;
    if (dados.descricao !== undefined) patch.descricao = dados.descricao;

    await this.repo.update(id, patch);
    const atualizado = await this.repo.findOneByOrFail({ id });
    return this.toDomain(atualizado);
  }

  async remover(id: string): Promise<void> {
    await this.repo.delete(id);
  }

  /**
   * O REALIZADO VEM DA MOVIMENTACAO — 01/10/2026.
   *
   * ======================================================================
   * ELE LIA `vendas`, QUE TEM ZERO LINHAS.
   *
   * Nada escreve naquela tabela: o ERP manda movimentacao. Toda meta mostraria
   * 0% de progresso por mais que a loja vendesse — e ninguem percebeu porque
   * `metas` tambem esta vazia. Mesma causa do Analytics: a migracao de 25/09
   * virou a tela de Vendas e deixou o resto para tras.
   * ======================================================================
   *
   * A DEVOLUCAO ABATE, e aqui pesa mais que no resto: a peca que voltou nao
   * pode seguir contando para a meta de quem a vendeu. Vale para os quatro
   * tipos — inclusive POR_PRODUTO, porque a devolucao TEM itens (126 linhas em
   * 101 documentos).
   *
   * A JANELA e a mesma de antes: da criacao da meta ate o prazo.
   */
  async calcularRealizado(meta: Meta): Promise<number> {
    const inicio = meta.criadoEm ?? new Date(0);
    const fim = meta.prazo;

    // POR_PRODUTO soma os itens; os demais somam o total do documento.
    if (meta.tipo === 'POR_PRODUTO') {
      const rows = await this.repo.manager.query<{ total: number }[]>(
        `
        SELECT COALESCE(SUM(${itemAssinado('m', 'i')}), 0)::float AS total
        FROM movimentacoes_itens i
        JOIN movimentacoes m ON m.id = i.movimentacao_id AND m.ativo
        WHERE i.ativo
          AND i.produto_id = $1
          AND m.data_movimentacao BETWEEN $2 AND $3
        `,
        [meta.referenciaId, inicio, fim],
      );
      return rows[0]?.total ?? 0;
    }

    const params: unknown[] = [inicio, fim];
    let filtro = '';
    if (meta.tipo === 'POR_VENDEDORA') {
      filtro = 'AND m.vendedora_id = $3';
      params.push(meta.referenciaId);
    } else if (meta.tipo === 'POR_CLIENTE') {
      filtro = 'AND m.cliente_id = $3';
      params.push(meta.referenciaId);
    }

    const rows = await this.repo.manager.query<{ total: number }[]>(
      `
      -- O MESMO NUMERO DO CARD AO LADO — 19/11/2026. Se a meta medisse o
      -- liquido e o card mostrasse o vendido, a tela discordaria de si
      -- mesma no mesmo cabecalho. Ver 'totalVendido'.
      SELECT COALESCE(${totalVendido('m')}, 0)::float AS total
      FROM movimentacoes m
      WHERE m.ativo AND m.data_movimentacao BETWEEN $1 AND $2 ${filtro}
      `,
      params,
    );
    return rows[0]?.total ?? 0;
  }

  private toOrm(m: Meta): Partial<MetaOrmEntity> {
    return {
      ...(m.id ? { id: m.id } : {}),
      tipo: m.tipo,
      referenciaId: m.referenciaId,
      valorAlvo: m.valorAlvo.toString(),
      prazo: m.prazo,
      descricao: m.descricao,
    };
  }

  private toDomain(o: MetaOrmEntity): Meta {
    return Meta.create({
      id: o.id,
      tipo: o.tipo,
      referenciaId: o.referenciaId,
      valorAlvo: Number(o.valorAlvo),
      prazo: o.prazo,
      descricao: o.descricao,
      criadoEm: o.criadoEm,
      atualizadoEm: o.atualizadoEm,
    });
  }
}
