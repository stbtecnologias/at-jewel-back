import { MarcarCompromissoUseCase } from '../../../compromissos/application/marcar-compromisso.use-case';
import { AgendarContatoVendedoraUseCase } from './agendar-contato-vendedora.use-case';

/**
 * ===========================================================================
 * O `agendar_contato` PASSOU A DELEGAR — 08/12/2026.
 *
 * A ferramenta e a mais antiga do canal interno e a UNICA que escreve. Desde
 * 08/12 ela nao faz mais a maquina do atendimento com as proprias maos: chama
 * o `MarcarCompromissoUseCase`, que faz a mesma coisa e AINDA grava a linha na
 * agenda — e e por essa linha que a gerente ve o compromisso.
 *
 * ESTE ARQUIVO EXISTE PARA PROVAR QUE NADA MUDOU PARA QUEM USA:
 *
 * 1. as tres travas continuam de pe (carteira, homonimo, atendimento de
 *    outra pessoa) e nas mesmas palavras de resposta;
 * 2. o LEMBRETE, a COBRANCA e a NOTA continuam saindo no atendimento, que e
 *    de onde o canal interno fecha a pendencia;
 * 3. e a resolucao NAO ganhou alcance: nome fora da carteira dela nao vira
 *    lead nem texto livre por este caminho. Quem agenda lead e fornecedor e a
 *    ferramenta nova, de proposito.
 * ===========================================================================
 */
