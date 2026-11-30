/**
 * O recado da gestao para a equipe — 30/11/2026.
 *
 * ==========================================================================
 * NAO CONFUNDIR COM O LEMBRETE NEM COM O COMBINADO.
 *
 * Combinado vale SEMPRE, em toda conversa. Lembrete toca UMA vez, na hora
 * marcada, e vai atras da PESSOA que pediu. O aviso vai para OUTRAS pessoas —
 * as vendedoras — e por isso e o unico dos tres que precisa de previa e de
 * confirmacao antes de sair.
 * ==========================================================================
 *
 * Ver a migracao 78 para o porque das duas tabelas e do indice unico parcial.
 */

/** RASCUNHO -> ENVIADO | CANCELADO. Ver a migracao 78. */
export type EstadoAviso = 'RASCUNHO' | 'ENVIADO' | 'CANCELADO';

/**
 * PREVISTO -> ENVIADO | SEM_WHATSAPP | FALHOU.
 *
 * `PREVISTO` nasce no preparo: e a previa dizendo para quem vai, gravada. Os
 * outros tres sao resultado real de envio, e e por isso que
 * `fecharDestinatario` nao aceita `PREVISTO` — fechar com ele seria dizer que
 * o envio terminou no estado em que comecou.
 */
export type EstadoDestinatario =
  | 'PREVISTO'
  | 'ENVIADO'
  | 'SEM_WHATSAPP'
  | 'FALHOU';

/** O resultado real de um envio: tudo menos o estado de partida. */
export type ResultadoDestinatario = Exclude<EstadoDestinatario, 'PREVISTO'>;

export interface Aviso {
  id: string;
  codigo: string;
  /** Decifrado pelo transformer. NUNCA vai para log. */
  texto: string;
  estado: EstadoAviso;
  criadoEm: Date;
  enviadoEm: Date | null;
}

export interface Destinatario {
  vendedoraId: string;
  estado: EstadoDestinatario;
  enviadoEm: Date | null;
}

export interface IAvisosRepository {
  /**
   * Grava o rascunho do solicitante com os alvos PREVISTOS.
   *
   * SUBSTITUI o rascunho anterior dele — e o codigo velho morre com ele. E
   * isso que faz "ajusta quantas vezes quiser": nao ha duas previas vivas da
   * mesma pessoa, entao nao ha como mandar a versao que ela abandonou. Quem
   * garante e o indice unico parcial da migracao 78, nao este comentario.
   *
   * E UMA TRANSACAO: sem ela, uma falha no meio deixaria a pessoa sem
   * rascunho nenhum e com o codigo novo ja dito na conversa.
   */
  rascunhar(
    solicitanteId: string,
    texto: string,
    codigo: string,
    alvos: string[],
    /**
     * Quem ja se sabe que NAO tem por onde receber.
     *
     * Nasce como linha ja fechada em `SEM_WHATSAPP`, e nao fora da tabela. E a
     * leitura literal de "PREVISTO nasce no preparo: e a previa gravada" — a
     * previa cita essa vendedora, entao o registro tambem tem de cita-la.
     *
     * Antes de 30/11 ela ficava de fora e desaparecia: o resultado do envio
     * dizia "Enviado para 6" sem ressalva, e a consulta do dia seguinte
     * mostrava seis destinatarias como se nao houvesse setima. O desenho diz o
     * contrario com todas as letras.
     */
    semWhatsapp?: string[],
  ): Promise<Aviso>;

  /**
   * O rascunho vivo daquela pessoa, qualquer que seja o codigo — ou null.
   *
   * ========================================================================
   * EXISTE PARA O PREPARO PODER REAPROVEITAR, e isso nao e otimizacao.
   *
   * A descricao da ferramenta manda preparar sempre antes de enviar. Sem
   * reaproveitar, a confirmacao dela ("pode mandar") gerava um codigo NOVO,
   * que por ser novo nao podia sair — e a conversa travava pedindo
   * confirmacao sem fim. Aconteceu no local em 30/11.
   *
   * Reaproveitar e comparar o TEXTO e os ALVOS: iguais, o rascunho e o
   * codigo continuam os mesmos, porque e a mesma previa que ela ja leu.
   * ========================================================================
   */
  rascunhoDoDono(solicitanteId: string): Promise<Aviso | null>;

