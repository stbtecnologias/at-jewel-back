import { NotFoundException } from '@nestjs/common';
import { SincronizarEventosClienteUseCase } from './sincronizar-eventos-cliente.use-case';

/**
 * AS DATAS DO CLIENTE — RF20, O CASO DE USO.
 *
 * ==========================================================================
 * O QUE ESTE SPEC PROTEGE, E E A UNICA COISA QUE IMPORTA AQUI:
 *
 *   NENHUMA DATA DE CLIENTE SOME EM SILENCIO.
 *
 * E o anti-objetivo do desenho de 21/12. Um reenvio parcial que limpasse o
 * que nao veio no corpo apagaria dado sem erro, sem log e sem reclamacao —
 * porque quem ia reclamar e a cliente que nao recebeu a mensagem de
 * aniversario, e ela nao sabe que a data existia.
 *
 * Dai a regra: `eventos` AUSENTE nao mexe em nada; `eventos` PRESENTE passa a
 * ser a verdade daquele cliente.
 * ==========================================================================
 */
describe('sincronizar as datas do cliente', () => {
  const CLIENTE = '9ee6f101-0000-4000-8000-000000000001';

  const ANIVER = {
    tipoIdErp: '9000000041',
    tipoCodigoErp: 'ANIVER',
    data: '1985-03-14',
  };
  const CASAMENTO = {
    tipoIdErp: '9000000042',
    tipoCodigoErp: 'CASAMENTO',
    data: '2010-09-02',
  };

  let clienteRepo: { buscarPorId: jest.Mock };
  let eventoRepo: { listarDoCliente: jest.Mock; substituir: jest.Mock };
  let caso: SincronizarEventosClienteUseCase;

  beforeEach(() => {
    clienteRepo = { buscarPorId: jest.fn().mockResolvedValue({ id: CLIENTE }) };
    eventoRepo = {
      listarDoCliente: jest.fn().mockResolvedValue([]),
      substituir: jest.fn().mockImplementation((_id, eventos) => eventos),
    };
    caso = new SincronizarEventosClienteUseCase(
      clienteRepo as never,
      eventoRepo as never,
    );
  });

  it('cliente sem data nenhuma: grava as duas e diz que criou', async () => {
    const r = await caso.execute({
      idCliente: CLIENTE,
      eventos: [ANIVER, CASAMENTO],
    });

    expect(eventoRepo.substituir).toHaveBeenCalledTimes(1);
    const [, gravados] = eventoRepo.substituir.mock.calls[0];
    expect(gravados).toHaveLength(2);
    expect(r.criada).toBe(true);
  });

  /* A LISTA PASSA A SER A VERDADE: o que nao veio, sai. */
  it('reenvio com lista diferente SUBSTITUI a do cliente', async () => {
    eventoRepo.listarDoCliente.mockResolvedValue([ANIVER, CASAMENTO]);

    await caso.execute({ idCliente: CLIENTE, eventos: [ANIVER] });

    const [, gravados] = eventoRepo.substituir.mock.calls[0];
    expect(gravados).toHaveLength(1);
    expect(gravados[0].tipoIdErp).toBe(ANIVER.tipoIdErp);
  });

  it('reenvio identico da o mesmo resultado, e criada vira false', async () => {
    eventoRepo.listarDoCliente.mockResolvedValue([ANIVER, CASAMENTO]);

    const r = await caso.execute({
      idCliente: CLIENTE,
      eventos: [ANIVER, CASAMENTO],
    });

    expect(r.criada).toBe(false);
    const [, gravados] = eventoRepo.substituir.mock.calls[0];
    expect(gravados).toHaveLength(2);
  });

  /* ESTE E O TESTE DO ANTI-OBJETIVO. */
  it('sem o campo eventos, NAO apaga nada', async () => {
    eventoRepo.listarDoCliente.mockResolvedValue([ANIVER, CASAMENTO]);

    const r = await caso.execute({ idCliente: CLIENTE });

    expect(eventoRepo.substituir).not.toHaveBeenCalled();
    expect(r.eventos).toHaveLength(2);
  });

  /* LISTA VAZIA E DIFERENTE DE AUSENTE: vazia LIMPA, e de proposito. */
  it('lista vazia limpa as datas do cliente', async () => {
    eventoRepo.listarDoCliente.mockResolvedValue([ANIVER]);

    await caso.execute({ idCliente: CLIENTE, eventos: [] });

    const [, gravados] = eventoRepo.substituir.mock.calls[0];
    expect(gravados).toHaveLength(0);
  });

  // ========================================================================
  // O ZERO DO DELPHI NAO VIRA ANIVERSARIO — migracao 46.
  //
  // '1899-12-30' chega do Safira significando "nao tem data". Gravado como
  // data de verdade, vira uma cliente que faz aniversario em 1899 — e um dia
  // a agente fala disso com ela.
  // ========================================================================
  it('o 1899-12-30 nao vira linha, e os outros do mesmo corpo entram', async () => {
    await caso.execute({
      idCliente: CLIENTE,
      eventos: [
        { tipoIdErp: '9000000041', tipoCodigoErp: 'ANIVER', data: '1899-12-30' },
        CASAMENTO,
      ],
    });

    const [, gravados] = eventoRepo.substituir.mock.calls[0];
    expect(gravados).toHaveLength(1);
    expect(gravados[0].tipoIdErp).toBe(CASAMENTO.tipoIdErp);
  });

  /* O ERRO APARECE, em vez de criar um cliente pela metade. */
  it('cliente que nao existe: 404, e nada e gravado', async () => {
    clienteRepo.buscarPorId.mockResolvedValue(null);

    await expect(
      caso.execute({ idCliente: CLIENTE, eventos: [ANIVER] }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(eventoRepo.substituir).not.toHaveBeenCalled();
  });
});
