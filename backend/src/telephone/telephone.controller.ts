import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  RawBodyRequest,
  Req,
  UseGuards,
  ForbiddenException,
} from '@nestjs/common';
import { IsBoolean, IsInt, IsString, Matches, Max, Min } from 'class-validator';
import { Request } from 'express';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { UserRole } from '@prisma/client';
import { TelephoneService } from './telephone.service';
import { getAllowedOrigins } from '../core/allowed-origins';
class ConfigDto {
  @IsBoolean() enabled: boolean;
  @IsInt() @Min(30) @Max(300) maxDurationSeconds: number;
  @IsInt() @Min(1) @Max(5) maxConcurrentCalls: number;
  @IsInt() @Min(0) @Max(1_000_000_000) dailyBudgetMicros: number;
  @IsInt() @Min(0) @Max(1_000_000_000) monthlyBudgetMicros: number;
}
class PairDto {
  @IsString() @Matches(/^[A-Fa-f0-9]{16}$/) code: string;
}
// Explicit origin checks for cookie-authenticated mutations, including pairing.
export function requireTelephoneOrigin(req: Request) {
  if (req.headers.authorization?.startsWith('Bearer ')) return;
  const origin = req.headers.origin;
  if (!origin || !getAllowedOrigins().includes(origin))
    throw new ForbiddenException('Trusted origin required');
}
@Controller('telephone')
export class TelephoneWebhookController {
  constructor(private readonly service: TelephoneService) {}
  @Post('webhook')
  @HttpCode(200)
  incoming(
    @Req() req: RawBodyRequest<Request>,
    @Headers() headers: Record<string, unknown>,
  ) {
    return this.service.incoming(req.rawBody, headers);
  }
}
@Controller('telephone')
@UseGuards(SessionAuthGuard, ThrottlerGuard)
@Throttle({ default: { limit: 6, ttl: 60000 } })
export class TelephoneIdentityController {
  constructor(private readonly service: TelephoneService) {}
  @Post('pair')
  @HttpCode(200)
  pair(
    @Req() req: Request,
    @CurrentUser() user: { id: string },
    @Body() body: PairDto,
  ) {
    requireTelephoneOrigin(req);
    return this.service.pair(user.id, body.code);
  }
  @Delete('pair')
  revoke(@Req() req: Request, @CurrentUser() user: { id: string }) {
    requireTelephoneOrigin(req);
    return this.service.revoke(user.id);
  }
}
@Controller('admin/telephone')
@UseGuards(SessionAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class TelephoneAdminController {
  constructor(private readonly service: TelephoneService) {}
  @Get() dashboard() {
    return this.service.dashboard();
  }
  @Patch('config') configure(
    @Req() req: Request,
    @CurrentUser() user: { id: string },
    @Body() body: ConfigDto,
  ) {
    requireTelephoneOrigin(req);
    return this.service.configure(user.id, body);
  }
  @Post('shutdown')
  @HttpCode(200)
  shutdown(@Req() req: Request, @CurrentUser() user: { id: string }) {
    requireTelephoneOrigin(req);
    return this.service.shutdown(user.id);
  }
  @Post('tickets/:id/resolve')
  @HttpCode(200)
  resolve(
    @Req() req: Request,
    @CurrentUser() user: { id: string },
    @Param('id') id: string,
  ) {
    requireTelephoneOrigin(req);
    return this.service.resolveTicket(user.id, id);
  }
  @Post('tickets/:id/contact')
  @HttpCode(200)
  contact(
    @Req() req: Request,
    @CurrentUser() user: { id: string },
    @Param('id') id: string,
  ) {
    requireTelephoneOrigin(req);
    return this.service.callbackContact(user.id, id);
  }
}
