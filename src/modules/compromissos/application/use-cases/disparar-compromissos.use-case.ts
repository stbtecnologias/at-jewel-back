import { Inject, Injectable, Logger } from '@nestjs/common';
import { ADMIN_USER_REPOSITORY } from '../../../auth/domain/ports/injection-tokens';
import type { IAdminUserRepository } from '../../../auth/domain/ports/repositories/admin-user-repository.port';
import { WHATSAPP_GATEWAY } from '../../../atendimento/domain/ports/injection-tokens';
import type { IWhatsappGateway } from '../../../atendimento/domain/ports/whatsapp-gateway.port';
import type { AgenteDaCasa } from '../../../atendimento/domain/agente-da-casa';
import { VENDEDORA_REPOSITORY } from '../../../vendedoras/domain/ports/injection-tokens';
import type { IVendedoraRepository } from '../../../vendedoras/domain/ports/repositories/vendedora-repository.port';
import { destinoDaVendedora } from '../../../vendedoras/domain/para-onde-falar';
import { quandoEmPalavras } from '../../../../shared/tempo/instante';
import { rotuloDoTipo } from '../consultar-compromissos.use-case';
import { COMPROMISSOS_REPOSITORY } from '../../domain/ports/injection-tokens';
import type {
  CanalDoCompromisso,
  CompromissoVencido,
  DonoDoCompromisso,
  ICompromissosRepository,
} from '../../domain/ports/repositories/compromissos-repository.port';

/** Quantos por rodada, de cada fila. O mesmo numero dos lembretes. */
const LOTE = 50;

/**
 * Depois de quantas horas a COBRANCA deixa de valer.
 *
 * ==========================================================================
 * SEIS, como as pendencias de atendimento — e nao doze como os lembretes.
 *
 * A divergencia e a mesma de sempre, e e pelo que a mensagem FAZ. O lembrete
 * atrasado ainda serve: ele diz uma coisa que a pessoa quis saber, e some-lo
 * em silencio e a falha que ele existe para evitar.
 *
 * "Como foi a visita?" as 23h sobre uma visita das 14h nao serve a ninguem: a
 * pessoa ja esta em casa, e a pergunta so atrapalha. Passado o teto, a
 * cobranca e abandonada — marcada como feita para nao voltar em toda rodada —
 * e o compromisso CONTINUA MARCADO: ninguem disse como foi, e inventar um
 * desfecho seria pior do que nao ter perguntado.
 * ==========================================================================
 */
const HORAS_MAXIMAS_COBRANCA = 6;

type Desfecho = 'FEITO' | 'PERDIDO' | 'ADIADO' | 'DESCARTADO';

/**
 * ===========================================================================
 * O RELOGIO DA AGENDA — 08/12/2026.
 *
 * Molde: `DispararLembretesUseCase`. Duas diferencas, e as duas importam:
 *
 * 1. SAO DOIS EVENTOS POR LINHA, e nao um. O toque (quinze minutos antes) e a
 *    cobranca (uma hora depois) tem cada um a sua coluna de "ja fiz" —
 *    `notificado_em` e `cobrado_em`. Fechar a linha no primeiro, como o
 *    lembrete faz, mataria o segundo.
 *
 * 2. QUEM TEM ATENDIMENTO ATRAS NAO E COBRADO AQUI. A cobranca daquele e a
 *    interacao COBRANCA do atendimento, que o `DispararPendenciasUseCase` ja
 *    manda e que o canal interno fecha quando a vendedora responde "falei com
 *    ela". Duas cobrancas para o mesmo compromisso seriam duas mensagens e uma
 *    confusao — e o `CHECK` do banco recusa a linha com as duas.
 *
 * O resto e igual, de proposito: o canal manda (migracao 80), conta desligada
 * nao recebe (migracao 77), e uma linha problematica nao trava a fila.
 * ===========================================================================
 */
@Injectable()
export class DispararCompromissosUseCase {
  private readonly logger = new Logger(DispararCompromissosUseCase.name);

