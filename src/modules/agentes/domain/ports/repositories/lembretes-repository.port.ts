/**
 * PENDENTE -> ENVIADO | CANCELADO | PERDIDO.
 *
 * `PERDIDO` e o lembrete que o processo ficou fora do ar tempo demais para
 * entregar. Ele nao some da listagem: lembrete que desaparece calado e
 * exatamente a falha que esta funcionalidade existe para evitar.
 */
export type EstadoLembrete = 'PENDENTE' | 'ENVIADO' | 'CANCELADO' | 'PERDIDO';

/**
 * DE QUEM E O LEMBRETE — migracao 79, 01/12/2026.
 *
 * ==========================================================================
 * O DONO E UMA PESSOA, E NAO UM uuid SOLTO.
 *
 * Ate a 79 o dono era sempre uma linha de `admin_users`, e por isso vendedora
 * sem login de painel nao conseguia nem SER dona: a chave estrangeira a
 * barrava antes de qualquer permissao.
 *
 * O TIPO FAZ PARTE DA CHAVE. Sem ele, dois uuid iguais em tabelas diferentes
 * juntariam duas pessoas na mesma lista — e a lista de lembretes e o lugar
 * onde isso seria pior, porque o conteudo e pessoal.
 *
 * E QUEM RESOLVE O TIPO NAO E O CANAL, E A PESSOA: quem tem login vinculado
 * grava como USUARIO mesmo falando pela Helena. Uma pessoa, uma lista.
 * ==========================================================================
 */
/**
 * POR ONDE A PESSOA PEDIU — migracao 80, 01/12/2026.
 *
 * ==========================================================================
 * NAO SE DEDUZ DO DONO, E A 80 NASCEU DE TENTAR.
 *
 * Ate ela o disparo escolhia o numero pelo tipo do dono: USUARIO saia pela
 * Anastasia, VENDEDORA pela Helena. Para quem acumula os dois papeis o dono e
 * sempre USUARIO — entao o lembrete pedido a HELENA voltava pela Anastasia.
 *
 * Na Nathalia, que tem um numero so, isso era errado de leve. Na Aline Pinho,
 * cujo login esta num telefone DIFERENTE, o aviso chegava no outro aparelho.
 *
 * Sao duas perguntas distintas — "de quem e" e "por onde ela falou" — e elas
 * divergem exatamente no caso em que o disparo precisava acertar.
 * ==========================================================================
 */
export type CanalDoLembrete = 'HELENA' | 'ANASTASIA';

export type DonoDoLembrete =
  | { tipo: 'USUARIO'; id: string }
  | { tipo: 'VENDEDORA'; id: string };

/** Um lembrete do ponto de vista do DONO. Nao carrega o dono: quem le ja e ele. */
export interface Lembrete {
  id: string;
  texto: string;
  quando: Date;
  estado: EstadoLembrete;
}

/** A forma que o CRON ve — a unica que carrega o dono, porque e ela que decide para quem mandar. */
export interface LembreteVencido {
  id: string;
  dono: DonoDoLembrete;
  /** Por onde ela pediu — e por onde o aviso volta. */
  canal: CanalDoLembrete;
  texto: string;
  quando: Date;
}

/**
 * O REPOSITORIO DE LEMBRETES PESSOAIS.
 *
 * ==========================================================================
 * NAO EXISTE CONSULTA SEM DONO, E ESSA E A BARREIRA.
 *
 * Todo metodo de leitura e de escrita da pessoa recebe `donoId`, e ele entra
 * no WHERE — nao num `if` depois. Nao ha `listarTodos`, nao ha `buscarPorId`
 * solto, e nao ha parametro "de quem" em ferramenta nenhuma: o `donoId` chega
 * por closure, do telefone ja reconhecido.
 *
 * E deliberado, e o motivo esta na auditoria de 30/09/2026: quatro achados
 * daquele dia eram a mesma forma de erro — recorte aplicado num caminho e
 * esquecido no vizinho. Um filtro que precisa ser lembrado sera esquecido.
 * Um metodo que nao existe, nao.
 *
 * `vencidos` e a unica excecao, e por isso ela devolve um tipo PROPRIO: ela
 * nao responde "quais sao os de fulano", responde "quais venceram" — e quem a
 * chama e o cron, que nao tem usuario.
 * ==========================================================================
 */
