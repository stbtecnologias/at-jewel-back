import type { Meta } from '../../entities/meta.entity';
import type { TipoMeta } from '../../entities/enums';

export interface FiltroMeta {
  tipo?: TipoMeta;
  referenciaId?: string;
}

/**
 * A META COMO A LISTA A ENTREGA — 21/12/2026.
 *
 * A meta inteira mais o nome do alvo, para o cartao do painel poder dizer de
 * quem ele e. `referenciaNome` so vem preenchido em `POR_VENDEDORA`; nos
 * outros tres tipos e `null`, e tambem quando o uuid nao casa com vendedora
 * nenhuma — meta orfa continua na lista, so que sem rotulo.
 *
 * O nome NAO entra na entidade `Meta`: ela guarda invariante (meta especifica
 * exige referencia), e nome de vendedora e decoracao de leitura.
 */
export interface MetaComNome extends Meta {
  readonly referenciaNome: string | null;
}

export interface AtualizarMetaData {
  tipo?: TipoMeta;
  referenciaId?: string | null;
  valorAlvo?: number;
  prazo?: Date;
  descricao?: string | null;
}

export interface IMetaRepository {
  criar(meta: Meta): Promise<Meta>;
  listar(filtro: FiltroMeta): Promise<MetaComNome[]>;
  buscarPorId(id: string): Promise<Meta | null>;
  atualizar(id: string, dados: AtualizarMetaData): Promise<Meta>;
  remover(id: string): Promise<void>;
  // Soma o realizado (receita) atribuivel a meta, na janela criado_em -> prazo,
  // de acordo com o tipo (GLOBAL/POR_VENDEDORA/POR_CLIENTE/POR_PRODUTO).
  calcularRealizado(meta: Meta): Promise<number>;
}
