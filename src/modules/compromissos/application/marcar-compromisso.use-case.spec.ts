import {
  MarcarCompromissoUseCase,
  MAXIMO_HOMONIMOS,
  MINUTOS_COBRANCA,
  MINUTOS_TOQUE,
  TETO_DE_MARCADOS,
} from './marcar-compromisso.use-case';
import type { MarcarCompromissoInput } from '../domain/ports/repositories/compromissos-repository.port';

/**
 * ===========================================================================
 * MARCAR UM COMPROMISSO QUE NAO E COM CLIENTE — 08/12/2026.
 *
 * "Agendar uma visita ao fornecedor X.. entao nao precisa de cadastro".
 *
 * O caminho do CLIENTE entra na tarefa seguinte, porque ele delega ao
 * atendimento (toque, cobranca, nota, SLA) e isso e o que esta em producao
 * hoje — tem de ser provado separado.
 *
 * ---------------------------------------------------------------------------
 * O HORARIO NO PASSADO E RECUSADO, e isso corrigiu o plano.
 *
 * Eu havia escrito "no passado: marca, mas nao toca". Errado para esta casa:
 * o `motivoDoInstante` (shared/tempo) RECUSA passado, ilegivel e distante, e
 * distingue os tres desde 08/10/2026 — porque a gestora colava a agenda do dia
 * as 17h e a agente perguntava "para quando e a reuniao das 16h?", pergunta
 * sem sentido quando a hora estava escrita ali. A resposta honesta e "essa ja
 * passou, nao guardei".
 *
 * O caso real de "nao tocar no vazio" e outro, e continua valendo: compromisso
 * daqui a DEZ minutos tem toque no passado, e esse e que nao se agenda.
 * ---------------------------------------------------------------------------
 * ===========================================================================
 */

const AGORA = new Date('2026-12-08T10:00:00-03:00');
const emHoras = (h: number) =>
  new Date(AGORA.getTime() + h * 60 * 60_000).toISOString();

function montar(
  opcoes: {
    clientes?: { id: string; nome: string }[];
    leads?: { id: string; nome: string | null; apelido: string | null }[];
    fornecedores?: {
      id: string;
      nome: string;
      logradouro: string | null;
      numero: string | null;
      bairro: string | null;
      cidade: string | null;
      estado: string | null;
    }[];
    marcados?: number;
    emCurso?: { id: string; vendedoraId: string } | null;
    jaMarcadoNoAtendimento?: { id: string } | null;
  } = {},
) {
  const gravados: MarcarCompromissoInput[] = [];
  const repo = {
    marcar: jest.fn(async (input: MarcarCompromissoInput) => {
      gravados.push(input);
      return {
        id: 'k1',
        tipo: input.tipo,
        quando: input.quando,
        comQuem: input.comQuem,
        assunto: input.assunto,
        lugar: input.lugar,
        estado: 'MARCADO' as const,
      };
    }),
    contarMarcados: jest.fn().mockResolvedValue(opcoes.marcados ?? 0),
    buscarAbertoDoAtendimento: jest
      .fn()
      .mockResolvedValue(opcoes.jaMarcadoNoAtendimento ?? null),
    remarcar: jest.fn().mockResolvedValue(true),
  };
  const atendimentos = {
    buscarAbertoPorCliente: jest.fn().mockResolvedValue(opcoes.emCurso ?? null),
    abrir: jest.fn().mockResolvedValue({ id: 'at1', vendedoraId: 'v1' }),
    reagendar: jest.fn().mockResolvedValue(undefined),
    criarInteracao: jest.fn().mockResolvedValue({ id: 'i1' }),
  };
  const uc = new MarcarCompromissoUseCase(
    repo as never,
    { buscarNaCarteiraPorNome: jest.fn().mockResolvedValue(opcoes.clientes ?? []) } as never,
    { listarPorVendedora: jest.fn().mockResolvedValue(opcoes.leads ?? []) } as never,
    { listar: jest.fn().mockResolvedValue(opcoes.fornecedores ?? []) } as never,
    atendimentos as never,
  );
  return { uc, repo, gravados, atendimentos };
}

const pedido = (p: Partial<Parameters<MarcarCompromissoUseCase['execute']>[0]> = {}) => ({
  dono: { tipo: 'VENDEDORA' as const, id: 'v1' },
  canal: 'HELENA' as const,
  vendedoraCodigoErp: '007',
  tipo: 'VISITA' as const,
  quandoIso: emHoras(5),
  agora: AGORA,
  ...p,
});

