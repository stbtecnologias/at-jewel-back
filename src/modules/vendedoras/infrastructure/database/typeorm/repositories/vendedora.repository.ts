import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { FindOptionsWhere, Repository } from 'typeorm';
import { Vendedora } from '../../../../domain/entities/vendedora.entity';
import {
  FiltroVendedora,
  IVendedoraRepository,
} from '../../../../domain/ports/repositories/vendedora-repository.port';
import { VendedoraOrmEntity } from '../entities/vendedora.orm-entity';

@Injectable()
export class VendedoraRepository implements IVendedoraRepository {
  constructor(
    @InjectRepository(VendedoraOrmEntity)
    private readonly repo: Repository<VendedoraOrmEntity>,
  ) {}

  async criar(v: Vendedora): Promise<Vendedora> {
    // A EQUIPE SÓ SE ESCREVE AQUI — ver `toOrm`. Na criação ela é a equipe
    // padrão; depois disso, quem a muda é o cadastro, por SQL.
    const row = this.repo.create({ ...this.toOrm(v), equipeId: v.equipeId });
    const saved = await this.repo.save(row);
    return this.toDomain(saved);
  }

  /**
   * A EQUIPE PADRAO — `null` quando nao da para saber qual e.
   *
   * ======================================================================
   * EXISTE PARA UM MODO DE FALHA SILENCIOSO — 23/10/2026.
   *
   * O recorte da gerente de vendas e a equipe dela, cadastrada em produção em
   * 23/10. O preco desse desenho e que vendedora SEM equipe nao aparece para
   * nenhuma gerente — e vendedora nova chega sozinha, pela API do ERP: 21 das
   * 23 nasceram assim em agosto/2026. Sem esta regra, a proxima sumiria do
   * painel da gerente e ninguem seria avisado.
   *
   * UMA SO EQUIPE ATIVA = NAO HA O QUE ESCOLHER, e e o caso da casa hoje.
   * Com duas (quando SP entrar), escolher seria adivinhar de qual time a
   * pessoa e — ai a vendedora nasce sem equipe e quem cadastra decide, que e
   * o comportamento de antes desta linha.
   * ======================================================================
   */
  async equipePadrao(): Promise<string | null> {
    const linhas = await this.repo.manager.query<{ id: string }[]>(
      `SELECT id FROM equipes WHERE ativo LIMIT 2`,
    );
    return linhas.length === 1 ? linhas[0].id : null;
  }

  async buscarPorId(id: string): Promise<Vendedora | null> {
    const row = await this.repo.findOne({ where: { id } });
    return row ? this.toDomain(row) : null;
  }

  async buscarPorIdErp(idErp: string): Promise<Vendedora | null> {
    const row = await this.repo.findOne({ where: { idErp } });
    return row ? this.toDomain(row) : null;
  }

  async buscarPorCodigoErp(codigoErp: string): Promise<Vendedora | null> {
    const row = await this.repo.findOne({ where: { codigoErp } });
    return row ? this.toDomain(row) : null;
  }

  async buscarPorEmailHash(hash: string): Promise<Vendedora | null> {
    const row = await this.repo.findOne({ where: { emailHash: hash } });
    return row ? this.toDomain(row) : null;
  }

  /**
   * ======================================================================
   * OLHA OS DOIS NUMEROS, E ISSO E O QUE A MIGRACAO 39 PEDIU POR ESCRITO.
   *
   * Ha um indice unico por COLUNA, mas nenhuma unicidade no CONJUNTO das
   * duas: nada no banco impede que o corporativo da Camila seja igual ao
   * PESSOAL da Beatriz. A trava fica aqui, na aplicacao — e olhar so o
   * interno deixaria essa colisao passar, virando ambiguidade de identidade
   * no canal.
   * ======================================================================
   */
  async buscarPorWhatsappHash(hash: string): Promise<Vendedora | null> {
    const row = await this.repo.findOne({
      where: [{ whatsappInternoHash: hash }, { whatsappExternoHash: hash }],
    });
    return row ? this.toDomain(row) : null;
  }

  /** A vendedora VINCULADA a um login — ver a porta. */
  async buscarPorAdminUserId(adminUserId: string): Promise<Vendedora | null> {
    const row = await this.repo.findOne({ where: { adminUserId } });
    return row ? this.toDomain(row) : null;
  }

  async proximoCodigoInterno(): Promise<string> {
    // Ordena pelo NUMERO e nao pelo texto: por texto, "VD-9" viria depois de
    // "VD-10" e a sequencia repetiria um codigo ja usado.
    //
    // ====================================================================
    // ESTA CONSULTA NASCEU QUEBRADA EM 08/09/2026 (53e2d39) e so foi vista
    // em 24/09, quando o Lucas cadastrou uma vendedora sem codigo e levou
    // "Erro interno do servidor".
    //
    // O template literal tinha sido ABERTO e nunca fechado: faltava o `$'`
    // do fim da regex, e a string engoliu o corpo do `listar` inteiro, que
    // aparecia duplicado adiante. O SQL que chegava ao Postgres terminava
    // em `createQueryBuilder('v')` — dai o `syntax error at or near "v"`.
    //
    // O `tsc` nunca acusou, e nao tinha como: template literal aceita
    // qualquer texto dentro. Sao 16 dias em producao sem ninguem notar,
    // porque vendedora sempre vinha com codigo do ERP — este caminho so
    // roda quando o cadastro nasce no CRM, sem codigo.
    // ====================================================================
    const linhas: { codigo_erp: string }[] = await this.repo.manager.query(
      `SELECT codigo_erp FROM vendedoras
        WHERE codigo_erp ~ '^VD-[0-9]+$'
        ORDER BY (substring(codigo_erp from 4))::int DESC
        LIMIT 1`,
    );
    const ultimo = linhas[0]
      ? Number(linhas[0].codigo_erp.slice(3))
      : 0;
    return `VD-${String(ultimo + 1).padStart(4, '0')}`;
  }

