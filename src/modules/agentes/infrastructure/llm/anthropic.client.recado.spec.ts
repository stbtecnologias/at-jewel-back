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

  /*
   * O CODIGO NAO E OBRIGATORIO, e isso e o conserto da confirmacao dupla de
   * 30/11. A memoria da conversa nao guarda resultado de ferramenta, entao no
   * turno do "pode" o modelo nao tem o codigo: exigi-lo obrigava uma volta de
   * preparo so para reave-lo, e era nessa volta que ele perguntava de novo.
   */
  it('enviar_aviso NAO exige o codigo — sem ele vai a previa aprovada', async () => {
    const s = await schemaDe('enviar_aviso');
    expect(s.required ?? []).toEqual([]);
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

    it('corta a lista de nomes em 30', async () => {
      const prepararAviso = jest
        .fn()
        .mockResolvedValue({ mensagem: 'previa' });
      create
        .mockResolvedValueOnce(
          pede('preparar_aviso', {
            texto: 'Bom dia.',
            vendedoras: Array.from({ length: 50 }, (_, i) => `nome ${i}`),
          }),
        )
        .mockResolvedValueOnce(responde('pronto'));

      await cliente.chatComFerramentas(
        base({ prepararAviso } as unknown as Partial<ChatParams>),
      );

      expect(prepararAviso.mock.calls[0][0].vendedoras).toHaveLength(30);
    });

    /*
     * EM TURNO QUE NAO PREPAROU, que e o fluxo real do envio: ela confirma na
     * mensagem seguinte. Preparar e enviar na mesma tem trava propria — ver o
     * describe do mesmo turno, mais abaixo.
     */
    it('corta o codigo em 12', async () => {
      const enviarAviso = jest.fn().mockResolvedValue({ mensagem: 'ok' });
      create
        .mockResolvedValueOnce(
          pede('enviar_aviso', { codigo: 'A'.repeat(40) }),
        )
        .mockResolvedValueOnce(responde('pronto'));

      await cliente.chatComFerramentas(
        base({ enviarAviso } as unknown as Partial<ChatParams>),
      );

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
      expect(tool.description?.toLowerCase()).toContain('invente');
      // E diz o caminho curto da confirmacao: chamar SEM argumento.
      expect(tool.description?.toLowerCase()).toContain('sem argumento');
    });
  });
});

/**
 * PREPARAR E ENVIAR NO MESMO TURNO — achado na revisão de 30/11/2026.
 *
 * ============================================================================
 * O CÓDIGO IMPEDE INVENTAR. NÃO IMPEDIA ENCADEAR.
 *
 * O desenho afirma: *"O código é o que impede o modelo de mandar o que ninguém
 * viu: ele não consegue inventar um."* Meia verdade. Inventar é barrado pelo
 * banco; **encadear** não era. Numa só mensagem da gestão, o laço de rodadas
 * deixava o modelo chamar `preparar_aviso`, LER O CÓDIGO no resultado da
 * ferramenta e chamar `enviar_aviso` com ele na rodada seguinte — e a prévia
 * que ninguém leu já estaria em sete celulares.
 *
 * É exatamente a anti-meta nº 1 do desenho: *"Mandar sem a pessoa ter visto.
 * Sete celulares, sem desfazer."*
 *
 * A trava é por TURNO, não por conversa: confirmar na mensagem seguinte é o
 * fluxo normal e continua funcionando. É a mesma forma do `demandaRegistrada`
 * e do teto de lembretes — `TetosPorTurno`.
 * ============================================================================
 */
