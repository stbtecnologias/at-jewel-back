import { RotearMensagemInternaUseCase } from './rotear-mensagem-interna.use-case';
import { ProcessarFotoCatalogoUseCase } from './processar-foto-catalogo.use-case';
import { SessaoCatalogoService } from '../sessao-catalogo.service';
import { RecepcaoService } from '../recepcao.service';
import { RecepcionarUseCase } from './recepcionar.use-case';
import { MemoriaDeGrupoService } from '../memoria-de-grupo.service';

/**
 * O canal de foto de PEÇA, mudo — RF33, 20/10/2026.
 *
 * `temPecaMirada` em `false` é o valor certo para todo teste que não é sobre
 * ele: sem peça mirada, a imagem segue o caminho de sempre, que é o catálogo.
 */
const SEM_FOTO_DE_PECA = {
  temPecaMirada: () => false,
  anexarPenduradas: jest.fn().mockResolvedValue(null),
  quais: jest.fn().mockResolvedValue(null),
  mirar: jest.fn().mockResolvedValue(null),
  // A DEDUCAO tambem calada por padrao: ela so entra quando nenhum padrao
  // pegou, e nenhum destes testes e sobre ela.
  pedido: jest.fn().mockResolvedValue(null),
  foto: jest.fn().mockResolvedValue(null),
} as never;
/**
 * O caminho do PROMPT DE IMAGEM, mudo — 29/10/2026.
 *
 * Os dois em `false` sao o valor certo para todo teste que nao e sobre ele:
 * sem pedido de prompt e sem mira armada, a imagem segue o caminho de
 * sempre, que e o catalogo.
 */
const SEM_PROMPT_DE_IMAGEM = {
  falaDePromptDeImagem: () => false,
  temMira: () => false,
  // Ninguem com foto esperando a pergunta do codigo — 09/11/2026. `false`
  // aqui e o que faz a mensagem seguir reta, sem nem pagar o lookup de admin.
  temFotoDePromptEsperando: () => false,
  responderSobreOCodigo: jest.fn().mockResolvedValue(null),
  desarmarSeMudouDeAssunto: jest.fn(),
  doTexto: jest.fn().mockResolvedValue(null),
  daFoto: jest.fn().mockResolvedValue(null),
} as never;

/**
 * A conferencia da foto NAO participa destes testes: null quer dizer "nao
 * deu para conferir", e nesse caso a foto segue o caminho de sempre. Os testes
 * da recusa ficam no bloco proprio, mais abaixo.
 */
const CONFERENCIA_NULA = {
  disponivel: () => true,
  conferir: jest.fn().mockResolvedValue(null),
} as never;

/**
 * O roteador do canal interno.
 *
 * O QUE ESTES TESTES PROTEGEM sao duas invariantes que nao aparecem lendo o
 * codigo de cima para baixo:
 *
 * 1. A ORDEM. Vendedora e procurada ANTES da gestao. O papel VENDEDORA e opcao
 *    do seletor de usuarios, entao vendedora com login TEM linha em
 *    `admin_users`; invertida a ordem, bastaria ela cadastrar o proprio celular
 *    para cair no canal que enxerga a equipe inteira.
 *
 * 2. A CATRACA DO CUSTO. Transcricao so acontece depois de reconhecer alguem.
 *    Audio de estranho nao pode custar um centavo.
 */
