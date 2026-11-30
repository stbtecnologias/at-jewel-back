import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { limparEHigienizar } from '../../../../shared/http/sanitize/sanitize-text.transform';
import { CriarDemandaUseCase } from '../../../demandas/application/use-cases/criar-demanda.use-case';
import type { MensagemAgente } from '../../domain/entities/conversa.entity';
import {
  AGENTE_PROMPTS_REPOSITORY,
  LLM_CLIENT,
} from '../../domain/ports/injection-tokens';
import type {
  AvisarVendedoraHandler,
  ChatComFerramentasResultado,
  ILlmClient,
  RegistrarDemandaHandler,
} from '../../domain/ports/llm-client.port';
import { FerramentasGestaoService } from '../../../atendimentos/application/ferramentas-gestao.service';
import { PermissionsService } from '../../../auth/application/permissions.service';
import { CombinadosService } from '../combinados.service';
import { RecadoDaGestaoService } from '../recado-da-gestao.service';
import { EscopoVendasService } from '../../../vendas/application/escopo-vendas.service';
import { PERMISSAO_GESTAO } from '../../../auth/application/use-cases/buscar-admin-por-telefone.use-case';
import { AvisarVendedoraUseCase } from './avisar-vendedora.use-case';
import type { IAgentePromptsRepository } from '../../domain/ports/repositories/agente-prompts-repository.port';
import { ANASTASIA_SYSTEM } from '../personas';
import { modeloDeIa } from '../../../../shared/config/modelo-de-ia';

export interface ContextoAgente {
  aba?: string;
  dados?: unknown;
}

// Identidade da usuaria (staff) que conversa no painel. Vem do JWT do
// controller e serve para carimbar o solicitante da demanda (RF-24).
export interface SolicitanteChat {
  userId: string;
  // Rotulo de fallback (email do token) quando o staff nao tem nome cadastrado.
  nomeFallback: string;
  /**
   * Papel do token. Decide DUAS coisas, e sao independentes:
   *
   *   `agentes:anastasia` -> as ferramentas de gestao entram (mesmo criterio
   *                          do WhatsApp, ver `PERMISSAO_GESTAO`)
   *   `analytics:read`    -> elas podem falar da LOJA, e nao so de cada
   *                          vendedora (ver `verLoja` no montar)
   */
  role?: string;
}

@Injectable()
export class ChatAnastasiaUseCase {
  constructor(
    @Inject(LLM_CLIENT)
    private readonly llm: ILlmClient,
    private readonly config: ConfigService,
    @Inject(AGENTE_PROMPTS_REPOSITORY)
    private readonly prompts: IAgentePromptsRepository,
    private readonly criarDemanda: CriarDemandaUseCase,
    private readonly avisarVendedora: AvisarVendedoraUseCase,
    private readonly ferramentasGestao: FerramentasGestaoService,
    private readonly permissoes: PermissionsService,
    private readonly escopoVendas: EscopoVendasService,
    private readonly combinados: CombinadosService,
    // O recado da gestao para a equipe — 30/11/2026. NO FIM DA LISTA, como
    // sempre, para nao mexer na ordem de quem ja constroi isto.
    private readonly recados: RecadoDaGestaoService,
  ) {}

