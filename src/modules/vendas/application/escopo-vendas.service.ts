import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { PermissionsService } from '../../auth/application/permissions.service';
import { VENDA_REPOSITORY } from '../domain/ports/injection-tokens';
import type { IVendaRepository } from '../domain/ports/repositories/venda-repository.port';

/**
 * Isolamento de dados por vendedora (RF-USU-02). Decide, a partir do usuario
 * autenticado, QUE VENDAS ele alcanca.
 *
 * ==========================================================================
 * TRES ESTADOS DESDE 28/09/2026, E NAO MAIS DOIS.
 *
 * Ate aqui era binario: ou a pessoa via a loja inteira (`vendas:read_all`), ou
 * via so a propria carteira. O documento de requisitos de 28/09 introduziu o
 * meio — a gerente ve o desempenho DA EQUIPE DELA, e nao o da loja (RF-06 e
 * RF-08).
 *
 *   undefined  -> a loja inteira            (Equipe AT)
 *   [id]       -> a propria carteira        (vendedora)
 *   [a, b, c]  -> as vendedoras da equipe   (gerente)
 *
 * A LISTA SE PROPAGA SOZINHA. Resumo, serie mensal, comparativo e listagem ja
 * recebiam `vendedoraId` como array e filtram com `= ANY($n::uuid[])` — entao
 * o recorte novo nao pediu uma linha de SQL nova. Foi o desenho de 11/09, que
 * trocou o valor unico por lista para o filtro da tela, que pagou por isto.
 * ==========================================================================
 */
@Injectable()
export class EscopoVendasService {
  constructor(
    private readonly permissions: PermissionsService,
    @Inject(VENDA_REPOSITORY)
    private readonly vendaRepo: IVendaRepository,
  ) {}

  /**
   * Retorna o vendedoraId ao qual o usuario esta restrito, ou `undefined`
   * quando ele pode ver a carteira inteira (vendas:read_all). Lanca 403 quando
   * o usuario NAO tem vendas:read_all e tambem nao esta vinculado a uma
   * vendedora — nesse caso nao ha carteira "propria" a exibir.
   */
  async vendedoraIdRestrito(user: {
    sub: string;
    role: string;
  }): Promise<string | undefined> {
    if (await this.permissions.possui(user.role, 'vendas:read_all')) {
      return undefined;
    }
    const vendedoraId = await this.vendaRepo.resolverVendedoraIdPorAdminUser(
      user.sub,
    );
    if (!vendedoraId) {
      throw new ForbiddenException(
        'Usuário não está vinculado a uma vendedora; acesso às vendas negado.',
      );
    }
    return vendedoraId;
  }

  /**
   * O recorte COMPLETO — a forma que os controllers passaram a usar.
   *
   * ========================================================================
   * A ORDEM DAS TRES PERGUNTAS E O QUE DEFINE A REGRA.
   *
   *   1. Tem equipe?           -> so as vendedoras dela
   *   2. Tem `vendas:read_all`? -> a loja inteira
   *   3. senao                  -> a propria carteira (ou 403)
   *
   * A EQUIPE VEM PRIMEIRO, E NAO POR ACASO. A gerente tem `vendas:read_all`
   * (e o que a deixa ver mais de uma vendedora) — se a pergunta da permissao
   * viesse antes, ela cairia em "a loja inteira" e o recorte de equipe nunca
   * seria consultado. Seria exatamente o defeito que este metodo existe para
   * impedir, e sem nada acusando: ela veria numeros maiores e plausiveis.
   *
   * A mesma inversao protege o contrario: uma ADMIN sem equipe continua vendo
   * a loja, porque a primeira pergunta devolve `null` para ela.
   * ========================================================================
   */
  async recorteDeVendas(user: {
    sub: string;
    role: string;
  }): Promise<string[] | undefined> {
    const daEquipe = await this.vendaRepo.vendedorasDaEquipeDoUsuario(user.sub);
    // `[]` — equipe cadastrada e vazia — passa por aqui e vira recorte que nao
    // devolve nada. E o correto: o time dela nao vendeu porque nao tem
    // ninguem. So `null` (sem equipe) segue para a regra antiga.
    if (daEquipe !== null) return daEquipe;

    const restrito = await this.vendedoraIdRestrito(user);
    return restrito === undefined ? undefined : [restrito];
  }

  /**
   * SO a equipe, sem a regra de permissao — para as ferramentas das agentes.
   *
   * ========================================================================
   * POR QUE NAO O `recorteDeVendas` NO WHATSAPP.
   *
   * Aquele responde "que vendas esta pessoa alcanca", e para isso precisa do
   * `vendas:read_all` e do vinculo com uma vendedora — conceitos da TELA de
   * vendas, que lanca 403 para quem nao tem nenhum dos dois.
   *
   * No canal da Anastasia quem entrou ja foi reconhecido pela porta
   * (`agentes:anastasia`), e a pergunta que resta e so uma: de QUEM ela pode
   * falar. Reusar o outro metodo faria uma ADMIN sem vinculo de vendedora
   * levar 403 no meio de uma conversa de WhatsApp — um erro de tela vazando
   * para um canal que nao tem tela.
   *
   * `null` = sem equipe = alcanca todas, que e o comportamento historico.
   * ========================================================================
   */
  async equipeDoUsuario(adminUserId: string): Promise<string[] | null> {
    return this.vendaRepo.vendedorasDaEquipeDoUsuario(adminUserId);
  }

  /**
   * O CUSTO DA PECA VENDIDA — 01/10/2026.
   *
   * ========================================================================
   * MORA AQUI, E NAO NO `EscopoProdutosService`, por dependencia de modulo.
   *
   * A chave e a mesma — `produtos:custo`, criada pela migracao 70 — e a
   * pergunta e a mesma. Mas aquele servico nao e exportado pelo ProdutosModule
   * e o VendasModule nao importa aquele modulo: trazer os dois para um
   * booleano custaria uma aresta nova no grafo por nada.
   *
   * O que NAO podia acontecer era um `if (role === ...)` solto no controller.
   * A decisao continua saindo de um servico de escopo, com a mesma forma dos
   * irmaos e lendo a MESMA chave — no dia em que `produtos:custo` mudar de
   * nome, uma busca pelo nome antigo acha os dois lugares.
   *
   * ========================================================================
   * SEM CHAMADOR DESDE 22/12/2026 — E ISSO NAO E ESQUECIMENTO.
   *
   * O unico chamador era o `GET /vendas/:id`, que serializava a entidade com
   * `toPublic(podeVerCusto)`. A rota passou a devolver um DTO lido da
   * movimentacao, que simplesmente nao tem custo: a protecao virou o SELECT
   * nominal, guardado pelo spec do repositorio.
   *
   * FICA, com os testes. E a resposta da casa para "esta pessoa pode ver
   * custo?", escrita onde o resto do escopo mora e lendo a mesma chave. A
   * proxima rota que carregar custo vai precisar dela, e reescreve-la seria
   * a terceira versao da mesma pergunta — foi assim que o custo vazou duas
   * vezes.
   * ========================================================================
   */
  async podeVerCusto(user: { role: string }): Promise<boolean> {
    return this.permissions.possui(user.role, 'produtos:custo');
  }
}
