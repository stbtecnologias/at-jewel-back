import {
  LembretesService,
  TETO_PENDENTES,
  TETO_TEXTO,
} from './lembretes.service';
import type {
  CanalDoLembrete,
  DonoDoLembrete,
  EstadoLembrete,
  ILembretesRepository,
  Lembrete,
  LembreteVencido,
} from '../domain/ports/repositories/lembretes-repository.port';

/**
 * OS LEMBRETES PESSOAIS — 30/09/2026.
 *
 * ==========================================================================
 * ESTE ARQUIVO EXISTE, ANTES DE TUDO, PARA GUARDAR O ISOLAMENTO.
 *
 * Um lembrete e de UMA pessoa. A auditoria de 30/09 achou quatro vezes a
 * mesma forma de erro no projeto — o recorte aplicado num caminho e esquecido
 * no vizinho —, e aqui ha tres caminhos: listar, remarcar e cancelar. Os tres
 * sao testados, e nao so a listagem.
 *
 * O repositorio e um FALSO DE VERDADE, e nao um mock de chamadas: ele guarda
 * as linhas e filtra por dono como o real faz no WHERE. Um mock provaria que
 * o servico passou o `donoId`; o falso prova que passar o `donoId` basta.
 * ==========================================================================
 */

const DAQUI_A_UMA_HORA = new Date(Date.now() + 3_600_000).toISOString();
const DAQUI_A_DUAS_HORAS = new Date(Date.now() + 7_200_000).toISOString();
const ONTEM = new Date(Date.now() - 86_400_000).toISOString();

const EU: DonoDoLembrete = { tipo: 'USUARIO', id: 'usuario-a' };
const OUTRA_PESSOA: DonoDoLembrete = { tipo: 'USUARIO', id: 'usuario-b' };
const A_VENDEDORA: DonoDoLembrete = { tipo: 'VENDEDORA', id: 'vend-1' };

/** O mesmo criterio do WHERE do repositorio real: tipo E id. */
const mesmoDono = (a: DonoDoLembrete, b: DonoDoLembrete) =>
  a.tipo === b.tipo && a.id === b.id;

class RepoFalso implements ILembretesRepository {
  linhas: Array<Lembrete & { dono: DonoDoLembrete; canal: CanalDoLembrete }> = [];
  private seq = 0;

  guardar(
    dono: DonoDoLembrete,
    texto: string,
    quando: Date,
    canal: CanalDoLembrete,
  ): Promise<Lembrete> {
    const l = {
      id: `lem-${++this.seq}`,
      dono,
      canal,
      texto,
      quando,
      estado: 'PENDENTE' as EstadoLembrete,
    };
    this.linhas.push(l);
    return Promise.resolve(semDono(l));
  }

  listar(dono: DonoDoLembrete): Promise<Lembrete[]> {
    return Promise.resolve(
      this.linhas
        .filter(
          (l) =>
            mesmoDono(l.dono, dono) &&
            (l.estado === 'PENDENTE' || l.estado === 'PERDIDO'),
        )
        .sort((a, b) => a.quando.getTime() - b.quando.getTime())
        .map(semDono),
    );
  }

  contarPendentes(dono: DonoDoLembrete): Promise<number> {
    return Promise.resolve(
      this.linhas.filter(
        (l) => mesmoDono(l.dono, dono) && l.estado === 'PENDENTE',
      ).length,
    );
  }

  remarcar(
    id: string,
    dono: DonoDoLembrete,
    quando: Date,
  ): Promise<boolean> {
    const alvo = this.aberto(id, dono);
    if (!alvo) return Promise.resolve(false);
    alvo.quando = quando;
    alvo.estado = 'PENDENTE';
    return Promise.resolve(true);
  }

  cancelar(id: string, dono: DonoDoLembrete): Promise<boolean> {
    const alvo = this.aberto(id, dono);
    if (!alvo) return Promise.resolve(false);
    alvo.estado = 'CANCELADO';
    return Promise.resolve(true);
  }

