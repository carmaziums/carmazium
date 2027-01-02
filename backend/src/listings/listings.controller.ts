import {
    Controller,
    Get,
    Headers,
    Post,
    Body,
    Patch,
    Param,
    Delete,
    Query,
    HttpCode,
    HttpStatus,
    UseGuards,
    Res,
    BadRequestException,
    ForbiddenException,
} from '@nestjs/common';
import { Response } from 'express';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import {
    ApiTags,
    ApiOperation,
    ApiResponse,
    ApiParam,
    ApiQuery,
    ApiCookieAuth,
} from '@nestjs/swagger';
import { ListingsService } from './listings.service';
import { CreateListingDto } from './dto/create-listing.dto';
import { AlsoAuctionDto } from './dto/also-auction.dto';
import { UpdateListingDto } from './dto/update-listing.dto';
import { UpdateStatusDto } from './dto/update-status.dto';
import { VehicleValuationDto } from './dto/vehicle-valuation.dto';
import { RecordSaleDto } from './dto/record-sale.dto';
import { ListingFilterDto } from './dto/listing-filter.dto';
import { StandardResponse, PaginatedResponse } from './dto/response.dto';
import { Listing } from '@prisma/client';
import { PartnerAgreementGuard } from '../partner-agreement/partner-agreement.guard';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { OptionalSessionAuthGuard } from '../auth/guards/optional-session-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { TradeListingAccessGuard } from '../auctions/trade-access.guard';
import { ConvertAuctionToRetailDto } from './dto/convert-auction-to-retail.dto';
import { compatibleListingAcknowledgement, type DamageModelIntent } from '../damage/damage-model-version';



@ApiTags('Listings')
@Controller('listings')
export class ListingsController {
    constructor(private readonly listingsService: ListingsService) { }

    /**
     * Preview an import from an external listing URL (CarGurus, AutoTrader, CarWow).
     * Returns extracted fields without saving anything.
     * IMPORTANT: must appear before @Post() so it isn't shadowed.
     */
    @Post('preview-import')
    @UseGuards(SessionAuthGuard)
    @ApiCookieAuth()
    @HttpCode(HttpStatus.OK)
    @ApiOperation({ summary: 'Preview scraped data from an external listing URL' })
    @ApiResponse({ status: 200, description: 'Extracted listing data for user review' })
    async previewImport(
        @Body('url') url: string,
    ) {
        if (!url) throw new BadRequestException('url is required');
        const data = await this.listingsService.previewImport(url);
        return new StandardResponse(data);
    }

    /**
     * Import a listing from an external listing URL (CarGurus, AutoTrader, CarWow).
     * Creates a DRAFT CLASSIFIED listing; user must still pay to activate it.
     */
    @Post('import-from-url')
    @UseGuards(SessionAuthGuard, PartnerAgreementGuard)
    @ApiCookieAuth()
    @HttpCode(HttpStatus.CREATED)
    @ApiOperation({ summary: 'Import a listing from an external marketplace URL' })
    @ApiResponse({ status: 201, description: 'DRAFT listing created from imported data' })
    async importFromUrl(
        @Body('url') url: string,
        @Body('price') price: number,
        @Body('vrm') vrm: string,
        @Body('badgeTier') badgeTier: string,
        @Body('title') title: string,
        @CurrentUser() user: any,
        @Body('damageModelIntent') damageModelIntent?: DamageModelIntent,
        @Headers('x-carmazium-damage-schema') capability?: string,
    ) {
        if (!url) throw new BadRequestException('url is required');
        if (!price) throw new BadRequestException('price is required');
        if (!vrm) throw new BadRequestException('vrm is required');
        const listing = await this.listingsService.importFromUrl(url, user.id, { price: Number(price), vrm, badgeTier, title, damageModelIntent }, capability);
        return new StandardResponse(listing);
    }

    /**
     * Recommend the strongest front-facing photo as the listing cover.
     * Authenticated because this operates on newly uploaded customer media.
     */
    @Post('photo-cover-recommendation')
    @UseGuards(SessionAuthGuard)
    @ApiCookieAuth()
    @HttpCode(HttpStatus.OK)
    @ApiOperation({ summary: 'Recommend a professional front-facing vehicle cover photo' })
    async recommendVehicleCoverPhoto(
        @Body('imageUrls') imageUrls: string[],
    ): Promise<StandardResponse<any>> {
        const recommendation = await this.listingsService.recommendVehicleCoverPhoto(imageUrls);
        return new StandardResponse(recommendation);
    }

