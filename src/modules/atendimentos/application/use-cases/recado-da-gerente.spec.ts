import { HELENA_RECADO_EXTRA } from '../../../agentes/application/personas';
import { ProcessarMensagemInternaUseCase } from './processar-mensagem-interna.use-case';
import { SessaoCatalogoService } from '../sessao-catalogo.service';

/**
 * O RECADO DA GERENTE DE VENDAS — 04/12/2026.
 *
 * ==========================================================================
 * O MECANISMO JA ESTAVA PRONTO, E CHEGAVA EM UM CANAL SO.
 *
 * `RecadoDaGestaoService.handlers(usuarioId, solicitante, equipe)` nasceu em
 * 30/11 com a equipe no terceiro parametro, e `selecionar` ja filtrava as
 * ativas por ela. Mas os handlers eram montados em UM lugar — o canal da
 * Anastasia —, e a gerente de vendas nao esta nele: ela esta na Helena, com
 * um numero so, desde que 07/10 parou de desvia-la.
 *
 * Resultado: a pessoa que tem uma equipe no cadastro era justamente a que nao
 * tinha como mandar recado para ela.
 *
 * DUAS COISAS SAO PROVADAS AQUI, e a segunda e a que nao se ve:
 *
 *   1. as tres ferramentas chegam, com o bloco de prompt que as promete;
 *   2. a EQUIPE QUE VAI AO RECADO nao e a mesma que vai as ferramentas de
 *      leitura. No recado ela sai da lista — e vendedora da propria equipe, e
 *      sem isso "avisa as meninas" chega no celular dela. Na leitura ela
 *      FICA, senao desapareceria do proprio comparativo de quem mais vendeu.
 *
 * E `equipe === null` nao monta nada: null significa "sem recorte", e um
 * disparo sem recorte num canal cuja premissa e "a equipe dela, e mais
 * ninguem" sai para dezoito celulares sem desfazer.
 * ==========================================================================
 */
