import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ListaEntregue } from '../../../relatorios/application/entregar-relatorio.use-case';
import { PERMISSAO_CATALOGO } from './processar-foto-catalogo.use-case';
import {
  respostaQuandoNaoVeioTexto,
  respostaQuandoVeioSoArtefato,
} from '../resposta-sem-texto';
import type { FotoDeProduto } from '../fotos-de-produto.service';
import {
  MontarArquivoUseCase,
  type ArquivoDoAgente,
} from '../../../relatorios/application/montar-arquivo.use-case';
import { EntregarRelatorioUseCase } from '../../../relatorios/application/entregar-relatorio.use-case';
import { UltimoRelatorioService } from '../../../relatorios/application/ultimo-relatorio.service';
import {
  colunaDaFerramenta,
  tituloDaFerramenta,
} from '../../../relatorios/domain/titulo-da-ferramenta';
import { recorteDoPedido } from '../../../relatorios/domain/recorte-do-pedido';
import { ConfigService } from '@nestjs/config';
import { limparEHigienizar } from '../../../../shared/http/sanitize/sanitize-text.transform';
import {
  ELENA_INTERNA_SYSTEM,
  ELENA_LEMBRETE_EXTRA,
  ELENA_SO_O_DELA_EXTRA,
  HELENA_EQUIPE_EXTRA,
  HELENA_RECADO_EXTRA,
  RELATORIO_EM_ARQUIVO_EXTRA,
} from '../../../agentes/application/personas';
import { LembretesService } from '../../../agentes/application/lembretes.service';
import { RecadoDaGestaoService } from '../../../agentes/application/recado-da-gestao.service';
import { LLM_CLIENT } from '../../../agentes/domain/ports/injection-tokens';
import type { ILlmClient } from '../../../agentes/domain/ports/llm-client.port';
import { WHATSAPP_GATEWAY } from '../../../atendimento/domain/ports/injection-tokens';
import type { IWhatsappGateway } from '../../../atendimento/domain/ports/whatsapp-gateway.port';
import { CLIENTE_REPOSITORY } from '../../../clientes/domain/ports/injection-tokens';
import type { IClienteRepository } from '../../../clientes/domain/ports/repositories/cliente-repository.port';
import { TRANSCRICAO_SERVICE } from '../../../transcricao/domain/ports/injection-tokens';
import {
  LIMITE_SEGUNDOS,
  type ITranscricao,
} from '../../../transcricao/domain/ports/transcricao.port';
import { BuscarVendedoraPorWhatsappUseCase } from '../../../vendedoras/application/use-cases/buscar-vendedora-por-whatsapp.use-case';
import type { Vendedora } from '../../../vendedoras/domain/entities/vendedora.entity';
import { ATENDIMENTO_REPOSITORY } from '../../domain/ports/injection-tokens';
import type { IAtendimentoRepository } from '../../domain/ports/repositories/atendimento-repository.port';
import { RegistrarEventoUseCase } from '../../../agente-eventos/application/use-cases/registrar-evento.use-case';
import { assuntosRestritosEm } from '../assunto-restrito';
import { FerramentasVendedoraService } from '../ferramentas-vendedora.service';
import { FerramentasGestaoService } from '../ferramentas-gestao.service';
import { PermissionsService } from '../../../auth/application/permissions.service';
import { EscopoVendasService } from '../../../vendas/application/escopo-vendas.service';
import { PERMISSAO_GESTAO } from '../../../auth/application/use-cases/buscar-admin-por-telefone.use-case';
import { MemoriaConversaService } from '../memoria-conversa.service';
import { SessaoCatalogoService } from '../sessao-catalogo.service';
import { modeloDeIa } from '../../../../shared/config/modelo-de-ia';

/**
 * Audio que acompanhou a mensagem. Descrito aqui, na camada de aplicacao, para
 * o use case nao depender do tipo que o parser do WAHA exporta na infra.
 */
export interface AudioInterno {
  /** Arquivo ja descriptografado pelo provedor; `null` se ele nao entregou. */
  url: string | null;
  mimetype: string;
  segundos: number | null;
}

export interface MensagemInterna {
  /** Chat de origem, ja traduzido de LID para telefone na borda HTTP. */
  de: string;
  /** Vazio quando a vendedora mandou audio puro — ver `audio`. */
  texto: string;
  audio?: AudioInterno;
  /**
   * QUEM TAMBEM GERENCIA — 07/10/2026.
   *
   * Preenchido quando a MESMA pessoa tem login de gestao alem do cadastro
   * de vendedora. A Nathalia e o caso: gerente de vendas e vendedora, com
   * um numero so — o da Helena.
   *
   * `undefined` e o estado de quase todo mundo, e nada muda: a Helena
   * continua entregando so as ferramentas da vendedora.
   */
  gestao?: { usuarioId: string; role: string };
}

