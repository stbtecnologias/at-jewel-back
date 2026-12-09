import { FerramentasGestaoService } from './ferramentas-gestao.service';
import { FerramentasVendedoraService } from './ferramentas-vendedora.service';
import type { Lead } from '../../leads/domain/ports/repositories/lead-repository.port';
import {
  chegadaLegivel,
  linhaDoLead,
} from '../../leads/application/leads-em-lista';

/**
 * A Conexa nestes testes nunca tem a foto — e o caso comum: das 320 joias
 * com saldo, 55 tem foto. Quem testa roteamento nao testa imagem.
 */
const SEM_FOTOS = {
  buscar: async () => ({ fotos: [], tinhamUrl: 0, cortadas: 0 }),
} as never;

/**
 * A LEITURA DE LEAD PELAS DUAS AGENTES — 21/09/2026.
 *
 * ==========================================================================
 * O QUE ESTE ARQUIVO PROTEGE.
 *
 * 1. A VENDEDORA SO ALCANCA O QUE FOI ENCAMINHADO PARA ELA. Decisao do Lucas:
 *    "a vendedora recebe apenas o que foi encaminhado para ela". Como no resto
 *    do canal, isso e ausencia de caminho — a ferramenta nao tem parametro de
 *    pessoa, e o codigo dela vai no filtro.
 *
 * 2. SEM CODIGO NAO E "SEM LEAD". Vendedora sem `codigo_erp` (existe migracao
 *    so para isso) nao tem como ser filtrada. Devolver lista vazia faria a
 *    agente dizer "voce nao tem lead nenhum", que e mentira.
 *
 * 3. O TELEFONE VAI NOS DOIS CANAIS. Sem ele a vendedora nao alcanca o lead, e
 *    a gestao pediu para ver tudo.
 * ==========================================================================
 */

function lead(nome: string, parcial: Partial<Lead> = {}): Lead {
  return {
    id: 'l-' + nome,
    nome,
    apelido: null,
    whatsapp: '5585984901180',
    origemContato: 'instagram',
    ocasiao: 'NOIVADO',
    produtosDesejados: 'anel de noivado classico',
    resumoTriagem: 'resumo longo que NAO entra na lista',
    vendedoraSugeridaCodigo: null,
    estado: 'EM_ATENDIMENTO',
    estadoAtualizadoEm: new Date(),
    clienteId: null,
    vinculadoEm: null,
    direcionadoGestaoEm: new Date(),
    vendedoraAprovadaCodigo: 'SEED-VD01',
    direcionadoVendedoraEm: new Date(),
    fechadoEm: new Date(),
    statusVendedora: null,
    statusVendedoraEm: null,
    observacaoVendedora: null,
    criadoEm: new Date(),
    ...parcial,
  };
}

