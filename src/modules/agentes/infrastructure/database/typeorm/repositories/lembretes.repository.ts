import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThanOrEqual, Repository } from 'typeorm';
import type {
  DonoDoLembrete,
  ILembretesRepository,
  Lembrete,
  LembreteVencido,
} from '../../../../domain/ports/repositories/lembretes-repository.port';
import { LembreteOrmEntity } from '../entities/lembrete.orm-entity';

/** Os que ainda importam para o dono. Ver `listar` na porta. */
const ABERTOS = ['PENDENTE', 'PERDIDO'] as const;

/**
 * O DONO VIRA WHERE — e nunca um `if` depois de buscar.
 *
 * Uma funcao so, usada por TODOS os caminhos: e o que impede o recorte de ser
 * aplicado num e esquecido no vizinho, que foi a forma de erro que a auditoria
 * de 30/09 achou quatro vezes.
 */
function ondeMora(dono: DonoDoLembrete) {
  return dono.tipo === 'USUARIO'
    ? { donoId: dono.id }
    : { vendedoraId: dono.id };
}

@Injectable()
export class LembretesRepository implements ILembretesRepository {
  constructor(
    @InjectRepository(LembreteOrmEntity)
    private readonly repo: Repository<LembreteOrmEntity>,
  ) {}

  async guardar(
    dono: DonoDoLembrete,
    texto: string,
    quando: Date,
  ): Promise<Lembrete> {
    const salvo = await this.repo.save(
      this.repo.create({
        ...ondeMora(dono),
        texto,
        quando,
        estado: 'PENDENTE',
      }),
    );
    return paraDominio(salvo);
  }

  async listar(dono: DonoDoLembrete): Promise<Lembrete[]> {
    const linhas = await this.repo.find({
      where: { ...ondeMora(dono), estado: In([...ABERTOS]) },
      order: { quando: 'ASC' },
    });
    return linhas.map(paraDominio);
  }

  contarPendentes(dono: DonoDoLembrete): Promise<number> {
    return this.repo.count({
      where: { ...ondeMora(dono), estado: 'PENDENTE' },
    });
  }

  async remarcar(
    id: string,
    dono: DonoDoLembrete,
    quando: Date,
  ): Promise<boolean> {
    // ====================================================================
    // O DONO ENTRA NO WHERE, e nao num `if` antes.
    //
    // Assim um id que vaze — por log, por print, por engano — nao serve para
    // nada na mao de outra pessoa: a consulta simplesmente nao acha a linha.
    // Conferir depois de buscar daria o mesmo resultado hoje e deixaria de
    // dar no dia em que alguem acrescentasse um caminho novo.
    //
    // `PERDIDO` volta a `PENDENTE`: e o caso de "perdi aquele, joga para
    // amanha". ENVIADO e CANCELADO nao entram — remarcar o que ja aconteceu
    // seria criar um lembrete novo sem dizer.
    // ====================================================================
    const r = await this.repo.update(
      { id, ...ondeMora(dono), estado: In([...ABERTOS]) },
      { quando, estado: 'PENDENTE' },
    );
    return (r.affected ?? 0) > 0;
  }

  async cancelar(id: string, dono: DonoDoLembrete): Promise<boolean> {
    const r = await this.repo.update(
      { id, ...ondeMora(dono), estado: In([...ABERTOS]) },
      { estado: 'CANCELADO' },
    );
    return (r.affected ?? 0) > 0;
  }

  async adotar(vendedoraId: string, usuarioId: string): Promise<number> {
    // Um UPDATE so, e por isso idempotente: a segunda chamada nao acha mais
    // linha com `vendedora_id` e devolve zero, sem erro e sem efeito.
    const r = await this.repo.update(
      { vendedoraId },
      { vendedoraId: null, donoId: usuarioId },
    );
    return r.affected ?? 0;
  }

  async vencidos(agora: Date, limite: number): Promise<LembreteVencido[]> {
    const linhas = await this.repo.find({
      where: { estado: 'PENDENTE', quando: LessThanOrEqual(agora) },
      // Mais atrasado primeiro — ver o motivo na porta.
      order: { quando: 'ASC' },
      take: limite,
    });
    return linhas.map((o) => ({
      id: o.id,
      // O CHECK do banco garante exatamente um dos dois, entao a escolha aqui
      // e total — nao ha linha que caia fora destes dois casos.
      dono: (o.donoId
        ? { tipo: 'USUARIO', id: o.donoId }
        : { tipo: 'VENDEDORA', id: o.vendedoraId }) as DonoDoLembrete,
      texto: o.texto,
      quando: o.quando,
    }));
  }

  async fechar(id: string, estado: 'ENVIADO' | 'PERDIDO'): Promise<void> {
    // `enviadoEm` so no ENVIADO: em PERDIDO nada foi enviado, e gravar a hora
    // ali faria a coluna mentir para quem for investigar depois.
    await this.repo.update(
      { id },
      estado === 'ENVIADO'
        ? { estado, enviadoEm: new Date() }
        : { estado },
    );
  }
}

function paraDominio(o: LembreteOrmEntity): Lembrete {
  return { id: o.id, texto: o.texto, quando: o.quando, estado: o.estado };
}
