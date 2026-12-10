import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type {
  Compromisso,
  CompromissoDeVendedora,
  CompromissoNaAgenda,
  CompromissoVencido,
  ComQuem,
  DonoDoCompromisso,
  ICompromissosRepository,
  MarcarCompromissoInput,
  TipoCompromisso,
} from '../../../../domain/ports/repositories/compromissos-repository.port';
import { CompromissoOrmEntity } from '../entities/compromisso.orm-entity';

/**
 * ===========================================================================
 * A PESSOA E UMA, E OS CHAPEUS SAO DOIS — e por isso o dono nao e um `=`.
 *
 * HOJE TODA ESCRITA E `VENDEDORA`: os quatro caminhos que gravam compromisso
 * (a Helena, a Anastasia marcando para a vendedora, o aviso da gestao e o
 * relogio) passam `{ tipo: VENDEDORA }`. `USUARIO` existe na porta porque a
 * LEITURA o aceita, e porque o dia em que a gestora marcar para si mesma ja
 * esta previsto — nao porque algum caminho use hoje. Nos LEMBRETES e
 * diferente: la quem tem login grava como USUARIO desde a migracao 79, e e de
 * la que vem o `adotar`.
 *
 * Mesmo assim a leitura NAO pode ser um `=` em `vendedora_id`, e e por isto:
 * a gerente recorta a equipe por `vendedora_id`, a vendedora pergunta pelo
 * telefone e a gestora que acumula os dois papeis chega como USUARIO. Se cada
 * uma lesse so a sua coluna, dois defeitos apareceriam, e os dois calados:
 *
 *   1. a vendedora que GANHA login depois perderia de vista o que marcou
 *      antes — a agenda se partiria em duas no dia do cadastro;
 *   2. a gerente, que recorta por `vendedora_id`, nao veria NADA da vendedora
 *      que tem login — e hoje as vendedoras tem.
 *
 * Nos lembretes o (1) foi resolvido depois, por uma rotina de ADOCAO que move
 * as linhas. Aqui a tabela nasce com a consulta certa, e nao ha o que mover
 * — nem se um dia a escrita passar a usar USUARIO:
 * `vendedoras.admin_user_id` e a AFIRMACAO de que e a mesma pessoa, feita no
 * cadastro, e e ela que a subconsulta le.
 * ===========================================================================
 */
/**
 * O QUE AINDA ESTA ABERTO NA AGENDA: `MARCADO` e `PERDIDO`.
 *
 * `PERDIDO` e o compromisso cujo TOQUE nao pode ser entregue — conta
 * desligada, vendedora desvinculada (ver o `fechar` do relogio). A visita
 * das 15h continua existindo: o que falhou foi o aviso. Entao ela CONTINUA
 * na listagem, como a migracao 83 promete em letras ("ele NAO sai da
 * listagem... compromisso que desaparece calado e a falha que isto existe
 * para evitar"), e continua podendo ser remarcada — o `remarcar` aceita os
 * dois estados desde que nasceu, e sem isto aquele ramo era inalcancavel.
 *
 * Molde: o `ABERTOS` dos lembretes (`PENDENTE` + `PERDIDO`).
 *
 * O INDICE DA EQUIPE NAO COBRE MAIS A CONSULTA INTEIRA:
 * `idx_compromissos_da_equipe` e parcial em `estado = 'MARCADO'` (migracao
 * 83, ja aplicada — e migracao aplicada nao se edita). Com os dois estados,
 * o planejador cai para varredura na leitura da GESTAO. Fica assim de
 * proposito: a tabela nasceu vazia e guarda poucas linhas por pessoa, e as
 * duas leituras da PESSOA — que sao as de todo dia — seguem cobertas por
 * `idx_compromissos_da_vendedora` e `idx_compromissos_do_usuario`, que NAO
 * sao parciais. Se um dia pesar, o conserto e uma migracao nova que recria
 * o indice da equipe sem o predicado.
 *
 * NAO VALE PARA O RELOGIO NEM PARA O TETO: `aTocar`, `aCobrar` e
 * `contarMarcados` querem so `MARCADO`. Tocar um perdido seria insistir no
 * aviso que ja falhou, e contar perdidos no teto recusaria a vendedora por
 * algo que ela nao fez.
 */
