import { Body, Controller, Get, Header, Param, Put, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { PartnerAgreementGuard } from '../partner-agreement/partner-agreement.guard';
import { StandardResponse } from '../listings/dto/response.dto';
import { OfferingCategory } from './marketplace-offering-config';
import { MarketplaceOfferingsService } from './marketplace-offerings.service';

/** Private preparation endpoints; these never publish a provider or accept payment. */
@Controller('services')
@UseGuards(SessionAuthGuard, ThrottlerGuard)
export class MarketplaceOfferingsController {
    constructor(private readonly offerings: MarketplaceOfferingsService) { }

    @Get('offerings/my')
    @Header('Cache-Control', 'private, no-store')
    async mine(@CurrentUser() user: { id: string }) {
        return new StandardResponse(await this.offerings.listMine(user.id));
    }

    @Put('capabilities/:id/transport-settings')
    @Header('Cache-Control', 'private, no-store')
    @UseGuards(PartnerAgreementGuard)
    @Throttle({ default: { limit: 20, ttl: 60_000 } })
    async transport(@CurrentUser() user: { id: string }, @Param('id') id: string, @Body() body: unknown) {
        return new StandardResponse(await this.offerings.saveTransport(user.id, id, body));
    }

    @Put('capabilities/:id/offerings/:category')
    @Header('Cache-Control', 'private, no-store')
    @UseGuards(PartnerAgreementGuard)
    @Throttle({ default: { limit: 20, ttl: 60_000 } })
    async save(@CurrentUser() user: { id: string }, @Param('id') id: string,
        @Param('category') category: OfferingCategory, @Body() body: unknown) {
        return new StandardResponse(await this.offerings.save(user.id, id, category, body));
    }
}
