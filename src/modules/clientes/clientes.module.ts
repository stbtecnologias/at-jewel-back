import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { VendasModule } from '../vendas/vendas.module';
import { AtualizarClienteUseCase } from './application/use-cases/atualizar-cliente.use-case';
import { AtualizarPerfilClienteUseCase } from './application/use-cases/atualizar-perfil-cliente.use-case';
import { BuscarClienteUseCase } from './application/use-cases/buscar-cliente.use-case';
import { BuscarClientePorIdErpUseCase } from './application/use-cases/buscar-cliente-por-id-erp.use-case';
import { BuscarClientePorWhatsappUseCase } from './application/use-cases/buscar-cliente-por-whatsapp.use-case';
import { BuscarHistoricoClienteUseCase } from './application/use-cases/buscar-historico-cliente.use-case';
import { EscopoClientesService } from './application/escopo-clientes.service';
import { CriarClienteUseCase } from './application/use-cases/criar-cliente.use-case';
import { DistribuicaoTiersUseCase } from './application/use-cases/distribuicao-tiers.use-case';
import { ListarClientesUseCase } from './application/use-cases/listar-clientes.use-case';
import { ListarClientesMonitoramentoSlaUseCase } from './application/use-cases/listar-clientes-monitoramento-sla.use-case';
import { RemoverClienteUseCase } from './application/use-cases/remover-cliente.use-case';
import { SincronizarEventosClienteUseCase } from './application/use-cases/sincronizar-eventos-cliente.use-case';
import { ListarEventosClienteUseCase } from './application/use-cases/listar-eventos-cliente.use-case';
import { ApagarEventosClienteUseCase } from './application/use-cases/apagar-eventos-cliente.use-case';
import {
  CLIENTE_EVENTO_REPOSITORY,
  CLIENTE_PERFIL_REPOSITORY,
  CLIENTE_REPOSITORY,
} from './domain/ports/injection-tokens';
import { ClienteOrmEntity } from './infrastructure/database/typeorm/entities/cliente.orm-entity';
import { ClientePerfilOrmEntity } from './infrastructure/database/typeorm/entities/cliente-perfil.orm-entity';
import { ClienteEventoOrmEntity } from './infrastructure/database/typeorm/entities/cliente-evento.orm-entity';
import { ClienteRepository } from './infrastructure/database/typeorm/repositories/cliente.repository';
import { ClientePerfilRepository } from './infrastructure/database/typeorm/repositories/cliente-perfil.repository';
import { ClienteEventoRepository } from './infrastructure/database/typeorm/repositories/cliente-evento.repository';
import { ClientesController } from './infrastructure/http/controllers/clientes.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ClienteOrmEntity,
      ClientePerfilOrmEntity,
      ClienteEventoOrmEntity,
    ]),
    AuthModule,
    // Expoe VENDA_REPOSITORY para o historico de compras do cliente.
    VendasModule,
  ],
  controllers: [ClientesController],
  providers: [
    CriarClienteUseCase,
    EscopoClientesService,
    BuscarClienteUseCase,
    BuscarClientePorIdErpUseCase,
    BuscarClientePorWhatsappUseCase,
    ListarClientesUseCase,
    AtualizarClienteUseCase,
    RemoverClienteUseCase,
    AtualizarPerfilClienteUseCase,
    BuscarHistoricoClienteUseCase,
    ListarClientesMonitoramentoSlaUseCase,
    DistribuicaoTiersUseCase,
    SincronizarEventosClienteUseCase,
    ListarEventosClienteUseCase,
    ApagarEventosClienteUseCase,
    { provide: CLIENTE_REPOSITORY, useClass: ClienteRepository },
    { provide: CLIENTE_PERFIL_REPOSITORY, useClass: ClientePerfilRepository },
    { provide: CLIENTE_EVENTO_REPOSITORY, useClass: ClienteEventoRepository },
  ],
  // AtualizarPerfilClienteUseCase sai para o canal interno do WhatsApp: e ele
  // que marca primeiro_contato_em quando a vendedora confirma que falou com o
  // cliente — o relogio do SLA que nunca era parado por ninguem.
  exports: [CLIENTE_REPOSITORY, AtualizarPerfilClienteUseCase, BuscarClientePorWhatsappUseCase],
})
export class ClientesModule {}
