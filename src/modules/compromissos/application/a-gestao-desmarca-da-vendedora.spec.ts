import { CompromissosService } from './compromissos.service';
import type {
  CompromissoDeVendedora,
  CompromissoNaAgenda,
} from '../domain/ports/repositories/compromissos-repository.port';

/**
 * ===========================================================================
 * A GESTAO DESMARCA NA AGENDA DA VENDEDORA — 10/12/2026.
 *
 * A gestao marca na agenda da vendedora desde setembro, e nao tinha como
 * desfazer. Em 10/12, testando a agenda nova, ele marcou um telefonema para a
 * Camila e pediu para cancelar: a agente respondeu, com razao, que por ali ela
 * so marca — e ofereceu recado. O compromisso ficou na agenda de outra pessoa,
 * para tocar no dia seguinte, e so saiu por SQL.
 *
 * DECISAO DELE, 10/12: "as vendedoras podem apagar os seus, e a gestao pode
 * apagar o dela e das vendedoras, assim como remarcar."
 *
 * TRES COISAS QUE ESTE ARQUIVO PROVA, e que nao sao obvias:
 *
 *   1. A LISTA E UMA SO. A dela e as das vendedoras entram na MESMA lista
 *      numerada, em ordem de hora. Duas listas fariam "cancela o 2" apontar
 *      para dois compromissos diferentes, e o errado seria cancelado sem
 *      ninguem notar.
 *   2. A ESCRITA USA O DONO DA LINHA, e nao o de quem fala. O `cancelar` e o
 *      `remarcar` do repositorio conferem o dono e devolvem `false` quando
 *      nao casa — e essa trava continua valendo, so que agora com o dono
 *      certo.
 *   3. A VENDEDORA E AVISADA. Ela recebeu o aviso quando foi marcado; sem o
 *      aviso do cancelamento ela liga para a cliente de qualquer jeito. E se
 *      o aviso NAO sair, a resposta a gestora diz isso com todas as letras —
 *      a mesma regra do agendamento.
 *
 * O ALCANCE NAO SE DECIDE AQUI: quem passa `alcance` e o canal da gestao, com
 * a mesma regra da LEITURA (`alcanceDaAgenda`) — a gestao alcanca todas, a
 * gerente de vendas as da equipe dela. Sem o terceiro argumento, nada disto
 * existe: e assim que o canal da Helena continua sendo so o dela.
 * ===========================================================================
 */
