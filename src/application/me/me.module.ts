import { Module } from '@nestjs/common'
import { AuthGuard } from 'src/common/guards/auth.guard'
import { ConfigModule } from 'src/components/config/config.module'
import { DatabaseModule } from 'src/components/database/database.module'

import { MeController } from './me.controller'
import { MeRepository } from './me.repository'

@Module({
	imports: [ConfigModule, DatabaseModule],
	controllers: [MeController],
	providers: [MeRepository, AuthGuard],
})
export class MeModule {}
