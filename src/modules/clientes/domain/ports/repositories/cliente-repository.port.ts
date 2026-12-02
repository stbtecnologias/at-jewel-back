import { NivelDeFidelidade } from '../../../../../shared/clientes/fidelidade';
import { Cliente } from '../../entities/cliente.entity';
import { ClientePerfil } from '../../entities/cliente-perfil.entity';
import { TabelaPreco } from '../../entities/enums';

/** Uma linha de resposta sobre a carteira. Sem telefone e sem e-mail. */
export interface ClienteDaCarteira {
  id: string;
  nome: string;
  /** Nula quando o cliente nunca comprou. */
  ultimaCompra: Date | null;
  /** Quantidade de itens no recorte (ou de compras, quando sem categoria). */
  quantidade: number;
  valorTotal: number;
}

/**
 * Uma linha da resposta sobre a epoca. Alem do que a carteira ja devolve,
 * carrega EM QUANTOS ANOS a pessoa comprou naquela janela.
 */
export interface ClienteDaEpoca extends ClienteDaCarteira {
  /** Quantos anos diferentes tiveram compra na janela. Habito x coincidencia. */
  anos: number;
}

/**
 * DE QUEM E A PERGUNTA — e ele e EXPLICITO de proposito.
 *
 * A tentacao era "codigo nulo = a loja inteira". Seria um desastre silencioso:
 * no canal da vendedora o codigo CHEGA NULO quando ela nao tem cadastro no ERP,
 * e aquela vendedora passaria a ver a loja toda sem ninguem ter escrito isso em
 * lugar nenhum.
 *
 * Com o discriminante, "a loja" so acontece quando alguem escreve LOJA.
 *
 * ==========================================================================
 * E DESDE 02/12/2026 ELE RESPONDE **DUAS** PERGUNTAS.
 *
 * Ate aqui ele dizia so QUAIS CLIENTES entram na lista, e o numero era sempre
 * o do cliente inteiro — somando a venda de todas as vendedoras. Isso era
 * decisao de 20/08/2026 ("a pergunta e sobre o comportamento do cliente, e a
 * carteira e o recorte"), e a gestao a revogou para toda pergunta que tem
 * dona: *"ela pode ver o valor e a venda do que ela mesma vendeu; nao pode
 * ver o que o cliente comprou sem ser venda dela"*.
 *
 * Entao o escopo passa a dizer tambem DE QUEM SAO OS NUMEROS. Sao duas
 * perguntas, e elas divergem: 95 clientes da base compraram com mais de uma
 * vendedora, e R$ 437.370,50 do que a Helena contava nao era de quem ouvia.
 *
 * O `vendedoraId` e o **UUID** (`movimentacoes.vendedora_id`), e nao o codigo
 * do ERP: e a coluna que todo numero "do que ela vendeu" ja usa, o
 * `consultar_vendas` inclusive. E e o que faz a soma de uma lista fechar com
 * o que ela ouve quando pergunta quanto vendeu.
 *
 * Os quatro casos sao as quatro celulas da tabela do desenho. Nao ha um
 * quinto, e nao ha valor ausente que signifique alguma coisa.
 * ==========================================================================
 */
export type EscopoDeCliente =
  /** A loja inteira, com o numero do cliente. So a gestao escreve este. */
  | { tipo: 'LOJA' }
  /** Os clientes dela, com o numero do cliente — o total, venha de quem vier. */
  | { tipo: 'CARTEIRA'; vendedoraCodigoErp: string }
  /** Os clientes dela, contando SO a venda dela. */
  | {
      tipo: 'CARTEIRA_POR_MIM';
      vendedoraCodigoErp: string;
      vendedoraId: string;
    }
  /** Quem comprou COM ELA, contando so a venda dela. */
  | { tipo: 'VENDI_EU'; vendedoraId: string };

/**
 * O MESMO discriminante, com o nome que ele sempre devia ter tido: ele nao e
 * da epoca, e de qualquer pergunta sobre cliente. `EscopoDeEpoca` fica como
 * apelido para nao mexer em cinco arquivos num commit que e sobre fidelidade.
 */