  constructor(
    @Inject(COMPROMISSOS_REPOSITORY)
    private readonly compromissos: ICompromissosRepository,
    @Inject(ADMIN_USER_REPOSITORY)
    private readonly admins: IAdminUserRepository,
    @Inject(VENDEDORA_REPOSITORY)
    private readonly vendedoras: IVendedoraRepository,
    @Inject(WHATSAPP_GATEWAY)
    private readonly whatsapp: IWhatsappGateway,
  ) {}

  async execute(
    agora = new Date(),
  ): Promise<{ tocados: number; cobrados: number }> {
    const tocados = await this.varrer(
      await this.compromissos.aTocar(agora, LOTE),
      agora,
      'TOQUE',
    );
    const cobrados = await this.varrer(
      await this.compromissos.aCobrar(agora, LOTE),
      agora,
      'COBRANCA',
    );

    if (tocados > 0 || cobrados > 0) {
      this.logger.log(
        `Compromissos: ${tocados} toque(s), ${cobrados} cobranca(s).`,
      );
    }
    return { tocados, cobrados };
  }

  private async varrer(
    fila: CompromissoVencido[],
    agora: Date,
    tipo: 'TOQUE' | 'COBRANCA',
  ): Promise<number> {
    let feitos = 0;
    for (const c of fila) {
      try {
        const desfecho =
          tipo === 'TOQUE'
            ? await this.tocar(c, agora)
            : await this.cobrar(c, agora);
        if (desfecho === 'FEITO') feitos += 1;
      } catch (err) {
        // Uma linha problematica nao trava a fila: ela fica sem a marca de
        // feito e volta na proxima rodada. O TEXTO NAO ENTRA NO LOG — nem o
        // assunto, nem o nome de quem e o compromisso: so o id e o erro.
        this.logger.error(
          `Falha no ${tipo.toLowerCase()} do compromisso ${c.id}: ` +
            `${err instanceof Error ? err.message : 'erro desconhecido'}`,
        );
      }
    }
    return feitos;
  }

  /**
   * O TOQUE, quinze minutos antes.
   *
   * =========================================================================
   * E NAO HA TOQUE RETROATIVO — Review Focus 1.
   *
   * A casa recusa marcar no passado, e o toque so e agendado quando ainda esta
   * no futuro. Entao um toque vencido com o compromisso JA PASSADO so acontece
   * de um jeito: o processo ficou fora do ar em cima da hora.
   *
   * Avisar ali seria falar de uma visita que ja era. O toque e descartado e
   * marcado como feito — senao volta em toda rodada, para sempre — e o
   * compromisso NAO vira PERDIDO: a cobranca ainda vai perguntar como foi, que
   * e a pergunta certa para uma hora que passou.
   * =========================================================================
   */
  private async tocar(
    c: CompromissoVencido,
    agora: Date,
  ): Promise<Desfecho> {
    if (c.quando.getTime() < agora.getTime()) {
      await this.compromissos.marcarTocado(c.id);
      this.logger.warn(
        `Compromisso ${c.id}: a hora já passou — toque descartado, sem aviso retroativo.`,
      );
      return 'DESCARTADO';
    }

    const enviado = await this.mandar(c, montarToque(c, agora), 'o toque');
    if (enviado === 'FEITO') await this.compromissos.marcarTocado(c.id);
    return enviado;
  }

  private async cobrar(
    c: CompromissoVencido,
    agora: Date,
  ): Promise<Desfecho> {
    const atrasoMs = agora.getTime() - c.quando.getTime();
    if (atrasoMs > HORAS_MAXIMAS_COBRANCA * 60 * 60_000) {
      await this.compromissos.marcarCobrado(c.id);
      this.logger.warn(
        `Compromisso ${c.id}: cobrança abandonada por ${Math.round(atrasoMs / 3_600_000)}h de atraso.`,
      );
      return 'DESCARTADO';
    }

    const enviado = await this.mandar(c, montarCobranca(c, agora), 'a cobrança');
    if (enviado === 'FEITO') await this.compromissos.marcarCobrado(c.id);
    return enviado;
  }

