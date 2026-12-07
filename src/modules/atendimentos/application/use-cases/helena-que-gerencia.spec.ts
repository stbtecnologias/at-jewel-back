import {
  ELENA_INTERNA_SYSTEM,
  ELENA_SO_O_DELA_EXTRA,
  HELENA_EQUIPE_EXTRA,
} from '../../../agentes/application/personas';
import { ProcessarMensagemInternaUseCase } from './processar-mensagem-interna.use-case';
import { SessaoCatalogoService } from '../sessao-catalogo.service';
import { MemoriaConversaService } from '../memoria-conversa.service';

/**
 * A GERENTE QUE TAMBEM VENDE — 03/12/2026.
 *
 * ==========================================================================
 * O PROMPT MANDAVA RECUSAR O QUE A CAIXA DE FERRAMENTAS JA FAZIA.
 *
 * Em 03/12 a Nathalia — gerente de vendas E vendedora, com um numero so —
 * pediu a Helena os clientes inativos das vendedoras dela e ouviu *"por aqui
 * eu so enxergo a sua carteira, nao a de outras vendedoras"*.
 *
 * Nao era permissao, nem cadastro, nem ferramenta faltando: desde 07/10 o
 * roteador manda o `gestao` junto e o canal monta as 17 ferramentas da
 * equipe, `carteira_de_vendedora` entre elas. O que faltava era o TEXTO —
 * a persona fixa dizia, sem condicao nenhuma, *"APENAS o que e dela (...)
 * voce nao tem como olhar o de outra pessoa"*, e a resposta que ela recebeu
 * e essa instrucao quase palavra por palavra.
 *
 * E O MECANISMO DO CONSERTO JA EXISTIA NO MESMO ARQUIVO: o lembrete e o
 * "manda em arquivo" sao colados perguntando pelo HANDLER, exatamente para
 * que a promessa e a ferramenta nunca se separem. O conjunto da gestao, que
 * e o maior dos tres, era o unico que entrava sem bloco — e entrou com o
 * texto contra ele.
 *
 * O PORTAO E "O CONJUNTO VEIO", e nao um handler nomeado: o bloco fala das
 * ferramentas da equipe no plural, e `{}` e exatamente o que
 * `ferramentasDeGestao` devolve quando a permissao nao esta la.
 * ==========================================================================
 */
