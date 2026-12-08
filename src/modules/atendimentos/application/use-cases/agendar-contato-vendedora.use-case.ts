import { Inject, Injectable, Logger } from '@nestjs/common';
import { MarcarCompromissoUseCase } from '../../../compromissos/application/marcar-compromisso.use-case';
import { CLIENTE_REPOSITORY } from '../../../clientes/domain/ports/injection-tokens';
import type { IClienteRepository } from '../../../clientes/domain/ports/repositories/cliente-repository.port';
import { motivoDoInstante } from '../../../../shared/tempo/instante';

/** Teto de quanto no futuro um agendamento pode estar. */
const DIAS_MAXIMOS = 180;
/** Quantos homonimos a busca traz antes de desistir e perguntar. */
const MAXIMO_HOMONIMOS = 5;

export type ResultadoAgendamento =
  | { status: 'AGENDADO'; cliente: string; quando: Date }
  | { status: 'CLIENTE_NAO_ENCONTRADO' }
  | { status: 'CLIENTE_AMBIGUO'; nomes: string[] }
  | { status: 'HORARIO_INVALIDO' }
  | { status: 'ATENDIMENTO_DE_OUTRA_PESSOA'; cliente: string }
  /**
   * A AGENDA DELA ESTA NO TETO — 08/12/2026, novo neste caminho.
   *
   * Antes de delegar, esta ferramenta nao tinha teto: a maquina do atendimento
   * nao tem lista para encher. Agora ela grava a linha da agenda, e a agenda
   * tem teto. Precisa de status proprio porque "horario invalido" seria
   * mentira, e cair no `default` do servico faria a agente responder "nao
   * encontrei essa cliente", que e pior do que mentira: manda ela procurar o
   * nome errado.
   */
  | { status: 'TETO_ATINGIDO'; teto: number };

/**
 * A vendedora coloca um contato na PROPRIA agenda.
 *
 * ==========================================================================
 * DESDE 08/12/2026 ESTE CASO DE USO NAO FAZ MAIS A MAQUINA COM AS PROPRIAS
 * MAOS: ele DELEGA ao `MarcarCompromissoUseCase`.
 *
 * O que mudou por dentro: alem do atendimento (lembrete, cobranca, NOTA), que
 * segue igual, agora tambem se grava a LINHA DA AGENDA — e e por ela que a
 * gerente de vendas ve o compromisso. Duas agendas para a mesma pessoa era o
 * defeito a evitar.
 *
 * O que NAO mudou: nada do que esta ferramenta responde. As tres travas abaixo
 * continuam aqui, nesta ordem, e a spec deste arquivo existe para provar isso.
 * ==========================================================================
 *
 * TRES TRAVAS, e todas antes de qualquer escrita:
 *
 * 1. CARTEIRA. O cliente e procurado apenas dentro da carteira dela
 *    (`clientes.vendedora_codigo_erp`). Cliente de fora nao e recusado — ele
 *    nao existe para a consulta. A distincao importa porque a RECUSA vaza:
 *    responder "esse cliente e de outra vendedora" ja conta que ele existe e
 *    que tem dona. Aqui a resposta e identica a de nome errado.
 *
 *    E E POR ISSO QUE A RESOLUCAO E FEITA AQUI, e nao no caso de uso novo:
 *    o resolvedor dele cairia em lead, fornecedor ou texto livre, e esta
 *    ferramenta ganharia alcance que ninguem pediu. O cliente vai resolvido
 *    (`comQuemResolvido`).
 *
 * 2. AMBIGUIDADE. Dois clientes dela com o mesmo nome param o fluxo e devolvem
 *    a lista para ela escolher. Nunca escolhemos por conta propria — agendar no
 *    cliente errado e pior do que perguntar.
 *
 * 3. ATENDIMENTO CONGELADO. Se ja existe episodio aberto e a vendedora dele nao
 *    e ela, nao mexemos. Acontece quando a carteira foi remanejada: o cliente e
 *    dela hoje, mas o atendimento em curso e de quem atendia antes. Reescrever
 *    ali apagaria historico de outra pessoa. Esta trava mora no caso de uso
 *    novo, com o resto da maquina do atendimento; aqui ela so e repassada.
 */
@Injectable()
export class AgendarContatoVendedoraUseCase {
  private readonly logger = new Logger(AgendarContatoVendedoraUseCase.name);

  constructor(
    private readonly marcar: MarcarCompromissoUseCase,
    @Inject(CLIENTE_REPOSITORY)
    private readonly clientes: IClienteRepository,
  ) {}

  async execute(
    vendedoraId: string,
    vendedoraCodigoErp: string | null,
    nomeCliente: string,
    quandoIso: string,
  ): Promise<ResultadoAgendamento> {
    // O horario primeiro, como sempre foi: hora impossivel nao chega a
    // consultar carteira. O motivo NAO viaja daqui — esta ferramenta tem uma
    // frase so, e trocar isso mudaria o que a agente responde.
    if (motivoDoInstante(quandoIso, DIAS_MAXIMOS) !== 'OK') {
      return { status: 'HORARIO_INVALIDO' };
    }

    // Sem codigo do ERP nao ha carteira. Mesma resposta de nome errado: nao
    // damos pista sobre o motivo.
    if (!vendedoraCodigoErp) return { status: 'CLIENTE_NAO_ENCONTRADO' };

    const achados = await this.clientes.buscarNaCarteiraPorNome(
      vendedoraCodigoErp,
      nomeCliente.trim(),
      MAXIMO_HOMONIMOS,
    );

    if (achados.length === 0) return { status: 'CLIENTE_NAO_ENCONTRADO' };
    if (achados.length > 1) {
      return { status: 'CLIENTE_AMBIGUO', nomes: achados.map((c) => c.nome) };
    }

    const cliente = achados[0];
    if (!cliente.id) return { status: 'CLIENTE_NAO_ENCONTRADO' };

    const r = await this.marcar.execute({
      dono: { tipo: 'VENDEDORA', id: vendedoraId },
      canal: 'HELENA',
      vendedoraCodigoErp,
      vendedoraId,
      // TELEFONEMA e o que esta ferramenta sempre marcou: ela nasceu de "me
      // lembra de ligar para a cliente". Visita e reuniao entram pela
      // ferramenta nova, que pergunta o tipo.
      tipo: 'TELEFONEMA',
      quandoIso,
      comQuemResolvido: { tipo: 'CLIENTE', id: cliente.id, nome: cliente.nome },
      quemMarcou: 'VENDEDORA',
    });

    switch (r.status) {
      case 'MARCADO':
        this.logger.log(
          `Contato agendado pela vendedora (compromisso ${r.compromisso.id}).`,
        );
        return {
          status: 'AGENDADO',
          cliente: cliente.nome,
          quando: r.compromisso.quando,
        };

      case 'ATENDIMENTO_DE_OUTRA_PESSOA':
        return { status: 'ATENDIMENTO_DE_OUTRA_PESSOA', cliente: r.cliente };

      case 'TETO_ATINGIDO':
        return { status: 'TETO_ATINGIDO', teto: r.teto };

      case 'HORARIO_INVALIDO':
        // O primeiro portao ja barrou o que nao presta; se chegou aqui, o
        // relogio andou entre as duas conferencias. A frase e a mesma.
        return { status: 'HORARIO_INVALIDO' };

      case 'AMBIGUO':
        // Nao alcancavel: o cliente foi resolvido aqui. Fica explicito para o
        // compilador cobrar o dia em que alguem passar o nome cru.
        return { status: 'CLIENTE_AMBIGUO', nomes: r.nomes };
    }
  }
}
