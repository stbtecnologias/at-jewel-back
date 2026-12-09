import type { ComQuem } from './ports/repositories/compromissos-repository.port';

/**
 * ===========================================================================
 * COM QUEM E O COMPROMISSO — 08/12/2026.
 *
 * "Agendar uma visita ao fornecedor X.. entao nao precisa de cadastro" (Lucas).
 * E dessa frase que esta funcao nasce: o compromisso e dela, e o com quem e
 * opcional. Aqui se descobre QUEM e, entre tres cadastros e o texto puro.
 *
 * A ORDEM E UMA DECISAO, nao conveniencia:
 *
 *   1. cliente da CARTEIRA dela — e o caso que ja existia, e o unico que
 *      pendura cobranca no atendimento. Tem de ganhar de todos;
 *   2. lead DELA — "telefonema para o lead talz";
 *   3. fornecedor — da casa inteira, nao dela: fornecedor nao tem carteira;
 *   4. texto livre — "o contador", "a grafica".
 *
 * PARA NA PRIMEIRA QUE ACHA. Procurar nos quatro e juntar devolveria dois
 * vinculos para o mesmo nome, e a escolha cairia em quem chama.
 *
 * NAO ESCOLHE NO EMPATE. Dois achados no mesmo degrau param e devolvem a
 * lista, pela regra que o `agendar-contato-vendedora` segue desde agosto:
 * "agendar no cliente errado e pior do que perguntar".
 *
 * ---------------------------------------------------------------------------
 * O FILTRO DE VALIDO NAO MORA AQUI, e isso e de proposito.
 *
 * Quem monta as `buscas` e que filtra fornecedor inativo e lead fechado. Para
 * esta funcao, o invalido simplesmente NAO EXISTE — e cai no texto livre.
 *
 * Importa porque a RECUSA VAZA: responder "esse fornecedor esta inativo" conta
 * que ele existe. Aqui a resposta e identica a de nome errado, que e o padrao
 * da casa desde a carteira.
 * ---------------------------------------------------------------------------
 * ===========================================================================
 */

export type ResolucaoComQuem =
  | { status: 'RESOLVIDO'; comQuem: ComQuem }
  | { status: 'AMBIGUO'; nomes: string[] };

/**
 * As buscas, injetadas por quem chama.
 *
 * Funcoes, e nao repositorios: assim esta camada nao conhece TypeORM nem o
 * recorte da carteira — quem monta e que fecha o `vendedoraCodigoErp` e o
 * `vendedoraId` por closure, do telefone ja reconhecido.
 */
export interface BuscasParaResolver {
  clientesDaCarteira(nome: string): Promise<{ id: string; nome: string }[]>;
  leadsDela(nome: string): Promise<{ id: string; nome: string }[]>;
  fornecedores(
    nome: string,
  ): Promise<{ id: string; nome: string; lugar: string | null }[]>;
}

/**
 * HA A QUEM PERGUNTAR COMO FOI? — e quem decide a COBRANCA.
 *
 * Cliente, lead e fornecedor tem nome e cadastro: cabe um "como foi a
 * visita na Safira?" quarenta minutos depois. Texto livre ("o contador") e
 * NINGUEM ("feira em Sao Paulo") nao: a pergunta sairia sobre algo que a
 * casa nao sabe nomear, e a resposta nao teria onde ser gravada.
 *
 * MORA AQUI, e nao em quem chama, porque dois lugares perguntavam isto de
 * formas diferentes: o `marcar` listava os tres tipos e o `remarcar`
 * aceitava "qualquer coisa que nao seja NINGUEM". Entao "visita no contador"
 * nascia sem cobranca e GANHAVA uma ao ser adiada — um "como foi?" que a
 * casa havia decidido nao mandar.
 */
export function temComQuemParaCobrar(comQuem: ComQuem): boolean {
  return (
    comQuem.tipo === 'CLIENTE' ||
    comQuem.tipo === 'LEAD' ||
    comQuem.tipo === 'FORNECEDOR'
  );
}

export async function resolverComQuem(
  termo: string | null | undefined,
  buscas: BuscasParaResolver,
): Promise<ResolucaoComQuem> {
  const nome = (termo ?? '').trim();
  if (!nome) return { status: 'RESOLVIDO', comQuem: { tipo: 'NINGUEM' } };

  const clientes = await buscas.clientesDaCarteira(nome);
  if (clientes.length > 1) {
    return { status: 'AMBIGUO', nomes: clientes.map((c) => c.nome) };
  }
  if (clientes.length === 1) {
    return {
      status: 'RESOLVIDO',
      comQuem: { tipo: 'CLIENTE', id: clientes[0].id, nome: clientes[0].nome },
    };
  }

  const leads = await buscas.leadsDela(nome);
  if (leads.length > 1) {
    return { status: 'AMBIGUO', nomes: leads.map((l) => l.nome) };
  }
  if (leads.length === 1) {
    return {
      status: 'RESOLVIDO',
      comQuem: { tipo: 'LEAD', id: leads[0].id, nome: leads[0].nome },
    };
  }

  const fornecedores = await buscas.fornecedores(nome);
  if (fornecedores.length > 1) {
    return { status: 'AMBIGUO', nomes: fornecedores.map((f) => f.nome) };
  }
  if (fornecedores.length === 1) {
    const f = fornecedores[0];
    return {
      status: 'RESOLVIDO',
      comQuem: { tipo: 'FORNECEDOR', id: f.id, nome: f.nome, lugar: f.lugar },
    };
  }

  // O nome APARADO, e nao o cru: ele vai para `com_quem_texto` e dali para a
  // agenda que ela le.
  return { status: 'RESOLVIDO', comQuem: { tipo: 'TEXTO', nome } };
}