describe('RotearMensagemInternaUseCase', () => {
  const VENDEDORA = {
    id: 'vd-1',
    nome: 'Marina Albuquerque',
    codigoErp: 'SEED-VD01',
  };
  const ADMIN = { id: 'ad-1', nome: 'Lucas Barbosa', role: 'ADMIN' };

  const AUDIO = {
    url: 'http://waha:3000/api/files/default/abc.oga',
    mimetype: 'audio/ogg; codecs=opus',
    segundos: 5,
  };

  let identificarVendedora: { execute: jest.Mock };
  let identificarAdmin: { execute: jest.Mock };
  let canalVendedora: { execute: jest.Mock };
  let canalGestao: { execute: jest.Mock };
  let canalCatalogo: {
    foto: jest.Mock;
    resposta: jest.Mock;
    temFotoEsperando: jest.Mock;
    temFotoEmAprovacao: jest.Mock;
    lembreteDaAprovacao: jest.Mock;
    falaDeFotosPendentes: jest.Mock;
    fotosPendentes: jest.Mock;
    temFotoComFalha: jest.Mock;
    tentarDeNovo: jest.Mock;
    temFotoTratavel: jest.Mock;
    tratarAPedido: jest.Mock;
    aprovacao: jest.Mock;
    temCodigoEsperando: jest.Mock;
    esperandoConsulta: jest.Mock;
    pedirConsulta: jest.Mock;
    consulta: jest.Mock;
    codigo: jest.Mock;
    buscarPeca: jest.Mock;
    conversa: jest.Mock;
    conversaAberta: jest.Mock;
    continuarConversa: jest.Mock;
    falaDeMandarFoto: jest.Mock;
    falaDeConsultar: jest.Mock;
    falaDeCatalogos: jest.Mock;
    consultarAgora: jest.Mock;
    intencao: jest.Mock;
  };
  let whatsapp: {
    baixarMidia: jest.Mock;
    numeroDoAgente: jest.Mock;
    iniciarDigitando: jest.Mock;
    pararDigitando: jest.Mock;
  };
  let transcricao: { transcrever: jest.Mock; disponivel: jest.Mock };
  /** RF9 — o leitor abre o arquivo; a analise o le SEM ferramenta nenhuma. */
  let leitor: { ler: jest.Mock };
  let analise: { analisar: jest.Mock };
  let useCase: RotearMensagemInternaUseCase;

  beforeEach(() => {
    identificarVendedora = { execute: jest.fn().mockResolvedValue(null) };
    identificarAdmin = { execute: jest.fn().mockResolvedValue(null) };
    canalVendedora = {
      execute: jest
        .fn()
        .mockResolvedValue({ resposta: 'da elena', motivo: 'conversa' }),
    };
    canalGestao = {
      execute: jest
        .fn()
        .mockResolvedValue({ resposta: 'da anastasia', motivo: 'conversa' }),
    };
    // Sem foto esperando por padrao: o fluxo de texto continua indo para os
    // dois agentes de sempre, que e o que os testes daqui verificam.
    canalCatalogo = {
      foto: jest.fn().mockResolvedValue({
        resposta: 'foto guardada',
        motivo: 'foto_guardada',
      }),
      resposta: jest.fn().mockResolvedValue({
        resposta: 'classificada',
        motivo: 'fotos_classificadas',
      }),
      temFotoEsperando: jest.fn(() => false),
      temFotoEmAprovacao: jest.fn(() => false),
      lembreteDaAprovacao: jest.fn(async () => null),
      falaDeFotosPendentes: jest.fn(() => false),
      fotosPendentes: jest.fn(),
      temFotoComFalha: jest.fn(() => false),
      tentarDeNovo: jest.fn().mockResolvedValue(null),
      temFotoTratavel: jest.fn(() => false),
      tratarAPedido: jest.fn().mockResolvedValue(null),
      aprovacao: jest.fn().mockResolvedValue(null),
      temCodigoEsperando: jest.fn(() => false),
      esperandoConsulta: jest.fn(() => false),
      pedirConsulta: jest.fn(() => ({
        resposta: 'qual peca?',
        motivo: 'catalogo_consulta_pedida',
      })),
      consulta: jest.fn().mockResolvedValue(null),
      codigo: jest.fn().mockResolvedValue(null),
      buscarPeca: jest.fn().mockResolvedValue(null),
      conversa: jest.fn().mockResolvedValue({
        resposta: 'do catalogo',
        motivo: 'catalogo_conversa',
      }),
      conversaAberta: jest.fn(() => false),
      continuarConversa: jest.fn().mockResolvedValue(null),
      falaDeMandarFoto: jest.fn(() => false),
      falaDeConsultar: jest.fn(() => false),
      falaDeCatalogos: jest.fn(() => false),
      consultarAgora: jest.fn().mockResolvedValue({
        resposta: 'qual peca?',
        motivo: 'catalogo_consulta_pedida',
      }),
      intencao: jest.fn().mockResolvedValue({
        resposta: 'pode mandar',
        motivo: 'catalogo_intencao',
      }),
    };
    whatsapp = {
      baixarMidia: jest.fn(),
      // O numero do outro agente, para a frase do desvio — ver "dois numeros".
      numeroDoAgente: jest.fn().mockResolvedValue('558598490118'),
      // O "digitando..." de 08/10: o roteador liga antes do trabalho lento
      // e desliga num finally. Dublado porque o que se testa aqui e o
      // roteamento, nao a presenca.
      iniciarDigitando: jest.fn(),
      pararDigitando: jest.fn(),
    };
    transcricao = { transcrever: jest.fn(), disponivel: jest.fn(() => true) };
    // RF9 — o leitor abre o arquivo, a analise o le SEM ferramenta. Por
    // padrao nenhum teste manda documento, e ai nenhum dos dois e tocado.
    leitor = { ler: jest.fn() };
    analise = { analisar: jest.fn() };

    useCase = new RotearMensagemInternaUseCase(
      identificarVendedora as never,
      identificarAdmin as never,
      canalVendedora as never,
      canalGestao as never,
      canalCatalogo as never,
      new RecepcionarUseCase(new RecepcaoService()),
      whatsapp as never,
      transcricao,
      new MemoriaDeGrupoService(),
      leitor as never,
      analise as never,
      SEM_FOTO_DE_PECA,
      SEM_PROMPT_DE_IMAGEM,
    );
  });

  /**
   * A ANASTASIA EM GRUPO — 30/09/2026, pedido do Lucas.
   *
   * ========================================================================
   * DUAS INVARIANTES, E A SEGUNDA E A QUE NAO SE VE LENDO O CODIGO.
   *
   * 1. SEM MENCAO, NADA ACONTECE. Nao e so "nao responde": nao transcreve
   *    audio, nao reconhece ninguem, nao chama o modelo. Um grupo movimentado
   *    nao pode virar conta — e a guarda tem de ser a PRIMEIRA linha, senao
   *    cada mensagem do grupo paga um lookup antes de ser descartada.
   *
   * 2. QUEM FALOU E O AUTOR, NAO O CHAT. Em conversa direta os dois sao a
   *    mesma coisa, e o canal inteiro foi escrito em cima disso. Num grupo,
   *    procurar um admin com o telefone do grupo nao acha ninguem, nunca —
   *    e o sintoma seria "ela ignora todo mundo no grupo", sem erro nenhum.
   * ========================================================================
   */
  describe('em grupo', () => {
    const grupo = (mencionada: boolean) => ({
      de: '120363111111111111@g.us',
      texto: 'qual o faturamento da semana?',
      grupo: {
        autor: '558586467241@c.us',
        mencionados: mencionada ? ['158205808246878@lid'] : [],
        mencionada,
      },
    });

    it('sem menção, fica calada — e não gasta nem um lookup', async () => {
      const r = await useCase.execute(grupo(false));

      expect(r.resposta).toBeNull();
      expect(r.motivo).toBe('ignorado_grupo_sem_mencao');
      expect(identificarVendedora.execute).not.toHaveBeenCalled();
      expect(identificarAdmin.execute).not.toHaveBeenCalled();
      expect(canalGestao.execute).not.toHaveBeenCalled();
    });

    it('sem menção, áudio de grupo não é transcrito', async () => {
      await useCase.execute({ ...grupo(false), texto: '', audio: AUDIO });

      expect(transcricao.transcrever).not.toHaveBeenCalled();
    });

    /* O reconhecimento usa o AUTOR. Com o telefone do grupo nao acharia
     * ninguem, e a agente ignoraria todo mundo sem dizer por que. */
    it('mencionada, reconhece quem FALOU e não o grupo', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);

      await useCase.execute(grupo(true));

      expect(identificarAdmin.execute).toHaveBeenCalledWith('558586467241');
    });

    it('mencionada por quem NÃO tem cadastro, continua calada', async () => {
      identificarVendedora.execute.mockResolvedValue(null);
      identificarAdmin.execute.mockResolvedValue(null);

      const r = await useCase.execute(grupo(true));

      expect(canalGestao.execute).not.toHaveBeenCalled();
      expect(r.resposta).toBeNull();
    });

    /* A conversa do grupo e UMA SO — senao o "e das outras?" do segundo a
     * falar chegaria sem o assunto do primeiro, dentro de uma conversa que
     * ele acabou de ler na tela. */
    it('a memória da conversa é do GRUPO, não de cada pessoa', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);

      await useCase.execute(grupo(true));

      expect(canalGestao.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          conversaId: 'grupo:120363111111111111@g.us',
          // O escopo continua sendo de QUEM MENCIONOU.
          usuarioId: 'ad-1',
          role: 'ADMIN',
        }),
      );
    });

    /*
     * O caso que o primeiro teste do Lucas pegou, em 30/09: ele mandou a
     * pergunta numa mensagem e a mencao na seguinte. Sozinha, a mencao vira
     * texto vazio depois da limpeza — e vazio ia calado para o modelo.
     */
    it('menção sozinha numa sala vazia pede o que a pessoa precisa', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);

      const r = await useCase.execute({ ...grupo(true), texto: '' });

      expect(r.motivo).toBe('grupo_mencao_sem_pergunta');
      expect(r.resposta).toContain('Me diz o que você precisa');
      // Canja: nao paga uma chamada ao modelo para descobrir que nao ha
      // pergunta.
      expect(canalGestao.execute).not.toHaveBeenCalled();
    });

    /* E o default-deny vale tambem aqui: mencao sozinha de quem nao tem
     * cadastro nao pode revelar que ha uma agente escutando. */
    it('menção sozinha de quem não tem cadastro continua no silêncio', async () => {
      identificarAdmin.execute.mockResolvedValue(null);

      const r = await useCase.execute({ ...grupo(true), texto: '' });

      expect(r.resposta).toBeNull();
      expect(r.motivo).toBe('ignorado_remetente_desconhecido');
    });

    /*
     * ESTE E O PEDIDO DO LUCAS em 30/09: "voce nao esta lendo o contexto da
     * conversa, da para saber o que quer". Com a sala ouvida, a mencao
     * sozinha depois de uma pergunta deixa de ser um beco.
     */
    describe('ouvindo a sala', () => {
      const comNome = (mencionada: boolean, texto: string, extra = {}) => {
        const base = grupo(mencionada);
        return {
          ...base,
          texto,
          grupo: { ...base.grupo, autorNome: 'Lucas', ...extra },
        };
      };

      it('guarda a mensagem SEM menção, e continua sem responder', async () => {
        const r = await useCase.execute(
          comNome(false, 'qual o faturamento da semana?'),
        );

        expect(r.resposta).toBeNull();
        expect(canalGestao.execute).not.toHaveBeenCalled();
      });

      it('e depois a menção sozinha responde AO QUE FICOU PENDENTE', async () => {
        identificarAdmin.execute.mockResolvedValue(ADMIN);

        await useCase.execute(comNome(false, 'qual o faturamento da semana?'));
        const r = await useCase.execute(comNome(true, ''));

        // Deixou de ser a frase de canja: agora ela tem o que ler.
        expect(r.motivo).not.toBe('grupo_mencao_sem_pergunta');
        expect(canalGestao.execute).toHaveBeenCalledWith(
          expect.objectContaining({
            contexto: ['Lucas: qual o faturamento da semana?'],
          }),
        );
      });

      /* A mensagem que acabou de chegar ja viaja como a pergunta — no
       * contexto ela apareceria duas vezes. */
      it('a mensagem que chegou não se repete no contexto', async () => {
        identificarAdmin.execute.mockResolvedValue(ADMIN);

        await useCase.execute(comNome(false, 'primeira'));
        await useCase.execute(comNome(true, 'e das outras?'));

        expect(canalGestao.execute).toHaveBeenCalledWith(
          expect.objectContaining({ contexto: ['Lucas: primeira'] }),
        );
      });

      /* A mira: responder citando uma mensagem diz exatamente a qual. */
      it('a mensagem CITADA abre o contexto', async () => {
        identificarAdmin.execute.mockResolvedValue(ADMIN);

        await useCase.execute(comNome(false, 'linha antiga'));
        await useCase.execute(
          comNome(true, 'resolve isso', { citada: 'o pedido da Marina' }),
        );

        expect(canalGestao.execute).toHaveBeenCalledWith(
          expect.objectContaining({
            contexto: [
              '(respondendo a) o pedido da Marina',
              'Lucas: linha antiga',
            ],
          }),
        );
      });

      it('no privado não há sala nenhuma para ouvir', async () => {
        identificarAdmin.execute.mockResolvedValue(ADMIN);

        await useCase.execute({
          de: '558586467241@c.us',
          texto: 'qual o faturamento da semana?',
        });

        expect(canalGestao.execute).toHaveBeenCalledWith(
          expect.not.objectContaining({ contexto: expect.anything() }),
        );
      });
    });

    it('no privado não há `conversaId` — nada mudou para a conversa direta', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);

      await useCase.execute({
        de: '558586467241@c.us',
        texto: 'qual o faturamento da semana?',
      });

      expect(canalGestao.execute).toHaveBeenCalledWith(
        expect.not.objectContaining({ conversaId: expect.anything() }),
      );
    });
  });

  /**
   * ======================================================================
   * A GESTAO PASSOU A SER CONSULTADA TAMBEM — 07/10/2026.
   *
   * Ate aqui a pergunta de gestao so era feita quando a de vendedora
   * falhava, e o teste guardava essa ordem. A regra mudou por decisao do
   * Lucas: a Nathalia e gerente de vendas E vendedora, com UM numero — o da
   * Helena. Parando na primeira resposta, metade do trabalho dela ficava
   * sem canal.
   *
   * O QUE O TESTE GUARDA AGORA e o que nao pode mudar: a vendedora continua
   * sendo atendida pela Helena, e nao pela gestao. Acumular ferramentas e
   * uma coisa; trocar de canal e outra, e essa continua proibida.
   * ======================================================================
   */
  it('vendedora vai para a Elena, mesmo tendo login de gestao', async () => {
    identificarVendedora.execute.mockResolvedValue(VENDEDORA);

    const r = await useCase.execute({
      de: '558586467241@c.us',
      texto: 'minha agenda?',
    });

    expect(r.resposta).toBe('da elena');
    expect(canalGestao.execute).not.toHaveBeenCalled();
  });

  /**
   * ========================================================================
   * A FOTO DA PECA ATRAVESSA O ROTEADOR — 08/10/2026.
   *
   * Pergunta do Lucas: a Nathalia consegue puxar, pela Helena, a lista de
   * peças até 10 mil COM FOTO? A cadeia tem seis elos — schema da
   * ferramenta, handler, despacho, canal, roteador e controller — e os
   * cinco primeiros tinham teste. **Este, não.**
   *
   * E o roteador é onde a perda seria mais silenciosa: ele devolve o
   * resultado do canal, e bastaria alguém reconstruir o objeto (para
   * acrescentar um campo, trocar o motivo) para as fotos ficarem para trás.
   * A resposta de texto continuaria chegando, a foto não — e foi exatamente
   * esse o defeito de 07/10, quando ela anunciava a foto e nada vinha.
   * ========================================================================
   */
  it('as fotos da peça atravessam o roteador, vindas da Elena', async () => {
    identificarVendedora.execute.mockResolvedValue(VENDEDORA);
    const foto = {
      codigo: 'AN22083',
      conteudo: Buffer.from('jpeg'),
      mime: 'image/jpeg',
      legenda: 'ANEL SOLITARIO',
    };
    canalVendedora.execute.mockResolvedValue({
      resposta: 'Segue a lista até 10 mil.',
      motivo: 'conversa',
      fotos: [foto],
    });

    const r = await useCase.execute({
      de: '558586467241@c.us',
      texto: 'me monta uma tabela de peças até 10 mil com foto',
      agente: 'ELENA',
    });

    expect(r.resposta).toContain('até 10 mil');
    expect(r.fotos).toEqual([foto]);
  });

  it('quem e VENDEDORA e tambem tem login continua na Elena', async () => {
    // O caso que a ordem existe para resolver.
    identificarVendedora.execute.mockResolvedValue(VENDEDORA);
    identificarAdmin.execute.mockResolvedValue(ADMIN);

    // COM CONTEUDO, e nao "oi": desde 15/09/2026 a saudacao sozinha e
    // respondida pela recepcao, e o que este teste protege e o DESTINO de
    // quem tem os dois papeis. A saudacao dela tem teste proprio, mais abaixo.
    const r = await useCase.execute({
      de: '558586467241@c.us',
      texto: 'como estão minhas vendas?',
    });

    expect(r.resposta).toBe('da elena');
    expect(canalGestao.execute).not.toHaveBeenCalled();
  });

  it('gestao vai para a Anastasia, com o nome de quem escreveu', async () => {
    identificarAdmin.execute.mockResolvedValue(ADMIN);

    const r = await useCase.execute({
      de: '558586467241@c.us',
      texto: 'agenda da Marina?',
    });

    expect(r.resposta).toBe('da anastasia');
    expect(canalGestao.execute).toHaveBeenCalledWith({
      usuarioId: 'ad-1',
      nome: 'Lucas Barbosa',
      role: 'ADMIN',
      texto: 'agenda da Marina?',
    });
    expect(canalVendedora.execute).not.toHaveBeenCalled();
  });

  it('desconhecido: silencio, sem LLM nenhum', async () => {
    const r = await useCase.execute({ de: '5511999999999@c.us', texto: 'oi' });

    expect(r.resposta).toBeNull();
    expect(r.motivo).toBe('ignorado_remetente_desconhecido');
    expect(canalVendedora.execute).not.toHaveBeenCalled();
    expect(canalGestao.execute).not.toHaveBeenCalled();
  });

  /**
   * ========================================================================
   * O "DIGITANDO..." — 08/10/2026, pedido do Lucas.
   *
   * Quem manda e espera não sabe se chegou: uma resposta leva vários
   * segundos, e sem sinal nenhum o silêncio e a falha são indistinguíveis.
   *
   * MAS O INDICADOR É UMA CONFIRMAÇÃO DE QUE EXISTE ALGUÉM DESTE LADO, que
   * é exatamente o que o silêncio para número desconhecido existe para não
   * dar. Por isso ele só começa DEPOIS do reconhecimento — e o primeiro
   * teste abaixo é o que guarda isso.
   * ========================================================================
   */
  describe('digitando', () => {
    /* ESTE É O TESTE. O resto é contorno. */
    it('desconhecido NÃO vê digitando — seria confirmar que há um canal aqui', async () => {
      await useCase.execute({ de: '5511999999999@c.us', texto: 'oi' });

      expect(whatsapp.iniciarDigitando).not.toHaveBeenCalled();
      expect(whatsapp.pararDigitando).not.toHaveBeenCalled();
    });

    it('vendedora reconhecida vê digitando, e ele PARA no fim', async () => {
      identificarVendedora.execute.mockResolvedValue(VENDEDORA);

      await useCase.execute({ de: '558586467241@c.us', texto: 'minha agenda?' });

      expect(whatsapp.iniciarDigitando).toHaveBeenCalledWith(
        '558586467241@c.us',
        undefined,
      );
      expect(whatsapp.pararDigitando).toHaveBeenCalledWith(
        '558586467241@c.us',
        undefined,
      );
    });

    it('gestão também', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);

      await useCase.execute({ de: '558586467241@c.us', texto: 'como foi a semana?' });

      expect(whatsapp.iniciarDigitando).toHaveBeenCalled();
      expect(whatsapp.pararDigitando).toHaveBeenCalled();
    });

    /**
     * SAI PELA SESSAO QUE VAI RESPONDER, e com dois numeros isso importa: o
     * "digitando" da Anastasia no chat da Helena apareceria no numero errado
     * — ou em nenhum. O `agente` vem do roteador junto da mensagem, e e o
     * mesmo que o controller usa no `enviarTexto`.
     */
    it('na Helena, o digitando sai pela sessão da ELENA', async () => {
      identificarVendedora.execute.mockResolvedValue(VENDEDORA);

      await useCase.execute({
        de: '558586467241@c.us',
        texto: 'minha agenda?',
        agente: 'ELENA',
      });

      expect(whatsapp.iniciarDigitando).toHaveBeenCalledWith(
        '558586467241@c.us',
        'ELENA',
      );
      expect(whatsapp.pararDigitando).toHaveBeenCalledWith(
        '558586467241@c.us',
        'ELENA',
      );
    });

    it('na Anastasia, pela dela', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);

      await useCase.execute({
        de: '558586467241@c.us',
        texto: 'como foi a semana?',
        agente: 'ANASTASIA',
      });

      expect(whatsapp.iniciarDigitando).toHaveBeenCalledWith(
        '558586467241@c.us',
        'ANASTASIA',
      );
    });

    /**
     * O `finally` É O PONTO: se o canal lançar e o indicador ficar ligado,
     * ela vê a agente "digitando" uma mensagem que nunca vem — e manda de
     * novo achando que não chegou.
     */
    it('canal que lança ainda assim apaga o digitando', async () => {
      identificarVendedora.execute.mockResolvedValue(VENDEDORA);
      canalVendedora.execute.mockRejectedValue(new Error('modelo fora'));

      await expect(
        useCase.execute({ de: '558586467241@c.us', texto: 'minha agenda?' }),
      ).rejects.toThrow('modelo fora');

      expect(whatsapp.pararDigitando).toHaveBeenCalled();
    });

    /**
     * EM GRUPO, NÃO. O indicador apareceria para a sala inteira, e a regra do
     * grupo é falar só quando mencionada — "digitando" para todos seria
     * presença constante onde se pediu discrição.
     */
    it('em grupo não digita, mesmo sendo mencionada', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);

      await useCase.execute({
        de: '5585111@g.us',
        texto: 'como foi a semana?',
        grupo: {
          autor: '558586467241@c.us',
          mencionados: [],
          mencionada: true,
        },
      });

      expect(whatsapp.iniciarDigitando).not.toHaveBeenCalled();
    });
  });

  it('audio de desconhecido nao baixa nem transcreve — custo zero', async () => {
    const r = await useCase.execute({
      de: '5511999999999@c.us',
      texto: '',
      audio: AUDIO,
    });

    expect(r.resposta).toBeNull();
    expect(whatsapp.baixarMidia).not.toHaveBeenCalled();
    expect(transcricao.transcrever).not.toHaveBeenCalled();
  });

  it('audio da gestao vira texto e chega a Anastasia como se fosse digitado', async () => {
    identificarAdmin.execute.mockResolvedValue(ADMIN);
    whatsapp.baixarMidia.mockResolvedValue({
      conteudo: Buffer.from('ogg'),
      mimetype: 'audio/ogg',
    });
    transcricao.transcrever.mockResolvedValue('como foi a semana da equipe?');

    await useCase.execute({ de: '558586467241@c.us', texto: '', audio: AUDIO });

    expect(canalGestao.execute).toHaveBeenCalledWith({
      usuarioId: 'ad-1',
      nome: 'Lucas Barbosa',
      role: 'ADMIN',
      texto: 'como foi a semana da equipe?',
    });
  });

  it('audio da vendedora tambem vira texto antes de despachar', async () => {
    identificarVendedora.execute.mockResolvedValue(VENDEDORA);
    whatsapp.baixarMidia.mockResolvedValue({
      conteudo: Buffer.from('ogg'),
      mimetype: 'audio/ogg',
    });
    transcricao.transcrever.mockResolvedValue('minha agenda hoje?');

    await useCase.execute({ de: '558586467241@c.us', texto: '', audio: AUDIO });

    expect(canalVendedora.execute).toHaveBeenCalledWith({
      de: '558586467241@c.us',
      texto: 'minha agenda hoje?',
    });
  });

  /**
   * ========================================================================
   * O ARQUIVO QUE A GESTAO MANDA — RF9, 08/10/2026.
   *
   * O alinhamento de 07/10 pediu que ela pudesse mandar planilha e PDF para
   * analise. Medido no mesmo dia: documento chegava e era DESCARTADO na
   * borda, de proposito — nao era a agente nao entender, o arquivo nao
   * passava da porta.
   *
   * AQUI SE PROVA A ORDEM: baixar e ler custa, e acontece depois do
   * reconhecimento. E a estrutura chega ROTULADA, para a agente nao citar
   * numero de arquivo como numero do sistema.
   * ========================================================================
   */
  describe('documento (RF9)', () => {
    const DOC = {
      url: 'http://waha:3000/api/files/default/x.xlsx',
      mimetype:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      nome: 'Posicao de estoque.xlsx',
    };

    function arquivoChega() {
      whatsapp.baixarMidia.mockResolvedValue({
        conteudo: Buffer.from('xlsx'),
        mimetype: DOC.mimetype,
      });
      leitor.ler.mockResolvedValue({ texto: 'Codigo | Valor\nAN1 | 100' });
      analise.analisar.mockResolvedValue({
        resumo: 'Posição de estoque, 2 colunas, 1 linha. Total R$ 100.',
      });
    }

    /* ESTE É O TESTE. O resto é contorno. */
    it('a gestão manda planilha e a estrutura chega à Anastasia, rotulada', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);
      arquivoChega();

      await useCase.execute({
        de: '558586467241@c.us',
        texto: 'qual o markup disso?',
        documento: DOC,
      });

      const enviado = canalGestao.execute.mock.calls[0][0] as { texto: string };
      // A pergunta dela primeiro...
      expect(enviado.texto.indexOf('markup')).toBeLessThan(
        enviado.texto.indexOf('Total R$ 100'),
      );
      // ...e a estrutura DIZ que é do arquivo. Sem o rótulo, a agente trataria
      // as linhas do relatório como coisa que ela mesma sabe.
      expect(enviado.texto).toMatch(/NAO e dado do sistema/i);
      expect(enviado.texto).toContain('Total R$ 100');
    });

    it('o nome do arquivo vai ao leitor — é a pista de tipo quando o mime não ajuda', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);
      arquivoChega();

      await useCase.execute({
        de: '558586467241@c.us',
        texto: 'x',
        documento: { ...DOC, mimetype: 'application/octet-stream' },
      });

      expect(leitor.ler).toHaveBeenCalledWith(
        expect.objectContaining({ nome: 'Posicao de estoque.xlsx' }),
      );
    });

    /**
     * A VENDEDORA NAO MANDA ARQUIVO, e ouve isso. Silencio foi o defeito do
     * audio em 21/08: quem mandava nao recebia resposta nenhuma e nem sabia
     * por que.
     */
    it('vendedora que manda arquivo ouve que não dá — e nenhum canal é chamado', async () => {
      identificarVendedora.execute.mockResolvedValue(VENDEDORA);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'olha essa planilha',
        documento: DOC,
      });

      expect(r.motivo).toBe('documento_sem_permissao');
      expect(r.resposta).toMatch(/não consigo ler arquivo/i);
      expect(canalVendedora.execute).not.toHaveBeenCalled();
      expect(canalGestao.execute).not.toHaveBeenCalled();
      // E NAO GASTOU NADA: nem download, nem leitura, nem chamada ao modelo.
      expect(whatsapp.baixarMidia).not.toHaveBeenCalled();
      expect(leitor.ler).not.toHaveBeenCalled();
      expect(analise.analisar).not.toHaveBeenCalled();
    });

    it('download que falha vira frase, não silêncio', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);
      whatsapp.baixarMidia.mockResolvedValue(null);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'olha isso',
        documento: DOC,
      });

      expect(r.motivo).toBe('documento_download_falhou');
      expect(r.resposta).toMatch(/não consegui baixá-lo/i);
      expect(canalGestao.execute).not.toHaveBeenCalled();
    });

    it('arquivo sem URL nem tenta baixar', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'olha isso',
        documento: { ...DOC, url: null },
      });

      expect(r.motivo).toBe('documento_sem_arquivo');
      expect(whatsapp.baixarMidia).not.toHaveBeenCalled();
    });

    it('arquivo que não dá para ler: ela ouve o motivo do leitor', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);
      whatsapp.baixarMidia.mockResolvedValue({
        conteudo: Buffer.from('x'),
        mimetype: 'application/zip',
      });
      leitor.ler.mockResolvedValue({
        aviso: 'Esse arquivo chegou como application/zip e eu nao consigo ler.',
      });
      analise.analisar.mockResolvedValue({
        falha: 'Esse arquivo chegou como application/zip e eu nao consigo ler.',
      });

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'olha isso',
        documento: { ...DOC, mimetype: 'application/zip' },
      });

      expect(r.motivo).toBe('documento_nao_lido');
      expect(r.resposta).toContain('application/zip');
      expect(canalGestao.execute).not.toHaveBeenCalled();
    });

    it('arquivo sem legenda: a agente recebe o pedido de dizer o que há nele', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);
      arquivoChega();

      await useCase.execute({
        de: '558586467241@c.us',
        texto: '',
        documento: DOC,
      });

      const enviado = canalGestao.execute.mock.calls[0][0] as { texto: string };
      expect(enviado.texto).toMatch(/o que há neste arquivo/i);
    });
  });

  it('audio longo demais e recusado ANTES de baixar', async () => {
    identificarAdmin.execute.mockResolvedValue(ADMIN);

    const r = await useCase.execute({
      de: '558586467241@c.us',
      texto: '',
      audio: { ...AUDIO, segundos: 600 },
    });

    expect(whatsapp.baixarMidia).not.toHaveBeenCalled();
    expect(r.motivo).toBe('audio_nao_entendido');
    expect(r.resposta).toContain('escrito');
  });

  it('texto digitado tem precedencia sobre audio', async () => {
    identificarVendedora.execute.mockResolvedValue(VENDEDORA);

    await useCase.execute({
      de: '558586467241@c.us',
      texto: 'oi',
      audio: AUDIO,
    });

    expect(transcricao.transcrever).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // Aprovacao da foto tratada
  // -------------------------------------------------------------------------

  it('com foto esperando aprovacao, o "aprovo" precede os dois agentes', async () => {
    canalCatalogo.temFotoEmAprovacao.mockReturnValue(true);
    canalCatalogo.aprovacao.mockResolvedValue({
      resposta: 'BR26252 aprovada',
      motivo: 'foto_aprovada',
    });
    identificarAdmin.execute.mockResolvedValue(ADMIN);

    const r = await useCase.execute({
      de: '558586467241@c.us',
      texto: 'aprovo',
    });

    expect(r.motivo).toBe('foto_aprovada');
    expect(canalGestao.execute).not.toHaveBeenCalled();
  });

  it('texto que nao era aprovacao volta para a Anastasia', async () => {
    // A invariante: `null` do canal de catalogo significa "nao era comigo".
    canalCatalogo.temFotoEmAprovacao.mockReturnValue(true);
    canalCatalogo.aprovacao.mockResolvedValue(null);
    identificarAdmin.execute.mockResolvedValue(ADMIN);

    const r = await useCase.execute({
      de: '558586467241@c.us',
      texto: 'quanto vendi hoje?',
    });

    expect(r.resposta).toBe('da anastasia');
  });

  it('a catraca da aprovacao nao inverte a ordem: vendedora continua primeiro', async () => {
    // Sem nada pendente, "aprovo" de vendedora nao vira aprovacao de
    // catalogo — e o que impede vendedora com login de cair no canal amplo.
    //
    // A CONSULTA DE ADMIN DEIXOU DE SER PROIBIDA aqui em 07/10/2026: ela
    // passou a acontecer sempre, para quem acumula os dois papeis receber
    // os dois conjuntos. O que o teste guarda e o DESTINO, que nao mudou.
    identificarVendedora.execute.mockResolvedValue(VENDEDORA);

    await useCase.execute({ de: '558586467241@c.us', texto: 'aprovo' });

    expect(canalCatalogo.aprovacao).not.toHaveBeenCalled();
    expect(canalVendedora.execute).toHaveBeenCalled();
  });

  it('o codigo da peca precede os agentes, e nao vira pergunta de vendas', async () => {
    // O caso real de 01/09: a confirmação da foto convidava a mandar o código,
    // e o "BR26252" caía na Anastasia — que respondia que o código não dizia
    // nada sozinho.
    canalCatalogo.temCodigoEsperando.mockReturnValue(true);
    canalCatalogo.codigo.mockResolvedValue({
      resposta: 'BR26252 · BRINCO RUBI',
      motivo: 'codigo_anotado',
    });
    identificarAdmin.execute.mockResolvedValue(ADMIN);

    const r = await useCase.execute({
      de: '558586467241@c.us',
      texto: 'Br26252',
    });

    expect(r.motivo).toBe('codigo_anotado');
    expect(canalGestao.execute).not.toHaveBeenCalled();
  });

  it('a descricao da peca vira lista, e nao pergunta para a Anastasia', async () => {
    // Quem esta com a peca na mao nem sempre tem o codigo a vista.
    canalCatalogo.temCodigoEsperando.mockReturnValue(true);
    canalCatalogo.buscarPeca.mockResolvedValue({
      resposta: 'Achei 2. Qual delas?',
      motivo: 'busca_com_opcoes',
    });
    identificarAdmin.execute.mockResolvedValue(ADMIN);

    const r = await useCase.execute({
      de: '558586467241@c.us',
      texto: 'anel de esmeralda ouro branco',
    });

    expect(r.motivo).toBe('busca_com_opcoes');
    expect(canalGestao.execute).not.toHaveBeenCalled();
  });

  it('a busca e a ULTIMA a olhar: o `aprovo` nao vira termo de busca', async () => {
    // A ordem e o que torna a busca segura. Invertida, um "aprovo" com foto
    // esperando codigo seria procurado no catalogo de produtos.
    canalCatalogo.temCodigoEsperando.mockReturnValue(true);
    canalCatalogo.temFotoEmAprovacao.mockReturnValue(true);
    canalCatalogo.aprovacao.mockResolvedValue({
      resposta: 'BR26252 aprovada.',
      motivo: 'foto_aprovada',
    });
    identificarAdmin.execute.mockResolvedValue(ADMIN);

    const r = await useCase.execute({
      de: '558586467241@c.us',
      texto: 'aprovo',
    });

    expect(r.motivo).toBe('foto_aprovada');
    expect(canalCatalogo.buscarPeca).not.toHaveBeenCalled();
  });

  // 16/09/2026: os creditos da OpenAI acabaram e a foto ficou sem tratar. A
  // mensagem manda responder "tenta de novo" — e o texto tem de chegar ao
  // canal do catalogo mesmo sem codigo nem aprovacao pendurados.
  it('com foto que a IA nao tratou, "tenta de novo" refaz — e nao vai para a Anastasia', async () => {
    canalCatalogo.temFotoComFalha.mockReturnValue(true);
    canalCatalogo.tentarDeNovo.mockResolvedValue({
      resposta: 'Tentando de novo — te mando em instantes.',
      motivo: 'foto_refazendo',
    });
    identificarAdmin.execute.mockResolvedValue(ADMIN);

    const r = await useCase.execute({
      de: '558586467241@c.us',
      texto: 'tenta de novo',
    });

    expect(r.motivo).toBe('foto_refazendo');
    expect(canalCatalogo.aprovacao).not.toHaveBeenCalled();
    expect(canalGestao.execute).not.toHaveBeenCalled();
  });

  it('com foto que falhou, outro texto segue o caminho de sempre', async () => {
    canalCatalogo.temFotoComFalha.mockReturnValue(true);
    identificarAdmin.execute.mockResolvedValue(ADMIN);

    const r = await useCase.execute({
      de: '558586467241@c.us',
      texto: 'quanto vendi hoje?',
    });

    expect(canalCatalogo.tentarDeNovo).toHaveBeenCalled();
    expect(r.resposta).toBe('da anastasia');
  });

  it('texto que nao era busca nem veredito segue para a Anastasia', async () => {
    // A borda oposta, e a mais cara: engolir a pergunta dela faz a duvida
    // morrer sem nunca chegar a quem responde.
    canalCatalogo.temCodigoEsperando.mockReturnValue(true);
    identificarAdmin.execute.mockResolvedValue(ADMIN);

    const r = await useCase.execute({
      de: '558586467241@c.us',
      texto: 'quanto vendi hoje?',
    });

    expect(canalCatalogo.buscarPeca).toHaveBeenCalled();
    expect(r.resposta).toBe('da anastasia');
  });

  it('o audio e transcrito UMA vez, mesmo passando pelo ramo do catalogo', async () => {
    // O ramo do catalogo resolve o texto; se ele nao guardasse o resultado, a
    // Anastasia mandaria transcrever de novo — e a chamada e paga.
    canalCatalogo.temFotoEmAprovacao.mockReturnValue(true);
    canalCatalogo.aprovacao.mockResolvedValue(null);
    identificarAdmin.execute.mockResolvedValue(ADMIN);
    whatsapp.baixarMidia.mockResolvedValue({
      conteudo: Buffer.from('ogg'),
      mimetype: 'audio/ogg',
    });
    transcricao.transcrever.mockResolvedValue('quanto vendi hoje?');

    await useCase.execute({ de: '558586467241@c.us', texto: '', audio: AUDIO });

    expect(transcricao.transcrever).toHaveBeenCalledTimes(1);
    expect(canalGestao.execute).toHaveBeenCalledWith(
      expect.objectContaining({ texto: 'quanto vendi hoje?' }),
    );
  });

  /**
   * O PRINT DO YERLON, 10/09/2026 — HML-16.
   *
   * Tres frases dele cairam na Anastasia, e nenhuma era para ela: a intencao
   * ("Quero adicionar fotos ao catálogo #0001"), o recibo ("Ok") e a
   * aprovacao ("Aprova"). Decisao do Lucas em 11/09: em qualquer ordem.
   */
  describe('em qualquer ordem — o print do Yerlon', () => {
    const ADM_COM_CATALOGO = () =>
      identificarAdmin.execute.mockResolvedValue(ADMIN);

    it('a intencao do ADM vai para o catalogo, e nao para a Anastasia', async () => {
      ADM_COM_CATALOGO();
      canalCatalogo.falaDeMandarFoto.mockReturnValue(true);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'Quero adicionar fotos ao catálogo #0001',
      });

      expect(r.motivo).toBe('catalogo_intencao');
      expect(canalCatalogo.intencao).toHaveBeenCalledWith(
        '558586467241@c.us',
        'Quero adicionar fotos ao catálogo #0001',
      );
      expect(canalGestao.execute).not.toHaveBeenCalled();
    });

    it('ADM SEM permissao de catalogo continua na Anastasia', async () => {
      // A permissao e conferida de novo, e com a de catalogo: ser ADM de
      // gestao nao basta para abrir a conversa de fotos.
      identificarAdmin.execute.mockImplementation(
        (_tel: string, permissao?: string) =>
          Promise.resolve(permissao === 'catalogo:write' ? null : ADMIN),
      );
      canalCatalogo.falaDeMandarFoto.mockReturnValue(true);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'Quero adicionar fotos ao catálogo',
      });

      expect(r.resposta).toBe('da anastasia');
      expect(canalCatalogo.intencao).not.toHaveBeenCalled();
    });

    it('a VENDEDORA que fala de foto continua na Elena', async () => {
      identificarVendedora.execute.mockResolvedValue(VENDEDORA);
      canalCatalogo.falaDeMandarFoto.mockReturnValue(true);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'posso mandar foto do catálogo pra cliente?',
      });

      expect(r.resposta).toBe('da elena');
      expect(canalCatalogo.intencao).not.toHaveBeenCalled();
    });

    it('com a conversa aberta, o "Ok" e recibo e NAO chega na Anastasia', async () => {
      // 13:33 do print: "Ok" a "codigo anotado" voltou "Oi, Yerlon! Como
      // posso te ajudar?".
      ADM_COM_CATALOGO();
      canalCatalogo.conversaAberta.mockReturnValue(true);
      canalCatalogo.continuarConversa.mockResolvedValue({
        resposta: null,
        motivo: 'catalogo_recibo',
      });

      const r = await useCase.execute({ de: '558586467241@c.us', texto: 'Ok' });

      expect(r.resposta).toBeNull();
      expect(r.motivo).toBe('catalogo_recibo');
      expect(canalGestao.execute).not.toHaveBeenCalled();
    });

    it('com a conversa aberta, pergunta de venda segue para a Anastasia', async () => {
      ADM_COM_CATALOGO();
      canalCatalogo.conversaAberta.mockReturnValue(true);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'quanto vendi hoje?',
      });

      expect(canalCatalogo.continuarConversa).toHaveBeenCalled();
      expect(r.resposta).toBe('da anastasia');
    });

    it('o carimbo da mensagem chega a aprovacao — e o relogio dela', async () => {
      ADM_COM_CATALOGO();
      canalCatalogo.temFotoEmAprovacao.mockReturnValue(true);
      canalCatalogo.aprovacao.mockResolvedValue({
        resposta: 'AN24435 aprovada',
        motivo: 'foto_aprovada',
      });

      await useCase.execute({
        de: '558586467241@c.us',
        texto: 'Aprova',
        em: 1_757_521_640_000,
      });

      expect(canalCatalogo.aprovacao).toHaveBeenCalledWith(
        '558586467241@c.us',
        'Lucas Barbosa',
        'Aprova',
        1_757_521_640_000,
      );
    });
  });

  describe('quem cuida do catálogo tem casa', () => {
    const ESTOQUISTA = { id: 'ad-9', nome: 'Faby Rocha', role: 'ESTOQUISTA' };

    /** Reconhece só com a permissão de catálogo — nunca com a de gestão. */
    const soCatalogo = () =>
      identificarAdmin.execute.mockImplementation(
        (_tel: string, permissao?: string) =>
          Promise.resolve(permissao === 'catalogo:write' ? ESTOQUISTA : null),
      );

    it('texto do estoquista NÃO cai na triagem: vai para o canal do catálogo', async () => {
      // Até 03/09/2026 caía, e a Anastasia tentava qualificar a própria equipe
      // como cliente — o telefone do estoque virava lead na fila da gestão.
      soCatalogo();

      // O QUE ESTE TESTE PROTEGE E O DESVIO, e nao a resposta: a frase do
      // estoque nao pode virar lead na triagem. Desde 21/09/2026 a resposta
      // passou a ser o MENU — ate entao era a lista de catalogos abertos,
      // que respondia uma pergunta que ninguem tinha feito.
      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'preciso de uma ajuda com uma peça aqui',
      });

      expect(r.motivo).toBe('fora_do_escopo_menu');
      expect(r.resposta).toContain('foto com a referência');
      expect(canalCatalogo.conversa).not.toHaveBeenCalled();
      expect(canalGestao.execute).not.toHaveBeenCalled();
      expect(canalVendedora.execute).not.toHaveBeenCalled();
    });

    it('com foto pendurada, o texto solto LEMBRA da foto em vez de dar menu', async () => {
      // 21/09/2026: o Lucas escreveu "Ajuda traz o fundo branco como sempre"
      // logo depois de receber a foto tratada. Ele quis dizer "ajusta" — e
      // "ajuda", com D, nao esta (nem pode estar) na lista de ajuste. O menu
      // que ele recebeu nao mencionava a foto esperando.
      soCatalogo();
      canalCatalogo.temFotoEmAprovacao.mockReturnValue(true);
      canalCatalogo.aprovacao.mockResolvedValue(null);
      canalCatalogo.lembreteDaAprovacao.mockResolvedValue({
        resposta: 'Tem 1 foto esperando sua resposta: AN24361.',
        motivo: 'catalogo_lembrete_aprovacao',
      });

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'Ajuda traz o fundo branco como sempre',
      });

      expect(r.motivo).toBe('catalogo_lembrete_aprovacao');
      expect(r.resposta).toContain('AN24361');
      expect(canalCatalogo.lembreteDaAprovacao).toHaveBeenCalled();
    });

    it('sem nada pendurado, o lembrete devolve null e o menu assume', async () => {
      soCatalogo();
      canalCatalogo.temFotoEmAprovacao.mockReturnValue(true);
      canalCatalogo.aprovacao.mockResolvedValue(null);
      // A marca de memoria pode estar de pe sem foto nenhuma no banco — a
      // consulta e quem tem a verdade.
      canalCatalogo.lembreteDaAprovacao.mockResolvedValue(null);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'obrigado pessoal',
      });

      expect(r.motivo).toBe('fora_do_escopo_menu');
    });

    it('o ADMIN continua na Anastasia: a gestão vem ANTES do catálogo', async () => {
      // Ele tem as duas permissões. Invertida a ordem, o texto dele deixaria de
      // ser assunto da gestão — e a foto dele já ia para o catálogo pelo ramo
      // da imagem, que não muda.
      identificarAdmin.execute.mockResolvedValue(ADMIN);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'quanto vendi hoje?',
      });

      expect(r.resposta).toBe('da anastasia');
      expect(canalCatalogo.conversa).not.toHaveBeenCalled();
    });

    it('desconhecido continua desconhecido', async () => {
      // A regressão que importa: abrir uma terceira porta não pode abrir a
      // primeira. Quem não é da casa segue sem resposta.
      const r = await useCase.execute({
        de: '558599990000@c.us',
        texto: 'oi',
      });

      expect(r.motivo).toBe('ignorado_remetente_desconhecido');
      expect(canalCatalogo.conversa).not.toHaveBeenCalled();
    });

    it('o estoquista que diz que quer mandar foto abre a conversa', async () => {
      soCatalogo();
      canalCatalogo.falaDeMandarFoto.mockReturnValue(true);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'vou mandar as fotos do verão',
      });

      expect(r.motivo).toBe('catalogo_intencao');
      expect(canalCatalogo.conversa).not.toHaveBeenCalled();
    });

    it('áudio do estoquista é transcrito — ele é da casa', async () => {
      soCatalogo();
      whatsapp.baixarMidia.mockResolvedValue({
        conteudo: Buffer.from('ogg'),
        mimetype: 'audio/ogg',
      });
      transcricao.transcrever.mockResolvedValue('preciso mandar umas fotos');

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: '',
        audio: AUDIO,
      });

      // O QUE IMPORTA AQUI E QUE O AUDIO VIROU TEXTO — a resposta em si e a
      // do chao do canal, que desde 21/09/2026 e o menu.
      expect(transcricao.transcrever).toHaveBeenCalled();
      expect(r.motivo).toBe('fora_do_escopo_menu');
    });

    // 16/09/2026, 10:37: "consultar peça", com o menu ja vencido, voltou a
    // lista de catalogos abertos.
    it('o estoquista que pede consulta NÃO recebe a lista de catálogos', async () => {
      soCatalogo();
      canalCatalogo.falaDeConsultar.mockReturnValue(true);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'consultar peça',
      });

      expect(r.motivo).toBe('catalogo_consulta_pedida');
      expect(canalCatalogo.consultarAgora).toHaveBeenCalledWith(
        '558586467241@c.us',
        'consultar peça',
      );
      expect(canalCatalogo.conversa).not.toHaveBeenCalled();
    });

    it('foto vence consulta: "vou mandar a foto da peça" abre a conversa de foto', async () => {
      soCatalogo();
      canalCatalogo.falaDeMandarFoto.mockReturnValue(true);
      canalCatalogo.falaDeConsultar.mockReturnValue(true);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'vou mandar a foto da peça',
      });

      expect(r.motivo).toBe('catalogo_intencao');
      expect(canalCatalogo.consultarAgora).not.toHaveBeenCalled();
    });
  });

  /**
   * A RECEPCAO — pedido do Lucas em 15/09/2026.
   *
   * O menu em si tem teste proprio (`recepcionar.use-case.spec.ts`). Aqui se
   * prova o ENCAIXE: a saudacao chega ate a recepcao, o numero vira o fluxo
   * certo, e nada disso atravessa uma conversa em curso.
   */
  describe('a recepção: a frase do perfil', () => {
    const ESTOQUISTA = { id: 'ad-9', nome: 'Faby Rocha', role: 'ESTOQUISTA' };
    const soCatalogo = () =>
      identificarAdmin.execute.mockImplementation(
        (_tel: string, permissao?: string) =>
          Promise.resolve(permissao === 'catalogo:write' ? ESTOQUISTA : null),
      );

    it('"Olá" do estoque recebe só o cumprimento — não a lista de catálogos', async () => {
      // O print do Lucas de 15/09: "Olá" respondia com os catálogos abertos e
      // o modo de usar. Continua não respondendo isso — e desde 28/09 também
      // não responde com o que ele PODE fazer: só cumprimenta.
      soCatalogo();

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'Olá',
      });

      expect(r.motivo).toBe('recepcao_saudacao');
      expect(r.resposta).toContain('Em que posso ajudar hoje?');
      expect(r.resposta).not.toContain('foto com a referência');
      expect(canalCatalogo.conversa).not.toHaveBeenCalled();
    });

    it('"ajuda" do estoque aí sim traz o que ele pode fazer', async () => {
      soCatalogo();

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'ajuda',
      });

      expect(r.motivo).toBe('recepcao_menu');
      expect(r.resposta).toContain('foto com a referência');
    });

    it('"o que você faz?" da gestão traz a lista dela', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'o que você faz?',
      });

      expect(r.motivo).toBe('recepcao_menu');
      expect(r.resposta).toContain('vendas, metas, agenda e o funil');
      expect(canalGestao.execute).not.toHaveBeenCalled();
    });

    it('a saudação da vendedora NÃO chega na Elena — nem paga uma chamada', async () => {
      identificarVendedora.execute.mockResolvedValue(VENDEDORA);

      const r = await useCase.execute({ de: '558586467241@c.us', texto: 'oi' });

      expect(r.motivo).toBe('recepcao_saudacao');
      expect(canalVendedora.execute).not.toHaveBeenCalled();
    });

    it('a saudação da gestão não chega na Anastasia', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'bom dia',
      });

      expect(r.motivo).toBe('recepcao_saudacao');
      expect(canalGestao.execute).not.toHaveBeenCalled();
    });

    /**
     * O MENU NUMERADO SAIU EM 28/09/2026 — pedido do Lucas, "mais natural,
     * sem essa pegada de chatbot".
     *
     * ====================================================================
     * O QUE ESTES DOIS TESTES PROTEGEM NAO E A AUSENCIA DO MENU. E que o
     * numero volte a ser TEXTO COMUM, seguindo o caminho de sempre.
     *
     * O risco de uma remocao pela metade era armar a escolha sem mostrar a
     * lista: aí um "2" digitado por outro motivo dispararia uma acao que
     * ninguem ofereceu. Aqui se prova que nao ha escolha armada — o numero
     * chega ao canal como o texto que a pessoa escreveu.
     * ====================================================================
     */
    it('o "1" da vendedora chega na Elena como texto, e não vira pergunta pronta', async () => {
      identificarVendedora.execute.mockResolvedValue(VENDEDORA);
      await useCase.execute({ de: '558586467241@c.us', texto: 'oi' });

      await useCase.execute({ de: '558586467241@c.us', texto: '1' });

      expect(canalVendedora.execute).toHaveBeenCalledWith({
        de: '558586467241@c.us',
        texto: '1',
      });
    });

    it('o "1" do estoque não abre mais a conversa do catálogo sozinho', async () => {
      soCatalogo();
      await useCase.execute({ de: '558586467241@c.us', texto: 'oi' });

      const r = await useCase.execute({ de: '558586467241@c.us', texto: '1' });

      // Um "1" solto deixou de ser comando. Ele cai no fora-do-escopo, que
      // responde a MESMA frase — e é a resposta honesta: o canal não sabe o
      // que fazer com um número sozinho, e diz o que sabe fazer.
      expect(r.motivo).toBe('fora_do_escopo_menu');
      expect(r.resposta).toContain('foto com a referência');
      expect(canalCatalogo.conversa).not.toHaveBeenCalled();
      expect(canalCatalogo.pedirConsulta).not.toHaveBeenCalled();
    });

    it('com foto esperando catálogo, "oi" segue o fluxo e não vira recepção', async () => {
      // A conversa em curso manda. Uma saudação no meio da classificação
      // faria a pessoa perder o que estava fazendo.
      soCatalogo();
      canalCatalogo.temFotoEsperando.mockReturnValue(true);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'oi',
      });

      expect(r.motivo).toBe('fotos_classificadas');
      expect(canalCatalogo.resposta).toHaveBeenCalled();
    });

    it('a saudação COM pergunta dentro segue para o agente, como antes', async () => {
      identificarVendedora.execute.mockResolvedValue(VENDEDORA);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'oi, como estão minhas vendas?',
      });

      expect(r.resposta).toBe('da elena');
      expect(canalVendedora.execute).toHaveBeenCalled();
    });
  });

  // ======================================================================
  // DOIS NUMEROS — 25/09/2026
  //
  // O desenho original sempre foi um numero por agente; so havia um chip para
  // testar. Com dois, o roteamento ganhou a segunda pergunta — PARA QUAL
  // NUMERO escreveu — e a decisao do Lucas foi a separacao estrita.
  //
  // O QUE ESTES TESTES PROTEGEM, e nesta ordem de gravidade:
  //
  //   1. SEM o segundo numero configurado, NADA MUDA. O campo `agente` chega
  //      `undefined` e o canal atende todo mundo, como sempre. Errar isto
  //      quebraria producao no dia do deploy, dias antes de o chip existir.
  //   2. Com dois, cada publico so e atendido no numero dele.
  //   3. Quem erra de numero e da CASA ouve para onde ir; quem nao e da casa
  //      continua sem saber que existe canal nenhum.
  // ======================================================================
  describe('dois numeros', () => {
    it('SEM agente (um numero so) a vendedora continua sendo atendida', async () => {
      identificarVendedora.execute.mockResolvedValue(VENDEDORA);

      const r = await useCase.execute({ de: '558586467241@c.us', texto: 'quantos contatos eu tenho hoje?' });

      expect(canalVendedora.execute).toHaveBeenCalled();
      expect(r.motivo).not.toContain('desvio');
    });

    it('SEM agente (um numero so) a gestao continua sendo atendida', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);

      const r = await useCase.execute({ de: '558586467241@c.us', texto: 'quantos contatos eu tenho hoje?' });

      expect(canalGestao.execute).toHaveBeenCalled();
      expect(r.motivo).not.toContain('desvio');
    });

    it('vendedora no numero da Elena e atendida pela Elena', async () => {
      identificarVendedora.execute.mockResolvedValue(VENDEDORA);

      await useCase.execute({
        de: '558586467241@c.us',
        texto: 'quantos contatos eu tenho hoje?',
        agente: 'ELENA',
      });

      expect(canalVendedora.execute).toHaveBeenCalled();
    });

    it('gestao no numero da Anastasia e atendida pela Anastasia', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);

      await useCase.execute({
        de: '558586467241@c.us',
        texto: 'quantos contatos eu tenho hoje?',
        agente: 'ANASTASIA',
      });

      expect(canalGestao.execute).toHaveBeenCalled();
    });

    it('vendedora no numero da Anastasia ouve para onde ir — e nenhum agente responde', async () => {
      identificarVendedora.execute.mockResolvedValue(VENDEDORA);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'quantos contatos eu tenho hoje?',
        agente: 'ANASTASIA',
      });

      expect(r.motivo).toBe('desvio_para_elena');
      expect(r.resposta).toContain('Marina');
      expect(canalVendedora.execute).not.toHaveBeenCalled();
      expect(canalGestao.execute).not.toHaveBeenCalled();
    });

    it('gestao no numero da Elena ouve para onde ir', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'como foi a semana da equipe?',
        agente: 'ELENA',
      });

      expect(r.motivo).toBe('desvio_para_anastasia');
      expect(canalGestao.execute).not.toHaveBeenCalled();
    });

    /* A frase so serve se disser QUAL e o numero — e ele vem do WAHA, e nao de
     * um env: trocou o chip, a frase acompanha. */
    it('a frase do desvio traz o numero do outro agente, formatado', async () => {
      identificarVendedora.execute.mockResolvedValue(VENDEDORA);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'quantos contatos eu tenho hoje?',
        agente: 'ANASTASIA',
      });

      expect(whatsapp.numeroDoAgente).toHaveBeenCalledWith('ELENA');
      expect(r.resposta).toContain('(85) 9849-0118');
    });

    /* WAHA fora do ar, sessao caida: desviar sem dizer para onde ainda e
     * melhor que calar — a pessoa ao menos sabe que errou de canal. */
    it('sem conseguir ler o numero, desvia mesmo assim', async () => {
      identificarVendedora.execute.mockResolvedValue(VENDEDORA);
      whatsapp.numeroDoAgente.mockResolvedValue(null);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'quantos contatos eu tenho hoje?',
        agente: 'ANASTASIA',
      });

      expect(r.motivo).toBe('desvio_para_elena');
      expect(r.resposta).toContain('outro número');
    });

    /* O DESVIO E SO PARA QUEM E DA CASA. Dizer "me chama no outro numero" a um
     * desconhecido confirmaria que existe um segundo canal — e a regra do
     * default-deny e justamente que ele nao descubra nada. */
    it('desconhecido continua ouvindo silencio, nos dois numeros', async () => {
      for (const agente of ['ANASTASIA', 'ELENA'] as const) {
        const r = await useCase.execute({
          de: '5511999999999@c.us',
          texto: 'quantos contatos eu tenho hoje?',
          agente,
        });

        expect(r.resposta).toBeNull();
        expect(r.motivo).toBe('ignorado_remetente_desconhecido');
      }
    });

    /* Quem e vendedora E tem login de gestao era um empate resolvido pela
     * ORDEM das consultas (vendedora primeiro, deliberadamente). Com dois
     * numeros quem decide e a propria pessoa, pelo numero que procurou. */
    it('quem e as duas coisas e atendida pelo numero que escolheu', async () => {
      identificarVendedora.execute.mockResolvedValue(VENDEDORA);
      identificarAdmin.execute.mockResolvedValue(ADMIN);

      await useCase.execute({
        de: '558586467241@c.us',
        texto: 'quantos contatos eu tenho hoje?',
        agente: 'ANASTASIA',
      });
      expect(canalGestao.execute).toHaveBeenCalled();
      expect(canalVendedora.execute).not.toHaveBeenCalled();

      canalGestao.execute.mockClear();
      canalVendedora.execute.mockClear();

      await useCase.execute({
        de: '558586467241@c.us',
        texto: 'quantos contatos eu tenho hoje?',
        agente: 'ELENA',
      });
      expect(canalVendedora.execute).toHaveBeenCalled();
      expect(canalGestao.execute).not.toHaveBeenCalled();
    });

    /* O catalogo mora no numero da Elena. A foto que chega no da Anastasia
     * nao some calada: quem tem permissao ouve para onde levar. */
    /**
     * ====================================================================
     * A FOTO ENTRA PELOS DOIS NÚMEROS — 23/10/2026.
     *
     * *"A gestão também pode fazer completo, capa e tudo."*
     *
     * Este teste já existiu ao contrário: até hoje a imagem que chegava na
     * Anastasia era desviada para a Elena, porque o catálogo "morava" lá. Em
     * 22/10 a gestão ganhou o catálogo em texto, e a foto virou a única coisa
     * que ela ainda precisava fazer no outro lugar — criava o catálogo aqui e
     * trocava de conversa para mandar a capa.
     *
     * QUEM DECIDE É A PERMISSÃO, e não o número.
     * ====================================================================
     */
    it('foto no numero da Anastasia ENTRA no catalogo, e nao desvia', async () => {
      identificarAdmin.execute.mockResolvedValue({
        id: 'ad-9',
        nome: 'Yerlon Braga',
        role: 'ADMIN',
      });

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: '0002',
        agente: 'ANASTASIA',
        imagem: { url: 'http://x/y.jpg', mimetype: 'image/jpeg' },
      });

      expect(r.motivo).not.toBe('desvio_para_elena');
      expect(canalCatalogo.foto).toHaveBeenCalledWith(
        expect.objectContaining({ legenda: '0002' }),
      );
    });

    /**
     * ====================================================================
     * O DESVIO NÃO PODE NEGAR O QUE A GESTÃO ACABOU DE FAZER — 22/10/2026.
     *
     * No primeiro teste em produção, o Lucas criou um catálogo pela
     * Anastasia, gerou o PDF por ela, mandou a foto da capa — e ouviu
     * *"catálogo eu atendo como Helena, no outro número"*. Contradição em
     * dois minutos de conversa.
     *
     * O que mudou foi o canal: desde 22/10 a gestão cria catálogo, põe peça
     * e gera o PDF por aqui. O que continua no número da Helena é a FOTO.
     * ====================================================================
     */
    it('a capa pedida pela Anastasia nao ouve mais "e no outro numero"', async () => {
      identificarAdmin.execute.mockResolvedValue({
        id: 'ad-9',
        nome: 'Lucas Barbosa',
        role: 'ADMIN',
      });

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'essa é a capa do 0002',
        agente: 'ANASTASIA',
        imagem: { url: 'http://x/y.jpg', mimetype: 'image/jpeg' },
      });

      expect(r.motivo).not.toContain('desvio');
      expect(canalCatalogo.foto).toHaveBeenCalled();
    });

    /* O DESVIO QUE SOBROU é o da vendedora no número da gestão — e ele fala
     * de quem atende quem, não de foto nem de catálogo. */
    it('o desvio da vendedora nao fala de foto nem de catalogo', async () => {
      identificarVendedora.execute.mockResolvedValue(VENDEDORA);

      const r = await useCase.execute({
        de: '558586467241@c.us',
        texto: 'quantos contatos eu tenho hoje?',
        agente: 'ANASTASIA',
      });

      expect(r.motivo).toBe('desvio_para_elena');
      expect(r.resposta).toMatch(/Helena/);
      expect(r.resposta).not.toMatch(/foto/i);
    });

    /**
     * A VENDEDORA NÃO MANDA FOTO PARA A PEÇA — regra do Lucas, 20/10/2026.
     *
     * *"Todos menos as vendedoras. Mas ela pode pedir as fotos das peças."*
     *
     * A barreira não é um `if` no serviço: é o RECONHECIMENTO. O caminho da
     * foto procura em `admin_users` com `produtos:foto`, e quem não está lá
     * não é encontrado.
     *
     * Medido em 20/10: nenhuma das 7 vendedoras tem conta de painel, e
     * `produtos:foto` não está no papel VENDEDORA.
     */
    it('sem `produtos:foto`, a foto NÃO vai para a peça', async () => {
      identificarAdmin.execute.mockResolvedValue(null);
      const daPeca = {
        temPecaMirada: () => true,
        anexarPenduradas: jest.fn().mockResolvedValue(null),
        quais: jest.fn().mockResolvedValue(null),
        mirar: jest.fn().mockResolvedValue(null),
        foto: jest.fn(),
      };
      const semPermissao = new RotearMensagemInternaUseCase(
        identificarVendedora as never,
        identificarAdmin as never,
        canalVendedora as never,
        canalGestao as never,
        canalCatalogo as never,
        new RecepcionarUseCase(new RecepcaoService()),
        whatsapp as never,
        { disponivel: () => false, transcrever: jest.fn() } as never,
        new MemoriaDeGrupoService(),
        { ler: jest.fn() } as never,
        { analisar: jest.fn() } as never,
        daPeca as never,
        SEM_PROMPT_DE_IMAGEM,
      );

      const r = await semPermissao.execute({
        de: '558586467241@c.us',
        texto: '',
        imagem: { url: 'http://x/y.jpg', mimetype: 'image/jpeg' },
      });

      expect(daPeca.foto).not.toHaveBeenCalled();
      expect(r.motivo).toBe('ignorado_foto_sem_permissao');
    });

    /**
     * A FRASE QUE CAIU NO CATÁLOGO — 20/10/2026.
     *
     * *"Me envia as fotos que você tem da referência BR26318"* não casou com
     * padrão nenhum e desceu até o catálogo, que respondeu *"pode mandar, de
     * qual catálogo é?"* — oferecendo catálogo a quem não ia mandar nada.
     *
     * Este teste protege o DEGRAU NOVO: o roteador tem de chamar a dedução
     * quando `quais` e `mirar` deram null, e devolver o que ela disser.
     */
    it('a frase que nenhum padrão pega chega na dedução, e não no catálogo', async () => {
      identificarAdmin.execute.mockResolvedValue({
        id: 'ad-9',
        nome: 'Yerlon Braga',
        role: 'ADMIN',
      });
      const daPeca = {
        temPecaMirada: () => false,
        anexarPenduradas: jest.fn().mockResolvedValue(null),
        quais: jest.fn().mockResolvedValue(null),
        mirar: jest.fn().mockResolvedValue(null),
        pedido: jest.fn().mockResolvedValue({
          resposta: 'BR26318 — BRINCO OA 18K — R$ 36.000\n2 fotos, vão aí.',
          motivo: 'fotos_da_peca',
        }),
        foto: jest.fn(),
      };
      const comDeducao = new RotearMensagemInternaUseCase(
        identificarVendedora as never,
        identificarAdmin as never,
        canalVendedora as never,
        canalGestao as never,
        canalCatalogo as never,
        new RecepcionarUseCase(new RecepcaoService()),
        whatsapp as never,
        { disponivel: () => false, transcrever: jest.fn() } as never,
        new MemoriaDeGrupoService(),
        { ler: jest.fn() } as never,
        { analisar: jest.fn() } as never,
        daPeca as never,
        SEM_PROMPT_DE_IMAGEM,
      );

      const r = await comDeducao.execute({
        de: '558586467241@c.us',
        texto: 'Me envia as fotos que você tem da referência BR26318',
      });

      expect(daPeca.pedido).toHaveBeenCalled();
      expect(r.motivo).toBe('fotos_da_peca');
      // E O CATÁLOGO NÃO FOI CONSULTADO: era ele quem respondia errado.
      expect(canalCatalogo.intencao).not.toHaveBeenCalled();
    });

    /** O modelo só entra quando os padrões falham — ele custa uma chamada. */
    it('o padrão que PEGA não paga o modelo', async () => {
      identificarAdmin.execute.mockResolvedValue({
        id: 'ad-9',
        nome: 'Yerlon Braga',
        role: 'ADMIN',
      });
      const daPeca = {
        temPecaMirada: () => false,
        anexarPenduradas: jest.fn().mockResolvedValue(null),
        quais: jest
          .fn()
          .mockResolvedValue({ resposta: '3 fotos, vão aí.', motivo: 'fotos_da_peca' }),
        mirar: jest.fn().mockResolvedValue(null),
        pedido: jest.fn().mockResolvedValue(null),
        foto: jest.fn(),
      };
      const comAtalho = new RotearMensagemInternaUseCase(
        identificarVendedora as never,
        identificarAdmin as never,
        canalVendedora as never,
        canalGestao as never,
        canalCatalogo as never,
        new RecepcionarUseCase(new RecepcaoService()),
        whatsapp as never,
        { disponivel: () => false, transcrever: jest.fn() } as never,
        new MemoriaDeGrupoService(),
        { ler: jest.fn() } as never,
        { analisar: jest.fn() } as never,
        daPeca as never,
        SEM_PROMPT_DE_IMAGEM,
      );

      await comAtalho.execute({
        de: '558586467241@c.us',
        texto: 'fotos do produto BR26396',
      });

      expect(daPeca.pedido).not.toHaveBeenCalled();
    });

    /**
     * RF33, 20/10/2026 — A FOTO DE PEÇA NÃO DESVIA.
     *
     * O catálogo mora na Elena desde 25/09, e a imagem que chega na Anastasia
     * é mandada para lá. Foto de PEÇA não é catálogo: por decisão do Lucas ela
     * vale nos dois números, e por isso o ramo dela vem ANTES do desvio.
     *
     * Este teste cai no instante em que alguém mover o trecho para depois.
     */
    it('COM peça mirada, a foto na Anastasia vai para a peça — e não desvia', async () => {
      identificarAdmin.execute.mockResolvedValue({
        id: 'ad-9',
        nome: 'Yerlon Braga',
        role: 'ADMIN',
      });
      const daPeca = {
        temPecaMirada: () => true,
        anexarPenduradas: jest.fn().mockResolvedValue(null),
        quais: jest.fn().mockResolvedValue(null),
        mirar: jest.fn().mockResolvedValue(null),
        foto: jest
          .fn()
          .mockResolvedValue({ resposta: '2ª foto de BR26396.', motivo: 'foto_de_peca_guardada' }),
      };
      const comPeca = new RotearMensagemInternaUseCase(
        identificarVendedora as never,
        identificarAdmin as never,
        canalVendedora as never,
        canalGestao as never,
        canalCatalogo as never,
        new RecepcionarUseCase(new RecepcaoService()),
        whatsapp as never,
        { disponivel: () => false, transcrever: jest.fn() } as never,
        new MemoriaDeGrupoService(),
        { ler: jest.fn() } as never,
        { analisar: jest.fn() } as never,
        daPeca as never,
        SEM_PROMPT_DE_IMAGEM,
      );

      const r = await comPeca.execute({
        de: '558586467241@c.us',
        texto: '',
        agente: 'ANASTASIA',
        imagem: { url: 'http://x/y.jpg', mimetype: 'image/jpeg' },
      });

      expect(r.motivo).toBe('foto_de_peca_guardada');
      expect(daPeca.foto).toHaveBeenCalled();
      expect(canalCatalogo.foto).not.toHaveBeenCalled();
    });

    it('foto no numero da Elena segue para o catalogo, como sempre', async () => {
      identificarAdmin.execute.mockResolvedValue({
        id: 'ad-9',
        nome: 'Yerlon Braga',
        role: 'ADMIN',
      });

      await useCase.execute({
        de: '558586467241@c.us',
        texto: '0002',
        agente: 'ELENA',
        imagem: { url: 'http://x/y.jpg', mimetype: 'image/jpeg' },
      });

      expect(canalCatalogo.foto).toHaveBeenCalled();
    });
  });

  /**
   * ======================================================================
   * UMA PESSOA DE CADA VEZ — 04/12/2026.
   *
   * O INCIDENTE. A gestao confirmou um recado, nao recebeu resposta, e
   * mandou cinco audios. Os cinco chegaram por webhooks diferentes e
   * viraram cinco turnos EM PARALELO: cinco transcricoes pagas e uma
   * memoria de conversa que cada turno leu no inicio e reescreveu no fim,
   * a ultima gravacao apagando as outras quatro.
   *
   * O QUE ESTES TESTES FIXAM nao e a fila em si — isso e assunto do
   * `FilaPorPessoaService` e do spec dele. E a LIGACAO: que o roteador
   * passa por ela, que o "digitando" cobre a espera, e que ela nao se
   * mete onde nao e chamada.
   * ======================================================================
   */
  describe('fila por pessoa', () => {
    it('duas mensagens do mesmo numero nao chamam o canal em paralelo', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);

      const ordem: string[] = [];
      canalGestao.execute.mockImplementation(async (m: { texto: string }) => {
        ordem.push(`entrou:${m.texto}`);
        await new Promise((r) => setTimeout(r, m.texto === 'primeira' ? 20 : 1));
        ordem.push(`saiu:${m.texto}`);
        return { resposta: 'ok', motivo: 'conversa' };
      });

      await Promise.all([
        useCase.execute({ de: '558586467241@c.us', texto: 'primeira' }),
        useCase.execute({ de: '558586467241@c.us', texto: 'segunda' }),
      ]);

      expect(ordem).toEqual([
        'entrou:primeira',
        'saiu:primeira',
        'entrou:segunda',
        'saiu:segunda',
      ]);
    });

    it('duas pessoas diferentes continuam sendo atendidas ao mesmo tempo', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);

      const ordem: string[] = [];
      canalGestao.execute.mockImplementation(async (m: { texto: string }) => {
        ordem.push(`entrou:${m.texto}`);
        await new Promise((r) => setTimeout(r, m.texto === 'devagar' ? 20 : 1));
        ordem.push(`saiu:${m.texto}`);
        return { resposta: 'ok', motivo: 'conversa' };
      });

      await Promise.all([
        useCase.execute({ de: '558586467241@c.us', texto: 'devagar' }),
        useCase.execute({ de: '558599999999@c.us', texto: 'rapida' }),
      ]);

      // A fila e POR PESSOA: uma gestora lenta nao pode represar a conversa
      // de outra.
      expect(ordem).toEqual([
        'entrou:devagar',
        'entrou:rapida',
        'saiu:rapida',
        'saiu:devagar',
      ]);
    });

    /**
     * QUEM ESPERA TEM DE VER "DIGITANDO", e por isso a fila mora DENTRO do
     * `comDigitando`. Do lado de fora, a segunda mensagem ficaria em
     * silencio durante toda a espera e a resposta chegaria do nada — o
     * mesmo sintoma que o indicador existe para evitar.
     */
    it('quem espera na fila ja ve digitando', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);

      let digitandoQuandoASegundaEsperava = 0;
      canalGestao.execute.mockImplementation(async (m: { texto: string }) => {
        if (m.texto === 'primeira') {
          await new Promise((r) => setTimeout(r, 20));
          digitandoQuandoASegundaEsperava =
            whatsapp.iniciarDigitando.mock.calls.length;
        }
        return { resposta: 'ok', motivo: 'conversa' };
      });

      await Promise.all([
        useCase.execute({ de: '558586467241@c.us', texto: 'primeira' }),
        useCase.execute({ de: '558586467241@c.us', texto: 'segunda' }),
      ]);

      // DOIS: o da primeira, em atendimento, e o da segunda, que ainda
      // esperava a vez.
      expect(digitandoQuandoASegundaEsperava).toBe(2);
    });

    /**
     * A TRANSCRICAO ENTRA NA FILA, e isto e o coracao do incidente: fora
     * dela, cinco audios continuariam virando cinco transcricoes pagas em
     * paralelo, mesmo com os canais em serie.
     */
    it('a transcricao do audio acontece dentro da fila', async () => {
      identificarAdmin.execute.mockResolvedValue(ADMIN);
      whatsapp.baixarMidia.mockResolvedValue({
        conteudo: Buffer.from('ogg'),
        mimetype: 'audio/ogg',
      });

      const ordem: string[] = [];
      transcricao.transcrever.mockImplementation(async () => {
        ordem.push('transcreveu');
        await new Promise((r) => setTimeout(r, 5));
        return 'como foi a semana?';
      });
      canalGestao.execute.mockImplementation(async () => {
        ordem.push('canal');
        return { resposta: 'ok', motivo: 'conversa' };
      });

      const audio = {
        de: '558586467241@c.us',
        texto: '',
        audio: { url: 'http://x/a.ogg', mimetype: 'audio/ogg', segundos: 5 },
      };

      await Promise.all([useCase.execute(audio), useCase.execute(audio)]);

      expect(ordem).toEqual(['transcreveu', 'canal', 'transcreveu', 'canal']);
    });

    /**
     * DESCONHECIDO NAO ENTRA NA FILA, e nao e economia: a fila mora dentro
     * do `comDigitando`, que mora depois do reconhecimento. Se um dia ela
     * subir para a borda, este teste cai — e e isso que ele existe para
     * fazer, porque na borda a espera viraria "digitando" para quem sondasse
     * o numero.
     */
    it('remetente desconhecido nao e enfileirado', async () => {
      const r = await useCase.execute({
        de: '5511999999999@c.us',
        texto: 'oi',
      });

      expect(r.motivo).toBe('ignorado_remetente_desconhecido');
      expect(whatsapp.iniciarDigitando).not.toHaveBeenCalled();
    });
  });

});

