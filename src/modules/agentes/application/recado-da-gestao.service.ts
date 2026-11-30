import { randomInt } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { quandoEmPalavras } from '../../../shared/tempo/instante';
import { VENDEDORA_REPOSITORY } from '../../vendedoras/domain/ports/injection-tokens';
import type { IVendedoraRepository } from '../../vendedoras/domain/ports/repositories/vendedora-repository.port';
import { AVISOS_REPOSITORY } from '../domain/ports/injection-tokens';
import type {
  Aviso,
  Destinatario,
  IAvisosRepository,
} from '../domain/ports/repositories/avisos-repository.port';
import { EnviarRecadoUseCase } from './use-cases/enviar-recado.use-case';

/**
 * Teto de tamanho do recado — o mesmo `TETO_TEXTO` do lembrete.
 *
 * Nao e limite de banco: a coluna e `text`. E o limite de uma coisa que vai
 * chegar como mensagem de WhatsApp em sete celulares. Acima disso deixa de ser
 * recado e vira comunicado, e comunicado ninguem le no celular.
 */
export const TETO_TEXTO_RECADO = 400;

/**
 * O alfabeto do codigo: A-Z e 2-9, SEM `I`, `O`, `0` e `1`.
 *
 * O codigo e lido numa conversa e redigitado — e `I0` contra `1O` e um envio
 * que nao acontece e ninguem entende por que. A ausencia dessas quatro letras
 * e o que faz o handshake funcionar na pratica.
 */
const ALFABETO_CODIGO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Seis caracteres: curto para redigitar, largo para nao sair por acidente. */
const TAMANHO_CODIGO = 6;

/**
 * Quanto tempo uma previa nao confirmada continua valendo.
 *
 * ==========================================================================
 * O MESMO PRAZO DA MEMORIA DA CONVERSA — duas horas, ver
 * `MemoriaConversaService`. E nao e coincidencia: a previa e artefato da
 * conversa, e quando a conversa expira a previa expirou com ela.
 *
 * O PRAZO PASSOU A IMPORTAR EM 30/11, quando o rascunho entrou no system
 * prompt. Antes, uma previa esquecida era so uma linha parada. Agora ela
 * diria a agente "RECADO JA PREPARADO, esperando a resposta dela" dias
 * depois — e um "pode" solto, sobre outro assunto, mandaria um recado de
 * semana passada para sete celulares.
 *
 * Pedido do Lucas no mesmo dia: *"para nao ficar em rascunho (...) dê baixa
 * ou descarta"*.
 * ==========================================================================
 */
const VALIDADE_RASCUNHO_MS = 2 * 60 * 60_000;

/** Janela padrao do `consultar_avisos` quando ela nao disser desde quando. */
const DIAS_PADRAO_CONSULTA = 7;

/** Teto da janela: pedir "do ano" nao pode virar leitura da base inteira. */
const DIAS_MAXIMOS_CONSULTA = 90;

/**
 * Teto de avisos por leitura.
 *
 * Nao e paginacao: e o limite de uma resposta que vai ser LIDA numa conversa
 * de WhatsApp. Cinquenta recados ja e mais do que cabe numa mensagem.
 */
const TETO_LEITURA = 50;

export type ResultadoPreparo =
  | {
      status: 'OK';
      aviso: Aviso;
      alvos: number;
      /**
       * O codigo acabou de nascer, ou e o mesmo de antes?
       *
       * `false` quando o preparo REAPROVEITOU o rascunho vivo — mesmo texto,
       * mesmos alvos. E o que diz ao cliente do LLM que aquele codigo ja foi
       * lido por ela, e por isso pode sair no mesmo turno.
       */
      codigoNovo: boolean;
    }
  | { status: 'VAZIO' }
  | { status: 'LONGO'; teto: number };

/**
 * As tres ferramentas do recado.
 *
 * TODAS OPCIONAIS: sem `usuarioId` o `handlers` devolve `{}` e nenhuma delas
 * chega a ser declarada ao modelo — escopo por ausencia de caminho, como no
 * resto do projeto. Nao existe `if` dentro do handler recusando.
 */
