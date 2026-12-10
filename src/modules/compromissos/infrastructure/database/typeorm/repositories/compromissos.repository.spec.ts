import {
  comQuemDaLinha,
  donoNoWhere,
  estadoAbertoNoWhere,
  nomeDoComQuem,
  VENDEDORA_DO_COMPROMISSO,
} from './compromissos.repository';
import type { CompromissoOrmEntity } from '../entities/compromisso.orm-entity';

/**
 * ===========================================================================
 * O QUE ESTE ARQUIVO PROTEGE, E O QUE ELE NAO ALCANCA.
 *
 * A casa nao tem teste contra banco: toda spec e unitaria. Entao o SQL dos
 * dois chapeus foi provado UMA VEZ contra a base local, em 08/12/2026, com um
 * vinculo temporario numa vendedora inativa (e desfeito logo depois):
 *
 *   perguntando como USUARIO   -> achou as duas linhas
 *   perguntando como VENDEDORA -> achou as duas linhas
 *   a gerente, recortando por `vendedora_id` -> achou as duas
 *
 * O que fica aqui e o que uma edicao futura pode quebrar calada: os QUATRO
 * ramos do `donoNoWhere` (tirar um faria metade da agenda desaparecer de um
 * dos chapeus) e a reconstrucao do COM QUEM, onde mora a decisao do SET NULL.
 * ===========================================================================
 */

const linha = (p: Partial<CompromissoOrmEntity> = {}): CompromissoOrmEntity =>
  ({
    id: 'c1',
    donoId: null,
    vendedoraId: 'v1',
    canal: 'HELENA',
    tipo: 'VISITA',
    quando: new Date('2026-12-09T15:00:00-03:00'),
    clienteId: null,
    leadId: null,
    fornecedorId: null,
    comQuemTexto: null,
    assunto: null,
    lugar: null,
    estado: 'MARCADO',
    notificarEm: null,
    notificadoEm: null,
    cobrarEm: null,
    cobradoEm: null,
    relato: null,
    atendimentoId: null,
    criadoPor: null,
    criadoEm: new Date(),
    atualizadoEm: new Date(),
    ...p,
  }) as CompromissoOrmEntity;

describe('donoNoWhere — a pessoa é uma, os chapéus são dois', () => {
  /* ESTE É O TESTE. Tirar um ramo esconde metade da agenda. */
  it('alcança os dois chapéus nos dois sentidos', () => {
    const sql = donoNoWhere('c');

    expect(sql).toContain('c.admin_user_id = :donoId');
    expect(sql).toContain('c.vendedora_id = :donoId');
    expect(sql).toMatch(/v2\.admin_user_id = :donoId/);
    expect(sql).toMatch(/v3\.id = :donoId/);
  });

  it('o UPDATE não tem alias, e o fragmento acompanha', () => {
    // No Postgres o UPDATE do TypeORM sai sem alias; um fragmento com `c.`
    // ali derruba a consulta em tempo de execução, não de compilação.
    const sql = donoNoWhere('');

    expect(sql).toContain('admin_user_id = :donoId');
    expect(sql).not.toContain('c.');
  });

  it('o parâmetro é um só — nenhum ramo inventa nome novo', () => {
    const nomes = donoNoWhere('c').match(/:[a-zA-Z]+/g) ?? [];

    expect(new Set(nomes)).toEqual(new Set([':donoId']));
  });
});

describe('comQuemDaLinha — o nome sobrevive ao cadastro', () => {
  it('cliente: o id manda, e o nome vem do texto guardado', () => {
    expect(
      comQuemDaLinha(linha({ clienteId: 'cl1', comQuemTexto: 'Rosangela' })),
    ).toEqual({ tipo: 'CLIENTE', id: 'cl1', nome: 'Rosangela' });
  });

  it('fornecedor leva o lugar junto', () => {
    expect(
      comQuemDaLinha(
        linha({ fornecedorId: 'f1', comQuemTexto: 'Safira', lugar: 'Rua X, 10 — Belém' }),
      ),
    ).toEqual({
      tipo: 'FORNECEDOR',
      id: 'f1',
      nome: 'Safira',
      lugar: 'Rua X, 10 — Belém',
    });
  });

  /* ESTE É O TESTE do SET NULL: cadastro que sai não emudece a agenda. */
  it('cadastro removido deixa o id nulo, e o compromisso ainda diz com quem era', () => {
    expect(
      comQuemDaLinha(linha({ fornecedorId: null, comQuemTexto: 'Safira' })),
    ).toEqual({ tipo: 'TEXTO', nome: 'Safira' });
  });

  it('sem id e sem nome é com NINGUÉM — e isso é um caso legítimo, não falta de dado', () => {
    expect(comQuemDaLinha(linha())).toEqual({ tipo: 'NINGUEM' });
  });
});

