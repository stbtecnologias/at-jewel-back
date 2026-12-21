import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Permissions } from '../../../../auth/infrastructure/http/decorators/permissions.decorator';
import { RequireScopes } from '../../../../auth/infrastructure/http/decorators/scopes.decorator';
import { ApiKeyGuard } from '../../../../auth/infrastructure/http/guards/api-key.guard';
import { JwtAuthGuard } from '../../../../auth/infrastructure/http/guards/jwt-auth.guard';
import { JwtOrApiKeyGuard } from '../../../../auth/infrastructure/http/guards/jwt-or-api-key.guard';
import { PermissionsGuard } from '../../../../auth/infrastructure/http/guards/permissions.guard';
import { ScopesGuard } from '../../../../auth/infrastructure/http/guards/scopes.guard';
import type { JwtPayload } from '../../../../auth/infrastructure/http/strategies/jwt.strategy';
import { mascararTelefone } from '../../../domain/entities/mascara-de-contato';
import { EscopoClientesService } from '../../../application/escopo-clientes.service';
import { AtualizarClienteUseCase } from '../../../application/use-cases/atualizar-cliente.use-case';
import { AtualizarPerfilClienteUseCase } from '../../../application/use-cases/atualizar-perfil-cliente.use-case';
import { BuscarClienteUseCase } from '../../../application/use-cases/buscar-cliente.use-case';
import { BuscarClientePorIdErpUseCase } from '../../../application/use-cases/buscar-cliente-por-id-erp.use-case';
import { BuscarClientePorWhatsappUseCase } from '../../../application/use-cases/buscar-cliente-por-whatsapp.use-case';
import { BuscarHistoricoClienteUseCase } from '../../../application/use-cases/buscar-historico-cliente.use-case';
import { CriarClienteUseCase } from '../../../application/use-cases/criar-cliente.use-case';
import { SincronizarEventosClienteUseCase } from '../../../application/use-cases/sincronizar-eventos-cliente.use-case';
import { ListarEventosClienteUseCase } from '../../../application/use-cases/listar-eventos-cliente.use-case';
import { ApagarEventosClienteUseCase } from '../../../application/use-cases/apagar-eventos-cliente.use-case';
import { SincronizarEventosClienteDto } from '../dto/sincronizar-eventos-cliente.dto';
import { DistribuicaoTiersUseCase } from '../../../application/use-cases/distribuicao-tiers.use-case';
import { ListarClientesUseCase } from '../../../application/use-cases/listar-clientes.use-case';
import { ListarClientesMonitoramentoSlaUseCase } from '../../../application/use-cases/listar-clientes-monitoramento-sla.use-case';
import { RemoverClienteUseCase } from '../../../application/use-cases/remover-cliente.use-case';
import { AtualizarClienteDto } from '../dto/atualizar-cliente.dto';
import { AtualizarPerfilClienteDto } from '../dto/atualizar-perfil-cliente.dto';
import { CriarClienteDto } from '../dto/criar-cliente.dto';
import {
  FiltroClienteDto,
  FiltroListagemClienteDto,
} from '../dto/filtro-cliente.dto';
import { HistoricoClienteQueryDto } from '../dto/historico-cliente.dto';
import { LookupClienteDto } from '../dto/lookup-cliente.dto';
import { MonitoramentoSlaQueryDto } from '../dto/monitoramento-sla.dto';
import type { FiltroDemografico } from '../../../domain/ports/repositories/cliente-repository.port';
import { listaEntrada } from '../../../../../shared/http/query-transforms';

// Estrategia de auth por endpoint:
//  - Endpoints de operacao do agente (lookup, criar, atualizar perfil) =>
//    API Key com scopes especificos (chamados por n8n)
//  - Endpoints de leitura administrativa (listar, buscar) =>
//    JWT + role ADMIN/GERENTE
@Controller('clientes')
export class ClientesController {
  constructor(
    private readonly criar: CriarClienteUseCase,
    private readonly buscar: BuscarClienteUseCase,
    private readonly escopo: EscopoClientesService,
    private readonly buscarPorIdErp: BuscarClientePorIdErpUseCase,
    private readonly buscarPorWhatsapp: BuscarClientePorWhatsappUseCase,
    private readonly listar: ListarClientesUseCase,
    private readonly atualizarPerfil: AtualizarPerfilClienteUseCase,
    private readonly buscarHistorico: BuscarHistoricoClienteUseCase,
    private readonly monitoramentoSla: ListarClientesMonitoramentoSlaUseCase,
    private readonly distribuicaoTiers: DistribuicaoTiersUseCase,
    private readonly atualizarCadastro: AtualizarClienteUseCase,
    private readonly remover: RemoverClienteUseCase,
    private readonly sincronizarEventos: SincronizarEventosClienteUseCase,
    private readonly listarEventos: ListarEventosClienteUseCase,
    private readonly apagarEventos: ApagarEventosClienteUseCase,
  ) {}

