import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { encryptedTransformer } from '../../../../../../shared/database/transformers/encrypted-column.transformer';
import type {
  CanalDoCompromisso,
  EstadoCompromisso,
  TipoCompromisso,
} from '../../../../domain/ports/repositories/compromissos-repository.port';

/** Ver a migracao 83. */
@Entity('compromissos')
@Index(['donoId', 'quando'])
@Index(['vendedoraId', 'quando'])
@Index(['quando'])
export class CompromissoOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /**
   * O dono quando a pessoa tem login de painel. `admin_user_id` no banco e
   * `donoId` aqui, como no lembrete: no codigo a palavra que importa e DONO, e
   * `adminUserId` convidaria a tratar como coluna de auditoria.
   *
   * XOR com `vendedoraId` — `ck_compromissos_um_dono`.
   */
  @Column({ name: 'admin_user_id', type: 'uuid', nullable: true })
  donoId: string | null;

  /** O dono quando e vendedora SEM login. Exclusivo com `donoId`. */
  @Column({ name: 'vendedora_id', type: 'uuid', nullable: true })
  vendedoraId: string | null;

  /**
   * Por onde ela pediu. Sem default no banco de proposito: caminho que
   * esquecer de dizer o canal quebra na hora, em vez de gravar 'ANASTASIA'
   * calado e trazer de volta o defeito da migracao 80.
   */
  @Column({ type: 'varchar', length: 20 })
  canal: CanalDoCompromisso;

  @Column({ type: 'varchar', length: 20 })
  tipo: TipoCompromisso;

  /** A hora DO COMPROMISSO, nao a do aviso. */
  @Column({ type: 'timestamptz' })
  quando: Date;

  @Column({ name: 'cliente_id', type: 'uuid', nullable: true })
  clienteId: string | null;

  @Column({ name: 'lead_id', type: 'uuid', nullable: true })
  leadId: string | null;

  @Column({ name: 'fornecedor_id', type: 'uuid', nullable: true })
  fornecedorId: string | null;

  /**
   * O nome, SEMPRE — inclusive quando ha id ao lado.
   *
   * As FKs sao ON DELETE SET NULL: cadastro que sai nao apaga o compromisso
   * dela. Sem esta copia, a agenda emudeceria ("visita, 15h, com ninguem") no
   * dia em que alguem removesse um fornecedor.
   */
  @Column({ name: 'com_quem_texto', type: 'varchar', length: 120, nullable: true })
  comQuemTexto: string | null;

  /** [ENCRYPTED] Carrega intencao de cliente. */
  @Column({ type: 'text', nullable: true, transformer: encryptedTransformer })
  assunto: string | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  lugar: string | null;

  @Column({ type: 'varchar', length: 20 })
  estado: EstadoCompromisso;

  @Column({ name: 'notificar_em', type: 'timestamptz', nullable: true })
  notificarEm: Date | null;

  @Column({ name: 'notificado_em', type: 'timestamptz', nullable: true })
  notificadoEm: Date | null;

  @Column({ name: 'cobrar_em', type: 'timestamptz', nullable: true })
  cobrarEm: Date | null;

  @Column({ name: 'cobrado_em', type: 'timestamptz', nullable: true })
  cobradoEm: Date | null;

  /** [ENCRYPTED] O que ela contou depois. */
  @Column({ type: 'text', nullable: true, transformer: encryptedTransformer })
  relato: string | null;

  @Column({ name: 'atendimento_id', type: 'uuid', nullable: true })
  atendimentoId: string | null;

  @Column({ name: 'criado_por', type: 'uuid', nullable: true })
  criadoPor: string | null;

  @CreateDateColumn({ name: 'criado_em', type: 'timestamptz' })
  criadoEm: Date;

  @UpdateDateColumn({ name: 'atualizado_em', type: 'timestamptz' })
  atualizadoEm: Date;
}
