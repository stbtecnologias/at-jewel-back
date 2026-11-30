import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { AgenteEventosModule } from '../agente-eventos/agente-eventos.module';
import { WhatsappGatewayModule } from '../atendimento/whatsapp-gateway.module';
import { VendedorasModule } from '../vendedoras/vendedoras.module';
import { AVISOS_REPOSITORY } from './domain/ports/injection-tokens';
import { AvisoOrmEntity } from './infrastructure/database/typeorm/entities/aviso.orm-entity';
import { AvisoDestinatarioOrmEntity } from './infrastructure/database/typeorm/entities/aviso-destinatario.orm-entity';
import { AvisosRepository } from './infrastructure/database/typeorm/repositories/avisos.repository';

/**
 * O recado da gestao para a equipe, isolado num modulo proprio — 30/11/2026.
 *
 * ==========================================================================
 * POR QUE SEPARADO — a mesma resposta do `LembretesModule` e do
 * `CombinadosModule`, e o plano errou aqui.
 *
 * O plano mandava registrar no `AgentesModule`. Mas o `AgentesModule` importa
 * o `AtendimentosModule` (a tool `avisar_vendedora` abre atendimento), e o
 * canal de WhatsApp da gestao mora NO `AtendimentosModule`. Ele importar o
 * `AgentesModule` para pegar o servico fecharia ciclo, e o Nest recusa — foi
 * exatamente por isso que os lembretes e os combinados ja estao em modulos
 * proprios.
 *
 * Este importa so folhas: TypeORM, `AuthModule`, `VendedorasModule`
 * (o cadastro e o telefone de quem recebe), `WhatsappGatewayModule` (que nao
 * importa nada) e `AgenteEventosModule`. Entao as duas portas da Anastasia —
 * a do WhatsApp e a do painel — podem importa-lo sem ciclo.
 * ==========================================================================
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([AvisoOrmEntity, AvisoDestinatarioOrmEntity]),
    AuthModule,
    VendedorasModule,
    WhatsappGatewayModule,
    AgenteEventosModule,
  ],
  providers: [{ provide: AVISOS_REPOSITORY, useClass: AvisosRepository }],
  exports: [AVISOS_REPOSITORY],
})
export class RecadosModule {}
