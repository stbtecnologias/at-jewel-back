import type Anthropic from '@anthropic-ai/sdk';
import type { ChatParams } from '../domain/ports/llm-client.port';
import { AnthropicClient } from '../infrastructure/llm/anthropic.client';
import {
  ANASTASIA_GESTAO_SYSTEM,
  ELENA_INTERNA_SYSTEM,
  ELENA_LEMBRETE_EXTRA,
} from './personas';
import { CompromissosService } from '../../compromissos/application/compromissos.service';

/**
 * ===========================================================================
 * A FRONTEIRA ENTRE AGENDA E LEMBRETE — 08/12/2026.
 *
 * A casa agora tem as duas coisas, e elas se parecem na frase de quem pede:
 * "me lembra de ligar para a Rosangela amanha" e "marca um telefonema com a
 * Rosangela amanha" sao a MESMA frase com dois verbos.
 *
 * A regra decide pelo CONTEUDO, e nao pelo verbo:
 *
 *   tem com quem do trabalho (cliente, lead, fornecedor), ou e evento de
 *   trabalho (feira, entrega)? -> COMPROMISSO, entra na agenda, a gerente ve.
 *   nao tem?                    -> LEMBRETE, toca uma vez, e so dela.
 *
 * O VERBO NAO DECIDE porque ela nao fala em modelo de dados: ela diz "me
 * lembra da visita na Safira" e isso e compromisso, e diz "marca o dentista
 * das 14h" e isso e lembrete.
 *
 * ESTE ARQUIVO PROVA O QUE O CODIGO PODE PROVAR: que a regra esta escrita nos
 * dois lugares que o modelo le (a persona, antes de comecar; a descricao da
 * ferramenta, na hora de escolher), e que as ferramentas novas se comportam.
 * Se o modelo acerta a escolha e outra coisa — isso se mede conversando.
 * ===========================================================================
 */
