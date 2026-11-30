import { ConfigService } from '@nestjs/config';
import type { CriarDemandaUseCase } from '../../../demandas/application/use-cases/criar-demanda.use-case';
import type { MensagemAgente } from '../../domain/entities/conversa.entity';
import type { ChatParams, ILlmClient } from '../../domain/ports/llm-client.port';
import type { IAgentePromptsRepository } from '../../domain/ports/repositories/agente-prompts-repository.port';
import { ChatAnastasiaUseCase } from './chat-anastasia.use-case';
import { AvisarVendedoraUseCase } from './avisar-vendedora.use-case';

function makeLlmMock(): jest.Mocked<ILlmClient> {
  return {
    chat: jest.fn(),
    chatComFerramentas: jest.fn().mockResolvedValue({ texto: 'ok', tokens: 1 }),
  } as unknown as jest.Mocked<ILlmClient>;
}

function makePromptsMock(): jest.Mocked<IAgentePromptsRepository> {
  return {
    buscar: jest.fn().mockResolvedValue(null),
  } as unknown as jest.Mocked<IAgentePromptsRepository>;
}

function makeCriarDemandaMock(): jest.Mocked<CriarDemandaUseCase> {
  return {
    execute: jest.fn(),
  } as unknown as jest.Mocked<CriarDemandaUseCase>;
}

const config = new ConfigService({});
const mensagens: MensagemAgente[] = [{ role: 'user', content: 'oi' }];

