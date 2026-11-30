import { Inject, Injectable, Logger } from '@nestjs/common';
import { RegistrarEventoUseCase } from '../../../agente-eventos/application/use-cases/registrar-evento.use-case';
import { WHATSAPP_GATEWAY } from '../../../atendimento/domain/ports/injection-tokens';
import type { IWhatsappGateway } from '../../../atendimento/domain/ports/whatsapp-gateway.port';
import { VENDEDORA_REPOSITORY } from '../../../vendedoras/domain/ports/injection-tokens';
import type { IVendedoraRepository } from '../../../vendedoras/domain/ports/repositories/vendedora-repository.port';
import type { Vendedora } from '../../../vendedoras/domain/entities/vendedora.entity';
import {
  canalEmPalavras,
  destinoDaVendedora,
} from '../../../vendedoras/domain/para-onde-falar';
import {
  casaComNome,
  preferirExato,
  temPalavraDeBusca,
} from '../../../../shared/texto/nome-exato';
import { AVISOS_REPOSITORY } from '../../domain/ports/injection-tokens';
import type {
  Aviso,
  IAvisosRepository,
  ResultadoDestinatario,
} from '../../domain/ports/repositories/avisos-repository.port';
import { RecadoDaGestaoService } from '../recado-da-gestao.service';

export interface Selecao {
  /** As que vao receber, na ordem do cadastro. */
  alcancadas: { id: string; nome: string }[];
  /**
   * Quem nao tem por onde receber — ja sabido ANTES de mandar.
   *
   * COM O ID, e nao so o nome: ela e GRAVADA como destinataria ja fechada em
   * `SEM_WHATSAPP`, para o resultado do envio e a consulta do dia seguinte
   * poderem dizer que ela nao recebeu. So o nome nao daria para gravar.
   */
  semWhatsapp: { id: string; nome: string }[];
  /** Nome que ela pediu e nao casou com ninguem que ela alcanca. */
  naoAchados: string[];
}

export interface ResultadoEnvioRecado {
  /** Nomes de quem recebeu, em ordem de nome — a mesma da previa. */
  enviadas: string[];
  naoEntregues: { nome: string; motivo: ResultadoDestinatario }[];
  /**
   * Outro envio ja havia levado este aviso, e este nao mandou NADA.
   *
   * Diferente de "nao entreguei a ninguem": ali a tentativa aconteceu e
   * falhou; aqui ela nao aconteceu, porque o recado ja tinha saido. As duas
   * precisam de frases diferentes — dizer "nao consegui entregar" para quem
   * ja recebeu seria mandar a gestora avisar de novo por fora.
   */
  jaSaiu: boolean;
}

/**
 * O RECADO SAI PELA HELENA — 30/11/2026.
 *
 * ==========================================================================
 * O DESTINO NUNCA VEM DO TEXTO.
 *
 * A lista sai de `vendedoras.listar({ativo:true})` cruzada com a `equipe` de
 * quem fala. O unico jeito de a conversa influir e NOMEAR vendedoras, e isso
 * so SUBTRAI: um nome que nao casa com ninguem do alcance dela vira
 * `naoAchados`, nunca um envio. Nao existe caminho de codigo para alcancar
 * quem ela nao alcanca, entao nenhuma injecao de prompt chega em outra pessoa.
 * ==========================================================================
 *
 * ==========================================================================
 * O ENVIO NAO REFAZ A SELECAO.
 *
 * `execute` le os `previstos` do rascunho — quem a PREVIA prometeu. Refazer a
 * selecao faria o recado sair para uma lista que a gestao nao viu, no caso em
 * que o cadastro mudou entre o preparo e a confirmacao.
 * ==========================================================================
 */
@Injectable()
export class EnviarRecadoUseCase {
  private readonly logger = new Logger(EnviarRecadoUseCase.name);

  constructor(
    @Inject(AVISOS_REPOSITORY)
    private readonly repo: IAvisosRepository,
    @Inject(VENDEDORA_REPOSITORY)
    private readonly vendedoras: IVendedoraRepository,
    @Inject(WHATSAPP_GATEWAY)
    private readonly whatsapp: IWhatsappGateway,
    private readonly registrarEvento: RegistrarEventoUseCase,
  ) {}