export interface FerramentasDoRecado {
  prepararAviso?: (i: {
    texto: string;
    /** Nomes, quando ela estreitar: "so para a Maria e a Joana". */
    vendedoras?: string[];
  }) => Promise<{
    mensagem: string;
    /**
     * O codigo, SO quando ele acabou de nascer — ausente no preparo que
     * reaproveitou o rascunho. E o que diz ao cliente do LLM se aquela previa
     * ela JA VIU. Ver `codigosNascidosAgora` no `anthropic.client.ts`.
     */
    codigoNovo?: string;
  }>;
  /** Sem `codigo` = "manda a previa que ela acabou de aprovar". */
  enviarAviso?: (i: { codigo?: string }) => Promise<{ mensagem: string }>;
  consultarAvisos?: (i: { dias?: number }) => Promise<{ mensagem: string }>;
}

/**
 * O RECADO DA GESTAO PARA A EQUIPE — 30/11/2026.
 *
 * ==========================================================================
 * POR QUE O RASCUNHO E TABELA, E NAO MEMORIA.
 *
 * O contraste e o `MemoriaConversaService`: la o que se guarda e "o que
 * estavamos falando", que expira sozinho porque perder isso custa uma
 * repeticao. Aqui o que se guarda e um texto que a gestao JA VIU E APROVOU,
 * esperando a ordem de sair para sete celulares.
 *
 * Em RAM, um deploy no meio da conversa apagaria a previa aprovada e faria o
 * codigo que ela tem na mao deixar de valer sem explicacao nenhuma. Em linha,
 * "ajusta quantas vezes quiser" e um UPDATE, e o indice unico parcial da
 * migracao 78 garante que nao existem duas previas vivas da mesma pessoa.
 * ==========================================================================
 *
 * ==========================================================================
 * ESTE E O CONTRARIO DO `avisar-vendedora`, DE PROPOSITO.
 *
 * La esta escrito: "O texto e FIXO, sem LLM: e aviso, nao conversa. (...) Nao
 * existe caminho de codigo para 'avisa a Beatriz em vez da Maria'." Aqui o
 * texto e LIVRE e vai para a equipe inteira — e uma porta que estava fechada
 * por decisao. O que a mantem honesta:
 *
 *   1. o destino NUNCA vem do texto — sai do cadastro cruzado com a equipe;
 *   2. o envio so acontece com um CODIGO que o preparo devolveu;
 *   3. o que sai e BYTE A BYTE o que foi preparado.
 * ==========================================================================
 */
@Injectable()
export class RecadoDaGestaoService {
  private readonly logger = new Logger(RecadoDaGestaoService.name);

  constructor(
    @Inject(AVISOS_REPOSITORY)
    private readonly repo: IAvisosRepository,
    private readonly enviarRecado: EnviarRecadoUseCase,
    @Inject(VENDEDORA_REPOSITORY)
    private readonly vendedoras: IVendedoraRepository,
  ) {}

  /**
   * O envelope que a vendedora le.
   *
   * ESTATICO, e e o que evita um ciclo de injecao: o `EnviarRecadoUseCase`
   * monta o mesmo envelope, e se isto fosse metodo de instancia os dois
   * precisariam um do outro.
   *
   * MONTADO AQUI, nao pelo modelo. O recado vai entre aspas e com a origem
   * dita porque sem isso a vendedora recebe uma frase solta da Helena e nao
   * sabe de quem veio. E o texto entra INTACTO — nem `trim` de espaco interno,
   * nem reescrita: a decisao de 27/10 sobre o valor que vai ao cliente vale
   * igual aqui.
   */
  static montarTexto(solicitante: string | null, texto: string): string {
    // ====================================================================
    // "Aviso DE Fernanda", E SO O PRIMEIRO NOME.
    //
    // Era "Aviso da ${solicitante}", e tinha dois defeitos que sete
    // vendedoras leriam:
    //
    //   "Aviso da Thiago:"                  — o artigo chuta o genero, e a
    //                                         casa tem administrador homem
    //   "Aviso da Fernanda Souza Lima:"     — o nome do cadastro inteiro,
    //                                         que ninguem usa para falar
    //
    // `de` nao tem genero, e o primeiro nome e como as pessoas se chamam —
    // e e o que o `avisar-vendedora` ja faz com o nome da vendedora.
    // ====================================================================
    const primeiro = solicitante?.trim().split(/\s+/)[0];
    const origem = primeiro ? `de ${primeiro}` : 'da gestão';
    return `Aviso ${origem}:\n\n"${texto}"`;
  }