describe('os leads da vendedora (Elena)', () => {
  let leads: { listarPorVendedora: jest.Mock };
  let agendar: { execute: jest.Mock };
  let statusLead: { execute: jest.Mock };
  let servico: FerramentasVendedoraService;

  beforeEach(() => {
    leads = { listarPorVendedora: jest.fn().mockResolvedValue([]) };
    agendar = { execute: jest.fn() };
    statusLead = {
      execute: jest.fn().mockResolvedValue({
        status: 'ATUALIZADO',
        lead: lead('Aslan'),
        vinculo: 'NAO_SE_APLICA',
      }),
    };
    servico = new FerramentasVendedoraService(
      { execute: jest.fn() } as never,
      { vendas: jest.fn(), metas: jest.fn() } as never,
      { execute: jest.fn() } as never,
      { semComprar: jest.fn(), maioresCompradores: jest.fn() } as never,
      agendar as never,
      { execute: jest.fn() } as never,
      { resumo: jest.fn() } as never,
      leads as never,
      statusLead as never,
      // A consulta de vendas (13/10) nao e exercitada aqui — entra no duble
      // porque o construtor a exige.
      { pecasPorFaixa: jest.fn() } as never,
      // RF36/RF37: guarda a tabela para virar arquivo. Mudo nestes testes.
      { guardar: jest.fn(), pegar: jest.fn() } as never,
      // RF38: o dossie da estrategia. Mudo aqui.
      { montar: jest.fn().mockResolvedValue('dossie') } as never,
      // A agenda: remarcar e cancelar compromisso.
      { handlers: () => ({}) } as never,
    );
  });

  const montar = (codigoErp: string | null = 'SEED-VD01') =>
    servico.montar({ vendedoraId: 'vd-1', codigoErp });

  it('NAO ACEITA "de quem" — a ferramenta nao tem parametro', () => {
    expect(montar().consultarMeusLeads.length).toBe(0);
  });

  it('filtra pelo codigo DELA, que veio por closure', async () => {
    leads.listarPorVendedora.mockResolvedValue([lead('Aslan')]);

    const r = await montar().consultarMeusLeads();

    expect(leads.listarPorVendedora).toHaveBeenCalledWith(
      'SEED-VD01',
      expect.any(Number),
    );
    expect(r.status).toBe('OK');
    expect(r.linhas).toHaveLength(1);
    expect(r.linhas[0]).toContain('Aslan');
    expect(r.linhas[0]).toContain('anel de noivado classico');
    expect(r.linhas[0]).toContain('para noivado');
    // O TELEFONE VAI, formatado para ela digitar no teclado.
    expect(r.linhas[0]).toContain('(85)');
    // O resumo longo da triagem NAO entra na lista.
    expect(r.linhas[0]).not.toContain('resumo longo');
  });

  /**
   * ==========================================================================
   * A LISTA E FILA, E NAO HISTORICO — migracao 60, 22/09/2026.
   *
   * O defeito que este teste trava foi visto pelo Lucas: "pq toda vez que ela
   * quiser saber os leads dela sempre vai vir uma lista enorme, pq nunca da
   * baixa, e isso?".
   *
   * Era isso: `listarPorVendedora` filtrava SO pelo codigo dela. O teto de 10
   * escondia o problema por acidente — "os 10 mais recentes" nao e "o que eu
   * preciso atender", e um lead de tres semanas que ela nunca ligou sumia da
   * lista sem ninguem notar, porque nada o distinguia de um resolvido.
   * ==========================================================================
   */
  it('a lista traz so o que ainda esta com ela', async () => {
    leads.listarPorVendedora.mockResolvedValue([lead('Aslan')]);

    await montar().consultarMeusLeads();

    // O terceiro argumento ausente = `apenasAbertos` no padrao, que e `true`.
    // Este teste morre no dia em que alguem passar `false` aqui.
    const [, , apenasAbertos] = leads.listarPorVendedora.mock.calls[0];
    expect(apenasAbertos).toBeUndefined();
  });

  it('sem codigo de vendedora, diz que NAO DA PARA SABER — nao "nao tem"', async () => {
    const r = await montar(null).consultarMeusLeads();

    expect(r.status).toBe('SEM_CODIGO');
    expect(leads.listarPorVendedora).not.toHaveBeenCalled();
  });

  /**
   * ==========================================================================
   * AGENDAR UM LEAD AGORA DA — 08/12/2026, e por isto este bloco mudou.
   *
   * A conversa que originou o bloco antigo, em 22/09:
   *
   *   Elena:  "Tem um lead sim, Lucas: Aslan ... Quer que eu já agende
   *            um contato com ele?"
   *   Lucas:  "agende para hoje as 10:30"
   *   Elena:  "Você quer que eu marque com qual cliente às 10:30?"
   *
   * A oferta nao existia em ferramenta nenhuma: o modelo a inventou, porque
   * ha uma ferramenta de agendar e um lead parece gente. E ele estava CERTO
   * em achar que dava — quem nao dava era a casa: `atendimentos.cliente_id` e
   * NOT NULL, entao o compromisso precisava de um cliente cadastrado. A
   * resposta de codigo (`E_LEAD`) existia para a agente nao PROMETER o que o
   * banco ia recusar.
   *
   * Desde que o compromisso passou a ser DELA, com quem e opcional: lead,
   * fornecedor e nome sem cadastro entram. Entao `E_LEAD` foi REMOVIDO e o
   * que estes testes travam e o novo contrato — o nome vai inteiro para quem
   * resolve, e o servico NAO procura lead por conta propria.
   *
   * Quem prova a resolucao (carteira, depois leads, depois fornecedores) e a
   * `com-quem.spec.ts`; aqui se prova a PASSAGEM e a frase de volta.
   * ==========================================================================
   */
  describe('quando pedem para agendar um LEAD', () => {
    const marcado = (nome: string) => ({
      status: 'MARCADO' as const,
      compromisso: {
        id: 'k-1',
        tipo: 'TELEFONEMA' as const,
        quando: new Date('2026-09-22T10:30:00-03:00'),
        comQuem: { tipo: 'LEAD' as const, id: 'l-1', nome },
        assunto: null,
        lugar: null,
        estado: 'MARCADO' as const,
      },
    });

    const pedido = {
      tipo: 'TELEFONEMA',
      quandoIso: '2026-09-22T10:30:00-03:00',
      comQuem: 'Aslan',
    };

    it('marca o lead, e a frase diz o nome dele', async () => {
      agendar.execute.mockResolvedValue(marcado('Aslan Ferreira'));

      const r = await montar().agendarContato(pedido);

      expect(r.status).toBe('AGENDADO');
      expect(r.mensagem).toContain('Aslan Ferreira');
      expect(r.mensagem).toContain('telefonema');
    });

    /**
     * O SERVICO NAO PROCURA O LEAD. Ele nem sabe que era um: manda o nome
     * como ela escreveu e quem resolve e o caso de uso, que olha a carteira,
     * os leads dela e os fornecedores na mesma passada. Duas buscas de lead,
     * uma aqui e uma la, divergiriam no dia em que uma mudasse.
     */
    it('passa o nome como ela escreveu, sem procurar lead por conta própria', async () => {
      agendar.execute.mockResolvedValue(marcado('Aslan Ferreira'));

      await montar().agendarContato(pedido);

      expect(leads.listarPorVendedora).not.toHaveBeenCalled();
      expect(agendar.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          comQuem: 'Aslan',
          vendedoraCodigoErp: 'SEED-VD01',
          dono: { tipo: 'VENDEDORA', id: 'vd-1' },
        }),
      );
    });

    /** Sem codigo nao ha carteira nem leads — e quem decide isso e o caso de uso. */
    it('sem código de vendedora, o nulo viaja em vez de virar recusa aqui', async () => {
      agendar.execute.mockResolvedValue(marcado('Aslan'));

      await montar(null).agendarContato(pedido);

      expect(agendar.execute).toHaveBeenCalledWith(
        expect.objectContaining({ vendedoraCodigoErp: null }),
      );
    });

    /**
     * DOIS COM O MESMO NOME NAO VIRAM ESCOLHA NOSSA — a cliente Aslan da
     * carteira e o lead Aslan sao duas pessoas, e adivinhar marcaria com a
     * errada em silencio.
     */
    it('mais de um com o nome devolve a lista, e manda perguntar', async () => {
      agendar.execute.mockResolvedValue({
        status: 'AMBIGUO',
        nomes: ['Aslan Ferreira', 'Aslan Souza'],
      });

      const r = await montar().agendarContato(pedido);

      expect(r.status).toBe('CLIENTE_AMBIGUO');
      expect(r.mensagem).toContain('Aslan Ferreira');
      expect(r.mensagem).toContain('Aslan Souza');
      expect(r.mensagem).toContain('Pergunte');
    });
  });

  /**
   * ==========================================================================
   * A BAIXA NO LEAD — migracao 60, 22/09/2026.
   *
   * Nasceu da pergunta do Lucas: "pq toda vez que ela quiser saber os leads
   * dela sempre vai vir uma lista enorme, pq nunca da baixa, e isso?".
   *
   * Esta e a PRIMEIRA ESCRITA da vendedora sobre lead, e por isso os testes
   * aqui cobrem coisa diferente dos de leitura: o que a frase de volta AFIRMA.
   * ==========================================================================
   */
  describe('dar baixa no lead', () => {
    beforeEach(() => {
      leads.listarPorVendedora.mockResolvedValue([lead('Aslan')]);
    });

    it('NAO ACEITA "de quem" — o codigo dela vai por closure', async () => {
      await montar().atualizarLead({ lead: 'Aslan', status: 'NAO_VINGOU' });

      expect(statusLead.execute).toHaveBeenCalledWith(
        expect.objectContaining({ vendedoraCodigo: 'SEED-VD01' }),
      );
    });

    it('acha o lead pelo nome e manda o id, nao o nome', async () => {
      const r = await montar().atualizarLead({
        lead: 'aslan',
        status: 'EM_CONTATO',
        observacao: 'liguei, pediu para voltar dia 10',
      });

      expect(statusLead.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          leadId: lead('Aslan').id,
          status: 'EM_CONTATO',
          observacao: 'liguei, pediu para voltar dia 10',
        }),
      );
      expect(r.status).toBe('ATUALIZADO');
      expect(r.mensagem).toContain('Anotei');
      expect(r.mensagem).toContain('em contato');
    });

    /** A BUSCA olha o historico: dar baixa por engano tem de poder ser desfeito. */
    it('procura tambem entre os ja resolvidos', async () => {
      await montar().atualizarLead({ lead: 'Aslan', status: 'NOVO' });

      expect(leads.listarPorVendedora).toHaveBeenCalledWith(
        'SEED-VD01',
        expect.any(Number),
        false,
      );
    });

    it('nome que nao e lead dela NAO escreve nada', async () => {
      const r = await montar().atualizarLead({
        lead: 'Fulana de Tal',
        status: 'NAO_VINGOU',
      });

      expect(statusLead.execute).not.toHaveBeenCalled();
      expect(r.status).toBe('NAO_ACHEI');
      expect(r.mensagem).toContain('NÃO ANOTEI');
    });

    /**
     * `NAO_E_DELA` vira a MESMA frase de nome errado. Dizer "esse e de outra
     * vendedora" ja entregaria que ele existe — a regra do canal inteiro.
     */
    it('lead de outra vendedora responde como nome errado', async () => {
      statusLead.execute.mockResolvedValue({ status: 'NAO_E_DELA' });

      const r = await montar().atualizarLead({
        lead: 'Aslan',
        status: 'NAO_VINGOU',
      });

      expect(r.status).toBe('NAO_ACHEI');
      expect(r.mensagem).not.toContain('outra');
    });

    it('sem codigo de vendedora, nao escreve e nao diz "nao tem"', async () => {
      const r = await montar(null).atualizarLead({
        lead: 'Aslan',
        status: 'NAO_VINGOU',
      });

      expect(r.status).toBe('SEM_CODIGO');
      expect(statusLead.execute).not.toHaveBeenCalled();
      expect(r.mensagem).toContain('NÃO ANOTEI');
    });

    describe('e a frase sobre o vinculo com o cadastro', () => {
      it('achou: diz que ligou', async () => {
        statusLead.execute.mockResolvedValue({
          status: 'ATUALIZADO',
          lead: lead('Aslan'),
          vinculo: 'ENCONTRADO',
        });

        const r = await montar().atualizarLead({
          lead: 'Aslan',
          status: 'VIROU_CLIENTE',
        });

        expect(r.mensagem).toContain('ficou ligado ao lead');
      });

      /**
       * O TESTE QUE IMPEDE A MENTIRA EDUCADA. Sem esta frase, a agente diria
       * "pronto, virou cliente" e a vendedora acreditaria num vinculo que nao
       * existe — ninguem descobriria, porque a coluna e invisivel para ela.
       */
      it('NAO achou: a frase diz isso, e proibe afirmar o contrario', async () => {
        statusLead.execute.mockResolvedValue({
          status: 'ATUALIZADO',
          lead: lead('Aslan'),
          vinculo: 'NAO_ENCONTRADO',
        });

        const r = await montar().atualizarLead({
          lead: 'Aslan',
          status: 'VIROU_CLIENTE',
        });

        expect(r.status).toBe('ATUALIZADO');
        expect(r.mensagem).toContain('NÃO existe cadastro');
        expect(r.mensagem).toContain('NÃO diga que já está ligado');
      });

      /** Baixa e contato nao falam de cadastro nenhum — seria ruido. */
      it('baixa comum nao menciona vinculo', async () => {
        const r = await montar().atualizarLead({
          lead: 'Aslan',
          status: 'NAO_VINGOU',
        });

        expect(r.mensagem).not.toContain('cadastro');
      });
    });
  });

  it('o total conta o que existe, e nao o que coube na mensagem', async () => {
    // O repositorio e chamado com teto+1 justamente para saber que ha mais.
    leads.listarPorVendedora.mockResolvedValue(
      Array.from({ length: 11 }, (_, i) => lead('Lead ' + i)),
    );

    const r = await montar().consultarMeusLeads();

    expect(r.linhas).toHaveLength(10);
    expect(r.total).toBe(11);
  });
});

