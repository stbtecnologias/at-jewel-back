import { randomInt } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AVISOS_REPOSITORY } from '../domain/ports/injection-tokens';
import type {
  Aviso,
  IAvisosRepository,
} from '../domain/ports/repositories/avisos-repository.port';

/**
 * Teto de tamanho do recado — o mesmo `TETO_TEXTO` do lembrete.
 *
 * Nao e limite de banco: a coluna e `text`. E o limite de uma coisa que vai
 * chegar como mensagem de WhatsApp em sete celulares. Acima disso deixa de ser
 * recado e vira comunicado, e comunicado ninguem le no celular.
 */
export const TETO_TEXTO_RECADO = 400;

/**
 * O alfabeto do codigo: A-Z e 2-9, SEM `I`, `O`, `0` e `1`.
 *
 * O codigo e lido numa conversa e redigitado — e `I0` contra `1O` e um envio
 * que nao acontece e ninguem entende por que. A ausencia dessas quatro letras
 * e o que faz o handshake funcionar na pratica.
 */
const ALFABETO_CODIGO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Seis caracteres: curto para redigitar, largo para nao sair por acidente. */
const TAMANHO_CODIGO = 6;

export type ResultadoPreparo =
  | { status: 'OK'; aviso: Aviso; alvos: number }
  | { status: 'VAZIO' }
  | { status: 'LONGO'; teto: number };

/**
 * O RECADO DA GESTAO PARA A EQUIPE — 30/11/2026.
 *
 * ==========================================================================
 * POR QUE O RASCUNHO E TABELA, E NAO MEMORIA.
 *
 * O contraste e o `MemoriaConversaService`: la o que se guarda e "o que
 * estavamos falando", que expira sozinho porque perder isso custa uma
 * repeticao. Aqui o que se guarda e um texto que a gestao JA VIU E APROVOU,
 * esperando a ordem de sair para sete celulares.
 *
 * Em RAM, um deploy no meio da conversa apagaria a previa aprovada e faria o
 * codigo que ela tem na mao deixar de valer sem explicacao nenhuma. Em linha,
 * "ajusta quantas vezes quiser" e um UPDATE, e o indice unico parcial da
 * migracao 78 garante que nao existem duas previas vivas da mesma pessoa.
 * ==========================================================================
 *
 * ==========================================================================
 * ESTE E O CONTRARIO DO `avisar-vendedora`, DE PROPOSITO.
 *
 * La esta escrito: "O texto e FIXO, sem LLM: e aviso, nao conversa. (...) Nao
 * existe caminho de codigo para 'avisa a Beatriz em vez da Maria'." Aqui o
 * texto e LIVRE e vai para a equipe inteira — e uma porta que estava fechada
 * por decisao. O que a mantem honesta:
 *
 *   1. o destino NUNCA vem do texto — sai do cadastro cruzado com a equipe;
 *   2. o envio so acontece com um CODIGO que o preparo devolveu;
 *   3. o que sai e BYTE A BYTE o que foi preparado.
 * ==========================================================================
 */
@Injectable()
export class RecadoDaGestaoService {
  private readonly logger = new Logger(RecadoDaGestaoService.name);

  constructor(
    @Inject(AVISOS_REPOSITORY)
    private readonly repo: IAvisosRepository,
  ) {}

  /**
   * O envelope que a vendedora le.
   *
   * ESTATICO, e e o que evita um ciclo de injecao: o `EnviarRecadoUseCase`
   * monta o mesmo envelope, e se isto fosse metodo de instancia os dois
   * precisariam um do outro.
   *
   * MONTADO AQUI, nao pelo modelo. O recado vai entre aspas e com a origem
   * dita porque sem isso a vendedora recebe uma frase solta da Helena e nao
   * sabe de quem veio. E o texto entra INTACTO — nem `trim` de espaco interno,
   * nem reescrita: a decisao de 27/10 sobre o valor que vai ao cliente vale
   * igual aqui.
   */
  static montarTexto(solicitante: string | null, texto: string): string {
    const origem = solicitante?.trim() ? `da ${solicitante.trim()}` : 'da gestão';
    return `Aviso ${origem}:\n\n"${texto}"`;
  }

  /**
   * Grava a previa e devolve o codigo.
   *
   * Os `alvos` chegam JA RESOLVIDOS por quem chamou — este servico nao decide
   * quem recebe. E o que mantem a promessa de que o destino nao vem do texto.
   */
  async preparar(
    solicitanteId: string,
    texto: string,
    alvos: string[],
  ): Promise<ResultadoPreparo> {
    // SO AS PONTAS. O espaco interno e da gestao: "Falta  9 mil" com dois
    // espacos chega com dois espacos, porque o recado sai byte a byte.
    const limpo = texto.trim();
    if (!limpo) return { status: 'VAZIO' };
    if (limpo.length > TETO_TEXTO_RECADO) {
      return { status: 'LONGO', teto: TETO_TEXTO_RECADO };
    }

    const aviso = await this.repo.rascunhar(
      solicitanteId,
      limpo,
      gerarCodigo(),
      alvos,
    );

    // O TEXTO NAO ENTRA NO LOG. So o id e a contagem — e o bastante para
    // investigar "por que a Fulana nao recebeu".
    this.logger.log(
      `Rascunho de recado ${aviso.id} preparado para ${alvos.length}.`,
    );
    return { status: 'OK', aviso, alvos: alvos.length };
  }

  /**
   * O rascunho daquele dono com aquele codigo, ou null.
   *
   * Normaliza caixa e espaco porque o codigo vem redigitado numa conversa de
   * WhatsApp — " abcdef " e o mesmo codigo que `ABCDEF`. O que NAO se
   * normaliza e o dono: ele entra no WHERE do repositorio.
   */
  resgatar(solicitanteId: string, codigo: string): Promise<Aviso | null> {
    return this.repo.rascunhoPorCodigo(
      solicitanteId,
      codigo.trim().toUpperCase(),
    );
  }
}

/**
 * Seis caracteres sorteados.
 *
 * `randomInt` e nao `Math.random`: nao e segredo, mas um codigo previsivel
 * seria um codigo que o modelo consegue adivinhar — e adivinhar codigo e
 * exatamente o que o handshake existe para impedir.
 */
function gerarCodigo(): string {
  let codigo = '';
  for (let i = 0; i < TAMANHO_CODIGO; i++) {
    codigo += ALFABETO_CODIGO[randomInt(ALFABETO_CODIGO.length)];
  }
  return codigo;
}
