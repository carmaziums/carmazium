import { Body, Controller, Get, Header, Param, Put, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { PartnerAgreementGuard } from '../partner-agreement/partner-agreement.guard';
import { StandardResponse } from '../listings/dto/response.dto';
import { ServiceCustomerPermissionsService } from './service-customer-permissions.service';

@Controller('services/customer-permissions')
@UseGuards(SessionAuthGuard, ThrottlerGuard)
export class ServiceCustomerPermissionsController {
    constructor(private readonly permissions: ServiceCustomerPermissionsService) {}
    @Get('team')
    @Header('Cache-Control', 'private, no-store')
    team(@CurrentUser() user: { id: string }) { return this.permissions.team(user.id).then(data => new StandardResponse(data)); }
    @Put('staff/:id')
    @UseGuards(PartnerAgreementGuard)
    @Throttle({ default: { limit: 10, ttl: 60_000 } })
    @Header('Cache-Control', 'private, no-store')
    update(@CurrentUser() user: { id: string }, @Param('id') id: string, @Body() body: unknown) {
        return this.permissions.update(user.id, id, body).then(data => new StandardResponse(data));
    }
}
