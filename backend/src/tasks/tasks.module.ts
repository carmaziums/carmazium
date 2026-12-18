import { MarketplaceHealthService } from './marketplace-health.service';
import { Module } from '@nestjs/common';
import { ImageCleanupService } from './image-cleanup.service';
import { PrismaModule } from '../prisma/prisma.module';
import { ConfigModule } from '@nestjs/config';
import { FeaturedBoostModule } from '../featured-boost/featured-boost.module';
import { FeaturedBoostExpiryService } from './featured-boost-expiry.service';
import { AuctionLifecycleService } from './auction-lifecycle.service';
import { AuctionsModule } from '../auctions/auctions.module';
import { FreeListingsModule } from '../free-listings/free-listings.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { DeliveryModule } from '../delivery/delivery.module';
import { DeliveryExpiryService } from '../delivery/delivery-expiry.service';
import { EmailModule } from '../email/email.module';
import { DbBackupService } from './db-backup.service';
import { WatchlistReminderService } from './watchlist-reminder.service';
import { UnpaidAuctionFeeExpiryService } from './unpaid-auction-fee-expiry.service';
import { GuardedAuctionExpiryService } from './guarded-auction-expiry.service';
import { HpiPendingReminderService } from './hpi-pending-reminder.service';
import { UnverifiedAccountCleanupService } from './unverified-account-cleanup.service';
import { ValuationQuoteRetentionService } from './valuation-quote-retention.service';
import { ProvisionalAuctionReminderService } from './provisional-auction-reminder.service';
import { ProvisionalAuctionExpiryService } from './provisional-auction-expiry.service';
import { PurchaseSnapshotSweepService } from './purchase-snapshot-sweep.service';
import { UsersModule } from '../users/users.module';
import { AccountDeletionRecoveryService } from './account-deletion-recovery.service';

@Module({
    imports: [
        PrismaModule,
        ConfigModule,
        FeaturedBoostModule,
        AuctionsModule,
        NotificationsModule,
        DeliveryModule,
        EmailModule,
        FreeListingsModule,
        UsersModule,
    ],
    providers: [
        MarketplaceHealthService,
        ImageCleanupService,
        FeaturedBoostExpiryService,
        AuctionLifecycleService,
        DeliveryExpiryService,
        DbBackupService,
        WatchlistReminderService,
        GuardedAuctionExpiryService,
        UnpaidAuctionFeeExpiryService,
        HpiPendingReminderService,
        UnverifiedAccountCleanupService,
        ValuationQuoteRetentionService,
        ProvisionalAuctionReminderService,
        ProvisionalAuctionExpiryService,
        PurchaseSnapshotSweepService,
        AccountDeletionRecoveryService,
    ],
})
export class TasksModule { }
