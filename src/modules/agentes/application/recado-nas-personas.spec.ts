import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
  ANASTASIA_GESTAO_SYSTEM,
  ANASTASIA_SYSTEM,
  HELENA_RECADO_EXTRA,
  RECADO_PARA_AS_VENDEDORAS,
} from './personas';

/**
 * UMA SO PROSA PARA O RECADO — 04/12/2026.
 *
 * ==========================================================================
 * POR QUE ISTO E TESTE.
 *
 * Em 04/12 a gerente de vendas passou a mandar recado pela Helena. O texto
 * que ensina a agente a preparar, mostrar a previa e enviar existia em DUAS
 * copias identicas, coladas dentro das duas personas da Anastasia. Uma
 * terceira copia na Helena seriam tres textos sobre a UNICA acao irreversivel
 * do sistema — e a divergencia entre elas so apareceria quando um recado
 * errado chegasse em dezoito celulares.
 *
 * Entao o corpo e um export, interpolado nos tres lugares. Este teste e o que
 * prova que a extracao nao mudou o prompt da Anastasia: ela continua com o
 * texto INTEIRO, e nao com uma parafrase dele.
 * ==========================================================================
 */
describe('o recado tem uma so prosa', () => {
  it('as duas personas da Anastasia continuam com o texto do recado', () => {
    for (const persona of [ANASTASIA_SYSTEM, ANASTASIA_GESTAO_SYSTEM]) {
      expect(persona).toContain(RECADO_PARA_AS_VENDEDORAS);
      expect(persona).toContain('recado para as vendedoras:');
    }
  });

  it('o bloco da Helena usa o MESMO corpo', () => {
    expect(HELENA_RECADO_EXTRA).toContain(RECADO_PARA_AS_VENDEDORAS);
  });

  it('o corpo compartilhado nao manda procurar a administracao nem outro numero', () => {
    // O bloco e colado nos tres canais: uma frase que mande "falar com a
    // administracao" seria a gerente sendo mandada embora do proprio recado.
    expect(RECADO_PARA_AS_VENDEDORAS).not.toMatch(/outro número/i);
    expect(RECADO_PARA_AS_VENDEDORAS).not.toMatch(/canal da administração/i);
  });

  it('o bloco da Helena diz que "todas" sao as da equipe dela', () => {
    expect(HELENA_RECADO_EXTRA).toMatch(/equipe dela/);
  });

  it('o cabecalho do bloco da equipe nao diz mais que nao promete recado', () => {
    const fonte = readFileSync(resolve(__dirname, 'personas.ts'), 'utf8');
    expect(fonte).not.toContain('nao promete RECADO');
  });
});