describe('o panorama de leads da gestao (Anastasia)', () => {
  let resolverVendedora: { execute: jest.Mock };
  let leads: {
    listarPorVendedora: jest.Mock;
    listarAguardandoGestao: jest.Mock;
    panoramaDeLeads: jest.Mock;
  };
  let vendedoras: { listar: jest.Mock; buscarPorId: jest.Mock };
  let servico: FerramentasGestaoService;

  const MARINA = {
    status: 'ACHOU',
    id: 'vd-1',
    nome: 'Marina Albuquerque',
    codigoErp: 'SEED-VD01',
  };

  beforeEach(() => {
    resolverVendedora = { execute: jest.fn().mockResolvedValue(MARINA) };
    leads = {
      listarPorVendedora: jest.fn().mockResolvedValue([]),
      listarAguardandoGestao: jest.fn().mockResolvedValue([]),
      panoramaDeLeads: jest.fn().mockResolvedValue({
        porEstado: [],
        porVendedora: [],
        total: 0,
      }),
    };
    vendedoras = {
      listar: jest.fn().mockResolvedValue([
        { nome: 'Marina Albuquerque', codigoErp: 'SEED-VD01' },
      ]),
      buscarPorId: jest.fn(),
    };
    servico = new FerramentasGestaoService(
      resolverVendedora as never,
      // Metricas de atendimento (ANA-08 a 12, 29/09) — dubladas.
      { execute: jest.fn().mockResolvedValue({
        de: new Date(), ate: new Date(),
        leadsPorVendedora: [], interacoesPorVendedora: [],
        primeiraResposta: { minutos: null, amostra: 0, minimo: null, maximo: null },
        duracaoDoAtendimento: { minutos: null, amostra: 0, minimo: null, maximo: null },
        ateFecharVenda: { minutos: null, amostra: 0, minimo: null, maximo: null },
      }) } as never,
      // Rankings (ANA-14, 29/09) — dublados.
      { execute: jest.fn().mockResolvedValue({
        de: new Date(), ate: new Date(),
        respondeMaisRapido: [], fechaMaisRapido: [], maisInterage: [],
        maisConverte: [], maisLeads: [], semAmostra: [],
      }) } as never,
      // Análise de tom (ANA-15, 29/09) — dublada.
      { execute: jest.fn().mockResolvedValue({ status: 'SEM_CONVERSA' }) } as never,
      // Comparação ano a ano (29/09) — dublada.
      { porMes: jest.fn().mockResolvedValue({ rotulo: "x", cortadoNoDia: null, anos: [] }),
        porPeriodo: jest.fn().mockResolvedValue({ rotulo: "x", cortadoNoDia: null, anos: [] }) } as never,
      // Comparação com o período anterior (29/09) — dublada.
      { porRecorte: jest.fn().mockResolvedValue({ rotulo: "x", atual: { clientes: 0, vendas: 0, receita: 0, ticketMedio: 0, de: new Date(), ate: new Date() }, anterior: { clientes: 0, vendas: 0, receita: 0, ticketMedio: 0, de: new Date(), ate: new Date() }, anteriorFechado: null }),
        porDatas: jest.fn().mockResolvedValue({ rotulo: "x", atual: { clientes: 0, vendas: 0, receita: 0, ticketMedio: 0, de: new Date(), ate: new Date() }, anterior: { clientes: 0, vendas: 0, receita: 0, ticketMedio: 0, de: new Date(), ate: new Date() }, anteriorFechado: null }) } as never,
      // ConexoesService e WahaAdminClient (29/09) — dublados. O `catch`
      // do handler faz a lista sair mesmo sem WAHA, e e isso que o
      // `mockRejectedValue` exercita nos testes que nao ligam para conexao.
      { vendedoraDaSessao: (s: string) => s.replace(/^vend-/, "") } as never,
      { listarSessoes: jest.fn().mockResolvedValue([]) } as never,
      // A consulta de venda, que desde 25/09 le a MOVIMENTACAO. Dublada aqui:
      // estes testes descrevem o roteamento das ferramentas, nao o SQL.
      { itens: jest.fn().mockResolvedValue({ linhas: [] }) } as never,
      // A consulta de catalogo da GESTAO, com quantidade — dublada.
      { execute: jest.fn().mockResolvedValue([]) } as never,
      SEM_FOTOS,
      { execute: jest.fn() } as never,
      { vendas: jest.fn(), metas: jest.fn() } as never,
      { semComprar: jest.fn(), maioresCompradores: jest.fn() } as never,
      { execute: jest.fn() } as never,
      { listar: jest.fn(), detalhe: jest.fn(), resumo: jest.fn() } as never,
      { doDia: jest.fn() } as never,
      { execute: jest.fn() } as never,
      vendedoras as never,
      { buscarPorNomeParcial: jest.fn() } as never,
      leads as never,
      // O ponteiro de conversas vivas (29/09) — dublado: estes testes
      // descrevem o roteamento das ferramentas, nao a consulta.
      { entre: jest.fn().mockResolvedValue([]) } as never,
      { listar: jest.fn().mockResolvedValue([]) } as never,
      // RF36/RF37: guarda a tabela para virar arquivo. Mudo nestes testes.
      { guardar: jest.fn(), pegar: jest.fn() } as never,
      // 22/10: criar catalogo pela conversa. Mudos nestes testes.
      { execute: jest.fn() } as never,
      { texto: jest.fn() } as never,
      { execute: jest.fn() } as never,
      // RF32: as pecas da lista entrando no catalogo.
      { findByCodigoErp: jest.fn() } as never,
      { criarFoto: jest.fn() } as never,
      // RF38: o dossie da estrategia de vendas.
      { montar: jest.fn().mockResolvedValue('dossie') } as never,
      // RF47: o catalogo em PDF. Mudo nestes testes.
      { execute: jest.fn() } as never,
      // O repositorio de empresas — 26/10/2026, as vendas por filial.
      { listar: jest.fn().mockResolvedValue([]) } as never,
    );
  });

  const montar = () => servico.montar();

  // =========================================================================
  // O PANORAMA TAMBÉM É RECORTADO — 23/10/2026.
  //
  // Ele responde pela LOJA, e para a gerente de vendas isso trazia a quebra
  // por vendedora inteira: os nomes que o recorte existe para não mostrar, com
  // o número de leads ao lado.
  //
  // O furo estava escondido por uma SOMBRA: dentro do bloco que troca código
  // por nome, a lista de vendedoras se chamava `equipe` — e ali `equipe`
  // deixava de ser a equipe.
  // =========================================================================
  it('o panorama só conta os leads da equipe, e a fila sem dono', async () => {
    vendedoras.listar.mockResolvedValue([
      { id: 'v-1', nome: 'Marina Albuquerque', codigoErp: 'SEED-VD01' },
      { id: 'v-9', nome: 'Faby Lima', codigoErp: 'SEED-VD09' },
    ]);
    leads.panoramaDeLeads.mockResolvedValue({
      porEstado: [{ estado: 'NOVO', quantos: 1 }],
      porVendedora: [{ codigo: 'SEED-VD01', quantos: 3 }],
      total: 4,
    });
    leads.listarAguardandoGestao.mockResolvedValue([]);

    await servico.montar({ equipe: ['v-1'] }).gestaoPanoramaLeads({});

    // O RECORTE VAI PARA O BANCO, e não é um filtro depois: o total tem de
    // bater com as linhas que ela vê.
    expect(leads.panoramaDeLeads).toHaveBeenCalledWith(['SEED-VD01']);
  });

  it('e para a gestão continua sendo a loja inteira', async () => {
    await montar().gestaoPanoramaLeads({});

    expect(leads.panoramaDeLeads).toHaveBeenCalledWith(null);
  });

  it('vendedora de fora não vira linha, mesmo se o banco devolver', async () => {
    vendedoras.listar.mockResolvedValue([
      { id: 'v-1', nome: 'Marina Albuquerque', codigoErp: 'SEED-VD01' },
      { id: 'v-9', nome: 'Faby Lima', codigoErp: 'SEED-VD09' },
    ]);
    leads.panoramaDeLeads.mockResolvedValue({
      porEstado: [{ estado: 'NOVO', quantos: 1 }],
      porVendedora: [
        { codigo: 'SEED-VD01', quantos: 3 },
        { codigo: 'SEED-VD09', quantos: 9 },
      ],
      total: 12,
    });
    leads.listarAguardandoGestao.mockResolvedValue([]);

    const r = await servico.montar({ equipe: ['v-1'] }).gestaoPanoramaLeads({});

    expect(r.linhas.join('\n')).toContain('Marina');
    expect(r.linhas.join('\n')).not.toContain('Faby');
  });

  it('sem nome: conta os estados, mostra a fila e soma por vendedora', async () => {
    leads.panoramaDeLeads.mockResolvedValue({
      porEstado: [
        { estado: 'NOVO', quantos: 1 },
        { estado: 'EM_ATENDIMENTO', quantos: 3 },
      ],
      porVendedora: [{ codigo: 'SEED-VD01', quantos: 3 }],
      total: 4,
    });
    leads.listarAguardandoGestao.mockResolvedValue([
      lead('Aslan', { estado: 'NOVO', vendedoraAprovadaCodigo: null }),
    ]);

    const r = await montar().gestaoPanoramaLeads({});

    expect(r.status).toBe('OK');
    expect(r.linhas[0]).toContain('4 leads no total');
    // Os rotulos do funil novo (ANA-03, 29/09/2026): `NOVO` e o lead que
    // ninguem respondeu, e nao mais "esperando encaminhamento" — a triagem que
    // encaminhava foi desligada em 24/09.
    expect(r.linhas[0]).toContain('1 novo, sem resposta');
    expect(r.linhas[0]).toContain('3 em atendimento');
    // A fila vem com nome E telefone: e sobre ela que o ADM decide agora.
    expect(r.linhas[1]).toContain('Esperando encaminhamento: Aslan');
    expect(r.linhas[1]).toContain('(85)');
    // O codigo vira NOME — ninguem decide olhando "SEED-VD01".
    expect(r.linhas[2]).toBe('Marina Albuquerque: 3 leads encaminhados');
  });

  it('com nome, traz os leads dela com telefone', async () => {
    leads.listarPorVendedora.mockResolvedValue([lead('Aslan')]);

    const r = await montar().gestaoPanoramaLeads({ vendedora: 'marina' });

    expect(leads.listarPorVendedora).toHaveBeenCalledWith(
      'SEED-VD01',
      expect.any(Number),
      // A gestao le o historico inteiro — ver o teste da baixa logo abaixo.
      false,
      // O recorte de 08/10: VAZIO quando ela não pede status nem dia, e é o
      // que mantém o comportamento de antes para a pergunta geral.
      {},
    );
    expect(r.status).toBe('OK');
    expect(r.vendedora).toBe('Marina Albuquerque');
    expect(r.linhas[0]).toContain('Aslan');
    expect(r.linhas[0]).toContain('(85)');
  });

  /**
   * ==========================================================================
   * A GESTAO VE O QUE A VENDEDORA JA RESOLVEU — 22/09/2026.
   *
   * A conversa que mostrou o buraco, minutos depois de a ferramenta subir:
   *
   *   Lucas:     "os leads dele"
   *   Anastasia: "O Lucas nao tem nenhum lead encaminhado no momento."
   *   Lucas:     "ele deu baixa em algum?"
   *   Anastasia: "Os leads nao guardam esse tipo de baixa..."
   *
   * Ele tinha dado baixa num lead quinze minutos antes. A primeira resposta
   * era verdade sobre a FILA e mentira sobre a pergunta — o recorte
   * `apenasAbertos`, que nasceu para a lista DELA, tinha vazado para a
   * leitura da gestao junto com o padrao do repositorio.
   *
   * A regra que estes testes travam: a lista da VENDEDORA e uma fila (o que
   * falta fazer); a da GESTAO e prestacao de contas (o que aconteceu). Os
   * recortes sao opostos de proposito.
   * ==========================================================================
   */
  it('a gestao ve TAMBEM o que ela ja resolveu', async () => {
    leads.listarPorVendedora.mockResolvedValue([
      lead('Aslan', {
        statusVendedora: 'NAO_VINGOU',
        observacaoVendedora: '22/09 · achou caro',
      }),
    ]);

    const r = await montar().gestaoPanoramaLeads({ vendedora: 'marina' });

    // O terceiro argumento e o que separa as duas leituras.
    const [, , apenasAbertos] = leads.listarPorVendedora.mock.calls[0];
    expect(apenasAbertos).toBe(false);
    expect(r.status).toBe('OK');
    expect(r.linhas[0]).toContain('nao vingou');
    expect(r.linhas[0]).toContain('achou caro');
  });

  /** Teto silencioso mente por omissao — vale aqui como na carteira. */
  it('acima do teto, a resposta diz que ha mais', async () => {
    leads.listarPorVendedora.mockResolvedValue(
      Array.from({ length: 16 }, (_, i) => lead(`Lead ${i}`)),
    );

    const r = await montar().gestaoPanoramaLeads({ vendedora: 'marina' });

    expect(r.linhas[r.linhas.length - 1]).toContain('mais de');
  });

  it('nome ambiguo nao consulta nada', async () => {
    resolverVendedora.execute.mockResolvedValue({
      status: 'AMBIGUA',
      nomes: ['Marina Albuquerque', 'Marina Prado'],
    });

    const r = await montar().gestaoPanoramaLeads({ vendedora: 'marina' });

    expect(leads.listarPorVendedora).not.toHaveBeenCalled();
    expect(r.status).toBe('AMBIGUA');
  });

  it('fila vazia devolve lista vazia, e nao uma contagem de zeros', async () => {
    const r = await montar().gestaoPanoramaLeads({});

    expect(r).toEqual({ status: 'OK', linhas: [] });
  });

  /**
   * ========================================================================
   * POR STATUS E POR DIA — 08/10/2026, pedido do Lucas.
   *
   * *"saber quem é a vendedora, em negociação... que está apenas em Leads...
   * por status ou dia"*. O `apenasAbertos` responde "em aberto ou tudo", que
   * é a pergunta da VENDEDORA; a gestão quer nomear UM status ("quem ela não
   * encostou ainda") e um DIA.
   *
   * E o ciclo de vida já existia: a migração 60 criou `status_vendedora`
   * com `VIROU_CLIENTE`, o carimbo e um índice parcial da fila aberta —
   * nascida de uma pergunta do próprio Lucas em 22/09. O que faltava era a
   * gestão **ver**.
   * ========================================================================
   */
  describe('os recortes da gestão', () => {
    /* ESTE É O TESTE: "quem está apenas em Leads, sem ninguém ter encostado". */
    it('o status pedido viaja para o repositório', async () => {
      leads.listarPorVendedora.mockResolvedValue([lead('Aslan')]);

      await montar().gestaoPanoramaLeads({
        vendedora: 'marina',
        status: 'NOVO',
      });

      expect(leads.listarPorVendedora).toHaveBeenCalledWith(
        'SEED-VD01',
        expect.any(Number),
        false,
        { status: 'NOVO' },
      );
    });

    /**
     * OS QUATRO VALEM, inclusive os de baixa — e é a diferença em relação à
     * fila da vendedora, que esconde o resolvido. A gestão pergunta "quantos
     * viraram cliente" de propósito.
     */
    it('status de baixa também vale para a gestão', async () => {
      leads.listarPorVendedora.mockResolvedValue([lead('Aslan')]);

      await montar().gestaoPanoramaLeads({
        vendedora: 'marina',
        status: 'VIROU_CLIENTE',
      });

      expect(leads.listarPorVendedora).toHaveBeenCalledWith(
        'SEED-VD01',
        expect.any(Number),
        false,
        { status: 'VIROU_CLIENTE' },
      );
    });

    /**
     * VALOR INVENTADO VIRA SEM RECORTE, nunca filtro por valor inexistente —
     * a mesma regra da etapa do funil e do `categoriaDaBusca`. Filtrar por
     * "ABERTO" devolveria vazio, indistinguível de "ela não tem lead nenhum".
     */
    it('status inventado é ignorado', async () => {
      leads.listarPorVendedora.mockResolvedValue([lead('Aslan')]);

      await montar().gestaoPanoramaLeads({
        vendedora: 'marina',
        status: 'ABERTO',
      });

      expect(leads.listarPorVendedora).toHaveBeenCalledWith(
        'SEED-VD01',
        expect.any(Number),
        false,
        {},
      );
    });

    /** O dia filtra QUANDO O LEAD ENTROU — "fica o registro de quando entrou". */
    it('o dia vira a janela inteira', async () => {
      leads.listarPorVendedora.mockResolvedValue([lead('Aslan')]);

      await montar().gestaoPanoramaLeads({
        vendedora: 'marina',
        dia: '2026-10-08',
      });

      const recorte = leads.listarPorVendedora.mock.calls[0][3] as {
        de: Date;
        ate: Date;
      };
      expect(recorte.de.getHours()).toBe(0);
      expect(recorte.ate.getHours()).toBe(23);
      expect(recorte.de.getDate()).toBe(recorte.ate.getDate());
    });

    it('dia impossível é ignorado, e não inventa janela', async () => {
      leads.listarPorVendedora.mockResolvedValue([lead('Aslan')]);

      await montar().gestaoPanoramaLeads({
        vendedora: 'marina',
        dia: '2026-02-31',
      });

      expect(leads.listarPorVendedora).toHaveBeenCalledWith(
        'SEED-VD01',
        expect.any(Number),
        false,
        {},
      );
    });
  });
});

