import type Anthropic from '@anthropic-ai/sdk';
import { FerramentasGestaoService } from './ferramentas-gestao.service';
import { AnthropicClient } from '../../agentes/infrastructure/llm/anthropic.client';
import type { ChatParams } from '../../agentes/domain/ports/llm-client.port';

/**
 * ===========================================================================
 * SEM RECORTE CONHECIDO, NAO HA AGENDA — 09/12/2026.
 *
 * `equipe = null` quer dizer "sem recorte", e recorte nulo e a LOJA INTEIRA.
 * Para a administracao isso esta certo: ela ve todas. Para quem NAO ve a loja,
 * `equipe = null` nao e permissao — e cadastro incompleto: um GERENTE_VENDAS
 * sem `equipe_id` enxergaria a agenda de todas as vendedoras, sem nenhum
 * sinal, e com a resposta parecendo correta.
 *
 * O FATURAMENTO JA ESTA FECHADO ASSIM desde 17/11 (`podeQuebrar = verLoja ||
 * equipe !== null`), e o comentario de la diz a regra da casa em uma linha:
 * *"um esquecimento TIRA uma resposta, nao ABRE o faturamento"*. A agenda
 * nasceu em 30/09 sem essa trava, porque ate aqui ela nao tinha como vazar —
 * so em 08/12 ela deixou de ser contato com cliente e virou a agenda da
 * pessoa.
 *
 * DUAS TRANCAS, e de proposito:
 *
 *   1. a ferramenta NEM E DECLARADA ao modelo (`gestaoAgendaDisponivel`) —
 *      oferecer e recusar depois seria pior, porque a agente anuncia o que
 *      nao pode entregar;
 *   2. o handler recusa por dentro, trocando o recorte nulo por `[]`, que
 *      "nao alcanca ninguem" (a convencao do `daEquipe`). Se um dia alguem
 *      declarar a ferramenta sem olhar o flag, a resposta continua vazia.
 *
 * A ESCRITA E OUTRA CONVERSA, e segue aberta: `gestaoAgendar` nao recorta
 * equipe, e isso e decisao do Lucas, nao defeito deste arquivo.
 * ===========================================================================
 */

function naoParaTudo(nome: string) {
  return new Proxy(
    {},
    {
      get: () => {
        throw new Error(`o teste encostou em ${nome}, e não devia`);
      },
    },
  );
}

const MARINA = {
  status: 'ACHOU',
  id: 'vd-1',
  nome: 'Marina Albuquerque',
  codigoErp: 'SEED-VD01',
};

function montarServico() {
  const daEquipe = jest.fn().mockResolvedValue([]);
  const listar = jest.fn().mockResolvedValue([
    { id: 'vd-1', nome: 'Marina' },
    { id: 'vd-2', nome: 'Beatriz' },
  ]);

  const deps = Array.from({ length: 32 }, (_, i) =>
    naoParaTudo(`colaborador ${i}`),
  );
  deps[0] = { execute: jest.fn().mockResolvedValue(MARINA) } as never;
  deps[11] = { daEquipe, daPessoa: jest.fn() } as never;
  deps[18] = { listar } as never;

  const servico = new FerramentasGestaoService(
    ...(deps as unknown as ConstructorParameters<
      typeof FerramentasGestaoService
    >),
  );
  return { servico, daEquipe, listar };
}

describe('a trava de alcance da agenda', () => {
  describe('a ferramenta nem é oferecida a quem não tem recorte', () => {
    /* ESTE É O TESTE: o cadastro incompleto tira a resposta, não abre a loja. */
    it('gerente sem equipe não recebe a ferramenta', () => {
      const { servico } = montarServico();

      expect(
        servico.montar({ verLoja: false, equipe: null })
          .gestaoAgendaDisponivel,
      ).toBe(false);
    });

    it('gerente COM equipe recebe', () => {
      const { servico } = montarServico();

      expect(
        servico.montar({ verLoja: false, equipe: ['vd-1'] })
          .gestaoAgendaDisponivel,
      ).toBe(true);
    });

    it('quem vê a loja recebe', () => {
      const { servico } = montarServico();

      expect(
        servico.montar({ verLoja: true, equipe: null }).gestaoAgendaDisponivel,
      ).toBe(true);
    });
  });

  describe('a segunda tranca, por dentro do handler', () => {
    it('sem alcance, o recorte que vai ao banco é vazio — e não nulo', async () => {
      const { servico, daEquipe } = montarServico();

      await servico
        .montar({ verLoja: false, equipe: null })
        .gestaoAgenda({ periodo: 'HOJE' });

      // `null` seria a loja inteira; `[]` nao alcanca ninguem.
      expect(daEquipe).toHaveBeenCalledWith([], 'HOJE');
    });

    /**
     * E NEM OS NOMES VAZAM. A lista monta uma linha por vendedora ATIVA do
     * recorte ("Marina: nada agendado"), entao um recorte nulo entregaria a
     * relacao de quem trabalha na loja mesmo com a agenda toda vazia.
     */
    it('sem alcance, nenhuma linha sai — nem a lista de nomes', async () => {
      const { servico } = montarServico();

      const r = await servico
        .montar({ verLoja: false, equipe: null })
        .gestaoAgenda({ periodo: 'HOJE' });

      expect(r.linhas).toEqual([]);
    });

    /* E com nome, a trava de alcance do `comVendedora` e que responde. */
    it('sem alcance, nem por nome ela chega na agenda de alguém', async () => {
      const { servico, daEquipe } = montarServico();

      const r = await servico
        .montar({ verLoja: false, equipe: null })
        .gestaoAgenda({ vendedora: 'Marina', periodo: 'HOJE' });

      expect(r.status).not.toBe('OK');
      expect(daEquipe).not.toHaveBeenCalled();
    });
  });

  describe('o que o modelo recebe', () => {
    let cliente: AnthropicClient;
    let create: jest.Mock;

    beforeEach(() => {
      create = jest.fn().mockResolvedValue({
        content: [{ type: 'text', text: 'ok' }],
        usage: { output_tokens: 5 },
        stop_reason: 'end_turn',
      });
      cliente = new AnthropicClient({
        get: (chave: string) =>
          chave === 'ANTHROPIC_API_KEY' ? 'chave-de-teste' : undefined,
      } as never);
      (cliente as unknown as { client: unknown }).client = {
        messages: { create },
      };
    });

    const nomesDasTools = async (extra: Partial<ChatParams>) => {
      await cliente.chatComFerramentas({
        model: 'claude-sonnet-5',
        maxTokens: 2048,
        system: 'voce e a Anastasia',
        mensagens: [{ role: 'user', content: 'a agenda da equipe hoje' }],
        ...extra,
      } as unknown as ChatParams);
      return (create.mock.calls[0][0].tools as Anthropic.Tool[]).map(
        (t) => t.name,
      );
    };

    it('com o flag falso, `agenda_de_vendedora` não é declarada', async () => {
      const nomes = await nomesDasTools({
        gestaoAgenda: jest.fn(),
        gestaoAgendaDisponivel: false,
      } as unknown as Partial<ChatParams>);

      expect(nomes).not.toContain('agenda_de_vendedora');
    });

    it('com o flag verdadeiro, é declarada', async () => {
      const nomes = await nomesDasTools({
        gestaoAgenda: jest.fn(),
        gestaoAgendaDisponivel: true,
      } as unknown as Partial<ChatParams>);

      expect(nomes).toContain('agenda_de_vendedora');
    });
  });
});