export type EscopoDeEpoca = EscopoDeCliente;

/**
 * O ESCOPO DE "QUEM NAO COMPROU" — e `VENDI_EU` NAO CABE AQUI.
 *
 * "Quem nao comprou" nao pode sair de "quem comprou comigo": a lista seria
 * vazia por definicao. A pergunta e sobre uma CARTEIRA — quem e meu e nao
 * aparece —, e o que o canal escolhe e so a medida: `CARTEIRA_POR_MIM` conta
 * a venda dela (Helena), `CARTEIRA` conta a real (gestao).
 *
 * Tirar o caso do tipo e mais barato que uma guarda: nao ha o que testar
 * nem o que esquecer de testar.
 */
export type EscopoDeInatividade = Exclude<EscopoDeCliente, { tipo: 'VENDI_EU' }>;

/** Uma linha da lista de fidelidade. Sem telefone e sem e-mail. */
export interface ClienteFiel {
  id: string;
  nome: string;
  nivel: NivelDeFidelidade;
  /** Compras concluidas. Devolucao NAO desconta aqui — so no valor. */
  compras: number;
  /** Venda menos devolucao. Informa, e nao classifica. */
  valorLiquido: number;
  /** Nula so quando o nivel e "Sem compras". */
  ultimaCompra: Date | null;
  /** O nome da vendedora da carteira, ou nulo quando o cliente nao tem dona. */
  vendedoraNome: string | null;
}

export interface RecorteDeFidelidade {
  /**
   * O nivel pedido. Ausente = todos os niveis, do mais fiel para o menos.
   *
   * Vem VALIDADO por `nivelDaPergunta`, nunca convertido: nivel inventado
   * pelo modelo viraria filtro que nao casa nada, e lista vazia e
   * indistinguivel de "nao ha nenhum".
   */
  nivel?: NivelDeFidelidade;
  /**
   * So quem NAO compra desde esta data — o cliente adormecido.
   *
   * Quem nunca comprou fica de fora por construcao: `ultima_compra` e nula e
   * nula nao e menor que data nenhuma. E o certo — "nao compra desde maio"
   * nao descreve quem nunca comprou.
   */
  semCompraDesde?: Date;
  /** Teto de linhas. Quem chama precisa dizer quantas ficaram de fora. */
  limite: number;
  /**
   * A pagina seguinte. A ordenacao desempata por NOME na implementacao — sem
   * o segundo critério paginar repete e pula, e aqui o empate em "6 compras"
   * e regra, nao exceção.
   */
  deslocamento?: number;
}

export interface PaginaDeFidelidade {
  clientes: ClienteFiel[];
  /** Quantos atendem ao recorte, antes do teto. */
  total: number;
  /**
   * Quantos do recorte NAO tem vendedora na carteira.
   *
   * Existe porque a resposta mentiria por omissao sem ele: medido em 09/10,
   * 19 dos 48 clientes Ouro nao tem `vendedora_codigo_erp` — 40% deles, e
   * metade do valor. Somar "os Ouro de cada vendedora" da 29, e nao 48, e
   * quem le precisa saber que os outros existem e nao tem dona.
   */
  semVendedora: number;
}

export interface FiltroCliente {
  ativo?: boolean;
  tabelaPreco?: TabelaPreco;
  codigoErp?: string;
  vendedoraCodigoErp?: string;
  /** Parte do nome (ILIKE). Combina com os demais filtros em AND. */
  nome?: string;
  /** Teto de linhas. Sem ele a listagem devolve a base inteira. */
  limit?: number;
}

export interface TierCliente {
  tier: string;
  total: number;
}

/**
 * Filtro comum das telas administrativas (periodo + recorte demografico).
 * Definido localmente para NAO acoplar o modulo de clientes ao de analytics;
 * o shape e equivalente ao FiltroAnalitico. Agregado, sem PII.
 */
