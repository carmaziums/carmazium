import { BadRequestException, Body, Controller, Delete, Get, Header, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { StandardResponse } from '../listings/dto/response.dto';
import { MarketplaceSavedProvidersService } from './marketplace-saved-providers.service';

@Controller('services/marketplace/saved-providers')
@UseGuards(SessionAuthGuard, ThrottlerGuard)
export class MarketplaceSavedProvidersController {
    constructor(private readonly saved: MarketplaceSavedProvidersService) {}
    @Get()
    @Header('Cache-Control', 'private, no-store')
    async ids(@CurrentUser() user: { id: string }, @Query() query: Record<string, unknown>) {
        return new StandardResponse(await this.saved.ids(user.id, query));
    }
    @Get('providers')
    @Header('Cache-Control', 'private, no-store')
    async list(@CurrentUser() user: { id: string }, @Query() query: Parameters<MarketplaceSavedProvidersService['list']>[1]) {
        return new StandardResponse(await this.saved.list(user.id, query));
    }
    @Post('comparison')
    @Header('Cache-Control', 'private, no-store')
    @Throttle({ default: { limit: 5, ttl: 60_000 } })
    async compare(@CurrentUser() user: { id: string }, @Body() body: unknown, @Query() query: Record<string, unknown>) {
        this.noQuery(query);
        return new StandardResponse(await this.saved.compare(user.id, body));
    }
    @Put(':businessId')
    @Header('Cache-Control', 'private, no-store')
    @Throttle({ default: { limit: 30, ttl: 60_000 } })
    async save(@CurrentUser() user: { id: string }, @Param('businessId') businessId: string,
        @Body() body: unknown, @Query() query: Record<string, unknown>) {
        this.noQuery(query);
        return new StandardResponse(await this.saved.save(user.id, businessId, body));
    }
    @Delete(':businessId')
    @Header('Cache-Control', 'private, no-store')
    @Throttle({ default: { limit: 30, ttl: 60_000 } })
    async remove(@CurrentUser() user: { id: string }, @Param('businessId') businessId: string,
        @Body() body: unknown, @Query() query: Record<string, unknown>) {
        this.noQuery(query);
        return new StandardResponse(await this.saved.remove(user.id, businessId, body));
    }
    private noQuery(query: Record<string, unknown>) {
        if (Object.keys(query).length) throw new BadRequestException('Invalid saved provider filters.');
    }
}
