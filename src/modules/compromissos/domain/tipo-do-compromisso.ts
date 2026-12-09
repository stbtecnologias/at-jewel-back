import type { TipoCompromisso } from './ports/repositories/compromissos-repository.port';

/**
 * =========================================================================
 * O TIPO QUE O MODELO DISSE, VIRANDO O TIPO DA CASA — 08/12/2026.
 *
 * Mora no dominio porque DUAS ferramentas precisam dele: a da vendedora
 * ("agendar_contato") e a da gestao ("agendar_para_vendedora"). Era privado
 * do servico da vendedora, e copiar seria repetir a forma de erro que a
 * auditoria de 30/09 achou quatro vezes — a regra num caminho e esquecida no
 * vizinho, e no dia em que um tipo novo entrar, entraria de um lado so.
 *
 * O QUE NAO CASA VIRA TELEFONEMA, de proposito: o modelo escreve o enum em
 * texto livre, e recusar o compromisso por causa da palavra seria perder o
 * compromisso. Telefonema e o caso de sempre.
 * =========================================================================
 */
export function tipoDoCompromisso(bruto: string): TipoCompromisso {
  const limpo = bruto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .trim();
  const conhecidos: TipoCompromisso[] = [
    'VISITA',
    'TELEFONEMA',
    'REUNIAO',
    'ENTREGA',
    'FEIRA',
  ];
  return conhecidos.find((x) => x === limpo) ?? 'TELEFONEMA';
}