export interface RespostaInterna {
  /** Texto a devolver, ou null quando a mensagem deve ser ignorada em silencio. */
  resposta: string | null;
  /** Rotulo do que aconteceu, para o log. Nunca contem PII. */
  motivo:
    | 'ignorado_remetente_desconhecido'
    | 'ignorado_sem_conteudo'
    | 'relato_registrado'
    | 'conversa'
    | 'audio_nao_entendido'
    | 'falha_agente';
  /** Ver `RespostaDoCanal.fotos` — vao depois do texto, quando existirem. */
  fotos?: FotoDeProduto[];
  /** Ver `RespostaDoCanal.arquivo` — o PDF ou a planilha que ela pediu. */
  arquivo?: ArquivoDoAgente;
  /**
   * A LISTA INTEIRA EM MENSAGENS — 28/10/2026.
   *
   * Vem DEPOIS do texto, como as fotos e o arquivo, e e mutuamente
   * exclusiva com `arquivo`: quem pediu a lista nao recebe tambem um anexo.
   * Acima do teto de mensagens o `EntregarRelatorioUseCase` troca para
   * arquivo sozinho, e ai e o `arquivo` que vem preenchido.
   */
  lista?: ListaEntregue;
}

/**
 * Porta de entrada do canal INTERNO de WhatsApp (vendedoras).
 *
 * DEFAULT-DENY POR REMETENTE, e essa e a primeira coisa que acontece: telefone
 * que nao pertence a uma vendedora ativa nao recebe resposta e NAO chega ao
 * LLM. Nao e "numero secreto e torcer" — e verificacao no banco, pelo HMAC do
 * telefone, antes de qualquer processamento.
 *
 * Silencio, e nao uma mensagem de erro, e deliberado: responder "voce nao esta
 * cadastrado" confirmaria a quem sondasse que existe um canal aqui.
 *
 * ==========================================================================
 * O AGENTE VEM ANTES DO RELATO, e a ordem importa.
 *
 * Ate 20/08/2026 toda mensagem ia direto para o extrator de relato. Ao ganhar
 * ferramentas, manter essa ordem seria perigoso: uma pergunta como "como esta
 * minha agenda hoje?" chegando com cobranca aberta cairia num extrator que
 * procura {contatou, resultado} — e ele poderia devolver NAO_CONSEGUIU_FALAR,
 * gravando um relato falso e agendando retomada. Errado e silencioso.
 *
 * Entao quem decide o que a mensagem E e o agente, e registrar o relato virou
 * ferramenta dele. A EXTRACAO continua identica, no
 * ProcessarRelatoVendedoraUseCase: o agente roteia, o especialista extrai.
 *
 * ESCOPO: as ferramentas recebem o `vendedoraId` por CLOSURE, resolvido do
 * telefone. Nenhuma aceita "de quem" como parametro — nao e regra de prompt, e
 * ausencia de caminho.
 * ==========================================================================
 */
@Injectable()
export class ProcessarMensagemInternaUseCase {
  private readonly logger = new Logger(ProcessarMensagemInternaUseCase.name);

  constructor(
    private readonly identificarVendedora: BuscarVendedoraPorWhatsappUseCase,
    private readonly ferramentas: FerramentasVendedoraService,
    // AS DE GESTAO, para quem acumula os dois papeis — 07/10/2026. E o
    // MESMO servico que a Anastasia usa: o escopo sai do contexto, nao de
    // uma copia das regras aqui.
    private readonly ferramentasGestao: FerramentasGestaoService,
    private readonly permissoes: PermissionsService,
    private readonly escopoVendas: EscopoVendasService,
    // OS LEMBRETES PESSOAIS, para quem acumula a gestao — 08/10/2026. O
    // MESMO servico da Anastasia; o dono sai do `usuarioId`, por closure.
    private readonly lembretes: LembretesService,
    @Inject(ATENDIMENTO_REPOSITORY)
    private readonly atendimentos: IAtendimentoRepository,
    @Inject(CLIENTE_REPOSITORY)
    private readonly clientes: IClienteRepository,
    @Inject(LLM_CLIENT)
    private readonly llm: ILlmClient,
    @Inject(WHATSAPP_GATEWAY)
    private readonly whatsapp: IWhatsappGateway,
    @Inject(TRANSCRICAO_SERVICE)
    private readonly transcricao: ITranscricao,
    private readonly memoria: MemoriaConversaService,
    private readonly config: ConfigService,
    private readonly eventos: RegistrarEventoUseCase,
    // RF33 — onde fica a peca de que a conversa falou. No FIM da lista, pelo
    // motivo de sempre: parametro novo no meio quebra os testes que constroem
    // este caso de uso a mao.
    private readonly sessao: SessaoCatalogoService,
    // RF36 e RF37 — quem transforma a ultima resposta em PDF ou planilha.
    private readonly entregarRelatorio: EntregarRelatorioUseCase,
    private readonly ultimoRelatorio: UltimoRelatorioService,
    // O RECADO DA GESTAO PARA A EQUIPE — 04/12/2026. O MESMO servico que a
    // Anastasia usa: o dono, o nome e a equipe entram por closure, e nenhuma
    // das tres ferramentas tem campo de remetente.
    private readonly recados: RecadoDaGestaoService,
  ) {}