/**
 * A LINHA DO LEAD — e a frase que disse "hoje" sobre ontem.
 *
 * ==========================================================================
 * 22/09/2026, 09:55. A Elena respondeu:
 *
 *   "Tem um lead sim, Lucas: Aslan — anel de noivado clássico, para noivado
 *    — chegou hoje — (85) 8646-7241"
 *
 * O lead tinha sido encaminhado as 16:13 do dia 21. O Lucas sabia que nao
 * tinha feito nenhum naquele dia, e foi assim que o defeito apareceu.
 *
 * NAO ERA A AGENTE INVENTANDO: a ferramenta entregou a frase pronta, com
 * "hoje" escrito nela. O erro estava na conta — periodos de 24h no lugar de
 * dias de calendario. Ver `diasDeCalendario`.
 * ==========================================================================
 */
describe('linhaDoLead', () => {
  const ONTEM_16H = new Date(2026, 8, 21, 16, 13);
  const HOJE_09H = new Date(2026, 8, 22, 9, 55);

  function aslan(parcial: Partial<Lead> = {}): Lead {
    return lead('Aslan', {
      produtosDesejados: 'anel de noivado classico',
      ocasiao: 'NOIVADO',
      criadoEm: ONTEM_16H,
      direcionadoVendedoraEm: ONTEM_16H,
      ...parcial,
    });
  }

  it('lead de ontem as 16h, lido as 09h de hoje, chegou ONTEM', () => {
    expect(chegadaLegivel(aslan(), HOJE_09H)).toBe('ontem');
    expect(linhaDoLead(aslan(), true)).toContain('Aslan');
  });

  it('lead do proprio dia continua sendo "hoje"', () => {
    const marco = new Date(2026, 8, 22, 0, 5);
    expect(chegadaLegivel(aslan({ direcionadoVendedoraEm: marco }), HOJE_09H)).toBe(
      'hoje',
    );
  });

  /**
   * O marco e o ENCAMINHAMENTO, e nao a chegada: para a vendedora a pergunta e
   * "ha quanto tempo isso esta comigo". Um lead que esperou tres dias na fila
   * da gestao e chegou a ela hoje e "hoje" — e nao "ha 3 dias".
   */
  it('vale o encaminhamento, e nao a criacao', () => {
    const l = aslan({
      criadoEm: new Date(2026, 8, 19, 10, 0),
      direcionadoVendedoraEm: new Date(2026, 8, 22, 8, 0),
    });
    expect(chegadaLegivel(l, HOJE_09H)).toBe('hoje');
  });

  it('sem encaminhamento, vale a chegada', () => {
    const l = aslan({ direcionadoVendedoraEm: null });
    expect(chegadaLegivel(l, HOJE_09H)).toBe('ontem');
  });

  it('dois dias ou mais viram a contagem', () => {
    const l = aslan({ direcionadoVendedoraEm: new Date(2026, 8, 19, 23, 50) });
    expect(chegadaLegivel(l, HOJE_09H)).toBe('ha 3 dias');
  });
});
