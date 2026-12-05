import { Body, Controller, Get, Header, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { PartnerAgreementGuard } from '../partner-agreement/partner-agreement.guard';
import { StandardResponse } from '../listings/dto/response.dto';
import { MarketplaceBookingsService } from './marketplace-bookings.service';
import { MarketplaceReservationsService } from './marketplace-reservations.service';
import { DiscoveryQuery } from './marketplace-discovery';
import { MarketplaceCatalogueService } from './marketplace-catalogue.service';

@Controller('services/marketplace')
@UseGuards(ThrottlerGuard)
export class MarketplaceCatalogueController {
    constructor(private readonly catalogue: MarketplaceCatalogueService, private readonly reservations: MarketplaceReservationsService, private readonly bookings: MarketplaceBookingsService) {}
    @Get('providers')
    @Header('Cache-Control', 'no-store')
    async list(@Query() query: DiscoveryQuery & { category?: string; businessUserId?: string; name?: string; collectionPostcode?: string; destinationPostcode?: string; vehicleType?: string; vehicleCondition?: string; page?: string }) {
        return new StandardResponse(await this.catalogue.list(query));
    }
    @Post('comparison')
    @UseGuards(SessionAuthGuard)
    @Header('Cache-Control', 'private, no-store')
    @Throttle({ default: { limit: 5, ttl: 60_000 } })
    async compare(@Body() body: unknown) { return new StandardResponse(await this.catalogue.compare(body)); }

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

    @Get('quotations/:id/availability')
    @UseGuards(SessionAuthGuard)
    @Header('Cache-Control', 'private, no-store')
    @Throttle({ default: { limit: 20, ttl: 60_000 } })
    async availability(@CurrentUser() user: { id: string }, @Param('id') id: string, @Query('date') date: unknown) {
        return new StandardResponse(await this.reservations.availability(user.id, id, date));
    }
    @Post('quotations/:id/holds')
    @UseGuards(SessionAuthGuard, PartnerAgreementGuard)
    @Header('Cache-Control', 'private, no-store')
    @Throttle({ default: { limit: 5, ttl: 60_000 } })
    async reserve(@CurrentUser() user: { id: string }, @Param('id') id: string, @Body() body: unknown) {
        return new StandardResponse(await this.reservations.reserve(user.id, id, body));
    }
    @Post('holds/:id/cancel')
    @UseGuards(SessionAuthGuard)
    @Header('Cache-Control', 'private, no-store')
    @Throttle({ default: { limit: 10, ttl: 60_000 } })
    async cancel(@CurrentUser() user: { id: string }, @Param('id') id: string) {
        return new StandardResponse(await this.reservations.cancel(user.id, id));
    }

    @Get('purchases/context')
    @UseGuards(SessionAuthGuard)
    @Header('Cache-Control', 'private, no-store')
    async purchase(@CurrentUser() user: { id: string }, @Query() query: Record<string, unknown>) {
        return new StandardResponse(await this.bookings.purchaseContext(user.id, query));
    }

    @Post('holds/:id/booking')
    @UseGuards(SessionAuthGuard, PartnerAgreementGuard)
    @Header('Cache-Control', 'private, no-store')
    @Throttle({ default: { limit: 5, ttl: 60_000 } })
    async book(@CurrentUser() user: { id: string }, @Param('id') id: string, @Body() body: unknown) {
        return new StandardResponse(await this.bookings.create(user.id, id, body));
    }
    @Get('bookings/:id')
    @UseGuards(SessionAuthGuard)
    @Header('Cache-Control', 'private, no-store')
    async booking(@CurrentUser() user: { id: string }, @Param('id') id: string) {
        return new StandardResponse(await this.bookings.get(user.id, id));
    }
    @Post('bookings/:id/checkout')
    @UseGuards(SessionAuthGuard, PartnerAgreementGuard)
    @Header('Cache-Control', 'private, no-store')
    @Throttle({ default: { limit: 5, ttl: 60_000 } })
    async checkout(@CurrentUser() user: { id: string }, @Param('id') id: string) {
        return new StandardResponse(await this.bookings.checkout(user.id, id));
    }
    @Post('bookings/:id/action')
    @UseGuards(SessionAuthGuard)
    @Header('Cache-Control', 'private, no-store')
    @Throttle({ default: { limit: 10, ttl: 60_000 } })
    async bookingAction(@CurrentUser() user: { id: string }, @Param('id') id: string, @Body('action') action: unknown) {
        return new StandardResponse(await this.bookings.act(user.id, id, action));
    }
}
