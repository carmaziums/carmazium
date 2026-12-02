import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { TermsController } from './terms.controller';
import { TermsService } from './terms.service';
@Module({imports:[PrismaModule,AuthModule],controllers:[TermsController],providers:[TermsService]})
export class TermsModule {}