describe('o escopo da Helena é um bloco, e não texto fixo', () => {
  const VENDEDORA = {
    id: 'vd-1',
    nome: 'Nathalia Alexandre',
    codigoErp: 'VD-0001',
    ativo: true,
  };

  /** A marca do bloco fechado, como ela aparece na persona de antes. */
  const SO_O_DELA = 'APENAS o que é dela';
  /** A marca do bloco da equipe. */
  const DA_EQUIPE = 'GERENCIA UMA EQUIPE';

  let montarGestao: { montar: jest.Mock };

  function montar(podeGerir: boolean) {
    montarGestao = {
      montar: jest.fn(() => ({
        gestaoCarteira: jest.fn(),
        gestaoEpoca: jest.fn(),
      })),
    };
    const chamada = {
      chatComFerramentas: jest.fn().mockResolvedValue({ texto: 'ok', tokens: 1 }),
      chat: jest.fn(),
    };
    const instancia = new ProcessarMensagemInternaUseCase(
      { execute: jest.fn().mockResolvedValue(VENDEDORA) } as never,
      { montar: jest.fn(() => ({})) } as never,
      // O conjunto da gestão, reduzido ao que importa para o portão: duas
      // chaves. O que se prova aqui é a presença do CONJUNTO, não de uma.
      montarGestao as never,
      { possui: jest.fn().mockResolvedValue(podeGerir) } as never,
      { equipeDoUsuario: jest.fn().mockResolvedValue(['vd-2', 'vd-3']) } as never,
      {
        handlers: jest.fn(() => ({})),
        adotar: jest.fn().mockResolvedValue(0),
      } as never,
      { buscarCobrancaAguardando: jest.fn().mockResolvedValue(null) } as never,
      { buscarPorId: jest.fn() } as never,
      chamada as never,
      { baixarMidia: jest.fn() } as never,
      { transcrever: jest.fn(), disponivel: () => true } as never,
      { carregar: jest.fn(() => []), registrar: jest.fn() } as never,
      { get: jest.fn(() => undefined) } as never,
      { execute: jest.fn() } as never,
      new SessaoCatalogoService(),
      { execute: async () => null, oQueFaltou: async () => null } as never,
      { guardar: jest.fn(), pegar: jest.fn(), envelhecer: jest.fn() } as never,
      // O recado da gestao entrou no canal em 04/12 — ver
      // `recado-da-gerente.spec.ts`, que e onde ele e provado. Aqui ele e so
      // contorno: sem o mock, montar as ferramentas da equipe estoura.
      { handlers: jest.fn(() => ({})), paraPrompt: jest.fn(async () => '') } as never,
    );
    return { instancia, chamada, montarGestao };
  }

  const escreve = (
    instancia: ProcessarMensagemInternaUseCase,
    gestao?: { usuarioId: string; role: string },
  ) =>
    instancia.execute({
      de: '558586467241@c.us',
      texto: 'quais clientes da Bianca estão sem comprar há 6 meses?',
      ...(gestao ? { gestao } : {}),
    });

  const prompt = (chamada: { chatComFerramentas: jest.Mock }): string =>
    (chamada.chatComFerramentas.mock.calls[0][0] as { system: string }).system;

  const GESTAO = { usuarioId: 'ad-1', role: 'GERENTE_VENDAS' };

  /* ESTE É O TESTE. O resto é contorno. */
  it('quem gerencia recebe o bloco da equipe, e NÃO a recusa', async () => {
    const { instancia, chamada } = montar(true);

    await escreve(instancia, GESTAO);

    const system = prompt(chamada);
    expect(system).toContain(DA_EQUIPE);
    expect(system).not.toContain(SO_O_DELA);
  });

  /**
   * AS OUTRAS DEZESSETE NÃO PODEM VER DIFERENÇA NENHUMA. Sem o conjunto da
   * gestão o prompt é o de sempre — e é a maior parte da equipe.
   */
  it('a vendedora comum continua com o escopo fechado', async () => {
    const { instancia, chamada } = montar(true);

    await escreve(instancia);

    const system = prompt(chamada);
    expect(system).toContain(SO_O_DELA);
    expect(system).not.toContain(DA_EQUIPE);
  });

  /**
   * Foco da revisão 2: o estado que a produção não produz, mas o código
   * produz. O roteador só preenche `gestao` depois de exigir
   * `agentes:anastasia`; se um dia a chave sair do papel, as ferramentas
   * somem — e a frase tem de sumir com elas, no mesmo turno.
   */
  it('login sem a chave de gestão cai no bloco fechado', async () => {
    const { instancia, chamada } = montar(false);

    await escreve(instancia, GESTAO);

    const system = prompt(chamada);
    expect(system).toContain(SO_O_DELA);
    expect(system).not.toContain(DA_EQUIPE);
  });

  /**
   * Foco da revisão 1: a garantia de que ninguém devolve os parágrafos para o
   * texto fixo. Fixos, eles voltam a contradizer a caixa de ferramentas da
   * gerente — e o sintoma é uma recusa educada, que não quebra nada e não
   * aparece em teste nenhum.
   */
  it('a persona fixa não fala de escopo — os dois blocos são condicionais', () => {
    expect(ELENA_INTERNA_SYSTEM).not.toContain(SO_O_DELA);
    expect(ELENA_INTERNA_SYSTEM).not.toContain('só enxerga o dela');
    expect(ELENA_INTERNA_SYSTEM).not.toContain('falar de outra vendedora');
    expect(ELENA_SO_O_DELA_EXTRA).toContain(SO_O_DELA);
    expect(HELENA_EQUIPE_EXTRA).toContain(DA_EQUIPE);
  });

  /**
   * O bloco da equipe não pode prometer o que a Helena não tem. O
   * faturamento da loja é da Anastasia, e `verLoja` é cravado falso aqui.
   *
   * E NÃO PODE MANDAR PROCURAR O OUTRO NÚMERO: a gerente não o tem, e foi
   * justamente por isso que 07/10 parou de desviá-la.
   */
  it('o bloco da equipe não promete a loja nem manda procurar outro número', () => {
    expect(HELENA_EQUIPE_EXTRA).toContain('FATURAMENTO DA LOJA NÃO PASSA');
    expect(HELENA_EQUIPE_EXTRA.toLowerCase()).not.toContain('anastasia');
    expect(HELENA_EQUIPE_EXTRA.toLowerCase()).not.toContain('outro número');
  });

  /**
   * A CHAVE DA CONVERSA NAO CHEGAVA NAS FERRAMENTAS DA EQUIPE — 03/12/2026.
   *
   * ==========================================================================
   * A PROMESSA SAIU E A ENTREGA NAO. Visto no local, no primeiro teste do
   * conserto do prompt:
   *
   *   "me passa todos os clientes inativos ha 6 meses das vendedoras camila,
   *    keyciane e bianca"
   *   "Camila com 34, Keyciane com 132 e Bianca com 25. As listas completas
   *    saem logo abaixo."     <- e nao saiu nada. Nem lista, nem PDF.
   *
   * `ferramentasDeGestao` montava o conjunto SEM `chaveDaConversa`, e o
   * `ContextoGestao` diz o que isso significa: *"sem chave, a ferramenta
   * responde igual e nao guarda nada"*. As tabelas ricas das tres chamadas
   * iam para `guardar(null)`, que tem `if (!chave) return` na primeira linha —
   * descartadas em silencio, sem erro e sem log.
   *
   * O QUE SOBRAVA era a captura generica do funil (`guardarTexto`), que usa a
   * chave certa mas e POBRE; e `quantasNaoForamMostradas` exige `rico`. Entao
   * a conta dava zero, `oQueFaltou` devolvia null, e a lista inteira nunca
   * saia. O mesmo buraco matava o "manda em PDF".
   *
   * E ISTO E DE 07/10, e nao do conserto de hoje: o conjunto da gestao nasceu
   * sem a chave. Nao aparecia porque, ate hoje, a gerente era recusada ANTES
   * de qualquer ferramenta rodar.
   *
   * O ESPELHO ESTA NO MESMO ARQUIVO: o conjunto da VENDEDORA sempre recebeu
   * `chaveDaConversa: chave`, e o canal da Anastasia tambem. So este nao.
   * ==========================================================================
   */
  it('o conjunto da gestão recebe a MESMA chave da memória e do arquivo', async () => {
    const { instancia, montarGestao } = montar(true);

    await escreve(instancia, { usuarioId: 'ad-1', role: 'GERENTE_VENDAS' });

    const ctx = montarGestao.montar.mock.calls[0][0] as {
      chaveDaConversa?: string | null;
    };
    expect(ctx.chaveDaConversa).toBe(MemoriaConversaService.chaveVendedora('vd-1'));
  });
});
