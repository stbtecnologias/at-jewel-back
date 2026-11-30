import { Column, Entity, PrimaryColumn } from 'typeorm';
import type { EstadoDestinatario } from '../../../../domain/ports/repositories/avisos-repository.port';

/**
 * Uma linha por vendedora de um aviso. Ver a migracao 78.
 *
 * A CHAVE E COMPOSTA (aviso_id, vendedora_id), sem id proprio: a mesma
 * vendedora nao pode aparecer duas vezes no mesmo recado, e deixar isso para
 * um `if` da aplicacao seria deixar a duplicata possivel.
 */
@Entity('avisos_destinatarios')
export class AvisoDestinatarioOrmEntity {
  @PrimaryColumn({ name: 'aviso_id', type: 'uuid' })
  avisoId: string;

  @PrimaryColumn({ name: 'vendedora_id', type: 'uuid' })
  vendedoraId: string;

  /**
   * PREVISTO nasce no preparo — e a previa gravada. O envio o troca pelo
   * resultado real, e e isso que deixa a Anastasia dizer quem NAO recebeu.
   */
  @Column({ type: 'varchar', length: 20 })
  estado: EstadoDestinatario;

  @Column({ name: 'enviado_em', type: 'timestamptz', nullable: true })
  enviadoEm: Date | null;
}
