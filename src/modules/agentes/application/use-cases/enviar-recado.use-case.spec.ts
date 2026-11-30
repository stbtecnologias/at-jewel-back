import { chavesForaDaAllowlist } from '../../../agente-eventos/application/utils/allowlist-payload';
import { detectarPiiNoPayload } from '../../../agente-eventos/application/utils/detectar-pii';
import type { Vendedora } from '../../../vendedoras/domain/entities/vendedora.entity';
import type { IVendedoraRepository } from '../../../vendedoras/domain/ports/repositories/vendedora-repository.port';
import type { IWhatsappGateway } from '../../../atendimento/domain/ports/whatsapp-gateway.port';
import type { RegistrarEventoUseCase } from '../../../agente-eventos/application/use-cases/registrar-evento.use-case';
import type {
  Aviso,
  IAvisosRepository,
} from '../../domain/ports/repositories/avisos-repository.port';
import { EnviarRecadoUseCase } from './enviar-recado.use-case';

function vendedoraFalsa(
  id: string,
  nome: string,
  whatsappExterno: string | null = '85999990000',
): Vendedora {
  return { id, nome, ativo: true, whatsappExterno } as unknown as Vendedora;
}

const MARIA = vendedoraFalsa('v1', 'Maria');
const JOANA = vendedoraFalsa('v2', 'Joana');
const CARLA = vendedoraFalsa('v3', 'Carla');
const BEATRIZ = vendedoraFalsa('v9', 'Beatriz');
const TODAS = [MARIA, JOANA, CARLA, BEATRIZ];

const AVISO: Aviso = {
  id: 'a-1',
  codigo: 'ABCDEF',
  texto: 'Bom dia, gente.',
  estado: 'RASCUNHO',
  criadoEm: new Date('2026-11-30T09:00:00Z'),
  enviadoEm: null,
};

