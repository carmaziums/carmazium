import { Body, Controller, Get, Header, Put, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { PartnerAgreementGuard } from '../partner-agreement/partner-agreement.guard';
import { StandardResponse } from '../listings/dto/response.dto';
import { ProviderFeePolicyService } from './provider-fee-policy.service';

@Controller('services/provider-fees')
@UseGuards(SessionAuthGuard, ThrottlerGuard)
export class ProviderFeePolicyController {
    constructor(private readonly fees: ProviderFeePolicyService) {}
    @Get()
    @Header('Cache-Control', 'private, no-store')
    async status(@CurrentUser() user: { id: string }) {
        return new StandardResponse(await this.fees.status(user.id));
    }
    @Put('acceptance')
    @Header('Cache-Control', 'private, no-store')
    @UseGuards(PartnerAgreementGuard)
    @Throttle({ default: { limit: 10, ttl: 60_000 } })
    async accept(@CurrentUser() user: { id: string }, @Body() body: unknown) {
        return new StandardResponse(await this.fees.accept(user.id, body));
    }
}