  async execute(
    mensagens: MensagemAgente[],
    contexto?: ContextoAgente,
    solicitante?: SolicitanteChat,
  ): Promise<ChatComFerramentasResultado> {
    const model =
      modeloDeIa(this.config, 'ANTHROPIC_MODEL_ANASTASIA', 'claude-opus-4-8');

    const base = (await this.prompts.buscar('anastasia')) ?? ANASTASIA_SYSTEM;

    // SEM ISTO A TOOL NAO CONSEGUE AGENDAR. O modelo nao sabe que dia e hoje;
    // para converter "hoje as 17:00" em data ele precisa da referencia. O fuso
    // e o da operacao (TZ do processo, America/Sao_Paulo).
    const comData = `${base}

Agora sao ${agoraLocal()} (fuso da loja). Use isto para interpretar "hoje", "amanhã", "sexta" e horários relativos.`;

    // OS COMBINADOS — ANA-16 e ANA-23. A MESMA lista do WhatsApp: o que foi
    // combinado por la vale aqui, e vice-versa. E o requisito ANA-23 inteiro
    // ("a mesma memoria e os mesmos dados nos dois canais") resolvido por vir
    // do banco, e nao por sincronizar nada.
    const combinados = await this.combinados.paraPrompt('anastasia');
    const comCombinados = combinados ? `${comData}\n\n${combinados}` : comData;

    // O RECADO PENDENTE, pelo mesmo caminho e nas duas portas — a prévia
    // preparada no painel tem de ser enxergada no painel, e a do WhatsApp no
    // WhatsApp. Como o rascunho vem do banco, a de uma porta aparece na outra
    // sozinha: é o ANA-23 outra vez, resolvido por não sincronizar nada.
    const recadoPendente = await this.recados.paraPrompt(solicitante?.userId);
    const comRecado = recadoPendente
      ? `${comCombinados}\n\n${recadoPendente}`
      : comCombinados;

    const system = contexto
      ? `${comRecado}\n\nContexto da aba aberta: ${contexto.aba ?? 'não informada'}.\nDados disponíveis no momento: ${JSON.stringify(contexto.dados ?? {})}`
      : comRecado;

    // AS MESMAS FERRAMENTAS DO WHATSAPP, quando o papel permite.
    //
    // Ate 21/08 a mesma pessoa recebia respostas diferentes conforme a porta:
    // pelo WhatsApp a Anastasia consultava agenda e desempenho de qualquer
    // vendedora, e no painel nao sabia nada disso. Nao foi decisao, foi ordem
    // dos acontecimentos — as ferramentas nasceram para resolver o problema de
    // quem esta na rua.
    //
    // O criterio e o MESMO dos dois lados: `PERMISSAO_GESTAO`. Mexer nas
    // permissoes de um papel muda painel e WhatsApp juntos.
    const podeGerir = solicitante?.role
      ? await this.permissoes.possui(solicitante.role, PERMISSAO_GESTAO)
      : false;

    // E A LOJA, ELA PODE VER? — 28/09/2026, junto com o papel GERENTE_VENDAS.
    //
    // Das ferramentas de gestao, UMA fala da loja inteira e em dinheiro:
    // `itens_mais_vendidos` sem vendedora. Quem gerencia as vendedoras ve o
    // desempenho de cada uma e nao o faturamento geral, entao para ela essa
    // ferramenta passa a EXIGIR uma vendedora — ver `montar({ verLoja })`.
    //
    // O criterio e `analytics:read`, que ja guarda o modulo de Analytics
    // inteiro no painel ("dashboards e KPIs gerenciais"). Mesma chave, mesma
    // resposta nas duas portas.
    const verLoja = solicitante?.role
      ? await this.permissoes.possui(solicitante.role, 'analytics:read')
      : false;

    // E A QUANTIDADE POR PECA? — 28/09/2026, requisito P-04. Outra pergunta e
    // outra chave: a gerente ve o faturamento da equipe dela e NAO ve o saldo
    // da peca, entao as duas nao podem sair da mesma permissao.
    const verQuantidade = solicitante?.role
      ? await this.permissoes.possui(solicitante.role, 'estoque:quantidade')
      : false;

    // E DE QUEM ELA PODE FALAR — o recorte de equipe, o mesmo da tela de
    // Vendas e do canal de WhatsApp. `null` = sem equipe = todas, que e o
    // comportamento de sempre.
    const equipe = solicitante
      ? await this.escopoVendas.equipeDoUsuario(solicitante.userId)
      : null;

    return this.llm.chatComFerramentas({
      model,
      system,
      maxTokens: 2048,
      mensagens: sanitizarMensagens(mensagens),
      // Grafico CONTINUA ligado aqui: e a diferenca que deve existir entre as
      // portas — a tela renderiza, a conversa de WhatsApp nao.
      // O nome vai junto porque o agendamento agora AVISA a vendedora, e ela
      // precisa saber de quem veio o compromisso. Nao muda escopo nenhum.
      ...(podeGerir
        ? this.ferramentasGestao.montar({
            solicitante: solicitante?.nomeFallback,
            verLoja,
            verQuantidade,
            equipe,
          })
        : {}),
      // Os combinados valem para quem entrou no canal, e nao so no WhatsApp:
      // e o ANA-23 ("a mesma memoria nos dois canais").
      ...(podeGerir
        ? this.combinados.handlers('anastasia', solicitante?.userId ?? null)
        : {}),
      // O RECADO DA GESTAO PARA A EQUIPE — 30/11/2026.
      //
      // FORA do `ferramentasGestao.montar`, como os combinados: aquele e o
      // que a agente sabe sobre a LOJA, e isto e sobre a PESSOA e o alcance
      // dela. O dono, o nome e a equipe entram por CLOSURE — nenhuma das tres
      // ferramentas tem campo "de quem" para o modelo preencher errado.
      //
      // Sem solicitante o `handlers` devolve `{}` e as tres nem sao
      // declaradas: escopo por ausencia de caminho, e nao um `if` recusando.
      ...(podeGerir
        ? this.recados.handlers(
            solicitante?.userId,
            solicitante?.nomeFallback ?? null,
            equipe,
          )
        : {}),
      // So habilita a tool registrar_demanda quando conhecemos quem conversa.
      registrarDemanda: solicitante
        ? this.montarHandlerDemanda(solicitante)
        : undefined,
      // Mesma regra do registrar_demanda: so com usuaria identificada. Isto
      // dispara WhatsApp para fora, entao nao roda em chamada anonima.
      avisarVendedora: solicitante ? this.montarHandlerAviso() : undefined,
    });
  }

