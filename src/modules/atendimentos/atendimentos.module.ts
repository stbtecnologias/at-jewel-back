import { AtendimentoPersistenciaModule } from './atendimento-persistencia.module';
import { AgenteEventosModule } from '../agente-eventos/agente-eventos.module';
import { CombinadosModule } from '../agentes/combinados.module';
import { LembretesModule } from '../agentes/lembretes.module';
import { RecadosModule } from '../agentes/recados.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WhatsappGatewayModule } from '../atendimento/whatsapp-gateway.module';
import { ClientesModule } from '../clientes/clientes.module';
import { CompromissosModule } from '../compromissos/compromissos.module';
import { EmpresasModule } from '../empresas/empresas.module';
import { LeadsModule } from '../leads/leads.module';
import { MetasModule } from '../metas/metas.module';
import { ProdutosModule } from '../produtos/produtos.module';
import { CatalogosModule } from '../catalogos/catalogos.module';
import { MovimentacoesModule } from '../movimentacoes/movimentacoes.module';
import { VendasModule } from '../vendas/vendas.module';
import { VendedorasModule } from '../vendedoras/vendedoras.module';
import { AuthModule } from '../auth/auth.module';
import { LlmModule } from '../agentes/llm.module';
import { TranscricaoModule } from '../transcricao/transcricao.module';
import { ConsultarAgendaVendedoraUseCase } from './application/use-cases/consultar-agenda-vendedora.use-case';
import { ConsultarDesempenhoVendedoraUseCase } from './application/use-cases/consultar-desempenho-vendedora.use-case';
import { AgendarContatoVendedoraUseCase } from './application/use-cases/agendar-contato-vendedora.use-case';
import { ConsultarCarteiraVendedoraUseCase } from './application/use-cases/consultar-carteira-vendedora.use-case';
import { FotosDeProdutoService } from './application/fotos-de-produto.service';
import { EstrategiaDeVendasService } from './application/estrategia-de-vendas.service';
import { LeitorDeArquivoService } from './application/leitor-de-arquivo.service';
import { AnalisarArquivoService } from './application/analisar-arquivo.service';
import { ConsultarProdutosVendedoraUseCase } from './application/use-cases/consultar-produtos-vendedora.use-case';
import { DispararPendenciasUseCase } from './application/use-cases/disparar-pendencias.use-case';
import { ProcessarMensagemGestaoUseCase } from './application/use-cases/processar-mensagem-gestao.use-case';
import { ProcessarMensagemInternaUseCase } from './application/use-cases/processar-mensagem-interna.use-case';
import { EncaminharLeadUseCase } from './application/use-cases/encaminhar-lead.use-case';
import { ProcessarFotoCatalogoUseCase } from './application/use-cases/processar-foto-catalogo.use-case';
import { FotosDePecaPeloWhatsappUseCase } from './application/use-cases/fotos-de-peca-pelo-whatsapp.use-case';
import { PromptDeImagemUseCase } from './application/use-cases/prompt-de-imagem.use-case';
import { PromptDeImagemService } from './application/prompt-de-imagem.service';
import { ResolverVendedoraPorNomeUseCase } from './application/use-cases/resolver-vendedora-por-nome.use-case';
import { RotearMensagemInternaUseCase } from './application/use-cases/rotear-mensagem-interna.use-case';
import { ConsultarAuditoriaUseCase } from './application/use-cases/consultar-auditoria.use-case';
import { ConsultarLinhaDoTempoUseCase } from './application/use-cases/consultar-linha-do-tempo.use-case';
import { EquipeModule } from '../equipe/equipe.module';
import { RelatoriosModule } from '../relatorios/relatorios.module';
import { ReabrirAtendimentoUseCase } from './application/use-cases/reabrir-atendimento.use-case';
import { EncerrarPorSilencioUseCase } from './application/use-cases/encerrar-por-silencio.use-case';
import { RegistrarContatoWhatsappUseCase } from './application/use-cases/registrar-contato-whatsapp.use-case';
import { AtendimentosController } from './infrastructure/http/controllers/atendimentos.controller';
import { ProcessarRelatoVendedoraUseCase } from './application/use-cases/processar-relato-vendedora.use-case';
import { FerramentasGestaoService } from './application/ferramentas-gestao.service';
import { FerramentasVendedoraService } from './application/ferramentas-vendedora.service';
import { MemoriaConversaService } from './application/memoria-conversa.service';
import { FilaPorPessoaService } from './application/fila-por-pessoa.service';
import { MemoriaDeGrupoService } from './application/memoria-de-grupo.service';
import { SessaoCatalogoService } from './application/sessao-catalogo.service';
import { RecepcaoService } from './application/recepcao.service';
import { RecepcionarUseCase } from './application/use-cases/recepcionar.use-case';
import { AgendarContatoGestaoUseCase } from './application/use-cases/agendar-contato-gestao.use-case';
import { PendenciasScheduler } from './infrastructure/schedule/pendencias.scheduler';
import {
  ATENDIMENTO_REPOSITORY,
  CONVERSA_WHATSAPP_REPOSITORY,
} from './domain/ports/injection-tokens';
import { AtendimentoInteracaoOrmEntity } from './infrastructure/database/typeorm/entities/atendimento-interacao.orm-entity';
import { AtendimentoOrmEntity } from './infrastructure/database/typeorm/entities/atendimento.orm-entity';
import { ClientePerfilOrmEntity } from '../clientes/infrastructure/database/typeorm/entities/cliente-perfil.orm-entity';
import { AtendimentoRepository } from './infrastructure/database/typeorm/repositories/atendimento.repository';
import { ConversaWhatsappOrmEntity } from './infrastructure/database/typeorm/entities/conversa-whatsapp.orm-entity';
import { ConversaWhatsappRepository } from './infrastructure/database/typeorm/repositories/conversa-whatsapp.repository';
import { METRICAS_ATENDIMENTO_REPOSITORY } from './domain/ports/repositories/metricas-atendimento-repository.port';
import { MetricasAtendimentoRepository } from './infrastructure/database/typeorm/repositories/metricas-atendimento.repository';
import { MetricasDeAtendimentoUseCase } from './application/use-cases/metricas-de-atendimento.use-case';
import { RankingsDeAtendimentoUseCase } from './application/use-cases/rankings-de-atendimento.use-case';
import { WahaAdminModule } from '../atendimento/waha-admin.module';
import { AnalisarTomUseCase } from '../atendimento/application/analisar-tom.use-case';