  vencidos(): Promise<LembreteVencido[]> {
    return Promise.resolve([]);
  }

  fechar(): Promise<void> {
    return Promise.resolve();
  }

  /**
   * O VINCULO `vendedoras.admin_user_id`, que o repositorio real le dentro do
   * proprio UPDATE. Sem ele nao ha adocao — e nao ha como adotar por engano.
   */
  vinculo = new Map<string, string>();

  /** A ADOCAO: move para o usuario o que esta sob a vendedora VINCULADA a ele. */
  adotar(usuarioId: string): Promise<number> {
    const vendedoraId = this.vinculo.get(usuarioId);
    if (!vendedoraId) return Promise.resolve(0);
    const alvos = this.linhas.filter(
      (l) => l.dono.tipo === 'VENDEDORA' && l.dono.id === vendedoraId,
    );
    for (const l of alvos) l.dono = { tipo: 'USUARIO', id: usuarioId };
    return Promise.resolve(alvos.length);
  }

  /** O dono ENTRA NO FILTRO, como no WHERE do repositorio real. */
  private aberto(id: string, dono: DonoDoLembrete) {
    return this.linhas.find(
      (l) =>
        l.id === id &&
        mesmoDono(l.dono, dono) &&
        (l.estado === 'PENDENTE' || l.estado === 'PERDIDO'),
    );
  }
}

function semDono(
  l: Lembrete & { dono: DonoDoLembrete; canal: CanalDoLembrete },
): Lembrete {
  return { id: l.id, texto: l.texto, quando: l.quando, estado: l.estado };
}