  /**
   * Grava a previa e devolve o codigo.
   *
   * Os `alvos` chegam JA RESOLVIDOS por quem chamou — este servico nao decide
   * quem recebe. E o que mantem a promessa de que o destino nao vem do texto.
   */
  async preparar(
    solicitanteId: string,
    texto: string,
    alvos: string[],
    /**
     * Quem ja se sabe que nao tem por onde receber. Grava como linha fechada
     * em `SEM_WHATSAPP` — a previa cita essa vendedora, entao o registro e o
     * resultado do envio tambem precisam cita-la.
     */
    semWhatsapp: string[] = [],
  ): Promise<ResultadoPreparo> {
    // SO AS PONTAS. O espaco interno e da gestao: "Falta  9 mil" com dois
    // espacos chega com dois espacos, porque o recado sai byte a byte.
    const limpo = texto.trim();
    if (!limpo) return { status: 'VAZIO' };
    if (limpo.length > TETO_TEXTO_RECADO) {
      return { status: 'LONGO', teto: TETO_TEXTO_RECADO };
    }

    // ====================================================================
    // MESMO TEXTO, MESMOS ALVOS? ENTAO E A MESMA PREVIA — reaproveita.
    //
    // A descricao da ferramenta manda preparar sempre antes de enviar. Sem
    // isto, o "pode mandar" dela gerava um codigo NOVO, que por ser novo nao
    // podia sair, e a conversa travava pedindo confirmacao sem fim — foi o
    // que ele viu no local em 30/11:
    //
    //   "Pode"  -> "precisa de uma segunda confirmacao de seguranca"
    //   "sim"   -> "a previa esta pronta... confirma que posso enviar?"
    //   ...
    //
    // E tambem conserta o que estava errado sem ninguem ver: um preparo no
    // turno da confirmacao INVALIDAVA o codigo que ela tinha na mao.
    // ====================================================================
    const vivo = await this.vivoEDentroDoPrazo(
      await this.repo.rascunhoDoDono(solicitanteId),
    );
    if (vivo && vivo.texto === limpo && (await this.mesmosAlvos(vivo.id, alvos, semWhatsapp))) {
      this.logger.log(
        `Rascunho de recado ${vivo.id} reaproveitado — mesma prévia.`,
      );
      return {
        status: 'OK',
        aviso: vivo,
        alvos: alvos.length,
        codigoNovo: false,
      };
    }

    const aviso = await this.repo.rascunhar(
      solicitanteId,
      limpo,
      gerarCodigo(),
      alvos,
      semWhatsapp,
    );

    // O TEXTO NAO ENTRA NO LOG. So o id e a contagem — e o bastante para
    // investigar "por que a Fulana nao recebeu".
    this.logger.log(
      `Rascunho de recado ${aviso.id} preparado para ${alvos.length}.`,
    );
    return { status: 'OK', aviso, alvos: alvos.length, codigoNovo: true };
  }

  /**
   * O rascunho vivo aponta para exatamente estas pessoas?
   *
   * Texto igual com alvo diferente e OUTRA previa — "manda para todas" depois
   * de "manda so para a Maria" tem de gerar codigo novo, senao ela confirmaria
   * um alcance que nao foi o que ela leu.
   */
  private async mesmosAlvos(
    avisoId: string,
    alvos: string[],
    semWhatsapp: string[],
  ): Promise<boolean> {
    const linhas = await this.repo.destinatarios(avisoId);
    const atuais = new Set(linhas.map((l) => l.vendedoraId));
    const pedidos = new Set([...alvos, ...semWhatsapp]);
    if (atuais.size !== pedidos.size) return false;
    for (const id of pedidos) if (!atuais.has(id)) return false;
    return true;
  }

  /**
   * O rascunho daquele dono com aquele codigo, ou null.
   *
   * Normaliza caixa e espaco porque o codigo vem redigitado numa conversa de
   * WhatsApp — " abcdef " e o mesmo codigo que `ABCDEF`. O que NAO se
   * normaliza e o dono: ele entra no WHERE do repositorio.
   */
  async resgatar(
    solicitanteId: string,
    codigo: string,
  ): Promise<Aviso | null> {
    return this.vivoEDentroDoPrazo(
      await this.repo.rascunhoPorCodigo(
        solicitanteId,
        codigo.trim().toUpperCase(),
      ),
    );
  }