/**
 * Episodios de atendimento (migracao 35) e a linha do tempo de cada um.
 *
 * Sem controller por enquanto: quem escreve aqui e a tool `avisar_vendedora`
 * da Anastasia, e quem le sera o agendador. A tela vem depois.
 */
@Module({
  imports: [
    WahaAdminModule,
    // ClientePerfilOrmEntity entra so para a Linha do Tempo decifrar o
    // WhatsApp da cliente e levar o ponto ate a conversa. Registrar a
    // entidade AQUI e o que da o repositorio ao `AtendimentoRepository` —
    // sem isto o modulo nem carrega.
    // O repositorio vem daqui, e nao de um provider local: o modulo de LEADS
    // tambem precisa dele desde 23/09 (a triagem abre atendimento), e este
    // modulo importa LeadsModule — provendo nos dois lados existiriam duas
    // instancias da mesma coisa.
    AtendimentoPersistenciaModule,
    TypeOrmModule.forFeature([
      AtendimentoOrmEntity,
      AtendimentoInteracaoOrmEntity,
      ConversaWhatsappOrmEntity,
      ClientePerfilOrmEntity,
    ]),
    // O agendador precisa do nome do cliente, do WhatsApp da vendedora e do
    // gateway de envio. Nenhum destes importa atendimentos — sem ciclo.
    ClientesModule,
    // A AGENDA. O `agendar_contato` delega a ela desde 08/12/2026, para que
    // o contato que a vendedora marca apareca na agenda que a gerente le.
    //
    // Sem ciclo: o `CompromissosModule` nao importa este modulo — ele
    // importa o `AtendimentoPersistenciaModule`, que existe desde 23/09
    // exatamente para isso, e os tres do COM QUEM, nenhum deles chegando
    // aqui.
    CompromissosModule,
    // AS VENDAS DE UMA EMPRESA DO GRUPO — 26/10/2026. So o repositorio, para
    // resolver "SP" no CNPJ que emitiu a venda. EmpresasModule e folha (ORM e
    // Auth), entao nao ha ciclo.
    EmpresasModule,
    // Quem sabe se o telefone do outro lado e de gente da casa — RF29 e RF30.
    EquipeModule,
    // RF36 e RF37 — o molde do relatorio e o montador de arquivo.
    RelatoriosModule,
    // Encaminhar o lead que terminou a triagem para uma vendedora.
    LeadsModule,
    VendedorasModule,
    // Vendas e metas: o que a vendedora consulta sobre si mesma no canal
    // interno. Os dois sao folhas (so TypeORM e Auth), entao nao ha ciclo.
    VendasModule,
    // A venda lida da MOVIMENTACAO — 25/09/2026. Ver
    // `vendas-movimentacao-repository.port.ts`: a tabela `vendas` deixou de
    // ser a fonte, e quem pergunta sobre venda passa a vir daqui.
    MovimentacoesModule,
    MetasModule,
    ProdutosModule,
    // Catalogo: o repositorio e o armazenamento vem de la. A foto chega por
    // este modulo, mas o agregado e do catalogo — nao ha segundo repositorio.
    // CatalogosModule nao importa este, entao nao ha ciclo.
    CatalogosModule,
    WhatsappGatewayModule,
    // So o LLM, nao o AgentesModule inteiro: aquele importa ESTE modulo (a
    // tool avisar_vendedora abre atendimento), e o Nest recusa o ciclo.
    LlmModule,
    // Audio da vendedora vira texto no ProcessarMensagemInterna. Modulo folha,
    // nao importa nada — sem risco de ciclo.
    TranscricaoModule,
    // Reconhecimento do ADM pelo telefone (BuscarAdminPorTelefoneUseCase).
    AuthModule,
    // O registro da consulta restrita da vendedora (RN-01g, 28/09/2026).
    // Modulo folha — so TypeORM e Auth —, entao nao ha ciclo.
    AgenteEventosModule,
    // Os combinados da Anastasia (ANA-16). Modulo folha: so TypeORM. Importar
    // o AgentesModule inteiro fecharia ciclo — ele importa ESTE.
    CombinadosModule,
    // Os lembretes pessoais da gestao (30/09/2026). Folha pelo mesmo motivo
    // dos combinados — importar o AgentesModule inteiro fecharia ciclo.
    LembretesModule,
    // O recado da gestao para a equipe — 30/11/2026. Modulo proprio pela mesma
    // razao do de cima: este arquivo nao pode importar o AgentesModule.
    RecadosModule,
  ],
  providers: [
    {
      provide: CONVERSA_WHATSAPP_REPOSITORY,
      useClass: ConversaWhatsappRepository,
    },
    {
      provide: METRICAS_ATENDIMENTO_REPOSITORY,
      useClass: MetricasAtendimentoRepository,
    },
    MetricasDeAtendimentoUseCase,
    RankingsDeAtendimentoUseCase,
    AnalisarTomUseCase,
    DispararPendenciasUseCase,
    ConsultarAgendaVendedoraUseCase,
    ConsultarDesempenhoVendedoraUseCase,
    FotosDeProdutoService,
    // RF38 — o dossie que vira plano de vendas, 22/10/2026.
    EstrategiaDeVendasService,
    // RF9 — o arquivo que a gestao manda. Os dois andam juntos: o leitor
    // ABRE, a analise LE atras de uma porta sem ferramenta. Ver o cabecalho
    // de `analisar-arquivo.service.ts` para o motivo da separacao.
    LeitorDeArquivoService,
    AnalisarArquivoService,
    ConsultarProdutosVendedoraUseCase,
    ConsultarCarteiraVendedoraUseCase,
    AgendarContatoVendedoraUseCase,
    AgendarContatoGestaoUseCase,
    // Memoria de conversa dos DOIS canais. Singleton do Nest — uma instancia
    // para o processo inteiro, que e onde o Map vive.
    MemoriaConversaService,
    // Uma pessoa de cada vez (04/12/2026) — ver `RotearMensagemInternaUseCase.atender`.
    FilaPorPessoaService,
    MemoriaDeGrupoService,
    FerramentasGestaoService,
    FerramentasVendedoraService,
    PendenciasScheduler,
    ProcessarRelatoVendedoraUseCase,
    ProcessarMensagemInternaUseCase,
    // Memoria curta de "de qual catalogo e essa foto". Singleton, como a
    // MemoriaConversaService — o Map vive no processo.
    SessaoCatalogoService,
    EncaminharLeadUseCase,
    ProcessarFotoCatalogoUseCase,
    // RF33 — a foto que vai para a PECA, e nao para o catalogo. Divide a
    // sessao com o canal do catalogo porque e a mesma conversa; o que muda e
    // o destino da imagem.
    FotosDePecaPeloWhatsappUseCase,
    // 29/10 — a foto que vira PROMPT em ingles para o Marketing. Tambem divide
    // a sessao do catalogo, e pelo mesmo motivo: e a mesma conversa, e o que
    // muda e o destino da imagem.
    PromptDeImagemService,
    PromptDeImagemUseCase,
    ResolverVendedoraPorNomeUseCase,
    ProcessarMensagemGestaoUseCase,
    // A recepcao: o menu do perfil e a memoria do numero digitado depois dele.
    // Singleton pelo mesmo motivo da sessao do catalogo — o Map e do processo.
    RecepcaoService,
    RecepcionarUseCase,
    RotearMensagemInternaUseCase,
    ConsultarAuditoriaUseCase,
    ConsultarLinhaDoTempoUseCase,
    ReabrirAtendimentoUseCase,
    EncerrarPorSilencioUseCase,
    RegistrarContatoWhatsappUseCase,
  ],
  // A leitura de gestao sobre os atendimentos. So JWT: o que sai daqui e o
  // relato da vendedora, e nao ha integracao que precise dele.
  controllers: [AtendimentosController],
  // O controller do webhook interno vive no modulo atendimento (singular).
  // O webhook usa o ROTEADOR, nao os canais direto: e ele que decide se quem
  // escreveu e vendedora, gestao ou ninguem.
  exports: [
    // O MODULO, e nao o token: o Nest nao reexporta provider de outro modulo.
    // Quem importava AtendimentosModule pelo repositorio continua alcancando-o.
    AtendimentoPersistenciaModule,
    // A fila de conversas a ler: o webhook do modulo `atendimento`
    // (singular) enfileira, e o leitor de la consome.
    CONVERSA_WHATSAPP_REPOSITORY,
    METRICAS_ATENDIMENTO_REPOSITORY,
    MetricasDeAtendimentoUseCase,
    RankingsDeAtendimentoUseCase,
    ProcessarMensagemInternaUseCase,
    RotearMensagemInternaUseCase,
    // O webhook do modulo `atendimento` (singular) registra por aqui o que
    // passa no numero corporativo de cada vendedora.
    RegistrarContatoWhatsappUseCase,
    // O painel usa AS MESMAS ferramentas da gestao que o WhatsApp usa. Um
    // lugar so, para as duas portas nao divergirem na primeira correcao.
    FerramentasGestaoService,
    FerramentasVendedoraService,
  ],
})
export class AtendimentosModule {}
