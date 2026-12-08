import {
  MarcarCompromissoUseCase,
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
  };
  const uc = new MarcarCompromissoUseCase(
    repo as never,
    { buscarNaCarteiraPorNome: jest.fn().mockResolvedValue(opcoes.clientes ?? []) } as never,
    { listarPorVendedora: jest.fn().mockResolvedValue(opcoes.leads ?? []) } as never,
    { listar: jest.fn().mockResolvedValue(opcoes.fornecedores ?? []) } as never,
  );
  return { uc, repo, gravados };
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

  /* Review Focus 5 — a colagem de vinte não enche a agenda da equipe. */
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