  /**
   * O rascunho ainda vale? Vencido, vira `null` — e e DESCARTADO no caminho.
   *
   * O descarte acontece aqui, em quem encontra, e nao num cron: e no maximo um
   * rascunho por pessoa, e um cron para isso seria maquinario para nada. Quem
   * descarta e o `CANCELADO` da migracao 78, que existia sem ninguem escrever.
   */
  private async vivoEDentroDoPrazo(
    aviso: Aviso | null,
  ): Promise<Aviso | null> {
    if (!aviso) return null;
    if (Date.now() - aviso.criadoEm.getTime() <= VALIDADE_RASCUNHO_MS) {
      return aviso;
    }
    try {
      await this.repo.descartarRascunho(aviso.id);
      this.logger.log(`Rascunho de recado ${aviso.id} venceu e foi descartado.`);
    } catch (err) {
      // Nao poder descartar nao pode virar "mandei o recado velho": o retorno
      // `null` ja protege, e o descarte e so arrumacao.
      this.logger.warn(
        `Rascunho ${aviso.id} venceu mas nao foi descartado: ` +
          `${err instanceof Error ? err.message : err}`,
      );
    }
    return null;
  }

  /**
   * O recado pendente, para entrar no system prompt a cada mensagem.
   *
   * ========================================================================
   * EXISTE PORQUE A AGENTE NAO ENXERGAVA O QUE ELA MESMA PREPAROU — pedido do
   * Lucas em 30/11, depois de tres defeitos com a mesma causa:
   *
   *   pedia confirmacao de novo     — nao sabia que havia previa
   *   perguntava "recado ou capa?"  — nao sabia que havia recado
   *   preparava de novo             — so para reaver o codigo
   *
   * A memoria da conversa guarda o TEXTO das mensagens e nada mais: o
   * rascunho, o codigo e os destinatarios nao chegam ao turno seguinte. As
   * tres primeiras correcoes foram frase na descricao da ferramenta — remendo
   * no sintoma, e ele disse o que estava errado nisso: *"quero que voce
   * entenda o contexto do que esta sendo conversado, para nao ter que repetir
   * novamente. Voce nao e um bot com opcoes fechadas."*
   *
   * O MECANISMO JA EXISTIA: `CombinadosService.paraPrompt` injeta os
   * combinados a cada mensagem. Isto e o mesmo, para o rascunho vivo. Vazio
   * quando nao ha nenhum — e aí o prompt fica como era.
   * ========================================================================
   */
  async paraPrompt(usuarioId: string | null | undefined): Promise<string> {
    if (!usuarioId) return '';

    const vivo = await this.vivoEDentroDoPrazo(
      await this.repo.rascunhoDoDono(usuarioId),
    );
    if (!vivo) return '';

    const linhas = await this.repo.destinatarios(vivo.id);
    const vao: string[] = [];
    const fora: string[] = [];
    for (const l of linhas) {
      const v = await this.vendedoras.buscarPorId(l.vendedoraId);
      const nome = v?.nome?.trim() || 'uma vendedora';
      if (l.estado === 'SEM_WHATSAPP') fora.push(nome);
      else vao.push(nome);
    }

    const partes = [
      'RECADO JÁ PREPARADO, esperando a resposta dela:',
      `  texto: "${vivo.texto}"`,
      `  vai para ${contar(vao.length, 'vendedora')}: ${listar(vao)}`,
    ];
    if (fora.length > 0) {
      partes.push(
        `  não recebe: ${listar(fora)} (sem WhatsApp cadastrado)`,
      );
    }
    partes.push(
      '',
      'Esse número é o certo: são as que ela alcança e têm WhatsApp. NÃO ' +
        'QUESTIONE a contagem e não ofereça verificar as outras, mesmo que ' +
        'ela tenha dito "todas" ou "a equipe" — depois do envio você diz ' +
        'quantas receberam.',
      '',
      'Ela JÁ VIU esta prévia — você mostrou. Então:',
      '- se a mensagem dela for confirmação ("pode", "manda", "sim", "isso ' +
        'mesmo"), chame o enviar_aviso AGORA, sem código e sem preparar de ' +
        'novo. NÃO mostre a prévia outra vez e não pergunte de novo.',
      '- se ela mudar o texto ("ajusta o texto para X", "troca para X") ou ' +
        'para quem vai, chame o preparar_aviso com o texto novo. É ajuste ' +
        'DESTE recado — não é catálogo, não é capa, e não há o que perguntar.',
      '- se ela desistir, diga que não enviou e deixe por isso.',
    );
    return partes.join('\n');
  }