describe('a gerente de vendas manda recado pela Helena', () => {
  const VENDEDORA = {
    id: 'vd-1',
    nome: 'Nathalia Alexandre',
    codigoErp: 'VD-0001',
    ativo: true,
  };

  /** A equipe dela no cadastro — ela inclusive, como o serviço devolve. */
  const EQUIPE = ['vd-1', 'vd-2', 'vd-3'];

  const GESTAO = { usuarioId: 'ad-1', role: 'GERENTE_VENDAS' };

  /** A marca do bloco da equipe, que não pode sair quando o recado entra. */
  const DA_EQUIPE = 'GERENCIA UMA EQUIPE';

  type Montagem = {
    instancia: ProcessarMensagemInternaUseCase;
    chamada: { chatComFerramentas: jest.Mock };
    recados: { handlers: jest.Mock; paraPrompt: jest.Mock };
    montarGestao: { montar: jest.Mock };
  };

  function montar(opcoes?: {
    podeGerir?: boolean;
    equipe?: string[] | null;
    rascunho?: string;
  }): Montagem {
    const podeGerir = opcoes?.podeGerir ?? true;
    const equipe = opcoes?.equipe === undefined ? EQUIPE : opcoes.equipe;

    const montarGestao = {
      montar: jest.fn(() => ({ gestaoCarteira: jest.fn() })),
    };
    const recados = {
      handlers: jest.fn(() => ({
        prepararAviso: jest.fn(),
        enviarAviso: jest.fn(),
        consultarAvisos: jest.fn(),
      })),
      paraPrompt: jest.fn().mockResolvedValue(opcoes?.rascunho ?? ''),
    };
    const chamada = {
      chatComFerramentas: jest
        .fn()
        .mockResolvedValue({ texto: 'ok', tokens: 1 }),
      chat: jest.fn(),
    };

    const instancia = new ProcessarMensagemInternaUseCase(
      { execute: jest.fn().mockResolvedValue(VENDEDORA) } as never,
      { montar: jest.fn(() => ({})) } as never,
      montarGestao as never,
      { possui: jest.fn().mockResolvedValue(podeGerir) } as never,
      { equipeDoUsuario: jest.fn().mockResolvedValue(equipe) } as never,
      { handlers: jest.fn(() => ({})), adotar: jest.fn().mockResolvedValue(0) } as never,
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
      recados as never,
    );
    return { instancia, chamada, recados, montarGestao };
  }

  const escreve = (
    instancia: ProcessarMensagemInternaUseCase,
    gestao?: { usuarioId: string; role: string },
  ) =>
    instancia.execute({
      de: '558586467241@c.us',
      texto: 'avisa as meninas que a meta fecha sexta',
      ...(gestao ? { gestao } : {}),
    });

  const params = (chamada: { chatComFerramentas: jest.Mock }) =>
    chamada.chatComFerramentas.mock.calls[0][0] as Record<string, unknown> & {
      system: string;
    };

  /* ESTE É O TESTE. O resto é contorno. */
  it('ela recebe as três ferramentas do recado', async () => {
    const { instancia, chamada } = montar();

    await escreve(instancia, GESTAO);

    const p = params(chamada);
    expect(p.prepararAviso).toBeDefined();
    expect(p.enviarAviso).toBeDefined();
    expect(p.consultarAvisos).toBeDefined();
  });

  it('e o prompt ganha o bloco que as promete', async () => {
    const { instancia, chamada } = montar();

    await escreve(instancia, GESTAO);

    const system = params(chamada).system;
    expect(system).toContain(HELENA_RECADO_EXTRA);
    // O bloco da equipe não sai de cena quando o do recado entra.
    expect(system).toContain(DA_EQUIPE);
  });

  it('o dono e o nome dela entram por closure', async () => {
    const { instancia, recados } = montar();

    await escreve(instancia, GESTAO);

    expect(recados.handlers).toHaveBeenCalledWith(
      'ad-1',
      'Nathalia',
      expect.anything(),
    );
  });

  /** A peça que não se vê: ela não recebe o próprio recado. */
  it('a equipe que vai ao recado NÃO tem o id dela', async () => {
    const { instancia, recados } = montar();

    await escreve(instancia, GESTAO);

    expect(recados.handlers).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      ['vd-2', 'vd-3'],
    );
  });

  it('mas as ferramentas de leitura continuam com a equipe INTEIRA', async () => {
    const { instancia, montarGestao } = montar();

    await escreve(instancia, GESTAO);

    expect(montarGestao.montar).toHaveBeenCalledWith(
      expect.objectContaining({ equipe: EQUIPE }),
    );
  });

  it('equipe null não monta recado nenhum, e a leitura da equipe fica', async () => {
    const { instancia, chamada, recados } = montar({ equipe: null });

    await escreve(instancia, GESTAO);

    expect(recados.handlers).not.toHaveBeenCalled();
    const p = params(chamada);
    expect(p.prepararAviso).toBeUndefined();
    expect(p.system).not.toContain(HELENA_RECADO_EXTRA);
    expect(p.system).toContain(DA_EQUIPE);
  });

  /** As outras dezessete não podem ver diferença nenhuma. */
  it('a vendedora comum não recebe nada disso', async () => {
    const { instancia, chamada, recados } = montar();

    await escreve(instancia);

    expect(recados.handlers).not.toHaveBeenCalled();
    const p = params(chamada);
    expect(p.prepararAviso).toBeUndefined();
    expect(p.system).not.toContain(HELENA_RECADO_EXTRA);
  });

  /**
   * O RASCUNHO ATRAVESSA O BUILD — 30/11 no canal da gestao, 04/12 aqui.
   *
   * A memoria da conversa guarda o texto das mensagens, nao o rascunho. Sem
   * esta linha a agente nao enxerga a previa que ela mesma mostrou e pergunta
   * de novo — e cada `npm run build` apaga a conversa, que e
   * justamente o ciclo de teste de quem desenvolve isto.
   */
  it('a prévia esperando resposta entra no prompt dela', async () => {
    const { instancia, chamada, recados } = montar({
      rascunho: 'RECADO JÁ PREPARADO, esperando a resposta dela:',
    });

    await escreve(instancia, GESTAO);

    expect(recados.paraPrompt).toHaveBeenCalledWith('ad-1');
    expect(params(chamada).system).toContain('RECADO JÁ PREPARADO');
  });

  it('sem recado montado, o rascunho não é nem consultado', async () => {
    const { instancia, recados } = montar();

    await escreve(instancia);

    expect(recados.paraPrompt).not.toHaveBeenCalled();
  });
  it('quem tem login mas não tem agentes:anastasia também não', async () => {
    const { instancia, chamada, recados } = montar({ podeGerir: false });

    await escreve(instancia, GESTAO);

    expect(recados.handlers).not.toHaveBeenCalled();
    expect(params(chamada).prepararAviso).toBeUndefined();
  });
});