  async execute(msg: MensagemInterna): Promise<RespostaInterna> {
    const telefone = msg.de.replace(/@.*$/, '');
    const vendedora = await this.identificarVendedora.execute(telefone);

    if (!vendedora?.id) {
      // Nao logamos o numero: e PII, e o log e o lugar mais facil de vazar.
      this.logger.debug(
        'Mensagem interna de remetente nao reconhecido — ignorada.',
      );
      return { resposta: null, motivo: 'ignorado_remetente_desconhecido' };
    }

    const vendedoraId = vendedora.id;
    const primeiroNome = vendedora.nome.trim().split(/\s+/)[0];

    // AUDIO VIRA TEXTO AQUI, E SO AQUI — depois do default-deny, de proposito.
    //
    // Transcrever e chamada PAGA. Se acontecesse na borda HTTP, qualquer pessoa
    // que mandasse audio para o numero queimaria credito, inclusive quem nunca
    // sera atendido. Atras do reconhecimento da vendedora, audio de estranho
    // sai tao barato quanto texto de estranho: nao sai do lugar.
    //
    // Daqui para baixo nada sabe que houve audio. O texto segue exatamente o
    // caminho de uma mensagem digitada.
    const textoDaMensagem = await this.resolverTexto(msg);
    if (textoDaMensagem === null) {
      return {
        resposta:
          `${primeiroNome}, chegou seu áudio mas não consegui ouvir. ` +
          `Pode mandar por escrito?`,
        motivo: 'audio_nao_entendido',
      };
    }
    if (!textoDaMensagem) {
      // Nao deveria acontecer: o parser do webhook so entrega mensagem com
      // texto ou com audio. Se acontecer, silencio — e melhor que mandar
      // string vazia para o LLM e receber um 400.
      return { resposta: null, motivo: 'ignorado_sem_conteudo' };
    }

    // A carteira e por codigo do ERP, nao por id — e o mesmo campo que o
    // avisar_vendedora usa. Vendedora sem codigo simplesmente nao tem
    // carteira, e as ferramentas devolvem vazio.
    const codigoErp = vendedora.codigoErp;

    // A CHAVE DA CONVERSA, E ELA SOBE PARA CA — 03/12/2026.
    //
    // E o ID, nunca o telefone — ver `MemoriaConversaService`. Subiu porque
    // deixou de servir so a memoria: as ferramentas da EQUIPE precisam dela
    // para guardar a tabela, e elas sao montadas algumas linhas abaixo.
    const chave = MemoriaConversaService.chaveVendedora(vendedoraId);

    // O que o agente precisa saber antes de decidir. Pre-carregado como DADO,
    // do mesmo jeito que a Anastasia do painel recebe o contexto da aba.
    const pendencia = await this.montarContextoPendencia(vendedoraId);

    // AS FERRAMENTAS DE GESTAO SUBIRAM PARA CA — 08/10/2026.
    //
    // Antes eram montadas dentro da chamada ao modelo. Vieram para antes do
    // prompt porque o PROMPT precisa saber se elas entraram: o pedaco sobre
    // lembrete so pode ser dito a quem TEM a ferramenta. Ver
    // `ELENA_LEMBRETE_EXTRA` — o porque esta no cabecalho dele.
    const deGestao = await this.ferramentasDeGestao(
      msg.gestao,
      primeiroNome,
      chave,
      vendedoraId,
    );

    // ====================================================================
    // O LEMBRETE SAIU DE DENTRO DAS FERRAMENTAS DE GESTAO — 01/12/2026.
    //
    // Ate aqui ele so existia para quem acumulava login de painel, e nao por
    // decisao de produto: a tabela exigia `admin_user_id`. A migracao 79 deu
    // um segundo dono possivel, e a Keyciane deixou de esbarrar na chave
    // estrangeira.
    //
    // AS FERRAMENTAS DE GESTAO FICARAM ONDE ESTAVAM, atras de
    // `PERMISSAO_GESTAO`. Tirar o lembrete de dentro delas nao podia levar o
    // resto junto — e ha teste para isso.
    // ====================================================================
    const deLembrete = await this.ferramentasDeLembrete(vendedora);

    // ====================================================================
    // O ESCOPO E UM DOS DOIS BLOCOS — 03/12/2026.
    //
    // O PORTAO E O CONJUNTO, e nao um handler nomeado: o bloco fala das
    // ferramentas da equipe no plural, e um objeto vazio e exatamente o
    // que `ferramentasDeGestao` devolve quando a permissao nao esta la.
    // Papel nao serve — ver o cabecalho dos dois blocos em `personas.ts`.
    // ====================================================================
    const temEquipe = Object.keys(deGestao).length > 0;

    // ====================================================================
    // A PREVIA ESPERANDO RESPOSTA ENTRA NO PROMPT — 04/12/2026, o gemeo do
    // que o canal da gestao ganhou em 30/11.
    //
    // O rascunho e TABELA, e nao memoria de conversa: a memoria guarda o
    // texto das mensagens, e por isso a agente nao enxergava a previa que
    // ela mesma tinha acabado de mostrar — perguntava de novo, e um "pode"
    // solto nao achava recado nenhum para enviar.
    //
    // E AQUI ISSO PESA MAIS DO QUE LA: o back roda `start:prod`, e cada
    // `npm run build` apaga a memoria da conversa. Sem esta linha a previa
    // morreria exatamente no ciclo de teste de quem desenvolve isto.
    //
    // PERGUNTA-SE PELO HANDLER, como o bloco: com `equipe === null` nao ha
    // recado para ter rascunho.
    // ====================================================================
    const rascunhoDeRecado =
      'prepararAviso' in deGestao && msg.gestao
        ? await this.recados.paraPrompt(msg.gestao.usuarioId)
        : '';

    const system =
      `${ELENA_INTERNA_SYSTEM}\n\n` +
      `Você está falando com ${primeiroNome}. Agora são ${agoraLocal()} (fuso da loja) — ` +
      `use isto para entender "hoje", "amanhã" e horários relativos.\n\n${pendencia}` +
      `\n\n${temEquipe ? HELENA_EQUIPE_EXTRA : ELENA_SO_O_DELA_EXTRA}` +
      // A FERRAMENTA DECIDE A FRASE, e nao o papel. Perguntar pelo handler
      // garante que as duas nunca se separem: se um dia o lembrete sair
      // daqui, a promessa sai junto, sozinha.
      ('guardarLembrete' in deLembrete ? `\n\n${ELENA_LEMBRETE_EXTRA}` : '') +
      // O RECADO TEM BLOCO PROPRIO, e pela MESMA regra: pergunta-se pelo
      // handler. Nao basta "ela gerencia uma equipe" — com `equipe === null`
      // as ferramentas de leitura vem e o recado nao, e prometer ali seria a
      // agente dizendo "mandei" sem nada ter saido.
      ('prepararAviso' in deGestao ? `\n\n${HELENA_RECADO_EXTRA}` : '') +
      (rascunhoDeRecado ? `\n\n${rascunhoDeRecado}` : '') +
      // MANDAR EM ARQUIVO — a ferramenta existe aqui desde 21/10 e o prompt
      // nao dizia uma palavra sobre ela. Em 23/10 isso cobrou o preco: "gera
      // um pdf" depois de uma consulta caiu no CATALOGO, porque o unico
      // lugar que falava de PDF era o paragrafo do catalogo.
      `\n\n${RELATORIO_EM_ARQUIVO_EXTRA}`;

    let relatoRegistrado = false;

    // A conversa anterior dela, se houver. Sem isso "e amanha?" chegaria como
    // frase solta.
    const historico = this.memoria.carregar(chave);
    const pergunta = limparEHigienizar(textoDaMensagem);

    // A TABELA GUARDADA ENVELHECE AQUI — o gemeo deste esta no canal da
    // gestao, com o motivo escrito por extenso. Em resumo: chegou mensagem
    // nova, o que estava guardado para virar PDF fica um passo mais velho.
    this.ultimoRelatorio.envelhecer(chave);

    // O REGISTRO DO RN-01(g) — 28/09/2026. Nao muda a resposta, nao bloqueia
    // nada e nao e esperado: a Equipe AT pediu para ENXERGAR quando a
    // vendedora pergunta por quantidade ou custo. A barreira ja esta no lugar
    // (a ferramenta dela devolve `disponivel`, sem numero), entao aqui e so
    // visibilidade de gestao. Ver `assunto-restrito.ts`.
    await this.registrarConsultaRestrita(vendedoraId, pergunta);

    try {
      const { texto, fotos, arquivo, lista, semTexto } =
        await this.llm.chatComFerramentas({
          model: modeloDeIa(
            this.config,
            'ANTHROPIC_MODEL_INTERNO',
            'claude-opus-4-8',
          ),
          system,
          // O TETO SUBIU DE 700 PARA 1500 — 05/10/2026.
          //
          // Setecentos foi escolhido quando a resposta mais longa era um
          // panorama de poucas linhas. Hoje a agente lista vinte clientes com
          // nome e data (cerca de 450 tokens), e a quebra por tipo engordou a
          // linha de cada vendedora. Uma lista de vinte ja raspava o teto.
          //
          // E O CORTE E SILENCIOSO: o cliente do LLM so reclama de
          // `stop_reason` quando a resposta vem SEM TEXTO. Resposta truncada
          // no meio do decimo quinto nome chega inteira do ponto de vista do
          // codigo, e vira "a agente esqueceu o resto" para quem le.
          maxTokens: 1500,
          mensagens: [...historico, { role: 'user', content: pergunta }],
          // WhatsApp nao renderiza grafico. Oferecer a ferramenta so convida o
          // modelo a tentar e depois se desculpar.
          graficos: false,
          // AS FERRAMENTAS VEM DO SERVICO — o MESMO que a Elena do painel usa.
          // Aqui fica so o que e proprio do WhatsApp: quem esta falando (por
          // closure, do telefone resolvido), a memoria e a ausencia de grafico.
          // ================================================================
          // QUEM TAMBEM GERENCIA RECEBE OS DOIS CONJUNTOS — 07/10/2026.
          //
          // A Nathalia e gerente de vendas E vendedora, com um numero so: o
          // da Helena. Antes disto, metade do trabalho dela nao tinha canal
          // — ela via a propria carteira e nao via a equipe.
          //
          // A ORDEM NAO ARBITRA NADA. Onde os dois conjuntos usam o MESMO
          // nome de ferramenta — `consultar_produtos` e `clientes_por_epoca`
          // —, quem decide e o cliente do LLM, que declara a versao da
          // vendedora quando as duas chaves estao presentes. Ver os
          // `!params.consultarProdutos` em `anthropic.client.ts`.
          //
          // E O ESCOPO CONTINUA O DA GESTAO: equipe, `verLoja` e
          // `verQuantidade` saem do papel dela, pelo MESMO servico que a
          // Anastasia usa. Nenhuma regra e reescrita aqui.
          // ================================================================
          ...deGestao,
          ...deLembrete,
          // TODA CONSULTA PODE VIRAR ARQUIVO — RF36 e RF37, 21/10/2026.
          //
          // O ouvinte roda no funil por onde TODA leitura passa, entao nao ha
          // uma linha por ferramenta para alguem esquecer na proxima. O texto
          // e o da FERRAMENTA, nao o do modelo.
          // O RECORTE E A COLUNA ENTRAM AQUI — 26/10/2026. O titulo ganha
          // "Camila · agosto de 2026", e o cabecalho da coluna passa a dizer
          // o que e cada LINHA em vez de repetir o titulo.
          aoResponderConsulta: (ferramenta, texto, pedido) =>
            this.ultimoRelatorio.guardarTexto(
              chave,
              tituloDaFerramenta(ferramenta),
              texto,
              {
                coluna: colunaDaFerramenta(ferramenta),
                recorte: recorteDoPedido(pedido),
              },
            ),
          // MANDAR EM ARQUIVO — RF36 e RF37, e vale aqui pelo mesmo motivo que
          // vale na gestao: "tanto a gestao com a Anastasia como a Helena".
          // TRES DESTINOS DESDE 28/10: a conversa, o PDF e a planilha.
          mandarRelatorio: async ({ formato }) =>
            // O NOME DELA VAI NO RODAPE, como o da gestao vai. Faltava, e o
            // efeito e um documento que circula sem dizer de quem saiu.
            this.entregarRelatorio.execute(chave, formato, {
              geradoPor: vendedora.nome,
            }),
          ...this.ferramentas.montar({
            vendedoraId,
            codigoErp,
            // Liga a consulta de agora ao "manda em PDF" de daqui a pouco.
            chaveDaConversa: chave,
            // A frase ORIGINAL habilita o relato — ver ContextoVendedora.
            textoOriginal: textoDaMensagem,
            aoRegistrarRelato: () => {
              relatoRegistrado = true;
            },
            // RF33 — a peca de que a conversa acabou de falar. Quem sabe o chat
            // e quem monta as ferramentas; o caso de uso nao conhece sessao.
            aoFalarDePeca: (peca) =>
              this.sessao.lembrarPecaFalada(msg.de, peca),
          }),
        });

      // ==================================================================
      // RESPOSTA SEM TEXTO NAO PODE VIRAR SILENCIO — 09/10/2026.
      //
      // O webhook ignora `!resposta`, e a vendedora ficaria esperando
      // depois de ter visto o "digitando...". O gemeo deste guarda esta no
      // `processar-mensagem-gestao`, e o defeito foi visto la primeiro.
      // Ver `resposta-sem-texto.ts`.
      //
      // E NAO GUARDA NA MEMORIA: o turno nao produziu resposta, e gravar o
      // vazio faria a proxima se apoiar num buraco.
      // ==================================================================
      if (!texto) {
        this.logger.warn(
          `Resposta sem texto no canal interno (motivo: ${semTexto ?? 'desconhecido'}).`,
        );

        // TURNO QUE PRODUZIU ARTEFATO NAO TERMINA EM DESCULPA — 21/10/2026.
        // O arquivo (ou a foto) ja esta pronto nesta variavel; sem frase, o
        // webhook o descartaria. Ver `respostaQuandoVeioSoArtefato`.
        const frase = respostaQuandoVeioSoArtefato({
          arquivo: Boolean(arquivo),
          fotos: fotos?.length,
        });
        if (frase) {
          this.memoria.registrar(chave, pergunta, frase);
          return {
            resposta: frase,
            motivo: relatoRegistrado ? 'relato_registrado' : 'conversa',
            fotos,
            arquivo,
            lista,
          };
        }

        return {
          resposta: respostaQuandoNaoVeioTexto(semTexto),
          motivo: 'falha_agente',
        };
      }

      // So guarda o que deu certo. Turno com falha na memoria faria a proxima
      // resposta se apoiar num erro.
      this.memoria.registrar(chave, pergunta, texto);

      // ====================================================================
      // E O QUE A CONVERSA NÃO MOSTROU SAI SOZINHO — 28/10/2026.
      //
      // *"Por padrão toda lista ou consulta deve listar tudo... se não tiver
      // [quantidade] deve vir tudo de uma vez no WhatsApp."*
      //
      // Até aqui a lista inteira dependia de o modelo oferecer e a pessoa
      // responder — dois turnos para entregar o que estava pronto no
      // primeiro. Agora é o padrão, e não passa por ele.
      //
      // SÓ QUANDO NADA FOI ENTREGUE: se ela pediu o PDF, ou se o modelo
      // chamou o LISTA sozinho, mandar de novo duplicaria.
      //
      // E DENTRO DE UM `try` — a lição das fotos, de 07/10: isto é um EXTRA
      // depois da resposta pronta. Falhar aqui não pode transformar uma
      // resposta boa em "tive um problema do meu lado" — que foi exatamente o
      // que aconteceu na primeira versão disto, pego no `npm test`.
      // ====================================================================
      let arquivoFinal = arquivo;
      let listaFinal = lista;
      if (!arquivoFinal && !listaFinal) {
        try {
          const faltou = await this.entregarRelatorio.oQueFaltou(chave, {
            geradoPor: vendedora.nome,
          });
          if (faltou?.tipo === 'ARQUIVO') arquivoFinal = faltou.arquivo;
          else if (faltou) listaFinal = faltou;
        } catch (err) {
          this.logger.warn(
            `A lista inteira nao foi montada: ${String(err)}. A resposta sai sem ela.`,
          );
        }
      }

      return {
        resposta: texto,
        motivo: relatoRegistrado ? 'relato_registrado' : 'conversa',
        // Ver `RespostaDoCanal.fotos`: vao junto, depois do texto.
        fotos,
        // E o arquivo, por ultimo — ver `RespostaDoCanal.arquivo`.
        arquivo: arquivoFinal,
        // E a lista inteira — por padrao desde 28/10/2026.
        lista: listaFinal,
      };
    } catch (err) {
      this.logger.error(
        `Falha do agente interno: ${err instanceof Error ? err.message : err}`,
      );
      return {
        resposta:
          'Tive um problema aqui do meu lado agora. Pode me mandar de novo daqui a pouco?',
        motivo: 'falha_agente',
      };
    }
  }

