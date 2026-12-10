import { ConfigService } from '@nestjs/config';
import { ProcessarMensagemGestaoUseCase } from './processar-mensagem-gestao.use-case';

/**
 * ===========================================================================
 * A AGENDA DE QUEM NAO VENDE — 10/12/2026.
 *
 * Todo compromisso nascia com dono VENDEDORA: o unico lugar que escrevia era
 * o canal da Helena, e o agendamento feito pela gestao tambem grava na agenda
 * DA VENDEDORA. Quem e so gestao — administracao, marketing — nao tinha onde
 * pôr reuniao com fornecedor, feira ou visita.
 *
 * A TABELA JA ACEITAVA O SEGUNDO DONO desde a migracao 83 (`admin_user_id`,
 * com XOR no banco), e a leitura por dono ja junta os dois chapeus. Faltava
 * quem escrevesse — e e este bloco.
 *
 * O QUE ESTE ARQUIVO PROVA: que as quatro ferramentas sao montadas neste
 * canal, que o dono e o LOGIN de quem fala, que o canal e `ANASTASIA` (e o
 * canal decide por onde o toque volta) e que nenhuma vendedora entra no
 * pedido — quem fala aqui nao tem linha de vendedora.
 *
 * O QUE ELE NAO ALCANCA: se o modelo escolhe entre `consultar_agenda` (a
 * dela) e `agenda_de_vendedora` (a da equipe). Isso se mede conversando; o
 * que o codigo garante e que as duas descricoes digam de quem e cada uma —
 * ver o spec da fronteira.
 * ===========================================================================
 */