export function estadoAbertoNoWhere(alias: string): string {
  return `${alias}.estado IN ('MARCADO', 'PERDIDO')`;
}

/**
 * O VINCULO COM A VENDEDORA, NA LEITURA DA GESTAO.
 *
 * E a condicao do join com `vendedoras`, e o join e INNER de proposito.
 * Desde 10/12/2026 quem tem login e nao vende tambem tem agenda, e e este
 * INNER que a mantem fora da pergunta "como esta a agenda das vendedoras?":
 * os DOIS ramos exigem uma linha de `v`, entao compromisso cujo dono e um
 * login sem vendedora nenhuma nao casa com linha alguma.
 *
 * TROCAR POR LEFT ENTREGARIA A AGENDA DE QUEM NAO VENDE — a da administracao,
 * a do marketing, a dele — a qualquer pessoa com `analytics:read`. A decisao
 * de 10/12 e a oposta: a gestao le a agenda DAS VENDEDORAS.
 *
 * Os dois ramos existem porque a vendedora tem dois chapeus: a linha pode ter
 * nascido com `vendedora_id` (ela falando com a Helena) ou com
 * `admin_user_id` (ela falando no numero da gestao). Para a leitura da
 * gestao, as duas sao a agenda dela.
 */
export const VENDEDORA_DO_COMPROMISSO =
  '(c.vendedora_id = v.id OR (v.admin_user_id IS NOT NULL AND c.admin_user_id = v.admin_user_id))';

export function donoNoWhere(prefixo: string): string {
  const c = (coluna: string) => (prefixo ? `${prefixo}.${coluna}` : coluna);
  return (
    `(${c('admin_user_id')} = :donoId` +
    ` OR ${c('vendedora_id')} IN (SELECT v2.id FROM vendedoras v2 WHERE v2.admin_user_id = :donoId)` +
    ` OR ${c('vendedora_id')} = :donoId` +
    ` OR ${c('admin_user_id')} IN (SELECT v3.admin_user_id FROM vendedoras v3 WHERE v3.id = :donoId AND v3.admin_user_id IS NOT NULL))`
  );
}

/** O dono vira coluna na ESCRITA — ai sim exclusivo, por causa do XOR. */
function ondeGrava(dono: DonoDoCompromisso) {
  return dono.tipo === 'USUARIO'
    ? { donoId: dono.id, vendedoraId: null }
    : { donoId: null, vendedoraId: dono.id };
}

/**
 * O COM QUEM, de volta da linha.
 *
 * O nome sai de `com_quem_texto` e nao de um join: ele e gravado SEMPRE, e e o
 * que mantem a agenda legivel quando o cadastro sai (as FKs sao SET NULL).
 */
export function comQuemDaLinha(l: CompromissoOrmEntity): ComQuem {
  const nome = l.comQuemTexto ?? '';
  if (l.clienteId) return { tipo: 'CLIENTE', id: l.clienteId, nome };
  if (l.leadId) return { tipo: 'LEAD', id: l.leadId, nome };
  if (l.fornecedorId) {
    return { tipo: 'FORNECEDOR', id: l.fornecedorId, nome, lugar: l.lugar };
  }
  if (nome) return { tipo: 'TEXTO', nome };
  return { tipo: 'NINGUEM' };
}

function paraDominio(l: CompromissoOrmEntity): Compromisso {
  return {
    id: l.id,
    tipo: l.tipo,
    quando: l.quando,
    comQuem: comQuemDaLinha(l),
    assunto: l.assunto,
    lugar: l.lugar,
    estado: l.estado,
  };
}