    /**
     * Estimate a vehicle's value from CarMazium's own marketplace evidence.
     * Public by design: sellers should be able to see useful price guidance
     * before authentication/payment friction. The response contains aggregates
     * only — never another user's listing, identity or contact details.
     */
    @Get('valuation')
    @UseGuards(ThrottlerGuard)
    @Throttle({ default: { limit: 8, ttl: 60000 } })
    @ApiOperation({ summary: 'Estimate vehicle value from CarMazium and live UK market evidence' })
    @ApiResponse({ status: 200, description: 'Estimated retail range and auction guidance' })
    async valuation(
        @Query() dto: VehicleValuationDto,
    ): Promise<StandardResponse<any>> {
        const valuation = await this.listingsService.estimateVehicleValue(dto);
        return new StandardResponse(valuation);
    }



    @Get('my-purchase-sales')
    @UseGuards(SessionAuthGuard)
    @ApiCookieAuth()
    @ApiOperation({ summary: 'Authenticated buyer purchases with physical collection status' })
    async myPurchaseSales(@CurrentUser() user: any): Promise<StandardResponse<any>> {
        return new StandardResponse(await this.listingsService.getMyRecordedPurchaseSales(user.id));
    }

    /**
     * Create a new listing
     * Requires authentication
     */
    @Post()
    @UseGuards(SessionAuthGuard, PartnerAgreementGuard)
    @ApiCookieAuth()
    @HttpCode(HttpStatus.CREATED)
    @ApiOperation({
        summary: 'Create a new listing',
        description: 'Creates a new vehicle listing. Requires authentication.',
    })
    @ApiResponse({
        status: 201,
        description: 'Listing created successfully',
        type: StandardResponse,
    })
    @ApiResponse({
        status: 400,
        description: 'Invalid input data',
    })
    @ApiResponse({
        status: 401,
        description: 'Unauthorized - Authentication required',
    })
    async create(
        @Body() createListingDto: CreateListingDto,
        @CurrentUser() user: any,
        @Headers('x-carmazium-damage-schema') capability?: string,
    ): Promise<StandardResponse<Listing>> {
        const listing = await this.listingsService.create(createListingDto, user.id, capability);
        return new StandardResponse(listing);
    }


    /**
     * Get all listings with filtering and pagination
     * Public endpoint
     * IMPORTANT: This route must come BEFORE /:slug to avoid route clash
     */
    @Get()
    @ApiOperation({
        summary: 'Get all listings',
        description: 'Returns ACTIVE retail listings only, excluding sold and offer-accepted vehicles from buyer search',
    })
    @ApiQuery({ name: 'minPrice', required: false, type: Number })
    @ApiQuery({ name: 'maxPrice', required: false, type: Number })
    @ApiQuery({ name: 'make', required: false, type: String })
    @ApiQuery({ name: 'year', required: false, type: Number })
    @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
    @ApiQuery({ name: 'limit', required: false, type: Number, example: 20 })
    @ApiResponse({
        status: 200,
        description: 'List of listings with pagination metadata',
    })
    async findAll(
        @Query() filterDto: ListingFilterDto,
        @Headers('x-carmazium-damage-schema') capability?: string,
    ): Promise<PaginatedResponse<Listing>> {
        // Auction stock is trade-only. The public retail endpoint must never
        // become an alternate Trade Exchange feed via ?listingType=AUCTION.
        if (filterDto.listingType === 'AUCTION') {
            throw new ForbiddenException('Auction stock is available only through the Trade Exchange.');
        }
        const { data, total } = await this.listingsService.findAll(filterDto, capability);
        const page = filterDto.page || 1;
        const limit = filterDto.limit || 20;

        return new PaginatedResponse(data, total, page, limit);
    }

    /**
     * Live retail listing counts per make (public, aggregate only).
     * Declared before ':slug' so the static path is not treated as a slug.
     */
    @Get('facets/search-options')
    @ApiOperation({ summary: 'Make, model and trim options from active public retail stock' })
    async getSearchOptions(@Query() filters: ListingFilterDto, @Headers('x-carmazium-damage-schema') capability?: string) {
        return new StandardResponse(await this.listingsService.getSearchOptions(filters.vehicleType, capability));
    }

