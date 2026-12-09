import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { VendasModule } from '../vendas/vendas.module';
import { AgenteEventosModule } from '../agente-eventos/agente-eventos.module';
import { LlmModule } from './llm.module';
import { WhatsappGatewayModule } from '../atendimento/whatsapp-gateway.module';
import { AtendimentosModule } from '../atendimentos/atendimentos.module';
import { CompromissosModule } from '../compromissos/compromissos.module';
import { ClientesModule } from '../clientes/clientes.module';
import { DemandasModule } from '../demandas/demandas.module';
import { TranscricaoModule } from '../transcricao/transcricao.module';
import { VendedorasModule } from '../vendedoras/vendedoras.module';
import { AvisarVendedoraUseCase } from './application/use-cases/avisar-vendedora.use-case';
import { AnalisarProdutoUseCase } from './application/use-cases/analisar-produto.use-case';
import { ChatAnastasiaUseCase } from './application/use-cases/chat-anastasia.use-case';
import { ChatElenaUseCase } from './application/use-cases/chat-elena.use-case';
import { GerarRelatorioUseCase } from './application/use-cases/gerar-relatorio.use-case';
import { SalvarConversaUseCase } from './application/use-cases/salvar-conversa.use-case';
import { SugerirComprasFeiraUseCase } from './application/use-cases/sugerir-compras-feira.use-case';
import { ListarPromptsUseCase } from './application/use-cases/listar-prompts.use-case';
import { AtualizarPromptUseCase } from './application/use-cases/atualizar-prompt.use-case';
import {
  AGENTES_DATA_REPOSITORY,
  AGENTE_PROMPTS_REPOSITORY,
  CONVERSA_REPOSITORY,
} from './domain/ports/injection-tokens';
import { AgentesDataRepository } from './infrastructure/database/typeorm/repositories/agentes-data.repository';
import { ConversaOrmEntity } from './infrastructure/database/typeorm/entities/conversa.orm-entity';
import { AgentePromptOrmEntity } from './infrastructure/database/typeorm/entities/agente-prompt.orm-entity';
import { CombinadosModule } from './combinados.module';
import { RecadosModule } from './recados.module';
import { ConversaRepository } from './infrastructure/database/typeorm/repositories/conversa.repository';
import { AgentePromptRepository } from './infrastructure/database/typeorm/repositories/agente-prompt.repository';
import { AgentesController } from './infrastructure/http/controllers/agentes.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([ConversaOrmEntity, AgentePromptOrmEntity]),
    // Os combinados (ANA-16), num modulo proprio para o canal de WhatsApp
    // poder importa-los sem fechar ciclo — ver CombinadosModule.
    CombinadosModule,
    // O recado da gestao, para a Anastasia DO PAINEL. Mesma regra, duas
    // portas — o canal de WhatsApp monta o mesmo servico, pelo mesmo modulo.
    RecadosModule,
    AuthModule,
    // VendasModule e folha (TypeORM + Auth): entra sem risco de ciclo, e traz
    // o repositorio que resolve login -> vendedora.
    VendasModule,
    VendedorasModule,
    // Audio gravado no painel vira texto em POST /agentes/transcrever.
    TranscricaoModule,
    // Reusa o CriarDemandaUseCase na tool registrar_demanda da Anastasia (RF-24).
    DemandasModule,
    // Tool avisar_vendedora: le a carteira do cliente, resolve a vendedora,
    // envia pelo WAHA e registra o evento. O gateway vem do modulo isolado
    // para nao fechar ciclo com o AtendimentoModule, que importa este aqui.
    ClientesModule,
    WhatsappGatewayModule,
    AgenteEventosModule,
    AtendimentosModule,
    // A AGENDA: o `avisar_vendedora` com horario combinado escreve a linha
    // de compromisso, senao o contato fica invisivel na agenda dela e no
    // recorte da gerente. O modulo so importa folhas, entao nao fecha ciclo
    // com este — conferido em 08/12.
    CompromissosModule,
    LlmModule,
  ],
  controllers: [AgentesController],
  providers: [
    ChatAnastasiaUseCase,
    AvisarVendedoraUseCase,
    ChatElenaUseCase,
    GerarRelatorioUseCase,
    SugerirComprasFeiraUseCase,
    AnalisarProdutoUseCase,
    SalvarConversaUseCase,
    ListarPromptsUseCase,
    AtualizarPromptUseCase,
    { provide: CONVERSA_REPOSITORY, useClass: ConversaRepository },
    { provide: AGENTES_DATA_REPOSITORY, useClass: AgentesDataRepository },
    { provide: AGENTE_PROMPTS_REPOSITORY, useClass: AgentePromptRepository },
  ],
  // Exporta o LLM_CLIENT e o repo de prompts para o modulo de atendimento
  // (WhatsApp) reusar o mesmo cliente Anthropic e os overrides de prompt.
  // Reexporta o LlmModule para quem ja importava o AgentesModule por causa do
  // LLM_CLIENT (o modulo atendimento) continuar funcionando sem alteracao.
  exports: [LlmModule, AGENTE_PROMPTS_REPOSITORY],
})
export class AgentesModule {}