  /**
   * Devolve o texto da mensagem, transcrevendo o audio quando for o caso.
   *
   * @returns o texto; ou `null` quando havia audio e nao deu para transformar
   *          em texto — caso em que quem chama avisa a vendedora, em vez de
   *          ficar mudo.
   */
  private async resolverTexto(msg: MensagemInterna): Promise<string | null> {
    const digitado = msg.texto?.trim() ?? '';
    if (digitado) return digitado;
    if (!msg.audio) return '';

    const { url, mimetype, segundos } = msg.audio;

    // Recusa ANTES de baixar quando o proprio payload ja diz que e longo
    // demais. Barato, e evita pagar por uma transcricao que sairia ruim.
    if (segundos !== null && segundos > LIMITE_SEGUNDOS) {
      this.logger.warn(`Audio de ${segundos}s acima do teto — nao transcrito.`);
      return null;
    }
    if (!url) {
      // O WAHA reconheceu o audio mas nao entregou o arquivo. Quase sempre e
      // download de midia desligado no WAHA — configuracao dele, nao nossa.
      this.logger.warn('Audio sem URL de arquivo — o WAHA nao baixou a midia.');
      return null;
    }
    if (!this.transcricao.disponivel()) {
      this.logger.warn('Transcricao indisponivel (sem OPENAI_API_KEY).');
      return null;
    }

    const arquivo = await this.whatsapp.baixarMidia(url);
    if (!arquivo) return null;

    const texto = await this.transcricao.transcrever({
      conteudo: arquivo.conteudo,
      // O content-type do download e mais confiavel que o do payload, mas se
      // vier generico o do payload vale mais.
      mimetype: arquivo.mimetype.startsWith('audio')
        ? arquivo.mimetype
        : mimetype,
    });

    if (!texto) return null;
    // So o tamanho no log: o conteudo e do mesmo nivel de sigilo da mensagem.
    this.logger.debug(`Audio transcrito (${texto.length} caracteres).`);
    return texto;
  }