export interface FiltroDemografico {
  dataInicio?: Date;
  dataFim?: Date;
  /**
   * LISTA, como no `FiltroAnalitico` — "equivalente", diz o comentario acima,
   * e em 10/09/2026 deixou de ser: o `53b5c97` fez sexo e origem virarem lista
   * la e esqueceu aqui. A tela de Clientes manda a lista para as duas rotas, e
   * com dois valores esta zerava Total, Clientes Ouro e Fidelidade.
   */
  sexo?: string[];
  origem?: string[];
  faixaEtaria?: string;
  idadeMin?: number;
  idadeMax?: number;
}

/** Uma linha por cliente e por ano — ver `comprasPorAnoDaCarteira`. */
export interface CompraDeClientePorAno {
  clienteId: string;
  nome: string;
  ano: number;
  /** Pecas compradas no ano, ja abatidas as devolvidas. */
  pecas: number;
  /** Valor das compras do ano, ja abatidas as devolucoes. */
  valor: number;
}

export interface IClienteRepository {
  // Distribuicao de clientes por faixa de fidelidade (nº de compras concluidas).
  distribuicaoTiers(filtro?: FiltroDemografico): Promise<TierCliente[]>;

  /**
   * Cria cliente novo + perfil inicial em uma unica transacao.
   * Usado quando a Anastasia recebe um WhatsApp de numero desconhecido.
   */
  criarComPerfil(cliente: Cliente, perfil: ClientePerfil): Promise<Cliente>;

  /**
   * Cria cliente SEM perfil. Usado quando o cadastro chega por outra via que
   * nao o WhatsApp — tipicamente a integracao do ERP.
   *
   * Nao criar o perfil e proposital: ele nasceria em `TRIAGE_IN_PROGRESS`
   * (NOT NULL com default) e deixaria o cliente pendurado no funil sem nunca
   * ter conversado. O perfil e criado depois, quando houver triagem.
   */
  criar(cliente: Cliente): Promise<Cliente>;

  /**
   * Busca cliente por UUID. `incluirPerfil = true` carrega o `perfil`.
   */
  buscarPorId(id: string, opts?: { incluirPerfil?: boolean }): Promise<Cliente | null>;

  /** Identidade no ERP — chave da sincronizacao. */
  buscarPorIdErp(
    idErp: string,
    opts?: { incluirPerfil?: boolean },
  ): Promise<Cliente | null>;
  buscarPorCodigoErp(codigoErp: string): Promise<Cliente | null>;

  /**
   * O proximo `CL-####` livre, para cliente que nasce no CRM e nao no ERP.
   *
   * Existe pelo mesmo motivo do `VD-####` da vendedora (migracao 55), mas o
   * peso e OUTRO e vale dizer: nenhuma FK aponta para `clientes.codigo_erp` —
   * as dez que entram em `clientes` apontam para o `id`. Aqui o codigo nao
   * liga nada a nada; serve para reconciliar com o ERP, barrar duplicata e ser
   * lido por gente.
   *
   * O prefixo tem hifen de proposito: o ERP escreve codigo de produto como
   * DUAS LETRAS + digitos (BR19048, AN19031, CO20099), entao `CL0001` teria a
   * forma de um codigo dele. Nenhum registro, em nenhuma das nove tabelas com
   * `codigo_erp`, usa duas letras seguidas de hifen — conferido em 23/09/2026.
   */
  proximoCodigoInterno(): Promise<string>;

  /**
   * Busca por parte do nome, sem acento e sem diferenciar maiuscula. Usada
   * pela tool avisar_vendedora da Anastasia, onde o ADM digita o nome como
   * lembra. O limite existe para responder "achei varios" sem varrer a base.
   */
  buscarPorNomeParcial(termo: string, limite: number): Promise<Cliente[]>;

