import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WhatsappGatewayModule } from '../atendimento/whatsapp-gateway.module';
import { AuthModule } from '../auth/auth.module';
import { VendedorasModule } from '../vendedoras/vendedoras.module';
import { AtendimentoPersistenciaModule } from '../atendimentos/atendimento-persistencia.module';
import { ClientesModule } from '../clientes/clientes.module';
import { FornecedoresModule } from '../fornecedores/fornecedores.module';
import { LeadsModule } from '../leads/leads.module';
import { CompromissosService } from './application/compromissos.service';
import { ConsultarCompromissosUseCase } from './application/consultar-compromissos.use-case';
import { MarcarCompromissoUseCase } from './application/marcar-compromisso.use-case';
import { DispararCompromissosUseCase } from './application/use-cases/disparar-compromissos.use-case';
import { CompromissosScheduler } from './infrastructure/schedule/compromissos.scheduler';
import { COMPROMISSOS_REPOSITORY } from './domain/ports/injection-tokens';
import { CompromissoOrmEntity } from './infrastructure/database/typeorm/entities/compromisso.orm-entity';
import { CompromissosRepository } from './infrastructure/database/typeorm/repositories/compromissos.repository';

/**
 * A agenda de trabalho, em modulo proprio — 08/12/2026.
 *
 * ==========================================================================
 * SO IMPORTA FOLHAS, pela razao do `LembretesModule`.
 *
 * O `AgentesModule` importa o `AtendimentosModule`, e os dois canais vao
 * precisar desta agenda. Se ela importasse qualquer um deles, fecharia ciclo e
 * o Nest recusa. Entao aqui entram apenas TypeORM e, quando o relogio chegar,
 * `AuthModule`, `VendedorasModule` e `WhatsappGatewayModule` — que nao
 * importam nada de volta.
 * ==========================================================================
 *
 * A entidade entra pelo `autoLoadEntities` do `app.module`, que e a rede de
 * seguranca criada justamente para nao repetir o "No metadata for X" de
 * Role/RolePermission/AgentePrompt.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([CompromissoOrmEntity]),
    // Os tres do COM QUEM. Conferido em 08/12 que nenhum deles alcanca
    // Atendimentos, Agentes ou este modulo: nao ha ciclo por aqui.
    ClientesModule,
    LeadsModule,
    // O CLIENTE PASSA PELO ATENDIMENTO, e e daqui que vem o repositorio.
    //
    // NAO e o `AtendimentosModule`: aquele importa `LeadsModule` e casos de
    // uso, e o `AgentesModule` o importa — por ele o ciclo fecharia. Este,
    // extraido em 23/09 justamente para quebrar ciclo, nao importa nada alem
    // das proprias entidades.
    AtendimentoPersistenciaModule,
    FornecedoresModule,
    // O RELOGIO: achar o dono e o telefone dele (Auth), o numero da
    // vendedora (Vendedoras) e por onde mandar (gateway). Os tres sao
    // folhas, a mesma soma que o `LembretesModule` faz desde 30/09.
    AuthModule,
    VendedorasModule,
    WhatsappGatewayModule,
  ],
  providers: [
    { provide: COMPROMISSOS_REPOSITORY, useClass: CompromissosRepository },
    MarcarCompromissoUseCase,
    ConsultarCompromissosUseCase,
    CompromissosService,
    DispararCompromissosUseCase,
    CompromissosScheduler,
  ],
  exports: [
    COMPROMISSOS_REPOSITORY,
    MarcarCompromissoUseCase,
    ConsultarCompromissosUseCase,
    CompromissosService,
  ],
})
export class CompromissosModule {}