describe('a fronteira entre agenda e lembrete', () => {
  describe('o que esta escrito para o modelo', () => {
    let cliente: AnthropicClient;
    let create: jest.Mock;

    const responde = () => ({
      content: [{ type: 'text', text: 'ok' }],
      usage: { output_tokens: 5 },
      stop_reason: 'end_turn',
    });

    const comAsFerramentas = (): Partial<ChatParams> =>
      ({
        agendarContato: jest.fn(),
        consultarAgenda: jest.fn(),
        remarcarCompromisso: jest.fn(),
        cancelarCompromisso: jest.fn(),
        consultarMeusLeads: jest.fn(),
        gestaoAgendar: jest.fn(),
        // A leitura da agenda das vendedoras: declarada so com recorte
        // conhecido — ver `gestaoAgendaDisponivel`.
        gestaoAgenda: jest.fn(),
        gestaoAgendaDisponivel: true,
      }) as unknown as Partial<ChatParams>;

    const base = (extra: Partial<ChatParams> = {}): ChatParams =>
      ({
        model: 'claude-sonnet-5',
        maxTokens: 2048,
        system: 'voce e a Helena',
        mensagens: [{ role: 'user', content: 'marca a Rosangela amanha' }],
        ...extra,
      }) as unknown as ChatParams;

    async function tools(): Promise<Anthropic.Tool[]> {
      create.mockResolvedValue(responde());
      await cliente.chatComFerramentas(base(comAsFerramentas()));
      return create.mock.calls[0][0].tools as Anthropic.Tool[];
    }

    const achar = async (nome: string) => {
      const t = (await tools()).find((x) => x.name === nome);
      expect(t).toBeDefined();
      return t!;
    };

    beforeEach(() => {
      create = jest.fn();
      cliente = new AnthropicClient({
        get: (chave: string) =>
          chave === 'ANTHROPIC_API_KEY' ? 'chave-de-teste' : undefined,
      } as never);
      (cliente as unknown as { client: unknown }).client = {
        messages: { create },
      };
    });

    it('a persona diz quem vê o quê: compromisso a gerente vê, lembrete não', () => {
      for (const texto of [ELENA_LEMBRETE_EXTRA, ANASTASIA_GESTAO_SYSTEM]) {
        expect(texto).toContain('COMPROMISSO');
        // A consequencia dita, e nao so a palavra: e o que faz a pessoa
        // escolher de propósito.
        expect(texto.toLowerCase()).toContain('gerente de vendas vê');
        expect(texto.toLowerCase()).toContain('só dela');
      }
    });

    /**
     * A FRASE DE COLAR VARIOS ESTAVA DIZENDO "AGENDA" DENTRO DO BLOCO DE
     * LEMBRETE, logo acima do paragrafo que define agenda como a OUTRA
     * gaveta. Lido ao pe da letra, mandava guardar lembrete para cada item
     * de uma agenda de trabalho colada — invisivel para a gerente e sem
     * cobranca, que e o oposto do que a pessoa queria.
     */
    it('a instrução de colar vários fala de LEMBRETES, não de agenda', () => {
      expect(ELENA_LEMBRETE_EXTRA).not.toContain(
        'Se ela colar uma agenda com vários compromissos',
      );
      expect(ELENA_LEMBRETE_EXTRA).toContain('UM PARA CADA');
    });

    /**
     * O DENTISTA VAI PARA LEMBRETE, E A VISITA VAI PARA COMPROMISSO.
     *
     * Os dois exemplos escritos, porque regra abstrata sem caso concreto e o
     * que o modelo interpreta do jeito dele.
     */
    it('o dentista vai para lembrete, e a visita vai para compromisso', () => {
      for (const texto of [ELENA_LEMBRETE_EXTRA, ANASTASIA_GESTAO_SYSTEM]) {
        // O caso concreto escrito, nos dois canais: regra abstrata sem exemplo
        // e o que o modelo interpreta do jeito dele.
        expect(texto.toLowerCase()).toContain('dentista');
      }
      // O fornecedor e so da Helena: a ferramenta da gestao trabalha com
      // cliente cadastrado, porque e ela que resolve carteira e transferencia.
      expect(ELENA_LEMBRETE_EXTRA.toLowerCase()).toContain('fornecedor');
    });

    /**
     * ====================================================================
     * A PROIBICAO TEM DE SAIR DE ONDE ELA FOI ESCRITA.
     *
     * O `ELENA_INTERNA_SYSTEM` e o prompt de sistema do canal da vendedora,
     * e entra ANTES dos blocos extras. Enquanto ele mandava recusar lead
     * ("Nunca ofereca marcar contato com um lead"), o `ELENA_LEMBRETE_EXTRA`,
     * mais abaixo no mesmo prompt, dizia o contrario — e a instrucao mais
     * enfatica e a que vem primeiro ganhava. A vendedora ouviria exatamente
     * a recusa que esta obra existe para apagar.
     *
     * Este teste cobre o prompt INTEIRO, e nao so o pedaco novo: foi assim
     * que a contradicao passou verde na primeira volta.
     * ====================================================================
     */
    it('o prompt do canal dela NÃO manda mais recusar lead', () => {
      expect(ELENA_INTERNA_SYSTEM).not.toContain(
        'Nunca ofereça marcar contato com um lead',
      );
      expect(ELENA_INTERNA_SYSTEM).not.toContain(
        'nunca chame a ferramenta de agendar com um nome que veio da lista de leads',
      );
      // E diz o que DA: o lead e o fornecedor entram na agenda dela.
      const texto = ELENA_INTERNA_SYSTEM.toLowerCase();
      expect(texto).toContain('lead');
      expect(texto).toContain('fornecedor');
    });

    it('a descrição de agendar_contato não exige mais cliente', async () => {
      const tool = await achar('agendar_contato');
      const schema = tool.input_schema as {
        properties: Record<string, unknown>;
        required: string[];
      };

      expect(schema.required).not.toContain('cliente');
      expect(schema.required).toContain('tipo');
      expect(schema.required).toContain('quandoIso');
      // Os campos novos existem para o modelo preencher.
      expect(Object.keys(schema.properties)).toEqual(
        expect.arrayContaining(['tipo', 'comQuem', 'assunto', 'lugar']),
      );
    });

    it('a descrição não manda mais recusar nome vindo de meus_leads', async () => {
      const agendar = await achar('agendar_contato');
      const leads = await achar('meus_leads');

      for (const d of [agendar.description ?? '', leads.description ?? '']) {
        expect(d).not.toContain('LEAD NAO PODE SER AGENDADO');
        expect(d).not.toContain('nao tem cadastro de cliente e a chamada vai falhar');
      }
      // E a descricao conta o que ela FAZ agora.
      expect(agendar.description).toContain('fornecedor');
    });

    /**
     * A FERRAMENTA DA GESTAO GANHA OS MESMOS CAMPOS, E CONTINUA DE CLIENTE.
     *
     * Ela e a unica que decide CARTEIRA — marcar ocasional ou transferir o
     * cliente para sempre. Lead e fornecedor nao tem carteira, entao abrir
     * esta ferramenta a eles seria inventar uma pergunta que nao existe.
     * Quem marca lead e fornecedor e a propria vendedora, pela Helena.
     *
     * O que SAI e a razao falsa: "lead nao tem cadastro de cliente e a
     * chamada vai falhar" deixou de ser verdade quando o compromisso passou
     * a ser dela.
     */
    it('agendar_para_vendedora ganha tipo, assunto e lugar — e segue de cliente', async () => {
      const tool = await achar('agendar_para_vendedora');
      const schema = tool.input_schema as {
        properties: Record<string, unknown>;
        required: string[];
      };

      expect(Object.keys(schema.properties)).toEqual(
        expect.arrayContaining(['tipo', 'assunto', 'lugar']),
      );
      expect(schema.required).toContain('cliente');
      expect(tool.description).not.toContain(
        'lead nao tem cadastro de cliente e a chamada vai falhar',
      );
      // E diz a razao verdadeira: e esta ferramenta que decide carteira.
      expect(tool.description).toContain('carteira');
    });

    /**
     * ====================================================================
     * O ENDERECO DO FORNECEDOR NAO EXISTE NA BASE — medido em 09/12/2026.
     *
     * O desenho dizia que "os 125 fornecedores TEM endereco completo", e a
     * descricao mandava o modelo OMITIR o lugar porque "o endereco do
     * cadastro entra sozinho". Medido na base: 125 fornecedores, 125 ativos,
     * e ZERO com logradouro, bairro, cidade, estado ou cep. Nada preenche
     * esses campos — nem a integracao do ERP.
     *
     * Resultado: "agenda uma visita na Safira quinta" virava uma visita SEM
     * LUGAR, e a agente estava instruida a nao perguntar onde.
     *
     * O codigo que monta o endereco fica: no dia em que o cadastro for
     * preenchido, ele volta a servir. O que muda e a instrucao.
     * ====================================================================
     */
    it('a descrição não promete o endereço do cadastro, e manda perguntar onde', async () => {
      const tool = await achar('agendar_contato');
      const lugar = (
        tool.input_schema as {
          properties: { lugar: { description: string } };
        }
      ).properties.lugar.description;

      expect(lugar).not.toContain('entra sozinho');
      // E diz o que fazer quando ela nao disse: perguntar, nao adivinhar.
      expect(lugar.toLowerCase()).toContain('pergunte');
      expect(lugar.toUpperCase()).toContain('VISITA');
    });

    /**
     * A DESCRICAO DO `consultar_agenda` FICOU NA VERSAO ANTIGA: "devolve com
     * quem ela combinou de falar e a que horas". Hoje a agenda devolve tipo,
     * lugar e assunto, e enquadra-la como sendo so sobre FALAR com gente faz
     * o modelo nao repassar a visita nem a feira que estao na lista.
     */
    it('a descrição de consultar_agenda conta o que a agenda devolve hoje', async () => {
      const tool = await achar('consultar_agenda');
      const d = (tool.description ?? "").toLowerCase();

      expect(d).not.toContain('com quem ela combinou de falar e a que horas');
      expect(d).toContain('visita');
      expect(d).toContain('lugar');
      expect(d).toContain('assunto');
    });

    /**
     * ====================================================================
     * A AGENDA DE QUEM NAO VENDE — 10/12/2026.
     *
     * A persona da Anastasia dizia, numa linha so, que compromisso e
     * "contato de uma vendedora com um cliente". Isso era verdade enquanto
     * o unico lugar que escrevia na tabela era o canal da Helena. Desde
     * hoje quem tem login e nao vende tem agenda — e a frase velha mandaria
     * a Anastasia recusar a reuniao com o contador, ou pior: marcar na
     * agenda de uma vendedora qualquer.
     *
     * OS TESTES COBREM O PROMPT INTEIRO, e nao o bloco novo: foi assim que
     * a contradicao de 08/12 passou verde na primeira volta.
     * ====================================================================
     */
    it('a persona da gestão diz que a agenda também pode ser DELA', () => {
      const texto = ANASTASIA_GESTAO_SYSTEM.toLowerCase();

      // A gaveta propria, dita com o caso concreto: reuniao que nao tem
      // vendedora nenhuma no meio.
      expect(texto).toContain('a sua agenda');
      expect(texto).toContain('contador');
      expect(texto).toContain('fornecedor');
    });

    it('a persona NÃO diz mais que compromisso é sempre da vendedora', () => {
      expect(ANASTASIA_GESTAO_SYSTEM).not.toContain(
        'Marcar contato de uma vendedora com um cliente é COMPROMISSO: entra na agenda dela, e a gerente de vendas vê. Pedir para ser avisada de algo numa hora é LEMBRETE',
      );
      // E o paragrafo do aviso tambem nao fala mais de "marcar um contato"
      // como se houvesse um so: ha dois, e o aviso e do da vendedora.
      expect(ANASTASIA_GESTAO_SYSTEM).not.toContain(
        'Quando você marca um contato, a vendedora recebe na hora um aviso',
      );
    });

    /*
     * OS DOIS CASOS ESCRITOS, lado a lado: regra abstrata sem caso concreto
     * e o que o modelo interpreta do jeito dele — a licao de 08/12.
     */
    it('a persona separa a agenda dela da agenda da vendedora, com os dois casos escritos', () => {
      const texto = ANASTASIA_GESTAO_SYSTEM;

      expect(texto).toContain('agendar_contato');
      expect(texto).toContain('agendar_para_vendedora');
      expect(texto).toContain('consultar_agenda');
      expect(texto).toContain('agenda_de_vendedora');
      // A frase que decide: a reuniao com o contador e a dela; a cliente com
      // a vendedora e a da vendedora.
      expect(texto.toLowerCase()).toContain('reunião com o contador');
      // E a trava da escrita, dita: ninguem marca na agenda de outra pessoa,
      // fora o caminho que a gestao sempre teve para as vendedoras.
      expect(texto.toLowerCase()).toContain('ninguém marca na sua');
    });

    /**
     * ====================================================================
     * CLIENTE E SEMPRE A AGENDA DA VENDEDORA — achado da revisao de 10/12.
     *
     * A prosa compartilhada diz "tem cliente, lead ou fornecedor? e
     * COMPROMISSO: use agendar_contato", e ela esta certa no canal da
     * Helena — lá a vendedora marca com a cliente dela. No canal da gestao
     * ela estava mandando a gestora pôr a cliente na agenda DELA: sem
     * `vendedoraCodigoErp` o nome nao resolve em cliente nenhuma, vira
     * TEXTO, a vendedora NAO e avisada, nao ha atendimento e a gerente nao
     * ve — e a agente ainda responde "Marcado, te lembro perto da hora".
     *
     * Nada quebra, nada loga: e a familia de defeito em que a agente afirma
     * com confianca uma coisa falsa. Entao a excecao e dita NO BLOCO DO
     * CANAL, que e onde mora o "de quem e a agenda".
     * ====================================================================
     */
    it('com cliente, a persona da gestão manda para a agenda da vendedora', () => {
      const texto = ANASTASIA_GESTAO_SYSTEM;

      expect(texto.toLowerCase()).toContain(
        'com cliente é sempre a agenda da vendedora',
      );
      // E O CASO CONCRETO DE VOLTA: esta frase era o exemplo escrito da
      // linha que saiu em 10/12, e nada a substituiu. Regra sem caso e o
      // que o modelo interpreta do jeito dele.
      expect(texto).toContain(
        '"marca a Camila com a cliente Luana amanhã às 15h"',
      );
    });

    /*
     * A TERCEIRA FRASE QUE O PLANO MANDOU REESCREVER e tinha ficado: desde
     * 10/12 ha DUAS ferramentas de marcar contato neste canal, e "a SUA
     * ferramenta de marcar contato" descrevia uma delas como se fosse a
     * unica — o que manda a agente recusar a visita ao fornecedor, ou
     * chamar a da vendedora para ela.
     */
    it('a persona chama a ferramenta da vendedora pelo nome, e não de "a SUA"', () => {
      expect(ANASTASIA_GESTAO_SYSTEM).not.toContain(
        'A SUA ferramenta de marcar contato trabalha com cliente cadastrado',
      );
      expect(ANASTASIA_GESTAO_SYSTEM).toContain(
        '"agendar_para_vendedora" trabalha com cliente cadastrado',
      );
    });

    /*
     * QUEM VE A AGENDA DELA: ninguem. A prosa compartilhada diz que a
     * gerente de vendas ve, e isso vale para a agenda DAS VENDEDORAS — o
     * INNER join com `vendedoras` e o que mantem a dela fora. Sem a
     * ressalva escrita, "quem ve o que eu marco aqui?" tem resposta errada.
     */
    it('a persona diz que a agenda dela não aparece para ninguém', () => {
      const texto = ANASTASIA_GESTAO_SYSTEM.toLowerCase();

      expect(texto).toContain('não aparece para ninguém');
      expect(texto).toContain('vê a agenda das vendedoras');
    });

    it('consultar_agenda e agenda_de_vendedora dizem de quem é cada uma', async () => {
      const minha = await achar('consultar_agenda');
      const daEquipe = await achar('agenda_de_vendedora');

      expect(minha.description).toContain('de quem esta falando com voce');
      // A FRASE QUE FICOU FALSA: no canal da gestao — e no da gerente de
      // vendas — a agenda de outra pessoa SAI, por `agenda_de_vendedora`.
      // Mandar recusar seria a agente negando o que ela mesma tem na caixa.
      expect(minha.description).not.toContain(
        'diga que voce so enxerga a dela',
      );
      expect(minha.description).toContain('agenda_de_vendedora');
      // A METADE QUE FALTAVA: so o nome da ferramenta nao distingue. Sem
      // esta frase, "e a minha agenda amanha?" cai na da equipe, e a agente
      // devolve o compromisso de outras pessoas como se fosse o dela — e o
      // dela nem esta lá (o INNER join com `vendedoras` o exclui).
      expect(daEquipe.description).toContain('NAO e a sua agenda');
      expect(daEquipe.description).toContain('consultar_agenda');
    });

    /**
     * ====================================================================
     * A GESTAO DESMARCA NA AGENDA DA VENDEDORA — 10/12/2026.
     *
     * Ele marcou um telefonema para a Camila pelo canal da gestao, pediu
     * para cancelar, e ouviu "por aqui eu so marco". A agente estava
     * CERTA — nao havia caminho —, e o compromisso ficou na agenda de
     * outra pessoa para tocar no dia seguinte.
     *
     * Agora as duas ferramentas alcancam a agenda das vendedoras que ela
     * enxerga, e isso tem de estar escrito nos DOIS lugares que o modelo
     * le: a descricao, na hora de escolher, e a persona, antes de comecar.
     * Sem a persona ela continua recusando com confianca.
     * ====================================================================
     */
    it('remarcar e cancelar dizem que alcançam a agenda das vendedoras', async () => {
      for (const nome of ['remarcar_compromisso', 'cancelar_compromisso']) {
        const tool = await achar(nome);

        // A caixa alta e o estilo de enfase das descricoes: o que importa
        // e a frase estar la.
        expect(tool.description?.toLowerCase()).toContain(
          'agenda das vendedoras',
        );
      }
    });

    it('a persona da gestão diz que ela desmarca na agenda da vendedora', () => {
      const texto = ANASTASIA_GESTAO_SYSTEM.toLowerCase();

      expect(texto).toContain('alcançam a sua agenda e a das vendedoras');
      // A RECUSA QUE ELE OUVIU, proibida por escrito.
      expect(texto).toContain('nunca diga que não consegue cancelar');
      // E o aviso: ela recebeu quando foi marcado, e precisa saber que saiu.
      expect(texto).toContain('a vendedora é avisada');
    });
    it('remarcar e cancelar compromisso são declaradas quando há handler', async () => {
      const nomes = (await tools()).map((t) => t.name);

      expect(nomes).toContain('remarcar_compromisso');
      expect(nomes).toContain('cancelar_compromisso');
    });
  });

  describe('remarcar e cancelar', () => {
    const AGORA = new Date('2026-12-09T10:00:00-03:00');
    const dono = { tipo: 'VENDEDORA' as const, id: 'vd-1' };

    const linha = (parcial: Record<string, unknown> = {}) => ({
      id: 'k1',
      tipo: 'VISITA',
      quando: new Date('2026-12-09T15:00:00-03:00'),
      comQuem: { tipo: 'CLIENTE', id: 'c-1', nome: 'Rosangela Lima' },
      assunto: null,
      lugar: null,
      estado: 'MARCADO',
      ocasiao: null,
      atendimentoId: null,
      ...parcial,
    });

    let repo: {
      listarDoDono: jest.Mock;
      remarcar: jest.Mock;
      cancelar: jest.Mock;
      marcar: jest.Mock;
    };
    let atendimentos: {
      reagendar: jest.Mock;
      ultimaInteracao: jest.Mock;
      atualizarStatusInteracao: jest.Mock;
    };
    let servico: CompromissosService;

    beforeEach(() => {
      repo = {
        listarDoDono: jest.fn().mockResolvedValue([linha()]),
        remarcar: jest.fn().mockResolvedValue(true),
        cancelar: jest.fn().mockResolvedValue(true),
        marcar: jest.fn(),
      };
      atendimentos = {
        reagendar: jest.fn().mockResolvedValue(undefined),
        ultimaInteracao: jest
          .fn()
          .mockResolvedValue({ id: 'i-1', status: 'PENDENTE' }),
        atualizarStatusInteracao: jest.fn().mockResolvedValue(undefined),
      };
      servico = new CompromissosService(repo as never, atendimentos as never);
    });

    /**
     * REMARCAR MOVE, e nao cria um segundo. E a mesma regra do `reagendar` das
     * interacoes: duas linhas para o mesmo compromisso fariam a agenda da
     * gerente mostrar as duas, e ninguem saberia qual vale.
     */
    it('remarcar MOVE o compromisso, e não cria um segundo', async () => {
      const r = await servico
        .handlers(dono, AGORA)
        .remarcarCompromisso({ qual: 'Rosangela', quandoIso: '2026-12-10T16:00:00-03:00' });

      expect(repo.remarcar).toHaveBeenCalledTimes(1);
      expect(repo.remarcar.mock.calls[0][0]).toBe('k1');
      expect(repo.remarcar.mock.calls[0][1]).toEqual(dono);
      expect(repo.marcar).not.toHaveBeenCalled();
      expect(r.mensagem).toContain('Remarcado');
    });

    /**
     * O TOQUE ANDA COM O COMPROMISSO. Remarcar sem mover o `notificar_em`
     * deixaria o aviso na hora velha — e ela receberia "lembrando da sua
     * visita" quinze minutos antes de um horario que nao existe mais.
     */
    it('remarcar leva o toque junto', async () => {
      await servico
        .handlers(dono, AGORA)
        .remarcarCompromisso({ qual: '1', quandoIso: '2026-12-10T16:00:00-03:00' });

      const [, , quando, notificarEm] = repo.remarcar.mock.calls[0];
      expect(notificarEm).not.toBeNull();
      expect(quando.getTime() - notificarEm.getTime()).toBe(15 * 60_000);
    });

    it('horário no passado não remarca, e a frase não pergunta a hora de novo', async () => {
      const r = await servico
        .handlers(dono, AGORA)
        .remarcarCompromisso({ qual: '1', quandoIso: '2020-01-01T10:00:00-03:00' });

      expect(repo.remarcar).not.toHaveBeenCalled();
      expect(r.mensagem).toContain('já passou');
    });

    it('remarcar e cancelar compromisso devolvem a lista quando mais de um casa', async () => {
      repo.listarDoDono.mockResolvedValue([
        linha({ id: 'k1', comQuem: { tipo: 'CLIENTE', id: 'c-1', nome: 'Rosangela Lima' } }),
        linha({ id: 'k2', comQuem: { tipo: 'CLIENTE', id: 'c-2', nome: 'Rosangela Souza' } }),
      ]);

      const remarcou = await servico
        .handlers(dono, AGORA)
        .remarcarCompromisso({ qual: 'Rosangela', quandoIso: '2026-12-10T16:00:00-03:00' });
      const cancelou = await servico
        .handlers(dono, AGORA)
        .cancelarCompromisso({ qual: 'Rosangela' });

      expect(repo.remarcar).not.toHaveBeenCalled();
      expect(repo.cancelar).not.toHaveBeenCalled();
      for (const m of [remarcou.mensagem, cancelou.mensagem]) {
        expect(m).toContain('Rosangela Lima');
        expect(m).toContain('Rosangela Souza');
        expect(m).toContain('1.');
        expect(m).toContain('2.');
      }
    });

    /**
     * =====================================================================
     * O COMPROMISSO DE CLIENTE DELEGA AO ATENDIMENTO, e o lembrete que ela
     * RECEBE e interacao de la. Mover so a linha da agenda deixaria o aviso
     * velho vivo: ela avisada na hora errada por um compromisso que o painel
     * mostra certo.
     * =====================================================================
     */
    /**
     * ====================================================================
     * A COBRANCA TEM UM DONO SO DE REGRA, E ELA ESTAVA EM DOIS LUGARES.
     *
     * O `marcar` so cobra onde ha a quem perguntar como foi: CLIENTE, LEAD
     * ou FORNECEDOR. O `remarcar` usava outro critario ("qualquer coisa que
     * nao seja NINGUEM"), entao "visita no contador quinta 10h" nascia sem
     * cobranca e GANHAVA uma ao ser adiada: ela recebia um "como foi?" que a
     * casa decidiu nao mandar.
     * ====================================================================
     */
    it('remarcar não inventa cobrança para nome sem cadastro', async () => {
      repo.listarDoDono.mockResolvedValue([
        linha({ comQuem: { tipo: 'TEXTO', nome: 'o contador' } }),
      ]);

      await servico
        .handlers(dono, AGORA)
        .remarcarCompromisso({ qual: '1', quandoIso: '2026-12-10T16:00:00-03:00' });

      expect(repo.remarcar.mock.calls[0][4]).toBeNull();
    });

    /* E com FORNECEDOR continua havendo a quem perguntar. */
    it('remarcar mantém a cobrança de quem tem com quem', async () => {
      repo.listarDoDono.mockResolvedValue([
        linha({
          comQuem: { tipo: 'FORNECEDOR', id: 'f-1', nome: 'Safira', lugar: null },
        }),
      ]);

      await servico
        .handlers(dono, AGORA)
        .remarcarCompromisso({ qual: '1', quandoIso: '2026-12-10T16:00:00-03:00' });

      expect(repo.remarcar.mock.calls[0][4]).not.toBeNull();
    });

    it('remarcar um compromisso de cliente move também o aviso do atendimento', async () => {
      repo.listarDoDono.mockResolvedValue([linha({ atendimentoId: 'at-1' })]);

      await servico
        .handlers(dono, AGORA)
        .remarcarCompromisso({ qual: '1', quandoIso: '2026-12-10T16:00:00-03:00' });

      const tipos = atendimentos.reagendar.mock.calls.map((c) => c[1]);
      expect(tipos).toEqual(['LEMBRETE', 'COBRANCA']);
      // E O TOQUE E A COBRANCA PROPRIOS CONTINUAM NULOS: os dois avisos são
      // os do atendimento, e gravá-los aqui também mandaria cada mensagem
      // duas vezes no mesmo minuto.
      expect(repo.remarcar.mock.calls[0][3]).toBeNull();
      expect(repo.remarcar.mock.calls[0][4]).toBeNull();
    });

    /**
     * Sem isto ela receberia "lembrando do seu contato com a Rosangela" quinze
     * minutos antes de um compromisso que ela mesma cancelou.
     */
    it('cancelar expira o aviso do atendimento', async () => {
      repo.listarDoDono.mockResolvedValue([linha({ atendimentoId: 'at-1' })]);

      await servico.handlers(dono, AGORA).cancelarCompromisso({ qual: '1' });

      expect(atendimentos.atualizarStatusInteracao).toHaveBeenCalledWith(
        'i-1',
        'EXPIRADA',
      );
    });

    it('compromisso sem atendimento não mexe em interação nenhuma', async () => {
      await servico.handlers(dono, AGORA).cancelarCompromisso({ qual: '1' });

      expect(atendimentos.ultimaInteracao).not.toHaveBeenCalled();
      expect(atendimentos.atualizarStatusInteracao).not.toHaveBeenCalled();
    });

    it('cancelar aponta pela POSIÇÃO também', async () => {
      const r = await servico.handlers(dono, AGORA).cancelarCompromisso({ qual: '1' });

      expect(repo.cancelar).toHaveBeenCalledWith('k1', dono);
      expect(r.mensagem).toContain('Cancelado');
    });

    it('nada marcado não é "não achei" — diz que a agenda está vazia', async () => {
      repo.listarDoDono.mockResolvedValue([]);

      const r = await servico.handlers(dono, AGORA).cancelarCompromisso({ qual: 'Rosangela' });

      expect(repo.cancelar).not.toHaveBeenCalled();
      expect(r.mensagem.toLowerCase()).toContain('nada marcado');
    });

    /**
     * A JANELA DA BUSCA COMECA AGORA: remarcar o que ja passou nao e remarcar,
     * e marcar outro sem dizer. O que passou nao entra na resolucao.
     */
    it('a busca olha so o que ainda vem', async () => {
      await servico.handlers(dono, AGORA).cancelarCompromisso({ qual: '1' });

      const [, de] = repo.listarDoDono.mock.calls[0];
      expect(de).toEqual(AGORA);
    });
  });
});