  /**
   * Clientes da carteira de UMA vendedora que estao ha `meses` sem comprar,
   * do mais parado para o menos.
   *
   * A carteira sai de `clientes.vendedora_codigo_erp`. O codigo e parametro
   * obrigatorio da consulta — nao existe versao sem recorte, entao nao existe
   * caminho para a carteira de outra pessoa.
   *
   * Cliente que NUNCA comprou entra na lista, com `ultimaCompra` nula: para
   * quem vai ligar, "nunca comprou" e tao relevante quanto "faz oito meses".
   */
  /**
   * Clientes da carteira de UMA vendedora cujo nome casa com o termo.
   *
   * NAO E `buscarPorNomeParcial` COM FILTRO DEPOIS. O recorte entra no
   * `WHERE`: cliente de fora da carteira nao e recusado, ele nao existe para
   * esta consulta. A diferenca importa porque a RECUSA tambem vaza — dizer
   * "esse cliente e de outra vendedora" ja conta que ele existe e que tem
   * dona. Aqui a resposta e a mesma de nome errado: lista vazia.
   */
  buscarNaCarteiraPorNome(
    vendedoraCodigoErp: string,
    termo: string,
    limite: number,
  ): Promise<Cliente[]>;

  /**
   * Quem nao compra DESDE `desde`.
   *
   * A DATA VEM PRONTA, e nao um numero de meses — 01/10/2026. A vendedora
   * pergunta "ha 45 dias", "desde julho" e "ha 6 meses", e traduzir frase em
   * data e trabalho de quem le a frase. O SQL fica com uma pergunta so.
   */
  inativosDaCarteira(
    escopo: EscopoDeInatividade,
    desde: Date,
    limite: number,
    /**
     * Quantos pular — a pagina 2 em diante.
     *
     * A ORDENACAO TEM DE SER ESTAVEL para isto valer: ver o desempate por
     * nome na implementacao. Com empate solto, paginar repete e pula.
     */
    deslocamento?: number,
  ): Promise<ClienteDaCarteira[]>;

  /**
   * QUANTOS estao parados, sem trazer a lista.
   *
   * Existe para a resposta nao mentir por omissao. Uma carteira de mil
   * clientes devolve dez, e sem o total a frase "estes estao parados" soa
   * completa — quem le vai embora achando que sao dez. Com o numero, a agente
   * pode dizer "dez dos cento e quarenta e tres" e oferecer refinar.
   */
  contarInativosDaCarteira(
    escopo: EscopoDeInatividade,
    desde: Date,
  ): Promise<number>;

  /**
   * Os maiores compradores, opcionalmente de uma categoria de produto
   * ("Anel", "Colar"). Quem entra e quanto conta saem do `escopo`.
   *
   * ========================================================================
   * ATE 02/12/2026 ISTO CONTAVA TODAS AS COMPRAS DO CLIENTE.
   *
   * Era decisao de 20/08/2026 — *"a pergunta e sobre o comportamento do
   * cliente, e a carteira e o recorte"* —, e a gestao a revogou para toda
   * pergunta que tem dona. Com `VENDI_EU` a lista e "quem comprou comigo" e
   * o numero e o que ELA vendeu; com `LOJA` nada mudou.
   * ========================================================================
   */
  maioresCompradoresDaCarteira(
    escopo: EscopoDeCliente,
    opcoes: {
      categoria?: string;
      desde?: Date;
      /** O fim da janela — 27/10/2026, para "2025" caber como ano fechado. */
      ate?: Date;
      limite: number;
    },
  ): Promise<ClienteDaCarteira[]>;

  /** Quantos compraram, no MESMO escopo e no mesmo recorte da lista. */
  contarCompradoresDaCarteira(
    escopo: EscopoDeCliente,
    opcoes: { categoria?: string; desde?: Date; ate?: Date },
  ): Promise<number>;

