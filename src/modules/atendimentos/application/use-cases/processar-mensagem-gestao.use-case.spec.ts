import { ConfigService } from '@nestjs/config';
import { ProcessarMensagemGestaoUseCase } from './processar-mensagem-gestao.use-case';

/**
 * O CANAL DA GESTÃO, NA PARTE QUE ENTREGA ARQUIVO — RF36 e RF37.
 *
 * ============================================================================
 * ESTE SPEC NASCEU DE DOIS DEFEITOS QUE SAÍRAM NO MESMO DIA, 21/10/2026.
 *
 * 14:57 — "quais peças mais vendidas em julho" (ela listou as dez), "gera o
 * pdf", e a resposta foi *"Me perdi no meio da resposta e não cheguei a
 * escrever nada"*. O PDF ESTAVA PRONTO: a ferramenta rodou, o arquivo foi
 * montado, e o modelo encerrou o turno sem escrever uma palavra. O guarda do
 * texto vazio devolveu a desculpa e descartou o anexo, porque o webhook não
 * manda arquivo sem texto.
 *
 * E o outro, que este spec só agora alcança: `envelhecer` — o conserto do
 * arquivo com a tabela errada das 14:14 — foi escrito e NÃO CHAMADO de lugar
 * nenhum. O spec do serviço chamava direto, então passava. Prova por
 * existência, não por conteúdo: o canal da gestão não tinha spec, e era
 * justamente o canal onde o conserto precisava estar ligado.
 * ============================================================================
 *
 * Só o que é próprio deste caminho é exercitado aqui. O escopo das ferramentas
 * (quem vê a loja, quem vê a própria equipe) tem specs seus, no
 * `ferramentas-gestao.service.spec.ts`.
 */