/**
 * A OCASIAO VEM DO JOIN, e por isso a agenda nao usa `paraDominio` direto.
 *
 * O join e LEFT: compromisso sem atendimento (fornecedor, feira, lead) nao tem
 * ocasiao e isso nao e falta de dado.
 */
function paraAgenda(
  l: CompromissoOrmEntity,
  ocasiao: unknown,
): CompromissoNaAgenda {
  return {
    ...paraDominio(l),
    ocasiao: typeof ocasiao === 'string' && ocasiao ? ocasiao : null,
    atendimentoId: l.atendimentoId,
  };
}

function paraVencido(l: CompromissoOrmEntity): CompromissoVencido {
  return {
    id: l.id,
    dono: l.donoId
      ? { tipo: 'USUARIO', id: l.donoId }
      : { tipo: 'VENDEDORA', id: l.vendedoraId as string },
    canal: l.canal,
    tipo: l.tipo,
    quando: l.quando,
    comQuemNome: l.comQuemTexto,
    assunto: l.assunto,
    lugar: l.lugar,
  };
}

/**
 * O nome a guardar em `com_quem_texto` — sempre, inclusive com id ao lado.
 *
 * APARA NO TAMANHO DA COLUNA. `com_quem_texto` e `varchar(120)` (migracao
 * 83); `clientes.nome` e `fornecedores.nome` sao `varchar(255)`. O maior nome
 * do banco hoje tem 60 caracteres, entao nada estoura — mas quando um
 * estourar, o Postgres recusa a LINHA INTEIRA e ela ouve "nao marquei" sem
 * motivo que se possa explicar. Aparar perde o fim de um nome; recusar perde
 * o compromisso.
 */
const LIMITE_COM_QUEM_TEXTO = 120;

export function nomeDoComQuem(comQuem: ComQuem): string | null {
  if (comQuem.tipo === 'NINGUEM') return null;
  return comQuem.nome.trim().slice(0, LIMITE_COM_QUEM_TEXTO) || null;
}

@Injectable()
export class CompromissosRepository implements ICompromissosRepository {
  constructor(
    @InjectRepository(CompromissoOrmEntity)
    private readonly repo: Repository<CompromissoOrmEntity>,
  ) {}

  async marcar(input: MarcarCompromissoInput): Promise<Compromisso> {
    const { comQuem } = input;
    const salvo = await this.repo.save(
      this.repo.create({
        ...ondeGrava(input.dono),
        canal: input.canal,
        tipo: input.tipo,
        quando: input.quando,
        clienteId: comQuem.tipo === 'CLIENTE' ? comQuem.id : null,
        leadId: comQuem.tipo === 'LEAD' ? comQuem.id : null,
        fornecedorId: comQuem.tipo === 'FORNECEDOR' ? comQuem.id : null,
        comQuemTexto: nomeDoComQuem(comQuem),
        assunto: input.assunto,
        lugar: input.lugar,
        estado: 'MARCADO',
        notificarEm: input.notificarEm,
        cobrarEm: input.cobrarEm,
        atendimentoId: input.atendimentoId,
        criadoPor: input.criadoPor,
      }),
    );
    return paraDominio(salvo);
  }

  async listarDoDono(
    dono: DonoDoCompromisso,
    de: Date,
    ate: Date,
  ): Promise<CompromissoNaAgenda[]> {
    const { entities, raw } = await this.repo
      .createQueryBuilder('c')
      .leftJoin('atendimentos', 'a', 'a.id = c.atendimento_id')
      .addSelect('a.ocasiao', 'a_ocasiao')
      .where(donoNoWhere('c'), { donoId: dono.id })
      .andWhere('c.quando >= :de AND c.quando <= :ate', { de, ate })
      .andWhere(estadoAbertoNoWhere('c'))
      .orderBy('c.quando', 'ASC')
      .getRawAndEntities();
    return entities.map((e, i) => paraAgenda(e, raw[i]?.a_ocasiao));
  }