describe('o recado não sai no mesmo turno em que foi preparado', () => {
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

  beforeEach(() => {
    cliente = new AnthropicClient({ get: () => 'chave-de-teste' } as never);
    create = jest.fn();
    (cliente as unknown as { client: unknown }).client = {
      messages: { create },
    };
  });

  const params = (
    prepararAviso: jest.Mock,
    enviarAviso: jest.Mock,
  ): ChatParams =>
    ({
      model: 'claude-sonnet-5',
      maxTokens: 2048,
      system: 'voce e a Anastasia',
      mensagens: [
        { role: 'user', content: 'avisa as meninas que falta 9 mil, manda já' },
      ],
      prepararAviso,
      enviarAviso,
    }) as unknown as ChatParams;

  /*
   * ====================================================================
   * O LAÇO QUE ELE VIU EM 30/11, NO LOCAL:
   *
   *   "Quero enviar: Feliz Natal!"  -> prévia, "Posso enviar?"
   *   "Pode"                        -> "precisa de uma segunda confirmação"
   *   "sim"                         -> "A prévia está pronta... Confirma?"
   *   ...para sempre
   *
   * A descrição da ferramenta manda PREPARAR SEMPRE antes de enviar, e a
   * minha trava recusava o envio se tivesse preparado no turno. Então todo
   * turno preparava, todo envio era recusado, e ela confirmava sem fim.
   *
   * O CONSERTO NÃO É AFROUXAR A TRAVA — é a trava olhar o CÓDIGO em vez de
   * "preparou". Preparar de novo com o MESMO texto reaproveita o rascunho e
   * devolve o mesmo código, então aquele código não nasceu neste turno e o
   * envio passa. Texto NOVO gera código novo, e esse não sai sem alguém ler.
   * ====================================================================
   */
  it('reparar o mesmo texto e enviar: ENVIA — é a confirmação dela', async () => {
    // Codigo REAPROVEITADO: o handler nao devolve `codigoNovo`.
    const prepararAviso = jest
      .fn()
      .mockResolvedValue({ mensagem: 'Prévia... o código é ABCDEF.' });
    const enviarAviso = jest
      .fn()
      .mockResolvedValue({ mensagem: 'Enviado para 1 vendedora: Aline.' });

    create
      .mockResolvedValueOnce(pede('preparar_aviso', { texto: 'Feliz Natal!' }))
      .mockResolvedValueOnce(pede('enviar_aviso', { codigo: 'ABCDEF' }))
      .mockResolvedValueOnce(responde('Mandei.'));

    await cliente.chatComFerramentas(params(prepararAviso, enviarAviso));

    expect(enviarAviso).toHaveBeenCalledWith({ codigo: 'ABCDEF' });
  });

  it('código de OUTRO turno sai, mesmo tendo preparado um novo agora', async () => {
    const prepararAviso = jest
      .fn()
      .mockResolvedValue({ mensagem: 'Prévia...', codigoNovo: 'NOVO11' });
    const enviarAviso = jest.fn().mockResolvedValue({ mensagem: 'ok' });

    create
      .mockResolvedValueOnce(pede('preparar_aviso', { texto: 'Outro texto.' }))
      .mockResolvedValueOnce(pede('enviar_aviso', { codigo: 'VELHO2' }))
      .mockResolvedValueOnce(responde('ok'));

    await cliente.chatComFerramentas(params(prepararAviso, enviarAviso));

    expect(enviarAviso).toHaveBeenCalledWith({ codigo: 'VELHO2' });
  });

  it('preparou e tentou enviar na mesma mensagem: o envio é recusado', async () => {
    const prepararAviso = jest.fn().mockResolvedValue({
      mensagem: 'Prévia... o código é ABCDEF.',
      // CODIGO NOVO: texto que ninguem viu ainda.
      codigoNovo: 'ABCDEF',
    });
    const enviarAviso = jest.fn().mockResolvedValue({ mensagem: 'enviado' });

    create
      .mockResolvedValueOnce(pede('preparar_aviso', { texto: 'Falta 9 mil.' }))
      .mockResolvedValueOnce(pede('enviar_aviso', { codigo: 'ABCDEF' }))
      .mockResolvedValueOnce(responde('Aqui está a prévia, pode confirmar?'));

    await cliente.chatComFerramentas(params(prepararAviso, enviarAviso));

    expect(prepararAviso).toHaveBeenCalledTimes(1);
    expect(enviarAviso).not.toHaveBeenCalled();
  });

  it('e a recusa diz ao modelo o que fazer, em vez de só negar', async () => {
    const prepararAviso = jest.fn().mockResolvedValue({
      mensagem: 'Prévia... o código é ABCDEF.',
      codigoNovo: 'ABCDEF',
    });
    const enviarAviso = jest.fn();

    create
      .mockResolvedValueOnce(pede('preparar_aviso', { texto: 'Falta 9 mil.' }))
      .mockResolvedValueOnce(pede('enviar_aviso', { codigo: 'ABCDEF' }))
      .mockResolvedValueOnce(responde('ok'));

    await cliente.chatComFerramentas(params(prepararAviso, enviarAviso));

    const dialogo = JSON.stringify(create.mock.calls[2][0].messages);
    expect(dialogo).toContain('NÃO ENVIEI');
    expect(dialogo.toLowerCase()).toContain('prévia');
  });

  it('enviar SEM ter preparado neste turno continua passando — é o fluxo normal', async () => {
    const prepararAviso = jest.fn();
    const enviarAviso = jest
      .fn()
      .mockResolvedValue({ mensagem: 'Enviado para 6 vendedoras.' });

    create
      .mockResolvedValueOnce(pede('enviar_aviso', { codigo: 'ABCDEF' }))
      .mockResolvedValueOnce(responde('Mandei.'));

    await cliente.chatComFerramentas(params(prepararAviso, enviarAviso));

    expect(enviarAviso).toHaveBeenCalledWith({ codigo: 'ABCDEF' });
  });
});