    @Get('facets/makes')
    @ApiOperation({ summary: 'Live retail listing counts per make' })
    async getMakeCounts(@Headers('x-carmazium-damage-schema') capability?: string): Promise<StandardResponse<{ make: string; count: number }[]>> {
        return new StandardResponse(await this.listingsService.getMakeCounts(capability));
    }

    /**
     * Get featured listings (isFeatured = true)
     * Public endpoint — used for homepage carousel and "Featured" sections
     */
    @Get('featured')
    @ApiOperation({
        summary: 'Get featured listings',
        description: 'Returns currently active featured listings, ordered by expiry date.',
    })
    @ApiResponse({ status: 200, description: 'Array of featured listings' })
    async getFeatured(@Headers('x-carmazium-damage-schema') capability?: string): Promise<StandardResponse<Listing[]>> {
        const listings = await this.listingsService.getFeaturedListings(8, capability);
        return new StandardResponse(listings);
    }

    /**
     * Get current user's listings
     * Requires authentication
     */
    @Get('my')
    @UseGuards(SessionAuthGuard)
    @ApiCookieAuth()
    @ApiOperation({
        summary: 'Get my listings',
        description: 'Retrieves all listings belonging to the authenticated user',
    })
    @ApiResponse({
        status: 200,
        description: 'User listings with pagination',
    })
    @ApiResponse({
        status: 401,
        description: 'Unauthorized',
    })
    async findMyListings(
        @CurrentUser() user: any,
        @Query() filterDto: ListingFilterDto,
        @Headers('x-carmazium-damage-schema') capability?: string,
    ): Promise<PaginatedResponse<Listing>> {
        const { data, total } = await this.listingsService.findMyListings(user.id, filterDto, capability);
        const page = filterDto.page || 1;
        const limit = filterDto.limit || 20;
        return new PaginatedResponse(data, total, page, limit);
    }

    /**
     * Get seller dashboard statistics
     * Requires authentication
     */
    @Get('stats')
    @UseGuards(SessionAuthGuard)
    @ApiCookieAuth()
    @ApiOperation({
        summary: 'Get seller stats',
        description: 'Retrieves dashboard statistics for the authenticated seller',
    })
    @ApiResponse({
        status: 200,
        description: 'Seller statistics',
    })
    async getSellerStats(
        @CurrentUser() user: any,
    ): Promise<StandardResponse<any>> {
        const stats = await this.listingsService.getSellerStats(user.id);
        return new StandardResponse(stats);
    }

    /**
     * Get seller performance analytics
     * Requires authentication
     */
    @Get('performance')
    @UseGuards(SessionAuthGuard)
    @ApiCookieAuth()
    @ApiOperation({
        summary: 'Get seller performance analytics',
        description: 'Returns revenue, views, conversion rate, and per-listing view data for charts',
    })
    @ApiResponse({
        status: 200,
        description: 'Seller performance data',
    })
    async getSellerPerformance(
        @CurrentUser() user: any,
        @Query('scope') scope?: string,
    ): Promise<StandardResponse<any>> {
        const performance = await this.listingsService.getSellerPerformance(user.id, scope === 'personal');
        return new StandardResponse(performance);
    }

    /**
     * Get earnings history for the authenticated seller/dealer
     *
     * IMPORTANT: This route MUST be declared before `@Get(':slug')` so the static
     * "earnings" path isn't captured by the dynamic slug parameter.
     */
    @Get('earnings')
    @UseGuards(SessionAuthGuard)
    @ApiCookieAuth()
    @ApiOperation({
        summary: 'Get earnings history',
        description: 'Returns sales history, total revenue, and total sales count for the user.',
    })
    @ApiResponse({ status: 200, description: 'Earnings data retrieved successfully' })
    async getEarnings(
        @CurrentUser() user: any,
        @Query('page') page = '1',
        @Query('limit') limit = '20',
        @Query('scope') scope?: string,
    ): Promise<StandardResponse<any>> {
        const earnings = await this.listingsService.getEarnings(user.id, +page, +limit, scope === 'personal');
        return new StandardResponse(earnings);
    }

