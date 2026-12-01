import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../prisma/prisma.module';
import { TelephoneService } from './telephone.service';
import {
  TelephoneAdminController,
  TelephoneIdentityController,
  TelephoneWebhookController,
} from './telephone.controller';
@Module({
  imports: [AuthModule, PrismaModule],
  controllers: [
    TelephoneAdminController,
    TelephoneIdentityController,
    TelephoneWebhookController,
  ],
  providers: [TelephoneService],
})
export class TelephoneModule {}