  // Distribuicao por faixa de fidelidade (agregado, sem PII). Antes de :id.
  // Aceita o filtro comum das telas administrativas (periodo + sexo/origem/
  // faixa). Periodo filtra por clientes criados no intervalo.
  @Get('tiers')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('clientes:read')
  async tiers(
    @Query('data_inicio') dataInicio?: string,
    @Query('data_fim') dataFim?: string,
    // `?sexo=F&sexo=M` chega como array; `?sexo=F`, como string. O mesmo
    // `listaEntrada` do `/analytics` cobre as duas formas, e a lista por
    // virgula.
    @Query('sexo') sexo?: string | string[],
    @Query('origem') origem?: string | string[],
    @Query('faixa') faixa?: string,
    @Query('idade_min') idadeMin?: string,
    @Query('idade_max') idadeMax?: string,
  ) {
    const filtro: FiltroDemografico = {};
    if (dataInicio && dataFim) {
      const di = new Date(dataInicio);
      const df = new Date(dataFim);
      if (!Number.isNaN(di.getTime()) && !Number.isNaN(df.getTime())) {
        filtro.dataInicio = di;
        filtro.dataFim = df;
      }
    }
    const sexos = listaEntrada(sexo) as string[] | undefined;
    const origens = listaEntrada(origem) as string[] | undefined;
    if (sexos) filtro.sexo = sexos;
    if (origens) filtro.origem = origens;
    if (faixa) filtro.faixaEtaria = faixa;
    if (idadeMin) {
      const min = Number(idadeMin);
      if (Number.isInteger(min) && min >= 0) filtro.idadeMin = min;
    }
    if (idadeMax) {
      const max = Number(idadeMax);
      if (Number.isInteger(max) && max >= 0) filtro.idadeMax = max;
    }
    return this.distribuicaoTiers.execute(
      Object.keys(filtro).length > 0 ? filtro : undefined,
    );
  }

  @Get()
  @UseGuards(JwtOrApiKeyGuard)
  @Permissions('clientes:read')
  @RequireScopes('clientes:read')
  async listarClientes(
    @Query() filtros: FiltroClienteDto,
    @Request() req: { user?: JwtPayload },
  ) {
    const clientes = await this.listar.execute({
      ...filtros,
      ...(await this.recorte(req)),
    });
    const mascarar = await this.mascarar(req);
    return clientes.map((c) => c.toPublic(mascarar));
  }

  /**
   * O recorte por vendedora, no formato do filtro — MEL-23.
   *
   * SO VALE PARA GENTE. Nas rotas com `JwtOrApiKeyGuard`, uma chamada por
   * chave de API nao tem `req.user`: e uma integracao, nao uma pessoa, e ela
   * nao tem carteira. Aplicar o recorte ali quebraria o consumidor sem
   * proteger ninguem — o que limita a chave e o scope dela.
   */
  private async recorte(req: {
    user?: JwtPayload;
  }): Promise<{ vendedoraCodigoErp?: string }> {
    if (!req.user) return {};
    const restrito = await this.escopo.codigoErpRestrito(req.user);
    return restrito ? { vendedoraCodigoErp: restrito } : {};
  }

  /**
   * O contato deste cliente sai mascarado? — RF-10, 28/09/2026.
   *
   * SEM `req.user` E CHAMADA POR API KEY — o integrador, que e a FONTE do
   * cadastro e mandou o telefone para ca. Mascarar o que ele mesmo enviou
   * quebraria a ida e volta sem proteger nada. A chave e emitida e revogada na
   * tela de API Keys, entao a decisao de confiar continua sendo de gente.
   */
  private async mascarar(req: { user?: JwtPayload }): Promise<boolean> {
    if (!req.user) return false;
    const restrito = await this.escopo.codigoErpRestrito(req.user);
    return this.escopo.mascararContato(req.user, restrito);
  }