  /**
   * Quem recebe — uma vez: serve a previa e, pelo rascunho, ao envio.
   *
   * `equipe`: `null` = sem recorte, alcanca todas; `[]` = nao alcanca
   * ninguem; `[a,b,c]` = so essas.
   */
  async selecionar(
    equipe: string[] | null,
    nomes?: string[],
  ): Promise<Selecao> {
    const ativas = await this.vendedoras.listar({ ativo: true });

    // Sem id nao da para gravar destinatario nem para fechar depois. A
    // entidade admite id ausente (nao persistida), e aqui isso vira exclusao
    // silenciosa de proposito: e linha de cadastro incompleta, nao pessoa.
    const comId = ativas.filter((v): v is Vendedora & { id: string } =>
      Boolean(v.id),
    );

    const alcance =
      equipe === null ? comId : comId.filter((v) => equipe.includes(v.id));

    const { escolhidas, naoAchados } = nomes?.length
      ? estreitarPorNome(alcance, nomes)
      : { escolhidas: alcance, naoAchados: [] as string[] };

    // SEM WHATSAPP SAI DA LISTA AQUI, e nao na hora do envio: a previa tem de
    // dizer quem vai ficar de fora ANTES de a gestao confirmar. Descobrir
    // depois seria a Anastasia dizer "enviado para 7" e uma nao receber.
    const alcancadas: { id: string; nome: string }[] = [];
    const semWhatsapp: { id: string; nome: string }[] = [];
    for (const v of escolhidas) {
      if (destinoDaVendedora(v)) alcancadas.push({ id: v.id, nome: v.nome });
      else semWhatsapp.push({ id: v.id, nome: v.nome });
    }

    return { alcancadas, semWhatsapp, naoAchados };
  }

  async execute(input: {
    aviso: Aviso;
    solicitante: string | null;
  }): Promise<ResultadoEnvioRecado> {
    const { aviso, solicitante } = input;

    const linhas = await this.repo.destinatarios(aviso.id);

    // ====================================================================
    // A RESERVA VEM ANTES DE QUALQUER ENVIO, e quem reserva e o banco.
    //
    // `resgatar` le e isto manda; sem reivindicar no meio, duas mensagens da
    // mesma gestora processadas em paralelo achavam as duas o mesmo RASCUNHO
    // e as sete vendedoras recebiam o recado DUAS VEZES. Nao ha desfazer.
    //
    // Quem perde a corrida ve `false` e nao manda nada — nem um WhatsApp, nem
    // um evento. E isso tambem resolve o retrocesso que o `so fecha se alguem
    // recebeu` criava: um aviso que ficava em RASCUNHO com todas as
    // destinatarias ja fechadas era um rascunho inerte, com codigo valido e
    // nenhum PREVISTO para mandar — a gestora podia repetir "manda" para
    // sempre e ouvir a mesma recusa sem explicacao.
    // ====================================================================
    if (!(await this.repo.reservar(aviso.id))) {
      this.logger.warn(
        `Recado ${aviso.id}: outro envio ja levou este aviso — nada enviado.`,
      );
      return { enviadas: [], naoEntregues: [], jaSaiu: true };
    }

    // MONTADO UMA VEZ, FORA DO LACO, e pela MESMA funcao que a previa usa.
    // Duas montagens divergiriam, e o sintoma seria a previa mostrar uma
    // coisa e a vendedora receber outra.
    const texto = RecadoDaGestaoService.montarTexto(solicitante, aviso.texto);

    const enviadas: string[] = [];
    const naoEntregues: { nome: string; motivo: ResultadoDestinatario }[] = [];

    // QUEM JA NASCEU FECHADA NO PREPARO entra no resultado sem tentativa de
    // envio. A previa citou essa vendedora; o resultado tambem tem de citar.
    for (const l of linhas) {
      if (l.estado === 'PREVISTO') continue;
      naoEntregues.push({
        nome: await this.nomeDe(l.vendedoraId),
        motivo: l.estado,
      });
    }

    // SEQUENCIAL, uma por vez, cada uma no seu try/catch: o WAHA fora do ar
    // na segunda nao pode derrubar as outras seis.
    for (const l of linhas) {
      if (l.estado !== 'PREVISTO') continue;
      const { nome, motivo } = await this.entregar(
        aviso.id,
        l.vendedoraId,
        texto,
      );
      if (motivo === 'ENVIADO') enviadas.push(nome);
      else naoEntregues.push({ nome, motivo });
    }

    // ==================================================================
    // Daqui para baixo o WhatsApp JA FOI. Nada pode lancar excecao e fazer a
    // Anastasia dizer que falhou algo que a vendedora ja leu — e o
    // precedente do `AvisarVendedoraUseCase`.
    // ==================================================================
    if (enviadas.length > 0) {
      try {
        // UMA linha por recado, nao por vendedora: o detalhe por vendedora ja
        // esta em `avisos_destinatarios`, e duplicar seria duas verdades para
        // manter em sincronia.
        //
        // O payload leva SO `canal` e `origem`, as duas ja na allowlist do
        // `agente_eventos`. O texto vive cifrado em `avisos.texto` — aquele
        // modulo recusa texto livre por construcao, e e certo que recuse.
        //
        // `origem: 'anastasia'` e nao `'painel'` como o plano dizia: o recado
        // tambem se escreve pela porta do WhatsApp, e gravar `painel` seria
        // falso na metade dos casos. O que e verdade nas duas e onde ele foi
        // escrito.
        await this.registrarEvento.execute({
          agente: 'elena',
          tipoEvento: 'recado_enviado',
          correlationId: aviso.id,
          payload: { canal: 'whatsapp', origem: 'anastasia' },
        });
      } catch (err) {
        this.logger.warn(
          `Recado ${aviso.id} enviado, mas o evento nao foi registrado: ${msg(err)}`,
        );
      }
    }

    // O TEXTO NAO ENTRA NO LOG. So o id e as contagens.
    this.logger.log(
      `Recado ${aviso.id}: ${enviadas.length} enviado(s), ` +
        `${naoEntregues.length} nao entregue(s).`,
    );

    // POR NOME, QUE E A ORDEM DA PREVIA (`listar` e nome ASC). A ordem do
    // laco sai da chave da tabela, que e uuid, e nao pode vazar para o que a
    // gestao le — a previa listaria numa ordem e o resultado noutra.
    enviadas.sort(porTexto);
    naoEntregues.sort((a, b) => porTexto(a.nome, b.nome));

    return { enviadas, naoEntregues, jaSaiu: false };
  }