describe('EnviarRecadoUseCase', () => {
  let repo: jest.Mocked<IAvisosRepository>;
  let vendedoras: jest.Mocked<IVendedoraRepository>;
  let gateway: jest.Mocked<IWhatsappGateway>;
  let registrar: jest.Mocked<RegistrarEventoUseCase>;
  let uc: EnviarRecadoUseCase;

  beforeEach(() => {
    repo = {
      rascunhar: jest.fn(),
      rascunhoPorCodigo: jest.fn(),
      destinatarios: jest.fn().mockResolvedValue([
        { vendedoraId: 'v1', estado: 'PREVISTO', enviadoEm: null },
        { vendedoraId: 'v2', estado: 'PREVISTO', enviadoEm: null },
        { vendedoraId: 'v3', estado: 'PREVISTO', enviadoEm: null },
      ]),
      reservar: jest.fn().mockResolvedValue(true),
      fecharDestinatario: jest.fn().mockResolvedValue(undefined),
      fecharAviso: jest.fn().mockResolvedValue(undefined),
      enviados: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<IAvisosRepository>;

    vendedoras = {
      listar: jest.fn().mockResolvedValue(TODAS),
      buscarPorId: jest
        .fn()
        .mockImplementation(async (id: string) =>
          TODAS.find((v) => v.id === id) ?? null,
        ),
    } as unknown as jest.Mocked<IVendedoraRepository>;

    gateway = {
      resolverChatId: jest.fn().mockResolvedValue('chat-1'),
      enviarTexto: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<IWhatsappGateway>;

    registrar = {
      execute: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<RegistrarEventoUseCase>;

    uc = new EnviarRecadoUseCase(repo, vendedoras, gateway, registrar);
  });

  // ======================================================================
  // selecionar — quem recebe, e isso NUNCA sai do texto do recado
  // ======================================================================

  it('equipe null alcanca todas as ativas', async () => {
    const s = await uc.selecionar(null);
    expect(s.alcancadas.map((v) => v.nome)).toEqual([
      'Maria',
      'Joana',
      'Carla',
      'Beatriz',
    ]);
    expect(vendedoras.listar).toHaveBeenCalledWith({ ativo: true });
  });

  it('equipe com recorte alcanca so as do recorte', async () => {
    const s = await uc.selecionar(['v1', 'v3']);
    expect(s.alcancadas.map((v) => v.nome)).toEqual(['Maria', 'Carla']);
  });

  it('REVIEW FOCUS 4 — equipe vazia nao alcanca ninguem', async () => {
    expect((await uc.selecionar([])).alcancadas).toEqual([]);
  });

  it('a previa ja sabe quem nao tem por onde receber', async () => {
    vendedoras.listar.mockResolvedValue([
      MARIA,
      vendedoraFalsa('v2', 'Joana', null),
      CARLA,
    ]);
    const s = await uc.selecionar(null);
    expect(s.alcancadas.map((v) => v.nome)).toEqual(['Maria', 'Carla']);
    expect(s.semWhatsapp).toEqual([{ id: 'v2', nome: 'Joana' }]);
  });

  it('nome pedido estreita dentro do alcance', async () => {
    const s = await uc.selecionar(null, ['Maria', 'Joana']);
    expect(s.alcancadas.map((v) => v.nome)).toEqual(['Maria', 'Joana']);
    expect(s.naoAchados).toEqual([]);
  });

  it('REVIEW FOCUS 6 — nome que ela nao alcanca nao vira envio', async () => {
    const s = await uc.selecionar(['v1'], ['Beatriz']);
    expect(s.alcancadas).toEqual([]);
    expect(s.naoAchados).toEqual(['Beatriz']);
  });

  /*
   * O RECORTE QUE VOLTAVA A ALCANCAR TODAS — achado na revisao de 30/11.
   *
   * `casaComNome` devolve true PARA QUALQUER NOME quando o termo se reduz a
   * nada depois de tirar a cola (de, da, a, o, e, loja, empresa, filial...).
   * "manda so para a Maria e a Joana" chega do modelo como
   * ['Maria','e','Joana'] — divisao plausivel — e o 'e' casava com as sete:
   * o recorte que devia SUBTRAIR alcancava todas, e a previa nao dizia nada.
   */
  it('termo que e so cola nao alcanca ninguem — vira nao achado', async () => {
    const s = await uc.selecionar(null, ['Maria', 'e', 'Joana']);
    expect(s.alcancadas.map((v) => v.nome)).toEqual(['Maria', 'Joana']);
    expect(s.naoAchados).toEqual(['e']);
  });

  it.each(['loja', 'empresa', 'a', 'de', '.'])(
    'pedir so "%s" nao vira envio para todas',
    async (termo) => {
      const s = await uc.selecionar(null, [termo]);
      expect(s.alcancadas).toEqual([]);
      expect(s.naoAchados).toEqual([termo]);
    },
  );

  it('o mesmo nome pedido duas vezes nao duplica o envio', async () => {
    const s = await uc.selecionar(null, ['Maria', 'maria']);
    expect(s.alcancadas.map((v) => v.id)).toEqual(['v1']);
  });

  it('vendedora sem id no cadastro nao entra na selecao', async () => {
    vendedoras.listar.mockResolvedValue([
      MARIA,
      { nome: 'Sem id', ativo: true, whatsappExterno: '85988887777' } as Vendedora,
    ]);
    const s = await uc.selecionar(null);
    expect(s.alcancadas.map((v) => v.nome)).toEqual(['Maria']);
  });

  // ======================================================================
  // execute — o envio
  // ======================================================================


  // ======================================================================
  // A SEM WHATSAPP TEM DE APARECER NO RESULTADO — anti-meta do desenho,
  // achada na revisao de 30/11.
  //
  // Ela saia da selecao no preparo e nunca mais voltava: a previa a citava,
  // o resultado do envio dizia so "Enviado para 6" sem ressalva nenhuma, e a
  // consulta do dia seguinte mostrava seis destinatarias como se nao houvesse
  // setima. O desenho diz o contrario, com todas as letras: "Vendedora sem
  // WhatsApp cadastrado tem de aparecer no resultado."
  //
  // Agora ela nasce como LINHA, ja fechada como SEM_WHATSAPP no preparo — que
  // e a leitura mais literal de "PREVISTO nasce no preparo: e a previa
  // gravada". Nada e enviado a ela, e as duas leituras a enxergam.
  // ======================================================================

  it('a sem WhatsApp gravada no preparo entra no resultado, sem tentativa de envio', async () => {
    repo.destinatarios.mockResolvedValue([
      { vendedoraId: 'v1', estado: 'PREVISTO', enviadoEm: null },
      { vendedoraId: 'v2', estado: 'PREVISTO', enviadoEm: null },
      { vendedoraId: 'v9', estado: 'SEM_WHATSAPP', enviadoEm: null },
    ]);

    const r = await uc.execute({ aviso: AVISO, solicitante: 'Fernanda' });

    expect(gateway.enviarTexto).toHaveBeenCalledTimes(2);
    expect(r.enviadas).toEqual(['Joana', 'Maria']);
    expect(r.naoEntregues).toEqual([
      { nome: 'Beatriz', motivo: 'SEM_WHATSAPP' },
    ]);
    // E NAO FECHA DE NOVO quem ja estava fechada: a linha dela ja tem o
    // estado real desde o preparo.
    expect(repo.fecharDestinatario).not.toHaveBeenCalledWith(
      'a-1',
      'v9',
      expect.anything(),
    );
  });

  it('os nomes saem em ordem de nome, a mesma da previa', async () => {
    repo.destinatarios.mockResolvedValue([
      { vendedoraId: 'v3', estado: 'PREVISTO', enviadoEm: null },
      { vendedoraId: 'v1', estado: 'PREVISTO', enviadoEm: null },
      { vendedoraId: 'v2', estado: 'PREVISTO', enviadoEm: null },
    ]);

    const r = await uc.execute({ aviso: AVISO, solicitante: 'Fernanda' });

    // A previa lista por nome (`listar` e nome ASC). A ordem de envio sai da
    // chave da tabela, que e uuid — e nao pode vazar para o que ela le.
    expect(r.enviadas).toEqual(['Carla', 'Joana', 'Maria']);
  });

  it('todas sem WhatsApp: nada e enviado e o resultado nomeia as tres', async () => {
    repo.destinatarios.mockResolvedValue([
      { vendedoraId: 'v1', estado: 'SEM_WHATSAPP', enviadoEm: null },
      { vendedoraId: 'v2', estado: 'SEM_WHATSAPP', enviadoEm: null },
      { vendedoraId: 'v3', estado: 'SEM_WHATSAPP', enviadoEm: null },
    ]);

    const r = await uc.execute({ aviso: AVISO, solicitante: 'Fernanda' });

    expect(gateway.enviarTexto).not.toHaveBeenCalled();
    expect(r.enviadas).toEqual([]);
    expect(r.naoEntregues).toHaveLength(3);
  });

  // ======================================================================
  // O MESMO CODIGO EM DOIS ENVIOS SIMULTANEOS — revisao de 30/11.
  //
  // `resgatar` le e `execute` manda; nada reivindicava a linha no meio. Duas
  // mensagens da mesma gestora processadas em paralelo achavam as duas o
  // mesmo RASCUNHO e as sete vendedoras recebiam o recado DUAS VEZES, sem
  // desfazer. Agora quem reivindica e o banco, com um UPDATE condicional:
  // quem perder a corrida ve zero linhas afetadas e nao manda nada.
  // ======================================================================

  it('reivindica o aviso ANTES de mandar', async () => {
    await uc.execute({ aviso: AVISO, solicitante: 'Fernanda' });
    expect(repo.reservar).toHaveBeenCalledWith('a-1');
    expect(repo.reservar.mock.invocationCallOrder[0]).toBeLessThan(
      gateway.enviarTexto.mock.invocationCallOrder[0],
    );
  });

  it('perder a corrida pela reserva nao manda nada', async () => {
    repo.reservar.mockResolvedValue(false);

    const r = await uc.execute({ aviso: AVISO, solicitante: 'Fernanda' });

    expect(gateway.enviarTexto).not.toHaveBeenCalled();
    expect(registrar.execute).not.toHaveBeenCalled();
    expect(r.jaSaiu).toBe(true);
    expect(r.enviadas).toEqual([]);
  });
  it('manda para os PREVISTOS do rascunho, um a um', async () => {
    await uc.execute({ aviso: AVISO, solicitante: 'Fernanda' });
    expect(gateway.enviarTexto).toHaveBeenCalledTimes(3);
    // NAO refaz a selecao: quem recebe e quem a previa prometeu.
    expect(vendedoras.listar).not.toHaveBeenCalled();
  });

  it('sai pela Helena, com o envelope montado e o recado intacto', async () => {
    await uc.execute({ aviso: AVISO, solicitante: 'Fernanda' });
    expect(gateway.enviarTexto).toHaveBeenCalledWith(
      'chat-1',
      'Aviso de Fernanda:\n\n"Bom dia, gente."',
      'ELENA',
    );
  });

  it('todas recebem a MESMA string — monta uma vez, fora do laco', async () => {
    await uc.execute({ aviso: AVISO, solicitante: 'Fernanda' });
    const textos = gateway.enviarTexto.mock.calls.map((c) => c[1]);
    expect(new Set(textos).size).toBe(1);
  });

  it('o chatId vem do resolverChatId, nunca de concatenar o telefone', async () => {
    await uc.execute({ aviso: AVISO, solicitante: 'Fernanda' });
    expect(gateway.resolverChatId).toHaveBeenCalledWith('85999990000');
  });

  it('rascunho sem destinataria nenhuma nao manda nada', async () => {
    repo.destinatarios.mockResolvedValue([]);
    const r = await uc.execute({ aviso: AVISO, solicitante: 'Fernanda' });
    expect(gateway.enviarTexto).not.toHaveBeenCalled();
    expect(r.enviadas).toEqual([]);
    // SEM EVENTO: `recado_enviado` sem uma entrega seria evento mentindo.
    expect(registrar.execute).not.toHaveBeenCalled();
  });

  it('vendedora que perdeu o telefone entre a previa e o envio fecha SEM_WHATSAPP', async () => {
    vendedoras.buscarPorId.mockImplementation(async (id: string) =>
      id === 'v2' ? vendedoraFalsa('v2', 'Joana', null) : (TODAS.find((v) => v.id === id) ?? null),
    );
    const r = await uc.execute({ aviso: AVISO, solicitante: 'Fernanda' });
    expect(gateway.enviarTexto).toHaveBeenCalledTimes(2);
    expect(repo.fecharDestinatario).toHaveBeenCalledWith(
      'a-1',
      'v2',
      'SEM_WHATSAPP',
    );
    expect(r.naoEntregues).toEqual([
      { nome: 'Joana', motivo: 'SEM_WHATSAPP' },
    ]);
  });

  it('numero que o WAHA nao reconhece fecha FALHOU', async () => {
    gateway.resolverChatId.mockImplementation(async (tel: string) =>
      tel === '85999990000' ? null : 'chat-1',
    );
    const r = await uc.execute({ aviso: AVISO, solicitante: 'Fernanda' });
    expect(gateway.enviarTexto).not.toHaveBeenCalled();
    expect(r.naoEntregues).toHaveLength(3);
    expect(r.naoEntregues.every((n) => n.motivo === 'FALHOU')).toBe(true);
  });

  it('REVIEW FOCUS 5 — falha numa nao derruba as outras', async () => {
    gateway.enviarTexto.mockImplementation(async (_chat, _texto) => {
      if (gateway.enviarTexto.mock.calls.length === 2) {
        throw new Error('waha fora');
      }
    });
    const r = await uc.execute({ aviso: AVISO, solicitante: 'Fernanda' });
    expect(gateway.enviarTexto).toHaveBeenCalledTimes(3);
    expect(r.enviadas).toHaveLength(2);
    expect(r.naoEntregues).toEqual([{ nome: 'Joana', motivo: 'FALHOU' }]);
  });

  it('fecha cada destinataria com o resultado real', async () => {
    await uc.execute({ aviso: AVISO, solicitante: 'Fernanda' });
    expect(repo.fecharDestinatario).toHaveBeenCalledTimes(3);
    expect(repo.fecharDestinatario).toHaveBeenCalledWith('a-1', 'v1', 'ENVIADO');
  });

  it('grava UMA linha de evento por recado, com o aviso como correlacao', async () => {
    await uc.execute({ aviso: AVISO, solicitante: 'Fernanda' });
    expect(registrar.execute).toHaveBeenCalledTimes(1);
    expect(registrar.execute.mock.calls[0][0]).toMatchObject({
      agente: 'elena',
      tipoEvento: 'recado_enviado',
      correlationId: 'a-1',
    });
  });

  it('REVIEW FOCUS 7 — o payload do evento passa pela allowlist e pelo detector de PII', async () => {
    await uc.execute({ aviso: AVISO, solicitante: 'Fernanda' });
    const payload = registrar.execute.mock.calls[0][0].payload as Record<
      string,
      unknown
    >;
    expect(Object.keys(payload).sort()).toEqual(['canal', 'origem']);
    expect(chavesForaDaAllowlist(payload)).toEqual([]);
    expect(detectarPiiNoPayload(payload)).toEqual([]);
    // E o teste que impede alguem de voltar a por o texto aqui: o detalhe por
    // vendedora mora em avisos_destinatarios, e o texto em avisos.
  });

  it('evento que estoura nao transforma enviado em falhou', async () => {
    registrar.execute.mockRejectedValue(new Error('422'));
    const r = await uc.execute({ aviso: AVISO, solicitante: 'Fernanda' });
    expect(r.enviadas).toHaveLength(3);
  });

  /*
   * A RESERVA QUE ESTOURA ACONTECE ANTES DO ENVIO, entao deixar a excecao
   * subir e seguro E honesto: nada saiu. E a Anastasia dizer "nao consegui" e
   * verdade — diferente de estourar DEPOIS do WhatsApp, que e o caso que os
   * try/catch de baixo existem para cobrir.
   */
  it('falha ao reivindicar o aviso nao manda nada', async () => {
    repo.reservar.mockRejectedValue(new Error('banco fora'));
    await expect(
      uc.execute({ aviso: AVISO, solicitante: 'Fernanda' }),
    ).rejects.toThrow('banco fora');
    expect(gateway.enviarTexto).not.toHaveBeenCalled();
  });

  it('sem nome de quem pediu, o envelope diz que o aviso e da gestao', async () => {
    await uc.execute({ aviso: AVISO, solicitante: null });
    expect(gateway.enviarTexto).toHaveBeenCalledWith(
      'chat-1',
      'Aviso da gestão:\n\n"Bom dia, gente."',
      'ELENA',
    );
  });
});
