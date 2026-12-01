import { Inject, Injectable, Logger } from '@nestjs/common';
import { ADMIN_USER_REPOSITORY } from '../../../auth/domain/ports/injection-tokens';
import type { IAdminUserRepository } from '../../../auth/domain/ports/repositories/admin-user-repository.port';
import { WHATSAPP_GATEWAY } from '../../../atendimento/domain/ports/injection-tokens';
import type { IWhatsappGateway } from '../../../atendimento/domain/ports/whatsapp-gateway.port';
import { VENDEDORA_REPOSITORY } from '../../../vendedoras/domain/ports/injection-tokens';
import type { IVendedoraRepository } from '../../../vendedoras/domain/ports/repositories/vendedora-repository.port';
import { destinoDaVendedora } from '../../../vendedoras/domain/para-onde-falar';
import type { AgenteDaCasa } from '../../../atendimento/domain/agente-da-casa';
import { LEMBRETES_REPOSITORY } from '../../domain/ports/injection-tokens';
import type {
  CanalDoLembrete,
  DonoDoLembrete,
  ILembretesRepository,
  LembreteVencido,
} from '../../domain/ports/repositories/lembretes-repository.port';
import { quandoEmPalavras } from '../../../../shared/tempo/instante';

/** Quantos por rodada. Mesmo numero do disparo de pendencias. */
const LOTE = 50;

/**
 * Depois de quantas horas de atraso o lembrete deixa de valer.
 *
 * ==========================================================================
 * DOZE, E NAO SEIS COMO AS PENDENCIAS — a divergencia e de proposito.
 *
 * A pendencia de atendimento atrasada vira ruido: cobrar as 20h um contato
 * das 14h atrapalha mais do que ajuda, e a proxima rodada cobra de novo.
 *
 * O lembrete e o contrario. Ele nao se repete, e some-lo em silencio e
 * EXATAMENTE a falha que esta funcionalidade existe para evitar. Entao ele
 * chega atrasado, dizendo a hora original — quem pediu decide se ainda serve.
 *
 * O teto existe para o caso da queda longa: um lembrete de terca entregue na
 * quinta nao e lembrete, e susto. Passado ele, vira PERDIDO e aparece na
 * listagem dizendo que nao foi enviado — some da caixa de entrada, nao do
 * registro.
 * ==========================================================================
 */
const HORAS_MAXIMAS_ATRASO = 12;

type Desfecho = 'ENVIADO' | 'PERDIDO' | 'ADIADO';

/**
 * O CRON DOS LEMBRETES PESSOAIS — 30/09/2026.
 *
 * Molde: `DispararPendenciasUseCase`. O que muda e o destinatario (o proprio
 * dono, e nao a vendedora), o numero de origem (Anastasia) e a politica de
 * atraso, acima.
 */
@Injectable()
export class DispararLembretesUseCase {
  private readonly logger = new Logger(DispararLembretesUseCase.name);

  constructor(
    @Inject(LEMBRETES_REPOSITORY)
    private readonly lembretes: ILembretesRepository,
    @Inject(ADMIN_USER_REPOSITORY)
    private readonly admins: IAdminUserRepository,
    @Inject(VENDEDORA_REPOSITORY)
    private readonly vendedoras: IVendedoraRepository,
    @Inject(WHATSAPP_GATEWAY)
    private readonly whatsapp: IWhatsappGateway,
  ) {}

  async execute(
    agora = new Date(),
  ): Promise<{ enviados: number; perdidos: number }> {
    const vencidos = await this.lembretes.vencidos(agora, LOTE);
    if (vencidos.length === 0) return { enviados: 0, perdidos: 0 };

    let enviados = 0;
    let perdidos = 0;

    for (const lembrete of vencidos) {
      try {
        const desfecho = await this.disparar(lembrete, agora);
        if (desfecho === 'ENVIADO') enviados += 1;
        if (desfecho === 'PERDIDO') perdidos += 1;
      } catch (err) {
        // Um lembrete problematico nao trava a fila. Ele fica PENDENTE e volta
        // na proxima rodada — e, se o problema nao passar, o teto de atraso o
        // encerra em doze horas em vez de tentar para sempre.
        //
        // O TEXTO NAO ENTRA NO LOG, nem via `String(err)`: so o id e a
        // mensagem do erro.
        this.logger.error(
          `Falha ao disparar o lembrete ${lembrete.id}: ${err instanceof Error ? err.message : 'erro desconhecido'}`,
        );
      }
    }

    if (enviados > 0 || perdidos > 0) {
      this.logger.log(
        `Lembretes: ${enviados} enviado(s), ${perdidos} perdido(s).`,
      );
    }
    return { enviados, perdidos };
  }

