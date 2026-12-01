import { DispararLembretesUseCase } from './disparar-lembretes.use-case';

/**
 * O CRON DOS LEMBRETES — 30/09/2026.
 *
 * ==========================================================================
 * O QUE ESTE ARQUIVO PROTEGE.
 *
 * 1. O ATRASO NAO CALA O LEMBRETE. A pendencia de atendimento expira em 6h
 *    porque cobranca atrasada e ruido; o lembrete, nao — some-lo em silencio
 *    e a falha que a funcionalidade inteira existe para evitar. Ele chega
 *    atrasado DIZENDO a hora original.
 * 2. O teto de 12h existe mesmo assim, para a queda longa: um lembrete de
 *    terca entregue na quinta e susto, nao lembrete.
 * 3. Um item com problema nao trava a fila.
 * ==========================================================================
 */

const AGORA = new Date('2026-09-30T15:00:00-03:00');
// `ativo` desde a migracao 77, 09/11/2026: lembrete de dono DESLIGADO vira
// PERDIDO em vez de ser entregue. Aqui o dono trabalha na casa.
const DONO = {
  id: 'adm-1',
  nome: 'Lucas',
  telefone: '5585999990000',
  ativo: true,
};

/** A vendedora com os dois numeros — o corporativo ganha. Ver `destinoDaVendedora`. */
const A_VENDEDORA = {
  id: 'vend-1',
  nome: 'KEYCIANE BARBOSA',
  ativo: true,
  whatsappExterno: '5585988880000',
  whatsappInterno: '5585977770000',
};

const umLembrete = (over: Partial<{ id: string; quando: Date; texto: string }> = {}) => ({
  id: over.id ?? 'lem-1',
  dono: { tipo: 'USUARIO' as const, id: DONO.id },
  canal: 'ANASTASIA' as const,
  texto: over.texto ?? 'passar na Faby e pegar o bolo',
  quando: over.quando ?? new Date(AGORA.getTime() - 30_000),
});

