import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, MoreThanOrEqual, Repository } from 'typeorm';
import type {
  Aviso,
  Destinatario,
  IAvisosRepository,
  ResultadoDestinatario,
} from '../../../../domain/ports/repositories/avisos-repository.port';
import { AvisoOrmEntity } from '../entities/aviso.orm-entity';
import { AvisoDestinatarioOrmEntity } from '../entities/aviso-destinatario.orm-entity';

@Injectable()
export class AvisosRepository implements IAvisosRepository {
  constructor(
    @InjectRepository(AvisoOrmEntity)
    private readonly repo: Repository<AvisoOrmEntity>,
  ) {}

  async rascunhar(
    solicitanteId: string,
    texto: string,
    codigo: string,
    alvos: string[],
    semWhatsapp: string[] = [],
  ): Promise<Aviso> {
    // ====================================================================
    // UMA TRANSACAO, e nao tres escritas soltas.
    //
    // Sem ela, uma falha entre apagar o rascunho velho e inserir o novo
    // deixaria a pessoa SEM rascunho nenhum e com o codigo novo ja dito na
    // conversa — ela mandaria o codigo e ouviria que nao existe previa,
    // exatamente o estado que a tabela existe para evitar.
    //
    // O DELETE vem antes do INSERT por causa do indice unico parcial: dois
    // rascunhos da mesma pessoa nao cabem, e o banco recusaria o segundo.
    // ====================================================================
    return this.repo.manager.transaction(async (m) => {
      await m.delete(AvisoOrmEntity, { solicitanteId, estado: 'RASCUNHO' });

      const salvo = await m.save(
        m.create(AvisoOrmEntity, {
          solicitanteId,
          texto,
          codigo,
          estado: 'RASCUNHO',
          enviadoEm: null,
        }),
      );

      // AS DUAS LISTAS NASCEM JUNTAS. A sem WhatsApp entra JA FECHADA — a
      // previa citou essa vendedora, entao o registro tem de cita-la, e
      // `previstos` nao a devolve, entao nada e enviado a ela.
      const linhas = [
        ...alvos.map((vendedoraId) => ({
          avisoId: salvo.id,
          vendedoraId,
          estado: 'PREVISTO' as const,
          enviadoEm: null,
        })),
        ...semWhatsapp.map((vendedoraId) => ({
          avisoId: salvo.id,
          vendedoraId,
          estado: 'SEM_WHATSAPP' as const,
          // Sem hora: nada foi enviado, e gravar a hora faria a coluna mentir.
          enviadoEm: null,
        })),
      ];
      if (linhas.length > 0) {
        await m.insert(AvisoDestinatarioOrmEntity, linhas);
      }

      return paraDominio(salvo);
    });
  }

  async rascunhoDoDono(solicitanteId: string): Promise<Aviso | null> {
    // E NO MAXIMO UM: o indice unico parcial da migracao 78 garante.
    const linha = await this.repo.findOne({
      where: { solicitanteId, estado: 'RASCUNHO' },
    });
    return linha ? paraDominio(linha) : null;
  }

  async rascunhoPorCodigo(
    solicitanteId: string,
    codigo: string,
  ): Promise<Aviso | null> {
    // O DONO E O ESTADO ENTRAM NO WHERE, nao num `if` depois de buscar.
    //
    // O dono porque um codigo vazado na conversa nao pode servir na mao de
    // outra pessoa. O estado porque e ele quem impede o reenvio: depois de
    // ENVIADO esta consulta simplesmente nao acha a linha, e nao existe outro
    // caminho de leitura por codigo.
    const linha = await this.repo.findOne({
      where: { solicitanteId, codigo, estado: 'RASCUNHO' },
    });
    return linha ? paraDominio(linha) : null;
  }

  async destinatarios(avisoId: string): Promise<Destinatario[]> {
    const linhas = await this.tabelaDeDestinatarios().find({
      where: { avisoId },
      // Ordem ESTAVEL, mas e a da chave (uuid) e nao a do cadastro. Quem
      // mostra nome para gente ordena por nome — ver a porta.
      order: { vendedoraId: 'ASC' },
    });
    return linhas.map((l) => ({
      vendedoraId: l.vendedoraId,
      estado: l.estado,
      enviadoEm: l.enviadoEm,
    }));
  }

  async fecharDestinatario(
    avisoId: string,
    vendedoraId: string,
    estado: ResultadoDestinatario,
  ): Promise<void> {
    // `enviadoEm` so no ENVIADO: em SEM_WHATSAPP e FALHOU nada chegou, e
    // gravar a hora ali faria a coluna mentir para quem investigar depois.
    await this.tabelaDeDestinatarios().update(
      { avisoId, vendedoraId },
      estado === 'ENVIADO' ? { estado, enviadoEm: new Date() } : { estado },
    );
  }

  async descartarRascunho(avisoId: string): Promise<void> {
    // O `estado` no WHERE: descartar nao pode tocar num aviso que ja saiu.
    await this.repo.update(
      { id: avisoId, estado: 'RASCUNHO' },
      { estado: 'CANCELADO' },
    );
  }

  async reservar(avisoId: string): Promise<boolean> {
    // O `estado = 'RASCUNHO'` NO WHERE E A TRAVA. Dois envios simultaneos com
    // o mesmo codigo chegam aqui; o primeiro afeta uma linha, o segundo afeta
    // zero e desiste. Conferir depois de buscar nao serviria: a janela entre a
    // leitura e o UPDATE e exatamente onde o envio duplo cabia.
    const r = await this.repo.update(
      { id: avisoId, estado: 'RASCUNHO' },
      { estado: 'ENVIADO', enviadoEm: new Date() },
    );
    return (r.affected ?? 0) > 0;
  }

  async enviados(
    solicitanteId: string,
    desde: Date,
    limite: number,
  ): Promise<{ aviso: Aviso; destinatarios: Destinatario[] }[]> {
    const avisos = await this.repo.find({
      where: {
        solicitanteId,
        estado: 'ENVIADO',
        enviadoEm: MoreThanOrEqual(desde),
      },
      order: { enviadoEm: 'DESC' },
      take: limite,
    });
    if (avisos.length === 0) return [];

    // Uma consulta para todas as destinatarias, e nao uma por aviso: o teto
    // de `limite` avisos viraria `limite` idas ao banco.
    const linhas = await this.tabelaDeDestinatarios().find({
      where: { avisoId: In(avisos.map((a) => a.id)) },
      order: { vendedoraId: 'ASC' },
    });

    const porAviso = new Map<string, Destinatario[]>();
    for (const l of linhas) {
      const lista = porAviso.get(l.avisoId) ?? [];
      lista.push({
        vendedoraId: l.vendedoraId,
        estado: l.estado,
        enviadoEm: l.enviadoEm,
      });
      porAviso.set(l.avisoId, lista);
    }

    return avisos.map((a) => ({
      aviso: paraDominio(a),
      destinatarios: porAviso.get(a.id) ?? [],
    }));
  }

  private tabelaDeDestinatarios(): Repository<AvisoDestinatarioOrmEntity> {
    return this.repo.manager.getRepository(AvisoDestinatarioOrmEntity);
  }
}

function paraDominio(o: AvisoOrmEntity): Aviso {
  return {
    id: o.id,
    codigo: o.codigo,
    texto: o.texto,
    estado: o.estado,
    criadoEm: o.criadoEm,
    enviadoEm: o.enviadoEm,
  };
}