  /**
   * As tres ferramentas prontas para o `chatComFerramentas`.
   *
   * ========================================================================
   * O DONO, O NOME E A EQUIPE ENTRAM POR CLOSURE.
   *
   * Nenhuma das tres aceita "de quem" nem "para qual equipe". Nao ha campo
   * para o modelo preencher errado, nem regra de prompt segurando escopo — e
   * a mesma propriedade que torna as ferramentas da Helena imunes a injecao,
   * e o precedente direto e o `LembretesService`.
   *
   * SEM `usuarioId` DEVOLVE `{}`: escopo por ausencia de caminho. A
   * ferramenta nao e declarada ao modelo, em vez de ser declarada e recusar.
   * ========================================================================
   *
   * Todas as frases sao montadas AQUI, no servidor. As de recusa comecam com
   * `NÃO PREPAREI` / `NÃO ENVIEI` em caixa alta, como o `NÃO GUARDEI` do
   * lembrete: e o que impede a agente de dizer que mandou.
   */
  handlers(
    usuarioId: string | null | undefined,
    solicitante: string | null,
    equipe: string[] | null,
  ): FerramentasDoRecado {
    if (!usuarioId) return {};

    return {
      prepararAviso: async ({
        texto,
        vendedoras,
      }: {
        texto: string;
        vendedoras?: string[];
      }) => {
        // A SELECAO VEM ANTES DE GRAVAR, para a previa dizer a verdade sobre
        // quantas e quem fica fora. Gravar e depois descobrir que sobrou zero
        // deixaria um rascunho com codigo valido e nenhuma destinataria.
        const selecao = await this.enviarRecado.selecionar(equipe, vendedoras);

        if (selecao.alcancadas.length === 0) {
          return { mensagem: naoHaParaQuem(selecao) };
        }

        const r = await this.preparar(
          usuarioId,
          texto,
          selecao.alcancadas.map((v) => v.id),
          // A sem WhatsApp vira LINHA ja fechada, e nao fica fora da tabela:
          // a previa a cita, entao o resultado do envio e a consulta do dia
          // seguinte tambem a citam. Antes de 30/11 ela desaparecia depois da
          // previa, e o resultado dizia "Enviado para 6" sem ressalva.
          selecao.semWhatsapp.map((v) => v.id),
        );

        switch (r.status) {
          case 'VAZIO':
            return {
              mensagem:
                'NÃO PREPAREI — não veio o recado. Pergunte o que ela quer avisar.',
            };
          case 'LONGO':
            return {
              mensagem:
                `NÃO PREPAREI — passou de ${r.teto} caracteres. ` +
                'Peça uma versão mais curta.',
            };
          case 'OK': {
            const linhas = [
              r.codigoNovo
                ? 'Prévia do recado — NÃO ENVIEI ainda.'
                : 'Esta prévia ela JÁ VIU — é a mesma de antes, mesmo texto e ' +
                  'mesmas destinatárias.',
              '',
              RecadoDaGestaoService.montarTexto(solicitante, r.aviso.texto),
              '',
              `Vai para ${contar(selecao.alcancadas.length, 'vendedora')}: ` +
                `${listar(selecao.alcancadas.map((v) => v.nome))}.`,
              // ==========================================================
              // A CONTAGEM NAO SE DISCUTE — decisao dele em 30/11.
              //
              // As 16:01 ela comparou o PLURAL da frase dele ("as
              // vendedoras") com o NUMERO da previa (uma) e abriu pergunta
              // tres vezes na mesma conversa: "quer que eu mande para toda a
              // equipe?", "prefere que eu verifique a situacao das outras?".
              //
              // A divergencia existe de verdade; o que faltava era dizer o
              // que fazer com ela. E a mesma regra do resto do recado: o
              // resultado honesto vem DEPOIS do envio, nao como
              // interrogatorio antes. *"Envia e ponto. Depois diz que enviou
              // apenas para 1."*
              // ==========================================================
              'Esse número é o certo: são as que ela alcança e têm WhatsApp. ' +
                'NÃO QUESTIONE a contagem, não compare com o que ela disse ' +
                '("todas", "as vendedoras", "a equipe") e não ofereça ' +
                'verificar as outras. Mostre, mande quando ela confirmar, e ' +
                'depois do envio diga quantas receberam — é lá que o número ' +
                'aparece para ela.',
            ];
            if (selecao.semWhatsapp.length > 0) {
              linhas.push(
                `${listar(selecao.semWhatsapp.map((v) => v.nome))} ` +
                  `${selecao.semWhatsapp.length === 1 ? 'está' : 'estão'} ` +
                  'sem WhatsApp cadastrado e não vai receber.',
              );
            }
            if (selecao.naoAchados.length > 0) {
              linhas.push(
                `Não achei no cadastro: ${listar(selecao.naoAchados)}.`,
              );
            }
            // ============================================================
            // A INSTRUCAO DEPENDE DE ELA JA TER VISTO, e isso conserta a
            // confirmacao dupla de 30/11.
            //
            // A memoria da conversa guarda so o TEXTO das mensagens, nao o
            // resultado das ferramentas: no turno do "pode" o modelo ja nao
            // tem o codigo, e prepara de novo so para reave-lo. Com a
            // instrucao fixa em "mostre e pergunte", ele perguntava outra
            // vez — obediente, e redundante.
            //
            // Reaproveitado significa que existia rascunho dela com ESTE
            // texto e ESTES alvos, e a unica forma de existir e a previa ter
            // sido mostrada antes. Entao "ela ja viu" e verdade, e a ordem
            // passa a ser: se ela confirmou, manda.
            // ============================================================
            linhas.push(
              '',
              r.codigoNovo
                ? 'Mostre a prévia a ela, com o texto exatamente assim, e ' +
                    'pergunte UMA vez se pode enviar. Quando ela responder ' +
                    `que pode, chame o enviar_aviso com o código ${r.aviso.codigo} ` +
                    '— sem preparar de novo e sem pedir confirmação outra ' +
                    'vez. Se ela quiser mudar o texto, aí sim prepare de novo.'
                : 'Se a última mensagem dela foi uma confirmação ("pode", ' +
                    '"manda", "sim", "isso mesmo"), chame o enviar_aviso ' +
                    `AGORA com o código ${r.aviso.codigo}. NÃO pergunte de ` +
                    'novo e NÃO repita a prévia: ela já respondeu. Só volte a ' +
                    'perguntar se ela mudou o texto ou para quem vai.',
            );
            return {
              mensagem: linhas.join('\n'),
              // SO QUANDO NASCEU AGORA. Preparo reaproveitado nao devolve
              // codigo, e e o que deixa a confirmacao dela sair no mesmo
              // turno em vez de pedir confirmacao para sempre.
              codigoNovo: r.codigoNovo ? r.aviso.codigo : undefined,
            };
          }
        }
      },

      enviarAviso: async ({ codigo }: { codigo?: string }) => {
        // ==============================================================
        // SEM CODIGO = "manda a previa que ela acabou de aprovar".
        //
        // A memoria da conversa guarda o TEXTO das mensagens, nao o
        // resultado das ferramentas: no turno do "pode" o modelo ja nao tem
        // o codigo. Exigi-lo obrigava ele a preparar de novo so para
        // reave-lo, e era essa volta que abria espaco para ele perguntar
        // outra vez — a confirmacao dupla de 30/11.
        //
        // E seguro porque rascunho vivo so existe se a previa FOI mostrada,
        // e porque e no maximo UM por pessoa — o indice unico parcial da
        // migracao 78, nao um `if`. Entao nao ha ambiguidade sobre qual
        // recado "manda" significa.
        // ==============================================================
        const aviso = codigo?.trim()
          ? await this.resgatar(usuarioId, codigo)
          : await this.vivoEDentroDoPrazo(
              await this.repo.rascunhoDoDono(usuarioId),
            );
        if (!aviso) {
          // O codigo nao bate com rascunho nenhum DELA. Pode ser codigo
          // inventado pelo modelo, codigo de uma previa que ela ja
          // substituiu, ou recado que ja saiu.
          return {
            mensagem:
              'NÃO ENVIEI — não há prévia com esse código. Prepare o recado ' +
              'de novo, mostre a prévia e use o código que eu devolver.',
          };
        }

        const r = await this.enviarRecado.execute({ aviso, solicitante });

        // JA SAIU NAO E "NAO CONSEGUI". Outro envio levou este aviso antes —
        // as vendedoras ESTAO com o recado. Dizer "nao consegui entregar"
        // aqui faria a gestora avisar de novo por fora, e elas receberiam
        // duas vezes por causa de uma frase errada.
        if (r.jaSaiu) {
          return {
            mensagem:
              'NÃO ENVIEI DE NOVO — esse recado já tinha saído, e as ' +
              'vendedoras já receberam. Diga isso a ela, e não prepare outro ' +
              'sem ela pedir.',
          };
        }

        const ressalvas = r.naoEntregues.map(
          (n) =>
            n.motivo === 'SEM_WHATSAPP'
              ? `A ${n.nome} está sem WhatsApp cadastrado e não recebeu.`
              : `A ${n.nome} não recebeu — a mensagem não saiu.`,
        );

        if (r.enviadas.length === 0) {
          return {
            mensagem: [
              'NÃO ENVIEI — não consegui entregar a ninguém.',
              ...ressalvas,
              'Esse código já não vale mais: se ela quiser tentar de novo, ' +
                'prepare o recado outra vez.',
            ].join(' '),
          };
        }

        return {
          mensagem: [
            `Enviado para ${contar(r.enviadas.length, 'vendedora')}: ` +
              `${listar(r.enviadas)}.`,
            ...ressalvas,
          ].join(' '),
        };
      },

      consultarAvisos: async ({ dias }: { dias?: number }) => {
        const janela = janelaDeDias(dias);
        const desde = new Date(Date.now() - janela * 86_400_000);
        // O DONO ENTRA NO WHERE, como em toda leitura desta familia. Sem ele,
        // quem gerencia uma equipe leria o recado da administracao palavra por
        // palavra e os nomes de vendedoras fora do recorte dela — o que o
        // `verLoja` existe para barrar nas outras ferramentas. Abrir isso para
        // toda a gestao e uma decisao, nao um descuido: ver a porta.
        const lista = await this.repo.enviados(usuarioId, desde, TETO_LEITURA);

        if (lista.length === 0) {
          return {
            mensagem: `Nenhum recado enviado nos últimos ${janela} dias.`,
          };
        }

        // O NOME E RESOLVIDO NA LEITURA, com cache por id nesta chamada —
        // nome nunca e gravado em `avisos_destinatarios`, porque nome em duas
        // tabelas e nome que sai de sincronia.
        const nomes = new Map<string, string>();
        const nomeDe = async (id: string): Promise<string> => {
          const guardado = nomes.get(id);
          if (guardado !== undefined) return guardado;
          const v = await this.vendedoras.buscarPorId(id);
          // Vendedora que saiu do cadastro ganha rotulo neutro: a leitura do
          // recado nao pode cair por causa dela.
          const nome = v?.nome ?? 'uma vendedora que saiu do cadastro';
          nomes.set(id, nome);
          return nome;
        };

        const blocos: string[] = [];
        for (const { aviso, destinatarios } of lista) {
          blocos.push(await this.blocoDoAviso(aviso, destinatarios, nomeDe));
        }

        return { mensagem: blocos.join('\n\n') };
      },
    };
  }