  /**
   * A leitura da GESTAO. O `innerJoin` com `vendedoras` e o que alcanca os dois
   * chapeus — e e por isso que ele nao e por `c.vendedora_id` so.
   *
   * `ids` nulo e a loja inteira; a lista e a equipe da gerente. Mesma convencao
   * do `recorteDeVendedoras`, para o recorte nao mudar de significado no
   * caminho.
   *
   * `getRawAndEntities` porque o nome da vendedora vem do join (cru) e o
   * `assunto` vem cifrado: lido no cru, ele voltaria ILEGIVEL — o transformer
   * so roda na entidade.
   */
  async listarDeVendedoras(
    ids: string[] | null,
    de: Date,
    ate: Date,
  ): Promise<CompromissoDeVendedora[]> {
    const qb = this.repo
      .createQueryBuilder('c')
      .innerJoin('vendedoras', 'v', VENDEDORA_DO_COMPROMISSO)
      .leftJoin('atendimentos', 'a', 'a.id = c.atendimento_id')
      .addSelect('v.id', 'v_id')
      .addSelect('v.nome', 'v_nome')
      .addSelect('a.ocasiao', 'a_ocasiao')
      .where('c.quando >= :de AND c.quando <= :ate', { de, ate })
      .andWhere(estadoAbertoNoWhere('c'))
      .orderBy('c.quando', 'ASC');

    if (ids !== null) {
      // Equipe cadastrada e vazia nao alcanca ninguem — e nao a loja inteira.
      if (ids.length === 0) return [];
      qb.andWhere('v.id IN (:...ids)', { ids });
    }

    const { entities, raw } = await qb.getRawAndEntities();
    return entities.map((e, i) => ({
      ...paraAgenda(e, raw[i]?.a_ocasiao),
      vendedoraId: String(raw[i].v_id),
      vendedoraNome: String(raw[i].v_nome ?? ''),
    }));
  }

  /**
   * ========================================================================
   * CONTA SO O QUE AINDA VEM, e o `desde` nao e enfeite.
   *
   * O teto existe para que uma colagem de agenda nao encha a lista que a
   * gerente le. Contando tudo que esta MARCADO, ele tambem contaria o que ja
   * aconteceu — e compromisso passado nao sai de MARCADO sozinho: ninguem
   * conclui nada, e a agenda e lida por janela, entao ele fica invisivel e
   * imortal.
   *
   * O efeito seria chegar ao teto DEVAGAR, por uso normal: cinquenta
   * compromissos ao longo de dois meses e a vendedora recusada para sempre,
   * com a agenda da semana vazia na tela. Aqui so conta o que ainda vem, que
   * e exatamente o que o teto protege.
   * ========================================================================
   */
  contarMarcados(dono: DonoDoCompromisso, desde: Date): Promise<number> {
    return this.repo
      .createQueryBuilder('c')
      .where(donoNoWhere('c'), { donoId: dono.id })
      .andWhere("c.estado = 'MARCADO'")
      .andWhere('c.quando >= :desde', { desde })
      .getCount();
  }