  private async disparar(
    lembrete: LembreteVencido,
    agora: Date,
  ): Promise<Desfecho> {
    const atrasoMs = agora.getTime() - lembrete.quando.getTime();
    if (atrasoMs > HORAS_MAXIMAS_ATRASO * 60 * 60_000) {
      await this.lembretes.fechar(lembrete.id, 'PERDIDO');
      this.logger.warn(
        `Lembrete ${lembrete.id} perdido: ${Math.round(atrasoMs / 3_600_000)}h de atraso.`,
      );
      return 'PERDIDO';
    }

    const para = await this.paraOndeMandar(
      lembrete.dono,
      lembrete.canal,
      lembrete.id,
    );

    if (para === 'DESLIGADO') {
      await this.lembretes.fechar(lembrete.id, 'PERDIDO');
      return 'PERDIDO';
    }
    if (para === 'SEM_DESTINO') return 'ADIADO';

    const chatId = await this.whatsapp.resolverChatId(para.telefone);
    if (!chatId) {
      this.logger.warn(
        `Lembrete ${lembrete.id}: o telefone do dono nao tem conta de WhatsApp.`,
      );
      return 'ADIADO';
    }

    // O MESMO TEXTO DOS DOIS LADOS. Duas montagens divergiriam, e o sintoma
    // seria a vendedora receber um lembrete com outra cara que a gestao.
    await this.whatsapp.enviarTexto(
      chatId,
      montarTexto(lembrete, atrasoMs, agora),
      para.agente,
    );
    await this.lembretes.fechar(lembrete.id, 'ENVIADO');
    return 'ENVIADO';
  }

