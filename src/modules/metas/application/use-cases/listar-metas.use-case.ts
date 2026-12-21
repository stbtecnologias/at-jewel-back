import { Inject, Injectable } from '@nestjs/common';
import { META_REPOSITORY } from '../../domain/ports/injection-tokens';
import type {
  FiltroMeta,
  IMetaRepository,
  MetaComNome,
} from '../../domain/ports/repositories/meta-repository.port';

@Injectable()
export class ListarMetasUseCase {
  constructor(
    @Inject(META_REPOSITORY)
    private readonly repo: IMetaRepository,
  ) {}

  // Devolve `MetaComNome`, e nao `Meta`: o cartao do painel precisa do nome da
  // vendedora, e um retorno tipado como `Meta` escondia o campo de quem chama.
  async execute(filtro: FiltroMeta): Promise<MetaComNome[]> {
    return this.repo.listar(filtro);
  }
}
