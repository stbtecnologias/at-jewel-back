import type { Vendedora } from '../../vendedoras/domain/entities/vendedora.entity';
import type { IVendedoraRepository } from '../../vendedoras/domain/ports/repositories/vendedora-repository.port';
import type {
  Aviso,
  IAvisosRepository,
} from '../domain/ports/repositories/avisos-repository.port';
import type { EnviarRecadoUseCase } from './use-cases/enviar-recado.use-case';
import {
  RecadoDaGestaoService,
  type FerramentasDoRecado,
} from './recado-da-gestao.service';

function vendedoraFalsa(id: string, nome: string): Vendedora {
  return { id, nome, ativo: true } as unknown as Vendedora;
}

const SETE = [
  { id: 'v1', nome: 'Maria' },
  { id: 'v2', nome: 'Joana' },
  { id: 'v3', nome: 'Carla' },
  { id: 'v4', nome: 'Patricia' },
  { id: 'v5', nome: 'Luciana' },
  { id: 'v6', nome: 'Renata' },
];

function avisoFalso(over: Partial<Aviso> = {}): Aviso {
  return {
    id: 'a-1',
    codigo: 'ABCDEF',
    texto: 'Bom dia, gente.',
    estado: 'RASCUNHO',
    // AGORA, e nao uma data fixa: o rascunho tem validade de duas horas, e
    // um fixture do passado passaria a contar como vencido com o relogio.
    criadoEm: new Date(),
    enviadoEm: null,
    ...over,
  };
}