export interface ILembretesRepository {
  /** Guarda um lembrete novo. Devolve o que ficou gravado. */
  guardar(
    dono: DonoDoLembrete,
    texto: string,
    quando: Date,
    canal: CanalDoLembrete,
  ): Promise<Lembrete>;

  /**
   * Os lembretes que ainda importam para o dono: PENDENTE e PERDIDO, do mais
   * proximo para o mais distante.
   *
   * ENVIADO e CANCELADO ficam de fora — a lista e "o que ainda vai acontecer
   * ou falhou", nao um historico. Historico sem ninguem pedir e ruido, e a
   * lista precisa caber numa mensagem de WhatsApp.
   */
  listar(dono: DonoDoLembrete): Promise<Lembrete[]>;

  /** Quantos PENDENTES o dono tem. Serve ao teto — ver `LembretesService`. */
  contarPendentes(dono: DonoDoLembrete): Promise<number>;

  /**
   * Muda a hora. `PERDIDO` remarcado volta a `PENDENTE` — e o caso de "perdi
   * aquele, joga para amanha".
   *
   * `false` quando o id nao e do dono ou ja foi enviado/cancelado, e quem
   * chama usa isso para nao dizer "remarquei" sobre algo que nao remarcou.
   */
  remarcar(id: string, dono: DonoDoLembrete, quando: Date): Promise<boolean>;

  /** Cancela. Mesmo contrato do `remarcar` quanto ao `false`. */
  cancelar(id: string, dono: DonoDoLembrete): Promise<boolean>;

  /**
   * O que venceu, mais atrasado primeiro — a pergunta do cron.
   *
   * A ordem importa: quando o processo volta de uma queda, o lote de 50 tem de
   * comecar pelos que esperam ha mais tempo, senao os mais antigos ficariam
   * para tras a cada rodada e so eles virariam PERDIDO.
   */
  vencidos(agora: Date, limite: number): Promise<LembreteVencido[]>;

  /** Fecha o lembrete num estado terminal. Sem dono: quem chama e o cron. */
  fechar(id: string, estado: 'ENVIADO' | 'PERDIDO'): Promise<void>;

  /**
   * A ADOCAO: move para o usuario os lembretes que estavam sob A VENDEDORA
   * VINCULADA A ELE. Devolve quantos moveu.
   *
   * Acontece quando a vendedora ganha login DEPOIS de ja ter lembretes. Sem
   * isso a lista dela se partiria em duas — metade sob cada chave — e e
   * justamente o que o desenho desta funcionalidade nao admite.
   *
   * ========================================================================
   * SO O USUARIO ENTRA, E O VINCULO E LIDO AQUI DENTRO.
   *
   * A primeira versao recebia os DOIS ids e confiava em quem chamava. Quem
   * chamava deduzia "e a mesma pessoa" de coincidencia de TELEFONE — e
   * telefone corporativo repetido num `admin_users` de outra pessoa entregava
   * a lista pessoal de uma vendedora a essa outra pessoa, sem volta.
   *
   * `vendedoras.admin_user_id` e a AFIRMACAO de que e a mesma pessoa, feita
   * no cadastro. Lendo-a aqui dentro, nao existe chamador capaz de errar.
   * ========================================================================
   *
   * IDEMPOTENTE de proposito: duas mensagens da mesma pessoa processadas em
   * paralelo chamam as duas, e a segunda tem de mover zero sem erro.
   */
  adotar(usuarioId: string): Promise<number>;
}