  /**
   * Uma vendedora: resolve o telefone, manda, e fecha com o resultado real.
   *
   * Nunca lanca — devolve o motivo. E o que mantem o laco inteiro de pe.
   */
  /**
   * O nome, resolvido NA LEITURA e nunca gravado em `avisos_destinatarios`:
   * nome em duas tabelas e nome que sai de sincronia.
   *
   * Vendedora fora do cadastro ganha rotulo neutro em vez de derrubar o envio.
   */
  private async nomeDe(vendedoraId: string): Promise<string> {
    const v = await this.vendedoras.buscarPorId(vendedoraId);
    return v?.nome?.trim() || 'uma vendedora';
  }

  private async entregar(
    avisoId: string,
    vendedoraId: string,
    texto: string,
  ): Promise<{ nome: string; motivo: ResultadoDestinatario }> {
    let nome = 'uma vendedora';
    try {
      const vendedora = await this.vendedoras.buscarPorId(vendedoraId);
      if (vendedora?.nome) nome = vendedora.nome;

      const destino = destinoDaVendedora(vendedora);
      if (!destino) {
        return this.fechar(avisoId, vendedoraId, nome, 'SEM_WHATSAPP');
      }

      // Pergunta ao WAHA qual e o chatId real. Concatenar o telefone entrega
      // no vazio quando a conta e anterior ao nono digito.
      const chatId = await this.whatsapp.resolverChatId(destino.numero);
      if (!chatId) return this.fechar(avisoId, vendedoraId, nome, 'FALHOU');

      // PELO NUMERO DA HELENA: quem recebe e uma VENDEDORA, e a resposta dela
      // tem de cair no canal dela.
      await this.whatsapp.enviarTexto(chatId, texto, 'ELENA');

      // CAIR NO PESSOAL FICA VISIVEL, e e para isso que o `canalEmPalavras`
      // existe: "cair no pessoal e justamente o caso que a empresa quer
      // saber, porque e o que ela nao consegue acompanhar". Escondido num
      // sucesso, ninguem descobre. Vai o id, nunca o numero.
      if (destino.canal === 'PESSOAL') {
        this.logger.warn(
          `Recado ${avisoId}: a vendedora ${vendedoraId} recebeu no ` +
            `${canalEmPalavras(destino.canal)} — ela nao tem corporativo.`,
        );
      }

      return this.fechar(avisoId, vendedoraId, nome, 'ENVIADO');
    } catch (err) {
      this.logger.error(
        `Recado ${avisoId} nao chegou a vendedora ${vendedoraId}: ${msg(err)}`,
      );
      return this.fechar(avisoId, vendedoraId, nome, 'FALHOU');
    }
  }

