import { MarketplaceRoutingBudgetService } from './marketplace-routing-budget.service';
import { ServiceCustomerPermissionsService } from './service-customer-permissions.service';
import { ServiceCustomerPermissionsController } from './service-customer-permissions.controller';
import { ServiceJobAlertsService } from './service-job-alerts.service';
import { Module } from '@nestjs/common';
import { DealersModule } from '../dealers/dealers.module';
import { BusinessOperatingBaseService } from './business-operating-base.service';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '../prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { EmailModule } from '../email/email.module';
import { PaymentsModule } from '../payments/payments.module';
import { ThrottlerModule } from '@nestjs/throttler';
import { ServicesService } from './services.service';
import { ServicesController } from './services.controller';
import { WarrantyEnquiriesController } from './warranty-enquiries.controller';
import { ServiceLeadsController } from './service-leads.controller';
import { ServiceLeadsService } from './service-leads.service';
import { AdminServicesController } from './admin-services.controller';
import { ServicesLifecycleService } from './services-lifecycle.service';
import { ContractorGuard } from './guards/contractor.guard';
import { ServiceOperationsService } from './service-operations.service';
import { ServiceOperationsController, AdminServiceOperationsController } from './service-operations.controller';
import { TradeTeamService } from './trade-team.service';
import { TradeTeamController } from './trade-team.controller';
import { MarketplaceOfferingsController } from './marketplace-offerings.controller';
import { MarketplaceCatalogueController } from './marketplace-catalogue.controller';
import { MarketplaceSavedProvidersController } from './marketplace-saved-providers.controller';
import { MarketplaceSavedProvidersService } from './marketplace-saved-providers.service';
import { MarketplaceBookingsService } from './marketplace-bookings.service';
import { MarketplaceReservationsService } from './marketplace-reservations.service';
import { MarketplaceCatalogueService } from './marketplace-catalogue.service';
import { MarketplaceOfferingsService } from './marketplace-offerings.service';
import { ProviderFeePolicyService } from './provider-fee-policy.service';
import { ProviderFeePolicyController } from './provider-fee-policy.controller';

/**
 * Trade Exchange service marketplace.
 *
 * Delivery/Inspection use PaymentsModule for checkout + Connect payout.
 * Finance/Warranty are matched enquiries handled by ServiceLeadsService and
 * deliberately create no Stripe payment.
 */
@Module({
    imports: [
        DealersModule,
        PrismaModule,
        ConfigModule,
        AuthModule,
        NotificationsModule,
        EmailModule,
        PaymentsModule,
        // Local provider scope makes @UseGuards(ThrottlerGuard) on the
        // TradeXchange controllers effective without rate-limiting unrelated
        // CarMazium modules globally.
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
    ],
    controllers: [
        ServicesController,
        ServiceLeadsController,
        WarrantyEnquiriesController,
        AdminServicesController,
        ServiceOperationsController,
        AdminServiceOperationsController,
        TradeTeamController,
        ServiceCustomerPermissionsController,
        MarketplaceOfferingsController,
        MarketplaceCatalogueController,
        MarketplaceSavedProvidersController,
        ProviderFeePolicyController,
    ],
    providers: [
        BusinessOperatingBaseService,
        ServicesService,
        ServiceLeadsService,
        ServiceOperationsService,
        ServicesLifecycleService,
        ServiceJobAlertsService,
        TradeTeamService,
        ServiceCustomerPermissionsService,
        MarketplaceOfferingsService,
        MarketplaceCatalogueService,
        MarketplaceSavedProvidersService,
        ProviderFeePolicyService,
        MarketplaceRoutingBudgetService,
        MarketplaceReservationsService,
        MarketplaceBookingsService,
        ContractorGuard,
    ],
    exports: [ServicesService, ServiceLeadsService, ServiceOperationsService, TradeTeamService],
})
export class ServicesModule { }