/**
 * A CONVERSA DO PRINT, DE PONTA A PONTA — HML-16, 11/09/2026.
 *
 * Os testes de cima trocam o canal do catalogo por um dublê, e por isso nao
 * provam que o roteador e o canal CONVERSAM. Aqui os dois sao os de verdade,
 * com a sessao de verdade; so o banco, o armazenamento e o WhatsApp sao
 * simulados. A sequencia e a do Yerlon, na ordem em que ele falou.
 */
describe('RotearMensagemInternaUseCase — a conversa do Yerlon, de ponta a ponta', () => {
  const DE = '558585351045@c.us';
  const YERLON = { id: 'ad-7', nome: 'Yerlon Magalhães', role: 'ADMIN' };

  it('intencao, foto, "Ok" antes da foto tratada, "Aprova", codigo — e a Anastasia nunca e chamada', async () => {
    const fotoNoBanco = {
      id: 'f-1',
      catalogoId: 'uuid-1',
      codigoErp: null as string | null,
      remetente: YERLON.nome,
      arquivoOriginalId: 'catalogo/0001/originais/a.jpg',
      arquivoId: 'catalogo/0001/fotos/a.png',
      status: 'EM_APROVACAO',
    };

    const catalogos = {
      listarAbertos: jest.fn().mockResolvedValue([
        { id: 'uuid-1', numero: '0001', nome: 'Catalogo Rosa Pink' },
        { id: 'uuid-3', numero: '0003', nome: 'Verão 2027' },
      ]),
      listarEmAprovacao: jest.fn().mockResolvedValue([]),
      criarFoto: jest.fn().mockResolvedValue({ id: 'f-1' }),
      atualizarFoto: jest.fn().mockResolvedValue({ status: 'EM_APROVACAO' }),
      // Desde o RF31 o "trata" le a foto antes de mandar para a IA.
      buscarFotoPorId: jest
        .fn()
        .mockResolvedValue({ id: 'f-1', status: 'RECEBIDA', codigoErp: null }),
    };
    const armazenamento = {
      guardar: jest.fn().mockResolvedValue('catalogo/pendentes/a.jpg'),
      mover: jest.fn().mockResolvedValue('catalogo/0001/originais/a.jpg'),
      ler: jest
        .fn()
        .mockResolvedValue({ conteudo: Buffer.from('png'), mime: 'image/png' }),
      remover: jest.fn(),
    };
    const produtos = {
      buscarCodigosPresentesEm: jest.fn().mockResolvedValue([]),
      findByCodigoErp: jest.fn().mockResolvedValue({
        descricaoEtiqueta: 'ANEL MASCULINO ESMERALDA OB 18K',
        valorVenda: 26990,
      }),
    };
    const whatsapp = {
      baixarMidia: jest.fn().mockResolvedValue({
        conteudo: Buffer.from('jpg'),
        mimetype: 'image/jpeg',
      }),
      enviarTexto: jest.fn().mockResolvedValue(undefined),
      enviarImagem: jest.fn().mockResolvedValue(undefined),
      // 04/12 — o indicador passou a cobrir o turno INTEIRO, inclusive o
      // caminho do catalogo: ele liga antes de resolver o texto.
      iniciarDigitando: jest.fn(),
      pararDigitando: jest.fn(),
    };

    // O tratamento pela IA fica PRESO ate o teste soltar: e o intervalo em
    // que a foto ja existe e ainda nao chegou ao celular dele.
    let soltarTratamento: () => void = () => undefined;
    const tratar = {
      execute: jest.fn(
        () =>
          new Promise((resolve) => {
            soltarTratamento = () => {
              catalogos.listarEmAprovacao.mockResolvedValue([fotoNoBanco]);
              resolve({ foto: fotoNoBanco, recado: null });
            };
          }),
      ),
    };

    const canalCatalogo = new ProcessarFotoCatalogoUseCase(
      catalogos as never,
      armazenamento as never,
      produtos as never,
      whatsapp as never,
      new SessaoCatalogoService(),
      tratar as never,
      { execute: jest.fn().mockResolvedValue([]) } as never,
      CONFERENCIA_NULA,
    );
    const canalGestao = {
      execute: jest
        .fn()
        .mockResolvedValue({ resposta: 'da anastasia', motivo: 'conversa' }),
    };
    const roteador = new RotearMensagemInternaUseCase(
      { execute: jest.fn().mockResolvedValue(null) } as never,
      { execute: jest.fn().mockResolvedValue(YERLON) } as never,
      { execute: jest.fn() } as never,
      canalGestao as never,
      canalCatalogo,
      new RecepcionarUseCase(new RecepcaoService()),
      whatsapp as never,
      { transcrever: jest.fn(), disponivel: () => true },
      new MemoriaDeGrupoService(),
      { ler: jest.fn() } as never,
      { analisar: jest.fn() } as never,
      SEM_FOTO_DE_PECA,
      SEM_PROMPT_DE_IMAGEM,
    );
    const falar = (texto: string, extra: object = {}) =>
      roteador.execute({ de: DE, texto, em: Date.now(), ...extra });
    const esperarOsAssincronos = () =>
      new Promise((resolve) => setImmediate(resolve));

    // 16:42 — a intencao, com o numero.
    const intencao = await falar('Quero adicionar fotos ao catálogo #0001');
    expect(intencao.motivo).toBe('catalogo_intencao');
    expect(intencao.resposta).toContain('#0001');

    // 16:43 — a foto, sem legenda. NAO pergunta de novo o catalogo.
    const foto = await falar('', {
      imagem: { url: 'http://waha/files/a.jpg', mimetype: 'image/jpeg' },
    });
    expect(foto.motivo).toBe('foto_guardada');
    expect(foto.resposta).toContain('#0001');

    // O TRATAMENTO AGORA E PEDIDO — RF31, 20/10/2026. Ate aqui a foto ia para
    // a IA sozinha; o resto desta conversa so existe porque ela pediu.
    const pedido = await falar('trata');
    expect(pedido.motivo).toBe('foto_em_tratamento');

    // 13:33 — "Ok" com a foto tratada AINDA A CAMINHO. E recibo: nao aprova,
    // e nao chega na Anastasia.
    const ok = await falar('Ok');
    expect(ok.resposta).toBeNull();
    expect(catalogos.atualizarFoto).not.toHaveBeenCalledWith(
      'f-1',
      expect.objectContaining({ status: 'APROVADA' }),
    );

    // A foto tratada chega ao celular.
    soltarTratamento();
    await esperarOsAssincronos();
    expect(whatsapp.enviarImagem).toHaveBeenCalled();

    // 13:34 — "Aprova", sem codigo ainda. A aprovacao fica guardada.
    const aprova = await falar('Aprova');
    expect(aprova.motivo).toBe('aprovacao_sem_codigo');

    // O codigo chega: anota e publica de uma vez, sem pedir "aprovo" de novo.
    const codigo = await falar('AN24435');
    expect(codigo.motivo).toBe('foto_aprovada');
    expect(codigo.resposta).toContain('á está no catálogo');
    expect(catalogos.atualizarFoto).toHaveBeenLastCalledWith(
      'f-1',
      expect.objectContaining({
        status: 'APROVADA',
        aprovadoPor: 'Yerlon Magalhães',
      }),
    );

    // E em nenhum momento a conversa caiu na Anastasia.
    expect(canalGestao.execute).not.toHaveBeenCalled();
  });
});