    @Get('earnings/export')
    @UseGuards(SessionAuthGuard)
    @ApiCookieAuth()
    @ApiOperation({ summary: 'Export earnings history as CSV' })
    async exportEarnings(
        @CurrentUser() user: any,
        @Res() res: Response,
        @Query('scope') scope?: string,
    ): Promise<void> {
        // Fetch all records for CSV export (no pagination cap)
        const earnings = await this.listingsService.getEarnings(user.id, 1, 9999, scope === 'personal');
        const rows: string[] = ['Date,Channel,Vehicle,VRM,Buyer,Listed Price,Sold Price,Carmazium Bonus'];
        for (const sale of earnings.sales) {
            const date = new Date(sale.createdAt).toLocaleDateString('en-GB');
            const title = `"${(sale.listing?.title ?? '').replace(/"/g, '""')}"`;
            const vrm = sale.listing?.vrm ?? '';
            const buyer = sale.buyer ? `${sale.buyer.firstName ?? ''} ${sale.buyer.lastName ?? ''}`.trim() : 'Private';
            const listed = Number(sale.listing?.price ?? 0).toFixed(2);
            const sold = Number(sale.soldPrice).toFixed(2);
            rows.push(`${date},Retail,${title},${vrm},${buyer},${listed},${sold},0.00`);
        }
        for (const auction of earnings.auctionSales) {
            const date = new Date(auction.createdAt).toLocaleDateString('en-GB');
            const title = `"${(auction.listing?.title ?? '').replace(/"/g, '""')}"`;
            const vrm = auction.listing?.vrm ?? '';
            const winner = auction.winner ? `${auction.winner.firstName ?? ''} ${auction.winner.lastName ?? ''}`.trim() : 'Verified dealer';
            const sold = Number(auction.winningBidAmount).toFixed(2);
            const bonus = Number(auction.sellerBonus).toFixed(2);
            rows.push(`${date},Auction,${title},${vrm},${winner},,${sold},${bonus}`);
        }
        const csv = rows.join('\n');
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename="earnings.csv"');
        res.send(csv);
    }

    /**
     * Check whether this seller already has the same vehicle in the auction
     * channel and whether it can safely be switched to Retail.
     */
    @Get('retail-conversion-candidate')
    @UseGuards(SessionAuthGuard)
    @ApiCookieAuth()
    @ApiOperation({ summary: 'Check whether an existing auction vehicle can be switched to Retail' })
    async retailConversionCandidate(
        @Query('vrm') vrm: string,
        @CurrentUser() user: any,
        @Headers('x-carmazium-damage-schema') capability?: string,
    ): Promise<StandardResponse<any>> {
        if (!vrm) throw new BadRequestException('vrm is required');
        return new StandardResponse(
            await this.listingsService.getRetailConversionCandidate(user.id, vrm, capability),
        );
    }

    /**
     * Get a single listing by slug
     * Public endpoint
     * IMPORTANT: This route uses :slug parameter and must come AFTER the /listings route
     * to avoid treating query parameters as slug values
     */
    @Get(':slug')
    @ApiOperation({
        summary: 'Get listing by slug',
        description: 'Retrieves a single listing by its SEO-friendly slug',
    })
    @ApiParam({
        name: 'slug',
        description: 'URL-friendly slug of the listing',
        example: 'audi-q7-2015-x8d2',
    })
    @ApiResponse({
        status: 200,
        description: 'Listing found',
    })
    @ApiResponse({
        status: 404,
        description: 'Listing not found',
    })
    @UseGuards(OptionalSessionAuthGuard, TradeListingAccessGuard)
    async findBySlug(
        @Param('slug') slug: string,
        @CurrentUser() user: any,
        @Headers('x-carmazium-damage-schema') damageCapability?: string,
    ): Promise<StandardResponse<Listing>> {
        const listing = await this.listingsService.findBySlug(slug, user?.id, damageCapability);
        return new StandardResponse(listing);
    }

    /**
     * Update a listing
     * Requires authentication and ownership
     */
    @Patch(':id')
    @UseGuards(SessionAuthGuard)
    @ApiCookieAuth()
    @ApiOperation({
        summary: 'Update a listing',
        description: 'Updates a listing. Requires authentication and ownership.',
    })
    @ApiParam({
        name: 'id',
        description: 'UUID of the listing',
        example: '123e4567-e89b-12d3-a456-426614174000',
    })
    @ApiResponse({
        status: 200,
        description: 'Listing updated successfully',
    })
    @ApiResponse({
        status: 403,
        description: 'Forbidden - You do not own this listing',
    })
    @ApiResponse({
        status: 404,
        description: 'Listing not found',
    })
    async update(
        @Param('id') id: string,
        @Body() updateListingDto: UpdateListingDto,
        @CurrentUser() user: any,
        @Headers('x-carmazium-damage-schema') capability?: string,
    ): Promise<StandardResponse<Listing>> {
        const listing = await this.listingsService.update(id, user.id, updateListingDto, capability);
        return new StandardResponse(listing);
    }