describe('MarcarCompromissoUseCase — sem cliente', () => {
  /* ESTE É O TESTE: a frase que pediu a funcionalidade. */
  it('visita a fornecedor é marcada, e o lugar vem do cadastro', async () => {
    const { uc, gravados } = montar({
      fornecedores: [
        {
          id: 'f1',
          nome: 'SAFIRA JOIAS',
          logradouro: 'Av. Central',
          numero: '200',
          bairro: 'Centro',
          cidade: 'Belém',
          estado: 'PA',
        },
      ],
    });

    const r = await uc.execute(pedido({ comQuem: 'Safira' }));

    expect(r.status).toBe('MARCADO');
    expect(gravados[0].comQuem).toEqual({
      tipo: 'FORNECEDOR',
      id: 'f1',
      nome: 'SAFIRA JOIAS',
      lugar: 'Av. Central, 200 — Centro, Belém/PA',
    });
    expect(gravados[0].lugar).toBe('Av. Central, 200 — Centro, Belém/PA');
  });

  it('o lugar que ela disse ganha do cadastro', async () => {
    const { uc, gravados } = montar({
      fornecedores: [
        { id: 'f1', nome: 'SAFIRA', logradouro: 'Av. Central', numero: '200', bairro: null, cidade: 'Belém', estado: 'PA' },
      ],
    });

    await uc.execute(pedido({ comQuem: 'Safira', lugar: 'na feira, estande 12' }));

    expect(gravados[0].lugar).toBe('na feira, estande 12');
  });

  it('feira não ganha cobrança — não há a quem perguntar como foi', async () => {
    const { uc, gravados } = montar();

    await uc.execute(pedido({ tipo: 'FEIRA', comQuem: null, assunto: 'feira em São Paulo' }));

    expect(gravados[0].comQuem).toEqual({ tipo: 'NINGUEM' });
    expect(gravados[0].cobrarEm).toBeNull();
  });

  it('telefonema para lead ganha cobrança', async () => {
    const { uc, gravados } = montar({
      leads: [{ id: 'l1', nome: 'Marcos Dias', apelido: null }],
    });

    await uc.execute(pedido({ tipo: 'TELEFONEMA', comQuem: 'Marcos' }));

    expect(gravados[0].comQuem).toEqual({ tipo: 'LEAD', id: 'l1', nome: 'Marcos Dias' });
    expect(gravados[0].cobrarEm).toEqual(
      new Date(new Date(pedido().quandoIso).getTime() + MINUTOS_COBRANCA * 60_000),
    );
  });

  it('o toque é 15 minutos antes, e a cobrança 60 depois', async () => {
    const { uc, gravados } = montar({
      fornecedores: [{ id: 'f1', nome: 'SAFIRA', logradouro: null, numero: null, bairro: null, cidade: null, estado: null }],
    });
    const quandoIso = emHoras(5);

    await uc.execute(pedido({ quandoIso, comQuem: 'Safira' }));

    const quando = new Date(quandoIso).getTime();
    expect(gravados[0].notificarEm).toEqual(new Date(quando - MINUTOS_TOQUE * 60_000));
    expect(gravados[0].cobrarEm).toEqual(new Date(quando + MINUTOS_COBRANCA * 60_000));
  });

  /* Review Focus 1, corrigido: o passado é RECUSADO, e com o motivo certo. */
  it('horário no passado é recusado, e diz que já passou', async () => {
    const { uc, repo } = montar();

    const r = await uc.execute(pedido({ quandoIso: emHoras(-2) }));

    expect(r).toEqual({ status: 'HORARIO_INVALIDO', motivo: 'PASSADO' });
    expect(repo.marcar).not.toHaveBeenCalled();
  });

  it('horário ilegível e horário distante têm motivos próprios', async () => {
    const { uc } = montar();

    await expect(uc.execute(pedido({ quandoIso: 'amanhã de manhã' }))).resolves.toEqual({
      status: 'HORARIO_INVALIDO',
      motivo: 'ILEGIVEL',
    });
    await expect(uc.execute(pedido({ quandoIso: emHoras(24 * 365) }))).resolves.toEqual({
      status: 'HORARIO_INVALIDO',
      motivo: 'DISTANTE',
    });
  });

  /* O caso real de não tocar no vazio. */
  it('compromisso daqui a dez minutos é marcado SEM toque — não se toca no passado', async () => {
    const { uc, gravados } = montar();

    const r = await uc.execute(pedido({ quandoIso: emHoras(10 / 60), comQuem: null }));

    expect(r.status).toBe('MARCADO');
    expect(gravados[0].notificarEm).toBeNull();
  });

  it('nome ambíguo devolve a lista, e não marca nada', async () => {
    const { uc, repo } = montar({
      clientes: [
        { id: 'cl1', nome: 'Ana Paula' },
        { id: 'cl2', nome: 'Ana Lúcia' },
      ],
    });

    const r = await uc.execute(pedido({ comQuem: 'Ana' }));

    expect(r).toEqual({ status: 'AMBIGUO', nomes: ['Ana Paula', 'Ana Lúcia'] });
    expect(repo.marcar).not.toHaveBeenCalled();
  });

  /**
   * O FORNECEDOR ERA A UNICA BUSCA SEM TETO.
   *
   * Cliente da carteira pede `MAXIMO_HOMONIMOS`; lead dela pede
   * `MAXIMO_LEADS`. O fornecedor e da casa inteira e a busca e `ILIKE`
   * `%nome%`, entao "ouro" varre o cadastro todo — e a lista de nomes cai
   * inteira dentro de uma mensagem de WhatsApp, que e onde ela le.
   */
  it('a lista de fornecedores homônimos não passa do teto', async () => {
    const muitos = Array.from({ length: 9 }, (_, i) => ({
      id: `f${i}`,
      nome: `Ourives ${i}`,
      logradouro: null,
      numero: null,
      bairro: null,
      cidade: null,
      estado: null,
    }));
    const { uc, repo } = montar({ fornecedores: muitos });

    const r = await uc.execute(pedido({ comQuem: 'ourives' }));

    expect(r.status).toBe('AMBIGUO');
    if (r.status !== 'AMBIGUO') throw new Error('era ambíguo');
    expect(r.nomes).toHaveLength(MAXIMO_HOMONIMOS);
    expect(repo.marcar).not.toHaveBeenCalled();
  });

  /* Review Focus 5 — a colagem de vinte não enche a agenda da equipe. */
  /**
   * O TETO CONTA SO O QUE AINDA VEM.
   *
   * Compromisso passado nao sai de MARCADO sozinho — ninguem conclui nada — e
   * a agenda e lida por janela, entao ele fica invisivel. Se contasse, a
   * vendedora chegaria ao teto por USO NORMAL: cinquenta compromissos ao longo
   * de dois meses, e recusada para sempre com a agenda da semana vazia na
   * tela.
   */
  it('o teto pergunta ao banco so pelo que ainda vem', async () => {
    const { uc, repo } = montar();

    await uc.execute(pedido());

    const [dono, desde] = repo.contarMarcados.mock.calls[0];
    expect(dono).toEqual({ tipo: 'VENDEDORA', id: 'v1' });
    expect(desde).toEqual(AGORA);
  });

  it('no teto de marcados, recusa e diz qual é o teto', async () => {
    const { uc, repo } = montar({ marcados: TETO_DE_MARCADOS });

    const r = await uc.execute(pedido());

    expect(r).toEqual({ status: 'TETO_ATINGIDO', teto: TETO_DE_MARCADOS });
    expect(repo.marcar).not.toHaveBeenCalled();
  });

  it('sem código de ERP não há carteira nem leads — mas fornecedor e texto ainda funcionam', async () => {
    const { uc, gravados } = montar({
      fornecedores: [{ id: 'f1', nome: 'SAFIRA', logradouro: null, numero: null, bairro: null, cidade: null, estado: null }],
    });

    await uc.execute(pedido({ vendedoraCodigoErp: null, comQuem: 'Safira' }));

    expect(gravados[0].comQuem).toMatchObject({ tipo: 'FORNECEDOR', id: 'f1' });
  });

  it('o canal vai para o compromisso — o toque volta por onde ela pediu', async () => {
    const { uc, gravados } = montar();

    await uc.execute(pedido({ canal: 'ANASTASIA', dono: { tipo: 'USUARIO', id: 'u1' } }));

    expect(gravados[0].canal).toBe('ANASTASIA');
    expect(gravados[0].dono).toEqual({ tipo: 'USUARIO', id: 'u1' });
  });
});