  /** Manda, ou diz por que nao deu. Quem marca o "ja fiz" e quem chamou. */
  private async mandar(
    c: CompromissoVencido,
    texto: string,
    oQue: string,
  ): Promise<Desfecho> {
    const para = await this.paraOndeMandar(c.dono, c.canal, c.id);

    if (para === 'DESLIGADO') {
      // NAO FICA PENDURADO: conta desligada nao volta sozinha, e deixar a
      // linha MARCADA faria o relogio reavaliar a mesma pessoa para sempre.
      // PERDIDO e o estado que diz "existiu e nao foi avisado".
      await this.compromissos.fechar(c.id, 'PERDIDO');
      return 'PERDIDO';
    }
    if (para === 'SEM_DESTINO') return 'ADIADO';

    const chatId = await this.whatsapp.resolverChatId(para.telefone);
    if (!chatId) {
      this.logger.warn(
        `Compromisso ${c.id}: o telefone do dono nao tem conta de WhatsApp (${oQue}).`,
      );
      return 'ADIADO';
    }

    await this.whatsapp.enviarTexto(chatId, texto, para.agente);
    return 'FEITO';
  }

  /**
   * Para onde vai, e POR QUAL NUMERO. A mesma regra dos lembretes, pela mesma
   * razao — e a divergencia entre as duas seria o defeito.
   *
   * QUEM MANDA E O CANAL, NAO O TIPO DO DONO (migracao 80): quem acumula os
   * dois papeis tem dono USUARIO sempre, e deduzir do dono faria o pedido da
   * Helena voltar pela Anastasia — no login que esta noutro telefone, isso
   * entrega no aparelho errado.
   *
   * DESLIGADO -> PERDIDO; SEM_DESTINO -> ADIADO (migracao 77): adiar e para o
   * que pode mudar sozinho, como um telefone que entra no cadastro.
   */
  private async paraOndeMandar(
    dono: DonoDoCompromisso,
    canal: CanalDoCompromisso,
    id: string,
  ): Promise<
    { telefone: string; agente: AgenteDaCasa } | 'DESLIGADO' | 'SEM_DESTINO'
  > {
    // Dono VENDEDORA so tem um caminho, e o canal nao muda isso: ela nao tem
    // login, entao ou sai pela Helena, ou nao sai.
    if (dono.tipo === 'VENDEDORA') {
      const vendedora = await this.vendedoras.buscarPorId(dono.id);
      if (!vendedora) {
        this.logger.warn(
          `Compromisso ${id}: a vendedora nao esta mais no cadastro.`,
        );
        return 'SEM_DESTINO';
      }
      if (!vendedora.ativo) {
        this.logger.warn(
          `Compromisso ${id} perdido: a vendedora esta desativada.`,
        );
        return 'DESLIGADO';
      }
      const destino = destinoDaVendedora(vendedora);
      if (!destino) {
        this.logger.warn(
          `Compromisso ${id}: a vendedora nao tem WhatsApp cadastrado.`,
        );
        return 'SEM_DESTINO';
      }
      return { telefone: destino.numero, agente: 'ELENA' };
    }

    // Dono com login que pediu pela HELENA: a vendedora VINCULADA a ele, que e
    // a mesma pessoa com o outro chapeu.
    if (canal === 'HELENA') {
      const vendedora = await this.vendedoras.buscarPorAdminUserId(dono.id);
      const destino = vendedora?.ativo ? destinoDaVendedora(vendedora) : null;
      if (destino) return { telefone: destino.numero, agente: 'ELENA' };

      // Nao deu pela Helena, mas ha login: cai nele. O vinculo pode ter sido
      // limpo na tela de vendedoras, ou a linha de vendedora desativada
      // enquanto a pessoa continua na casa — desistir aqui perderia o aviso de
      // quem o sistema alcanca todo dia pela Anastasia.
      this.logger.warn(
        `Compromisso ${id}: sem vendedora alcancavel — caindo no login.`,
      );
    }

    const usuario = await this.admins.findById(dono.id);
    if (usuario && !usuario.ativo) {
      this.logger.warn(`Compromisso ${id} perdido: o dono esta desativado.`);
      return 'DESLIGADO';
    }
    if (!usuario?.telefone) {
      // A REDE DO OUTRO LADO — 10/12/2026. O caminho HELENA -> login existe
      // desde 08/12; este e o inverso, e e para o cadastro que MUDA entre
      // marcar e tocar: quem fala no canal da Anastasia sempre tem telefone
      // (e por ele que ela e reconhecida, por `telefone_hash`), entao chegar
      // aqui significa telefone apagado ou trocado depois de o compromisso
      // existir. Adiar para sempre perderia o aviso de quem a casa alcanca
      // todo dia pelo outro chapeu.
      //
      // O AGENTE MUDA COM O DESTINO, e nao com o canal: o numero da vendedora
      // e atendido pela Elena. Mandar por ela e melhor do que silencio — a
      // mesma troca que o caminho HELENA -> login ja faz ao contrario.
      //
      // SO QUANDO O CANAL NAO E HELENA: por ele a vendedora ja foi procurada
      // la em cima, e repetir a consulta seria uma ida ao banco de graca.
      if (canal !== 'HELENA') {
        const vinculada = await this.vendedoras.buscarPorAdminUserId(dono.id);
        const rede = vinculada?.ativo ? destinoDaVendedora(vinculada) : null;
        if (rede) {
          this.logger.warn(
            `Compromisso ${id}: o dono nao tem telefone — caindo na vendedora vinculada.`,
          );
          return { telefone: rede.numero, agente: 'ELENA' };
        }
      }

      this.logger.warn(
        `Compromisso ${id}: o dono nao tem telefone cadastrado.`,
      );
      return 'SEM_DESTINO';
    }
    return { telefone: usuario.telefone, agente: 'ANASTASIA' };
  }
}