describe('LembretesService', () => {
  let repo: RepoFalso;
  let service: LembretesService;

  beforeEach(() => {
    repo = new RepoFalso();
    service = new LembretesService(repo as never);
  });

  const meus = () => service.handlers(EU, 'ANASTASIA');
  const dela = () => service.handlers(OUTRA_PESSOA, 'ANASTASIA');

  describe('o isolamento', () => {
    beforeEach(async () => {
      await dela().guardarLembrete({
        texto: 'buscar o bolo na Faby',
        quandoIso: DAQUI_A_UMA_HORA,
      });
    });

    it('nao LISTA o lembrete de outra pessoa', async () => {
      const r = await meus().meusLembretes();
      expect(r.linhas).toEqual(['Nenhum lembrete guardado.']);
    });

    it('nao CANCELA o lembrete de outra pessoa, nem por texto', async () => {
      const r = await meus().cancelarLembrete({ qual: 'bolo' });

      expect(r.mensagem).toContain('NÃO FIZ NADA');
      // E o dela continua de pe — nao basta a mensagem estar certa.
      expect(repo.linhas[0].estado).toBe('PENDENTE');
    });

    it('nao REMARCA o lembrete de outra pessoa, nem pela posicao', async () => {
      const antes = repo.linhas[0].quando;
      const r = await meus().remarcarLembrete({
        qual: '1',
        quandoIso: DAQUI_A_DUAS_HORAS,
      });

      expect(r.mensagem).toContain('NÃO FIZ NADA');
      expect(repo.linhas[0].quando).toBe(antes);
    });

    it('o texto de outra pessoa nao aparece nem na lista de "nao achei"', async () => {
      await meus().guardarLembrete({
        texto: 'conferir o deploy',
        quandoIso: DAQUI_A_UMA_HORA,
      });
      const r = await meus().cancelarLembrete({ qual: 'inexistente' });

      expect(r.mensagem).toContain('conferir o deploy');
      expect(r.mensagem).not.toContain('bolo');
    });
  });

  describe('guardar', () => {
    it('guarda e diz quando vai avisar', async () => {
      const r = await meus().guardarLembrete({
        texto: 'passar na Faby',
        quandoIso: DAQUI_A_UMA_HORA,
      });

      expect(r.mensagem).toContain('passar na Faby');
      expect(repo.linhas).toHaveLength(1);
    });

    it('RECUSA horario no passado e nao grava nada', async () => {
      const r = await meus().guardarLembrete({
        texto: 'ja era',
        quandoIso: ONTEM,
      });

      expect(r.mensagem).toContain('NÃO GUARDEI');
      expect(repo.linhas).toHaveLength(0);
    });

    it('recusa texto vazio', async () => {
      const r = await meus().guardarLembrete({
        texto: '   ',
        quandoIso: DAQUI_A_UMA_HORA,
      });

      expect(r.mensagem).toContain('NÃO GUARDEI');
      expect(repo.linhas).toHaveLength(0);
    });

    it('recusa texto acima do teto', async () => {
      const r = await meus().guardarLembrete({
        texto: 'x'.repeat(TETO_TEXTO + 1),
        quandoIso: DAQUI_A_UMA_HORA,
      });

      expect(r.mensagem).toContain(String(TETO_TEXTO));
      expect(repo.linhas).toHaveLength(0);
    });

    it(`recusa o de numero ${TETO_PENDENTES + 1}`, async () => {
      for (let i = 0; i < TETO_PENDENTES; i += 1) {
        await meus().guardarLembrete({
          texto: `lembrete ${i}`,
          quandoIso: DAQUI_A_UMA_HORA,
        });
      }
      const r = await meus().guardarLembrete({
        texto: 'o que sobra',
        quandoIso: DAQUI_A_UMA_HORA,
      });

      expect(r.mensagem).toContain('NÃO GUARDEI');
      expect(repo.linhas).toHaveLength(TETO_PENDENTES);
    });
  });

  describe('achar qual e', () => {
    beforeEach(async () => {
      await meus().guardarLembrete({
        texto: 'ligar para a Faby de manha',
        quandoIso: DAQUI_A_UMA_HORA,
      });
      await meus().guardarLembrete({
        texto: 'buscar o bolo na Faby',
        quandoIso: DAQUI_A_DUAS_HORAS,
      });
    });

    it('acha por trecho do texto', async () => {
      const r = await meus().cancelarLembrete({ qual: 'bolo' });

      expect(r.mensagem).toContain('Cancelado');
      expect(repo.linhas[1].estado).toBe('CANCELADO');
    });

    it('acha pela posicao na lista', async () => {
      const r = await meus().cancelarLembrete({ qual: '1' });

      expect(r.mensagem).toContain('Cancelado');
      expect(repo.linhas[0].estado).toBe('CANCELADO');
    });

    it('acha por ordinal escrito', async () => {
      const r = await meus().cancelarLembrete({ qual: 'segundo' });

      expect(repo.linhas[1].estado).toBe('CANCELADO');
    });

    it('AMBIGUO nao escolhe o primeiro — devolve a lista numerada', async () => {
      const r = await meus().cancelarLembrete({ qual: 'Faby' });

      expect(r.mensagem).toContain('NÃO FIZ NADA');
      expect(r.mensagem).toContain('1.');
      expect(r.mensagem).toContain('2.');
      // NENHUM dos dois foi tocado. E a asserção que importa: a mensagem certa
      // com o cancelamento feito seria pior que a mensagem errada.
      expect(repo.linhas.every((l) => l.estado === 'PENDENTE')).toBe(true);
    });

    it('nao confunde numero DENTRO do texto com posicao', async () => {
      await meus().guardarLembrete({
        texto: 'ligar as 3 da tarde',
        quandoIso: DAQUI_A_DUAS_HORAS,
      });
      const r = await meus().cancelarLembrete({ qual: 'ligar as 3' });

      expect(r.mensagem).toContain('Cancelado');
      expect(repo.linhas[2].estado).toBe('CANCELADO');
    });

    it('acha ignorando acento e caixa', async () => {
      await meus().guardarLembrete({
        texto: 'conferir a MIGRAÇÃO',
        quandoIso: DAQUI_A_DUAS_HORAS,
      });
      const r = await meus().cancelarLembrete({ qual: 'migracao' });

      expect(repo.linhas[2].estado).toBe('CANCELADO');
    });
  });

  describe('remarcar', () => {
    beforeEach(async () => {
      await meus().guardarLembrete({
        texto: 'passar na Faby',
        quandoIso: DAQUI_A_UMA_HORA,
      });
    });

    it('muda a hora e confirma dizendo qual era', async () => {
      const r = await meus().remarcarLembrete({
        qual: 'Faby',
        quandoIso: DAQUI_A_DUAS_HORAS,
      });

      expect(r.mensagem).toContain('Remarcado');
      expect(r.mensagem).toContain('passar na Faby');
      expect(repo.linhas[0].quando.toISOString()).toBe(DAQUI_A_DUAS_HORAS);
    });

    it('RECUSA hora no passado antes mesmo de procurar o lembrete', async () => {
      const antes = repo.linhas[0].quando;
      const r = await meus().remarcarLembrete({
        qual: 'Faby',
        quandoIso: ONTEM,
      });

      expect(r.mensagem).toContain('NÃO REMARQUEI');
      expect(repo.linhas[0].quando).toBe(antes);
    });

    it('um PERDIDO remarcado volta a valer', async () => {
      repo.linhas[0].estado = 'PERDIDO';

      const r = await meus().remarcarLembrete({
        qual: 'Faby',
        quandoIso: DAQUI_A_DUAS_HORAS,
      });

      expect(r.mensagem).toContain('Remarcado');
      expect(repo.linhas[0].estado).toBe('PENDENTE');
    });
  });

  it('o PERDIDO aparece na lista dizendo que nao foi enviado', async () => {
    await meus().guardarLembrete({
      texto: 'passar na Faby',
      quandoIso: DAQUI_A_UMA_HORA,
    });
    repo.linhas[0].estado = 'PERDIDO';

    const r = await meus().meusLembretes();

    expect(r.linhas[0]).toContain('NÃO FOI ENVIADO');
  });

  /**
   * ========================================================================
   * UMA FRASE POR MOTIVO — 08/10/2026.
   *
   * A gestora passou a colar a agenda DO DIA: "08/10 / 16h reunião com os
   * fornecedores / 16:30 provas de catálogo / 18 pegar a Stella". Quando ela
   * manda isso às 17h, o primeiro item já passou.
   *
   * A frase era uma só para os três motivos — ilegível, passado e distante —
   * e dizia "pergunte para quando é". No compromisso que já passou isso vira
   * pergunta sem sentido: **a hora estava escrita ali**. Perguntar o que não
   * se sabe está certo; perguntar o que a pessoa acabou de dizer parece que
   * ninguém leu.
   * ========================================================================
   */
  describe('quando o horário não serve, a frase diz POR QUE', () => {
    const ontem = new Date(Date.now() - 24 * 3_600_000).toISOString();
    const emDoisAnos = new Date(
      Date.now() + 730 * 24 * 3_600_000,
    ).toISOString();

    /* ESTE É O TESTE: é o caso da agenda do dia colada depois da hora. */
    it('passado: diz que já passou e MANDA NÃO perguntar a hora', async () => {
      const r = await meus().guardarLembrete({
        texto: '16h reunião com os fornecedores',
        quandoIso: ontem,
      });

      expect(r.mensagem).toContain('já passou');
      expect(r.mensagem).toMatch(/NÃO pergunte para quando/i);
      // E ensina a salvar o resto da lista, que é o que ela quer.
      expect(r.mensagem).toMatch(/guarde os que ainda não passaram/i);
      expect(repo.linhas).toHaveLength(0);
    });

    it('distante: manda confirmar o ANO, porque é o erro provável', async () => {
      const r = await meus().guardarLembrete({
        texto: 'nova peça de joias chega',
        quandoIso: emDoisAnos,
      });

      expect(r.mensagem).toMatch(/passa de um ano/i);
      expect(r.mensagem).toContain('ANO');
      expect(repo.linhas).toHaveLength(0);
    });

    it('ilegível: aí sim pergunta, porque de fato não se sabe', async () => {
      const r = await meus().guardarLembrete({
        texto: 'qualquer coisa',
        quandoIso: 'depois de amanhã de tarde',
      });

      expect(r.mensagem).toMatch(/não entendi/i);
      expect(r.mensagem).toMatch(/Pergunte para quando/i);
      expect(repo.linhas).toHaveLength(0);
    });

    /** O vizinho tem de se comportar igual — ver o comentário no serviço. */
    it('remarcar para o passado também diz que já passou', async () => {
      await meus().guardarLembrete({
        texto: 'passar na Faby',
        quandoIso: DAQUI_A_UMA_HORA,
      });

      const r = await meus().remarcarLembrete({
        qual: 'Faby',
        quandoIso: ontem,
      });

      expect(r.mensagem).toContain('já passou');
      expect(r.mensagem).toMatch(/NÃO pergunte para quando/i);
    });
  });

  /**
   * O ALCANCE É DE UM ANO, e é o que faz o "28/10 — 10h nova peça chega"
   * funcionar: ela pode mandar hoje um compromisso de qualquer dia do ano.
   */
  it('data bem à frente é guardada, dentro de um ano', async () => {
    const emTresMeses = new Date(
      Date.now() + 90 * 24 * 3_600_000,
    ).toISOString();

    const r = await meus().guardarLembrete({
      texto: '10h nova peça de joias chega',
      quandoIso: emTresMeses,
    });

    expect(r.mensagem).not.toMatch(/NÃO GUARDEI/);
    expect(repo.linhas).toHaveLength(1);
  });
});

