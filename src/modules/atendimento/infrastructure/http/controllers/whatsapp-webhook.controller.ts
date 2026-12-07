import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Logger,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RotearMensagemInternaUseCase } from '../../../../atendimentos/application/use-cases/rotear-mensagem-interna.use-case';
import { WHATSAPP_GATEWAY } from '../../../domain/ports/injection-tokens';
import type { IWhatsappGateway } from '../../../domain/ports/whatsapp-gateway.port';
import {
  contatoDoEvento,
  extrairMensagemRecebida,
  formatoDoRemetente,
  semMencoes,
  sessaoDoEvento,
} from '../waha-webhook';
import { WahaAuthGuard } from '../guards/waha-auth.guard';
import { TriagemClient } from '../../whatsapp/triagem.client';
import { ConexoesService } from '../../../application/conexoes.service';
import { LimiteDeEnvioExcedido } from '../../../application/limite-de-envio.service';
import { RegistrarEventoUseCase } from '../../../../agente-eventos/application/use-cases/registrar-evento.use-case';
import type { AgenteDaCasa } from '../../../domain/agente-da-casa';
import { SessoesDaCasaService } from '../../../application/sessoes-da-casa.service';
import { RegistrarContatoWhatsappUseCase } from '../../../../atendimentos/application/use-cases/registrar-contato-whatsapp.use-case';

/**
 * Webhook que o WAHA chama a cada evento de WhatsApp. Rota PUBLICA (sem JWT),
 * protegida pelo WahaAuthGuard (token compartilhado no header X-Webhook-Token).
 *
 * Body tipado como `unknown` de proposito: o payload do WAHA tem muitos campos
 * e o ValidationPipe global (whitelist + forbidNonWhitelisted) rejeitaria um
 * DTO estrito. O parsing e feito de forma defensiva em `extrairMensagemRecebida`.
 */
@Controller('whatsapp')
export class WhatsappWebhookController {
  private readonly logger = new Logger(WhatsappWebhookController.name);

  constructor(
    private readonly triagem: TriagemClient,
    private readonly conexoes: ConexoesService,
    private readonly sessoes: SessoesDaCasaService,
    private readonly registrarContato: RegistrarContatoWhatsappUseCase,
    private readonly processar: RotearMensagemInternaUseCase,
    private readonly config: ConfigService,
    @Inject(WHATSAPP_GATEWAY)
    private readonly whatsapp: IWhatsappGateway,
    // O RASTRO DA FALHA DE ENVIO — 04/12/2026. No fim da lista, pelo motivo
    // de sempre: parametro novo no meio quebra os testes que constroem isto
    // a mao.
    private readonly eventos: RegistrarEventoUseCase,
  ) {}