  /**
   * O registro do requisito RN-01(g) — 28/09/2026.
   *
   * ========================================================================
   * NAO E BARREIRA, E VISIBILIDADE. E POR ISSO NUNCA DERRUBA A RESPOSTA.
   *
   * A vendedora nao alcanca quantidade nem custo por caminho nenhum: a
   * ferramenta dela devolve `disponivel: boolean` desde 25/09 e a API de
   * produtos omite os campos desde 28/09. Perguntar ja nao funcionava.
   *
   * O pedido da Equipe AT foi enxergar QUANDO a pergunta acontece. Entao o
   * `catch` aqui e deliberado: se o registro falhar — banco fora, payload
   * recusado —, a vendedora nao pode ficar sem resposta por causa de uma
   * linha de auditoria que ninguem estava esperando naquele instante. O erro
   * vai para o log da aplicacao, onde tem dono.
   *
   * VAI O ASSUNTO, NUNCA O TEXTO. A pergunta dela pode citar cliente, e a
   * regra de ouro do `agente_eventos` e que PII nao entra no payload.
   * ========================================================================
   */
  private async registrarConsultaRestrita(
    vendedoraId: string,
    pergunta: string,
  ): Promise<void> {
    const assuntos = assuntosRestritosEm(pergunta);
    if (assuntos.length === 0) return;

    try {
      // Um evento por assunto: "qual o custo e quantas tem" e uma pergunta so
      // com duas respostas negadas, e juntar as duas numa linha faria a
      // contagem por assunto mentir.
      for (const assunto of assuntos) {
        await this.eventos.execute({
          agente: 'elena',
          tipoEvento: 'consulta_restrita',
          vendedoraId,
          payload: { assuntoRestrito: assunto },
        });
      }
    } catch (err) {
      this.logger.error(
        `Falha ao registrar consulta restrita da vendedora ${vendedoraId}: ` +
          `${err instanceof Error ? err.message : err}`,
      );
    }
  }

