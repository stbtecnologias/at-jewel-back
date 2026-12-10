import { handlersDaAgenda } from './handlers-da-agenda';

/**
 * ===========================================================================
 * AS QUATRO FERRAMENTAS DA AGENDA NUM LUGAR SO — 10/12/2026.
 *
 * Ate aqui `consultar_agenda` e `agendar_contato` moravam dentro do
 * `FerramentasVendedoraService`, com `vendedoraId` e `codigoErp` por closure.
 * A agenda de quem NAO VENDE precisa das quatro no canal da Anastasia — e
 * duas copias das mesmas frases divergem, como o cabecalho do proprio
 * `ferramentas-vendedora` ja registra sobre outra duplicacao.
 *
 * ENTAO AS QUATRO SAEM DE UMA FUNCAO SO, e quem chama diz o CONTEXTO: o canal
 * (que decide por onde o toque volta) e, quando existir, a linha de vendedora
 * (que e o que abre carteira e leads).
 *
 * POR QUE UMA FUNCAO, E NAO UM METODO DO `CompromissosService`: aquele servico
 * e montado POSICIONALMENTE por mais de dez specs, e o canal da gestao teria
 * de injetar as mesmas duas dependencias de qualquer jeito. A funcao recebe o
 * que precisa e nao obriga ninguem a reordenar construtor.
 *
 * O DONO CONTINUA ENTRANDO POR CLOSURE. Nenhuma das quatro tem campo "de
 * quem": nao ha o que o modelo preencha errado.
 * ===========================================================================
 */