/**
 * ===========================================================================
 * COM CLIENTE, O CAMINHO E O QUE JA ESTA EM PRODUCAO — tarefa 4.
 *
 * O compromisso de cliente pendura no ATENDIMENTO, e e de la que saem o toque
 * de 15 minutos, a cobranca de 60 e a nota de quem marcou. Nada disso pode
 * mudar de comportamento: e o que o `agendar-contato-vendedora` faz desde
 * agosto, e o canal interno fecha a pendencia pela interacao COBRANCA quando
 * ela responde.
 *
 * Por isso a cobranca PROPRIA do compromisso fica nula aqui — duas cobrancas
 * seriam duas mensagens perguntando a mesma coisa, e o CHECK
 * `ck_compromissos_cobranca_nao_duplica` recusaria a linha.
 * ===========================================================================
 */
describe('MarcarCompromissoUseCase — com cliente', () => {
  const comCliente = (p = {}) =>
    pedido({ comQuem: 'Rosangela', vendedoraId: 'v1', ...p });

  const umCliente = { clientes: [{ id: 'cl1', nome: 'Rosangela Lima' }] };

  /* ESTE É O TESTE: o que está em produção continua igual. */
  it('continua criando LEMBRETE e COBRANCA no atendimento', async () => {
    const { uc, atendimentos } = montar(umCliente);
    const p = comCliente();

    await uc.execute(p);

    const quando = new Date(p.quandoIso);
    expect(atendimentos.reagendar).toHaveBeenCalledWith(
      'at1',
      'LEMBRETE',
      new Date(quando.getTime() - MINUTOS_TOQUE * 60_000),
      quando,
    );
    expect(atendimentos.reagendar).toHaveBeenCalledWith(
      'at1',
      'COBRANCA',
      new Date(quando.getTime() + MINUTOS_COBRANCA * 60_000),
      quando,
    );
  });

  /*
   * E O TOQUE PROPRIO TAMBEM FICA NULO, PELA MESMA RAZAO DA COBRANCA.
   *
   * O aviso de quinze minutos antes de um compromisso de cliente e a
   * interacao LEMBRETE do atendimento, que o `DispararPendenciasUseCase` ja
   * manda desde agosto. Gravar `notificar_em` aqui tambem poria o relogio da
   * agenda a mandar o SEGUNDO aviso no mesmo minuto, sobre a mesma pessoa:
   * duas mensagens dizendo a mesma coisa no celular dela.
   */
  it('o toque próprio fica nulo — o toque é o LEMBRETE do atendimento', async () => {
    const { uc, atendimentos, gravados } = montar(umCliente);

    const p = comCliente();
    await uc.execute(p);

    const quando = new Date(p.quandoIso);
    expect(gravados[0].notificarEm).toBeNull();
    // E o aviso continua existindo — do lado do atendimento.
    expect(atendimentos.reagendar).toHaveBeenCalledWith(
      'at1',
      'LEMBRETE',
      new Date(quando.getTime() - MINUTOS_TOQUE * 60_000),
      quando,
    );
  });
  it('a cobrança própria fica nula — a cobrança é a do atendimento', async () => {
    const { uc, gravados } = montar(umCliente);

    await uc.execute(comCliente());

    expect(gravados[0].atendimentoId).toBe('at1');
    expect(gravados[0].cobrarEm).toBeNull();
  });

  it('reaproveita o atendimento aberto em vez de abrir outro', async () => {
    const { uc, atendimentos, gravados } = montar({
      ...umCliente,
      emCurso: { id: 'at9', vendedoraId: 'v1' },
    });

    await uc.execute(comCliente());

    expect(atendimentos.abrir).not.toHaveBeenCalled();
    expect(gravados[0].atendimentoId).toBe('at9');
  });

  /* Review Focus 3 — a carteira foi remanejada, o episódio é de outra. */
  it('atendimento aberto de OUTRA vendedora não é tocado', async () => {
    const { uc, atendimentos, repo } = montar({
      ...umCliente,
      emCurso: { id: 'at9', vendedoraId: 'OUTRA' },
    });

    const r = await uc.execute(comCliente());

    expect(r).toEqual({
      status: 'ATENDIMENTO_DE_OUTRA_PESSOA',
      cliente: 'Rosangela Lima',
    });
    expect(atendimentos.reagendar).not.toHaveBeenCalled();
    expect(atendimentos.criarInteracao).not.toHaveBeenCalled();
    expect(repo.marcar).not.toHaveBeenCalled();
  });

  it('a NOTA na linha do tempo diz quem marcou', async () => {
    const { uc, atendimentos } = montar(umCliente);

    await uc.execute(comCliente());

    expect(atendimentos.criarInteracao).toHaveBeenCalledWith(
      expect.objectContaining({
        atendimentoId: 'at1',
        tipo: 'NOTA',
        status: 'CONCLUIDA',
        relato: expect.stringContaining('própria vendedora'),
      }),
    );
  });

  it('e quando foi a gestão que marcou, a NOTA conta a outra história', async () => {
    const { uc, atendimentos } = montar(umCliente);

    await uc.execute(comCliente({ quemMarcou: 'GESTAO' }));

    expect(atendimentos.criarInteracao).toHaveBeenCalledWith(
      expect.objectContaining({
        relato: expect.stringContaining('gestão'),
      }),
    );
  });

  /**
   * ========================================================================
   * REMARCAR CORRIGE A LINHA INTEIRA, E NAO SO A HORA — 09/12/2026.
   *
   * Achado pela revisao do ramo. "Marca uma visita na Rosangela amanha 15h,
   * na casa dela" e, em seguida, "na verdade e so um telefonema, deixa 16h":
   * a hora andava e o resto ficava — a linha seguia VISITA, na casa dela.
   *
   * E A AGENTE CONFIRMAVA O QUE NAO FOI GRAVADO, porque o retorno era
   * montado a partir do PEDIDO: ela dizia "marcado: telefonema", e minutos
   * depois "o que tenho amanha?" respondia "visita, na casa dela". Duas
   * respostas opostas da mesma agente sobre o mesmo compromisso.
   * ========================================================================
   */
  it('remarcar grava o tipo, o assunto e o lugar NOVOS', async () => {
    const { uc, repo } = montar({
      ...umCliente,
      emCurso: { id: 'at9', vendedoraId: 'v1' },
      jaMarcadoNoAtendimento: { id: 'k9' },
    });

    const r = await uc.execute(
      comCliente({
        tipo: 'TELEFONEMA',
        assunto: 'levar o colar de safira',
        lugar: 'na loja',
      }),
    );

    expect(repo.remarcar).toHaveBeenCalledWith(
      'k9',
      expect.anything(),
      expect.any(Date),
      null,
      null,
      {
        tipo: 'TELEFONEMA',
        assunto: 'levar o colar de safira',
        lugar: 'na loja',
      },
    );
    expect(r.status).toBe('MARCADO');
  });

  /**
   * O `remarcar` devolve `false` quando a linha nao esta mais aberta (alguem
   * cancelou no meio). Confirmar "remarcado" ali seria mentir sobre uma linha
   * que nao existe: marca uma nova, que e o que ela pediu.
   */
  it('linha que deixou de estar aberta vira uma nova, e não uma confirmação falsa', async () => {
    const { uc, repo, gravados } = montar({
      ...umCliente,
      emCurso: { id: 'at9', vendedoraId: 'v1' },
      jaMarcadoNoAtendimento: { id: 'k9' },
    });
    repo.remarcar.mockResolvedValue(false);

    const r = await uc.execute(comCliente());

    expect(r.status).toBe('MARCADO');
    expect(repo.marcar).toHaveBeenCalled();
    expect(gravados[0].atendimentoId).toBe('at9');
  });

  /* A lacuna que a autorrevisão do plano achou. */
  it('marcar o MESMO cliente duas vezes corrige o horário em vez de criar dois', async () => {
    const { uc, repo } = montar({
      ...umCliente,
      emCurso: { id: 'at9', vendedoraId: 'v1' },
      jaMarcadoNoAtendimento: { id: 'k9' },
    });
    const p = comCliente();

    const r = await uc.execute(p);

    expect(repo.marcar).not.toHaveBeenCalled();
    expect(repo.remarcar).toHaveBeenCalledWith(
      'k9',
      p.dono,
      new Date(p.quandoIso),
      // Toque e cobranca nulos: os dois sao do atendimento.
      null,
      null,
      // E o resto da linha vai junto: remarcar corrige tudo o que ela disse.
      { tipo: 'VISITA', assunto: null, lugar: null },
    );
    expect(r.status).toBe('MARCADO');
  });

  it('cliente sem a linha de vendedora: marca sem atendimento, e aí a cobrança é própria', async () => {
    // Acontece se o vínculo não chegar até aqui. O compromisso dela não se
    // perde por causa disso — perde o gancho do relato, e só.
    const { uc, atendimentos, gravados } = montar(umCliente);

    await uc.execute(comCliente({ vendedoraId: null }));

    expect(atendimentos.abrir).not.toHaveBeenCalled();
    expect(gravados[0].atendimentoId).toBeNull();
    expect(gravados[0].cobrarEm).not.toBeNull();
  });
});