describe('ChatAnastasiaUseCase (tool registrar_demanda)', () => {
  let llm: jest.Mocked<ILlmClient>;
  let prompts: jest.Mocked<IAgentePromptsRepository>;
  let criarDemanda: jest.Mocked<CriarDemandaUseCase>;
  let avisarVendedora: jest.Mocked<AvisarVendedoraUseCase>;
  let ferramentasGestao: { montar: jest.Mock };
  let permissoes: { possui: jest.Mock };
  let escopoVendas: { equipeDoUsuario: jest.Mock };
  let combinados: { paraPrompt: jest.Mock; handlers: jest.Mock };
  let recados: { handlers: jest.Mock; paraPrompt: jest.Mock };
  let useCase: ChatAnastasiaUseCase;

  beforeEach(() => {
    llm = makeLlmMock();
    prompts = makePromptsMock();
    criarDemanda = makeCriarDemandaMock();
    avisarVendedora = {
      execute: jest.fn(),
    } as unknown as jest.Mocked<AvisarVendedoraUseCase>;
    // Sem papel nos testes existentes: sem `role` no solicitante, as
    // ferramentas de gestao nao entram, e o comportamento antigo fica igual.
    ferramentasGestao = { montar: jest.fn(() => ({})) };
    permissoes = { possui: jest.fn(async () => false) };
    // Sem equipe: o comportamento historico, e o de todo mundo hoje.
    escopoVendas = { equipeDoUsuario: jest.fn(async () => null) };
    // Sem combinado guardado: o prompt fica como era, e as ferramentas dos
    // combinados nao entram.
    combinados = {
      paraPrompt: jest.fn(async () => ''),
      handlers: jest.fn(() => ({})),
    };
    recados = {
      handlers: jest.fn(() => ({
        prepararAviso: jest.fn(),
        enviarAviso: jest.fn(),
        consultarAvisos: jest.fn(),
      })),
      // Sem rascunho vivo: o prompt fica como era.
      paraPrompt: jest.fn(async () => ''),
    };

    useCase = new ChatAnastasiaUseCase(
      llm,
      config,
      prompts,
      criarDemanda,
      avisarVendedora,
      ferramentasGestao as never,
      permissoes as never,
      escopoVendas as never,
      combinados as never,
      recados as never,
    );
  });

  it('nao habilita a tool quando nao ha solicitante identificado', async () => {
    await useCase.execute(mensagens, undefined, undefined);

    const params = llm.chatComFerramentas.mock.calls[0][0] as ChatParams;
    expect(params.registrarDemanda).toBeUndefined();
  });

  it('habilita a tool e o handler cria demanda com canal ASSISTENTE', async () => {
    criarDemanda.execute.mockResolvedValue({ id: 'abcdef12-3456' } as any);

    await useCase.execute(mensagens, undefined, {
      userId: 'user-1',
      nomeFallback: 'ana@atjewel.com',
    });

    const params = llm.chatComFerramentas.mock.calls[0][0] as ChatParams;
    expect(params.registrarDemanda).toBeDefined();

    // Simula o dispatch da tool pelo cliente LLM.
    const resultado = await params.registrarDemanda!({
      tipo: 'RELATORIO',
      descricao: 'relatorio de giro por familia',
    });

    expect(criarDemanda.execute).toHaveBeenCalledWith({
      tipo: 'RELATORIO',
      descricao: 'relatorio de giro por familia',
      canal: 'ASSISTENTE',
      solicitanteUserId: 'user-1',
      solicitanteNomeFallback: 'ana@atjewel.com',
    });
    expect(resultado).toEqual({ id: 'abcdef12-3456' });
  });

  /**
   * AS FERRAMENTAS DA GESTAO NO PAINEL — 21/08.
   *
   * Ate aqui, a mesma pessoa recebia respostas diferentes conforme a porta:
   * pelo WhatsApp a Anastasia consultava agenda e desempenho de qualquer
   * vendedora, e no painel nao sabia nada disso.
   *
   * O que estes testes protegem e o CRITERIO SER UM SO. Se alguem trocar a
   * permissao aqui por outra chave, ou por um papel fixo, as duas portas
   * voltam a divergir — e a divergencia so aparece quando alguem reclama.
   */
  describe('ferramentas de gestao', () => {
    it('sem papel no solicitante, nao entram', async () => {
      await useCase.execute([{ role: 'user', content: 'oi' }], undefined, {
        userId: 'user-1',
        nomeFallback: 'ana@atjewel.com',
      });

      expect(permissoes.possui).not.toHaveBeenCalled();
      expect(ferramentasGestao.montar).not.toHaveBeenCalled();
    });

    it('papel SEM agentes:anastasia nao recebe as ferramentas', async () => {
      permissoes.possui.mockResolvedValue(false);

      await useCase.execute([{ role: 'user', content: 'oi' }], undefined, {
        userId: 'user-1',
        nomeFallback: 'ana@atjewel.com',
        role: 'VENDEDORA',
      });

      expect(permissoes.possui).toHaveBeenCalledWith(
        'VENDEDORA',
        'agentes:anastasia',
      );
      expect(ferramentasGestao.montar).not.toHaveBeenCalled();
    });

    it('papel COM agentes:anastasia recebe — a mesma chave do WhatsApp', async () => {
      permissoes.possui.mockResolvedValue(true);
      ferramentasGestao.montar.mockReturnValue({ gestaoAgenda: jest.fn() });

      await useCase.execute([{ role: 'user', content: 'agenda da Marina?' }], undefined, {
        userId: 'user-1',
        nomeFallback: 'ana@atjewel.com',
        role: 'ADMIN',
      });

      expect(permissoes.possui).toHaveBeenCalledWith('ADMIN', 'agentes:anastasia');
      expect(ferramentasGestao.montar).toHaveBeenCalled();
      const params = (llm.chatComFerramentas as jest.Mock).mock.calls[0][0];
      expect(params.gestaoAgenda).toBeDefined();
    });

    /**
     * O SEGUNDO CRITERIO, E ELE E INDEPENDENTE DO PRIMEIRO — 28/09/2026.
     *
     * Entrar no canal e ver a loja sao duas perguntas. O papel GERENTE_VENDAS
     * responde SIM para a primeira e NAO para a segunda, e e o unico teste que
     * prova que as duas nao voltaram a ser a mesma chave.
     */
    it('sem analytics:read, as ferramentas sao montadas com verLoja falso', async () => {
      permissoes.possui.mockImplementation((_role: string, chave: string) =>
        Promise.resolve(chave === 'agentes:anastasia'),
      );
      ferramentasGestao.montar.mockReturnValue({ gestaoAgenda: jest.fn() });

      await useCase.execute([{ role: 'user', content: 'o que mais vendeu?' }], undefined, {
        userId: 'user-1',
        nomeFallback: 'gerente@atjewel.com',
        role: 'GERENTE_VENDAS',
      });

      expect(permissoes.possui).toHaveBeenCalledWith(
        'GERENTE_VENDAS',
        'analytics:read',
      );
      expect(ferramentasGestao.montar).toHaveBeenCalledWith(
        expect.objectContaining({ verLoja: false }),
      );
    });

    it('com analytics:read, as ferramentas veem a loja', async () => {
      permissoes.possui.mockResolvedValue(true);
      ferramentasGestao.montar.mockReturnValue({ gestaoAgenda: jest.fn() });

      await useCase.execute([{ role: 'user', content: 'o que mais vendeu?' }], undefined, {
        userId: 'user-1',
        nomeFallback: 'ana@atjewel.com',
        role: 'ADMIN',
      });

      expect(ferramentasGestao.montar).toHaveBeenCalledWith(
        expect.objectContaining({ verLoja: true }),
      );
    });

    it('o grafico CONTINUA ligado no painel — a diferenca que deve existir', async () => {
      permissoes.possui.mockResolvedValue(true);

      await useCase.execute([{ role: 'user', content: 'oi' }], undefined, {
        userId: 'user-1',
        nomeFallback: 'ana@atjewel.com',
        role: 'ADMIN',
      });

      const params = (llm.chatComFerramentas as jest.Mock).mock.calls[0][0];
      // O WhatsApp passa `graficos: false`; aqui nao passa nada, e o default
      // do cliente e ligado. A tela renderiza, a conversa nao.
      expect(params.graficos).toBeUndefined();
    });
  });
});

