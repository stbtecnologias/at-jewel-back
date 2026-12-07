import { MontarMensagensUseCase } from './montar-mensagens.use-case';
import type { Relatorio } from '../domain/relatorio';

/**
 * ==========================================================================
 * A PEÇA QUE VAI COMO FOTO SAI DA LISTA DE TEXTO — 04/12/2026, pedido dele.
 *
 * *"todo produto que for solicitado vai ser dividido assim: produtos sem
 * fotos — aí vem a listagem que vem hoje — e depois a listagem com fotos."*
 *
 * A divisão é UM CAMPO (`foraDaLista`) lido num lugar só: aqui. O PDF e a
 * planilha leem a MESMA tabela e ignoram o campo, porque o arquivo é o
 * registro completo — esconder nele o que virou foto faria o papel mentir.
 *
 * E O QUE NÃO PODE ACONTECER DE JEITO NENHUM: peça que não sai nem como
 * linha nem como foto. É por isso que quem marca é quem BAIXOU a imagem, e
 * não quem tinha URL.
 * ==========================================================================
 */

function tabela(linhas: number, extra: Partial<Relatorio> = {}): Relatorio {
  return {
    titulo: 'Peças — esmeralda',
    posicao: 'Posição em 04/12/2026 14:30',
    colunas: [
      { chave: 'codigo', titulo: 'Código', peso: 1 },
      { chave: 'descricao', titulo: 'Descrição', peso: 3 },
      { chave: 'valor', titulo: 'Valor', peso: 1 },
    ],
    linhas: Array.from({ length: linhas }, (_, i) => ({
      codigo: 'AN' + (i + 1),
      descricao: 'Anel esmeralda ' + (i + 1),
      valor: 'R$ 1.000,00',
    })),
    ...extra,
  };
}

function montar(guardado: Relatorio | null) {
  const ultimo = { pegar: jest.fn().mockReturnValue(guardado) };
  return new MontarMensagensUseCase(ultimo as never);
}

/** As linhas numeradas de dentro das mensagens, na ordem. */
function linhasDe(mensagens: string[]): string[] {
  return mensagens
    .join('\n')
    .split('\n')
    .filter((l) => /^\d+\. /.test(l));
}

describe('a lista de texto pula quem vai como foto', () => {
  /* ESTE É O TESTE. */
  it('28 peças, 12 com foto: a lista de texto tem 16', () => {
    const uc = montar(
      tabela(28, { foraDaLista: Array.from({ length: 12 }, (_, i) => i) }),
    );

    const r = uc.execute('vendedora:v-1');

    expect(r!.linhas).toBe(16);
    expect(linhasDe(r!.mensagens)).toHaveLength(16);
  });

  it('a numeração recomeça em 1 nas linhas que sobraram', () => {
    const uc = montar(tabela(5, { foraDaLista: [0, 1] }));

    const linhas = linhasDe(uc.execute('vendedora:v-1')!.mensagens);

    // AN1 e AN2 foram como imagem; a lista começa em AN3, numerada 1.
    expect(linhas[0]).toContain('1. AN3');
    expect(linhas[1]).toContain('2. AN4');
    expect(linhas[2]).toContain('3. AN5');
  });

  it('o cabeçalho conta o recorte INTEIRO, e não só o que sobrou', () => {
    const uc = montar(tabela(28, { foraDaLista: [0, 1, 2] }));

    // "25 de 28": as 3 que saíram vão como foto logo depois.
    expect(uc.execute('vendedora:v-1')!.mensagens[0]).toContain('25 de 28');
  });

  it('todas com foto: não sai mensagem de lista vazia', () => {
    const uc = montar(tabela(4, { foraDaLista: [0, 1, 2, 3] }));

    expect(uc.execute('vendedora:v-1')).toBeNull();
  });

  it('sem `foraDaLista` nada muda — a lista sai inteira', () => {
    const uc = montar(tabela(9));

    const r = uc.execute('vendedora:v-1');

    expect(r!.linhas).toBe(9);
    expect(linhasDe(r!.mensagens)[8]).toContain('9. AN9');
  });

  it('índice fora da tabela é ignorado, e não desloca a numeração', () => {
    const uc = montar(tabela(3, { foraDaLista: [99, 0] }));

    const linhas = linhasDe(uc.execute('vendedora:v-1')!.mensagens);

    expect(linhas).toHaveLength(2);
    expect(linhas[0]).toContain('1. AN2');
  });
});
