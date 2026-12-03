import { BusinessDashboardService } from './business-dashboard.service';
import { requestedDealerWorkspace } from '../dealers/dealer-workspace-context';
import { Controller, Get, UseGuards, ForbiddenException, Query, Put, Body, Header } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiCookieAuth } from '@nestjs/swagger';
import { DashboardService } from './dashboard.service';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { User, UserRole } from '@prisma/client';
import { StandardResponse } from '../listings/dto/response.dto';

@ApiTags('Dashboard')
@Controller('dashboard')
@UseGuards(SessionAuthGuard)
@ApiCookieAuth()
export class DashboardController {
    constructor(private readonly dashboardService: DashboardService, private readonly businessDashboard: BusinessDashboardService) { }

    @Get('business')
    @Header('Cache-Control', 'private, no-store')
    async getBusinessDashboard(@CurrentUser() user: User) {
        return new StandardResponse(await this.businessDashboard.get(user.id));
    }

    @Put('business/layout')
    @Header('Cache-Control', 'private, no-store')
    async saveBusinessDashboard(@CurrentUser() user: User, @Body() body: unknown) {
        return new StandardResponse(await this.businessDashboard.save(user.id, body));
    }

    @Get('unified')
    @ApiOperation({ summary: 'Get unified user dashboard data (Buyer + Seller)' })
    async getUnifiedDashboard(@CurrentUser() user: User) {
        const data = await this.dashboardService.getUnifiedDashboard(user.id);
        return new StandardResponse(data);
    }

    @Get('buyer')
    @ApiOperation({ summary: 'Get buyer dashboard data' })
    async getBuyerDashboard(
        @CurrentUser() user: User,
        @Query('period') period: '7d' | '30d' = '30d',
    ) {
        const data = await this.dashboardService.getBuyerDashboard(user.id, period);
        return new StandardResponse(data);
    }

    @Get('seller')
    @ApiOperation({ summary: 'Get seller dashboard data' })
    async getSellerDashboard(
        @CurrentUser() user: User,
        @Query('period') period: '7d' | '30d' = '30d',
    ) {
        const data = await this.dashboardService.getSellerDashboard(user.id, period);
        return new StandardResponse(data);
    }

    @Get('dealer')
    @ApiOperation({ summary: 'Get dealer dashboard data' })
    async getDealerDashboard(
        @CurrentUser() user: User,
        @Query('period') period?: '7d' | '30d',
        @Query('rangeValue') rangeValue?: string,
        @Query('rangeUnit') rangeUnit?: 'days' | 'months' | 'years',
        @Query('range') range?: 'all',
        @Query('from') from?: string,
        @Query('to') to?: string,
        @Query('compare') compare?: string,
    ) {
        if (user.role !== UserRole.DEALER && user.role !== UserRole.ADMIN && !requestedDealerWorkspace(user.id)?.startsWith('dealer:')) {
            throw new ForbiddenException('Only dealers can access this dashboard');
        }
        const data = await this.dashboardService.getDealerDashboard(user.id, {
            period,
            rangeValue: rangeValue ? Number(rangeValue) : undefined,
            rangeUnit,
            allTime: range === 'all',
            from,
            to,
            compare: compare === '1' || compare === 'true',
        });
        return new StandardResponse(data);
    }

    @Get('contractor')
    @ApiOperation({ summary: 'Get contractor dashboard data' })
    async getContractorDashboard(@CurrentUser() user: User) {
        if (user.role !== UserRole.CONTRACTOR && user.role !== UserRole.ADMIN) {
            throw new ForbiddenException('Only contractors can access this dashboard');
        }
        const data = await this.dashboardService.getContractorDashboard(user.id);
        return new StandardResponse(data);
    }

    @Get('finance')
    @UseGuards(RolesGuard)
    @Roles(UserRole.FINANCE_PARTNER)
    @ApiOperation({ summary: 'Get finance partner dashboard data' })
    async getFinanceDashboard(@CurrentUser() user: User) {
        const data = await this.dashboardService.getFinanceDashboard(user.id);
        return new StandardResponse(data);
    }

    @Get('insurance')
    @UseGuards(RolesGuard)
    @Roles(UserRole.INSURANCE_PARTNER)
    @ApiOperation({ summary: 'Get insurance partner dashboard data' })
    async getInsuranceDashboard(@CurrentUser() user: User) {
        const data = await this.dashboardService.getInsuranceDashboard(user.id);
        return new StandardResponse(data);
    }

    @Get('admin')
    @ApiOperation({ summary: 'Get admin dashboard data' })
    async getAdminDashboard(@CurrentUser() user: User) {
        if (user.role !== UserRole.ADMIN) {
            throw new ForbiddenException('Only admins can access this dashboard');
        }
        const data = await this.dashboardService.getAdminDashboard();
        return new StandardResponse(data);
    }
}
