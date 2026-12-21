import { Column, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/**
 * As datas PESSOAIS do cliente — RF20, migracao 85.
 *
 * NAO e o calendario da loja. Natal, Dia das Maes e Pascoa vivem em
 * `shared/tempo/datas-comemorativas.ts` e respondem outra pergunta ("quem
 * mais compra no Natal"). Aqui e o aniversario DELE e o casamento DELE.
 */
@Entity('clientes_eventos')
export class ClienteEventoOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'cliente_id', type: 'uuid' })
  clienteId: string;

  /** O idErp do TIPO. E por ele que a linha se casa — nunca pelo codigo. */
  @Column({ name: 'tipo_id_erp', type: 'varchar', length: 50 })
  tipoIdErp: string;

  /** O rotulo: 'ANIVER', 'CASAMENTO'. Serve para ler, nao para identificar. */
  @Column({ name: 'tipo_codigo_erp', type: 'varchar', length: 50, nullable: true })
  tipoCodigoErp: string | null;

  /**
   * `date` e nao `timestamptz`, e o tipo em TS e STRING de proposito.
   *
   * O driver devolve `date` como 'YYYY-MM-DD', sem hora e sem fuso. Virar
   * `Date` aqui reintroduziria exatamente o problema que a coluna evita: um
   * aniversario que anda um dia dependendo de onde o processo roda.
   */
  @Column({ type: 'date' })
  data: string;

  @UpdateDateColumn({ name: 'atualizado_em', type: 'timestamptz' })
  atualizadoEm: Date;

  @Column({ type: 'boolean', default: true })
  ativo: boolean;
}