  // Handler da tool registrar_demanda: reusa o use case de criar demanda,
  // fixando canal ASSISTENTE e a usuaria autenticada como solicitante.
  private montarHandlerDemanda(
    solicitante: SolicitanteChat,
  ): RegistrarDemandaHandler {
    return async (input) => {
      const criada = await this.criarDemanda.execute({
        tipo: input.tipo,
        // A descricao vem do modelo (influenciavel pela conversa) e nao passa
        // pelo DTO — higieniza aqui como os DTOs fazem via @SanitizeText().
        descricao: limparEHigienizar(input.descricao),
        canal: 'ASSISTENTE',
        solicitanteUserId: solicitante.userId,
        solicitanteNomeFallback: solicitante.nomeFallback,
      });
      return { id: criada.id as string };
    };
  }

  private montarHandlerAviso(): AvisarVendedoraHandler {
    return montarHandlerAvisoDe(this.avisarVendedora);
  }
}

/** "quarta-feira, 19/08/2026 as 11:47" — no fuso do processo. */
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
  return `${dia} às ${hora}`;
}

// Handler da tool avisar_vendedora. Traduz o resultado fechado do use case
// em UMA frase para a Anastasia repassar. Nenhuma variante devolve telefone,
// e a vendedora nunca vem da conversa — sai da carteira do cliente.
function montarHandlerAvisoDe(
  uc: AvisarVendedoraUseCase,
): AvisarVendedoraHandler {
  return async (input) => {
    const r = await uc.execute({
      // O nome vem do modelo (influenciavel pela conversa) e nao passa por
      // DTO — higieniza aqui, como os DTOs fazem via @SanitizeText().
      cliente: limparEHigienizar(input.cliente),
      assunto: input.assunto ? limparEHigienizar(input.assunto) : undefined,
      quando: input.quando ? limparEHigienizar(input.quando) : undefined,
      // ISO e enum nao passam pelo higienizador: sao validados por formato no
      // use case, e limpar caractere invisivel aqui so mascararia lixo.
      quandoIso: input.quandoIso,
      ocasiao: input.ocasiao,
    });

    switch (r.status) {
      case 'ENVIADO': {
        const agendamento = r.cobrancaEm
          ? ` O atendimento foi aberto e às ${r.cobrancaEm.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} eu pergunto a ela como foi.`
          : ' O atendimento foi aberto. Como não houve horário combinado, não agendei acompanhamento — se a usuária disser o horário, eu agendo.';
        return {
          status: r.status,
          mensagem: `Aviso enviado no WhatsApp de ${r.vendedoraNome}, sobre o cliente ${r.clienteNome}.${agendamento} Confirme isso à usuária em uma ou duas frases.`,
        };
      }
      case 'COMPLEMENTADO': {
        const agendamento = r.cobrancaEm
          ? `Às ${r.cobrancaEm.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} eu pergunto a ela como foi.`
          : 'Ainda sem horário combinado, então não há acompanhamento agendado.';
        return {
          status: r.status,
          mensagem:
            `Anotei no atendimento da ${r.clienteNome}, que já está com ${r.vendedoraNome}. ` +
            `NÃO reenviei o WhatsApp — ela foi avisada há pouco e receberia a mesma coisa duas vezes. ` +
            `${agendamento} Diga isso à usuária em uma frase, deixando claro que os dados ` +
            `foram acrescentados ao aviso que já saiu.`,
        };
      }
      case 'CLIENTE_NAO_ENCONTRADO':
        return {
          status: r.status,
          mensagem: `Nenhum cliente ativo encontrado com "${r.termo}". Peça à usuária o nome completo ou o código do cliente.`,
        };
      case 'CLIENTE_AMBIGUO':
        return {
          status: r.status,
          mensagem: `Há ${r.quantidade} clientes ativos cujo nome contém "${r.termo}". Peça à usuária o nome completo ou o código para desambiguar. NÃO escolha por conta própria.`,
        };
      case 'SEM_VENDEDORA':
        return {
          status: r.status,
          mensagem: `O cliente ${r.clienteNome} não tem vendedora associada na carteira, então não há para quem avisar. Diga isso à usuária.`,
        };
      case 'VENDEDORA_NAO_ENCONTRADA':
        return {
          status: r.status,
          mensagem: `A carteira do cliente ${r.clienteNome} aponta para o código de vendedora ${r.codigo}, que não existe no cadastro. Avise a usuária de que o vínculo está inconsistente.`,
        };
      case 'VENDEDORA_SEM_WHATSAPP':
        return {
          status: r.status,
          mensagem: `${r.vendedoraNome} é a vendedora do cliente, mas não tem WhatsApp interno cadastrado — sem ele não há como avisar. Diga isso à usuária.`,
        };
      case 'NUMERO_SEM_WHATSAPP':
        return {
          status: r.status,
          mensagem: `O número interno cadastrado para ${r.vendedoraNome} não tem conta de WhatsApp. Avise a usuária de que o cadastro precisa ser corrigido.`,
        };
      case 'FALHA_ENVIO':
        return {
          status: r.status,
          mensagem: `A vendedora é ${r.vendedoraNome}, mas o envio pelo WhatsApp falhou — a conexão pode estar fora. Peça à usuária para tentar de novo em instantes.`,
        };
    }
  };
}

// Higieniza o conteudo das mensagens do usuario antes de enviar ao LLM
// (defesa anti-prompt-injection — remove invisiveis/control chars e XSS).
export function sanitizarMensagens(mensagens: MensagemAgente[]): MensagemAgente[] {
  return mensagens.map((m) =>
    m.role === 'user' ? { ...m, content: limparEHigienizar(m.content) } : m,
  );
}
