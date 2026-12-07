import { AnthropicClient } from './anthropic.client';
import type { ChatParams } from '../../domain/ports/llm-client.port';

/**
 * A EPOCA NOS DOIS CONJUNTOS — 03/12/2026.
 *
 * ==========================================================================
 * O NOME REPETIDO MATAVA A FERRAMENTA NAS DUAS DIRECOES.
 *
 * A Nathalia e gerente de vendas E vendedora, com um numero so: ela recebe os
 * DOIS conjuntos. E `clientes_por_epoca` era o nome das duas versoes. O que
 * acontecia:
 *
 *   declaracao   gestaoEpoca && !clientesPorEpoca  -> a de gestao NAO entrava
 *                clientesPorEpoca                  -> a dela entrava, sem
 *                                                     campo `vendedora`
 *   despacho     'clientes_por_epoca' && gestaoEpoca  <- ESTE ramo vinha antes
 *
 * O modelo via o schema DELA e a chamada caia no handler DA GESTAO, que sem
 * `vendedora` devolve EXIGE_VENDEDORA. Resultado: ela nao conseguia perguntar
 * da equipe (nao havia campo) nem de si (era interrogada sobre um nome).
 *
 * O CONSERTO E O PADRAO QUE ESTE ARQUIVO JA PRESCREVE no cabecalho do
 * `FIDELIDADE_TOOL`: nomes distintos, como `melhores_clientes` /
 * `melhores_da_vendedora`. A de epoca era a unica irma que ficou colidindo.
 *
 * A VERSAO DA LOJA NAO MUDA DE NOME: `clientes_por_epoca` continua sendo ela
 * no canal da gestao com `verLoja`, onde o conjunto da vendedora nao existe e
 * nunca houve colisao.
 * ==========================================================================
 */
describe('clientes_por_epoca e epoca_de_vendedora convivem', () => {
  let cliente: AnthropicClient;
  let create: jest.Mock;

  const pede = (nome: string, input: Record<string, unknown>) => ({
    content: [{ type: 'tool_use', id: `tu-${nome}`, name: nome, input }],
    usage: { output_tokens: 10 },
    stop_reason: 'tool_use',
  });

  const responde = (texto: string) => ({
    content: [{ type: 'text', text: texto }],
    usage: { output_tokens: 5 },
    stop_reason: 'end_turn',
  });

  beforeEach(() => {
    cliente = new AnthropicClient({ get: () => 'chave-de-teste' } as never);
    create = jest.fn();
    (cliente as unknown as { client: unknown }).client = {
      messages: { create },
    };
  });

  /** O handler da vendedora: sem "de quem", por desenho. */
  const dela = () =>
    jest.fn().mockResolvedValue({
      clientes: [{ linha: 'MARIA — 3 compras em dezembro' }],
      total: 1,
    });

  /** O handler da gestao: exige a vendedora e devolve o nome dela de volta. */
  const daGestao = () =>
    jest.fn().mockResolvedValue({
      status: 'OK',
      vendedora: 'BIANCA',
      linhas: ['JOANA — 2 compras em dezembro'],
      total: 1,
    });

  const base = (extra: Record<string, unknown>): ChatParams =>
    ({
      model: 'claude-sonnet-5',
      maxTokens: 2048,
      system: 'voce e a Helena',
      mensagens: [{ role: 'user', content: 'quem compra no Natal?' }],
      ...extra,
    }) as unknown as ChatParams;

  const nomesDeclarados = (): string[] =>
    ((create.mock.calls[0][0] as { tools: { name: string }[] }).tools ?? []).map(
      (t) => t.name,
    );

  /** Quem acumula os dois papeis: os dois conjuntos no mesmo turno. */
  const asDuas = (extra: Record<string, unknown> = {}) =>
    base({
      gestaoEpoca: daGestao(),
      gestaoEpocaExigeVendedora: true,
      clientesPorEpoca: dela(),
      ...extra,
    });

  /* ESTE É O TESTE. O resto é contorno. */
  it('quem acumula os dois papéis recebe AS DUAS ferramentas', async () => {
    create.mockResolvedValueOnce(responde('ok'));

    await cliente.chatComFerramentas(asDuas());

    const nomes = nomesDeclarados();
    expect(nomes).toContain('clientes_por_epoca');
    expect(nomes).toContain('epoca_de_vendedora');
  });

  it('a pergunta sobre SI cai no handler dela, e não interroga nome nenhum', async () => {
    const minha = dela();
    const equipe = daGestao();
    create
      .mockResolvedValueOnce(pede('clientes_por_epoca', { mes: 12 }))
      .mockResolvedValueOnce(responde('Aqui estão.'));

    await cliente.chatComFerramentas(
      asDuas({ clientesPorEpoca: minha, gestaoEpoca: equipe }),
    );

    expect(minha).toHaveBeenCalledWith({ mes: 12, dataComemorativa: undefined });
    expect(equipe).not.toHaveBeenCalled();
  });

  it('a pergunta sobre UMA da equipe cai no handler da gestão, com o nome', async () => {
    const minha = dela();
    const equipe = daGestao();
    create
      .mockResolvedValueOnce(
        pede('epoca_de_vendedora', { vendedora: 'Bianca', mes: 12 }),
      )
      .mockResolvedValueOnce(responde('Aqui estão.'));

    await cliente.chatComFerramentas(
      asDuas({ clientesPorEpoca: minha, gestaoEpoca: equipe }),
    );

    expect(equipe).toHaveBeenCalledWith({
      vendedora: 'Bianca',
      mes: 12,
      dataComemorativa: undefined,
    });
    expect(minha).not.toHaveBeenCalled();
  });

  /**
   * Foco da revisão 3: a Anastasia de quem vê a loja não muda em nada — mesmo
   * nome, mesmo despacho. Lá o conjunto da vendedora não existe.
   */
  it('a gestão que vê a loja continua com o nome antigo', async () => {
    const equipe = daGestao();
    create
      .mockResolvedValueOnce(pede('clientes_por_epoca', { mes: 12 }))
      .mockResolvedValueOnce(responde('Aqui estão.'));

    await cliente.chatComFerramentas(
      base({ gestaoEpoca: equipe, gestaoEpocaExigeVendedora: false }),
    );

    expect(nomesDeclarados()).toContain('clientes_por_epoca');
    expect(nomesDeclarados()).not.toContain('epoca_de_vendedora');
    expect(equipe).toHaveBeenCalled();
  });

  /**
   * E a GERENTE na Anastasia (hipótese que o roteador não produz hoje, mas o
   * código produz): exige vendedora, sem o conjunto dela. O nome novo é o
   * único declarado — e é ele que despacha.
   */
  it('a gerente sem carteira recebe só o nome novo', async () => {
    const equipe = daGestao();
    create
      .mockResolvedValueOnce(
        pede('epoca_de_vendedora', { vendedora: 'Camila', mes: 5 }),
      )
      .mockResolvedValueOnce(responde('Aqui estão.'));

    await cliente.chatComFerramentas(
      base({ gestaoEpoca: equipe, gestaoEpocaExigeVendedora: true }),
    );

    expect(nomesDeclarados()).toContain('epoca_de_vendedora');
    expect(nomesDeclarados()).not.toContain('clientes_por_epoca');
    expect(equipe).toHaveBeenCalledWith({
      vendedora: 'Camila',
      mes: 5,
      dataComemorativa: undefined,
    });
  });
});
