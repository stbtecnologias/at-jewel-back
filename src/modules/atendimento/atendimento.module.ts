import { Module } from '@nestjs/common';
import { AgenteEventosModule } from '../agente-eventos/agente-eventos.module';
import { AgentesModule } from '../agentes/agentes.module';
import { AuthModule } from '../auth/auth.module';
import { AtendimentosModule } from '../atendimentos/atendimentos.module';
import { VendedorasModule } from '../vendedoras/vendedoras.module';
import { WhatsappWebhookController } from './infrastructure/http/controllers/whatsapp-webhook.controller';
import { WhatsappAdminController } from './infrastructure/http/controllers/whatsapp-admin.controller';
import { WahaAuthGuard } from './infrastructure/http/guards/waha-auth.guard';
import { TriagemClient } from './infrastructure/whatsapp/triagem.client';
import { WhatsappGatewayModule } from './whatsapp-gateway.module';
import { ClientesModule } from '../clientes/clientes.module';
import { LeadsModule } from '../leads/leads.module';
import { LerConversaWhatsappUseCase } from './application/ler-conversa-whatsapp.use-case';
import { LeituraConversasScheduler } from './infrastructure/schedule/leitura-conversas.scheduler';
import { WahaAdminModule } from './waha-admin.module';

/**
 * Modulo de atendimento por WhatsApp (Anastasia). Orquestracao no backend
 * (n8n removido em 22/06): recebe o webhook do WAHA, gera a resposta com o LLM
 * (reusa o LLM_CLIENT exportado pelo AgentesModule) e envia de volta via WAHA.
 */
@Module({
  // AtendimentosModule traz o ProcessarMensagemInternaUseCase — o webhook
  // deste modulo passou a ser a porta do canal INTERNO (ADM e vendedoras).
  // VendedorasModule: a lista de conexoes e DERIVADA da tabela de
  // vendedoras — cadastrar uma ja faz a linha dela aparecer com o QR.
  // Sem ciclo: o AtendimentosModule (plural) ja o importa, e ninguem
  // importa este modulo alem do AppModule.
  imports: [
    // O rastro da falha de envio (04/12/2026): quando a resposta da agente
    // nao sai, grava-se `resposta_nao_enviada` com rotulo fechado.
    AgenteEventosModule,
    AgentesModule,
    AuthModule,
    WhatsappGatewayModule,
    WahaAdminModule,
    AtendimentosModule,
    VendedorasModule,
    // O leitor de conversas (MEL-15): resolve a cliente pelo numero e abre
    // lead quando o numero e desconhecido e o assunto e da loja.
    ClientesModule,
    LeadsModule,
  ],
  controllers: [WhatsappWebhookController, WhatsappAdminController],
  providers: [
    WahaAuthGuard,
    // O repasse para a triagem: quem o canal interno nao reconhece e cliente,
    // e cliente e do `atwpp`. Ver o comentario da classe.
    TriagemClient,
    // MEL-15: le o que passou no numero corporativo e faz o atendimento
    // evoluir sozinho. NAO responde nada — ver a classe.
    LerConversaWhatsappUseCase,
    LeituraConversasScheduler,
  ],
})
export class AtendimentoModule {}
