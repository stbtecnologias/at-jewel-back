import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { encryptedTransformer } from '../../../../../../shared/database/transformers/encrypted-column.transformer';
import type { EstadoAviso } from '../../../../domain/ports/repositories/avisos-repository.port';

/** Ver a migracao 78. */
@Entity('avisos')
@Index(['solicitanteId'])
@Index(['enviadoEm'])
export class AvisoOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /**
   * Quem escreveu o recado, e a unica chave por onde se le o rascunho.
   *
   * `admin_user_id` seria o nome de auditoria; aqui a palavra que importa e
   * SOLICITANTE, porque o alcance do envio sai da equipe dele.
   */
  @Column({ name: 'solicitante_id', type: 'uuid' })
  solicitanteId: string;

  /**
   * O codigo que ela repete para confirmar.
   *
   * Nao e segredo — e handshake: garante que nada sai sem alguem ter visto a
   * previa. O dono entra no WHERE junto do codigo.
   */
  @Column({ type: 'varchar', length: 12 })
  codigo: string;

  /**
   * [ENCRYPTED] O recado como a gestao escreveu.
   *
   * Sai byte a byte: nosso codigo monta o envelope, o modelo nao reescreve
   * nada. Cifrado porque e texto livre e e comunicacao interna da empresa.
   *
   * NUNCA VAI PARA LOG. So o id e as contagens.
   */
  @Column({ type: 'text', transformer: encryptedTransformer })
  texto: string;

  @Column({ type: 'varchar', length: 20 })
  estado: EstadoAviso;

  @CreateDateColumn({ name: 'criado_em', type: 'timestamptz' })
  criadoEm: Date;

  @Column({ name: 'enviado_em', type: 'timestamptz', nullable: true })
  enviadoEm: Date | null;
}
