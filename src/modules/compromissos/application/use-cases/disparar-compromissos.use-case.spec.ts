import {
  DispararCompromissosUseCase,
  montarCobranca,
  montarToque,
} from './disparar-compromissos.use-case';
import type { CompromissoVencido } from '../../domain/ports/repositories/compromissos-repository.port';

/**
 * ===========================================================================
 * O RELOGIO DA AGENDA — 08/12/2026.
 *
 * Molde: `DispararLembretesUseCase`. O que muda:
 *
 *   - sao DOIS eventos por linha, e nao um: o TOQUE (quinze minutos antes) e a
 *     COBRANCA (uma hora depois). Cada um tem a sua coluna de "ja fiz" —
 *     `notificado_em` e `cobrado_em` —, entao um nao apaga o outro;
 *   - quem tem ATENDIMENTO atras nao e cobrado aqui: a cobranca e a interacao
 *     COBRANCA do atendimento, e e ela que o canal interno fecha quando a
 *     vendedora responde. O `CHECK` do banco recusa a linha com as duas.
 * ===========================================================================
 */
describe('DispararCompromissosUseCase', () => {
  const AGORA = new Date('2026-12-09T14:45:00-03:00');
  const QUINZE_DEPOIS = new Date('2026-12-09T15:00:00-03:00');

  function vencido(parcial: Partial<CompromissoVencido> = {}): CompromissoVencido {
    return {
      id: 'k1',
      dono: { tipo: 'VENDEDORA', id: 'vd-1' },
      canal: 'HELENA',
      tipo: 'VISITA',
      quando: QUINZE_DEPOIS,
      comQuemNome: 'Rosangela Lima',
      assunto: null,
      lugar: 'casa dela',
      ...parcial,
    };
  }

  let compromissos: {
    aTocar: jest.Mock;
    aCobrar: jest.Mock;
    marcarTocado: jest.Mock;
    marcarCobrado: jest.Mock;
    fechar: jest.Mock;
  };
  let admins: { findById: jest.Mock };
  let vendedoras: { buscarPorId: jest.Mock; buscarPorAdminUserId: jest.Mock };
  let whatsapp: { resolverChatId: jest.Mock; enviarTexto: jest.Mock };
  let uc: DispararCompromissosUseCase;

  beforeEach(() => {
    compromissos = {
      aTocar: jest.fn().mockResolvedValue([]),
      aCobrar: jest.fn().mockResolvedValue([]),
      marcarTocado: jest.fn().mockResolvedValue(undefined),
      marcarCobrado: jest.fn().mockResolvedValue(undefined),
      fechar: jest.fn().mockResolvedValue(undefined),
    };
    admins = {
      findById: jest
        .fn()
        .mockResolvedValue({ id: 'u-1', ativo: true, telefone: '5585911110000' }),
    };
    vendedoras = {
      buscarPorId: jest.fn().mockResolvedValue({
        id: 'vd-1',
        nome: 'Camila',
        ativo: true,
        whatsappExterno: '5585922220000',
        whatsappInterno: null,
      }),
      buscarPorAdminUserId: jest.fn().mockResolvedValue(null),
    };
    whatsapp = {
      resolverChatId: jest.fn().mockResolvedValue('5585922220000@c.us'),
      enviarTexto: jest.fn().mockResolvedValue(undefined),
    };
    uc = new DispararCompromissosUseCase(
      compromissos as never,
      admins as never,
      vendedoras as never,
      whatsapp as never,
    );
  });

  it('toca quinze minutos antes, pelo canal em que ela pediu', async () => {
    compromissos.aTocar.mockResolvedValue([vencido()]);

    const r = await uc.execute(AGORA);

    expect(r.tocados).toBe(1);
    const [chatId, texto, agente] = whatsapp.enviarTexto.mock.calls[0];
    expect(chatId).toBe('5585922220000@c.us');
    expect(texto).toContain('visita com Rosangela Lima');
    expect(texto).toContain('casa dela');
    // HELENA e o canal; ELENA e a agente que fala por ele.
    expect(agente).toBe('ELENA');
    expect(compromissos.marcarTocado).toHaveBeenCalledWith('k1');
  });

  /**
   * O CANAL MANDA, E NAO O TIPO DO DONO — a licao da migracao 80.
   *
   * Quem acumula os dois papeis tem dono USUARIO sempre. Deduzir do dono
   * faria o pedido da Helena voltar pela Anastasia, e na pessoa cujo login
   * esta num telefone diferente isso entrega no aparelho errado.
   */
  it('dono com login que pediu pela HELENA recebe pela vendedora vinculada', async () => {
    compromissos.aTocar.mockResolvedValue([
      vencido({ dono: { tipo: 'USUARIO', id: 'u-1' }, canal: 'HELENA' }),
    ]);
    vendedoras.buscarPorAdminUserId.mockResolvedValue({
      id: 'vd-1',
      nome: 'Nathalia',
      ativo: true,
      whatsappExterno: '5585933330000',
      whatsappInterno: null,
    });
    whatsapp.resolverChatId.mockResolvedValue('5585933330000@c.us');

    await uc.execute(AGORA);

    expect(whatsapp.enviarTexto.mock.calls[0][2]).toBe('ELENA');
    expect(admins.findById).not.toHaveBeenCalled();
  });

  it('pedido pela ANASTASIA sai pelo login', async () => {
    compromissos.aTocar.mockResolvedValue([
      vencido({ dono: { tipo: 'USUARIO', id: 'u-1' }, canal: 'ANASTASIA' }),
    ]);
    whatsapp.resolverChatId.mockResolvedValue('5585911110000@c.us');

    await uc.execute(AGORA);

    expect(whatsapp.enviarTexto.mock.calls[0][2]).toBe('ANASTASIA');
    expect(vendedoras.buscarPorAdminUserId).not.toHaveBeenCalled();
  });

  it('cobra o relato de quem tem cobrar_em', async () => {
    compromissos.aCobrar.mockResolvedValue([
      vencido({ quando: new Date('2026-12-09T13:00:00-03:00') }),
    ]);

    const r = await uc.execute(AGORA);

    expect(r.cobrados).toBe(1);
    expect(whatsapp.enviarTexto.mock.calls[0][1]).toContain('Rosangela Lima');
    expect(compromissos.marcarCobrado).toHaveBeenCalledWith('k1');
    // A cobranca NAO fecha o compromisso: ninguem disse ainda como foi.
    expect(compromissos.fechar).not.toHaveBeenCalled();
  });

  /**
   * NAO COBRA COMPROMISSO QUE TEM ATENDIMENTO: a cobranca e a dele.
   *
   * Isto se garante em tres degraus, e este teste trava o terceiro:
   *   1. o `marcar` deixa `cobrar_em` nulo quando ha atendimento (Tarefa 4);
   *   2. o `CHECK ck_compromissos_cobranca_nao_duplica` recusa a linha com as
   *      duas (Tarefa 1);
   *   3. aqui: a cobranca sai SO do que o repositorio deu em `aCobrar`, e nao
   *      de uma conta feita sobre `quando`. Se este caso de uso calculasse a
   *      hora da cobranca sozinho, os dois primeiros degraus nao serviriam de
   *      nada — ele cobraria o que o banco mandou nao cobrar.
   */
  it('nao cobra compromisso que tem atendimento — a cobranca e a dele', async () => {
    compromissos.aTocar.mockResolvedValue([
      vencido({ quando: new Date('2026-12-09T15:00:00-03:00') }),
    ]);
    compromissos.aCobrar.mockResolvedValue([]);

    const r = await uc.execute(AGORA);

    expect(r.tocados).toBe(1);
    expect(r.cobrados).toBe(0);
    expect(compromissos.marcarCobrado).not.toHaveBeenCalled();
    expect(whatsapp.enviarTexto).toHaveBeenCalledTimes(1);
  });

  /**
   * ==========================================================================
   * COMPROMISSO NO PASSADO NAO DISPARA TOQUE RETROATIVO — Review Focus 1.
   *
   * A casa recusa marcar no passado (`motivoDoInstante`), e o toque so e
   * agendado quando ainda esta no futuro. Entao um toque vencido com o
   * compromisso JA PASSADO so acontece de um jeito: o processo ficou fora do ar
   * em cima da hora.
   *
   * Tocar ali seria avisar sobre uma visita que ja era. O toque e descartado e
   * marcado como feito — senao ele volta em toda rodada, para sempre —, e o
   * compromisso NAO vira PERDIDO: a cobranca ainda vai perguntar como foi, que
   * e a pergunta certa para uma hora que passou.
   * ==========================================================================
   */
  it('compromisso no passado nao dispara toque retroativo', async () => {
    compromissos.aTocar.mockResolvedValue([
      vencido({ quando: new Date('2026-12-09T13:00:00-03:00') }),
    ]);

    const r = await uc.execute(AGORA);

    expect(whatsapp.enviarTexto).not.toHaveBeenCalled();
    expect(r.tocados).toBe(0);
    // Marcado como tocado para nao voltar em toda rodada.
    expect(compromissos.marcarTocado).toHaveBeenCalledWith('k1');
    expect(compromissos.fechar).not.toHaveBeenCalled();
  });

  /**
   * A MIGRACAO 77 APLICADA AQUI: conta desligada nao recebe. E o compromisso
   * nao fica pendurado — ele fecha como PERDIDO, que e o estado que diz "nao
   * foi avisado". Conta desativada nao volta sozinha; adiar faria a linha ser
   * reavaliada em toda rodada para sempre.
   */
  it('dono desativado nao recebe — e o compromisso nao fica pendurado', async () => {
    compromissos.aTocar.mockResolvedValue([vencido()]);
    vendedoras.buscarPorId.mockResolvedValue({
      id: 'vd-1',
      nome: 'Camila',
      ativo: false,
      whatsappExterno: '5585922220000',
      whatsappInterno: null,
    });

    const r = await uc.execute(AGORA);

    expect(whatsapp.enviarTexto).not.toHaveBeenCalled();
    expect(compromissos.fechar).toHaveBeenCalledWith('k1', 'PERDIDO');
    expect(r.tocados).toBe(0);
  });

  /**
   * SEM TELEFONE E ADIAR, e nao perder: o cadastro pode ganhar o numero, e a
   * distincao e a mesma da migracao 77.
   */
  it('dono sem WhatsApp fica para a proxima rodada', async () => {
    compromissos.aTocar.mockResolvedValue([vencido()]);
    vendedoras.buscarPorId.mockResolvedValue({
      id: 'vd-1',
      nome: 'Camila',
      ativo: true,
      whatsappExterno: null,
      whatsappInterno: null,
    });

    await uc.execute(AGORA);

    expect(compromissos.marcarTocado).not.toHaveBeenCalled();
    expect(compromissos.fechar).not.toHaveBeenCalled();
  });

  it('um compromisso problematico nao trava a fila', async () => {
    compromissos.aTocar.mockResolvedValue([
      vencido({ id: 'k1' }),
      vencido({ id: 'k2' }),
    ]);
    whatsapp.enviarTexto
      .mockRejectedValueOnce(new Error('waha fora'))
      .mockResolvedValueOnce(undefined);

    const r = await uc.execute(AGORA);

    expect(r.tocados).toBe(1);
    expect(compromissos.marcarTocado).toHaveBeenCalledWith('k2');
    expect(compromissos.marcarTocado).not.toHaveBeenCalledWith('k1');
  });

  describe('os textos', () => {
    it('o toque diz a hora, e nao "daqui a quinze minutos"', () => {
      const texto = montarToque(vencido(), AGORA);

      // Dizer "quinze minutos" mentiria no toque que saiu atrasado.
      expect(texto).not.toContain('quinze');
      expect(texto).toContain('15:00');
      expect(texto).toContain('visita com Rosangela Lima');
    });

    it('o toque sem com quem nao diz "ninguem"', () => {
      const texto = montarToque(
        vencido({ tipo: 'FEIRA', comQuemNome: null, lugar: 'São Paulo' }),
        AGORA,
      );

      expect(texto).toContain('feira');
      expect(texto).toContain('São Paulo');
      expect(texto.toLowerCase()).not.toContain('ninguém');
      expect(texto).not.toContain('undefined');
    });

    it('o toque leva o assunto que ela escreveu, palavra por palavra', () => {
      const texto = montarToque(
        vencido({ assunto: 'levar o anel para ela ver' }),
        AGORA,
      );

      expect(texto).toContain('levar o anel para ela ver');
    });

    /**
     * A COBRANCA NAO PROMETE REGISTRAR. Quem fecha a pendencia de relato e o
     * canal interno, e so para compromisso com ATENDIMENTO atras — e esse nao
     * e cobrado aqui. Dizer "me conta que eu registro" seria prometer uma
     * gaveta que nao existe neste caminho.
     */
    it('a cobranca pergunta como foi, sem prometer registrar', () => {
      const texto = montarCobranca(vencido(), AGORA);

      expect(texto).toContain('Rosangela Lima');
      expect(texto.toLowerCase()).toContain('como foi');
      expect(texto.toLowerCase()).not.toContain('registro');
      expect(texto.toLowerCase()).not.toContain('anoto');
    });
  });
  /**
   * =========================================================================
   * A REDE DO OUTRO LADO — 10/12/2026.
   *
   * O canal HELENA ja cai no login quando nao alcanca a vendedora. O caminho
   * inverso nao tinha rede: dono com login, canal ANASTASIA, telefone fora do
   * cadastro — e o toque so adiava, para sempre.
   *
   * QUEM FALA NO CANAL DA ANASTASIA SEMPRE TEM TELEFONE: e por ele que ela e
   * reconhecida (`BuscarAdminPorTelefoneUseCase`, por `telefone_hash`). Entao
   * isto nao cobre o cadastro incompleto — cobre o cadastro que MUDA entre
   * marcar e tocar: telefone apagado ou trocado depois de o compromisso
   * existir.
   *
   * O AGENTE MUDA COM O DESTINO, e nao com o canal: o numero da vendedora e
   * atendido pela Elena, e mandar por ela e melhor do que silencio. E a mesma
   * troca que o caminho HELENA -> login ja faz na direcao oposta.
   * =========================================================================
   */
  describe('a rede do outro lado', () => {
    it('login sem telefone cai na vendedora vinculada, quando houver', async () => {
      compromissos.aTocar.mockResolvedValue([
        vencido({ dono: { tipo: 'USUARIO', id: 'u-1' }, canal: 'ANASTASIA' }),
      ]);
      admins.findById.mockResolvedValue({
        id: 'u-1',
        ativo: true,
        telefone: null,
      });
      vendedoras.buscarPorAdminUserId.mockResolvedValue({
        id: 'vd-9',
        nome: 'Nathalia',
        ativo: true,
        whatsappExterno: '5585944440000',
        whatsappInterno: null,
      });
      whatsapp.resolverChatId.mockResolvedValue('5585944440000@c.us');

      const r = await uc.execute(AGORA);

      expect(r.tocados).toBe(1);
      const [chatId, , agente] = whatsapp.enviarTexto.mock.calls[0];
      expect(chatId).toBe('5585944440000@c.us');
      expect(agente).toBe('ELENA');
      expect(compromissos.marcarTocado).toHaveBeenCalledWith('k1');
    });

    /* Sem telefone e sem o outro chapeu: ADIADO, que e o que pode mudar
     * sozinho quando o telefone voltar ao cadastro. Nao PERDIDO. */
    it('sem telefone e sem vendedora alcançável, adia em vez de perder', async () => {
      compromissos.aTocar.mockResolvedValue([
        vencido({ dono: { tipo: 'USUARIO', id: 'u-1' }, canal: 'ANASTASIA' }),
      ]);
      admins.findById.mockResolvedValue({
        id: 'u-1',
        ativo: true,
        telefone: null,
      });
      vendedoras.buscarPorAdminUserId.mockResolvedValue(null);

      const r = await uc.execute(AGORA);

      expect(r.tocados).toBe(0);
      expect(whatsapp.enviarTexto).not.toHaveBeenCalled();
      expect(compromissos.marcarTocado).not.toHaveBeenCalled();
      expect(compromissos.fechar).not.toHaveBeenCalled();
    });

    /* A vendedora desativada nao vale como rede: o destino dela nao existe. */
    it('vendedora vinculada desativada não serve de rede', async () => {
      compromissos.aTocar.mockResolvedValue([
        vencido({ dono: { tipo: 'USUARIO', id: 'u-1' }, canal: 'ANASTASIA' }),
      ]);
      admins.findById.mockResolvedValue({
        id: 'u-1',
        ativo: true,
        telefone: null,
      });
      vendedoras.buscarPorAdminUserId.mockResolvedValue({
        id: 'vd-9',
        nome: 'Nathalia',
        ativo: false,
        whatsappExterno: '5585944440000',
        whatsappInterno: null,
      });

      const r = await uc.execute(AGORA);

      expect(r.tocados).toBe(0);
      expect(whatsapp.enviarTexto).not.toHaveBeenCalled();
    });

    /* A ORDEM DO DESLIGADO NAO MUDA: pessoa desativada nao ganha caminho
     * novo. O compromisso dela e PERDIDO, e a vendedora nem e consultada. */
    it('login desativado continua sendo perdido, e não cai na vendedora', async () => {
      compromissos.aTocar.mockResolvedValue([
        vencido({ dono: { tipo: 'USUARIO', id: 'u-1' }, canal: 'ANASTASIA' }),
      ]);
      admins.findById.mockResolvedValue({
        id: 'u-1',
        ativo: false,
        telefone: null,
      });

      await uc.execute(AGORA);

      expect(compromissos.fechar).toHaveBeenCalledWith('k1', 'PERDIDO');
      expect(vendedoras.buscarPorAdminUserId).not.toHaveBeenCalled();
      expect(whatsapp.enviarTexto).not.toHaveBeenCalled();
    });
  });
});
