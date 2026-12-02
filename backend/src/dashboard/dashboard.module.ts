import { ConfigModule } from '@nestjs/config';
import { ServicesModule } from '../services/services.module';
import { BusinessDashboardService } from './business-dashboard.service';
import { Module } from '@nestjs/common';
import { DashboardService } from './dashboard.service';
import { DashboardController } from './dashboard.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';

@Module({
    imports: [PrismaModule, AuthModule, ConfigModule, ServicesModule],
    controllers: [DashboardController],
    providers: [DashboardService, BusinessDashboardService],
    exports: [DashboardService],
})
export class DashboardModule { }