  /**
   * Para onde vai, e POR QUAL NUMERO.
   *
   * ========================================================================
   * O NUMERO IMPORTA TANTO QUANTO A HORA.
   *
   * O lembrete da vendedora tem de sair pela HELENA, que e o canal em que ela
   * responde. Pelo numero da Anastasia, a resposta dela cairia na gestao e ela
   * ouviria "me chama no outro numero" — a mesma razao do `avisar_vendedora`
   * desde 25/09.
   *
   * E QUEM MANDA E O CANAL, NAO O TIPO DO DONO — migracao 80. Quem acumula os
   * dois papeis tem dono USUARIO sempre, entao deduzir do dono fazia o pedido
   * da Helena voltar pela Anastasia. Na Aline Pinho, cujo login esta num
   * telefone DIFERENTE, isso entregava o aviso no outro aparelho.
   *
   * DESLIGADO -> PERDIDO; SEM_DESTINO -> ADIADO. A distincao e a da migracao
   * 77: adiar e para o que pode mudar sozinho (um telefone que entra no
   * cadastro); conta desativada nao volta por conta propria, e o lembrete
   * ficaria sendo reavaliado a cada rodada ate o teto de atraso o matar.
   *
   * E O LEMBRETE CONTINUA EXISTINDO, fechado como perdido — da para ver que
   * existiu, de quem era e que nao foi entregue.
   * ========================================================================
   */
  private async paraOndeMandar(
    dono: DonoDoLembrete,
    canal: CanalDoLembrete,
    lembreteId: string,
  ): Promise<{ telefone: string; agente: AgenteDaCasa } | 'DESLIGADO' | 'SEM_DESTINO'> {
    // ======================================================================
    // DONO VENDEDORA SO TEM UM CAMINHO, E O CANAL NAO MUDA ISSO.
    //
    // Ela nao tem login, entao nao ha telefone de gestao a procurar: ou sai
    // pela Helena, ou nao sai. Por isso este ramo vem ANTES do canal.
    //
    // E e por aqui que entra a linha que "nao existe": canal 'ANASTASIA' com
    // dono VENDEDORA nao nasce de uso — vendedora sem login nao alcanca
    // aquele canal —, mas NASCEU DE MIGRACAO, no backfill da 80, que carimbou
    // 'ANASTASIA' em tudo que ja estava na tabela. O que nasce de backfill
    // uma vez nasce de restauracao de backup na proxima. Desistir dela faria
    // o cron tentar por 12h e marcar PERDIDO com a pessoa ali, alcancavel.
    //
    // SEM LOGIN NAO HA PARA ONDE CAIR, entao aqui vale o criterio da 79
    // inteiro: desativada vira PERDIDO (conta desligada nao volta sozinha) e
    // sem WhatsApp vira ADIADO (o cadastro pode ganhar o numero).
    // ======================================================================
    if (dono.tipo === 'VENDEDORA') {
      const vendedora = await this.vendedoras.buscarPorId(dono.id);
      if (!vendedora) {
        this.logger.warn(
          `Lembrete ${lembreteId}: a vendedora nao esta mais no cadastro.`,
        );
        return 'SEM_DESTINO';
      }
      if (!vendedora.ativo) {
        this.logger.warn(
          `Lembrete ${lembreteId} perdido: a vendedora esta desativada.`,
        );
        return 'DESLIGADO';
      }
      // Corporativo primeiro, pessoal como queda — a MESMA funcao do recado e
      // do `avisar_vendedora`, e nao uma segunda regra que discordaria um dia.
      const destino = destinoDaVendedora(vendedora);
      if (!destino) {
        this.logger.warn(
          `Lembrete ${lembreteId}: a vendedora nao tem WhatsApp cadastrado.`,
        );
        return 'SEM_DESTINO';
      }
      return { telefone: destino.numero, agente: 'ELENA' };
    }

    // ======================================================================
    // DONO USUARIO QUE PEDIU PELA HELENA: a vendedora VINCULADA a ele — que
    // e a mesma pessoa, so com o outro chapeu.
    // ======================================================================
    if (canal === 'HELENA') {
      const vendedora = await this.vendedoras.buscarPorAdminUserId(dono.id);
      const destino = vendedora?.ativo ? destinoDaVendedora(vendedora) : null;
      if (destino) return { telefone: destino.numero, agente: 'ELENA' };

      // ==================================================================
      // NAO DEU PELA HELENA, MAS HA LOGIN: CAI NELE — achado na revisao.
      //
      // O vinculo some (alguem limpa o campo na tela de vendedoras), ou a
      // LINHA DE VENDEDORA e desativada enquanto a pessoa continua na casa.
      // Desistir aqui perderia o lembrete de alguem que o sistema alcanca
      // todo dia pela Anastasia — e desativar a linha de vendedora da
      // Nathalia mataria METADE da lista dela, calada.
      // ==================================================================
      this.logger.warn(
        `Lembrete ${lembreteId}: sem vendedora alcancavel — caindo no login.`,
      );
    }

    // ======================================================================
    // O LOGIN: o caminho da Anastasia, e a queda do caminho acima.
    //
    // E AQUI QUE A MIGRACAO 77 VALE INTEIRA: conta desligada nao recebe, e
    // isso independe do canal. A pessoa saiu da casa; nao ha para onde cair.
    // ======================================================================
    const usuario = await this.admins.findById(dono.id);

    if (usuario && !usuario.ativo) {
      this.logger.warn(
        `Lembrete ${lembreteId} perdido: o dono esta desativado.`,
      );
      return 'DESLIGADO';
    }
    if (!usuario?.telefone) {
      this.logger.warn(
        `Lembrete ${lembreteId}: o dono nao tem telefone cadastrado.`,
      );
      return 'SEM_DESTINO';
    }
    return { telefone: usuario.telefone, agente: 'ANASTASIA' };
  }
}

/**
 * O texto do lembrete, montado AQUI e nao pelo modelo.
 *
 * O conteudo e o que a pessoa escreveu, palavra por palavra — reescrever
 * "passar na Faby e pegar o bolo" como "comparecer ao estabelecimento" seria
 * devolver um lembrete que ela nao reconhece.
 *
 * O ATRASO E DITO, e nao escondido. Quem recebe as 11h um lembrete das 9h
 * precisa saber que sao 9h que passaram, senao age como se fosse agora.
 */
export function montarTexto(
  lembrete: { texto: string; quando: Date },
  atrasoMs: number,
  agora: Date,
): string {
  // Um minuto de folga: o cron roda a cada minuto, entao "na hora" nunca e
  // exato, e anunciar atraso de 40 segundos seria ruido.
  const atrasado = atrasoMs > 60_000;
  return atrasado
    ? `Lembrete de ${quandoEmPalavras(lembrete.quando, agora)}, que só chegou agora: ${lembrete.texto}`
    : `Lembrete: ${lembrete.texto}`;
}