  async listar(filtros: FiltroVendedora): Promise<Vendedora[]> {
    // Filtro por especialidades exige operador @> (array contains), que
    // o FindOptionsWhere nao expressa diretamente — usar QueryBuilder.
    const qb = this.repo.createQueryBuilder('v');

    if (filtros.ativo !== undefined) qb.andWhere('v.ativo = :ativo', { ativo: filtros.ativo });
    if (filtros.tipo !== undefined) qb.andWhere('v.tipo = :tipo', { tipo: filtros.tipo });
    if (filtros.statusDisponibilidade !== undefined) {
      qb.andWhere('v.status_disponibilidade = :status', {
        status: filtros.statusDisponibilidade,
      });
    }
    if (filtros.especialidades !== undefined && filtros.especialidades.length > 0) {
      qb.andWhere('v.especialidades @> :esp::text[]', { esp: filtros.especialidades });
    }

    qb.orderBy('v.nome', 'ASC');
    const rows = await qb.getMany();
    return rows.map((r) => this.toDomain(r));
  }

  async atualizar(v: Vendedora): Promise<Vendedora> {
    if (!v.id) throw new Error('Vendedora sem id nao pode ser atualizada');
    await this.repo.update(v.id, this.toOrm(v));
    const refreshed = await this.repo.findOneByOrFail({ id: v.id });
    return this.toDomain(refreshed);
  }

  async remover(id: string): Promise<void> {
    await this.repo.delete(id);
  }

  /**
   * O QUE UM UPDATE PODE ESCREVER — e a `equipe_id` NÃO está aqui.
   *
   * ========================================================================
   * ISTO NASCEU DE UM ESTRAGO EM PRODUÇÃO, EM 23/10/2026, E DELE MESMO.
   *
   * Mapeei a coluna `equipe_id` de manhã, para a vendedora nova nascer na
   * equipe. O mapeamento valia para os DOIS caminhos — e `atualizar` monta a
   * entidade a partir da atual mais o PATCH, sem carregar a equipe. Resultado:
   * **todo update gravava `equipe_id = NULL`**.
   *
   * O deploy saiu às 14:10. Às 14:12 a sincronização do ERP tocou nas
   * vendedoras e apagou a equipe de 19 das 23 — o recorte da gerente, que
   * tinha sido cadastrado de manhã, durou duas horas. Ninguém acusou: a
   * coluna ficou nula, a tela ficou menor, e o único motivo de termos
   * descoberto foi um backup restaurado por outro motivo.
   *
   * ENTÃO A EQUIPE SAIU DAQUI. Quem a escreve é o `criar` (a equipe padrão) e
   * o cadastro por SQL. Nenhum PATCH pode apagá-la de novo — nem o do ERP,
   * nem o do painel, nem o próximo caminho que alguém escrever.
   * ========================================================================
   */
  private toOrm(v: Vendedora): Partial<VendedoraOrmEntity> {
    return {
      idErp: v.idErp,
      codigoErp: v.codigoErp,
      nome: v.nome,
      tipo: v.tipo,
      ativo: v.ativo,
      statusDisponibilidade: v.statusDisponibilidade,
      especialidades: v.especialidades,
      email: v.email,
      emailHash: v.emailHash,
      whatsappInterno: v.whatsappInterno,
      whatsappInternoHash: v.whatsappInternoHash,
      whatsappExterno: v.whatsappExterno,
      whatsappExternoHash: v.whatsappExternoHash,
      adminUserId: v.adminUserId,
    };
  }

  private toDomain(o: VendedoraOrmEntity): Vendedora {
    return Vendedora.create({
      id: o.id,
      idErp: o.idErp,
      codigoErp: o.codigoErp,
      nome: o.nome,
      tipo: o.tipo,
      ativo: o.ativo,
      statusDisponibilidade: o.statusDisponibilidade,
      especialidades: o.especialidades ?? [],
      email: o.email,
      emailHash: o.emailHash,
      whatsappInterno: o.whatsappInterno,
      whatsappInternoHash: o.whatsappInternoHash,
      whatsappExterno: o.whatsappExterno,
      whatsappExternoHash: o.whatsappExternoHash,
      adminUserId: o.adminUserId,
      equipeId: o.equipeId,
      criadoEm: o.criadoEm,
      atualizadoEm: o.atualizadoEm,
    });
  }
}