  /**
   * A cobranca aberta, se houver, entra no prompt como CONTEXTO — e o que
   * permite o agente reconhecer "falei com ela, pediu para retornar amanha"
   * como relato daquele cliente, em vez de conversa solta.
   *
   * Sem cobranca aberta, a frase diz isso — para ele nao chamar a ferramenta a
   * toa e acabar registrando relato de um contato que ninguem pediu.
   */
  /**
   * As ferramentas de lembrete — de TODA vendedora reconhecida.
   *
   * ========================================================================
   * O DONO SAI DO VINCULO `vendedoras.admin_user_id`, E DE MAIS NADA.
   *
   * ========================================================================
   * E POR QUE NAO `msg.gestao`, QUE ERA A PRIMEIRA VERSAO DISTO.
   *
   * `msg.gestao` parece dizer "tem login", e nao diz. Ele so e preenchido
   * quando AQUELE NUMERO esta em `admin_users`, E a conta esta ativa, E o
   * papel tem `agentes:anastasia` (ver `BuscarAdminPorTelefoneUseCase`). Tres
   * coisas que nao sao identidade. Com ele no lugar do vinculo:
   *
   *   - a Aline Pinho, que tem login num numero DIFERENTE do de vendedora,
   *     nunca seria reconhecida como a mesma pessoa — e os 56 lembretes dela
   *     sumiriam da Helena;
   *   - tirar `agentes:anastasia` de um papel migraria os lembretes de quem
   *     o tinha para uma lista nova e vazia, e "cancela o das 9" responderia
   *     "nao achei" com o lembrete tocando mesmo assim;
   *   - um telefone corporativo que por acaso tambem esteja num
   *     `admin_users` de OUTRA pessoa daria a ela a lista pessoal da
   *     vendedora.
   *
   * O vinculo e a AFIRMACAO de que e a mesma pessoa, feita no cadastro. E o
   * mesmo campo que a tela de Vendas ja usa para a mesma pergunta.
   * ========================================================================
   *
   * SEM `id` NAO CHEGA AQUI. A guarda no topo do `execute` devolve
   * 'ignorado_remetente_desconhecido' antes — linha de cadastro incompleta
   * nao e pessoa, e a mensagem dela nem vai ao modelo. Nao ha ramo para isso
   * nesta funcao, de proposito: ramo morto sugere um caso que nao existe.
   *
   * O dono entra por CLOSURE, como na Anastasia: nenhuma das quatro
   * ferramentas tem campo "de quem", entao nao ha o que o modelo preencha
   * errado — e o lembrete de uma nunca aparece para outra.
   * ========================================================================
   */
  private async ferramentasDeLembrete(
    vendedora: Vendedora,
  ): Promise<Record<string, unknown>> {
    if (!vendedora.id) return {};

    if (!vendedora.adminUserId) {
      return this.lembretes.handlers(
        { tipo: 'VENDEDORA', id: vendedora.id },
        'HELENA',
      );
    }

    // A ADOCAO, quando a vendedora ganhou login DEPOIS de ja ter lembretes:
    // o que estava sob ela passa para o login, para a lista nao se partir.
    // Normalmente move zero, e e idempotente de proposito.
    //
    // ======================================================================
    // E A FALHA DELA NAO PODE CALAR A CONVERSA.
    //
    // E uma ESCRITA, e escrita falha — um deadlock com a outra mensagem dela
    // e o caminho mais provavel. Sem este catch a excecao sobe inteira: o
    // `comDigitando` do roteador so tem `finally`, entao ela veria
    // "digitando..." e depois NADA, nem a resposta de desculpa.
    //
    // A adocao nao e necessaria para responder — a proxima mensagem adota.
    // E o mesmo defeito da leitura da equipe fora do `try`, de 30/11.
    // ======================================================================
    try {
      await this.lembretes.adotar(vendedora.adminUserId);
    } catch (err) {
      this.logger.warn(
        `Falha ao adotar os lembretes da vendedora ${vendedora.id}: ` +
          `${err instanceof Error ? err.message : 'erro desconhecido'}`,
      );
    }

    // O CANAL E 'HELENA' MESMO COM DONO USUARIO, e e a razao da migracao 80:
    // ela pediu aqui, e e aqui que o aviso tem de voltar.
    return this.lembretes.handlers(
      { tipo: 'USUARIO', id: vendedora.adminUserId },
      'HELENA',
    );
  }

