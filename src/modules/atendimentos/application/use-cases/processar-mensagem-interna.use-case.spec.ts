import { ConfigService } from '@nestjs/config';
import { TETO_DE_LISTA } from '../../../../shared/limites/teto-de-lista';
import type { ChatParams } from '../../../agentes/domain/ports/llm-client.port';
import { FerramentasVendedoraService } from '../ferramentas-vendedora.service';
import { ProcessarMensagemInternaUseCase } from './processar-mensagem-interna.use-case';
import { SessaoCatalogoService } from '../sessao-catalogo.service';

/**
 * O canal interno, agora com ferramentas.
 *
 * O QUE ESTES TESTES PROTEGEM nao e o texto da resposta — e a invariante de
 * escopo: as ferramentas recebem o `vendedoraId` resolvido do TELEFONE, por
 * closure, e nenhuma aceita "de quem" como parametro. Se um dia alguem
 * adicionar esse parametro "para facilitar", estes testes continuam passando e
 * o buraco entra sem ninguem ver — por isso o primeiro teste verifica que o id
 * usado e o da vendedora identificada, e nao um vindo de fora.
 */
describe('ProcessarMensagemInternaUseCase', () => {
  const VENDEDORA = {
    id: 'vd-1',
    nome: 'Marina Albuquerque',
    codigoErp: 'SEED-VD01',
    ativo: true,
  };

  let identificar: { execute: jest.Mock };
  let relato: { execute: jest.Mock };
  let agenda: { daPessoa: jest.Mock; daEquipe: jest.Mock };
  let desempenho: { vendas: jest.Mock; metas: jest.Mock };
  let produtos: { execute: jest.Mock };
  let carteira: { semComprar: jest.Mock; maioresCompradores: jest.Mock };
  let agendar: { execute: jest.Mock };
  let atendimentos: { buscarCobrancaAguardando: jest.Mock };
  let clientes: { buscarPorId: jest.Mock };
  let llm: { chatComFerramentas: jest.Mock; chat: jest.Mock };
  let whatsapp: { baixarMidia: jest.Mock };
  let transcricao: { transcrever: jest.Mock; disponivel: jest.Mock };
  let memoria: { carregar: jest.Mock; registrar: jest.Mock };
  let eventos: { execute: jest.Mock };
  /** RF36/RF37: o guarda da ultima tabela. Espiado, e nao so dublado. */
  let ultimoRelatorio: {
    guardar: jest.Mock;
    guardarTexto: jest.Mock;
    pegar: jest.Mock;
    envelhecer: jest.Mock;
  };
  let useCase: ProcessarMensagemInternaUseCase;

  beforeEach(() => {
    ultimoRelatorio = {
      guardar: jest.fn(),
      guardarTexto: jest.fn(),
      pegar: jest.fn(),
      envelhecer: jest.fn(),
    };
    identificar = { execute: jest.fn().mockResolvedValue(VENDEDORA) };
    eventos = { execute: jest.fn().mockResolvedValue(undefined) };
    relato = { execute: jest.fn().mockResolvedValue({ status: 'SEM_PENDENCIA' }) };
    agenda = { daPessoa: jest.fn().mockResolvedValue([]), daEquipe: jest.fn().mockResolvedValue([]) };
    desempenho = {
      vendas: jest
        .fn()
        .mockResolvedValue({ quantidade: 3, receita: 12400, ticketMedio: 4133.33 }),
      metas: jest.fn().mockResolvedValue([]),
    };
    produtos = {
      // AMOSTRA + TOTAL desde 07/10 — ver `ResultadoDeProdutos`. Um array
      // solto fazia o modelo tratar as seis do teto como o catalogo inteiro.
      execute: jest.fn().mockResolvedValue({
        total: 1,
        semEstoque: 0,
        produtos: [
          {
            descricao: 'Brinco Vintage Esmeralda',
            categoria: 'Brinco',
            familia: 'Ouro Branco',
            codigo: 'SEED-P0002',
            precoVenda: 7490.37,
            // DISPONIVEL, e nao quantos — 25/09/2026. O numero deixou de
            // existir no tipo, entao nao ha como ele vazar para o modelo.
            disponivel: true,
          },
        ],
      }),
    };
    carteira = {
      // Desde 21/08 a carteira devolve AMOSTRA + TOTAL, e nao um array solto:
      // o teto so e honesto se vier acompanhado de quantos existem.
      semComprar: jest.fn().mockResolvedValue({ clientes: [], total: 0 }),
      maioresCompradores: jest.fn().mockResolvedValue({ clientes: [], total: 0 }),
    };
    agendar = {
      execute: jest.fn().mockResolvedValue({
        status: 'MARCADO',
        compromisso: {
          id: 'k-1',
          tipo: 'TELEFONEMA',
          quando: new Date('2026-08-21T10:00:00-03:00'),
          comQuem: { tipo: 'CLIENTE', id: 'cli-1', nome: 'Helena Gomes' },
          assunto: null,
          lugar: null,
          estado: 'MARCADO',
        },
      }),
    };
    atendimentos = { buscarCobrancaAguardando: jest.fn().mockResolvedValue(null) };
    clientes = { buscarPorId: jest.fn().mockResolvedValue({ nome: 'Helena Gomes' }) };
    llm = {
      chatComFerramentas: jest.fn().mockResolvedValue({ texto: 'ok', tokens: 1 }),
      chat: jest.fn(),
    };
    // Audio: por padrao os testes mandam texto, entao nada disso e chamado.
    whatsapp = { baixarMidia: jest.fn() };
    transcricao = { transcrever: jest.fn(), disponivel: jest.fn(() => true) };
    // Sem memoria nos testes: cada caso e uma conversa nova, que e o que
    // isola o comportamento de uma mensagem so.
    memoria = { carregar: jest.fn(() => []), registrar: jest.fn() };

    // O servico de ferramentas entra DE VERDADE, montado sobre os mesmos
    // mocks. Assim as asseroes destes testes continuam valendo o que valiam:
    // elas verificam que a consulta recebeu o `vendedoraId` certo, e isso
    // agora acontece uma camada abaixo.
    const ferramentas = new FerramentasVendedoraService(
      agenda as never,
      desempenho as never,
      produtos as never,
      carteira as never,
      agendar as never,
      relato as never,
      // A auditoria (carteira agora) nao e exercitada por estes testes: eles
      // olham o escopo por vendedoraId, que ja acontece uma camada abaixo.
      { resumo: jest.fn() } as never,
      { listarPorVendedora: jest.fn().mockResolvedValue([]) } as never,
      { execute: jest.fn() } as never,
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

    useCase = new ProcessarMensagemInternaUseCase(
      identificar as never,
      ferramentas,
      // AS DE GESTAO — 07/10/2026. Dubladas: estes testes descrevem o canal
      // da vendedora, e sem `gestao` na mensagem nada disto e tocado.
      { montar: jest.fn(() => ({})) } as never,
      { possui: jest.fn().mockResolvedValue(false) } as never,
      { equipeDoUsuario: jest.fn().mockResolvedValue(null) } as never,
      // OS LEMBRETES — 08/10/2026. Dublados pelo mesmo motivo: sem `gestao`
      // na mensagem, o canal da vendedora nao toca neles.
      { handlers: jest.fn(() => ({})) } as never,
      atendimentos as never,
      clientes as never,
      llm as never,
      whatsapp as never,
      transcricao as never,
      memoria as never,
      { get: jest.fn(() => undefined) } as unknown as ConfigService,
      eventos as never,
      new SessaoCatalogoService(),
      // RF36/RF37: o montador de arquivo. Mudo aqui.
      { execute: async () => null } as never,
      ultimoRelatorio as never,
      // O RECADO DA GESTAO — 04/12/2026. Mudo aqui: quem prova o recado na
      // Helena e `recado-da-gerente.spec.ts`.
      { handlers: () => ({}), paraPrompt: async () => '' } as never,
    );
  });

  /** Os parametros com que o agente foi chamado. */
  function params(): ChatParams {
    return llm.chatComFerramentas.mock.calls[0][0] as ChatParams;
  }

  describe('default-deny por remetente', () => {
    it('ignora em silencio quem nao e vendedora, sem chamar o LLM', async () => {
      identificar.execute.mockResolvedValue(null);

      const r = await useCase.execute({ de: '5585999999999@c.us', texto: 'oi' });

      expect(r).toEqual({
        resposta: null,
        motivo: 'ignorado_remetente_desconhecido',
      });
      // O ponto: nao e so nao responder. E nao deixar o texto chegar ao modelo.
      expect(llm.chatComFerramentas).not.toHaveBeenCalled();
    });

    it('identifica pelo telefone, sem o sufixo do WhatsApp', async () => {
      await useCase.execute({ de: '558586467241@c.us', texto: 'oi' });

      expect(identificar.execute).toHaveBeenCalledWith('558586467241');
    });
  });

  describe('escopo das ferramentas', () => {
    it('a agenda e sempre a da vendedora identificada', async () => {
      await useCase.execute({ de: '558586467241@c.us', texto: 'minha agenda?' });

      // A ferramenta recebe apenas o periodo — quem e ela ja esta fechado.
      await params().consultarAgenda!({ periodo: 'HOJE' });

      // O DONO vai no lugar do id solto: a leitura alcanca os dois chapeus
      // dela (login e linha de vendedora) sem o canal precisar saber qual e.
      expect(agenda.daPessoa).toHaveBeenCalledWith(
        { tipo: 'VENDEDORA', id: 'vd-1' },
        'HOJE',
      );
    });

    it('as vendas sao sempre as da vendedora identificada', async () => {
      await useCase.execute({ de: '558586467241@c.us', texto: 'quantas vendas fiz?' });

      await params().consultarVendas!({ periodo: 'SEMANA' });

      expect(desempenho.vendas).toHaveBeenCalledWith('vd-1', 'SEMANA');
    });

    it('as metas sao sempre as dela — a ferramenta nem recebe parametro', async () => {
      await useCase.execute({ de: '558586467241@c.us', texto: 'bati minha meta?' });

      await params().consultarMetas!();

      expect(desempenho.metas).toHaveBeenCalledWith('vd-1');
    });

    // Catalogo e da loja, entao esta ferramenta nao e restrita a pessoa. O
    // corte aqui e por CAMPO: custo e margem nao saem do use case.
    it('o produto que chega ao modelo nao carrega custo nem margem', async () => {
      await useCase.execute({ de: '558586467241@c.us', texto: 'quanto custa o brinco?' });

      const r = await params().consultarProdutos!({ busca: 'brinco' });

      // O segundo argumento virou um objeto de recorte em 07/10 (estoque,
      // categoria, e em seguida preco e pagina). O que este teste guarda e a
      // BUSCA chegando inteira — o recorte tem specs proprios.
      expect(produtos.execute.mock.calls[0][0]).toBe('brinco');
      const linha = r.produtos[0].linha;
      expect(linha).toContain('7.490,37');
      expect(linha).toContain('disponível');
      // A QUANTIDADE NAO PODE APARECER de forma nenhuma: nem o numero, nem a
      // frase que o carregava.
      expect(linha).not.toContain('em estoque');
      expect(linha).not.toMatch(/custo|margem/i);
    });

    // A carteira e por `codigo_erp` — o mesmo campo do avisar_vendedora.
    it('a carteira consultada e sempre a da vendedora identificada', async () => {
      await useCase.execute({ de: '558586467241@c.us', texto: 'quem está parado?' });

      await params().clientesSemComprar!({ meses: 6 });
      await params().melhoresClientes!({ categoria: 'Anel' });

      // O segundo argumento virou DATA em 01/10/2026 e o terceiro e o
      // deslocamento da pagina, de 05/10 — aqui o que se prova e que o
      // CODIGO e sempre o da vendedora identificada pelo telefone.
      //
      // O terceiro vem `undefined` porque esta chamada nao pediu pagina
      // nenhuma, e e o use case quem traduz isso para zero. Deixar o
      // argumento de fora da assercao esconderia um dia em que ele passasse
      // a vir preenchido de outro lugar.
      // Desde 02/12/2026 a identidade vai num ESCOPO, e ele carrega as duas
      // chaves: o codigo diz QUAIS clientes (a carteira dela) e o uuid diz
      // QUAL VENDA conta (a dela). As duas saem da vendedora reconhecida
      // pelo telefone, e e isso que esta prova continua guardando.
      const ESCOPO_DELA = {
        tipo: 'CARTEIRA_POR_MIM',
        vendedoraCodigoErp: VENDEDORA.codigoErp,
        vendedoraId: VENDEDORA.id,
      };
      expect(carteira.semComprar).toHaveBeenCalledWith(
        ESCOPO_DELA,
        expect.any(Date),
        undefined,
      );
      // ====================================================================
      // E A SEGUNDA CHAMADA, DO ARQUIVO, TEM DE SER DA MESMA CARTEIRA.
      //
      // Em 28/10/2026 estas leituras passaram a consultar duas vezes — a da
      // conversa e a do arquivo, que vai do princípio até o teto. Duas
      // chamadas são duas chances de escapar do escopo, então a prova é
      // sobre TODAS elas: nenhuma pode levar um código que não seja o da
      // vendedora identificada pelo telefone.
      // ====================================================================
      expect(carteira.semComprar).toHaveBeenCalledTimes(2);
      for (const chamada of carteira.semComprar.mock.calls) {
        expect(chamada[0]).toEqual(ESCOPO_DELA);
      }
      expect(carteira.semComprar).toHaveBeenCalledWith(
        ESCOPO_DELA,
        expect.any(Date),
        0,
        TETO_DE_LISTA,
      );
      // ====================================================================
      // E O MELHORES PASSOU A SER PELA VENDA, NÃO PELA CARTEIRA — 02/12/2026.
      //
      // A prova continua a mesma e muda de campo: a identidade que chega à
      // consulta é a da vendedora reconhecida PELO TELEFONE, agora pelo uuid
      // dela. Um `vendedoraId` vindo de outro lugar entregaria a lista de
      // outra pessoa, e a frase sairia igualzinha.
      // ====================================================================
      expect(carteira.maioresCompradores).toHaveBeenCalledWith(
        { tipo: 'VENDI_EU', vendedoraId: VENDEDORA.id },
        {
          categoria: 'Anel',
          ultimosMeses: undefined,
          de: undefined,
          ate: undefined,
          limite: TETO_DE_LISTA,
        },
      );
    });

    // A UNICA ferramenta que escreve. O id e o codigo vem os dois do
    // telefone resolvido — o modelo so escolhe cliente e horario.
    it('agendar recebe a identidade dela, nunca uma vinda do texto', async () => {
      await useCase.execute({ de: '558586467241@c.us', texto: 'marca a Helena amanhã 10h' });

      const r = await params().agendarContato!({
        tipo: 'TELEFONEMA',
        quandoIso: '2026-08-21T10:00:00-03:00',
        comQuem: 'Helena',
      });

      expect(agendar.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          dono: { tipo: 'VENDEDORA', id: 'vd-1' },
          vendedoraId: 'vd-1',
          vendedoraCodigoErp: 'SEED-VD01',
          comQuem: 'Helena',
          quandoIso: '2026-08-21T10:00:00-03:00',
        }),
      );
      expect(r.status).toBe('AGENDADO');
      expect(r.mensagem).toContain('Helena Gomes');
    });

    /**
     * ====================================================================
     * CLIENTE DE OUTRA CARTEIRA — 08/12/2026, o teste mudou de desfecho.
     *
     * Antes a ferramenta recusava ("não encontrei") porque o compromisso
     * precisava de um cliente da carteira dela. Agora ela MARCA: o nome que
     * nao casa com carteira, lead nem fornecedor e guardado como foi dito.
     *
     * O QUE NAO MUDOU, e e o ponto deste teste: a resposta continua sem
     * dizer que aquele cliente existe e tem dona. Contar isso vazaria a
     * carteira de outra pessoa — e e por isso que a busca da ferramenta e
     * so na carteira DELA.
     * ====================================================================
     */
    it('cliente de outra carteira é marcado como texto, sem contar de quem é', async () => {
      agendar.execute.mockResolvedValue({
        status: 'MARCADO',
        compromisso: {
          id: 'k-2',
          tipo: 'TELEFONEMA',
          quando: new Date('2026-08-21T10:00:00-03:00'),
          comQuem: { tipo: 'TEXTO', nome: 'Gabriela' },
          assunto: null,
          lugar: null,
          estado: 'MARCADO',
        },
      });

      await useCase.execute({ de: '558586467241@c.us', texto: 'marca a Gabriela amanhã 10h' });
      const r = await params().agendarContato!({
        tipo: 'TELEFONEMA',
        quandoIso: '2026-08-21T10:00:00-03:00',
        comQuem: 'Gabriela',
      });

      expect(r.status).toBe('AGENDADO');
      expect(r.mensagem).toContain('Gabriela');
      expect(r.mensagem.toLowerCase()).not.toContain('outra vendedora');
      expect(r.mensagem.toLowerCase()).not.toContain('carteira');
    });

    it('o relato guarda a FRASE DELA, nao o que o modelo entendeu', async () => {
      const original = 'falei com ela, pediu para retornar amanhã às 10h';
      relato.execute.mockResolvedValue({ status: 'REGISTRADO', resposta: 'Anotei.' });

      const r = await useCase.execute({ de: '558586467241@c.us', texto: original });

      await params().registrarRelato!();

      expect(relato.execute).toHaveBeenCalledWith('vd-1', original);
      expect(r.motivo).toBe('conversa'); // marcado so depois da ferramenta rodar
    });
  });

  describe('contexto pre-carregado', () => {
    it('avisa o agente quando ha cobranca esperando, com o nome do cliente', async () => {
      atendimentos.buscarCobrancaAguardando.mockResolvedValue({
        interacao: { id: 'i1' },
        atendimento: { id: 'a1', clienteId: 'c1' },
      });

      await useCase.execute({ de: '558586467241@c.us', texto: 'oi' });

      expect(params().system).toContain('Helena Gomes');
      expect(params().system).toContain('registrar_relato');
    });

    it('sem cobranca aberta, manda NAO registrar relato', async () => {
      await useCase.execute({ de: '558586467241@c.us', texto: 'oi' });

      expect(params().system).toContain('Não use a ferramenta registrar_relato');
    });

    it('chama a vendedora pelo primeiro nome', async () => {
      await useCase.execute({ de: '558586467241@c.us', texto: 'oi' });

      expect(params().system).toContain('falando com Marina');
    });
  });

  // WhatsApp nao renderiza grafico; oferecer a ferramenta so convida o modelo
  // a tentar e depois se desculpar.
  it('nao oferece grafico no canal de WhatsApp', async () => {
    await useCase.execute({ de: '558586467241@c.us', texto: 'oi' });

    expect(params().graficos).toBe(false);
  });


  /**
   * AUDIO — acrescentado em 21/08/2026.
   *
   * O QUE ESTES TESTES PROTEGEM e a ORDEM. Transcrever e chamada PAGA; se ela
   * acontecesse antes do default-deny, qualquer pessoa mandando audio para o
   * numero queimaria credito da OpenAI. O primeiro teste e o que fecha isso, e
   * ele falha no dia em que alguem mover a transcricao para a borda HTTP
   * "porque fica mais limpo".
   */
  describe('audio', () => {
    const AUDIO = {
      url: 'http://waha:3000/api/files/default/abc.oga',
      mimetype: 'audio/ogg; codecs=opus',
      segundos: 5,
    };

    it('audio de quem NAO e vendedora nao baixa nem transcreve — custo zero', async () => {
      identificar.execute.mockResolvedValue(null);

      const r = await useCase.execute({ de: '5585999999999@c.us', texto: '', audio: AUDIO });

      expect(r.resposta).toBeNull();
      expect(r.motivo).toBe('ignorado_remetente_desconhecido');
      expect(whatsapp.baixarMidia).not.toHaveBeenCalled();
      expect(transcricao.transcrever).not.toHaveBeenCalled();
      expect(llm.chatComFerramentas).not.toHaveBeenCalled();
    });

    it('audio da vendedora vira texto e segue como mensagem digitada', async () => {
      whatsapp.baixarMidia.mockResolvedValue({
        conteudo: Buffer.from('ogg'),
        mimetype: 'audio/ogg',
      });
      transcricao.transcrever.mockResolvedValue('quais são meus clientes de hoje?');

      await useCase.execute({ de: '558586467241@c.us', texto: '', audio: AUDIO });

      expect(whatsapp.baixarMidia).toHaveBeenCalledWith(AUDIO.url);
      // O agente recebe o TEXTO; daqui para baixo ninguem sabe que houve audio.
      expect(params().mensagens[0].content).toContain('quais são meus clientes de hoje?');
    });

    it('audio longo demais e recusado ANTES de baixar', async () => {
      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: '',
        audio: { ...AUDIO, segundos: 600 },
      });

      expect(whatsapp.baixarMidia).not.toHaveBeenCalled();
      expect(r.motivo).toBe('audio_nao_entendido');
    });

    it('transcricao falhou: avisa em vez de ficar mudo', async () => {
      whatsapp.baixarMidia.mockResolvedValue({
        conteudo: Buffer.from('ogg'),
        mimetype: 'audio/ogg',
      });
      transcricao.transcrever.mockResolvedValue(null);

      const r = await useCase.execute({ de: '558586467241@c.us', texto: '', audio: AUDIO });

      expect(r.motivo).toBe('audio_nao_entendido');
      expect(r.resposta).toContain('escrito');
      expect(llm.chatComFerramentas).not.toHaveBeenCalled();
    });

    it('texto digitado tem precedencia — nao transcreve a toa', async () => {
      await useCase.execute({ de: '558586467241@c.us', texto: 'oi', audio: AUDIO });

      expect(transcricao.transcrever).not.toHaveBeenCalled();
    });
  });
  it('falha do agente vira desculpa, nao silencio nem stack', async () => {
    llm.chatComFerramentas.mockRejectedValue(new Error('timeout'));

    const r = await useCase.execute({ de: '558586467241@c.us', texto: 'oi' });

    expect(r.motivo).toBe('falha_agente');
    expect(r.resposta).toContain('de novo');
  });

  /**
   * O REGISTRO DA CONSULTA RESTRITA — requisito RN-01(g), 28/09/2026.
   *
   * A Equipe AT pediu para ENXERGAR quando a vendedora pergunta por quantidade
   * ou custo. Note o que estes testes NAO checam: que a resposta muda. Ela nao
   * muda — a barreira e a ausencia do dado, nao este registro.
   */
  describe('consulta restrita (RN-01g)', () => {
    it('pergunta por quantidade vira evento, com o assunto e sem o texto', async () => {
      await useCase.execute({
        de: '558586467241@c.us',
        texto: 'quantas peças tem do CO26185?',
      });

      expect(eventos.execute).toHaveBeenCalledWith({
        agente: 'elena',
        tipoEvento: 'consulta_restrita',
        vendedoraId: VENDEDORA.id,
        payload: { assuntoRestrito: 'quantidade' },
      });
    });

    it('pergunta por custo vira evento', async () => {
      await useCase.execute({
        de: '558586467241@c.us',
        texto: 'qual o preço de custo dessa peça?',
      });

      expect(eventos.execute).toHaveBeenCalledWith(
        expect.objectContaining({ payload: { assuntoRestrito: 'custo' } }),
      );
    });

    it('O TEXTO DA PERGUNTA NUNCA ENTRA NO PAYLOAD', async () => {
      // Ela pode citar cliente, e a regra de ouro do agente_eventos e que PII
      // nao entra no payload. Este teste e o que impede alguem de "melhorar" o
      // registro colocando a frase junto.
      await useCase.execute({
        de: '558586467241@c.us',
        texto: 'quantas peças tem para a dona Marina Albuquerque?',
      });

      const enviado = JSON.stringify(eventos.execute.mock.calls[0][0]);
      expect(enviado).not.toContain('Marina');
      expect(enviado).not.toContain('Albuquerque');
    });

    it('a resposta continua normal — o registro nao interrompe nada', async () => {
      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'quantas peças tem?',
      });

      expect(r.motivo).toBe('conversa');
      expect(llm.chatComFerramentas).toHaveBeenCalled();
    });

    it('falha ao registrar NAO derruba a resposta da vendedora', async () => {
      // Uma linha de auditoria que ninguem estava esperando naquele instante
      // nao pode deixar a vendedora sem resposta.
      eventos.execute.mockRejectedValue(new Error('banco fora'));

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'qual o custo?',
      });

      expect(r.motivo).toBe('conversa');
    });

    it('pergunta comum nao registra nada', async () => {
      await useCase.execute({
        de: '558586467241@c.us',
        texto: 'qual minha agenda de amanhã?',
      });

      expect(eventos.execute).not.toHaveBeenCalled();
    });

    it('preco de VENDA nao e consulta restrita — ela pode e deve saber', async () => {
      await useCase.execute({
        de: '558586467241@c.us',
        texto: 'qual o preço desse anel?',
      });

      expect(eventos.execute).not.toHaveBeenCalled();
    });
  });

  /**
   * ========================================================================
   * A FOTO DA PECA SAI PELA HELENA — 08/10/2026.
   *
   * Pergunta do Lucas: a Nathalia consegue puxar, pela Helena, as peças até
   * 10 mil COM FOTO? A cadeia inteira existia e o schema da vendedora tem
   * `preco_ate`, `com_foto` e `so_com_foto` — mas **este elo não tinha
   * teste**: que o `fotos` que o modelo devolve saia no resultado do canal.
   *
   * Sem isto, acrescentar um campo ao retorno (ou trocar o `motivo`) e
   * reconstruir o objeto deixaria as fotos para trás. O texto continuaria
   * chegando, a foto não — que foi o defeito de 07/10, quando ela anunciava
   * a foto e nada vinha.
   * ========================================================================
   */
  it('a foto da peça sai no resultado do canal', async () => {
    identificar.execute.mockResolvedValue(VENDEDORA);
    const foto = {
      codigo: 'AN22083',
      conteudo: Buffer.from('jpeg'),
      mime: 'image/jpeg',
      legenda: 'ANEL SOLITARIO',
    };
    llm.chatComFerramentas.mockResolvedValue({
      texto: 'Segue a lista até 10 mil.',
      tokens: 10,
      fotos: [foto],
    });

    const r = await useCase.execute({
      de: '558586467241@c.us',
      texto: 'me monta uma tabela de peças até 10 mil com foto',
    });

    expect(r.resposta).toContain('até 10 mil');
    expect(r.fotos).toEqual([foto]);
  });

  /**
   * ========================================================================
   * OS LEMBRETES PESSOAIS NA HELENA — 08/10/2026, pedido do Lucas.
   *
   * A Nathalia é gerente de vendas E vendedora com um número só. O roteador
   * procura vendedora PRIMEIRO (decisão deliberada, para quem acumula ficar
   * no canal restrito), então ela é atendida na Helena — e os lembretes,
   * que no canal da Anastasia são somados à parte, ninguém havia somado
   * aqui. Medido em 08/10: ela é a ÚNICA das sete com linha em
   * `admin_users`, então é a única que pode ter lembrete hoje.
   *
   * O QUE ESTE BLOCO GUARDA É O PAR: a ferramenta E a frase andam juntas.
   * Dar a frase sem a ferramenta às outras seis seria uma agente que diz
   * "ok, te aviso amanhã às 8" sem nada guardado — a família de defeito
   * mais caro desta casa, a que responde com confiança.
   * ========================================================================
   */
  describe('lembrete pessoal de quem acumula a gestão', () => {
    const LEMBRETES = {
      guardarLembrete: jest.fn(),
      meusLembretes: jest.fn(),
      remarcarLembrete: jest.fn(),
      cancelarLembrete: jest.fn(),
    };

    const VINCULADA = { ...VENDEDORA, adminUserId: 'ad-1' };

    function montar(opcoes: {
      podeGerir: boolean;
      vendedora?: {
        id?: string;
        nome: string;
        codigoErp: string;
        ativo: boolean;
        adminUserId?: string;
      };
    }) {
      const lembretes = {
        handlers: jest.fn(() => LEMBRETES),
        adotar: jest.fn().mockResolvedValue(0),
      };
      const permissoes = { possui: jest.fn().mockResolvedValue(opcoes.podeGerir) };
      const chamada = {
        chatComFerramentas: jest.fn().mockResolvedValue({ texto: 'ok', tokens: 1 }),
        chat: jest.fn(),
      };
      const instancia = new ProcessarMensagemInternaUseCase(
        { execute: jest.fn().mockResolvedValue(opcoes.vendedora ?? VENDEDORA) } as never,
        { montar: jest.fn(() => ({})) } as never,
        // A de GESTAO devolve uma chave propria: e por ela que se prova que a
        // vendedora comum recebe o lembrete SEM receber o resto.
        { montar: jest.fn(() => ({ soDaGestao: jest.fn() })) } as never,
        permissoes as never,
        { equipeDoUsuario: jest.fn().mockResolvedValue(null) } as never,
        lembretes as never,
        { buscarCobrancaAguardando: jest.fn().mockResolvedValue(null) } as never,
        { buscarPorId: jest.fn() } as never,
        chamada as never,
        { baixarMidia: jest.fn() } as never,
        { transcrever: jest.fn(), disponivel: () => true } as never,
        { carregar: jest.fn(() => []), registrar: jest.fn() } as never,
        { get: jest.fn(() => undefined) } as never,
        { execute: jest.fn() } as never,
        new SessaoCatalogoService(),
        // RF36/RF37: o montador de arquivo. Mudo aqui.
        { execute: async () => null } as never,
        // RF36/RF37: o guarda do ultimo relatorio. Mudo aqui.
        { guardar: jest.fn(), pegar: jest.fn(), envelhecer: jest.fn() } as never,
        // O RECADO DA GESTAO — 04/12/2026. Mudo aqui: quem prova o recado na
        // Helena e `recado-da-gerente.spec.ts`.
        { handlers: () => ({}), paraPrompt: async () => '' } as never,
      );
      return { instancia, chamada, lembretes, permissoes };
    }

    const escreve = (
      instancia: ProcessarMensagemInternaUseCase,
      gestao?: { usuarioId: string; role: string },
    ) =>
      instancia.execute({
        de: '558586467241@c.us',
        texto: 'me lembra amanhã às 8 de ligar para o fornecedor',
        ...(gestao ? { gestao } : {}),
      });

    const GESTAO = { usuarioId: 'ad-1', role: 'GERENTE_VENDAS' };

    /* ESTE É O TESTE. O resto é contorno. */
    it('a gerente recebe a ferramenta E a frase, no mesmo turno', async () => {
      const { instancia, chamada, lembretes } = montar({
        podeGerir: true,
        vendedora: VINCULADA,
      });

      await escreve(instancia, GESTAO);

      const params = chamada.chatComFerramentas.mock.calls[0][0] as {
        system: string;
        guardarLembrete?: unknown;
        meusLembretes?: unknown;
      };
      expect(params.guardarLembrete).toBeDefined();
      expect(params.meusLembretes).toBeDefined();
      expect(params.system).toContain('LEMBRETE toca UMA vez');
      // O DONO SAI DO usuarioId, por closure: nenhuma ferramenta tem campo
      // "de quem" para o modelo preencher errado.
      expect(lembretes.handlers).toHaveBeenCalledWith({ tipo: 'USUARIO', id: 'ad-1' }, 'HELENA');
    });

    /**
     * ========================================================================
     * AS OUTRAS, QUE ATE 01/12 NAO TINHAM — migracao 79.
     *
     * Era aqui que a Keyciane esbarrava: sem `gestao` nao havia dono possivel,
     * porque a tabela exigia `admin_user_id`. Nao era permissao, era a chave
     * estrangeira. Agora o dono pode ser a vendedora.
     * ========================================================================
     */
    it('a vendedora sem login recebe a ferramenta E a frase', async () => {
      const { instancia, chamada, lembretes } = montar({ podeGerir: true });

      await escreve(instancia);

      const params = chamada.chatComFerramentas.mock.calls[0][0] as {
        system: string;
        guardarLembrete?: unknown;
        meusLembretes?: unknown;
      };
      expect(params.guardarLembrete).toBeDefined();
      expect(params.meusLembretes).toBeDefined();
      expect(params.system).toContain('LEMBRETE toca UMA vez');
      expect(lembretes.handlers).toHaveBeenCalledWith({ tipo: 'VENDEDORA', id: 'vd-1' }, 'HELENA');
    });

    /* E SO O LEMBRETE. As ferramentas de gestao continuam atras da permissao:
     * tirar o lembrete de dentro delas nao podia levar o resto junto. */
    it('e NAO ganha as ferramentas de gestão junto', async () => {
      const { instancia, chamada } = montar({ podeGerir: true });

      await escreve(instancia);

      const params = chamada.chatComFerramentas.mock.calls[0][0] as {
        soDaGestao?: unknown;
      };
      expect(params.soDaGestao).toBeUndefined();
    });

    /* Foco da revisão 5: linha de cadastro incompleta não é pessoa — e a
     * garantia é mais forte do que "não ganha a ferramenta": a mensagem nem
     * chega ao modelo, pela guarda que já existia no topo do `execute`. */
    it('vendedora sem id não vira dona de lembrete — nem fala com a agente', async () => {
      const { instancia, chamada, lembretes } = montar({
        podeGerir: true,
        vendedora: { nome: 'Sem Id', codigoErp: 'X', ativo: true },
      });

      const r = await escreve(instancia);

      expect(r.motivo).toBe('ignorado_remetente_desconhecido');
      expect(chamada.chatComFerramentas).not.toHaveBeenCalled();
      expect(lembretes.handlers).not.toHaveBeenCalled();
    });

    /**
     * ========================================================================
     * QUEM ACUMULA OS DOIS PAPEIS — e o que prova que e a MESMA pessoa.
     *
     * E o vinculo `vendedoras.admin_user_id`, e NAO ter chegado pela porta da
     * gestao. A revisao de 01/12 pegou a primeira versao disto errada: ela
     * usava `msg.gestao`, que so existe quando o telefone esta em
     * `admin_users` E a conta esta ativa E o papel tem `agentes:anastasia`.
     * Identidade passava a depender de permissao, que e o contrario do que a
     * decisao dizia — e a Aline Pinho, com login num numero DIFERENTE, nunca
     * seria reconhecida como a mesma pessoa.
     * ========================================================================
     */
    describe('quem acumula os dois papéis', () => {
      /* UMA PESSOA, UMA LISTA: falando pela Helena, o dono e o LOGIN. */
      it('guarda sob o LOGIN, mesmo falando pela Helena', async () => {
        const { instancia, lembretes } = montar({
          podeGerir: true,
          vendedora: VINCULADA,
        });

        await escreve(instancia, GESTAO);

        expect(lembretes.handlers).toHaveBeenCalledWith({ tipo: 'USUARIO', id: 'ad-1' }, 'HELENA');
      });

      /* E SEM TER PASSADO PELA PORTA DA GESTAO. E o caso da Aline Pinho: o
       * telefone do login dela e outro, entao ela chega como vendedora pura —
       * e mesmo assim os 56 lembretes dela sao os dela. */
      it('o dono vem do vínculo, não de ter passado pela porta da gestão', async () => {
        const { instancia, lembretes } = montar({
          podeGerir: true,
          vendedora: VINCULADA,
        });

        await escreve(instancia);

        expect(lembretes.handlers).toHaveBeenCalledWith({ tipo: 'USUARIO', id: 'ad-1' }, 'HELENA');
      });

      /**
       * IDENTIDADE NAO PASSA PELA PERMISSAO, e esta e a forma honesta de
       * provar isso.
       *
       * A versao anterior deste teste montava `podeGerir: false` e esperava
       * o mesmo dono — mas sem `gestao` a permissao nunca era consultada, e
       * ele era copia do teste de cima, provando nada. (E `podeGerir: false`
       * COM `gestao` e estado que a producao nao produz: o roteador so
       * preenche `gestao` depois de ja ter exigido `agentes:anastasia`.)
       *
       * O que da para afirmar, e importa: o caminho do lembrete NAO CONSULTA
       * permissao nenhuma. Se um dia consultar, mexer num papel migraria os
       * lembretes de alguem para uma lista nova e vazia.
       */
      it('o caminho do lembrete não consulta permissão nenhuma', async () => {
        const { instancia, lembretes, permissoes } = montar({
          podeGerir: true,
          vendedora: VINCULADA,
        });

        await escreve(instancia);

        expect(lembretes.handlers).toHaveBeenCalledWith({ tipo: 'USUARIO', id: 'ad-1' }, 'HELENA');
        expect(permissoes.possui).not.toHaveBeenCalled();
      });

      /* O INVERSO, QUE ERA O VAZAMENTO: telefone corporativo que por acaso
       * tambem esta num `admin_users` de OUTRA pessoa nao faz dela a dona. */
      it('sem vínculo o dono é a vendedora, mesmo chegando com gestão', async () => {
        const { instancia, lembretes } = montar({ podeGerir: true });

        await escreve(instancia, GESTAO);

        expect(lembretes.handlers).toHaveBeenCalledWith({ tipo: 'VENDEDORA', id: 'vd-1' }, 'HELENA');
        expect(lembretes.adotar).not.toHaveBeenCalled();
      });

      it('e as linhas antigas dela são adotadas na hora', async () => {
        const { instancia, lembretes } = montar({
          podeGerir: true,
          vendedora: VINCULADA,
        });

        await escreve(instancia);

        expect(lembretes.adotar).toHaveBeenCalledWith('ad-1');
      });

      /* A ADOCAO E UMA ESCRITA, E ESCRITA FALHA. Ela nao e necessaria para
       * responder, entao a falha dela nao pode calar a conversa — a vendedora
       * veria "digitando..." e depois nada. Mesmo defeito que a leitura da
       * equipe fora do `try` em 30/11. */
      it('se a adoção falhar, a conversa continua', async () => {
        const { instancia, chamada, lembretes } = montar({
          podeGerir: true,
          vendedora: VINCULADA,
        });
        lembretes.adotar.mockRejectedValue(new Error('deadlock'));

        await expect(escreve(instancia)).resolves.toBeDefined();
        expect(chamada.chatComFerramentas).toHaveBeenCalled();
      });
    });

    /**
     * COMBINADO NÃO EXISTE AQUI. Os combinados são escopados em 'anastasia' e
     * não chegam à Helena; citá-los na frase prometeria a segunda coisa que
     * ela não tem — e foi por isso que o texto da Anastasia não foi copiado.
     */
    it('a frase da Helena não fala de combinado', async () => {
      const { instancia, chamada } = montar({ podeGerir: true });

      await escreve(instancia, GESTAO);

      const { system } = chamada.chatComFerramentas.mock.calls[0][0] as {
        system: string;
      };
      expect(system).not.toMatch(/COMBINADO vale sempre/i);
      expect(system).not.toContain('guardar_combinado');
    });
  });

  /**
   * ======================================================================
   * RESPOSTA SEM TEXTO NAO PODE VIRAR SILENCIO — 09/10/2026, producao.
   *
   * O webhook ignora resposta vazia, entao devolver '' aqui faz a vendedora
   * ficar esperando depois de ter visto o "digitando...". Aconteceu no
   * canal da gestao: a gestora respondeu "geral" a uma pergunta da agente
   * e nao recebeu nada.
   * ======================================================================
   */
  describe('quando o modelo nao escreve nada', () => {
    /* ESTE E O TESTE. */
    it('NAO devolve resposta vazia — o webhook calaria', async () => {
      llm.chatComFerramentas.mockResolvedValue({ texto: '', tokens: 0 });

      const r = await useCase.execute({ de: '558586467241@c.us', texto: 'oi' });

      expect(r.resposta).toBeTruthy();
      expect(String(r.resposta).length).toBeGreaterThan(20);
    });

    it('a frase muda com o motivo — cortada por tamanho pede MENOS', async () => {
      llm.chatComFerramentas.mockResolvedValue({
        texto: '',
        tokens: 0,
        semTexto: 'max_tokens',
      });

      const r = await useCase.execute({ de: '558586467241@c.us', texto: 'oi' });

      expect(r.resposta).toContain('menos');
    });

    it('NAO guarda o turno vazio na memoria', async () => {
      // Gravar o vazio faria a proxima resposta se apoiar num buraco.
      llm.chatComFerramentas.mockResolvedValue({ texto: '', tokens: 0 });

      await useCase.execute({ de: '558586467241@c.us', texto: 'oi' });

      expect(memoria.registrar).not.toHaveBeenCalled();
    });
  });

  /**
   * ========================================================================
   * O ARQUIVO NAO PODE SER ENGOLIDO PELO SILENCIO DO MODELO — 21/10/2026.
   *
   * O que aconteceu as 14:57, no canal da gestao: a agente listou as dez
   * pecas que mais faturaram, o Lucas pediu "gera o pdf", a ferramenta rodou
   * e o PDF ficou pronto — e o modelo encerrou o turno sem escrever nada. O
   * guarda do texto vazio devolveu "me perdi no meio da resposta" e jogou o
   * arquivo fora, porque o webhook nao manda anexo sem texto.
   *
   * O par deste bloco: o envelhecimento da tabela. Eu escrevi `envelhecer`
   * como conserto do arquivo com a tabela errada das 14:14 e NAO CHAMEI de
   * lugar nenhum — o teste de unidade do servico chamava direto, entao
   * passava. Prova por existencia, de novo.
   * ========================================================================
   */
  describe('o arquivo e a tabela que envelhece (RF36/RF37)', () => {
    const PDF = {
      conteudo: Buffer.from('%PDF-1.3'),
      mime: 'application/pdf',
      nome: 'itens-mais-vendidos-21-10-2026.pdf',
      legenda: 'Itens mais vendidos — 10 linhas',
    };

    /* ESTE E O TESTE DAS 14:57. */
    it('turno sem texto COM arquivo manda o arquivo, e nao a desculpa', async () => {
      llm.chatComFerramentas.mockResolvedValue({
        texto: '',
        tokens: 0,
        arquivo: PDF,
      });

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'gera o pdf',
      });

      expect(r.arquivo).toBe(PDF);
      expect(r.resposta).toBeTruthy();
      expect(r.resposta).not.toContain('Me perdi');
      // E o motivo deixa de ser falha: ela recebeu o que pediu.
      expect(r.motivo).not.toBe('falha_agente');
    });

    it('a frase NAO repete o nome do arquivo — a legenda ja o leva', async () => {
      llm.chatComFerramentas.mockResolvedValue({
        texto: '',
        tokens: 0,
        arquivo: PDF,
      });

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'gera o pdf',
      });

      expect(r.resposta).not.toContain('.pdf');
    });

    it('turno sem texto COM fotos manda as fotos', async () => {
      const fotos = [{ url: 'http://x/1.jpg', legenda: '' }];
      llm.chatComFerramentas.mockResolvedValue({ texto: '', tokens: 0, fotos });

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'me manda as fotos da BR26318',
      });

      expect(r.fotos).toBe(fotos);
      expect(r.resposta).not.toContain('Me perdi');
    });

    it('sem artefato nenhum, a desculpa continua sendo a resposta', async () => {
      llm.chatComFerramentas.mockResolvedValue({ texto: '', tokens: 0 });

      const r = await useCase.execute({ de: '558586467241@c.us', texto: 'oi' });

      expect(r.resposta).toContain('Me perdi');
      expect(r.motivo).toBe('falha_agente');
    });

    /* ESTE E O TESTE DO FIO SOLTO: `envelhecer` escrito e nao chamado. */
    it('toda mensagem envelhece a tabela guardada', async () => {
      await useCase.execute({ de: '558586467241@c.us', texto: 'minha agenda?' });

      expect(ultimoRelatorio.envelhecer).toHaveBeenCalledTimes(1);
    });

    it('envelhece sob a MESMA chave da memoria de conversa', async () => {
      await useCase.execute({ de: '558586467241@c.us', texto: 'minha agenda?' });

      // Duas chaves diferentes para a mesma conversa fariam o PDF sair da
      // pergunta de outra pessoa — e o teste nao saberia dizer de quem.
      expect(ultimoRelatorio.envelhecer.mock.calls[0][0]).toBe(
        memoria.carregar.mock.calls[0][0],
      );
    });
  });
});