/**
 * A CONVERSA DELE, DO JEITO QUE ELA TEM DE SER — 30/11/2026, 15:04.
 *
 * ============================================================================
 * O que ele viu, e reclamou com razão:
 *
 *   "Quero enviar: Feliz Natal!"  -> prévia, "Posso enviar?"
 *   "pode"                        -> "Confirmando... Posso enviar?"
 *   "pode"                        -> "Pronto, enviado."
 *
 * Duas confirmações para uma ação. O que ele pediu: *"Ela escreve ou áudio,
 * você confirma com o texto para ela confirmar e pronto."*
 *
 * Este teste é o fluxo em DOIS turnos — duas chamadas de `chatComFerramentas`,
 * que é o que uma mensagem dela é. No segundo, a confirmação tem de virar
 * envio, e não outra pergunta.
 * ============================================================================
 */
describe('a conversa de duas mensagens, com UMA confirmação', () => {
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

  beforeEach(() => {
    cliente = new AnthropicClient({ get: () => 'chave-de-teste' } as never);
    create = jest.fn();
    (cliente as unknown as { client: unknown }).client = {
      messages: { create },
    };
  });

  it('turno 1 prepara e NÃO manda; turno 2 manda sem perguntar de novo', async () => {
    // O preparo devolve codigo NOVO no turno 1 e REAPROVEITADO no turno 2 —
    // e o que o servico faz quando o texto e os alvos sao os mesmos.
    const prepararAviso = jest
      .fn()
      .mockResolvedValueOnce({
        mensagem: 'Prévia... pergunte UMA vez se pode enviar.',
        codigoNovo: 'ABCDEF',
      })
      .mockResolvedValueOnce({
        mensagem: 'Esta prévia ela JÁ VIU — chame o enviar_aviso AGORA.',
      });
    const enviarAviso = jest
      .fn()
      .mockResolvedValue({ mensagem: 'Enviado para 1 vendedora: Aline.' });

    const params = (texto: string): ChatParams =>
      ({
        model: 'claude-sonnet-5',
        maxTokens: 2048,
        system: 'voce e a Anastasia',
        mensagens: [{ role: 'user', content: texto }],
        prepararAviso,
        enviarAviso,
      }) as unknown as ChatParams;

    // ---- turno 1: ela manda o texto -------------------------------------
    create
      .mockResolvedValueOnce(pede('preparar_aviso', { texto: 'Feliz Natal!' }))
      .mockResolvedValueOnce(responde('Ficou assim... Posso enviar?'));

    await cliente.chatComFerramentas(
      params('Quero enviar para as vendedoras: Feliz Natal!'),
    );

    expect(enviarAviso).not.toHaveBeenCalled();

    // ---- turno 2: ela diz "pode" ----------------------------------------
    create.mockReset();
    create
      // Ele prepara de novo para reaver o codigo — e o reaproveitamento faz
      // isso ser inofensivo.
      .mockResolvedValueOnce(pede('preparar_aviso', { texto: 'Feliz Natal!' }))
      .mockResolvedValueOnce(pede('enviar_aviso', {}))
      .mockResolvedValueOnce(responde('Pronto, enviado para a Aline.'));

    await cliente.chatComFerramentas(params('pode'));

    expect(enviarAviso).toHaveBeenCalledTimes(1);
  });

  it('e no turno 1, mandar sem código também é recusado', async () => {
    const prepararAviso = jest.fn().mockResolvedValue({
      mensagem: 'Prévia...',
      codigoNovo: 'ABCDEF',
    });
    const enviarAviso = jest.fn();

    create
      .mockResolvedValueOnce(pede('preparar_aviso', { texto: 'Feliz Natal!' }))
      // Sem código: seria "manda a prévia aprovada" — mas ela não aprovou nada
      // ainda, e o único rascunho vivo é o que acabou de nascer.
      .mockResolvedValueOnce(pede('enviar_aviso', {}))
      .mockResolvedValueOnce(responde('Posso enviar?'));

    await cliente.chatComFerramentas({
      model: 'claude-sonnet-5',
      maxTokens: 2048,
      system: 'voce e a Anastasia',
      mensagens: [{ role: 'user', content: 'avisa: Feliz Natal! manda já' }],
      prepararAviso,
      enviarAviso,
    } as unknown as ChatParams);

    expect(enviarAviso).not.toHaveBeenCalled();
  });
});
