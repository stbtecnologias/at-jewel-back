import { AnthropicClient } from './anthropic.client';
import type { ChatParams } from '../../domain/ports/llm-client.port';

/**
 * O PORTÃO DE SAÍDA — 21/12/2026, por causa de 19/12.
 *
 * ==========================================================================
 * O QUE A GESTORA RECEBEU NO WHATSAPP, ÀS 15:43 DE 19/12, EM PRODUÇÃO:
 *
 *   <invoke name="vendas_de_vendedora">
 *   <parameter name="vendedora">...</parameter>
 *   </invoke>
 *
 * O modelo escreveu a chamada em vez de fazê-la. O laço só olha `tool_use`,
 * não achou nenhum, tratou o turno como encerrado e mandou o XML.
 * ==========================================================================
 *
 * O PEDIDO DELE, EM 21/12: *"Só quero que não sai daquela forma.. ou verifica
 * se saiu com xml para refazer a busca da cliente.. ou outra coisa"*.
 *
 * Daí a ordem das reações, e ela importa: primeiro COBRAR e refazer a
 * consulta — o dado que ela pediu continua sendo o melhor resultado —, e só
 * desistindo é que se fala. O XML não sai em nenhum dos dois caminhos.
 *
 * O PORTÃO FICA DEPOIS DA SEGUNDA CHANCE DE 21/10 de propósito: aquela
 * chamada usa `tool_choice: none`, e é a principal suspeita de ter causado o
 * vazamento. Ficando depois dela, o portão cobre as duas causas possíveis
 * sem precisar saber qual foi — e não temos log de produção para saber.
 */
describe('o XML não sai', () => {
  let cliente: AnthropicClient;
  let create: jest.Mock;

  /** O TEXTO EXATO que saiu em 19/12. */
  const XML = [
    '<invoke name="vendas_de_vendedora">',
    '<parameter name="vendedora">Anastácia</parameter>',
    '<parameter name="de">2026-12-01</parameter>',
    '<parameter name="ate">2026-12-19</parameter>',
    '</invoke>',
  ].join('\n');

  const escreve = (texto: string) => ({
    content: [{ type: 'text', text: texto }],
    usage: { output_tokens: 7 },
    stop_reason: 'end_turn',
  });

  const pede = (nome: string, id = `tu-${nome}`) => ({
    content: [{ type: 'tool_use', id, name: nome, input: {} }],
    usage: { output_tokens: 9 },
    stop_reason: 'tool_use',
  });

  const base = (): ChatParams =>
    ({
      model: 'claude-opus-4-8',
      maxTokens: 2048,
      system: 'voce e a Anastasia',
      mensagens: [
        { role: 'user', content: 'qual o acumulado de vendas de dezembro?' },
      ],
      gestaoLeads: jest.fn().mockResolvedValue({ linhas: ['lead 1'] }),
    }) as unknown as ChatParams;

  beforeEach(() => {
    cliente = new AnthropicClient({ get: () => 'chave-de-teste' } as never);
    create = jest.fn();
    (cliente as unknown as { client: unknown }).client = {
      messages: { create },
    };
  });

  /* ESTE É O TESTE. O resto é contorno. */
  it('o XML NUNCA aparece na resposta, nem quando o modelo insiste', async () => {
    create
      .mockResolvedValueOnce(escreve(XML))
      .mockResolvedValueOnce(escreve(XML));

    const r = await cliente.chatComFerramentas(base());

    expect(r.texto).not.toContain('<invoke');
    expect(r.texto).not.toContain('vendas_de_vendedora');
    expect(r.texto).toBe('');
    expect(r.semTexto).toBe('ferramenta_em_texto');
  });

  /* REFAZER A BUSCA — o que ele pediu. A cobrança leva as ferramentas. */
  it('cobra o modelo e a segunda chamada vai COM as ferramentas', async () => {
    create
      .mockResolvedValueOnce(escreve(XML))
      .mockResolvedValueOnce(escreve('Em dezembro foram R$ 180.600,00.'));

    await cliente.chatComFerramentas(base());

    expect(create).toHaveBeenCalledTimes(2);
    const segunda = create.mock.calls[1][0];
    expect(segunda.tools.length).toBeGreaterThan(0);
    // NUNCA `tool_choice: none` AQUI: proibir ferramenta é a suspeita de ter
    // causado o vazamento. Cobrar sem poder chamar pediria o mesmo erro.
    expect(segunda.tool_choice).toBeUndefined();
  });

  /* O CAMINHO BOM: ele entende a cobrança, chama de verdade, e o dado sai. */
  it('se a cobrança vira chamada de verdade, a ferramenta roda e o dado sai', async () => {
    const leads = jest.fn().mockResolvedValue({ linhas: ['lead 1'] });
    create
      .mockResolvedValueOnce(escreve(XML))
      .mockResolvedValueOnce(pede('listar_leads'))
      .mockResolvedValueOnce(escreve('Você tem 1 lead novo.'));

    const r = await cliente.chatComFerramentas({
      ...base(),
      gestaoLeads: leads,
    });

    expect(leads).toHaveBeenCalledTimes(1);
    expect(r.texto).toBe('Você tem 1 lead novo.');
    expect(r.semTexto).toBeUndefined();
  });

  /* UMA VEZ SÓ — cobrar em laço troca resposta ruim por conversa travada. */
  it('cobra uma vez por turno, e não entra em laço', async () => {
    create
      .mockResolvedValueOnce(escreve(XML))
      .mockResolvedValueOnce(escreve(XML))
      .mockResolvedValueOnce(escreve(XML));

    await cliente.chatComFerramentas(base());

    expect(create).toHaveBeenCalledTimes(2);
  });

  /* O PORTÃO NÃO PODE ATRAPALHAR QUEM RESPONDEU DIREITO. */
  it('resposta de verdade passa sem gastar uma volta', async () => {
    create.mockResolvedValueOnce(
      escreve('Em dezembro a loja vendeu R$ 180.600,00 em 1 venda.'),
    );

    const r = await cliente.chatComFerramentas(base());

    expect(create).toHaveBeenCalledTimes(1);
    expect(r.texto).toContain('180.600,00');
    expect(r.semTexto).toBeUndefined();
  });
});