describe('DispararLembretesUseCase', () => {
  let lembretes: {
    vencidos: jest.Mock;
    fechar: jest.Mock;
  };
  let admins: { findById: jest.Mock };
  let vendedoras: {
    buscarPorId: jest.Mock;
    buscarPorAdminUserId: jest.Mock;
  };
  let whatsapp: { resolverChatId: jest.Mock; enviarTexto: jest.Mock };
  let useCase: DispararLembretesUseCase;

  /** O texto que saiu — a asserção mais usada aqui. */
  const enviado = () => whatsapp.enviarTexto.mock.calls[0]?.[1] as string;

  beforeEach(() => {
    lembretes = {
      vencidos: jest.fn().mockResolvedValue([]),
      fechar: jest.fn().mockResolvedValue(undefined),
    };
    admins = { findById: jest.fn().mockResolvedValue(DONO) };
    vendedoras = {
      buscarPorId: jest.fn().mockResolvedValue(A_VENDEDORA),
      buscarPorAdminUserId: jest.fn().mockResolvedValue(A_VENDEDORA),
    };
    whatsapp = {
      resolverChatId: jest.fn().mockResolvedValue('5585999990000@c.us'),
      enviarTexto: jest.fn().mockResolvedValue(undefined),
    };
    useCase = new DispararLembretesUseCase(
      lembretes as never,
      admins as never,
      vendedoras as never,
      whatsapp as never,
    );
  });

  it('fila vazia nao consulta nada nem envia', async () => {
    const r = await useCase.execute(AGORA);

    expect(r).toEqual({ enviados: 0, perdidos: 0 });
    expect(admins.findById).not.toHaveBeenCalled();
    expect(whatsapp.enviarTexto).not.toHaveBeenCalled();
  });

  it('envia na hora, pelo numero da Anastasia, e fecha como ENVIADO', async () => {
    lembretes.vencidos.mockResolvedValue([umLembrete()]);

    const r = await useCase.execute(AGORA);

    expect(r.enviados).toBe(1);
    expect(enviado()).toBe('Lembrete: passar na Faby e pegar o bolo');
    expect(whatsapp.enviarTexto.mock.calls[0][2]).toBe('ANASTASIA');
    expect(lembretes.fechar).toHaveBeenCalledWith('lem-1', 'ENVIADO');
  });

  it('o texto vai PALAVRA POR PALAVRA, sem reescrever', async () => {
    lembretes.vencidos.mockResolvedValue([
      umLembrete({ texto: 'buscar o bolo da Faby, sem falta' }),
    ]);

    await useCase.execute(AGORA);

    expect(enviado()).toContain('buscar o bolo da Faby, sem falta');
  });

  it('atrasado DUAS horas: envia mesmo assim, dizendo a hora original', async () => {
    lembretes.vencidos.mockResolvedValue([
      umLembrete({ quando: new Date(AGORA.getTime() - 2 * 3_600_000) }),
    ]);

    const r = await useCase.execute(AGORA);

    expect(r.enviados).toBe(1);
    expect(enviado()).toContain('só chegou agora');
    expect(enviado()).toContain('13:00');
  });

  it('atrasado TREZE horas: vira PERDIDO e NAO envia', async () => {
    lembretes.vencidos.mockResolvedValue([
      umLembrete({ quando: new Date(AGORA.getTime() - 13 * 3_600_000) }),
    ]);

    const r = await useCase.execute(AGORA);

    expect(r).toEqual({ enviados: 0, perdidos: 1 });
    expect(whatsapp.enviarTexto).not.toHaveBeenCalled();
    expect(lembretes.fechar).toHaveBeenCalledWith('lem-1', 'PERDIDO');
  });

  /**
   * ==========================================================================
   * O DONO DESLIGADO — migracao 77, 09/11/2026.
   *
   * PERDIDO, e nao ADIADO: adiar e para o que pode mudar sozinho, como um
   * telefone que entra no cadastro. Conta desativada nao volta por conta
   * propria, e o lembrete ficaria sendo reavaliado a cada rodada ate o teto de
   * atraso o matar — horas de barulho no log, com o mesmo fim.
   *
   * E ELE CONTINUA EXISTINDO, fechado. E o oposto do DELETE, que o apagava:
   * aqui da para ver que existiu, de quem era e que nao foi entregue.
   * ==========================================================================
   */
  it('dono DESATIVADO: nao envia, e fecha como PERDIDO', async () => {
    admins.findById.mockResolvedValue({ ...DONO, ativo: false });
    lembretes.vencidos.mockResolvedValue([umLembrete()]);

    const r = await useCase.execute(AGORA);

    expect(r).toEqual({ enviados: 0, perdidos: 1 });
    expect(whatsapp.enviarTexto).not.toHaveBeenCalled();
    expect(lembretes.fechar).toHaveBeenCalledWith('lem-1', 'PERDIDO');
  });

  it('dono sem telefone: nao envia e NAO fecha — o lembrete continua esperando', async () => {
    admins.findById.mockResolvedValue({ ...DONO, telefone: null });
    lembretes.vencidos.mockResolvedValue([umLembrete()]);

    const r = await useCase.execute(AGORA);

    expect(r).toEqual({ enviados: 0, perdidos: 0 });
    expect(whatsapp.enviarTexto).not.toHaveBeenCalled();
    expect(lembretes.fechar).not.toHaveBeenCalled();
  });

  it('telefone sem conta de WhatsApp: mesma coisa — continua esperando', async () => {
    whatsapp.resolverChatId.mockResolvedValue(null);
    lembretes.vencidos.mockResolvedValue([umLembrete()]);

    const r = await useCase.execute(AGORA);

    expect(r).toEqual({ enviados: 0, perdidos: 0 });
    expect(lembretes.fechar).not.toHaveBeenCalled();
  });

  it('um lembrete com problema NAO trava os outros', async () => {
    lembretes.vencidos.mockResolvedValue([
      umLembrete({ id: 'lem-1' }),
      umLembrete({ id: 'lem-2' }),
    ]);
    whatsapp.enviarTexto
      .mockRejectedValueOnce(new Error('WAHA fora do ar'))
      .mockResolvedValueOnce(undefined);

    const r = await useCase.execute(AGORA);

    expect(r.enviados).toBe(1);
    expect(lembretes.fechar).toHaveBeenCalledWith('lem-2', 'ENVIADO');
    // O que falhou nao foi fechado: fica PENDENTE e volta na proxima rodada.
    expect(lembretes.fechar).not.toHaveBeenCalledWith('lem-1', 'ENVIADO');
  });

  it('cada dono recebe o seu, no proprio numero', async () => {
    const outra = {
      id: 'adm-2',
      nome: 'Fabi',
      telefone: '5585988880000',
      ativo: true,
    };
    lembretes.vencidos.mockResolvedValue([
      umLembrete({ id: 'lem-1', texto: 'o meu' }),
      {
        ...umLembrete({ id: 'lem-2', texto: 'o dela' }),
        dono: { tipo: 'USUARIO' as const, id: outra.id },
      },
    ]);
    admins.findById.mockImplementation((id: string) =>
      Promise.resolve(id === DONO.id ? DONO : outra),
    );
    whatsapp.resolverChatId.mockImplementation((tel: string) =>
      Promise.resolve(`${tel}@c.us`),
    );

    await useCase.execute(AGORA);

    expect(whatsapp.enviarTexto).toHaveBeenNthCalledWith(
      1,
      `${DONO.telefone}@c.us`,
      'Lembrete: o meu',
      'ANASTASIA',
    );
    expect(whatsapp.enviarTexto).toHaveBeenNthCalledWith(
      2,
      `${outra.telefone}@c.us`,
      'Lembrete: o dela',
      'ANASTASIA',
    );
  });

  /**
   * ========================================================================
   * O LEMBRETE DA VENDEDORA SAI PELA HELENA — 01/12/2026, migracao 79.
   *
   * O numero importa tanto quanto a hora: se o lembrete dela chegasse pelo
   * numero da Anastasia, a resposta dela cairia no canal da gestao e ela
   * ouviria "me chama no outro numero". E a mesma razao do `avisar_vendedora`
   * desde 25/09.
   * ========================================================================
   */
  describe('o lembrete de uma vendedora', () => {
    const daVendedora = (over: Partial<{ id: string; texto: string }> = {}) => ({
      ...umLembrete(over),
      dono: { tipo: 'VENDEDORA' as const, id: A_VENDEDORA.id },
      canal: 'HELENA' as const,
    });

    it('sai pela Helena, no numero CORPORATIVO', async () => {
      lembretes.vencidos.mockResolvedValue([daVendedora()]);

      const r = await useCase.execute(AGORA);

      expect(r.enviados).toBe(1);
      expect(whatsapp.resolverChatId).toHaveBeenCalledWith(
        A_VENDEDORA.whatsappExterno,
      );
      expect(whatsapp.enviarTexto.mock.calls[0][2]).toBe('ELENA');
      expect(lembretes.fechar).toHaveBeenCalledWith(daVendedora().id, 'ENVIADO');
      // E o dono nao e procurado em admin_users: ela nao tem linha la.
      expect(admins.findById).not.toHaveBeenCalled();
    });

    it('sem corporativo, cai no PESSOAL', async () => {
      vendedoras.buscarPorId.mockResolvedValue({
        ...A_VENDEDORA,
        whatsappExterno: null,
      });
      lembretes.vencidos.mockResolvedValue([daVendedora()]);

      await useCase.execute(AGORA);

      expect(whatsapp.resolverChatId).toHaveBeenCalledWith(
        A_VENDEDORA.whatsappInterno,
      );
    });

    /* Foco da revisão 1: desativada nao recebe, e o lembrete fica no registro
     * dizendo que nao foi entregue — o mesmo criterio da migracao 77 para
     * usuario desligado. */
    it('vendedora DESATIVADA: nao envia, e fecha como PERDIDO', async () => {
      vendedoras.buscarPorId.mockResolvedValue({
        ...A_VENDEDORA,
        ativo: false,
      });
      lembretes.vencidos.mockResolvedValue([daVendedora()]);

      const r = await useCase.execute(AGORA);

      expect(r.perdidos).toBe(1);
      expect(whatsapp.enviarTexto).not.toHaveBeenCalled();
      expect(lembretes.fechar).toHaveBeenCalledWith(daVendedora().id, 'PERDIDO');
    });

    /* Foco da revisão 2: ADIADO e nao PERDIDO — o cadastro pode ganhar o
     * numero a qualquer momento, e ate la o teto de 12h e quem encerra. */
    it('vendedora SEM WhatsApp nenhum: nao envia e NAO fecha', async () => {
      vendedoras.buscarPorId.mockResolvedValue({
        ...A_VENDEDORA,
        whatsappExterno: null,
        whatsappInterno: null,
      });
      lembretes.vencidos.mockResolvedValue([daVendedora()]);

      const r = await useCase.execute(AGORA);

      expect(r).toEqual({ enviados: 0, perdidos: 0 });
      expect(whatsapp.enviarTexto).not.toHaveBeenCalled();
      expect(lembretes.fechar).not.toHaveBeenCalled();
    });

    it('vendedora que sumiu do cadastro: nao envia e NAO fecha', async () => {
      vendedoras.buscarPorId.mockResolvedValue(null);
      lembretes.vencidos.mockResolvedValue([daVendedora()]);

      const r = await useCase.execute(AGORA);

      expect(r).toEqual({ enviados: 0, perdidos: 0 });
      expect(whatsapp.enviarTexto).not.toHaveBeenCalled();
    });

    /**
     * ======================================================================
     * QUEM ACUMULA OS DOIS PAPEIS RECEBE POR ONDE PEDIU — migracao 80.
     *
     * O dono dela e USUARIO, e ate a 80 isso bastava para o aviso sair pela
     * Anastasia. Para a Aline Pinho, cujo login esta num telefone DIFERENTE
     * do WhatsApp de vendedora, o lembrete pedido a Helena chegava no OUTRO
     * aparelho. O canal e quem decide agora.
     * ======================================================================
     */
    it('dono USUARIO mas canal HELENA: sai pela Helena, no número dela', async () => {
      lembretes.vencidos.mockResolvedValue([
        { ...umLembrete(), canal: 'HELENA' as const },
      ]);

      await useCase.execute(AGORA);

      expect(vendedoras.buscarPorAdminUserId).toHaveBeenCalledWith(DONO.id);
      expect(whatsapp.resolverChatId).toHaveBeenCalledWith(
        A_VENDEDORA.whatsappExterno,
      );
      expect(whatsapp.enviarTexto.mock.calls[0][2]).toBe('ELENA');
      // E nao foi procurar o telefone do login: nao e por la que ela pediu.
      expect(admins.findById).not.toHaveBeenCalled();
    });

    /**
     * ======================================================================
     * O VINCULO SUMIU ENTRE O PEDIDO E A HORA: ENTREGA PELO QUE SOBROU.
     *
     * Achado na revisao. Desistir aqui perderia o lembrete de uma pessoa que
     * o sistema alcanca: ela tem login ativo, com telefone, e conversa com a
     * Anastasia todo dia. "Entregar por onde da e melhor que nao entregar" ja
     * era a regra escrita para o espelho deste caso; faltava valer dos dois
     * lados.
     *
     * E nao e um caso de laboratorio: basta alguem limpar o vinculo na tela
     * de vendedoras numa sexta a tarde.
     * ======================================================================
     */
    it('canal HELENA sem vendedora vinculada: cai no login, pela Anastasia', async () => {
      vendedoras.buscarPorAdminUserId.mockResolvedValue(null);
      lembretes.vencidos.mockResolvedValue([
        { ...umLembrete(), canal: 'HELENA' as const },
      ]);

      const r = await useCase.execute(AGORA);

      expect(r.enviados).toBe(1);
      expect(whatsapp.resolverChatId).toHaveBeenCalledWith(DONO.telefone);
      expect(whatsapp.enviarTexto.mock.calls[0][2]).toBe('ANASTASIA');
    });

    /* E a vendedora DESATIVADA, com o login ainda ativo, tambem: desativar a
     * linha de vendedora nao pode matar metade da lista de quem segue na
     * casa. Quem decide se a PESSOA recebe e o `ativo` do login (migracao 77). */
    it('vendedora desativada mas login ativo: cai no login', async () => {
      vendedoras.buscarPorAdminUserId.mockResolvedValue({
        ...A_VENDEDORA,
        ativo: false,
      });
      lembretes.vencidos.mockResolvedValue([
        { ...umLembrete(), canal: 'HELENA' as const },
      ]);

      const r = await useCase.execute(AGORA);

      expect(r.enviados).toBe(1);
      expect(whatsapp.enviarTexto.mock.calls[0][2]).toBe('ANASTASIA');
    });

    /* Mas o login DESLIGADO continua mandando: a pessoa saiu da casa, e a 77
     * vale inteira. Nao ha para onde cair. */
    it('login desativado: PERDIDO, mesmo com canal HELENA', async () => {
      vendedoras.buscarPorAdminUserId.mockResolvedValue(null);
      admins.findById.mockResolvedValue({ ...DONO, ativo: false });
      lembretes.vencidos.mockResolvedValue([
        { ...umLembrete(), canal: 'HELENA' as const },
      ]);

      const r = await useCase.execute(AGORA);

      expect(r.perdidos).toBe(1);
      expect(whatsapp.enviarTexto).not.toHaveBeenCalled();
    });

    /* O dono VENDEDORA nao tem para onde cair: sem login, nao ha segundo
     * caminho, e o criterio da 79 continua valendo. */
    it('dono VENDEDORA sem WhatsApp continua ADIADO, sem cair em lugar nenhum', async () => {
      vendedoras.buscarPorId.mockResolvedValue({
        ...A_VENDEDORA,
        whatsappExterno: null,
        whatsappInterno: null,
      });
      lembretes.vencidos.mockResolvedValue([daVendedora()]);

      const r = await useCase.execute(AGORA);

      expect(r).toEqual({ enviados: 0, perdidos: 0 });
      expect(whatsapp.enviarTexto).not.toHaveBeenCalled();
      expect(admins.findById).not.toHaveBeenCalled();
    });

    /**
     * ======================================================================
     * CANAL 'ANASTASIA' COM DONO VENDEDORA — a linha que "nao existe".
     *
     * Uma vendedora sem login nao alcanca o canal da gestao, entao essa
     * combinacao nao nasce de uso. Nasceu de MIGRACAO: o backfill da 80
     * carimbou 'ANASTASIA' em tudo que ja estava na tabela, inclusive numa
     * linha criada pela Helena horas antes, na copia local.
     *
     * E se nasceu uma vez por backfill, nasce de novo por restauracao de
     * backup, importacao ou correcao a mao. Desistir dela faria o cron
     * tentar por 12h e marcar PERDIDO — com a vendedora ali, alcancavel.
     *
     * "Entregar por onde da e melhor que nao entregar": quem e vendedora so
     * tem um caminho, e o canal gravado nao muda isso.
     * ======================================================================
     */
    it('canal ANASTASIA com dono VENDEDORA: entrega pela Helena mesmo assim', async () => {
      lembretes.vencidos.mockResolvedValue([
        { ...daVendedora(), canal: 'ANASTASIA' as const },
      ]);

      const r = await useCase.execute(AGORA);

      expect(r.enviados).toBe(1);
      expect(whatsapp.resolverChatId).toHaveBeenCalledWith(
        A_VENDEDORA.whatsappExterno,
      );
      expect(whatsapp.enviarTexto.mock.calls[0][2]).toBe('ELENA');
      // E nao vai procurar login nenhum: ela nao tem.
      expect(admins.findById).not.toHaveBeenCalled();
    });

    it('o texto e o MESMO dos dois lados, e diz o atraso', async () => {
      lembretes.vencidos.mockResolvedValue([
        {
          ...daVendedora({ texto: 'ligar para a Rosangela' }),
          quando: new Date(AGORA.getTime() - 2 * 3_600_000),
        },
      ]);

      await useCase.execute(AGORA);

      expect(enviado()).toContain('ligar para a Rosangela');
      expect(enviado()).toContain('só chegou agora');
    });
  });
});
