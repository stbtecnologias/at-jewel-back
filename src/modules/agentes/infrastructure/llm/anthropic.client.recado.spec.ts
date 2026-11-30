import type Anthropic from '@anthropic-ai/sdk';
import type { ChatParams } from '../../domain/ports/llm-client.port';
import { AnthropicClient } from './anthropic.client';

/**
 * AS TRES FERRAMENTAS DO RECADO, DECLARADAS A ANASTASIA — 30/11/2026.
 *
 * O teste dirige o cliente de verdade com o SDK dublado, como o
 * `laco-de-ferramentas.spec.ts`: declarar a ferramenta e despacha-la sao dois
 * pontos distantes do mesmo arquivo, e so chamando o cliente os dois
 * aparecem juntos.
 */
describe('as ferramentas do recado da gestão', () => {
  let cliente: AnthropicClient;
  let create: jest.Mock;

  const responde = (texto: string) => ({
    content: [{ type: 'text', text: texto }],
    usage: { output_tokens: 5 },
    stop_reason: 'end_turn',
  });

  const pede = (nome: string, input: unknown) => ({
    content: [{ type: 'tool_use', id: `tu-${nome}`, name: nome, input }],
    usage: { output_tokens: 10 },
    stop_reason: 'tool_use',
  });

  const base = (extra: Partial<ChatParams> = {}): ChatParams =>
    ({
      model: 'claude-sonnet-5',
      maxTokens: 2048,
      system: 'voce e a Anastasia',
      mensagens: [{ role: 'user', content: 'avisa as meninas' }],
      ...extra,
    }) as unknown as ChatParams;

  /** Os nomes das ferramentas que o cliente declarou na primeira chamada. */
  async function toolsDeclaradas(
    extra: Partial<ChatParams> = {},
  ): Promise<string[]> {
    create.mockResolvedValue(responde('ok'));
    await cliente.chatComFerramentas(base(extra));
    return (create.mock.calls[0][0].tools as Anthropic.Tool[]).map(
      (t) => t.name,
    );
  }

  /** O schema de uma das tres, como o modelo a ve. */
  async function schemaDe(nome: string): Promise<{
    properties: Record<string, unknown>;
    required: string[];
  }> {
    create.mockResolvedValue(responde('ok'));
    await cliente.chatComFerramentas(base(comOsTres()));
    const tool = (create.mock.calls[0][0].tools as Anthropic.Tool[]).find(
      (t) => t.name === nome,
    );
    expect(tool).toBeDefined();
    return tool!.input_schema as {
      properties: Record<string, unknown>;
      required: string[];
    };
  }

  const comOsTres = (): Partial<ChatParams> =>
    ({
      prepararAviso: jest.fn().mockResolvedValue({ mensagem: 'previa' }),
      enviarAviso: jest.fn().mockResolvedValue({ mensagem: 'enviado' }),
      consultarAvisos: jest.fn().mockResolvedValue({ mensagem: 'nenhum' }),
    }) as unknown as Partial<ChatParams>;

  beforeEach(() => {
    cliente = new AnthropicClient({ get: () => 'chave-de-teste' } as never);
    create = jest.fn();
    (cliente as unknown as { client: unknown }).client = {
      messages: { create },
    };
  });

  it('sem os handlers, nenhuma das tres e declarada', async () => {
    const nomes = await toolsDeclaradas();
    expect(nomes).not.toContain('preparar_aviso');
    expect(nomes).not.toContain('enviar_aviso');
    expect(nomes).not.toContain('consultar_avisos');
  });

  it('com os handlers, as tres aparecem', async () => {
    const nomes = await toolsDeclaradas(comOsTres());
    expect(nomes).toContain('preparar_aviso');
    expect(nomes).toContain('enviar_aviso');
    expect(nomes).toContain('consultar_avisos');
  });

  it('cada uma entra sozinha, pelo seu proprio handler', async () => {
    const nomes = await toolsDeclaradas({
      consultarAvisos: jest.fn(),
    } as unknown as Partial<ChatParams>);
    expect(nomes).toContain('consultar_avisos');
    expect(nomes).not.toContain('preparar_aviso');
    expect(nomes).not.toContain('enviar_aviso');
  });

  it('enviar_aviso exige o codigo', async () => {
    const s = await schemaDe('enviar_aviso');
    expect(s.required).toEqual(['codigo']);
    expect(Object.keys(s.properties)).toEqual(['codigo']);
  });

  it('preparar_aviso exige o texto; vendedoras e opcional', async () => {
    const s = await schemaDe('preparar_aviso');
    expect(s.required).toEqual(['texto']);
    expect(Object.keys(s.properties)).toEqual(['texto', 'vendedoras']);
  });

  it('consultar_avisos nao exige nada', async () => {
    const s = await schemaDe('consultar_avisos');
    expect(s.required ?? []).toEqual([]);
  });

  describe('o despacho', () => {
    it('corta o texto no teto e passa adiante sem mexer nele', async () => {
      const prepararAviso = jest
        .fn()
        .mockResolvedValue({ mensagem: 'previa' });
      const cru = 'x'.repeat(500);
      create
        .mockResolvedValueOnce(pede('preparar_aviso', { texto: cru }))
        .mockResolvedValueOnce(responde('pronto'));

      await cliente.chatComFerramentas(
        base({ prepararAviso } as unknown as Partial<ChatParams>),
      );

      const recebido = prepararAviso.mock.calls[0][0].texto as string;
      expect(recebido).toHaveLength(400);
      expect(recebido).toBe(cru.slice(0, 400));
    });

    it('o texto que cabe passa IGUAL — nem trim, nem reescrita', async () => {
      const prepararAviso = jest
        .fn()
        .mockResolvedValue({ mensagem: 'previa' });
      const cru = 'Falta  9 mil  — "corre, gente"! ';
      create
        .mockResolvedValueOnce(pede('preparar_aviso', { texto: cru }))
        .mockResolvedValueOnce(responde('pronto'));

      await cliente.chatComFerramentas(
        base({ prepararAviso } as unknown as Partial<ChatParams>),
      );

      expect(prepararAviso.mock.calls[0][0].texto).toBe(cru);
    });

    it('corta o codigo em 12 e a lista de nomes em 30', async () => {
      const prepararAviso = jest
        .fn()
        .mockResolvedValue({ mensagem: 'previa' });
      const enviarAviso = jest.fn().mockResolvedValue({ mensagem: 'ok' });
      create
        .mockResolvedValueOnce(
          pede('preparar_aviso', {
            texto: 'Bom dia.',
            vendedoras: Array.from({ length: 50 }, (_, i) => `nome ${i}`),
          }),
        )
        .mockResolvedValueOnce(
          pede('enviar_aviso', { codigo: 'A'.repeat(40) }),
        )
        .mockResolvedValueOnce(responde('pronto'));

      await cliente.chatComFerramentas(
        base({ prepararAviso, enviarAviso } as unknown as Partial<ChatParams>),
      );

      expect(prepararAviso.mock.calls[0][0].vendedoras).toHaveLength(30);
      expect(enviarAviso.mock.calls[0][0].codigo).toHaveLength(12);
    });

    it('lista de nomes ausente nao vira lista vazia', async () => {
      const prepararAviso = jest
        .fn()
        .mockResolvedValue({ mensagem: 'previa' });
      create
        .mockResolvedValueOnce(pede('preparar_aviso', { texto: 'Bom dia.' }))
        .mockResolvedValueOnce(responde('pronto'));

      await cliente.chatComFerramentas(
        base({ prepararAviso } as unknown as Partial<ChatParams>),
      );

      // `undefined` e "ela nao estreitou"; `[]` seria "nao alcanca ninguem".
      expect(prepararAviso.mock.calls[0][0].vendedoras).toBeUndefined();
    });

    it('a mensagem do handler volta ao modelo como tool_result', async () => {
      const enviarAviso = jest.fn().mockResolvedValue({
        mensagem: 'Enviado para 6 vendedoras: Maria e Joana.',
      });
      create
        .mockResolvedValueOnce(pede('enviar_aviso', { codigo: 'ABCDEF' }))
        .mockResolvedValueOnce(responde('pronto'));

      await cliente.chatComFerramentas(
        base({ enviarAviso } as unknown as Partial<ChatParams>),
      );

      const segunda = create.mock.calls[1][0] as {
        messages: { role: string; content: unknown }[];
      };
      expect(JSON.stringify(segunda.messages)).toContain(
        'Enviado para 6 vendedoras',
      );
    });

    it('os dias do consultar_avisos chegam como numero', async () => {
      const consultarAvisos = jest
        .fn()
        .mockResolvedValue({ mensagem: 'nenhum' });
      create
        .mockResolvedValueOnce(pede('consultar_avisos', { dias: 30 }))
        .mockResolvedValueOnce(responde('pronto'));

      await cliente.chatComFerramentas(
        base({ consultarAvisos } as unknown as Partial<ChatParams>),
      );

      expect(consultarAvisos.mock.calls[0][0].dias).toBe(30);
    });
  });

  describe('o que a descrição promete ao modelo', () => {
    it('preparar_aviso manda não reescrever o texto', async () => {
      create.mockResolvedValue(responde('ok'));
      await cliente.chatComFerramentas(base(comOsTres()));
      const tool = (create.mock.calls[0][0].tools as Anthropic.Tool[]).find(
        (t) => t.name === 'preparar_aviso',
      )!;
      expect(tool.description?.toLowerCase()).toContain('nao reescreva');
    });

    it('enviar_aviso proíbe inventar código', async () => {
      create.mockResolvedValue(responde('ok'));
      await cliente.chatComFerramentas(base(comOsTres()));
      const tool = (create.mock.calls[0][0].tools as Anthropic.Tool[]).find(
        (t) => t.name === 'enviar_aviso',
      )!;
      expect(tool.description?.toLowerCase()).toContain('nao invente');
    });
  });
});