  @Post('webhook')
  @UseGuards(WahaAuthGuard)
  @HttpCode(200)
  async webhook(@Body() body: unknown) {
    // ======================================================================
    // A PRIMEIRA PERGUNTA E "DE QUEM E ESTE NUMERO?", E ELA VEM ANTES DE TUDO.
    //
    // So os numeros DA CASA falam com a IA — desde 25/09/2026 sao dois,
    // Anastasia e Elena. A mensagem que passa pelo numero de uma vendedora e
    // REGISTRADA e nunca respondida: do outro lado esta uma cliente
    // conversando com a vendedora de verdade, e responder ali seria a IA
    // falando por cima dela, numa conversa que nao e nossa.
    //
    // A PERGUNTA E LISTA DE PERMISSAO, e nao "e diferente da loja?". Sessao
    // que ninguem reconhece — de teste, criada na mao, de uma vendedora —
    // cai toda no mesmo lugar: registra e cala.
    //
    // CAPTURAR NAO E RESPONDER, e o desvio abaixo e a linha que separa as
    // duas coisas: `registrarSemResponder` nao chama agente nenhum e nao
    // envia nada. A outra garantia esta no `WahaGateway`, que so sabe enviar
    // pelo `WAHA_SESSION` — nao existe caminho de codigo capaz de falar pelo
    // numero dela, nem por engano.
    //
    // Sem `session` no payload, o evento e tratado como da loja: e o formato
    // antigo, de quando havia uma sessao so, e recusar quebraria o canal
    // inteiro por causa de uma versao de payload.
    // ======================================================================
    const sessao = sessaoDoEvento(body);
    if (sessao !== null && !this.sessoes.ehDaCasa(sessao)) {
      return this.registrarSemResponder(sessao, body);
    }

    // SO PREENCHE QUANDO HA DOIS NUMEROS DE VERDADE. Com um so, o roteador
    // recebe `undefined` e atende todo mundo, como sempre — ver
    // `MensagemDoCanal.agente`. Sem `session` no payload e o formato antigo,
    // de quando havia uma sessao unica: vale como Anastasia.
    const agente = this.sessoes.separadas
      ? (sessao && this.sessoes.agenteDa(sessao)) || 'ANASTASIA'
      : undefined;

    const msg = extrairMensagemRecebida(body);
    // Evento ignorado (status, ack, mensagem nossa, etc.): apenas ack.
    if (!msg) return { ok: true, ignorado: true };

    // O `from` do WAHA pode ser um LID, e nao um telefone. A traducao e
    // assunto de TRANSPORTE — acontece aqui, na borda, e o use case recebe
    // sempre um identificador com telefone dentro. Ver `resolverRemetente`.
    //
    // Chat de GRUPO (`@g.us`) passa intacto: nao e lid e nao ha o que traduzir.
    //
    // O AGENTE VAI JUNTO desde 07/10/2026, e e o conserto de um canal mudo:
    // o mapa de LIDs e por conta, entao a traducao tem de perguntar a conta
    // POR ONDE a mensagem chegou. Ele ja estava calculado acima e nao era
    // passado — e quem escrevia para a Helena sem nunca ter falado com a
    // Anastasia simplesmente nao era reconhecido.
    const de = await this.whatsapp.resolverRemetente(msg.de, agente);

    // ======================================================================
    // "FUI EU A MENCIONADA?" E PERGUNTA DE TRANSPORTE — 30/09/2026.
    //
    // Mora aqui pelo mesmo motivo que a traducao de LID logo acima: a resposta
    // sai do PROVEDOR (o `me.lid` da sessao), e nao de regra de negocio. O
    // roteador recebe um booleano e decide a politica em cima dele.
    //
    // O `null` do `lidDoAgente` — WAHA fora do ar, sessao caida — resulta em
    // `false`, e a agente fica calada. E o lado seguro: o erro possivel e ela
    // deixar de responder, nunca responder a quem nao a chamou.
    // ======================================================================
    let mencionada = false;
    if (msg.grupo) {
      const meuLid = await this.whatsapp.lidDoAgente(agente ?? 'ANASTASIA');
      mencionada =
        !!meuLid &&
        msg.grupo.mencionados.some((j) => j.replace(/\D/g, '') === meuLid);

      // NENHUM DESCARTE CALADO EM GRUPO — a licao de 29/09, aplicada antes de
      // custar de novo. Sem esta linha, "ela nao respondeu no grupo" teria
      // quatro causas possiveis e nenhuma forma de distinguir: sem mencao,
      // mencao de outra pessoa, sessao sem lid, ou remetente sem cadastro.
      //
      // So CONTAGEM e BOOLEANO. Nenhum lid, nenhum telefone, nenhum texto.
      if (!mencionada) {
        this.logger.debug(
          `Grupo: nao fui mencionada — mencoes=${msg.grupo.mencionados.length}, ` +
            `sei meu lid=${meuLid ? 'sim' : 'NAO'}.`,
        );
      }
    }

    try {
      // O audio, quando ha, segue DESCRITO e nao baixado: so a referencia do
      // arquivo viaja daqui. Quem baixa e transcreve e o ROTEADOR, depois de
      // reconhecer quem escreveu — transcrever custa dinheiro, e aqui na borda
      // ainda nao se sabe se o remetente merece um centavo.
      //
      // O roteador tambem decide QUAL agente responde: Elena para a vendedora,
      // Anastasia para a gestao, silencio para o resto.
      const { grupo, ...semGrupo } = msg;
      const resultado = await this.processar.execute({
        ...semGrupo,
        de,
        agente,
        // A MENCAO SAI DO TEXTO AQUI, na borda, pelo mesmo motivo que a
        // traducao de LID: e formato do provedor, nao assunto do roteador. No
        // `body` ela chega como numero cru, e sem tirar o modelo receberia
        // "qual o faturamento @558535141045" — ruido para ele, e um telefone
        // viajando para a API sem precisar. Ver `semMencoes`.
        ...(grupo ? { texto: semMencoes(msg.texto) } : {}),
        ...(grupo ? { grupo: { ...grupo, mencionada } } : {}),
      });

      // ATENCAO — ESTE REPASSE ESTA DESLIGADO DESDE 24/09/2026, e o que o
      // cliente recebe hoje e o `return ignorado` la de baixo. A chave e a
      // constante `TRIAGEM_DESLIGADA`, em `triagem.client.ts`, que faz o
      // `disponivel()` ser sempre falso. O bloco abaixo fica INTEIRO de
      // proposito — nada foi apagado, porque o fluxo novo deve reaproveitar
      // parte disto. O texto que segue descreve como era, e volta a valer no
      // dia em que religarem.
      //
      // QUEM NAO E DA CASA E CLIENTE — e cliente tem dono: a triagem.
      //
      // Este era o ramo do silencio, e era ele que obrigava a escolher entre
      // atender a equipe OU atender o cliente, porque os dois publicos chegam
      // pelo MESMO numero. O default-deny continua valendo para o canal
      // interno: nada aqui responde em nome da Elena ou da Anastasia da
      // gestao. O que muda e que a mensagem deixa de morrer — ela segue para o
      // servico que sabe atender quem esta chegando agora.
      //
      // SEM `await`: o `atwpp` chama o LLM antes de devolver o HTTP, e segurar
      // o webhook por esse tempo faria o WAHA reenviar o evento. A cliente
      // receberia a mesma pergunta duas vezes.
      if (resultado.motivo === 'ignorado_remetente_desconhecido') {
        if (this.triagem.disponivel()) {
          void this.triagem.encaminhar(body);
          return { ok: true, encaminhado: 'triagem' };
        }
        return { ok: true, ignorado: true, motivo: resultado.motivo };
      }

      // Reconhecido, mas sem o que responder (audio vazio, mensagem em branco).
      if (!resultado.resposta) {
        return { ok: true, ignorado: true, motivo: resultado.motivo };
      }
      // Responde para o chat resolvido, nunca para o LID — e PELO MESMO
      // NUMERO em que a mensagem chegou. Responder pelo outro faria a pessoa
      // receber, de um numero que ela nao procurou, a resposta de uma conversa
      // que ela abriu noutro lugar.
      // ====================================================================
      // MARCADO COMO RESPOSTA — 04/12/2026, e o turno INTEIRO vai assim.
      //
      // O teto de envio nao pode recusar o que a agente devolve a uma
      // mensagem que acabou de chegar. Em 04/12 recusou: a gestora bateu os
      // trinta do destino dela num dia de consulta com foto, e a Anastasia
      // emudeceu so para ela ate o container reiniciar. Ver `TipoDeEnvio`.
      // ====================================================================
      try {
        await this.whatsapp.enviarTexto(
          de,
          resultado.resposta,
          agente,
          'RESPOSTA',
        );
      } catch (err) {
        // ==================================================================
        // FALHA DE ENVIO NAO E FALHA DE PROCESSAMENTO — 04/12/2026.
        //
        // Ate aqui as duas caiam no mesmo catch la embaixo, com a mesma
        // linha de log. O preco: a Anastasia emudeceu para a gestora em
        // producao, o processamento seguia inteiro — a previa do recado dela
        // foi GRAVADA no banco — e nao havia como saber que o que faltava
        // era a mensagem de VOLTA. Reiniciamos producao as cegas.
        //
        // O EVENTO E O CONSERTO DISSO, e nao da recusa: a recusa em si some
        // com as outras duas pecas do dia. Isto e para a proxima causa, a
        // que ninguem previu.
        // ==================================================================
        await this.registrarRespostaNaoEnviada(err, agente);
        // NAO SEGUE para lista, fotos e arquivo: sem a frase que os
        // apresenta, lista solta e pior do que silencio — parece resposta
        // completa. E o mesmo efeito que o catch de fora ja tinha.
        return { ok: true, erro: true, motivo: 'resposta_nao_enviada' };
      }

      // ======================================================================
      // E A LISTA INTEIRA, QUANDO ELA PEDIU POR AQUI — 28/10/2026.
      //
      // *"Se nao tiver [quantidade] deve vir tudo de uma vez no WhatsApp."*
      //
      // ESTAS LINHAS NAO PASSARAM PELO MODELO: vem da tabela que a consulta
      // guardou, formatadas pelo `MontarMensagensUseCase`. Ele escreveu a
      // frase que acabou de sair; a lista e nossa.
      //
      // DEPOIS DO TEXTO, e nao antes: o texto apresenta a lista. E cada
      // mensagem no seu `try`, como as fotos — se a terceira falhar, as duas
      // primeiras ja chegaram, e quem le tem o comeco da lista em vez de
      // nada. A ORDEM importa: `for` sequencial, nunca `Promise.all`, porque
      // o WhatsApp entrega na ordem em que recebe e lista fora de ordem e
      // pior que lista partida.
      // ======================================================================
      if (resultado.lista) {
        for (const [i, mensagem] of resultado.lista.mensagens.entries()) {
          try {
            await this.whatsapp.enviarTexto(de, mensagem, agente, 'RESPOSTA');
          } catch (err) {
            this.logger.warn(
              `Parte ${i + 1}/${resultado.lista.mensagens.length} da lista ` +
                `(${resultado.lista.linhas} linhas) nao foi enviada: ${String(err)}`,
            );
          }
        }
      }

      // ======================================================================
      // E ENTAO AS FOTOS, UMA MENSAGEM POR PECA — 07/10/2026.
      //
      // Vem DEPOIS do texto de proposito: o texto e a resposta, a foto e o
      // complemento. Se a imagem falhar no envio, a pessoa ja tem o que
      // perguntou — por isso cada uma vai no seu `try`, e nenhuma derruba a
      // resposta que ja saiu.
      //
      // Quase sempre a lista vem vazia, e isso e o esperado: das 546 pecas
      // com saldo, 196 tem foto na Conexa; na joia, 55 de 320. Quem baixou
      // ja filtrou as que nao existem — aqui so chega imagem de verdade.
      // ======================================================================
      for (const foto of resultado.fotos ?? []) {
        try {
          await this.whatsapp.enviarImagem(
            de,
            foto.conteudo,
            foto.mime,
            foto.legenda,
            agente,
            'RESPOSTA',
          );
        } catch (err) {
          this.logger.warn(
            `Foto de ${foto.codigo} nao foi enviada: ${String(err)}`,
          );
        }
      }

      // ======================================================================
      // E ENTAO O ARQUIVO — RF36 e RF37, 21/10/2026.
      //
      // Por ultimo de proposito, e pela mesma razao das fotos: o texto e a
      // resposta, o arquivo e o complemento. Se o envio falhar, ela ja leu o
      // que perguntou — e o `catch` proprio garante que uma falha aqui nao
      // derrube a resposta que ja saiu.
      //
      // Quase sempre nao ha arquivo nenhum: so existe quando ela PEDIU.
      // ======================================================================
      if (resultado.arquivo) {
        try {
          await this.whatsapp.enviarArquivo(
            de,
            resultado.arquivo.conteudo,
            resultado.arquivo.mime,
            resultado.arquivo.nome,
            resultado.arquivo.legenda,
            agente,
            'RESPOSTA',
          );
        } catch (err) {
          this.logger.warn(
            `Arquivo ${resultado.arquivo.nome} nao foi enviado: ${String(err)}`,
          );
        }
      }
      // Fora de producao, devolve a resposta gerada para facilitar debug do
      // webhook (atras do token; e a mensagem da propria agente, nao PII).
      const debug =
        this.config.get<string>('NODE_ENV') !== 'production'
          ? { resposta: resultado.resposta }
          : {};
      return { ok: true, enviada: true, motivo: resultado.motivo, ...debug };
    } catch (err) {
      // Mesmo em erro, retornamos 200 para o WAHA nao entrar em retry-storm;
      // o erro fica registrado para diagnostico.
      this.logger.error(
        `Falha ao processar mensagem do WhatsApp: ${String(err)}`,
      );
      return { ok: true, erro: true };
    }
  }
  /**
   * ======================================================================
   * O MOTIVO SAI DO TIPO DO ERRO, e nao de substring da mensagem.
   *
   * Os dois tetos sao gravidades diferentes: DESTINO cala UMA pessoa, e foi
   * o que aconteceu em 04/12; NUMERO cala a casa inteira e significa que
   * alguma coisa esta de fato em laco. Separa-los aqui e o que vai permitir
   * ler no banco qual dos dois bateu.
   *
   * NADA DO REMETENTE ENTRA: nem telefone, nem chatId, nem o texto. A tabela
   * recusaria, e a recusa viraria um evento perdido num catch — o rastro
   * desapareceria exatamente como antes.
   * ======================================================================
   */
  private async registrarRespostaNaoEnviada(
    err: unknown,
    agente: AgenteDaCasa | undefined,
  ): Promise<void> {
    const motivo =
      err instanceof LimiteDeEnvioExcedido
        ? err.escopo === 'DESTINO'
          ? 'TETO_POR_DESTINO'
          : 'TETO_POR_NUMERO'
        : err instanceof Error && err.message.includes('WAHA')
          ? 'WAHA'
          : 'ERRO';

    this.logger.error(
      `A resposta da agente NAO SAIU (motivo: ${motivo}): ${String(err)}`,
    );

    try {
      await this.eventos.execute({
        // O enum da coluna e minusculo: anastasia | elena | sofia | sistema.
        agente: agente === 'ELENA' ? 'elena' : 'anastasia',
        tipoEvento: 'resposta_nao_enviada',
        payload: { canal: 'whatsapp', origem: 'webhook', motivo },
      });
    } catch (falha) {
      // Evento que nao grava nao pode derrubar o turno: aqui ja estamos no
      // caminho de erro, e o pior desfecho aceitavel e perder o rastro.
      this.logger.warn(`A falha de envio nao foi registrada: ${String(falha)}`);
    }
  }
  /**
   * A mensagem que passou pelo numero de uma vendedora: registra e cala.
   *
   * ======================================================================
   * NENHUM AGENTE E CHAMADO AQUI, E NENHUMA MENSAGEM SAI.
   *
   * Este metodo existe justamente para ser o caminho CURTO — dele nao se
   * alcanca o roteador, a triagem nem o `enviarTexto`. Quem for mexer aqui um
   * dia: acrescentar uma resposta neste ponto quebra a decisao de 08/09/2026,
   * que e a IA nao falar no lugar da vendedora com a cliente dela.
   * ======================================================================
   *
   * O CONTEUDO da mensagem nao e lido nem gravado. So o fato: quem falou,
   * quando, e em que atendimento — ver `RegistrarContatoWhatsappUseCase`.
   */
  private async registrarSemResponder(sessao: string, body: unknown) {
    const vendedoraId = this.conexoes.vendedoraDaSessao(sessao);
    if (!vendedoraId) {
      // Sessao que nao e da loja nem casa com `vend-<uuid>`. Nao deveria
      // existir; se existir, o silencio continua sendo a resposta certa.
      return { ok: true, ignorado: true, motivo: 'sessao_desconhecida' };
    }
    const contato = contatoDoEvento(body);
    if (!contato) {
      // ESTE `warn` E O CONSERTO DE UM CUSTO REAL. Ate 29/09/2026 o descarte
      // aqui era mudo, e quando o `@lid` passou a chegar no lugar do telefone
      // TODA mensagem de cliente sumiu — sem linha na fila, sem log, e com o
      // painel dizendo "Conectado · sincronizado agora". Levou uma manha.
      //
      // So o FORMATO do identificador entra na linha: nunca o numero, nunca o
      // texto. O bastante para a proxima mudanca do WhatsApp aparecer no mesmo
      // dia, em vez de ser deduzida.
      this.logger.warn(
        `Evento da sessao ${sessao} sem telefone recuperavel (remetente ${formatoDoRemetente(body)}) — nao entrou na fila de leitura.`,
      );
      return { ok: true, ignorado: true, motivo: 'evento_sem_contato' };
    }

    try {
      const r = await this.registrarContato.execute({
        vendedoraId,
        telefone: contato.telefone,
        daVendedora: contato.daVendedora,
        em: contato.em,
      });
      return r.registrado
        ? { ok: true, registrado: true, motivo: r.tipo }
        : { ok: true, ignorado: true, motivo: r.motivo };
    } catch (err) {
      // 200 mesmo em erro, como no ramo da loja: o WAHA reenviaria o evento e
      // a rajada de retentativas seria pior que o ponto perdido.
      this.logger.error(
        `Falha ao registrar contato no WhatsApp: ${String(err)}`,
      );
      return { ok: true, erro: true };
    }
  }
}