describe('ProcessarMensagemGestaoUseCase — o arquivo e a tabela', () => {
  const PDF = {
    conteudo: Buffer.from('%PDF-1.3'),
    mime: 'application/pdf',
    nome: 'itens-mais-vendidos-21-10-2026.pdf',
    legenda: 'Itens mais vendidos — 10 linhas',
  };

  const MSG = {
    usuarioId: 'ad-1',
    nome: 'Lucas Barbosa',
    role: 'ADMIN',
    texto: 'gera o pdf',
  };

  let llm: { chatComFerramentas: jest.Mock; chat: jest.Mock };
  let memoria: { carregar: jest.Mock; registrar: jest.Mock };
  let lembretes: { handlers: jest.Mock; adotar: jest.Mock };
  let montarArquivo: { execute: jest.Mock };
  let ultimoRelatorio: {
    guardar: jest.Mock;
    guardarTexto: jest.Mock;
    pegar: jest.Mock;
    envelhecer: jest.Mock;
  };
  let recados: { handlers: jest.Mock; paraPrompt: jest.Mock };
  let useCase: ProcessarMensagemGestaoUseCase;

  beforeEach(() => {
    llm = {
      chatComFerramentas: jest.fn().mockResolvedValue({ texto: 'ok', tokens: 1 }),
      chat: jest.fn(),
    };
    memoria = { carregar: jest.fn(() => []), registrar: jest.fn() };
    recados = {
      handlers: jest.fn(() => ({
        prepararAviso: jest.fn(),
        enviarAviso: jest.fn(),
        consultarAvisos: jest.fn(),
      })),
      // Sem rascunho vivo: o prompt fica como era.
      paraPrompt: jest.fn(async () => ''),
    };
    lembretes = {
      handlers: jest.fn(() => ({})),
      adotar: jest.fn().mockResolvedValue(0),
    };
    montarArquivo = { execute: jest.fn().mockResolvedValue(null) };
    ultimoRelatorio = {
      guardar: jest.fn(),
      guardarTexto: jest.fn(),
      pegar: jest.fn(),
      envelhecer: jest.fn(),
    };

    useCase = new ProcessarMensagemGestaoUseCase(
      { montar: jest.fn(() => ({})) } as never,
      memoria as never,
      { possui: jest.fn().mockResolvedValue(true) } as never,
      { equipeDoUsuario: jest.fn().mockResolvedValue(null) } as never,
      { paraPrompt: jest.fn().mockResolvedValue(''), handlers: jest.fn(() => ({})) } as never,
      lembretes as never,
      recados as never,
      llm as never,
      { get: jest.fn(() => undefined) } as unknown as ConfigService,
      montarArquivo as never,
      ultimoRelatorio as never,
      // A agenda de quem nao vende — 10/12/2026. Mudos aqui: quem mede a
      // agenda monta os seus em `a-agenda-de-quem-nao-vende.spec.ts`.
      { execute: jest.fn() } as never,
      { daPessoa: jest.fn(async () => []) } as never,
      { handlers: jest.fn(() => ({})) } as never,
    );
  });

  /**
   * ==========================================================================
   * A ADOCAO TAMBEM ACONTECE AQUI — 01/12/2026, achado na revisao.
   *
   * A primeira versao so adotava na Helena. Quem ganhasse login e falasse
   * PRIMEIRO com a Anastasia ouviria "nenhum lembrete guardado" sobre
   * lembretes que existem e que vao TOCAR, e "cancela o das 15" responderia
   * "nao achei" — a agente afirmando com confianca uma coisa falsa.
   * ==========================================================================
   */
  describe('a adoção dos lembretes', () => {
    /* ANTES, e nao "em algum momento": se ela montasse as ferramentas
     * primeiro, o turno em que a pessoa ganha o vinculo responderia sobre a
     * lista velha — e e justamente esse turno que esta adocao existe para
     * acertar. Invertendo a ordem no codigo, este teste cai. */
    it('acontece antes de montar as ferramentas', async () => {
      await useCase.execute({
        usuarioId: 'ad-1',
        nome: 'Lucas',
        role: 'SUPERADMIN',
        texto: 'quais meus lembretes?',
      });

      expect(lembretes.adotar).toHaveBeenCalledWith('ad-1');
      expect(lembretes.adotar.mock.invocationCallOrder[0]).toBeLessThan(
        lembretes.handlers.mock.invocationCallOrder[0],
      );
    });

    /* So o usuarioId entra: o vinculo e lido dentro do UPDATE, entao este
     * chamador nao tem como adotar a lista de outra pessoa. */
    it('passa só o usuário, nunca um id de vendedora', async () => {
      await useCase.execute({
        usuarioId: 'ad-1',
        nome: 'Lucas',
        role: 'SUPERADMIN',
        texto: 'oi',
      });

      expect(lembretes.adotar).toHaveBeenCalledTimes(1);
      expect(lembretes.adotar.mock.calls[0]).toHaveLength(1);
    });

    /* A falha dela nao vira a frase de desculpa: a adocao nao e necessaria
     * para responder, e a proxima mensagem adota. */
    it('se falhar, a conversa continua normalmente', async () => {
      lembretes.adotar.mockRejectedValue(new Error('deadlock'));

      const r = await useCase.execute({
        usuarioId: 'ad-1',
        nome: 'Lucas',
        role: 'SUPERADMIN',
        texto: 'oi',
      });

      expect(llm.chatComFerramentas).toHaveBeenCalled();
      expect(r.resposta).toBe('ok');
    });
  });

  /* ESTE É O TESTE DAS 14:57. */
  it('turno sem texto COM arquivo manda o arquivo, e não a desculpa', async () => {
    llm.chatComFerramentas.mockResolvedValue({
      texto: '',
      tokens: 0,
      arquivo: PDF,
    });

    const r = await useCase.execute(MSG);

    expect(r.arquivo).toBe(PDF);
    expect(r.resposta).not.toContain('Me perdi');
    // O webhook só manda o anexo depois de mandar o texto: frase vazia aqui
    // significa arquivo nenhum lá.
    expect(r.resposta.trim().length).toBeGreaterThan(0);
    expect(r.motivo).toBe('conversa');
  });

  it('e o turno entra na memória, porque produziu resposta', async () => {
    // O "e em planilha também?" de daqui a pouco precisa saber que já saiu um
    // arquivo. O turno que não produz NADA é que não entra.
    llm.chatComFerramentas.mockResolvedValue({
      texto: '',
      tokens: 0,
      arquivo: PDF,
    });

    await useCase.execute(MSG);

    expect(memoria.registrar).toHaveBeenCalledTimes(1);
  });

  it('sem artefato nenhum, a desculpa continua sendo a resposta', async () => {
    llm.chatComFerramentas.mockResolvedValue({ texto: '', tokens: 0 });

    const r = await useCase.execute(MSG);

    expect(r.resposta).toContain('Me perdi');
    expect(r.motivo).toBe('falha_agente');
    expect(memoria.registrar).not.toHaveBeenCalled();
  });

  /* ESTE É O TESTE DO FIO SOLTO: `envelhecer` escrito e não chamado. */
  it('toda mensagem envelhece a tabela guardada', async () => {
    await useCase.execute(MSG);

    expect(ultimoRelatorio.envelhecer).toHaveBeenCalledTimes(1);
  });

  it('envelhece sob a MESMA chave da memória de conversa', async () => {
    await useCase.execute(MSG);

    // Duas chaves diferentes para a mesma conversa fariam o PDF sair da
    // pergunta de outra pessoa — e nada no caminho saberia dizer de quem.
    expect(ultimoRelatorio.envelhecer.mock.calls[0][0]).toBe(
      memoria.carregar.mock.calls[0][0],
    );
  });

  // ==========================================================================
  // A TABELA É GUARDADA PELO FUNIL, E COM O TÍTULO DA FERRAMENTA.
  //
  // O modelo não nomeia mais o documento: às 14:14 ele rotulou de "Faturamento
  // por empresa" um arquivo com as vendas da Camila dentro, e o título errado
  // não se corrigiu sozinho — ele AUTENTICOU o conteúdo errado.
  // ==========================================================================
  /**
   * ========================================================================
   * O TITULO LEVA O RECORTE DA PERGUNTA — 26/10/2026.
   *
   * Ate aqui o guardado recebia so o nome da ferramenta, e o PDF das pecas
   * da Camila em agosto saia chamado "Itens mais vendidos" — sem a Camila e
   * sem agosto. *"Sinta falta dos dados."*
   *
   * Este teste e o fio inteiro do canal: o pedido que o modelo mandou chega
   * ao ouvinte, vira recorte por extenso e entra no titulo do arquivo.
   * ========================================================================
   */
  it('a consulta guarda a tabela com titulo, coluna e o recorte da pergunta', async () => {
    await useCase.execute(MSG);

    const params = llm.chatComFerramentas.mock.calls[0][0] as {
      aoResponderConsulta: (
        f: string,
        t: string,
        pedido?: Record<string, unknown>,
      ) => void;
    };
    params.aoResponderConsulta(
      'itens_mais_vendidos',
      ['- BRINCO — R$ 207.269', '- COLAR — R$ 147.626'].join(
        String.fromCharCode(10),
      ),
      { vendedora: 'camila', de: '2026-08-01', ate: '2026-08-31' },
    );

    expect(ultimoRelatorio.guardarTexto).toHaveBeenCalledWith(
      memoria.carregar.mock.calls[0][0],
      'Itens mais vendidos',
      expect.stringContaining('BRINCO'),
      {
        coluna: 'Peça',
        recorte: {
          titulo: 'Camila · agosto de 2026',
          periodo: 'agosto de 2026',
        },
      },
    );
  });

  it('o pedido de arquivo não deixa o modelo escolher nada além do formato', async () => {
    montarArquivo.execute.mockResolvedValue(PDF);
    await useCase.execute(MSG);

    const params = llm.chatComFerramentas.mock.calls[0][0] as {
      mandarRelatorio: (e: { formato: string }) => Promise<unknown>;
    };
    await params.mandarRelatorio({ formato: 'PDF' });

    // A chave e o formato. Nenhum título, nenhum dado — ver a concepção de
    // 24/09: "o modelo decide o que vai no papel; o dado não passa por ele".
    expect(montarArquivo.execute).toHaveBeenCalledWith(
      memoria.carregar.mock.calls[0][0],
      'PDF',
      { geradoPor: 'Lucas Barbosa' },
    );
  });
});