  /**
   * AS COMPRAS DE CADA CLIENTE, ANO A ANO — 27/10/2026.
   *
   * ====================================================================
   * O PEDIDO, NAS PALAVRAS DE QUEM PEDIU:
   *
   *   "Organizar por cliente, em ordem alfabetica, mostrando a quantidade
   *    de pecas compradas em cada ano, o valor das compras e o total dos
   *    dois anos."
   *
   * Nenhuma consulta nossa quebrava por ano: ou somava a janela inteira
   * (e a soma apaga a comparacao), ou exigia uma pergunta por ano — e ai
   * a segunda tabela escrevia por cima da primeira, e o PDF saia com um
   * ano so.
   *
   * UMA LINHA POR CLIENTE E POR ANO. Quem pivota e quem chama: o SQL
   * agrupa, e o caso de uso monta a tabela com as colunas de cada ano.
   * ====================================================================
   *
   * PECAS E VALOR DESCONTAM DEVOLUCAO: peca devolvida nao foi comprada.
   * A ordem e ALFABETICA, como ela pediu — e nao do maior para o menor,
   * porque aqui se procura um nome, nao um ranking.
   */
  comprasPorAnoDaCarteira(
    vendedoraCodigoErp: string,
    opcoes: { de: Date; ate: Date; limite: number },
  ): Promise<CompraDeClientePorAno[]>;

  /** Quantos clientes da carteira compraram na janela — para o "de N". */
  contarClientesComCompraNaCarteira(
    vendedoraCodigoErp: string,
    opcoes: { de: Date; ate: Date },
  ): Promise<number>;

  /**
   * OS CLIENTES POR NIVEL DE FIDELIDADE — Ouro, Prata, Bronze — 09/10/2026.
   *
   * A mesma regra do cartao "Clientes Ouro" do painel, agora com NOMES e nao
   * so a contagem: e o pedido da gestora, e e o mesmo defeito que a Helena
   * tinha ("5 em negociacao, olhe no painel").
   *
   * O nivel sai de `shared/clientes/fidelidade.ts`, que e de onde o SQL do
   * painel tambem sai. Ver la por que fidelidade e recorrencia.
   */
  clientesPorFidelidade(
    escopo: EscopoDeCliente,
    recorte: RecorteDeFidelidade,
  ): Promise<PaginaDeFidelidade>;

  /**
   * QUEM COMPRA NAQUELA EPOCA — 01/10/2026.
   *
   * Recebe uma JANELA POR ANO (dezembro de 2023, de 2024, de 2025...) e soma
   * todas. E por isso que mes e data comemorativa chegam aqui iguais: quem
   * monta as janelas sabe qual pergunta foi feita; esta consulta nao precisa
   * saber.
   *
   * Devolve tambem EM QUANTOS ANOS DIFERENTES a pessoa comprou, que e o que
   * separa habito de coincidencia — tres compras em tres dezembros nao e a
   * mesma coisa que tres no mesmo dezembro.
   */
  compradoresPorEpoca(
    escopo: EscopoDeEpoca,
    janelas: { de: Date; ate: Date }[],
    limite: number,
  ): Promise<{ clientes: ClienteDaEpoca[]; total: number }>;
  buscarPorTelefone1Hash(hash: string): Promise<Cliente | null>;

  /**
   * TODOS os clientes com aquele telefone — RF41, 20/10/2026.
   *
   * ========================================================================
   * EXISTE PORQUE `buscarPorTelefone1Hash` NAO SERVE PARA DECIDIR DE QUEM E
   * UMA MENSAGEM — e o aviso dela mesma diz isso: desde a migracao 36 a
   * coluna nao e unica, e ela devolve o MAIS ANTIGO so para ser
   * deterministica.
   *
   * Medido na copia de producao em 20/10: dos 774 clientes com telefone, 728
   * tem numero exclusivo — mas 19 numeros servem a mais de um cliente, e um
   * deles serve a OITO. Nenhum e lixo de cadastro: conferidos um a um, todos
   * tem aparencia de numero real (mae e filha, fixo da empresa).
   *
   * Com a LISTA, quem reconhece pode tratar N > 1 como AMBIGUIDADE em vez de
   * escolher o mais antigo e atribuir a conversa a pessoa errada.
   * ========================================================================
   *
   * Do mais antigo para o mais novo, como a busca unitaria.
   */
  listarPorTelefone1Hash(hash: string): Promise<Cliente[]>;