describe('RecadoDaGestaoService.handlers', () => {
  let repo: jest.Mocked<IAvisosRepository>;
  let vendedoras: jest.Mocked<IVendedoraRepository>;
  let enviarRecado: jest.Mocked<EnviarRecadoUseCase>;
  let servico: RecadoDaGestaoService;
  // Com `usuarioId` as tres existem — e e o que o ultimo teste fixa ao
  // conferir que sem ele o objeto sai vazio.
  let h: Required<FerramentasDoRecado>;

  beforeEach(() => {
    repo = {
      rascunhar: jest.fn().mockResolvedValue(avisoFalso()),
      rascunhoPorCodigo: jest.fn().mockResolvedValue(avisoFalso()),
      // Sem rascunho vivo: o padrao e preparar do zero.
      rascunhoDoDono: jest.fn().mockResolvedValue(null),
      destinatarios: jest.fn().mockResolvedValue([]),
      reservar: jest.fn().mockResolvedValue(true),
      fecharDestinatario: jest.fn(),
      enviados: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<IAvisosRepository>;

    vendedoras = {
      buscarPorId: jest
        .fn()
        .mockImplementation(async (id: string) => {
          const achada = SETE.find((v) => v.id === id);
          return achada ? vendedoraFalsa(achada.id, achada.nome) : null;
        }),
    } as unknown as jest.Mocked<IVendedoraRepository>;

    enviarRecado = {
      selecionar: jest.fn().mockResolvedValue({
        alcancadas: SETE,
        semWhatsapp: [],
        naoAchados: [],
      }),
      execute: jest.fn().mockResolvedValue({
        enviadas: SETE.map((v) => v.nome),
        naoEntregues: [],
        jaSaiu: false,
      }),
    } as unknown as jest.Mocked<EnviarRecadoUseCase>;

    servico = new RecadoDaGestaoService(repo, enviarRecado, vendedoras);
    h = servico.handlers('u1', 'Fernanda', null) as Required<FerramentasDoRecado>;
  });

  // ======================================================================
  // prepararAviso — a previa
  // ======================================================================

  it('a previa mostra o texto montado, para quantas vai, e o codigo', async () => {
    const r = await h.prepararAviso({ texto: 'Bom dia, gente.' });
    expect(r.mensagem).toContain('Aviso de Fernanda:');
    expect(r.mensagem).toContain('6 vendedoras');
    expect(r.mensagem).toMatch(/[A-HJ-NP-Z2-9]{6}/);
  });

  // ======================================================================
  // ELA CONFIRMOU DUAS VEZES — 30/11, no WhatsApp dele:
  //
  //   "Quero enviar: Feliz Natal!"  -> prévia, "Posso enviar?"
  //   "pode"                        -> "Confirmando... Posso enviar?"
  //   "pode"                        -> enviado
  //
  // O MOTIVO NÃO É O MODELO SER CHATO. A memória da conversa guarda só o
  // TEXTO das mensagens, não o resultado das ferramentas — então no turno do
  // "pode" ele já não tem o código, e precisa preparar de novo só para reavê-lo.
  // E a prévia que eu devolvia mandava, SEMPRE, mostrar e perguntar. Então ele
  // perguntava de novo, obediente.
  //
  // O CONSERTO USA O QUE JÁ EXISTE: o preparo sabe se o código NASCEU agora ou
  // foi REAPROVEITADO. Reaproveitado significa que ela JÁ VIU esta prévia — e
  // aí a instrução é outra: se ela confirmou, manda agora.
  // ======================================================================

  it('previa NOVA manda mostrar e perguntar uma vez', async () => {
    const r = await h.prepararAviso({ texto: 'Feliz Natal!' });
    expect(r.mensagem).toContain('pergunte UMA vez');
    expect(r.codigoNovo).toBe('ABCDEF');
  });

  it('previa REAPROVEITADA manda enviar, e nao perguntar de novo', async () => {
    repo.rascunhoDoDono.mockResolvedValue(
      avisoFalso({ codigo: 'ABCDEF', texto: 'Feliz Natal!' }),
    );
    repo.destinatarios.mockResolvedValue(
      SETE.map((v) => ({
        vendedoraId: v.id,
        estado: 'PREVISTO' as const,
        enviadoEm: null,
      })),
    );

    const r = await h.prepararAviso({ texto: 'Feliz Natal!' });

    expect(r.mensagem).toContain('JÁ VIU');
    expect(r.mensagem).toContain('ABCDEF');
    expect(r.mensagem).not.toContain('pergunte UMA vez');
    // E o codigo NAO e anunciado como novo: e isso que deixa o envio sair no
    // mesmo turno, em vez de a trava recusar.
    expect(r.codigoNovo).toBeUndefined();
  });

  it('a previa lista os nomes de quem vai receber', async () => {
    const r = await h.prepararAviso({ texto: 'Bom dia, gente.' });
    expect(r.mensagem).toContain('Maria');
    expect(r.mensagem).toContain('Renata');
  });

  it('a previa avisa quem nao vai receber, ANTES de mandar', async () => {
    enviarRecado.selecionar.mockResolvedValue({
      alcancadas: SETE,
      semWhatsapp: [{ id: 'v9', nome: 'Fulana' }],
      naoAchados: [],
    });
    const r = await h.prepararAviso({ texto: 'Bom dia.' });
    expect(r.mensagem).toContain('Fulana');
    expect(r.mensagem).toContain('sem WhatsApp');
  });

  it('estreitar por nome muda a contagem da previa', async () => {
    enviarRecado.selecionar.mockResolvedValue({
      alcancadas: [{ id: 'v1', nome: 'Maria' }],
      semWhatsapp: [],
      naoAchados: [],
    });
    const r = await h.prepararAviso({ texto: 'Bom dia.', vendedoras: ['Maria'] });
    expect(enviarRecado.selecionar).toHaveBeenCalledWith(null, ['Maria']);
    expect(r.mensagem).toContain('1 vendedora');
    expect(r.mensagem).not.toContain('1 vendedoras');
  });

  it('nome que ela nao alcanca aparece como nao achado e nao prepara nada', async () => {
    enviarRecado.selecionar.mockResolvedValue({
      alcancadas: [],
      semWhatsapp: [],
      naoAchados: ['Beatriz'],
    });
    const r = await h.prepararAviso({ texto: 'Bom dia.', vendedoras: ['Beatriz'] });
    expect(r.mensagem).toContain('Beatriz');
    expect(r.mensagem).toContain('NÃO PREPAREI');
    expect(repo.rascunhar).not.toHaveBeenCalled();
  });

  it('zero alcancadas nao prepara nada e diz por que', async () => {
    enviarRecado.selecionar.mockResolvedValue({
      alcancadas: [],
      semWhatsapp: [],
      naoAchados: [],
    });
    const r = await h.prepararAviso({ texto: 'Bom dia.' });
    expect(r.mensagem).toContain('NÃO PREPAREI');
    expect(repo.rascunhar).not.toHaveBeenCalled();
  });

  it('texto vazio nao prepara nada', async () => {
    const r = await h.prepararAviso({ texto: '   ' });
    expect(r.mensagem).toContain('NÃO PREPAREI');
    expect(repo.rascunhar).not.toHaveBeenCalled();
  });

  it('texto longo nao prepara nada e diz o teto', async () => {
    const r = await h.prepararAviso({ texto: 'x'.repeat(401) });
    expect(r.mensagem).toContain('NÃO PREPAREI');
    expect(r.mensagem).toContain('400');
    expect(repo.rascunhar).not.toHaveBeenCalled();
  });

  it('a selecao acontece ANTES de gravar o rascunho, e os alvos sao os alcancados', async () => {
    await h.prepararAviso({ texto: 'Bom dia.' });
    expect(repo.rascunhar).toHaveBeenCalledWith(
      'u1',
      'Bom dia.',
      expect.any(String),
      ['v1', 'v2', 'v3', 'v4', 'v5', 'v6'],
      // A quinta lista: as sem WhatsApp, gravadas ja fechadas. Vazia aqui.
      [],
    );
  });

  it('nenhum handler aceita "de quem" — o solicitante vem por closure', async () => {
    // Nenhuma das tres ferramentas tem campo de remetente: o nome e o dono
    // entram pela closure, e nao ha o que o modelo preencha errado.
    await h.prepararAviso({ texto: 'Bom dia.' });
    expect(repo.rascunhar.mock.calls[0][0]).toBe('u1');
    const r = await h.prepararAviso({ texto: 'Bom dia.' });
    expect(r.mensagem).toContain('Aviso de Fernanda:');
  });

  // ======================================================================
  // enviarAviso — a confirmacao
  // ======================================================================

  it('enviar com codigo errado nao envia e devolve frase que o modelo entende', async () => {
    repo.rascunhoPorCodigo.mockResolvedValue(null);
    const r = await h.enviarAviso({ codigo: 'ZZZZZZ' });
    expect(enviarRecado.execute).not.toHaveBeenCalled();
    expect(r.mensagem).toContain('NÃO ENVIEI');
  });

  it('o resultado honesto: quantas foram e quem nao recebeu', async () => {
    enviarRecado.execute.mockResolvedValue({
      enviadas: ['Maria', 'Joana', 'Carla', 'Patricia', 'Luciana', 'Renata'],
      naoEntregues: [{ nome: 'Fulana', motivo: 'SEM_WHATSAPP' }],
      jaSaiu: false,
    });
    const r = await h.enviarAviso({ codigo: 'ABCDEF' });
    expect(r.mensagem).toContain('6 vendedoras');
    expect(r.mensagem).toContain('Fulana');
    expect(r.mensagem).toContain('sem WhatsApp');
  });

  it('ninguem recebeu nao vira "enviado"', async () => {
    enviarRecado.execute.mockResolvedValue({
      enviadas: [],
      naoEntregues: [{ nome: 'Maria', motivo: 'FALHOU' }],
      jaSaiu: false,
    });
    const r = await h.enviarAviso({ codigo: 'ABCDEF' });
    expect(r.mensagem).toContain('NÃO ENVIEI');
    expect(r.mensagem).toContain('Maria');
  });

  it('o envio passa o solicitante da closure para o envelope', async () => {
    await h.enviarAviso({ codigo: 'ABCDEF' });
    expect(enviarRecado.execute).toHaveBeenCalledWith({
      aviso: expect.objectContaining({ id: 'a-1' }),
      solicitante: 'Fernanda',
    });
  });

  it('sem usuarioId os handlers nem existem', () => {
    expect(servico.handlers(null, 'Fernanda', null)).toEqual({});
  });

  // ======================================================================
  // consultarAvisos — a leitura
  // ======================================================================

  it('consultarAvisos devolve quem recebeu, quem nao, e o TEXTO', async () => {
    repo.enviados.mockResolvedValue([
      {
        aviso: avisoFalso({
          estado: 'ENVIADO',
          enviadoEm: new Date('2026-11-29T12:12:00Z'),
        }),
        destinatarios: [
          { vendedoraId: 'v1', estado: 'ENVIADO', enviadoEm: new Date() },
          { vendedoraId: 'v2', estado: 'SEM_WHATSAPP', enviadoEm: null },
        ],
      },
    ]);
    const r = await h.consultarAvisos({});
    expect(r.mensagem).toContain('Bom dia, gente.');
    expect(r.mensagem).toContain('Maria');
    expect(r.mensagem).toContain('Joana');
  });

  it('consultarAvisos sem dias olha os ultimos 7', async () => {
    await h.consultarAvisos({});
    const desde = repo.enviados.mock.calls[0][1];
    const dias = (Date.now() - desde.getTime()) / 86_400_000;
    expect(dias).toBeGreaterThan(6.9);
    expect(dias).toBeLessThan(7.1);
  });

  it('consultarAvisos respeita os dias pedidos, com teto de leitura', async () => {
    await h.consultarAvisos({ dias: 30 });
    const desde = repo.enviados.mock.calls[0][1];
    const dias = (Date.now() - desde.getTime()) / 86_400_000;
    expect(dias).toBeGreaterThan(29.9);
    expect(repo.enviados.mock.calls[0][0]).toBe('u1');
    expect(repo.enviados.mock.calls[0][2]).toBe(50);
  });

  it('consultarAvisos sem recado nenhum diz que nao houve', async () => {
    repo.enviados.mockResolvedValue([]);
    const r = await h.consultarAvisos({});
    expect(r.mensagem).toContain('Nenhum recado');
  });

  it('vendedora que saiu do cadastro nao derruba a leitura', async () => {
    vendedoras.buscarPorId.mockResolvedValue(null);
    repo.enviados.mockResolvedValue([
      {
        aviso: avisoFalso({ estado: 'ENVIADO', enviadoEm: new Date() }),
        destinatarios: [
          { vendedoraId: 'v1', estado: 'ENVIADO', enviadoEm: new Date() },
        ],
      },
    ]);
    const r = await h.consultarAvisos({});
    expect(r.mensagem).toContain('Bom dia, gente.');
  });

  it('o nome de cada vendedora e resolvido uma vez, mesmo repetido entre avisos', async () => {
    const umAviso = {
      aviso: avisoFalso({ estado: 'ENVIADO', enviadoEm: new Date() }),
      destinatarios: [
        { vendedoraId: 'v1', estado: 'ENVIADO' as const, enviadoEm: new Date() },
      ],
    };
    repo.enviados.mockResolvedValue([umAviso, umAviso, umAviso]);
    await h.consultarAvisos({});
    expect(vendedoras.buscarPorId).toHaveBeenCalledTimes(1);
  });
});

/**
 * ENVIAR SEM O CÓDIGO — 30/11/2026, depois do "não queria confirmar 2 vezes".
 *
 * ============================================================================
 * O MODELO SÓ PREPARAVA DE NOVO PORQUE NÃO TINHA O CÓDIGO.
 *
 * A memória da conversa guarda o TEXTO das mensagens, não o resultado das
 * ferramentas. No turno do "pode", o código da prévia já não estava em lugar
 * nenhum que o modelo pudesse ler — então ele preparava outra vez só para
 * reavê-lo, e isso é o que abria espaço para ele perguntar de novo.
 *
 * Com o código OPCIONAL, a confirmação dela é UMA chamada: `enviar_aviso` sem
 * argumento nenhum manda o único rascunho vivo dela. E é seguro porque rascunho
 * vivo só existe se a prévia foi mostrada, e porque é no máximo UM por pessoa —
 * garantido pelo índice único parcial da migração 78, não por um `if`.
 * ============================================================================
 */
describe('RecadoDaGestaoService.handlers — enviar sem o código', () => {
  let repo: jest.Mocked<IAvisosRepository>;
  let enviarRecado: jest.Mocked<EnviarRecadoUseCase>;
  let h: Required<FerramentasDoRecado>;

  const VIVO = avisoFalso({ id: 'a-7', codigo: 'VIVO22', texto: 'Feliz Natal!' });

  beforeEach(() => {
    repo = {
      rascunhar: jest.fn(),
      rascunhoPorCodigo: jest.fn().mockResolvedValue(null),
      rascunhoDoDono: jest.fn().mockResolvedValue(VIVO),
      destinatarios: jest.fn().mockResolvedValue([]),
      reservar: jest.fn(),
      fecharDestinatario: jest.fn(),
      enviados: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<IAvisosRepository>;

    enviarRecado = {
      selecionar: jest.fn(),
      execute: jest.fn().mockResolvedValue({
        enviadas: ['Aline'],
        naoEntregues: [],
        jaSaiu: false,
      }),
    } as unknown as jest.Mocked<EnviarRecadoUseCase>;

    h = new RecadoDaGestaoService(repo, enviarRecado, {
      buscarPorId: jest.fn(),
    } as never).handlers('u1', 'Lucas', null) as Required<FerramentasDoRecado>;
  });

  it('sem código, manda o único rascunho vivo dela', async () => {
    const r = await h.enviarAviso({});

    expect(repo.rascunhoDoDono).toHaveBeenCalledWith('u1');
    expect(enviarRecado.execute).toHaveBeenCalledWith({
      aviso: VIVO,
      solicitante: 'Lucas',
    });
    expect(r.mensagem).toContain('Enviado');
  });

  it('sem código e sem rascunho vivo: não manda e diz o que fazer', async () => {
    repo.rascunhoDoDono.mockResolvedValue(null);

    const r = await h.enviarAviso({});

    expect(enviarRecado.execute).not.toHaveBeenCalled();
    expect(r.mensagem).toContain('NÃO ENVIEI');
  });

  /* Com código, o caminho antigo continua: o dono E o código no WHERE. */
  it('com código, segue perguntando pelo código daquele dono', async () => {
    repo.rascunhoPorCodigo.mockResolvedValue(VIVO);

    await h.enviarAviso({ codigo: 'vivo22 ' });

    expect(repo.rascunhoPorCodigo).toHaveBeenCalledWith('u1', 'VIVO22');
    expect(repo.rascunhoDoDono).not.toHaveBeenCalled();
  });
});

/**
 * O RECADO PENDENTE ENTRA NO PROMPT — 30/11/2026, pedido dele com estas
 * palavras: *"quero que você entenda o contexto do que está sendo conversado,
 * para não ter que repetir novamente. Você não é um bot com opções fechadas."*
 *
 * ============================================================================
 * A CAUSA DOS TRÊS DEFEITOS DO DIA ERA A MESMA, e as três primeiras correções
 * foram frase na descrição da ferramenta — remendo no sintoma.
 *
 * A memória da conversa guarda o TEXTO das mensagens e nada mais. O rascunho,
 * o código, para quem vai: nada disso chega à agente no turno seguinte. Então:
 *
 *   ela pedia confirmação de novo   — porque não sabia que havia prévia
 *   ela perguntava "recado ou capa?" — porque não sabia que havia recado
 *   ela preparava de novo            — só para reaver o código
 *
 * O MECANISMO JÁ EXISTIA: os combinados entram no prompt a cada mensagem, pelo
 * `CombinadosService.paraPrompt`. O recado pendente passa a entrar igual — e aí
 * ela não adivinha, porque está escrito.
 * ============================================================================
 */
describe('RecadoDaGestaoService.paraPrompt', () => {
  let repo: jest.Mocked<IAvisosRepository>;
  let vendedoras: jest.Mocked<IVendedoraRepository>;
  let servico: RecadoDaGestaoService;

  const VIVO = avisoFalso({
    id: 'a-7',
    codigo: 'VIVO22',
    texto: 'Feliz Natal!',
  });

  beforeEach(() => {
    repo = {
      rascunhoDoDono: jest.fn().mockResolvedValue(VIVO),
      destinatarios: jest.fn().mockResolvedValue([
        { vendedoraId: 'v1', estado: 'PREVISTO', enviadoEm: null },
        { vendedoraId: 'v2', estado: 'PREVISTO', enviadoEm: null },
        { vendedoraId: 'v9', estado: 'SEM_WHATSAPP', enviadoEm: null },
      ]),
    } as unknown as jest.Mocked<IAvisosRepository>;

    vendedoras = {
      buscarPorId: jest.fn().mockImplementation(async (id: string) => {
        const nomes: Record<string, string> = {
          v1: 'Maria',
          v2: 'Joana',
          v9: 'Fulana',
        };
        return nomes[id] ? vendedoraFalsa(id, nomes[id]) : null;
      }),
    } as unknown as jest.Mocked<IVendedoraRepository>;

    servico = new RecadoDaGestaoService(repo, null as never, vendedoras);
  });

  it('sem rascunho vivo o prompt fica como era', async () => {
    repo.rascunhoDoDono.mockResolvedValue(null);
    expect(await servico.paraPrompt('u1')).toBe('');
  });

  it('sem usuarioId nao consulta nada', async () => {
    expect(await servico.paraPrompt(null)).toBe('');
    expect(repo.rascunhoDoDono).not.toHaveBeenCalled();
  });

  it('o prompt diz o texto, para quem vai, e quem nao recebe', async () => {
    const p = await servico.paraPrompt('u1');

    expect(p).toContain('Feliz Natal!');
    expect(p).toContain('Maria');
    expect(p).toContain('Joana');
    expect(p).toContain('Fulana');
    expect(p).toContain('2 vendedoras');
  });

  /* As três coisas que ela errava, agora escritas em vez de adivinhadas. */
  it('o prompt diz que ela JA VIU, para nao pedir confirmacao de novo', async () => {
    const p = await servico.paraPrompt('u1');
    expect(p).toContain('JÁ VIU');
    expect(p).toContain('não pergunte de novo');
  });

  it('o prompt diz como enviar na confirmacao: sem codigo', async () => {
    const p = await servico.paraPrompt('u1');
    expect(p).toContain('enviar_aviso');
    expect(p.toLowerCase()).toContain('sem código');
  });

  it('o prompt diz que ajustar o texto e deste recado, nao de catalogo', async () => {
    const p = await servico.paraPrompt('u1');
    expect(p).toContain('preparar_aviso');
    expect(p.toLowerCase()).toContain('catálogo');
  });

  /* O TEXTO VAI PARA O PROMPT, e nao para o log — a regra de sempre. */
  it('vendedora fora do cadastro nao derruba o prompt', async () => {
    vendedoras.buscarPorId.mockResolvedValue(null);
    const p = await servico.paraPrompt('u1');
    expect(p).toContain('Feliz Natal!');
  });
});

/**
 * A PRÉVIA QUE NINGUÉM CONFIRMOU TEM PRAZO — 30/11/2026.
 *
 * ============================================================================
 * PEDIDO DELE: *"verifica se a mensagem enviada foi dado baixa, para não ficar
 * em rascunho; depois que ela enviou, todas as outras dela em rascunho também
 * dê baixa ou descarta."*
 *
 * A baixa do ENVIADO já estava certa — conferido na cópia: aviso em ENVIADO com
 * `enviado_em`, destinatária em ENVIADO, e zero rascunhos sobrando. E "todas as
 * outras" não existem: é no máximo UM rascunho por pessoa, pelo índice único
 * parcial da migração 78.
 *
 * MAS O PEDIDO DELE APONTA PARA UM PROBLEMA QUE EU CRIEI HOJE. Um rascunho que
 * ela preparou e nunca confirmou ficava vivo para sempre — e desde que o
 * rascunho entrou no system prompt, ele passaria a dizer "RECADO JÁ PREPARADO,
 * esperando a resposta dela" dias depois. Aí um "pode" solto, sobre outro
 * assunto, mandaria um recado de semana passada.
 *
 * O PRAZO É O DA MEMÓRIA DA CONVERSA: duas horas. A prévia é artefato da
 * conversa — quando a conversa expira, a prévia expirou com ela. E `CANCELADO`,
 * que estava na migração sem ninguém escrever, é exatamente para isto.
 * ============================================================================
 */
describe('RecadoDaGestaoService — o rascunho velho', () => {
  let repo: jest.Mocked<IAvisosRepository>;
  let enviarRecado: jest.Mocked<EnviarRecadoUseCase>;
  let servico: RecadoDaGestaoService;

  function rascunhoDe(minutosAtras: number): Aviso {
    return avisoFalso({
      id: 'a-velho',
      codigo: 'VELHO1',
      texto: 'Feliz Natal!',
      criadoEm: new Date(Date.now() - minutosAtras * 60_000),
    });
  }

  beforeEach(() => {
    repo = {
      rascunhoDoDono: jest.fn(),
      rascunhoPorCodigo: jest.fn(),
      descartarRascunho: jest.fn().mockResolvedValue(undefined),
      destinatarios: jest.fn().mockResolvedValue([
        { vendedoraId: 'v1', estado: 'PREVISTO', enviadoEm: null },
      ]),
      rascunhar: jest.fn().mockResolvedValue(avisoFalso()),
      reservar: jest.fn(),
      fecharDestinatario: jest.fn(),
      enviados: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<IAvisosRepository>;

    enviarRecado = {
      selecionar: jest.fn(),
      execute: jest.fn().mockResolvedValue({
        enviadas: ['Maria'],
        naoEntregues: [],
        jaSaiu: false,
      }),
    } as unknown as jest.Mocked<EnviarRecadoUseCase>;

    servico = new RecadoDaGestaoService(repo, enviarRecado, {
      buscarPorId: jest
        .fn()
        .mockResolvedValue(vendedoraFalsa('v1', 'Maria')),
    } as never);
  });

  it('rascunho de uma hora atras ainda entra no prompt', async () => {
    repo.rascunhoDoDono.mockResolvedValue(rascunhoDe(60));
    expect(await servico.paraPrompt('u1')).toContain('Feliz Natal!');
  });

  it('rascunho de tres horas NAO entra no prompt, e e descartado', async () => {
    repo.rascunhoDoDono.mockResolvedValue(rascunhoDe(180));

    expect(await servico.paraPrompt('u1')).toBe('');
    expect(repo.descartarRascunho).toHaveBeenCalledWith('a-velho');
  });

  it('enviar sem codigo nao manda rascunho velho — e diz o que fazer', async () => {
    repo.rascunhoDoDono.mockResolvedValue(rascunhoDe(180));
    const h = servico.handlers('u1', 'Lucas', null) as Required<
      FerramentasDoRecado
    >;

    const r = await h.enviarAviso({});

    expect(enviarRecado.execute).not.toHaveBeenCalled();
    expect(r.mensagem).toContain('NÃO ENVIEI');
    expect(r.mensagem.toLowerCase()).toContain('prepare');
    expect(repo.descartarRascunho).toHaveBeenCalledWith('a-velho');
  });

  it('enviar COM codigo tambem recusa rascunho velho', async () => {
    repo.rascunhoPorCodigo.mockResolvedValue(rascunhoDe(180));
    const h = servico.handlers('u1', 'Lucas', null) as Required<
      FerramentasDoRecado
    >;

    const r = await h.enviarAviso({ codigo: 'VELHO1' });

    expect(enviarRecado.execute).not.toHaveBeenCalled();
    expect(r.mensagem).toContain('NÃO ENVIEI');
  });

  it('preparar de novo NAO reaproveita rascunho velho', async () => {
    repo.rascunhoDoDono.mockResolvedValue(rascunhoDe(180));

    const r = await servico.preparar('u1', 'Feliz Natal!', ['v1']);

    expect(r).toMatchObject({ codigoNovo: true });
    expect(repo.rascunhar).toHaveBeenCalled();
  });
});

/**
 * A CONTAGEM NÃO SE DISCUTE — decisão dele em 30/11/2026:
 * *"Se tem apenas 1 ativa e a pessoa pediu para enviar para todas, envia e
 * ponto. Depois diz que enviou apenas para 1."*
 *
 * ============================================================================
 * O QUE ELA FEZ NO LUGAR DISSO, às 16:01, três vezes na mesma conversa:
 *
 *   "você disse 'as vendedoras', no plural — quer que eu mande para toda a
 *    equipe em vez de só para a Aline?"
 *   "mesmo pedindo para toda a equipe, o recado continua saindo apenas para a
 *    ALINE LOBATO (...) Quer que eu envie assim mesmo ou prefere que eu
 *    verifique a situação das outras antes?"
 *
 * Ela comparou o PLURAL da frase dele com o NÚMERO da prévia e abriu uma
 * pergunta a cada vez. Não é invenção dela: a divergência existe e ninguém
 * tinha dito o que fazer com ela.
 *
 * A REGRA É A MESMA DO RESTO DO RECADO: o resultado honesto vem DEPOIS do
 * envio, e não como interrogatório antes. "Vai para N" é a verdade — quem ela
 * alcança e tem WhatsApp. Mostra, pergunta UMA vez, manda, e aí diz quantas
 * receberam.
 * ============================================================================
 */
describe('RecadoDaGestaoService — a contagem não se discute', () => {
  let repo: jest.Mocked<IAvisosRepository>;
  let enviarRecado: jest.Mocked<EnviarRecadoUseCase>;
  let servico: RecadoDaGestaoService;

  beforeEach(() => {
    repo = {
      rascunhar: jest.fn().mockResolvedValue(
        avisoFalso({ codigo: 'ABCDEF', texto: 'Feliz Natal!' }),
      ),
      rascunhoDoDono: jest.fn().mockResolvedValue(null),
      rascunhoPorCodigo: jest.fn(),
      descartarRascunho: jest.fn(),
      destinatarios: jest.fn().mockResolvedValue([]),
      reservar: jest.fn(),
      fecharDestinatario: jest.fn(),
      enviados: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<IAvisosRepository>;

    enviarRecado = {
      // Uma só alcançada, como no ambiente dele.
      selecionar: jest.fn().mockResolvedValue({
        alcancadas: [{ id: 'v1', nome: 'ALINE LOBATO' }],
        semWhatsapp: [],
        naoAchados: [],
      }),
      execute: jest.fn(),
    } as unknown as jest.Mocked<EnviarRecadoUseCase>;

    servico = new RecadoDaGestaoService(repo, enviarRecado, {
      buscarPorId: jest.fn().mockResolvedValue(vendedoraFalsa('v1', 'ALINE LOBATO')),
    } as never);
  });

  it('a previa manda nao questionar a contagem nem oferecer verificar', async () => {
    const h = servico.handlers('u1', 'Lucas', null) as Required<
      FerramentasDoRecado
    >;

    const r = await h.prepararAviso({ texto: 'Feliz Natal!' });

    expect(r.mensagem).toContain('1 vendedora');
    expect(r.mensagem).toContain('NÃO QUESTIONE');
    expect(r.mensagem.toLowerCase()).toContain('depois do envio');
  });

  it('e o prompt do recado pendente diz o mesmo', async () => {
    repo.rascunhoDoDono.mockResolvedValue(
      avisoFalso({ codigo: 'ABCDEF', texto: 'Feliz Natal!' }),
    );
    repo.destinatarios.mockResolvedValue([
      { vendedoraId: 'v1', estado: 'PREVISTO', enviadoEm: null },
    ]);

    const p = await servico.paraPrompt('u1');

    expect(p).toContain('NÃO QUESTIONE');
  });
});