  /**
   * O DONO ENTRA NO WHERE, e nao num `if` antes — assim um id que vaze por log
   * ou print nao serve para nada na mao de outra pessoa: a consulta nao acha a
   * linha. Conferir depois de buscar daria o mesmo resultado hoje e deixaria de
   * dar no dia em que alguem acrescentasse um caminho novo.
   *
   * `PERDIDO` volta a `MARCADO`: e o caso de "perdi aquele, joga para amanha".
   * CONCLUIDO e CANCELADO nao entram — remarcar o que ja aconteceu seria
   * marcar outro sem dizer.
   */
  async remarcar(
    id: string,
    dono: DonoDoCompromisso,
    quando: Date,
    notificarEm: Date | null,
    cobrarEm: Date | null,
    dados?: {
      tipo: TipoCompromisso;
      assunto: string | null;
      lugar: string | null;
    },
  ): Promise<boolean> {
    const r = await this.repo
      .createQueryBuilder()
      .update(CompromissoOrmEntity)
      .set({
        quando,
        notificarEm,
        cobrarEm,
        notificadoEm: null,
        cobradoEm: null,
        estado: 'MARCADO',
        // O resto da linha so e tocado quando quem chama tem o que dizer:
        // espalhar `undefined` aqui apagaria o que estava gravado.
        ...(dados ?? {}),
      })
      .where('id = :id', { id })
      .andWhere(donoNoWhere(''), { donoId: dono.id })
      .andWhere("estado IN ('MARCADO', 'PERDIDO')")
      .execute();
    return (r.affected ?? 0) > 0;
  }

  async cancelar(id: string, dono: DonoDoCompromisso): Promise<boolean> {
    const r = await this.repo
      .createQueryBuilder()
      .update(CompromissoOrmEntity)
      .set({ estado: 'CANCELADO' })
      .where('id = :id', { id })
      .andWhere(donoNoWhere(''), { donoId: dono.id })
      .andWhere("estado IN ('MARCADO', 'PERDIDO')")
      .execute();
    return (r.affected ?? 0) > 0;
  }

  /**
   * MAIS ATRASADO PRIMEIRO, e a ordem importa: quando o processo volta de uma
   * queda, o lote tem de comecar por quem espera ha mais tempo — senao os mais
   * antigos ficam para tras a cada rodada e so eles viram PERDIDO.
   */
  async aTocar(agora: Date, limite: number): Promise<CompromissoVencido[]> {
    const linhas = await this.repo
      .createQueryBuilder('c')
      .where("c.estado = 'MARCADO'")
      .andWhere('c.notificado_em IS NULL')
      .andWhere('c.notificar_em IS NOT NULL AND c.notificar_em <= :agora', { agora })
      .orderBy('c.notificar_em', 'ASC')
      .take(limite)
      .getMany();
    return linhas.map(paraVencido);
  }

  async aCobrar(agora: Date, limite: number): Promise<CompromissoVencido[]> {
    const linhas = await this.repo
      .createQueryBuilder('c')
      .where("c.estado = 'MARCADO'")
      .andWhere('c.cobrado_em IS NULL')
      .andWhere('c.cobrar_em IS NOT NULL AND c.cobrar_em <= :agora', { agora })
      .orderBy('c.cobrar_em', 'ASC')
      .take(limite)
      .getMany();
    return linhas.map(paraVencido);
  }

  /**
   * O MARCADO daquele atendimento.
   *
   * Nao devolve a linha inteira de proposito: quem chama so precisa saber se
   * ja existe, para remarcar em vez de criar outra. Sem `assunto` nem `relato`
   * no caminho, nenhuma coluna cifrada e lida sem necessidade.
   */
  async buscarAbertoDoAtendimento(
    atendimentoId: string,
  ): Promise<{ id: string } | null> {
    const linha = await this.repo
      .createQueryBuilder('c')
      .select('c.id', 'id')
      .where('c.atendimento_id = :atendimentoId', { atendimentoId })
      .andWhere(estadoAbertoNoWhere('c'))
      .orderBy('c.quando', 'ASC')
      .limit(1)
      .getRawOne<{ id: string }>();
    return linha ?? null;
  }
  async marcarTocado(id: string): Promise<void> {
    await this.repo.update({ id }, { notificadoEm: new Date() });
  }

  async marcarCobrado(id: string): Promise<void> {
    await this.repo.update({ id }, { cobradoEm: new Date() });
  }

  async fechar(
    id: string,
    estado: 'CONCLUIDO' | 'PERDIDO',
    relato?: string | null,
  ): Promise<void> {
    await this.repo.update(
      { id },
      relato === undefined ? { estado } : { estado, relato },
    );
  }
}