  /** Um recado na resposta do `consultar_avisos`: quando, para quem, e o texto. */
  private async blocoDoAviso(
    aviso: Aviso,
    destinatarios: Destinatario[],
    nomeDe: (id: string) => Promise<string>,
  ): Promise<string> {
    const recebeu: string[] = [];
    const naoRecebeu: { nome: string; estado: Destinatario['estado'] }[] = [];
    for (const d of destinatarios) {
      const nome = await nomeDe(d.vendedoraId);
      if (d.estado === 'ENVIADO') recebeu.push(nome);
      else naoRecebeu.push({ nome, estado: d.estado });
    }

    const quando = aviso.enviadoEm
      ? quandoEmPalavras(aviso.enviadoEm)
      : quandoEmPalavras(aviso.criadoEm);

    const linhas = [
      recebeu.length > 0
        ? `${capitalizar(quando)} — ${contar(recebeu.length, 'vendedora')}: ` +
          `${listar(recebeu)}.`
        : `${capitalizar(quando)} — ninguém recebeu.`,
    ];
    for (const n of naoRecebeu) {
      linhas.push(fraseDoNaoRecebeu(n.nome, n.estado));
    }
    // O TEXTO VOLTA, decifrado da coluna. E a razao de a tabela existir.
    linhas.push(`Texto: "${aviso.texto}"`);
    return linhas.join('\n');
  }
}