describe('a agenda de quem não vende', () => {
  const MSG = {
    usuarioId: 'ad-1',
    nome: 'Lucas Barbosa',
    role: 'ADMIN',
    texto: 'marca uma reunião com o contador amanhã às 10',
  };

  let llm: { chatComFerramentas: jest.Mock; chat: jest.Mock };
  let marcar: { execute: jest.Mock };
  let agenda: { daPessoa: jest.Mock };
  let compromissos: { handlers: jest.Mock };
  let useCase: ProcessarMensagemGestaoUseCase;

  let ferramentasDaGestao: {
    montar: jest.Mock;
    avisarVendedoraDaMudanca: jest.Mock;
  };

  const ferramentasMontadas = () =>
    llm.chatComFerramentas.mock.calls[0][0] as Record<string, unknown>;

  beforeEach(() => {
    llm = {
      chatComFerramentas: jest
        .fn()
        .mockResolvedValue({ texto: 'ok', tokens: 1 }),
      chat: jest.fn(),
    };
    marcar = {
      execute: jest.fn().mockResolvedValue({
        status: 'MARCADO',
        compromisso: {
          id: 'k1',
          tipo: 'REUNIAO',
          comQuem: { tipo: 'TEXTO', nome: 'o contador' },
          quando: new Date('2026-12-11T10:00:00-03:00'),
          lugar: null,
          assunto: null,
        },
      }),
    };
    agenda = { daPessoa: jest.fn().mockResolvedValue([]) };
    ferramentasDaGestao = {
      montar: jest.fn(() => ({})),
      avisarVendedoraDaMudanca: jest.fn().mockResolvedValue(true),
    };
    compromissos = {
      handlers: jest.fn(() => ({
        remarcarCompromisso: jest.fn(),
        cancelarCompromisso: jest.fn(),
      })),
    };

    useCase = new ProcessarMensagemGestaoUseCase(
      ferramentasDaGestao as never,
      { carregar: jest.fn(() => []), registrar: jest.fn() } as never,
      { possui: jest.fn().mockResolvedValue(true) } as never,
      { equipeDoUsuario: jest.fn().mockResolvedValue(null) } as never,
      {
        paraPrompt: jest.fn().mockResolvedValue(''),
        handlers: jest.fn(() => ({})),
      } as never,
      { handlers: jest.fn(() => ({})), adotar: jest.fn() } as never,
      {
        handlers: jest.fn(() => ({})),
        paraPrompt: jest.fn().mockResolvedValue(''),
      } as never,
      llm as never,
      { get: jest.fn(() => undefined) } as unknown as ConfigService,
      { execute: jest.fn().mockResolvedValue(null) } as never,
      {
        guardar: jest.fn(),
        guardarTexto: jest.fn(),
        pegar: jest.fn(),
        envelhecer: jest.fn(),
      } as never,
      marcar as never,
      agenda as never,
      compromissos as never,
    );
  });

  it('a Anastasia do WhatsApp recebe as quatro ferramentas da agenda', async () => {
    await useCase.execute(MSG);

    const montadas = ferramentasMontadas();
    expect(typeof montadas.consultarAgenda).toBe('function');
    expect(typeof montadas.agendarContato).toBe('function');
    expect(typeof montadas.remarcarCompromisso).toBe('function');
    expect(typeof montadas.cancelarCompromisso).toBe('function');
  });

  /**
   * O DONO E O LOGIN, E NAO A VENDEDORA VINCULADA — e e a licao que o
   * lembrete pagou em 01/12: o aviso volta por onde a pessoa pediu. Deduzir o
   * dono faria o pedido feito no numero da Anastasia voltar no da Helena, que
   * pode ser outro aparelho.
   */
  it('o dono é o login de quem fala, e o canal é onde ela pediu', async () => {
    await useCase.execute(MSG);

    expect(compromissos.handlers).toHaveBeenCalledWith(
      { tipo: 'USUARIO', id: 'ad-1' },
      undefined,
      { alcance: null, avisar: expect.any(Function) },
    );

    const agendar = ferramentasMontadas().agendarContato as (p: {
      tipo: string;
      quandoIso: string;
    }) => Promise<unknown>;
    await agendar({ tipo: 'REUNIAO', quandoIso: '2026-12-11T10:00:00-03:00' });

    const pedido = marcar.execute.mock.calls[0][0];
    expect(pedido.dono).toEqual({ tipo: 'USUARIO', id: 'ad-1' });
    expect(pedido.canal).toBe('ANASTASIA');
  });

  /**
   * SEM CARTEIRA E SEM LEADS, e isso nao e perda: quem nao vende nao tem
   * carteira. "reuniao com a cliente Rosangela" guarda o NOME em texto, e
   * nenhum atendimento e aberto — o caminho do cliente e guardado por
   * `vendedoraId`.
   */
  it('não manda vendedora nenhuma: quem está aqui não tem linha de vendedora', async () => {
    await useCase.execute(MSG);

    const agendar = ferramentasMontadas().agendarContato as (p: {
      tipo: string;
      quandoIso: string;
      comQuem?: string;
    }) => Promise<unknown>;
    await agendar({
      tipo: 'REUNIAO',
      quandoIso: '2026-12-11T10:00:00-03:00',
      comQuem: 'Rosangela',
    });

    const pedido = marcar.execute.mock.calls[0][0];
    expect(pedido.vendedoraId ?? null).toBeNull();
    expect(pedido.vendedoraCodigoErp).toBeNull();
  });

  it('a consulta é sempre da pessoa que falou — não há campo "de quem"', async () => {
    await useCase.execute(MSG);

    const consultar = ferramentasMontadas().consultarAgenda as (p: {
      periodo: string;
    }) => Promise<unknown>;
    await consultar({ periodo: 'HOJE' });

    expect(agenda.daPessoa).toHaveBeenCalledWith(
      { tipo: 'USUARIO', id: 'ad-1' },
      'HOJE',
    );
  });

  /**
   * =========================================================================
   * A GESTAO DESMARCA NA AGENDA DA VENDEDORA — 10/12/2026.
   *
   * Decisao dele, depois do primeiro teste real: ele marcou um telefonema
   * para a Camila, pediu para cancelar, e a agente respondeu — com razao —
   * que por ali ela so marca. O compromisso ficou na agenda de outra pessoa
   * para tocar no dia seguinte, e so saiu por SQL.
   *
   * O ALCANCE E O MESMO DA LEITURA, e isso e o que estes dois testes
   * prendem: quem le a agenda das vendedoras passa a poder desmarcar nela, e
   * nem uma vendedora a mais. A regra vive em `alcanceDaAgendaDe`, num lugar
   * so — duas copias divergiriam na primeira mudanca, e a divergencia aqui
   * seria a gestora cancelando o compromisso de quem ela nem enxerga.
   * =========================================================================
   */
  it('o canal da gestão passa o alcance das vendedoras e o aviso', async () => {
    await useCase.execute(MSG);

    const [, , outras] = compromissos.handlers.mock.calls[0];
    // `null` = todas as vendedoras: quem fala ve a loja (`analytics:read`).
    expect(outras).toEqual({ alcance: null, avisar: expect.any(Function) });

    // E o aviso vai para o lugar que tem o WhatsApp da vendedora.
    await outras.avisar('vd-9', 'A gestão cancelou: telefonema.');
    expect(ferramentasDaGestao.avisarVendedoraDaMudanca).toHaveBeenCalledWith(
      'vd-9',
      'A gestão cancelou: telefonema.',
    );
  });

  /*
   * A TRAVA DE 17/11 E 09/12, DE NOVO: sem ver a loja e sem equipe, o recorte
   * nao existe — e recorte inexistente NAO e a loja inteira. Um
   * GERENTE_VENDAS sem `equipe_id` desmarcaria na agenda de qualquer
   * vendedora, com a resposta parecendo correta.
   */
  it('sem ver a loja e sem equipe, não alcança agenda de ninguém', async () => {
    useCase = new ProcessarMensagemGestaoUseCase(
      ferramentasDaGestao as never,
      { carregar: jest.fn(() => []), registrar: jest.fn() } as never,
      { possui: jest.fn().mockResolvedValue(false) } as never,
      { equipeDoUsuario: jest.fn().mockResolvedValue(null) } as never,
      {
        paraPrompt: jest.fn().mockResolvedValue(''),
        handlers: jest.fn(() => ({})),
      } as never,
      { handlers: jest.fn(() => ({})), adotar: jest.fn() } as never,
      {
        handlers: jest.fn(() => ({})),
        paraPrompt: jest.fn().mockResolvedValue(''),
      } as never,
      llm as never,
      { get: jest.fn(() => undefined) } as unknown as ConfigService,
      { execute: jest.fn().mockResolvedValue(null) } as never,
      {
        guardar: jest.fn(),
        guardarTexto: jest.fn(),
        pegar: jest.fn(),
        envelhecer: jest.fn(),
      } as never,
      marcar as never,
      agenda as never,
      compromissos as never,
    );

    await useCase.execute(MSG);

    const [, , outras] = compromissos.handlers.mock.calls[0];
    expect(outras.alcance).toEqual([]);
  });
});