  /**
   * As ferramentas de gestao de quem acumula os dois papeis.
   *
   * `{}` PARA QUASE TODO MUNDO, e e o caminho que nao custa nada: sem
   * `gestao` nao ha consulta de permissao nenhuma, e a Helena fica
   * exatamente como era.
   *
   * A PERMISSAO E CONFERIDA DE NOVO AQUI. O roteador ja sabe que a pessoa
   * tem login de gestao, mas "ter login" nao e "poder usar a agente" —
   * quem decide isso e `PERMISSAO_GESTAO`, a mesma chave da Anastasia. Uma
   * barreira a mais no lugar onde o conjunto e montado.
   */
  private async ferramentasDeGestao(
    gestao: MensagemInterna['gestao'],
    nome: string,
    chaveDaConversa: string,
    vendedoraId: string,
  ): Promise<Record<string, unknown>> {
    if (!gestao) return {};

    const podeGerir = await this.permissoes.possui(
      gestao.role,
      PERMISSAO_GESTAO,
    );
    if (!podeGerir) return {};

    // AS VENDEDORAS QUE ELA ALCANCA, do MESMO servico que a tela de Vendas
    // usa: uma regra, tres portas. Subiu para ca em 04/12 porque passou a
    // ter DOIS leitores com recortes diferentes — ver o `filter` abaixo.
    const equipe = await this.escopoVendas.equipeDoUsuario(gestao.usuarioId);

    return {
      ...this.ferramentasGestao.montar({
        solicitante: nome,
        // ================================================================
        // A CHAVE FALTAVA AQUI DESDE 07/10/2026, e o preco foi uma
        // promessa sem entrega: *"as listas completas saem logo abaixo"*
        // e nada saindo.
        //
        // Sem ela, `ultimoRelatorio.guardar(null)` retorna na primeira
        // linha e a tabela rica e descartada EM SILENCIO. O que sobra e a
        // captura generica do funil, que e pobre — e
        // `quantasNaoForamMostradas` exige a rica. A conta dava zero, e a
        // lista inteira nunca saia. O "manda em PDF" morria no mesmo
        // buraco.
        //
        // E A MESMA CHAVE da memoria de conversa e do `mandarRelatorio`
        // logo acima: uma tabela guardada sob outro nome e uma tabela
        // perdida.
        // ================================================================
        chaveDaConversa,
        // O FATURAMENTO DA LOJA NAO ENTRA PELA HELENA. Quem o enxerga e
        // desviado para a Anastasia no roteador, entao aqui isto e sempre
        // falso — escrito explicito para nao depender daquele desvio.
        verLoja: false,
        verQuantidade: await this.permissoes.possui(
          gestao.role,
          'estoque:quantidade',
        ),
        // A EQUIPE INTEIRA, ELA INCLUSIVE. Tirar a remetente aqui seria
        // ela desaparecer do proprio comparativo de quem mais vendeu.
        equipe,
        // ================================================================
        // O CATALOGO TAMBEM PELA HELENA — pedido dele em 22/10: *"isso a
        // Anastasia e a Helena devem fazer"*.
        //
        // E e aqui que faz mais sentido: a FOTO entra por este numero. Sem
        // esta linha, quem acumula gestao e vendedora criaria o catalogo num
        // numero e mandaria a foto no outro.
        //
        // A chave continua sendo a mesma do painel — `catalogo:write` —,
        // entao quem nao a tem nao recebe o handler e a ferramenta nem e
        // declarada.
        // ================================================================
        podeCatalogo: await this.permissoes.possui(
          gestao.role,
          PERMISSAO_CATALOGO,
        ),
        usuarioId: gestao.usuarioId,
      }),
      // ================================================================
      // O RECADO DELA PARA A EQUIPE — 04/12/2026.
      //
      // O mecanismo e o de 30/11, inteiro, e a equipe sempre foi o terceiro
      // parametro de `handlers`. O que faltava era montar aqui: a gerente de
      // vendas esta NESTE canal, com um numero so, desde que 07/10 parou de
      // desvia-la. A pessoa que tem equipe no cadastro era justamente a que
      // nao tinha como mandar recado para ela.
      //
      // `equipe === null` NAO MONTA NADA, e isto e decisao, nao descuido:
      // null significa 'sem recorte', e um disparo sem recorte num canal cuja
      // premissa e 'a equipe dela, e mais ninguem' sai para dezoito celulares
      // sem desfazer. Quem cair nesse caso continua LENDO a equipe; so nao
      // manda recado. O conserto, se um dia acontecer, e cadastro.
      //
      // E ELA SAI DA PROPRIA LISTA: e vendedora da equipe dela, e sem o
      // filtro 'avisa as meninas' chega no celular dela e a conta diz
      // dezoito onde ela quis dizer dezessete. O filtro e SO aqui — as
      // ferramentas de leitura recebem a equipe inteira, logo acima.
      // ================================================================
      ...(equipe === null
        ? {}
        : this.recados.handlers(
            gestao.usuarioId,
            nome,
            equipe.filter((id) => id !== vendedoraId),
          )),
    } as unknown as Record<string, unknown>;
  }