describe('a gestão desmarca na agenda da vendedora', () => {
  const AGORA = new Date('2026-12-10T10:00:00-03:00');
  const gestora = { tipo: 'USUARIO' as const, id: 'ad-1' };

  const daGestora = (
    p: Partial<CompromissoNaAgenda> = {},
  ): CompromissoNaAgenda => ({
    id: 'minha-1',
    tipo: 'REUNIAO',
    quando: new Date('2026-12-10T14:00:00-03:00'),
    comQuem: { tipo: 'TEXTO', nome: 'contador' },
    assunto: null,
    lugar: null,
    estado: 'MARCADO',
    ocasiao: null,
    atendimentoId: null,
    ...p,
  });

  const daVendedora = (
    p: Partial<CompromissoDeVendedora> = {},
  ): CompromissoDeVendedora => ({
    id: 'dela-1',
    tipo: 'TELEFONEMA',
    quando: new Date('2026-12-11T15:00:00-03:00'),
    comQuem: { tipo: 'CLIENTE', id: 'c-1', nome: 'Cliente De Teste' },
    assunto: null,
    lugar: null,
    estado: 'MARCADO',
    ocasiao: null,
    atendimentoId: 'at-1',
    vendedoraId: 'vd-9',
    vendedoraNome: 'Camila',
    ...p,
  });

  let repo: {
    listarDoDono: jest.Mock;
    listarDeVendedoras: jest.Mock;
    remarcar: jest.Mock;
    cancelar: jest.Mock;
    marcar: jest.Mock;
  };
  let atendimentos: {
    reagendar: jest.Mock;
    ultimaInteracao: jest.Mock;
    atualizarStatusInteracao: jest.Mock;
  };
  let avisar: jest.Mock;
  let servico: CompromissosService;

  beforeEach(() => {
    repo = {
      listarDoDono: jest.fn().mockResolvedValue([daGestora()]),
      listarDeVendedoras: jest.fn().mockResolvedValue([daVendedora()]),
      remarcar: jest.fn().mockResolvedValue(true),
      cancelar: jest.fn().mockResolvedValue(true),
      marcar: jest.fn(),
    };
    atendimentos = {
      reagendar: jest.fn().mockResolvedValue(undefined),
      ultimaInteracao: jest
        .fn()
        .mockResolvedValue({ id: 'i-1', status: 'PENDENTE' }),
      atualizarStatusInteracao: jest.fn().mockResolvedValue(undefined),
    };
    avisar = jest.fn().mockResolvedValue(true);
    servico = new CompromissosService(repo as never, atendimentos as never);
  });

  const daGestao = () =>
    servico.handlers(gestora, AGORA, { alcance: null, avisar });

  it('cancela pelo nome da vendedora, e grava com o dono da LINHA', async () => {
    const r = await daGestao().cancelarCompromisso({ qual: 'Camila' });

    expect(repo.cancelar).toHaveBeenCalledWith('dela-1', {
      tipo: 'VENDEDORA',
      id: 'vd-9',
    });
    // A resposta diz DE QUEM era a agenda: cancelar na agenda de outra pessoa
    // sem dizer o nome e a gestora achando que mexeu na dela.
    expect(r.mensagem).toContain('Camila');
    expect(r.mensagem).toContain('Cancelado');
  });

  it('a lista é UMA só: "cancela o 2" pega o segundo da agenda inteira', async () => {
    // A dela e as 14h de hoje; a da Camila e as 15h de amanha. Em ordem de
    // hora, a da Camila e a segunda.
    const r = await daGestao().cancelarCompromisso({ qual: '2' });

    expect(repo.cancelar).toHaveBeenCalledWith('dela-1', {
      tipo: 'VENDEDORA',
      id: 'vd-9',
    });
    expect(r.mensagem).toContain('Camila');
  });

  it('o 1 continua sendo o dela, e grava com o dono dela', async () => {
    await daGestao().cancelarCompromisso({ qual: '1' });

    expect(repo.cancelar).toHaveBeenCalledWith('minha-1', gestora);
  });

  it('a vendedora é avisada do que foi desmarcado', async () => {
    await daGestao().cancelarCompromisso({ qual: 'Camila' });

    expect(avisar).toHaveBeenCalledTimes(1);
    const [vendedoraId, texto] = avisar.mock.calls[0];
    expect(vendedoraId).toBe('vd-9');
    expect(texto.toLowerCase()).toContain('cancel');
    // A hora dita, como no toque: "aquele compromisso" nao diz qual.
    expect(texto).toContain('15:00');
  });

  /*
   * AVISO QUE NAO SAI E DITO — a mesma regra do agendamento pela gestao. Sem
   * esta frase a gestora encerra o assunto achando que a Camila sabe.
   */
  it('aviso que não sai aparece na resposta, com todas as letras', async () => {
    avisar.mockResolvedValue(false);

    const r = await daGestao().cancelarCompromisso({ qual: 'Camila' });

    expect(r.mensagem).toContain('Cancelado');
    expect(r.mensagem.toLowerCase()).toContain('não foi avisada');
  });

  it('remarcar na agenda dela move a linha e os avisos do atendimento', async () => {
    const r = await daGestao().remarcarCompromisso({
      qual: 'Camila',
      quandoIso: '2026-12-11T16:00:00-03:00',
    });

    expect(repo.remarcar).toHaveBeenCalledTimes(1);
    expect(repo.remarcar.mock.calls[0][0]).toBe('dela-1');
    expect(repo.remarcar.mock.calls[0][1]).toEqual({
      tipo: 'VENDEDORA',
      id: 'vd-9',
    });
    // Com atendimento atras, os dois avisos sao dele — e andam junto.
    expect(atendimentos.reagendar).toHaveBeenCalled();
    expect(r.mensagem).toContain('Camila');
    expect(avisar).toHaveBeenCalledTimes(1);
    expect(avisar.mock.calls[0][1]).toContain('16:00');
  });

  /*
   * O CANAL DA HELENA NAO MUDA. Sem o terceiro argumento a agenda das
   * vendedoras nem e consultada — e por isso a vendedora continua alcancando
   * so a dela, por ausencia de caminho e nao por regra.
   */
  it('sem alcance, a agenda das vendedoras nem é consultada', async () => {
    const vendedora = { tipo: 'VENDEDORA' as const, id: 'vd-1' };
    repo.listarDoDono.mockResolvedValue([daGestora({ id: 'k1' })]);

    await servico
      .handlers(vendedora, AGORA)
      .cancelarCompromisso({ qual: 'contador' });

    expect(repo.listarDeVendedoras).not.toHaveBeenCalled();
    expect(repo.cancelar).toHaveBeenCalledWith('k1', vendedora);
  });

  /*
   * E A GERENTE DE VENDAS ALCANCA SO A EQUIPE DELA: o alcance e repassado ao
   * repositorio como veio, sem o servico reinterpretar. A regra de quem
   * alcanca quem mora num lugar so (`alcanceDaAgenda`), e nao aqui.
   */
  it('o alcance vai ao repositório como veio', async () => {
    await servico
      .handlers(gestora, AGORA, { alcance: ['vd-9', 'vd-7'], avisar })
      .cancelarCompromisso({ qual: 'Camila' });

    expect(repo.listarDeVendedoras.mock.calls[0][0]).toEqual(['vd-9', 'vd-7']);
  });

  /**
   * =======================================================================
   * A FRASE DE GENTE TEM PALAVRA DE LIGACAO — 10/12/2026, 13:10.
   *
   * Ele pediu "cancela a visita da Camila" e ouviu "a ferramenta nao casou
   * com o compromisso", com a lista certa embaixo. A busca procurava a FRASE
   * INTEIRA como um pedaco so, e "a visita da camila" nao existe dentro de
   * "cliente de teste visita na loja camila brito".
   *
   * So casava quem falasse UMA palavra ("Rosangela") — e ninguem fala assim
   * depois de ler uma lista com nome e tipo.
   *
   * AGORA CASA POR PALAVRA, e vence quem casa MAIS: no empate a ferramenta
   * continua devolvendo a lista em vez de escolher, que e a regra que nao
   * muda — cancelar o compromisso errado e pior do que perguntar.
   * =======================================================================
   */
  it('acha pela frase inteira: "a visita da Camila"', async () => {
    await daGestao().cancelarCompromisso({ qual: 'a visita da Camila' });

    expect(repo.cancelar).toHaveBeenCalledWith('dela-1', {
      tipo: 'VENDEDORA',
      id: 'vd-9',
    });
  });

  it('no empate continua perguntando, e não escolhe', async () => {
    repo.listarDeVendedoras.mockResolvedValue([
      daVendedora(),
      daVendedora({
        id: 'dela-2',
        vendedoraId: 'vd-8',
        vendedoraNome: 'Keyciane',
        quando: new Date('2026-12-11T16:00:00-03:00'),
      }),
    ]);

    const r = await daGestao().cancelarCompromisso({ qual: 'a visita' });

    expect(repo.cancelar).not.toHaveBeenCalled();
    expect(r.mensagem).toContain('NÃO CANCELEI');
    // E a lista diz de quem e cada uma, senao a pergunta nao da para
    // responder.
    expect(r.mensagem).toContain('Camila');
    expect(r.mensagem).toContain('Keyciane');
  });

  /* Palavra de ligacao nao e pista: "da" esta dentro de "Daniele". */
  it('palavra de ligação sozinha não casa com nada', async () => {
    const r = await daGestao().cancelarCompromisso({ qual: 'o da' });

    expect(repo.cancelar).not.toHaveBeenCalled();
    expect(r.mensagem).toContain('NÃO CANCELEI');
  });
});