/**
 * A CONSULTA DO LUCAS, 16/09/2026 — de ponta a ponta, com o roteador e o canal
 * do catalogo REAIS.
 *
 * Pelo WhatsApp, com perfil de catalogo:
 *
 *   10:26  "2"                   abriu a consulta
 *   10:27  "Anel de diamente"    nao achou (erro de digitacao) e pediu outra
 *   10:27  "anel de esmeralda"   voltou a LISTA DE CATALOGOS — a espera tinha
 *                                sido apagada no "nao achei"
 *   10:37  "consultar peça"      voltou a LISTA DE CATALOGOS — menu vencido,
 *                                e o chao do canal nao entendia consulta
 *
 * O que este teste garante: pedido de consulta nunca mais vira lista de
 * catalogos.
 */
describe('RotearMensagemInternaUseCase — a consulta do Lucas, de ponta a ponta', () => {
  const DE = '558585490118@c.us';
  const UBIRAJARA = { id: 'ad-3', nome: 'Ubirajara', role: 'ESTOQUISTA' };

  const montar = () => {
    // A busca de verdade exige TODAS as palavras. O mock imita isso para o
    // que importa aqui: so acha com "anel" E "diamante", e registra o que foi
    // procurado para provar que as palavras do pedido sairam.
    const buscas: string[] = [];
    const listar = {
      execute: jest.fn((filtros: { busca?: string }) => {
        const busca = filtros.busca ?? '';
        buscas.push(busca);
        const achou = /anel/i.test(busca) && /diamante/i.test(busca);
        return Promise.resolve(
          achou
            ? [
                {
                  codigoErp: 'AN100',
                  descricaoEtiqueta: 'Anel Solitario Diamante',
                  valorVenda: 9800,
                  familia: 'ANEL',
                  categoria: 'JOIA',
                },
              ]
            : [],
        );
      }),
    };
    const catalogos = {
      listarAbertos: jest.fn().mockResolvedValue([
        { id: 'uuid-3', numero: '0003', nome: 'Verão 2027' },
      ]),
      listarEmAprovacao: jest.fn().mockResolvedValue([]),
    };

    // Armazenamento e WhatsApp entram dublados de verdade: o reenvio das
    // fotos penduradas passa por eles, e e o que prova que a imagem volta.
    const armazenamento = {
      ler: jest.fn().mockResolvedValue({
        conteudo: Buffer.from('png'),
        mime: 'image/png',
      }),
    };
    const whatsapp = {
      enviarImagem: jest.fn().mockResolvedValue(undefined),
      // 04/12 — o indicador cobre o turno inteiro, o do catalogo tambem.
      iniciarDigitando: jest.fn(),
      pararDigitando: jest.fn(),
    };

    const canalCatalogo = new ProcessarFotoCatalogoUseCase(
      catalogos as never,
      armazenamento as never,
      {
        findByCodigoErp: jest.fn().mockResolvedValue(null),
        buscarCodigosPresentesEm: jest.fn().mockResolvedValue([]),
      } as never,
      whatsapp as never,
      new SessaoCatalogoService(),
      {} as never,
      listar as never,
      CONFERENCIA_NULA,
    );
    const roteador = new RotearMensagemInternaUseCase(
      { execute: jest.fn().mockResolvedValue(null) } as never,
      {
        // Reconhece so com a permissao de catalogo — e estoquista, nao gestao.
        execute: jest.fn((_tel: string, permissao?: string) =>
          Promise.resolve(permissao === 'catalogo:write' ? UBIRAJARA : null),
        ),
      } as never,
      { execute: jest.fn() } as never,
      { execute: jest.fn() } as never,
      canalCatalogo,
      new RecepcionarUseCase(new RecepcaoService()),
      // O canal do roteador: so o indicador, que desde 04/12 cobre o turno
      // inteiro — o do catalogo tambem.
      { iniciarDigitando: jest.fn(), pararDigitando: jest.fn() } as never,
      { transcrever: jest.fn(), disponivel: () => true },
      new MemoriaDeGrupoService(),
      { ler: jest.fn() } as never,
      { analisar: jest.fn() } as never,
      SEM_FOTO_DE_PECA,
      SEM_PROMPT_DE_IMAGEM,
    );
    const falar = (texto: string) =>
      roteador.execute({ de: DE, texto, em: Date.now() });

    return { falar, buscas, catalogos, whatsapp };
  };

  it('"consultar peça" sem menu, nome errado, nome certo — e a lista vem', async () => {
    const { falar, catalogos } = montar();

    const pedido = await falar('consultar peça');
    expect(pedido.motivo).toBe('catalogo_consulta_pedida');
    expect(pedido.resposta).toContain('referência da peça');

    const errado = await falar('Anel de diamente');
    expect(errado.motivo).toBe('consulta_sem_resultado');

    const certo = await falar('anel de diamante');
    expect(certo.motivo).toBe('consulta_por_descricao');
    expect(certo.resposta).toContain('AN100');

    // Em nenhum momento a lista de catalogos.
    expect(catalogos.listarAbertos).not.toHaveBeenCalled();
  });

  it('a pergunta direta ja procura, sem as palavras do pedido', async () => {
    const { falar, buscas, catalogos } = montar();

    const r = await falar('quanto custa o anel de diamante?');

    expect(r.motivo).toBe('consulta_por_descricao');
    expect(r.resposta).toContain('AN100');
    // "quanto" e "custa" nao estao em etiqueta nenhuma: procurados, zerariam
    // a busca.
    expect(buscas[buscas.length - 1]).not.toMatch(/quanto|custa|\?/);
    expect(catalogos.listarAbertos).not.toHaveBeenCalled();
  });

  it('depois do cumprimento, dizer o que precisa continua funcionando', async () => {
    // Era "com o menu na tela, dizer o que precisa funciona como o numero".
    // O menu saiu em 28/09, e o que este teste protege agora e o que sobrou —
    // e e o que sempre importou: NAO precisar de menu para pedir o que quer.
    const { falar, catalogos } = montar();

    const saudacao = await falar('oi');
    expect(saudacao.motivo).toBe('recepcao_saudacao');
    expect(saudacao.resposta).toContain('Em que posso ajudar hoje?');

    const r = await falar('quero consultar uma peça');
    expect(r.motivo).toBe('catalogo_consulta_pedida');
    expect(catalogos.listarAbertos).not.toHaveBeenCalled();
  });

  it('o que nao e deste canal recebe o MENU, e nao a lista de catalogos', async () => {
    // 21/09/2026: o Lucas, como estoquista, perguntou "qual minha carteira?"
    // e recebeu os quatro catalogos abertos. A lista era o CHAO — caia nela
    // tudo que as regras nao tratavam.
    const { falar, catalogos } = montar();

    const r = await falar('qual minha carteira?');

    expect(r.motivo).toBe('fora_do_escopo_menu');
    expect(r.resposta).toContain('foto com a referência');
    expect(catalogos.listarAbertos).not.toHaveBeenCalled();
  });

  it('"tem foto em aberto?" lista o que espera E reenvia a imagem', async () => {
    // 21/09/2026, pedido do Lucas: "nao posso pedir para ver as fotos que
    // estao abertas?" — e "como vou saber qual e?", porque o codigo sozinho
    // nao diz qual peca e.
    const { falar, catalogos, whatsapp } = montar();
    catalogos.listarEmAprovacao.mockResolvedValue([
      { id: 'f1', codigoErp: 'AN24361', arquivoId: 'arq-1' },
    ]);

    const r = await falar('tem foto em aberto?');

    expect(r.motivo).toBe('catalogo_pendentes');
    expect(r.resposta).toContain('AN24361');
    expect(r.resposta).toContain('aqui embaixo');
    // O reenvio sai sem await — espera o proximo tique do laco de eventos.
    await new Promise((ok) => setImmediate(ok));
    expect(whatsapp.enviarImagem).toHaveBeenCalledTimes(1);
    expect(whatsapp.enviarImagem.mock.calls[0][3]).toContain('AN24361');
  });

  it('sem nada pendurado, a pergunta recebe um "nao tem" — e nao o menu', async () => {
    const { falar, whatsapp } = montar();

    const r = await falar('tem foto em aberto?');

    expect(r.motivo).toBe('catalogo_sem_pendentes');
    expect(whatsapp.enviarImagem).not.toHaveBeenCalled();
  });

  it('"tem foto para aprovar?" tambem e pergunta — a 1a versao errava nisso', async () => {
    // "aprovar" tinha ficado de fora da lista, com medo de "mandar foto para
    // aprovar". Quem separa as duas intencoes e o VERBO DE ENVIO, e nao a
    // palavra — foi a primeira frase que o Lucas tentou, e caiu no menu.
    const { falar, catalogos } = montar();
    catalogos.listarEmAprovacao.mockResolvedValue([
      { id: 'f1', codigoErp: 'AN24361', arquivoId: 'arq-1' },
    ]);

    const r = await falar('tem foto para aprovar?');

    expect(r.motivo).toBe('catalogo_pendentes');
    expect(r.resposta).toContain('AN24361');
  });

  it('"quero mandar foto para aprovar" continua sendo ENVIO', async () => {
    // O outro lado da mesma regra: com verbo de envio, e anuncio do que vai
    // fazer — mesmo dizendo "aprovar".
    const { falar, catalogos } = montar();
    catalogos.listarEmAprovacao.mockResolvedValue([
      { id: 'f1', codigoErp: 'AN24361', arquivoId: 'arq-1' },
    ]);

    const r = await falar('quero mandar foto para aprovar');

    expect(r.motivo).toBe('catalogo_intencao');
  });

  it('quem pergunta POR CATALOGO continua recebendo a lista', async () => {
    // A lista nao sumiu: ela deixou de ser o chao e virou resposta de quem
    // perguntou por ela.
    const { falar, catalogos } = montar();

    const r = await falar('quais catalogos estao abertos?');

    expect(r.motivo).toBe('catalogo_conversa');
    expect(catalogos.listarAbertos).toHaveBeenCalled();
  });
});
