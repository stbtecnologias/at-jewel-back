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
  CanalDoLembrete,
  EstadoLembrete,
} from '../../../../domain/ports/repositories/lembretes-repository.port';

/** Ver a migracao 73. */
@Entity('lembretes')
@Index(['donoId', 'quando'])
@Index(['vendedoraId', 'quando'])
@Index(['quando'])
export class LembreteOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /**
   * O dono QUANDO A PESSOA TEM LOGIN DE PAINEL.
   *
   * `admin_user_id` no banco e `donoId` aqui de proposito: no codigo a palavra
   * que importa e DONO, e chamar de `adminUserId` convidaria a tratar como
   * "mais uma coluna de auditoria" — que e o que ela nao e.
   *
   * ======================================================================
   * DESDE A MIGRACAO 79 ELE E UM DOS DOIS DONOS POSSIVEIS, nunca os dois.
   *
   * O `ck_lembretes_um_dono` e um XOR no banco: ou este, ou `vendedoraId`.
   * Quem acumula vendedora e gestao grava AQUI mesmo falando pela Helena —
   * uma pessoa, uma lista. Quem resolve isso e a aplicacao; o CHECK so
   * garante que o resultado nunca seja ambiguo.
   * ======================================================================
   */
  @Column({ name: 'admin_user_id', type: 'uuid', nullable: true })
  donoId: string | null;

  /** O dono quando a pessoa e vendedora SEM login. Exclusivo com `donoId`. */
  @Column({ name: 'vendedora_id', type: 'uuid', nullable: true })
  vendedoraId: string | null;

  /**
   * [ENCRYPTED] O texto como a pessoa disse.
   *
   * Cifrado porque o conteudo e imprevisivel — hoje e o bolo da Faby, amanha e
   * uma consulta medica. E mais pessoal que o `relato` da vendedora, que ja e
   * cifrado.
   *
   * SEM HASH AO LADO, e a ausencia e deliberada: telefone ganha `*_hash` para
   * poder ser procurado por igualdade, e texto livre nao se procura assim. A
   * busca por "o lembrete da Faby" carrega os do dono e compara em memoria.
   */
  @Column({ type: 'text', transformer: encryptedTransformer })
  texto: string;

  @Column({ type: 'timestamptz' })
  quando: Date;

  /**
   * Por onde ela PEDIU — ver `CanalDoLembrete`. Sem default no banco, de
   * proposito: caminho que esquecer de dizer o canal quebra na hora, em vez
   * de gravar 'ANASTASIA' em silencio e trazer de volta o defeito da 80.
   */
  @Column({ type: 'varchar', length: 20 })
  canal: CanalDoLembrete;

  @Column({ type: 'varchar', length: 20 })
  estado: EstadoLembrete;

  @Column({ name: 'enviado_em', type: 'timestamptz', nullable: true })
  enviadoEm: Date | null;

  @CreateDateColumn({ name: 'criado_em', type: 'timestamptz' })
  criadoEm: Date;

  @UpdateDateColumn({ name: 'atualizado_em', type: 'timestamptz' })
  atualizadoEm: Date;
}