  private async montarContextoPendencia(vendedoraId: string): Promise<string> {
    const pendencia =
      await this.atendimentos.buscarCobrancaAguardando(vendedoraId);
    if (!pendencia) {
      return 'Não há retorno pendente dela no momento — ninguém está esperando relato de contato. Não use a ferramenta registrar_relato.';
    }

    const cliente = await this.clientes.buscarPorId(
      pendencia.atendimento.clienteId,
    );
    const nome = cliente?.nome ?? 'um cliente';

    return (
      `Você perguntou a ela há pouco como foi o contato com ${nome}, e ainda espera a resposta. ` +
      'Se a mensagem dela for sobre esse contato — se falou, se não conseguiu falar, se remarcou —, ' +
      'use a ferramenta registrar_relato. Se for outro assunto, responda normalmente e não registre nada.'
    );
  }
}

// O terceiro `moeda` da casa morava aqui, privado, e saiu em 28/10/2026 — na
// varredura dos dez formatadores. Este não precisou nem de substituto: era
// CÓDIGO MORTO, a única ocorrência de `moeda(` no arquivo era a própria
// definição. Um formatador só, em `shared/formato/moeda.ts`.

/** "hoje às 15:00", "amanhã às 10:00", "sexta-feira às 09:30", "28/08 às 14:00". */
function formatarQuando(d: Date): string {
  const agora = new Date();
  const hora = d.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });

  const soDia = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const dias = (soDia(d) - soDia(agora)) / 86_400_000;

  if (dias === 0) return `hoje às ${hora}`;
  if (dias === 1) return `amanhã às ${hora}`;
  if (dias > 1 && dias < 7) {
    return `${d.toLocaleDateString('pt-BR', { weekday: 'long' })} às ${hora}`;
  }
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às ${hora}`;
}

function agoraLocal(): string {
  const agora = new Date();
  const dia = agora.toLocaleDateString('pt-BR', {
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const hora = agora.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${dia}, ${hora}`;
}