  /**
   * O rascunho daquele dono com aquele codigo, ou null.
   *
   * O DONO ENTRA NO WHERE, como no `lembretes.repository.ts`: um codigo que
   * vaze na conversa nao serve na mao de outra pessoa. E so RASCUNHO — nao
   * existe caminho de leitura por codigo de aviso ja ENVIADO, e e assim que o
   * reenvio e impedido pelo estado e nao por um `if`.
   */
  rascunhoPorCodigo(
    solicitanteId: string,
    codigo: string,
  ): Promise<Aviso | null>;

  /**
   * TODAS as destinatarias do aviso, com o estado de cada uma.
   *
   * Nao so as `PREVISTO`: o envio precisa enxergar as que ja nasceram
   * `SEM_WHATSAPP` no preparo para poder dizer que elas nao receberam.
   *
   * A ORDEM E ESTAVEL, MAS E A DA CHAVE (uuid) — nao e a do cadastro. Quem
   * mostra nome para gente ordena por nome, que e a ordem da previa; deixar a
   * ordem da chave vazar para o que a gestao le faria o resultado sair numa
   * ordem e a previa noutra.
   */
  destinatarios(avisoId: string): Promise<Destinatario[]>;

  /**
   * Reivindica o aviso para ESTE envio: RASCUNHO -> ENVIADO, com `enviado_em`.
   *
   * ========================================================================
   * E A TRAVA CONTRA O ENVIO DUPLO, e e o banco que a faz — nao um `if`.
   *
   * `resgatar` le e o envio manda; sem reivindicar no meio, duas mensagens da
   * mesma gestora processadas em paralelo achavam as duas o mesmo RASCUNHO, e
   * as sete vendedoras recebiam o recado DUAS VEZES. Nao ha desfazer.
   *
   * Devolve `false` quando ninguem foi afetado — ou seja, quando outro envio
   * ja levou este aviso. Quem recebe `false` nao manda nada.
   *
   * VEM ANTES DO ENVIO, e nao depois. `enviado_em` marca o instante do
   * despacho; se o processo morrer no meio do laco, as linhas que sobraram em
   * `PREVISTO` dizem exatamente ate onde ele foi.
   * ========================================================================
   */
  reservar(avisoId: string): Promise<boolean>;

  /**
   * RASCUNHO -> CANCELADO. A previa que ninguem confirmou e foi ficando.
   *
   * ========================================================================
   * E PARA ISSO QUE O `CANCELADO` DA MIGRACAO 78 EXISTE, e ate 30/11 ninguem
   * escrevia nele.
   *
   * A previa e artefato da CONVERSA. Quando a conversa expira — duas horas,
   * ver `MemoriaConversaService` — a previa expirou com ela. E deixa-la viva
   * tem consequencia desde que o rascunho entrou no system prompt: ele diria
   * "RECADO JA PREPARADO, esperando a resposta dela" dias depois, e um "pode"
   * solto sobre outro assunto mandaria um recado de semana passada.
   *
   * DESCARTE PREGUICOSO, SEM CRON: quem encontra um rascunho vencido o fecha.
   * Um cron para no maximo um rascunho por pessoa seria maquinario para nada.
   * ========================================================================
   */
  descartarRascunho(avisoId: string): Promise<void>;

  /** Fecha uma destinataria com o resultado real do envio dela. */
  fecharDestinatario(
    avisoId: string,
    vendedoraId: string,
    estado: ResultadoDestinatario,
  ): Promise<void>;

  /**
   * Os avisos ENVIADOS por aquela pessoa, a partir de `desde`, mais recente
   * primeiro.
   *
   * O DONO ENTRA NO WHERE, como em toda leitura desta familia e como na
   * `lembretes`. Sem ele, quem gerencia uma equipe leria o recado da
   * administracao palavra por palavra ("falta 9 mil em vendas") e os nomes de
   * vendedoras fora do recorte dela — justamente o que o `verLoja` existe para
   * barrar nas outras ferramentas.
   *
   * Se um dia a casa quiser que recado seja observabilidade de toda a gestao,
   * isso e uma DECISAO: tirar o dono daqui e escrever o porque. Nao e descuido
   * de quem leu este arquivo.
   */
  enviados(
    solicitanteId: string,
    desde: Date,
    limite: number,
  ): Promise<{ aviso: Aviso; destinatarios: Destinatario[] }[]>;
}