    @Post(':id/convert-to-retail')
    @UseGuards(SessionAuthGuard)
    @ApiCookieAuth()
    @HttpCode(HttpStatus.OK)
    @ApiOperation({ summary: 'Cancel/close an existing auction vehicle and reuse the same listing as a paid Retail draft' })
    @ApiResponse({ status: 200, description: 'Auction closed where necessary and listing converted to CLASSIFIED DRAFT' })
    @ApiResponse({ status: 400, description: 'Conversion is unsafe, not confirmed, or the auction already has a winner/reserve-met bid' })
    @ApiResponse({ status: 403, description: 'You do not own this listing' })
    async convertAuctionToRetail(
        @Param('id') id: string,
        @Body() dto: ConvertAuctionToRetailDto,
        @CurrentUser() user: any,
        @Headers('x-carmazium-damage-schema') capability?: string,
    ): Promise<StandardResponse<any>> {
        return new StandardResponse(
            await this.listingsService.convertAuctionToRetail(id, user.id, dto, capability),
        );
    }

    @Post(':id/also-list-retail')
    @UseGuards(SessionAuthGuard, PartnerAgreementGuard)
    @ApiCookieAuth()
    @HttpCode(HttpStatus.CREATED)
    @ApiOperation({ summary: 'Create a linked CLASSIFIED retail listing alongside an existing AUCTION listing' })
    @ApiResponse({ status: 201, description: '{ linkedListingId } — pass to /payments/listing-checkout to get Stripe URL' })
    @ApiResponse({ status: 400, description: 'Source listing must be AUCTION or already has a linked retail listing' })
    @ApiResponse({ status: 403, description: 'You do not own this listing' })
    async alsoListRetail(
        @Param('id') id: string,
        @Body('price') price: number,
        @Body('badgeTier') badgeTier: 'BASIC' | 'STANDARD' | 'PREMIUM',
        @CurrentUser() user: any,
        @Headers('x-carmazium-damage-schema') capability?: string,
    ) {
        if (!price || !badgeTier) throw new BadRequestException('price and badgeTier are required');
        const result = await this.listingsService.alsoListRetail(id, user.id, { price, badgeTier }, capability);
        return new StandardResponse(result);
    }

    @Post(':id/also-auction')
    @UseGuards(SessionAuthGuard, PartnerAgreementGuard)
    @ApiCookieAuth()
    @HttpCode(HttpStatus.CREATED)
    @ApiOperation({ summary: 'Create a linked AUCTION listing alongside an existing CLASSIFIED retail listing' })
    @ApiResponse({ status: 201, description: '{ linkedListingId, auctionId }' })
    @ApiResponse({ status: 400, description: 'Source listing must be CLASSIFIED or already has a linked auction listing' })
    @ApiResponse({ status: 403, description: 'You do not own this listing' })
    async alsoAuction(
        @Param('id') id: string,
        @Body() dto: AlsoAuctionDto,
        @CurrentUser() user: any,
        @Headers('x-carmazium-damage-schema') capability?: string,
    ) {
        const result = await this.listingsService.alsoAuction(id, user.id, dto, capability);
        return new StandardResponse(result);
    }

    /**
     * Publish a DRAFT listing — verifies completed LISTING_FEE payment first.
     * Idempotent: returns { activated: true } if listing is already ACTIVE.
     */
    @Post(':id/publish')
    @UseGuards(SessionAuthGuard, PartnerAgreementGuard)
    @ApiCookieAuth()
    @ApiOperation({ summary: 'Activate a DRAFT listing after payment verification' })
    @ApiParam({ name: 'id', description: 'UUID of the listing' })
    @ApiResponse({ status: 200, description: '{ activated: true } or { activated: false, requiresPayment: true }' })
    @ApiResponse({ status: 403, description: 'Forbidden' })
    async publishListing(
        @Param('id') id: string,
        @CurrentUser() user: any,
    ): Promise<StandardResponse<{ activated: boolean; requiresPayment?: boolean }>> {
        const result = await this.listingsService.publishListing(id, user.id);
        return new StandardResponse(result);
    }