  /**
   * QUAIS CLIENTES TEM UM DESTES TELEFONES — RF30, 20/10/2026.
   *
   * ========================================================================
   * EXISTE PARA A TIMELINE SABER QUEM E GENTE DA CASA.
   *
   * Gente de dentro aparece na timeline porque TEM FICHA DE CLIENTE: medido
   * em 20/10, 6 clientes sao da casa, e e por eles que 53 dos 96 RELATOs
   * entram como se fossem feedback de cliente.
   *
   * Devolve o `telefone_1_hash` junto porque quem perguntou sabe de qual
   * pessoa cada hash e — e e assim que o RELATO ganha o rotulo certo
   * (vendedora, admin, gerente) sem uma segunda consulta.
   * ========================================================================
   *
   * Uma consulta so, com `= ANY`. Lista vazia devolve lista vazia.
   */
  idsComTelefoneEm(
    hashes: string[],
  ): Promise<{ id: string; telefone1Hash: string }[]>;

  buscarPorEmailHash(hash: string): Promise<Cliente | null>;

  /**
   * Lista clientes com filtros. Listagem NAO carrega perfil — quem precisar
   * usa buscarPorId com `incluirPerfil` true.
   */
  listar(filtros: FiltroCliente): Promise<Cliente[]>;
  /**
   * O `codigo_erp` da vendedora vinculada a esta conta de painel, ou `null`.
   *
   * E o CODIGO, e nao o id, porque o cliente aponta para a vendedora por
   * `vendedora_codigo_erp` — o vinculo veio do ERP assim, e traduzir aqui
   * exigiria um join a mais em toda consulta so para desfazer no fim.
   */
  resolverVendedoraCodigoErpPorAdminUser(
    adminUserId: string,
  ): Promise<string | null>;

  atualizar(cliente: Cliente): Promise<Cliente>;

  /**
   * Move o cliente para a carteira de outra vendedora.
   *
   * UPDATE CIRURGICO de uma coluna so, e nao `atualizar(cliente)`, de
   * proposito: a entidade e imutavel e reescreve-la faria a camada de
   * infraestrutura RECIFRAR telefone e e-mail a cada transferencia. Ciframento
   * com IV novo a cada gravacao muda os bytes sem mudar o dado — e um jeito
   * silencioso de sujar o historico e desperdicar escrita.
   *
   * `null` desvincula (cliente sem carteira).
   */
  transferirCarteira(clienteId: string, vendedoraCodigoErp: string | null): Promise<void>;

  /**
   * ATRIBUI A VENDEDORA **SO SE O CLIENTE NAO TIVER NENHUMA** — 09/10/2026.
   *
   * ========================================================================
   * A CONDICAO MORA NO `WHERE`, E NAO NUM `if` ANTES DA ESCRITA.
   *
   * Decisao do Lucas: a Anastasia PREENCHE o que esta em branco e NAO tira
   * cliente de ninguem. Ler o dono, decidir em TypeScript e so entao gravar
   * deixaria uma janela entre a leitura e a escrita — e nessa janela a
   * sincronizacao do ERP, que mexe nos clientes com frequencia (1.082 dos
   * 1.096 ja foram atualizados depois de criados), pode preencher a coluna.
   * O `UPDATE` sairia por cima de uma dona que passou a existir.
   *
   * Com a condicao no `WHERE`, "so se estiver vazia" e uma propriedade da
   * ESCRITA, e nao uma intencao de quem chamou.
   * ========================================================================
   *
   * Devolve `false` quando nao gravou — cliente inexistente ou ja com dona —,
   * e quem chama precisa dizer qual dos dois foi.
   */
  atribuirVendedoraSeSemDona(
    clienteId: string,
    vendedoraCodigoErp: string,
  ): Promise<boolean>;

  /**
   * Exclusao FISICA. Nao confundir com `ativo = false`, o desligamento suave.
   *
   * `clientes_perfil` cai por CASCADE — some todo o dado da triagem — e as
   * demais referencias (vendas, conversas, agente_eventos, consignacoes) caem
   * para NULL. Nada disso levanta erro nem e reconstruivel depois.
   */
  remover(id: string): Promise<void>;
}