describe('as quatro ferramentas da agenda num lugar só', () => {
  const QUANDO = '2026-12-11T10:00:00-03:00';

  const compromissoMarcado = {
    id: 'k1',
    tipo: 'VISITA' as const,
    comQuem: { tipo: 'FORNECEDOR' as const, id: 'f-1', nome: 'Safira' },
    quando: new Date(QUANDO),
    lugar: null,
    assunto: null,
  };

  const naAgenda = {
    id: 'k1',
    tipo: 'VISITA' as const,
    comQuem: { tipo: 'FORNECEDOR' as const, id: 'f-1', nome: 'Safira' },
    quando: new Date(QUANDO),
    lugar: 'Rua das Pedras, 10',
    assunto: null,
    estado: 'MARCADO' as const,
    ocasiao: null,
    atendimentoId: null,
  };

  let marcar: { execute: jest.Mock };
  let agenda: { daPessoa: jest.Mock };
  let compromissos: { handlers: jest.Mock };

  beforeEach(() => {
    marcar = {
      execute: jest
        .fn()
        .mockResolvedValue({ status: 'MARCADO', compromisso: compromissoMarcado }),
    };
    agenda = { daPessoa: jest.fn().mockResolvedValue([naAgenda]) };
    compromissos = {
      handlers: jest.fn().mockReturnValue({
        remarcarCompromisso: jest.fn(),
        cancelarCompromisso: jest.fn(),
      }),
    };
  });

  const deps = () =>
    ({ marcar, agenda, compromissos }) as unknown as Parameters<
      typeof handlersDaAgenda
    >[0];

  /** Quem fala pela Anastasia: login, sem linha de vendedora. */
  const doLogin = () =>
    handlersDaAgenda(deps(), { tipo: 'USUARIO', id: 'u1' }, {
      canal: 'ANASTASIA',
    });

  /** Quem fala pela Helena: a vendedora, com o codigo que abre a carteira. */
  const daVendedora = () =>
    handlersDaAgenda(
      deps(),
      { tipo: 'VENDEDORA', id: 'v1' },
      {
        canal: 'HELENA',
        vendedoraId: 'v1',
        vendedoraCodigoErp: '001',
        quemMarcou: 'VENDEDORA',
      },
    );

  it('devolve as quatro ferramentas, e não só remarcar e cancelar', () => {
    expect(Object.keys(doLogin()).sort()).toEqual([
      'agendarContato',
      'cancelarCompromisso',
      'consultarAgenda',
      'remarcarCompromisso',
    ]);
  });

  it('remarcar e cancelar continuam vindo do serviço, com o mesmo dono', () => {
    doLogin();
    // O DONO E O PRIMEIRO ARGUMENTO, e e o de quem fala. Os outros dois
    // chegaram em 10/12 (o 'agora' no padrao e o alcance das outras agendas,
    // que neste contexto nao vem) — o dono nao mudou.
    expect(compromissos.handlers.mock.calls[0][0]).toEqual({
      tipo: 'USUARIO',
      id: 'u1',
    });
    expect(compromissos.handlers.mock.calls[0][2]).toBeUndefined();
  });

  /**
   * SEM VENDEDORA NAO HA CARTEIRA NEM LEADS, e isso nao e perda: quem nao
   * vende nao tem carteira. O `marcar` ja degrada limpo com `codigoErp` nulo
   * (ver `sem código de ERP não há carteira nem leads`, no spec dele), e o
   * caminho do cliente — que abre atendimento — e guardado por `vendedoraId`.
   */
  it('dono login: marca sem vendedora, sem carteira e sem atendimento', async () => {
    await doLogin().agendarContato({
      tipo: 'VISITA',
      quandoIso: QUANDO,
      comQuem: 'Safira',
    });

    const pedido = marcar.execute.mock.calls[0][0];
    expect(pedido.dono).toEqual({ tipo: 'USUARIO', id: 'u1' });
    expect(pedido.canal).toBe('ANASTASIA');
    expect(pedido.vendedoraCodigoErp).toBeNull();
    expect(pedido.vendedoraId ?? null).toBeNull();
  });

  it('dono vendedora: segue indo com o código do ERP, que é o que abre a carteira', async () => {
    await daVendedora().agendarContato({
      tipo: 'VISITA',
      quandoIso: QUANDO,
      comQuem: 'Rosangela',
    });

    const pedido = marcar.execute.mock.calls[0][0];
    expect(pedido.dono).toEqual({ tipo: 'VENDEDORA', id: 'v1' });
    expect(pedido.canal).toBe('HELENA');
    expect(pedido.vendedoraCodigoErp).toBe('001');
    expect(pedido.vendedoraId).toBe('v1');
    expect(pedido.quemMarcou).toBe('VENDEDORA');
  });

  it('a frase de volta é montada no servidor, e diz com quem e quando', async () => {
    const r = (await doLogin().agendarContato({
      tipo: 'VISITA',
      quandoIso: QUANDO,
      comQuem: 'Safira',
    })) as { status: string; mensagem: string };

    expect(r.status).toBe('AGENDADO');
    expect(r.mensagem).toContain('Safira');
    expect(r.mensagem).toContain('Te lembro perto da hora');
  });

  /**
   * A FRASE DO TETO VEIO DO `frase-do-teto-da-agenda.spec.ts`, que morreu
   * junto com a copia que ele cobria: o teto e dito por esta funcao agora.
   *
   * NAO MANDE CONCLUIR: nao existe ferramenta que conclua um compromisso, e a
   * vendedora nao presta conta de compromisso — ela relata a VENDA.
   */
  it('no teto, manda cancelar ou remarcar — nunca concluir', async () => {
    marcar.execute.mockResolvedValue({ status: 'TETO_ATINGIDO', teto: 50 });

    const r = (await doLogin().agendarContato({
      tipo: 'VISITA',
      quandoIso: QUANDO,
    })) as {
      status: string;
      mensagem: string;
    };

    expect(r.status).toBe('TETO_ATINGIDO');
    expect(r.mensagem).toContain('50 compromissos marcados');
    expect(r.mensagem).toContain('cancele ou remarque');
    expect(r.mensagem.toLowerCase()).not.toContain('conclu');
    expect(r.mensagem).toContain('NÃO diga que marcou');
  });

  it('a consulta é sempre do dono que veio por closure — não há campo "de quem"', async () => {
    const r = (await doLogin().consultarAgenda({ periodo: 'HOJE' })) as {
      compromissos: { comQuem?: string; lugar?: string }[];
    };

    expect(agenda.daPessoa).toHaveBeenCalledWith(
      { tipo: 'USUARIO', id: 'u1' },
      'HOJE',
    );
    expect(r.compromissos).toHaveLength(1);
    expect(r.compromissos[0].comQuem).toBe('Safira');
    expect(r.compromissos[0].lugar).toBe('Rua das Pedras, 10');
  });
});