    /**
     * Update listing status
     * Requires authentication and ownership
     */
    @Patch(':id/status')
    @UseGuards(SessionAuthGuard)
    @ApiCookieAuth()
    @ApiOperation({
        summary: 'Update listing status',
        description: 'Updates the status of a listing (e.g. DRAFT -> ACTIVE -> SOLD).',
    })
    @ApiParam({ name: 'id', description: 'UUID of the listing' })
    @ApiResponse({ status: 200, description: 'Status updated successfully' })
    @ApiResponse({ status: 403, description: 'Forbidden' })
    async updateStatus(
        @Param('id') id: string,
        @Body() updateStatusDto: UpdateStatusDto,
        @CurrentUser() user: any,
        @Headers('x-carmazium-damage-schema') capability?: string,
    ): Promise<StandardResponse<any>> {
        const listing = await this.listingsService.updateStatus(id, user.id, updateStatusDto.status, updateStatusDto.buyerPostcode);
        return new StandardResponse(compatibleListingAcknowledgement(listing, capability));
    }

    /**
     * Mark listing as sold with final details
     * Requires authentication and ownership
     */
    @Patch(':id/sold')
    @UseGuards(SessionAuthGuard)
    @ApiCookieAuth()
    @ApiOperation({
        summary: 'Mark listing as sold',
        description: 'Records final sale price and buyer ID, then marks listing as SOLD.',
    })
    @ApiParam({ name: 'id', description: 'UUID of the listing' })
    @ApiResponse({ status: 200, description: 'Sale recorded and listing marked as SOLD' })
    @ApiResponse({ status: 403, description: 'Forbidden' })
    async recordSale(
        @Param('id') id: string,
        @Body() recordSaleDto: RecordSaleDto,
        @CurrentUser() user: any,
        @Headers('x-carmazium-damage-schema') capability?: string,
    ): Promise<StandardResponse<any>> {
        const listing = await this.listingsService.recordSale(id, user.id, recordSaleDto);
        return new StandardResponse(compatibleListingAcknowledgement(listing, capability));
    }

    /**
     * The buyer of an accepted retail offer completes the sale (either party
     * may), at the accepted offer price. The seller is notified.
     */
    @Post(':id/complete-purchase')
    @UseGuards(SessionAuthGuard)
    @ApiCookieAuth()
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Buyer completes an accepted retail purchase',
        description: 'Only the accepted offer\'s buyer (or their dealership with MANAGE_OFFERS), only while Sale Pending, at the accepted price.',
    })
    @ApiParam({ name: 'id', description: 'UUID of the retail listing' })
    async completePurchase(
        @Param('id') id: string,
        @CurrentUser() user: any,
        @Headers('x-carmazium-damage-schema') capability?: string,
    ): Promise<StandardResponse<any>> {
        const listing = await this.listingsService.completeRetailSaleAsBuyer(id, user.id);
        return new StandardResponse(compatibleListingAcknowledgement(listing, capability));
    }


    @Post('purchase-sales/:saleId/confirm-collection')
    @UseGuards(SessionAuthGuard)
    @ApiCookieAuth()
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Registered buyer or authorised dealership staff confirms physical vehicle collection',
        description: 'The purchaser personally attests they paid the seller and physically received the car. Does not alter seller payment attestations, handover approvals, incentives or TradeXchange jobs.',
    })
    async confirmBuyerCollection(
        @Param('saleId') saleId: string,
        @CurrentUser() user: any,
    ): Promise<StandardResponse<any>> {
        return new StandardResponse(await this.listingsService.confirmVehicleCollectedByBuyer(saleId, user.id));
    }

    /**
     * Soft delete a listing
     * Requires authentication and ownership
     */
    @Delete(':id')
    @UseGuards(SessionAuthGuard)
    @ApiCookieAuth()
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Delete a listing (soft delete)',
        description: 'Soft deletes a listing by setting deletedAt. Requires authentication and ownership.',
    })
    @ApiParam({
        name: 'id',
        description: 'UUID of the listing',
        example: '123e4567-e89b-12d3-a456-426614174000',
    })
    @ApiResponse({
        status: 200,
        description: 'Listing deleted successfully',
    })
    @ApiResponse({
        status: 403,
        description: 'Forbidden - You do not own this listing',
    })
    @ApiResponse({
        status: 404,
        description: 'Listing not found',
    })
    async remove(
        @Param('id') id: string,
        @CurrentUser() user: any,
    ): Promise<StandardResponse<Listing>> {
        const listing = await this.listingsService.softDelete(id, user.id);
        return new StandardResponse(listing);
    }
}