  /**
   * A LISTAGEM DA TABELA DO PAINEL — reduzida de proposito.
   *
   * Rota propria em vez de um parametro no `GET /clientes`, por duas razoes
   * que andam juntas:
   *
   * 1. O `toPublic()` daquela devolve telefone, e-mail, limite de credito e as
   *    duas observacoes. Uma tabela de 200 linhas nao precisa de nada disso, e
   *    uma tela aberta na loja fica visivel para quem passa.
   * 2. Justamente por causa da PII, aquela rota tem teto de 200 — o que faria
   *    a tabela mentir com 201 clientes. Sem PII, o teto pode subir.
   *
   * SO PAINEL: `JwtAuthGuard`, e nao `JwtOrApiKeyGuard`. Nenhuma integracao
   * precisa disto, e o guard misto aceitaria qualquer chave valida — no ramo
   * da chave ele so confere `@RequireScopes`, que aqui nao existe.
   */
  @Get('listagem')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('clientes:read')
  async listagem(
    @Query() filtros: FiltroListagemClienteDto,
    @Request() req: { user: JwtPayload },
  ) {
    const restrito = await this.escopo.codigoErpRestrito(req.user);
    const mascarar = await this.escopo.mascararContato(req.user, restrito);
    const clientes = await this.listar.execute({
      ...filtros,
      // O recorte GANHA do filtro da tela: sem isto, digitar o código de outra
      // vendedora na query devolveria a carteira dela.
      ...(restrito ? { vendedoraCodigoErp: restrito } : {}),
      limit: filtros.limit ?? 5000,
    });
    return clientes.map((c) => ({
      id: c.id,
      codigoErp: c.codigoErp,
      nome: c.nome,
      nomeFantasia: c.nomeFantasia,
      ativo: c.ativo,
      vendedoraCodigoErp: c.vendedoraCodigoErp,
      // O TELEFONE ENTRA, E DESDE 28/09/2026 ELE PODE VIR MASCARADO.
      //
      // Pedido pelo Lucas em 04/09: quem abre a lista quer ligar. Cabia porque
      // o recorte do MEL-23 ja limitava QUEM ve cada linha — a vendedora ve os
      // telefones da carteira dela, que sao os clientes que ela atende.
      //
      // ================================================================
      // O QUE MUDOU: APARECEU UM PERFIL QUE VE A BASE INTEIRA E NAO E A
      // EQUIPE AT.
      //
      // A gerente tem `clientes:read_all`, entao o recorte nao a limita — e
      // sem mascara ela teria mil telefones de cliente numa tela so. O
      // requisito RF-10 pede o contrario.
      //
      // ESTA ROTA PASSOU BATIDO na primeira volta: eu mascarei o
      // `Cliente.toPublic()`, que serve o `GET /clientes` e os detalhes, e
      // esqueci que a TABELA do painel nao usa nenhum dos dois — ela tem
      // payload proprio, montado aqui. O Lucas viu na tela, com os telefones
      // inteiros, no primeiro teste do C1.
      //
      // A licao, e ela vale para a proxima: um campo sensivel nao se protege
      // no serializador, se protege em TODA porta por onde ele sai.
      // ================================================================
      telefone1: mascarar
        ? mascararTelefone(c.telefone1)
        : c.telefone1,
    }));
  }

  // Throttle estrito (20 req/min/IP): lookup por whatsapp e o endpoint de
  // maior risco de ENUMERACAO (descobrir clientes testando telefones) caso a
  // API key vaze. Limite agressivo abaixo do global (100/min). NOTA: rate
  // limit por IP e mitigacao PARCIAL — a defesa real e scope minimo
  // (clientes:read), expiracao da chave (M-002) e a view reduzida
  // toAgenteContexto (C-001). Esta camada apenas reduz a velocidade de abuso.
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get('lookup')
  @UseGuards(ApiKeyGuard, ScopesGuard)
  @RequireScopes('clientes:read')
  async lookupPorWhatsapp(@Query() query: LookupClienteDto) {
    const cliente = await this.buscarPorWhatsapp.execute(query.whatsapp);
    if (!cliente) {
      throw new NotFoundException('Cliente nao encontrado para esse whatsapp');
    }
    // View REDUZIDA: esta resposta vai para o contexto do LLM externo via
    // n8n. NAO usar toPublic() aqui (vazaria PII/financeiro/notas internas).
    return cliente.toAgenteContexto();
  }

