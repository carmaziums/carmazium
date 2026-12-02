import { Body, Controller, Get, Header, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { PartnerAgreementGuard } from '../partner-agreement/partner-agreement.guard';
import { StandardResponse } from '../listings/dto/response.dto';
import { MarketplaceCatalogueService } from './marketplace-catalogue.service';

@Controller('services/marketplace')
@UseGuards(ThrottlerGuard)
export class MarketplaceCatalogueController {
    constructor(private readonly catalogue: MarketplaceCatalogueService) {}
    @Get('providers')
    @Header('Cache-Control', 'no-store')
    async list(@Query() query: { category?: string; businessUserId?: string; name?: string; collectionPostcode?: string; destinationPostcode?: string; vehicleType?: string; page?: string }) {
        return new StandardResponse(await this.catalogue.list(query));
    }
    @Get('revisions/:id/readiness')
    @UseGuards(SessionAuthGuard)
    @Header('Cache-Control', 'private, no-store')
    async readiness(@CurrentUser() user: { id: string }, @Param('id') id: string) { return new StandardResponse(await this.catalogue.readiness(user.id, id)); }
    @Post('revisions/:id/publication')
    @UseGuards(SessionAuthGuard, PartnerAgreementGuard)
    @Header('Cache-Control', 'private, no-store')
    @Throttle({ default: { limit: 10, ttl: 60_000 } })
    async publish(@CurrentUser() user: { id: string }, @Param('id') id: string, @Body('action') action: unknown) { return new StandardResponse(await this.catalogue.publish(user.id, id, action)); }
    @Post('revisions/:id/quotations')
    @UseGuards(SessionAuthGuard)
    @Header('Cache-Control', 'private, no-store')
    @Throttle({ default: { limit: 5, ttl: 60_000 } })
    async quote(@CurrentUser() user: { id: string }, @Param('id') id: string, @Body() body: unknown) { return new StandardResponse(await this.catalogue.quote(user.id, id, body)); }
}