/**
 * Por que nao ha para quem preparar — uma frase por caso.
 *
 * Tres situacoes diferentes recebendo a mesma frase e a forma de erro que a
 * auditoria de 30/09 achou no projeto: "nenhuma vendedora" nao explica nada a
 * quem acabou de pedir "manda para a Beatriz".
 */
function naoHaParaQuem(selecao: {
  semWhatsapp: { nome: string }[];
  naoAchados: string[];
}): string {
  if (selecao.naoAchados.length > 0) {
    return (
      `NÃO PREPAREI — não achei ${listar(selecao.naoAchados)} entre as ` +
      'vendedoras que ela alcança. Confirme o nome com ela, ou pergunte se ' +
      'é para todas.'
    );
  }
  if (selecao.semWhatsapp.length > 0) {
    return (
      'NÃO PREPAREI — nenhuma das vendedoras tem WhatsApp cadastrado, então ' +
      'não há por onde mandar. Diga isso a ela.'
    );
  }
  return (
    'NÃO PREPAREI — não há vendedora ativa para receber o recado. Diga isso a ela.'
  );
}

/**
 * Por que ela nao recebeu, na consulta — uma frase por estado.
 *
 * ==========================================================================
 * `PREVISTO` TEM FRASE PROPRIA, e nao e detalhe.
 *
 * Ele significa "nao sei o que aconteceu com ela": a linha ficou para tras
 * porque o `fecharDestinatario` falhou depois de um envio bem-sucedido — o
 * catch dele e deliberadamente silencioso, porque registro nao e entrega — ou
 * porque o processo morreu no meio do laco.
 *
 * Cair no "a mensagem nao saiu" seria a consulta AFIRMAR que uma vendedora
 * nao recebeu algo que ela pode ter lido. Entre dizer errado e dizer "nao
 * consegui confirmar", a segunda e a unica honesta.
 * ==========================================================================
 */