  // Monitoramento de SLA da Sofia (agente gerencial via n8n): lista clientes
  // nos estados de atendimento monitorados, ordenados do mais antigo para o
  // mais recente. Retorno ZERO-PII (so estado + timestamp + codigos de
  // vendedora). A API NAO calcula SLA: a politica e o horario comercial vivem
  // no n8n, que calcula o tempo decorrido a partir de estadoAtualizadoEm.
  // Mesmo scope de leitura do agente (clientes:read). Throttle consistente
  // com os demais endpoints do agente (20 req/min/IP) — endpoint de polling,
  // mitigacao parcial contra abuso caso a API key vaze; a defesa real e o
  // scope minimo e a expiracao da chave.
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get('monitoramento-sla')
  @UseGuards(ApiKeyGuard, ScopesGuard)
  @RequireScopes('clientes:read')
  async listarMonitoramentoSla(@Query() query: MonitoramentoSlaQueryDto) {
    return this.monitoramentoSla.execute({
      estado: query.estado,
      limit: query.limit ?? 200,
    });
  }

  // Busca pela identidade no ERP. Declarada ANTES de @Get(':id') porque o Nest
  // casa as rotas na ordem em que aparecem — depois dele, "iderp" seria lido
  // como um id e cairia no ParseUUIDPipe.
  @Get('iderp/:id')
  @UseGuards(JwtOrApiKeyGuard)
  @Permissions('clientes:read')
  @RequireScopes('clientes:read')
  async buscarPeloIdErp(
    @Param('id') idErp: string,
    @Request() req: { user?: JwtPayload },
  ) {
    const cliente = await this.buscarPorIdErp.execute(idErp);
    await this.exigirNoEscopo(req, cliente.vendedoraCodigoErp);
    return cliente.toPublic(await this.mascarar(req));
  }

  @Get(':id')
  @UseGuards(JwtOrApiKeyGuard)
  @Permissions('clientes:read')
  @RequireScopes('clientes:read')
  async buscarPorId(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: { user?: JwtPayload },
  ) {
    const cliente = await this.buscar.execute(id);
    await this.exigirNoEscopo(req, cliente.vendedoraCodigoErp);
    return cliente.toPublic(await this.mascarar(req));
  }

  /**
   * A checagem das rotas de DETALHE, que buscam pelo id e so depois podem
   * comparar.
   *
   * RESPONDE 404, E NAO 403. Um 403 confirmaria que aquele id existe — e com
   * ele da para varrer a base descobrindo quais clientes pertencem a outras
   * vendedoras, mesmo sem ler nenhum. "Nao encontrado" e a verdade que a
   * pessoa tem direito de saber.
   */
  private async exigirNoEscopo(
    req: { user?: JwtPayload },
    vendedoraCodigoErp: string | null,
  ): Promise<void> {
    if (!req.user) return;
    const restrito = await this.escopo.codigoErpRestrito(req.user);
    if (!this.escopo.podeVer(restrito, vendedoraCodigoErp)) {
      throw new NotFoundException('Cliente não encontrado');
    }
  }

  // Historico de compras do cliente para o dashboard. Apenas dados de venda
  // (sem PII; nome do cliente nao se repete aqui). Leitura administrativa:
  // exige clientes:read (RF-USU-01).
  @Get(':id/historico')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('clientes:read')
  async historico(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: HistoricoClienteQueryDto,
    @Request() req: { user: JwtPayload },
  ) {
    // O histórico é de compras, sem PII — mas dizer QUAIS compras um cliente
    // fez já é dizer que ele existe e é de alguém. Mesmo recorte.
    const cliente = await this.buscar.execute(id);
    await this.exigirNoEscopo(req, cliente.vendedoraCodigoErp);
    return this.buscarHistorico.execute(id, {
      limit: query.limit,
      offset: query.offset,
    });
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtOrApiKeyGuard)
  @Permissions('clientes:write')
  @RequireScopes('clientes:write')
  async criarCliente(
    @Body() dto: CriarClienteDto,
    @Request() req: { user?: JwtPayload },
  ) {
    const cliente = await this.criar.execute({
      idErp: dto.idErpCliente,
      codigoErp: dto.codigoErp,
      nome: dto.nome,
      nomeFantasia: dto.nomeFantasia,
      tipoPessoa: dto.tipoPessoa,
      tabelaPreco: dto.tabelaPreco,
      telefone1: dto.telefone1,
      telefone2: dto.telefone2,
      email: dto.email,
      whatsapp: dto.whatsapp,
      origemContato: dto.origemContato,
      observacaoGeral: dto.observacaoGeral,
      vendedoraCodigoErp: dto.vendedoraCodigoErp,
    });
    return cliente.toPublic(await this.mascarar(req));
  }