/**
 * O RECADO DA GESTÃO PARA A EQUIPE, NA PORTA DO WHATSAPP — 30/11/2026.
 *
 * ============================================================================
 * MONTADO FORA DO `FerramentasGestaoService`, como os combinados e os
 * lembretes: aquele é o que a agente sabe sobre a LOJA, e isto é sobre a
 * PESSOA e o alcance dela.
 *
 * O que este spec fixa é o que compila sem ninguém notar: declarar a
 * ferramenta e LIGAR a execução dela são dois passos, e fazer só o primeiro
 * passa no `tsc` e quebra na conversa. Aqui o passo é a montagem — sem ela as
 * três chaves nunca chegam ao `chatComFerramentas` e o modelo não ouve falar
 * do recado.
 * ============================================================================
 */
describe('ProcessarMensagemGestaoUseCase — o recado da gestão', () => {
  const MSG = {
    usuarioId: 'ad-1',
    nome: 'Fernanda',
    role: 'ADMIN',
    texto: 'avisa as meninas que falta 9 mil para o fim do ano',
  };

  let llm: { chatComFerramentas: jest.Mock; chat: jest.Mock };
  let recados: { handlers: jest.Mock; paraPrompt: jest.Mock };
  let escopo: { equipeDoUsuario: jest.Mock };
  let useCase: ProcessarMensagemGestaoUseCase;

  beforeEach(() => {
    llm = {
      chatComFerramentas: jest
        .fn()
        .mockResolvedValue({ texto: 'ok', tokens: 1 }),
      chat: jest.fn(),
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
    escopo = { equipeDoUsuario: jest.fn().mockResolvedValue(['v1', 'v2']) };

    useCase = new ProcessarMensagemGestaoUseCase(
      { montar: jest.fn(() => ({})) } as never,
      { carregar: jest.fn(() => []), registrar: jest.fn() } as never,
      { possui: jest.fn().mockResolvedValue(true) } as never,
      escopo as never,
      {
        paraPrompt: jest.fn().mockResolvedValue(''),
        handlers: jest.fn(() => ({})),
      } as never,
      { handlers: jest.fn(() => ({})) } as never,
      recados as never,
      llm as never,
      { get: jest.fn(() => undefined) } as unknown as ConfigService,
      { execute: jest.fn().mockResolvedValue(null) } as never,
      {
        guardar: jest.fn(),
        guardarTexto: jest.fn(),
        pegar: jest.fn(),
        envelhecer: jest.fn(),
      } as never,
      // A agenda de quem nao vende — 10/12/2026. Mudos aqui: quem mede a
      // agenda monta os seus em `a-agenda-de-quem-nao-vende.spec.ts`.
      { execute: jest.fn() } as never,
      { daPessoa: jest.fn(async () => []) } as never,
      { handlers: jest.fn(() => ({})) } as never,
    );
  });

  it('a Anastasia do WhatsApp recebe as três ferramentas do recado', async () => {
    await useCase.execute(MSG as never);

    const params = llm.chatComFerramentas.mock.calls[0][0];
    expect(params.prepararAviso).toBeDefined();
    expect(params.enviarAviso).toBeDefined();
    expect(params.consultarAvisos).toBeDefined();
  });

  it('o nome e a equipe de quem fala entram por closure', async () => {
    await useCase.execute(MSG as never);

    expect(recados.handlers).toHaveBeenCalledWith('ad-1', 'Fernanda', [
      'v1',
      'v2',
    ]);
  });

  /*
   * A EQUIPE É CALCULADA UMA VEZ. Ela já era lida para o
   * `FerramentasGestaoService`; chamar o `EscopoVendasService` de novo seria
   * uma segunda ida ao banco para a mesma resposta — e abriria a porta para
   * as duas discordarem.
   */
  it('a equipe é lida uma vez só, e serve às duas montagens', async () => {
    await useCase.execute(MSG as never);

    expect(escopo.equipeDoUsuario).toHaveBeenCalledTimes(1);
  });
});

/**
 * FALHA AO LER A EQUIPE NAO PODE VIRAR SILENCIO — 30/11/2026.
 *
 * ============================================================================
 * DEFEITO QUE EU MESMO INTRODUZI NO MESMO DIA, ao icar a leitura da equipe
 * para fora da montagem (ela passou a servir a dois montadores).
 *
 * A leitura ficou ANTES do `try`. O `EscopoVendasService` vai ao banco, e
 * banco falha: com a leitura fora do try, a excecao sobe por `execute()` em
 * vez de virar a frase de desculpa — e o webhook ignora o que nao tem texto.
 * A gestora ficaria esperando depois de ter visto o "digitando...", que e
 * EXATAMENTE a classe de defeito que este arquivo documenta em 09/10.
 *
 * Dentro do try, o mesmo erro vira "Nao consegui consultar isso agora", que e
 * ruim mas e resposta.
 * ============================================================================
 */
describe('ProcessarMensagemGestaoUseCase — a leitura da equipe que falha', () => {
  it('erro ao ler a equipe vira frase de desculpa, e não exceção', async () => {
    const llm = {
      chatComFerramentas: jest
        .fn()
        .mockResolvedValue({ texto: 'ok', tokens: 1 }),
      chat: jest.fn(),
    };

    const useCase = new ProcessarMensagemGestaoUseCase(
      { montar: jest.fn(() => ({})) } as never,
      { carregar: jest.fn(() => []), registrar: jest.fn() } as never,
      { possui: jest.fn().mockResolvedValue(true) } as never,
      {
        equipeDoUsuario: jest
          .fn()
          .mockRejectedValue(new Error('banco fora do ar')),
      } as never,
      {
        paraPrompt: jest.fn().mockResolvedValue(''),
        handlers: jest.fn(() => ({})),
      } as never,
      { handlers: jest.fn(() => ({})) } as never,
      {
        handlers: jest.fn(() => ({})),
        paraPrompt: jest.fn().mockResolvedValue(''),
      } as never,
      llm as never,
      { get: jest.fn(() => undefined) } as unknown as ConfigService,
      { execute: jest.fn().mockResolvedValue(null) } as never,
      {
        guardar: jest.fn(),
        guardarTexto: jest.fn(),
        pegar: jest.fn(),
        envelhecer: jest.fn(),
      } as never,
      // A agenda de quem nao vende — 10/12/2026. Mudos aqui: quem mede a
      // agenda monta os seus em `a-agenda-de-quem-nao-vende.spec.ts`.
      { execute: jest.fn() } as never,
      { daPessoa: jest.fn(async () => []) } as never,
      { handlers: jest.fn(() => ({})) } as never,
    );

    const r = await useCase.execute({
      usuarioId: 'ad-1',
      nome: 'Fernanda',
      role: 'ADMIN',
      texto: 'avisa as meninas',
    } as never);

    expect(r.motivo).toBe('falha_agente');
    expect(r.resposta.trim().length).toBeGreaterThan(0);
  });
});

/**
 * O CONTEXTO DO RECADO CHEGA NO PROMPT — 30/11/2026.
 *
 * ============================================================================
 * Pedido dele com estas palavras: *"quero que você entenda o contexto do que
 * está sendo conversado, para não ter que repetir novamente. Você não é um bot
 * com opções fechadas, é uma IA conversando com alguém."*
 *
 * Os três defeitos do dia tinham a mesma causa: a memória da conversa guarda o
 * TEXTO das mensagens e nada mais, então a agente não enxergava a prévia que
 * ela mesma mostrou. Pelo mesmo caminho dos combinados, agora enxerga.
 * ============================================================================
 */
describe('ProcessarMensagemGestaoUseCase — o recado pendente no prompt', () => {
  it('o rascunho vivo entra no system prompt, como os combinados', async () => {
    const llm = {
      chatComFerramentas: jest
        .fn()
        .mockResolvedValue({ texto: 'ok', tokens: 1 }),
      chat: jest.fn(),
    };
    const recados = {
      handlers: jest.fn(() => ({})),
      paraPrompt: jest
        .fn()
        .mockResolvedValue('RECADO JÁ PREPARADO, esperando a resposta dela:'),
    };

    const useCase = new ProcessarMensagemGestaoUseCase(
      { montar: jest.fn(() => ({})) } as never,
      { carregar: jest.fn(() => []), registrar: jest.fn() } as never,
      { possui: jest.fn().mockResolvedValue(true) } as never,
      { equipeDoUsuario: jest.fn().mockResolvedValue(null) } as never,
      {
        paraPrompt: jest.fn().mockResolvedValue(''),
        handlers: jest.fn(() => ({})),
      } as never,
      { handlers: jest.fn(() => ({})) } as never,
      recados as never,
      llm as never,
      { get: jest.fn(() => undefined) } as unknown as ConfigService,
      { execute: jest.fn().mockResolvedValue(null) } as never,
      {
        guardar: jest.fn(),
        guardarTexto: jest.fn(),
        pegar: jest.fn(),
        envelhecer: jest.fn(),
      } as never,
      // A agenda de quem nao vende — 10/12/2026. Mudos aqui: quem mede a
      // agenda monta os seus em `a-agenda-de-quem-nao-vende.spec.ts`.
      { execute: jest.fn() } as never,
      { daPessoa: jest.fn(async () => []) } as never,
      { handlers: jest.fn(() => ({})) } as never,
    );

    await useCase.execute({
      usuarioId: 'ad-1',
      nome: 'Lucas',
      role: 'ADMIN',
      texto: 'pode',
    } as never);

    expect(recados.paraPrompt).toHaveBeenCalledWith('ad-1');
    expect(llm.chatComFerramentas.mock.calls[0][0].system).toContain(
      'RECADO JÁ PREPARADO',
    );
  });
});