/** O compromisso numa frase: tipo, com quem, hora e lugar. */
function emUmaLinha(c: CompromissoVencido, agora: Date): string {
  const quem = c.comQuemNome ? ` com ${c.comQuemNome}` : '';
  const lugar = c.lugar ? `, ${c.lugar}` : '';
  return `${rotuloDoTipo(c.tipo)}${quem} ${quandoEmPalavras(c.quando, agora)}${lugar}`;
}

/**
 * O TOQUE, montado AQUI e nao pelo modelo.
 *
 * DIZ A HORA, e nao "daqui a quinze minutos": o toque pode sair atrasado
 * (processo fora do ar, fila cheia), e "daqui a quinze minutos" viraria
 * mentira sem ninguem notar. A hora dita nunca mente.
 *
 * O ASSUNTO VAI PALAVRA POR PALAVRA, como no lembrete: reescrever "levar o
 * anel para ela ver" devolveria um compromisso que ela nao reconhece.
 */
export function montarToque(c: CompromissoVencido, agora: Date): string {
  const assunto = c.assunto ? ` Assunto: ${c.assunto}.` : '';
  return `Lembrando do seu compromisso: ${emUmaLinha(c, agora)}.${assunto}`;
}

/**
 * A COBRANCA — e ela NAO PROMETE REGISTRAR.
 *
 * Quem fecha pendencia de relato e o canal interno, e so para compromisso com
 * ATENDIMENTO atras; esse nao e cobrado aqui (a cobranca dele e a do
 * atendimento). Dizer "me conta que eu registro" prometeria uma gaveta que
 * neste caminho nao existe.
 *
 * O que ela PODE fazer e marcar o retorno, e isso a agente faz de verdade.
 */
export function montarCobranca(c: CompromissoVencido, agora: Date): string {
  return (
    `E ${emUmaLinha(c, agora)}, como foi? ` +
    'Se quiser marcar o retorno, me diga o dia e a hora.'
  );
}