  private async fechar(
    avisoId: string,
    vendedoraId: string,
    nome: string,
    motivo: ResultadoDestinatario,
  ): Promise<{ nome: string; motivo: ResultadoDestinatario }> {
    try {
      await this.repo.fecharDestinatario(avisoId, vendedoraId, motivo);
    } catch (err) {
      // O estado no banco e registro, nao a entrega. Falhar aqui depois de a
      // mensagem ter saido nao pode virar "nao enviei".
      this.logger.error(
        `Recado ${avisoId}: destinataria ${vendedoraId} nao foi fechada ` +
          `como ${motivo}: ${msg(err)}`,
      );
    }
    return { nome, motivo };
  }
}

/**
 * "manda so para a Maria e a Joana" — o recorte por nome.
 *
 * SO SUBTRAI. Cada nome e procurado DENTRO do alcance dela; o que nao casa
 * vira `naoAchados`. Exato antes de parcial, como o `ResolverVendedoraPorNome`.
 *
 * UM NOME QUE CASA COM DUAS LEVA AS DUAS, e isso e seguro aqui por um motivo
 * que nao valeria no lembrete: a previa lista os nomes antes de a gestao
 * confirmar. Quem le a previa ve exatamente quem vai receber — e escolher
 * sozinho no empate seria pior, porque escolheria calado.
 */
function estreitarPorNome(
  alcance: (Vendedora & { id: string })[],
  nomes: string[],
): { escolhidas: (Vendedora & { id: string })[]; naoAchados: string[] } {
  const escolhidas: (Vendedora & { id: string })[] = [];
  const vistos = new Set<string>();
  const naoAchados: string[] = [];

  for (const pedido of nomes) {
    const termo = pedido.trim();
    if (!termo) continue;

    // ====================================================================
    // O TERMO QUE CASAVA COM TODAS — achado na revisao de 30/11.
    //
    // `casaComNome` devolve true PARA QUALQUER NOME quando o termo se reduz a
    // nada depois de tirar a cola. "manda so para a Maria e a Joana" chega do
    // modelo como ['Maria','e','Joana'] — divisao plausivel — e o 'e'
    // alcancava as sete: o recorte que devia SUBTRAIR voltava a alcancar
    // todas, e a previa nao dizia nada porque `naoAchados` saia vazio.
    //
    // Aqui "nao diz nada" vira NAO ACHEI, e nao "achei todos".
    // ====================================================================
    if (!temPalavraDeBusca(termo)) {
      naoAchados.push(termo);
      continue;
    }

    const candidatos = alcance.filter((v) => casaComNome(v.nome, termo));
    const melhores = preferirExato(candidatos, termo, (v) => v.nome);

    if (melhores.length === 0) {
      naoAchados.push(termo);
      continue;
    }
    for (const v of melhores) {
      if (vistos.has(v.id)) continue;
      vistos.add(v.id);
      escolhidas.push(v);
    }
  }

  // De volta a ordem do cadastro: a previa e o envio mostram a lista na mesma
  // ordem, independente de como ela digitou os nomes.
  const ordem = new Map(alcance.map((v, i) => [v.id, i]));
  escolhidas.sort((a, b) => (ordem.get(a.id) ?? 0) - (ordem.get(b.id) ?? 0));

  return { escolhidas, naoAchados };
}

/**
 * A ordem que a gestao le: por nome, como a previa.
 *
 * `localeCompare` com pt-BR porque acento tem de ordenar como letra — "Ângela"
 * antes de "Beatriz", e nao depois de "Zuleica".
 */
function porTexto(a: string, b: string): number {
  return a.localeCompare(b, 'pt-BR');
}

function msg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