describe('nomeDoComQuem — o que vai para com_quem_texto', () => {
  it('guarda o nome mesmo quando há id ao lado', () => {
    expect(nomeDoComQuem({ tipo: 'CLIENTE', id: 'cl1', nome: 'Rosangela' })).toBe(
      'Rosangela',
    );
  });

  it('com NINGUÉM não guarda nada', () => {
    expect(nomeDoComQuem({ tipo: 'NINGUEM' })).toBeNull();
  });

  it('nome só de espaços não vira nome', () => {
    expect(nomeDoComQuem({ tipo: 'TEXTO', nome: '   ' })).toBeNull();
  });

  /**
   * A COLUNA E MAIS ESTREITA QUE A ORIGEM, e o excesso tem de morrer AQUI.
   *
   * `com_quem_texto` e `varchar(120)`; `clientes.nome` e `fornecedores.nome`
   * sao `varchar(255)`. O maior nome do banco hoje tem 60 caracteres, entao
   * nada estoura — mas o dia em que um estourar, o Postgres recusa a linha
   * inteira e ela ouve "nao marquei" sem motivo que se possa explicar.
   * Aparar perde o fim de um nome; recusar perde o compromisso.
   */
  it('nome mais longo que a coluna é aparado, não recusado', () => {
    const gigante = 'A'.repeat(200);
    const guardado = nomeDoComQuem({ tipo: 'TEXTO', nome: gigante });

    expect(guardado).toHaveLength(120);
    expect(guardado).toBe('A'.repeat(120));
  });
});

describe('o PERDIDO não sai da agenda', () => {
  /**
   * ========================================================================
   * O QUE A MIGRACAO PROMETE, EM LETRAS: "ele NAO sai da listagem...
   * compromisso que desaparece calado e a falha que isto existe para
   * evitar" (83_compromissos.sql).
   *
   * `PERDIDO` e o compromisso cujo TOQUE nao pode ser entregue — conta
   * desligada, vendedora desvinculada. A visita das 15h continua existindo:
   * o que falhou foi o aviso. Esconde-la faria a vendedora reativada
   * perguntar "o que tenho hoje?" e ouvir que nao tem nada.
   *
   * E o mesmo molde dos lembretes, onde `ABERTOS` e `PENDENTE` + `PERDIDO`.
   * ========================================================================
   */
  it('a listagem e a busca por atendimento alcançam MARCADO e PERDIDO', () => {
    const sql = estadoAbertoNoWhere('c');

    expect(sql).toContain('MARCADO');
    expect(sql).toContain('PERDIDO');
    expect(sql).toContain('c.estado');
  });

  /* E o alias viaja, porque as consultas da equipe usam outro. */
  it('respeita o alias de quem chama', () => {
    expect(estadoAbertoNoWhere('x')).toContain('x.estado');
  });
});

/**
 * ===========================================================================
 * A LEITURA DA GESTAO NAO ALCANCA A AGENDA DE QUEM NAO VENDE — 10/12/2026.
 *
 * Desde hoje quem tem login e nao vende tem agenda. A pergunta que isso abre
 * e se "como esta a agenda das vendedoras?" passou a devolver tambem a agenda
 * da administracao e do marketing. Nao passou, e o que impede e o INNER: o
 * fragmento abaixo e a condicao do join com `vendedoras`, e os dois ramos
 * dele exigem uma linha de `v`. Compromisso cujo `admin_user_id` nao tem
 * vendedora nenhuma nao casa com linha alguma, e por isso nao aparece.
 *
 * DECISAO DELE, 10/12: fica INNER. Trocar por LEFT entregaria a agenda de
 * quem nao vende — inclusive a dele — a qualquer pessoa com `analytics:read`,
 * e nao foi o que ele pediu: a gestao le a agenda DAS VENDEDORAS.
 * ===========================================================================
 */
describe('VENDEDORA_DO_COMPROMISSO — a agenda de quem não vende não é da gestão', () => {
  it('acha o compromisso pelos dois chapéus da vendedora', () => {
    expect(VENDEDORA_DO_COMPROMISSO).toContain('c.vendedora_id = v.id');
    expect(VENDEDORA_DO_COMPROMISSO).toContain(
      'c.admin_user_id = v.admin_user_id',
    );
  });

  /*
   * O TESTE QUE IMPORTA: nenhum ramo da condicao dispensa a linha de
   * vendedora. Se um dia alguem acrescentar um ramo que nao cita `v.` — ou
   * trocar o join por LEFT e mexer aqui — este teste cai, e e de proposito.
   */
  it('não há ramo que alcance um dono sem linha de vendedora', () => {
    const ramos = VENDEDORA_DO_COMPROMISSO.split(' OR ');

    expect(ramos).toHaveLength(2);
    for (const ramo of ramos) expect(ramo).toContain('v.');
  });
});