function fraseDoNaoRecebeu(
  nome: string,
  estado: Destinatario['estado'],
): string {
  switch (estado) {
    case 'SEM_WHATSAPP':
      return `A ${nome} estava sem WhatsApp cadastrado e não recebeu.`;
    case 'FALHOU':
      return `A ${nome} não recebeu — a mensagem não saiu.`;
    default:
      return `Da ${nome} eu não consegui confirmar o envio.`;
  }
}

/** "1 vendedora", "6 vendedoras". */
function contar(n: number, palavra: string): string {
  return `${n} ${palavra}${n === 1 ? '' : 's'}`;
}

/** "Maria", "Maria e Joana", "Maria, Joana e Carla". */
function listar(nomes: string[]): string {
  if (nomes.length <= 1) return nomes[0] ?? '';
  return `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`;
}

/**
 * A janela da consulta, em dias.
 *
 * O numero vem do modelo: zero, negativo, fracao e "do ano inteiro" todos
 * chegam. Sem teto, "desde sempre" viraria leitura da base inteira.
 */
function janelaDeDias(dias?: number): number {
  if (typeof dias !== 'number' || !Number.isFinite(dias) || dias < 1) {
    return DIAS_PADRAO_CONSULTA;
  }
  return Math.min(Math.floor(dias), DIAS_MAXIMOS_CONSULTA);
}

function capitalizar(valor: string): string {
  return valor.charAt(0).toUpperCase() + valor.slice(1);
}

/**
 * Seis caracteres sorteados.
 *
 * `randomInt` e nao `Math.random`: nao e segredo, mas um codigo previsivel
 * seria um codigo que o modelo consegue adivinhar — e adivinhar codigo e
 * exatamente o que o handshake existe para impedir.
 */
function gerarCodigo(): string {
  let codigo = '';
  for (let i = 0; i < TAMANHO_CODIGO; i++) {
    codigo += ALFABETO_CODIGO[randomInt(ALFABETO_CODIGO.length)];
  }
  return codigo;
}