  // ========================================================================
  // AS DATAS DO CLIENTE — RF20, destravado em 18/12/2026.
  //
  // Aniversario e casamento, vindos do Safira. ROTA PROPRIA, e nao um campo
  // dentro do POST/PATCH acima — decisao dele em 21/12, e a razao e a forma
  // das rotas: o POST devolve 409 em quem ja existe, e os 1.096 clientes ja
  // existem. Separada, ela aceita a ordem que ele quis — "ele pode enviar
  // primeiro os clientes.. e depois enviar os eventos" — e o que chega fora
  // de ordem APARECE, em 404, em vez de criar cliente pela metade.
  //
  // Molde do PUT /movimentacoes: upsert do agregado, sempre 200, `criada` no
  // corpo. O integrador manda lote e nao le status por item.
  //
  // Declarada ANTES do @Patch(':id') por higiene de rota: 'eventos' e um
  // caminho fixo e nunca deve ser lido como um id.
  // ========================================================================
  @Put('eventos')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtOrApiKeyGuard)
  @Permissions('clientes:write')
  @RequireScopes('clientes:write')
  async sincronizarEventosDoCliente(
    @Body() dto: SincronizarEventosClienteDto,
  ) {
    return this.sincronizarEventos.execute({
      idCliente: dto.idCliente,
      eventos: dto.eventos,
    });
  }

  // ========================================================================
  // LER E APAGAR AS DATAS, COM O VERBO CERTO — 21/12/2026.
  //
  // Ate hoje ler era `PUT` sem o campo `eventos` e apagar era `"eventos": []`.
  // Ele viu o torto montando a mensagem para o integrador: *"pelo PUT nao e o
  // verbo correto para consultar.. nao acha?"* e *"vai ter que mandar vazio so
  // para apagar..???"*. O PUT nao muda — o que entra sao os verbos honestos.
  //
  // NAO HA POST NEM PATCH por evento, e a razao e dele: *"apenas o safira vai
  // colocar esses dados.. entao nao vai ter 2 escritores"*. Rota de escrita
  // por evento criaria dado que o proximo sync apagaria em silencio; corrigir
  // uma data e reenviar o PUT com a lista certa, como no PUT /movimentacoes.
  //
  // SE UM DIA ALGUEM QUE NAO E O ERP cadastrar data pelo painel, ai voltam
  // POST e PATCH — e com eles uma coluna de ORIGEM e um PUT que substitui so
  // as linhas de origem ERP. Isso e migracao, e feature, nao rota.
  //
  // Antes do @Patch(':id') e do @Delete(':id') pela mesma higiene do PUT.
  // ========================================================================
  @Get(':id/eventos')
  @UseGuards(JwtOrApiKeyGuard)
  @Permissions('clientes:read')
  @RequireScopes('clientes:read')
  async listarEventosDoCliente(@Param('id', ParseUUIDPipe) id: string) {
    return this.listarEventos.execute(id);
  }

  // Apaga a colecao: 204 mesmo se ja estiver vazia. E idempotente — a colecao
  // existe e o estado pedido ja e o atual.
  @Delete(':id/eventos')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(JwtOrApiKeyGuard)
  @Permissions('clientes:write')
  @RequireScopes('clientes:write')
  async apagarEventosDoCliente(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.apagarEventos.execute({ idCliente: id });
  }

  // Apaga UMA data. Aqui 404 quando nao ha linha, ao contrario da colecao: um
  // recurso especifico foi nomeado, e num endpoint destrutivo "nao achei"
  // precisa ser dito.
  //
  // PELO NOSSO UUID DA LINHA, que o GET acima devolve — troca pedida por ele:
  // *"mas nao pode apagar pelo o uuid?"*. Mesmo desenho do
  // DELETE /movimentacoes/:id, e pela mesma razao escrita la: obriga um GET
  // antes, entao ninguem apaga de cabeca um id que acha que sabe.
  @Delete(':id/eventos/:eventoId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(JwtOrApiKeyGuard)
  @Permissions('clientes:write')
  @RequireScopes('clientes:write')
  async apagarUmaDataDoCliente(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('eventoId', ParseUUIDPipe) eventoId: string,
  ): Promise<void> {
    await this.apagarEventos.execute({ idCliente: id, eventoId });
  }

  // Atualiza o CADASTRO (tabela `clientes`). Nao confundir com
  // PATCH /:id/perfil, logo abaixo, que mexe em `clientes_perfil` — os dados
  // que a Anastasia coletou. Sao tabelas com donos diferentes, separacao
  // proposital documentada na migracao 03.
  @Patch(':id')
  @UseGuards(JwtOrApiKeyGuard)
  @Permissions('clientes:write')
  @RequireScopes('clientes:write')
  async atualizarCliente(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AtualizarClienteDto,
    @Request() req: { user?: JwtPayload },
  ) {
    const cliente = await this.atualizarCadastro.execute(id, {
      idErp: dto.idErpCliente,
      codigoErp: dto.codigoErp,
      nome: dto.nome,
      nomeFantasia: dto.nomeFantasia,
      tipoPessoa: dto.tipoPessoa,
      tabelaPreco: dto.tabelaPreco,
      telefone1: dto.telefone1,
      telefone2: dto.telefone2,
      email: dto.email,
      ativo: dto.ativo,
      limiteCredito: dto.limiteCredito,
      observacaoGeral: dto.observacaoGeral,
      observacaoCredito: dto.observacaoCredito,
      vendedoraCodigoErp: dto.vendedoraCodigoErp,
    });
    return cliente.toPublic(await this.mascarar(req));
  }

  // Exclusao FISICA. O desligamento do dia a dia e PATCH com `ativo: false`.
  // Aqui `clientes_perfil` cai por CASCADE — some intencao de compra,
  // wishlist, resumo de triagem e notas internas — e vendas/conversas/
  // agente_eventos/consignacoes caem para NULL. Sem erro e sem volta.
  // Efeito util: atende de fato um pedido de exclusao LGPD.
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(JwtOrApiKeyGuard)
  @Permissions('clientes:write')
  @RequireScopes('clientes:write')
  async removerCliente(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.remover.execute(id);
  }

  @Patch(':id/perfil')
  @UseGuards(JwtOrApiKeyGuard)
  @Permissions('clientes:write')
  @RequireScopes('clientes:write')
  async atualizar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AtualizarPerfilClienteDto,
    @Request() req: { user?: JwtPayload },
  ) {
    const cliente = await this.atualizarPerfil.execute(id, {
      estadoConversa: dto.estadoConversa,
      tipoCompra: dto.tipoCompra,
      urgencia: dto.urgencia,
      dataPretendidaCompra: dto.dataPretendidaCompra
        ? new Date(dto.dataPretendidaCompra)
        : dto.dataPretendidaCompra === null
          ? null
          : undefined,
      ticketEstimado: dto.ticketEstimado,
      intencaoCompra: dto.intencaoCompra,
      wishlist: dto.wishlist,
      nivelConhecimento: dto.nivelConhecimento,
      vendedoraSugeridaCodigo: dto.vendedoraSugeridaCodigo,
      vendedoraAprovadaCodigo: dto.vendedoraAprovadaCodigo,
      resumoTriagem: dto.resumoTriagem,
      notasInternas: dto.notasInternas,
      tags: dto.tags,
      scorePerfil: dto.scorePerfil,
      motivacaoCompra: dto.motivacaoCompra,
      primeiroContatoEm: dto.primeiroContatoEm
        ? new Date(dto.primeiroContatoEm)
        : dto.primeiroContatoEm === null
          ? null
          : undefined,
      sexo: dto.sexo,
      faixaEtaria: dto.faixaEtaria,
      idade: dto.idade,
    });
    return cliente.toPublic(await this.mascarar(req));
  }
}