describe('AgendarContatoVendedoraUseCase — delegando', () => {
  const EM_DUAS_HORAS = () =>
    new Date(Date.now() + 2 * 60 * 60_000).toISOString();

  let compromissos: {
    marcar: jest.Mock;
    contarMarcados: jest.Mock;
    buscarMarcadoDoAtendimento: jest.Mock;
    remarcar: jest.Mock;
  };
  let clientes: { buscarNaCarteiraPorNome: jest.Mock };
  let leads: { listarPorVendedora: jest.Mock };
  let fornecedores: { listar: jest.Mock };
  let atendimentos: {
    buscarAbertoPorCliente: jest.Mock;
    abrir: jest.Mock;
    reagendar: jest.Mock;
    criarInteracao: jest.Mock;
  };

  function montar() {
    const marcar = new MarcarCompromissoUseCase(
      compromissos as never,
      clientes as never,
      leads as never,
      fornecedores as never,
      atendimentos as never,
    );
    return new AgendarContatoVendedoraUseCase(marcar, clientes as never);
  }

  beforeEach(() => {
    compromissos = {
      marcar: jest.fn().mockImplementation(async (input) => ({
        id: 'k1',
        tipo: input.tipo,
        quando: input.quando,
        comQuem: input.comQuem,
        assunto: input.assunto,
        lugar: input.lugar,
        estado: 'MARCADO',
      })),
      contarMarcados: jest.fn().mockResolvedValue(0),
      buscarMarcadoDoAtendimento: jest.fn().mockResolvedValue(null),
      remarcar: jest.fn().mockResolvedValue(true),
    };
    clientes = {
      buscarNaCarteiraPorNome: jest
        .fn()
        .mockResolvedValue([{ id: 'c-1', nome: 'Rosangela Lima' }]),
    };
    leads = { listarPorVendedora: jest.fn().mockResolvedValue([]) };
    fornecedores = { listar: jest.fn().mockResolvedValue([]) };
    atendimentos = {
      buscarAbertoPorCliente: jest.fn().mockResolvedValue(null),
      abrir: jest.fn().mockResolvedValue({ id: 'at-1', vendedoraId: 'vd-1' }),
      reagendar: jest.fn().mockResolvedValue(undefined),
      criarInteracao: jest.fn().mockResolvedValue({ id: 'i-1' }),
    };
  });

  it('o LEMBRETE, a COBRANCA e a NOTA continuam saindo no atendimento', async () => {
    const r = await montar().execute(
      'vd-1',
      'SEED-VD01',
      'Rosangela',
      EM_DUAS_HORAS(),
    );

    expect(r.status).toBe('AGENDADO');
    if (r.status !== 'AGENDADO') return;
    expect(r.cliente).toBe('Rosangela Lima');

    const tipos = atendimentos.reagendar.mock.calls.map((c) => c[1]);
    expect(tipos).toEqual(['LEMBRETE', 'COBRANCA']);
    expect(atendimentos.criarInteracao).toHaveBeenCalledWith(
      expect.objectContaining({ atendimentoId: 'at-1', tipo: 'NOTA' }),
    );
    // A NOTA continua dizendo que foi ELA, e nao a gestao.
    const nota = atendimentos.criarInteracao.mock.calls[0][0];
    expect(nota.relato).toContain('própria vendedora');
  });

  it('e agora a linha da agenda tambem e gravada, pendurada no atendimento', async () => {
    await montar().execute('vd-1', 'SEED-VD01', 'Rosangela', EM_DUAS_HORAS());

    expect(compromissos.marcar).toHaveBeenCalledTimes(1);
    const input = compromissos.marcar.mock.calls[0][0];
    expect(input.dono).toEqual({ tipo: 'VENDEDORA', id: 'vd-1' });
    expect(input.canal).toBe('HELENA');
    expect(input.tipo).toBe('TELEFONEMA');
    expect(input.comQuem).toEqual({
      tipo: 'CLIENTE',
      id: 'c-1',
      nome: 'Rosangela Lima',
    });
    expect(input.atendimentoId).toBe('at-1');
    // A cobranca e a do atendimento — o CHECK do banco recusaria as duas.
    expect(input.cobrarEm).toBeNull();
  });

  it('nome fora da carteira dela NAO vira lead nem texto livre', async () => {
    clientes.buscarNaCarteiraPorNome.mockResolvedValue([]);

    const r = await montar().execute(
      'vd-1',
      'SEED-VD01',
      'Aslan',
      EM_DUAS_HORAS(),
    );

    expect(r.status).toBe('CLIENTE_NAO_ENCONTRADO');
    expect(leads.listarPorVendedora).not.toHaveBeenCalled();
    expect(fornecedores.listar).not.toHaveBeenCalled();
    expect(compromissos.marcar).not.toHaveBeenCalled();
    expect(atendimentos.abrir).not.toHaveBeenCalled();
  });

  it('dois homonimos param o fluxo e devolvem a lista', async () => {
    clientes.buscarNaCarteiraPorNome.mockResolvedValue([
      { id: 'c-1', nome: 'Rosangela Lima' },
      { id: 'c-2', nome: 'Rosangela Souza' },
    ]);

    const r = await montar().execute(
      'vd-1',
      'SEED-VD01',
      'Rosangela',
      EM_DUAS_HORAS(),
    );

    expect(r.status).toBe('CLIENTE_AMBIGUO');
    if (r.status !== 'CLIENTE_AMBIGUO') return;
    expect(r.nomes).toEqual(['Rosangela Lima', 'Rosangela Souza']);
    expect(compromissos.marcar).not.toHaveBeenCalled();
  });

  it('horario no passado continua sendo HORARIO_INVALIDO, sem motivo nenhum vazando', async () => {
    const r = await montar().execute(
      'vd-1',
      'SEED-VD01',
      'Rosangela',
      '2020-01-01T10:00:00-03:00',
    );

    expect(r).toEqual({ status: 'HORARIO_INVALIDO' });
    expect(clientes.buscarNaCarteiraPorNome).not.toHaveBeenCalled();
  });

  it('sem codigo do ERP a resposta e identica a de nome errado', async () => {
    const r = await montar().execute(
      'vd-1',
      null,
      'Rosangela',
      EM_DUAS_HORAS(),
    );

    expect(r.status).toBe('CLIENTE_NAO_ENCONTRADO');
    expect(clientes.buscarNaCarteiraPorNome).not.toHaveBeenCalled();
  });

  it('atendimento aberto de OUTRA vendedora nao e tocado', async () => {
    atendimentos.buscarAbertoPorCliente.mockResolvedValue({
      id: 'at-9',
      vendedoraId: 'vd-OUTRA',
    });

    const r = await montar().execute(
      'vd-1',
      'SEED-VD01',
      'Rosangela',
      EM_DUAS_HORAS(),
    );

    expect(r).toEqual({
      status: 'ATENDIMENTO_DE_OUTRA_PESSOA',
      cliente: 'Rosangela Lima',
    });
    expect(atendimentos.reagendar).not.toHaveBeenCalled();
    expect(compromissos.marcar).not.toHaveBeenCalled();
  });

  /**
   * O TETO E NOVO NESTE CAMINHO, e por isso ganhou status proprio.
   *
   * Antes de 08/12 `agendar_contato` nao tinha teto — a maquina do atendimento
   * nao tem lista para encher. Agora ela grava na agenda, e a agenda tem teto.
   * Responder "horario invalido" seria mentira, e cair no `default` do servico
   * faria a agente dizer "nao achei essa cliente", que e pior.
   */
  it('no teto, nada e escrito e a resposta diz o teto', async () => {
    compromissos.contarMarcados.mockResolvedValue(50);

    const r = await montar().execute(
      'vd-1',
      'SEED-VD01',
      'Rosangela',
      EM_DUAS_HORAS(),
    );

    expect(r).toEqual({ status: 'TETO_ATINGIDO', teto: 50 });
    expect(atendimentos.abrir).not.toHaveBeenCalled();
    expect(atendimentos.reagendar).not.toHaveBeenCalled();
    expect(compromissos.marcar).not.toHaveBeenCalled();
  });
});