/**
 * O RECADO DA GESTÃO, NA PORTA DO PAINEL — 30/11/2026.
 *
 * ============================================================================
 * UMA REGRA, DUAS PORTAS. A Anastasia do painel e a do WhatsApp são a mesma
 * agente, e a casa repete isso em todo escopo: a mesma pergunta não pode ter
 * resposta diferente conforme a porta por onde entrou.
 *
 * O desenho não dizia em qual montar. Montar só no WhatsApp faria a gestora
 * que escreve no painel ouvir que a agente não manda recado — e a próxima
 * pessoa a ler o código não teria como saber que foi escolha.
 * ============================================================================
 */
describe('ChatAnastasiaUseCase — o recado da gestão', () => {
  let llm: jest.Mocked<ILlmClient>;
  let permissoes: { possui: jest.Mock };
  let escopoVendas: { equipeDoUsuario: jest.Mock };
  let recados: { handlers: jest.Mock; paraPrompt: jest.Mock };
  let useCase: ChatAnastasiaUseCase;

  // O `role` nao e enfeite: e dele que sai o `podeGerir`, pela mesma
  // PERMISSAO_GESTAO que guarda a porta do WhatsApp.
  const SOLICITANTE = {
    userId: 'user-1',
    nomeFallback: 'Fernanda',
    role: 'ADMIN',
  };

  beforeEach(() => {
    llm = makeLlmMock();
    permissoes = { possui: jest.fn(async () => true) };
    escopoVendas = { equipeDoUsuario: jest.fn(async () => ['v1', 'v2']) };
    recados = {
      handlers: jest.fn(() => ({
        prepararAviso: jest.fn(),
        enviarAviso: jest.fn(),
        consultarAvisos: jest.fn(),
      })),
      // Sem rascunho vivo: o prompt fica como era.
      paraPrompt: jest.fn(async () => ''),
    };

    useCase = new ChatAnastasiaUseCase(
      llm,
      config,
      { buscar: jest.fn(async () => null) } as never,
      makeCriarDemandaMock(),
      { execute: jest.fn() } as never,
      { montar: jest.fn(() => ({})) } as never,
      permissoes as never,
      escopoVendas as never,
      { paraPrompt: jest.fn(async () => ''), handlers: jest.fn(() => ({})) } as never,
      recados as never,
    );
  });

  it('a Anastasia do painel também recebe as três', async () => {
    await useCase.execute(mensagens, undefined, SOLICITANTE);

    const params = llm.chatComFerramentas.mock.calls[0][0] as ChatParams;
    expect(params.prepararAviso).toBeDefined();
    expect(params.enviarAviso).toBeDefined();
    expect(params.consultarAvisos).toBeDefined();
  });

  it('o nome e a equipe de quem fala entram por closure', async () => {
    await useCase.execute(mensagens, undefined, SOLICITANTE);

    expect(recados.handlers).toHaveBeenCalledWith('user-1', 'Fernanda', [
      'v1',
      'v2',
    ]);
  });

  it('quem não gere não recebe nenhuma', async () => {
    permissoes.possui.mockResolvedValue(false);

    await useCase.execute(mensagens, undefined, SOLICITANTE);

    const params = llm.chatComFerramentas.mock.calls[0][0] as ChatParams;
    expect(params.prepararAviso).toBeUndefined();
    expect(params.enviarAviso).toBeUndefined();
    expect(params.consultarAvisos).toBeUndefined();
  });

  /* Chamada anônima: sem solicitante não há dono, e sem dono não há recado. */
  it('sem solicitante identificado não recebe nenhuma', async () => {
    await useCase.execute(mensagens, undefined, undefined);

    const params = llm.chatComFerramentas.mock.calls[0][0] as ChatParams;
    expect(params.prepararAviso).toBeUndefined();
  });
});

/** O mesmo contexto na porta do painel — uma regra, duas portas. */
describe('ChatAnastasiaUseCase — o recado pendente no prompt', () => {
  it('o rascunho vivo entra no system prompt', async () => {
    const llm = makeLlmMock();
    const recados = {
      handlers: jest.fn(() => ({})),
      paraPrompt: jest
        .fn()
        .mockResolvedValue('RECADO JÁ PREPARADO, esperando a resposta dela:'),
    };

    const useCase = new ChatAnastasiaUseCase(
      llm,
      config,
      { buscar: jest.fn(async () => null) } as never,
      makeCriarDemandaMock(),
      { execute: jest.fn() } as never,
      { montar: jest.fn(() => ({})) } as never,
      { possui: jest.fn(async () => true) } as never,
      { equipeDoUsuario: jest.fn(async () => null) } as never,
      {
        paraPrompt: jest.fn(async () => ''),
        handlers: jest.fn(() => ({})),
      } as never,
      recados as never,
    );

    await useCase.execute(mensagens, undefined, {
      userId: 'user-1',
      nomeFallback: 'Lucas',
      role: 'ADMIN',
    } as never);

    expect(recados.paraPrompt).toHaveBeenCalledWith('user-1');
    const params = llm.chatComFerramentas.mock.calls[0][0] as ChatParams;
    expect(params.system).toContain('RECADO JÁ PREPARADO');
  });
});
