import { FerramentasVendedoraService } from './ferramentas-vendedora.service';
import { TETO_DE_MARCADOS } from '../../compromissos/application/marcar-compromisso.use-case';

/**
 * ===========================================================================
 * A FRASE DO TETO MANDAVA ELA FAZER O QUE NAO DA — 09/12/2026.
 *
 * "peça que ela conclua ou cancele algum antes de marcar outro".
 *
 * CONCLUIR NAO EXISTE. As ferramentas da agenda sao tres — consultar, marcar,
 * remarcar e cancelar — e nenhuma passa um compromisso para `CONCLUIDO`. O
 * estado existe na tabela e no CHECK, mas quem o grava nao nasceu: a casa
 * decidiu em 08/12 que a vendedora nao presta conta de compromisso, ela
 * relata a VENDA.
 *
 * Entao a frase do teto pedia a ela uma acao que a Helena nao sabe fazer. Ela
 * responderia "concluí o da Safira" e a Helena diria que nao entendeu — com a
 * agenda cheia e nenhum caminho para abrir espaco.
 *
 * O QUE DA: cancelar (tira da agenda) e remarcar (move para outro dia, e e o
 * que ela realmente quer quando o dia encheu).
 * ===========================================================================
 */

function naoParaTudo(nome: string) {
  return new Proxy(
    {},
    {
      get: () => {
        throw new Error(`o teste encostou em ${nome}, e não devia`);
      },
    },
  );
}

/** O `MarcarCompromissoUseCase` e o QUINTO parametro; o teto vem dele. */
function montarComTeto() {
  const deps = Array.from({ length: 16 }, (_, i) =>
    naoParaTudo(`colaborador ${i}`),
  );
  deps[4] = {
    execute: jest
      .fn()
      .mockResolvedValue({ status: 'TETO_ATINGIDO', teto: TETO_DE_MARCADOS }),
  } as never;
  // O DECIMO TERCEIRO e o `CompromissosService`, tocado em toda montagem.
  deps[12] = { handlers: () => ({}) } as never;

  const servico = new FerramentasVendedoraService(
    ...(deps as unknown as ConstructorParameters<
      typeof FerramentasVendedoraService
    >),
  );
  return servico.montar({ vendedoraId: 'vd-1', codigoErp: '007' });
}

describe('a frase do teto da agenda', () => {
  /* ESTE É O TESTE: nada do que a frase manda fazer pode ser impossível. */
  it('não manda concluir, porque concluir não existe', async () => {
    const ferramentas = montarComTeto();

    const r = await ferramentas.agendarContato({
      tipo: 'VISITA',
      quandoIso: '2026-12-10T14:00:00-03:00',
      comQuem: 'Safira',
    });

    expect(r.status).toBe('TETO_ATINGIDO');
    expect(r.mensagem).not.toContain('conclua');
    expect(r.mensagem).toContain('cancele');
    expect(r.mensagem).toContain('remarque');
  });

  it('diz o número do teto, para ela saber que não é defeito', async () => {
    const ferramentas = montarComTeto();

    const r = await ferramentas.agendarContato({
      tipo: 'VISITA',
      quandoIso: '2026-12-10T14:00:00-03:00',
      comQuem: 'a feira',
    });

    expect(r.mensagem).toContain(String(TETO_DE_MARCADOS));
  });
});
