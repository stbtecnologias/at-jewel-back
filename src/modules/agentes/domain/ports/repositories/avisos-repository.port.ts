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
  ): Promise<Aviso>;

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

  /** Os PREVISTOS do aviso, na ordem em que entraram. */
  previstos(avisoId: string): Promise<string[]>;

  /** Fecha uma destinataria com o resultado real do envio dela. */
  fecharDestinatario(
    avisoId: string,
    vendedoraId: string,
    estado: ResultadoDestinatario,
  ): Promise<void>;

  /** RASCUNHO -> ENVIADO, com `enviado_em`. */
  fecharAviso(avisoId: string): Promise<void>;

  /** Os avisos ENVIADOS a partir de `desde`, mais recente primeiro. */
  enviados(
    desde: Date,
    limite: number,
  ): Promise<{ aviso: Aviso; destinatarios: Destinatario[] }[]>;
}