/**
 * ============================================================================
 * O DONO PODE SER UMA VENDEDORA — 01/12/2026, migracao 79.
 *
 * Ate aqui o dono era sempre um `admin_users`, e por isso vendedora sem login
 * nao conseguia nem ser dona de uma linha. O que mudou nao foi permissao: foi
 * a chave. E o criterio e A PESSOA, nunca o canal — quem tem login grava sob
 * o login mesmo falando pela Helena.
 * ============================================================================
 */
describe('o dono pode ser uma vendedora', () => {
  let repo: RepoFalso;
  let service: LembretesService;

  beforeEach(() => {
    repo = new RepoFalso();
    service = new LembretesService(repo as never);
  });

  it('guarda sob o dono VENDEDORA, e não sob um usuário', async () => {
    await service.handlers(A_VENDEDORA, 'HELENA').guardarLembrete({
      texto: 'ligar para a Rosangela',
      quandoIso: DAQUI_A_UMA_HORA,
    });

    expect(repo.linhas).toHaveLength(1);
    expect(repo.linhas[0].dono).toEqual({ tipo: 'VENDEDORA', id: 'vend-1' });
  });

  /* O CANAL E GRAVADO, e nao deduzido do dono depois. Para quem acumula os
   * dois papeis as duas perguntas divergem, e e so o canal que diz onde ela
   * estava quando pediu. */
  it('grava o canal por onde ela pediu', async () => {
    await service.handlers(EU, 'HELENA').guardarLembrete({
      texto: 'ligar para a Rosangela',
      quandoIso: DAQUI_A_UMA_HORA,
    });

    expect(repo.linhas[0].canal).toBe('HELENA');
    expect(repo.linhas[0].dono).toEqual({ tipo: 'USUARIO', id: 'usuario-a' });
  });

  /* O TIPO FAZ PARTE DA CHAVE, e não é decoração: sem ele, um id repetido
   * entre as duas tabelas juntaria duas pessoas na mesma lista. */
  it('mesmo id, tipos diferentes: listas diferentes', async () => {
    await service
      .handlers({ tipo: 'USUARIO', id: 'x' }, 'ANASTASIA')
      .guardarLembrete({ texto: 'do usuário', quandoIso: DAQUI_A_UMA_HORA });

    const r = await service
      .handlers({ tipo: 'VENDEDORA', id: 'x' }, 'HELENA')
      .meusLembretes();

    expect(r.linhas).toEqual(['Nenhum lembrete guardado.']);
  });

  /* O teto vale igual para o dono VENDEDORA. Que a MESMA pessoa não tenha
   * dois tetos é outra afirmação, e ela se prova onde o dono é resolvido —
   * no `ProcessarMensagemInternaUseCase`, não aqui: este serviço recebe UM
   * dono pronto e não tem como saber que dois donos são a mesma pessoa. */
  it('o teto vale também quando o dono é uma vendedora', async () => {
    for (let i = 0; i < TETO_PENDENTES; i++) {
      await service.handlers(A_VENDEDORA, 'HELENA').guardarLembrete({
        texto: 'compromisso ' + i,
        quandoIso: DAQUI_A_UMA_HORA,
      });
    }

    const r = await service.handlers(A_VENDEDORA, 'HELENA').guardarLembrete({
      texto: 'mais um',
      quandoIso: DAQUI_A_UMA_HORA,
    });

    expect(r.mensagem).toContain('NÃO GUARDEI');
    expect(r.mensagem).toContain(String(TETO_PENDENTES));
  });

  describe('a adoção, quando a vendedora ganha login depois', () => {
    beforeEach(async () => {
      await service.handlers(A_VENDEDORA, 'HELENA').guardarLembrete({
        texto: 'ligar para a Rosangela',
        quandoIso: DAQUI_A_UMA_HORA,
      });
      repo.vinculo.set('usuario-a', 'vend-1');
    });

    it('move o que estava sob a vendedora para o login dela', async () => {
      expect(await service.adotar('usuario-a')).toBe(1);

      const r = await service.handlers(EU, 'ANASTASIA').meusLembretes();
      expect(r.linhas[0]).toContain('ligar para a Rosangela');
    });

    /* A ADOCAO MUDA O DONO E NAO O CANAL: ela continua recebendo por onde
     * pediu. Era este o defeito que a coluna conserta. */
    it('e a adoção não muda por onde o aviso vai sair', async () => {
      await service.adotar('usuario-a');

      expect(repo.linhas[0].canal).toBe('HELENA');
    });

    it('e some da lista da vendedora, que não é mais a dona', async () => {
      await service.adotar('usuario-a');

      const r = await service.handlers(A_VENDEDORA, 'HELENA').meusLembretes();
      expect(r.linhas).toEqual(['Nenhum lembrete guardado.']);
    });

    /* Foco da revisão 3: duas mensagens da mesma pessoa ao mesmo tempo
     * adotam as duas. A segunda tem de mover zero e não quebrar. */
    it('adotar de novo move zero e não quebra', async () => {
      await service.adotar('usuario-a');
      await expect(service.adotar('usuario-a')).resolves.toBe(0);
    });

    /* SEM VINCULO NAO HA ADOCAO. Era o buraco da primeira versao: ela adotava
     * por COINCIDENCIA DE TELEFONE, e telefone corporativo repetido num
     * `admin_users` de outra pessoa entregava a lista pessoal dela a essa
     * outra pessoa — sem caminho de volta. */
    it('sem vínculo não move nada, mesmo havendo lembretes de vendedora', async () => {
      repo.vinculo.clear();

      expect(await service.adotar('usuario-a')).toBe(0);

      const r = await service.handlers(A_VENDEDORA, 'HELENA').meusLembretes();
      expect(r.linhas[0]).toContain('ligar para a Rosangela');
    });
  });
});
