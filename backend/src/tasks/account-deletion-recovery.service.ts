import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';

/** Server-only recovery; each run is bounded, failed requests are never dropped. */
@Injectable()
export class AccountDeletionRecoveryService {
    private readonly logger = new Logger(AccountDeletionRecoveryService.name);
    static readonly BATCH_SIZE = 5;

    constructor(private readonly prisma: PrismaService, private readonly users: UsersService) { }

    @Cron('*/1 * * * *', { timeZone: 'UTC', waitForCompletion: true })
    async handleRetries(): Promise<void> {
        try {
            await this.retryPending();
        } catch {
            // Missing migration/DB connectivity fails closed, without logging
            // account data, provider errors or request/claim credentials.
            this.logger.error('Account deletion recovery could not read pending work.');
        }
    }

    async retryPending(): Promise<{ scanned: number; completed: number; deferred: number }> {
        const now = new Date();
        const requests = await this.prisma.accountDeletionRequest.findMany({
            where: {
                completedAt: null,
                nextAttemptAt: { lte: now },
                OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
            },
            select: { userId: true },
            orderBy: [{ nextAttemptAt: 'asc' }, { requestedAt: 'asc' }],
            take: AccountDeletionRecoveryService.BATCH_SIZE,
        });
        const result = { scanned: requests.length, completed: 0, deferred: 0 };
        for (const request of requests) {
            try {
                // The same atomic, token-fenced claim is used by the endpoint.
                // Another instance may have claimed this candidate meanwhile.
                if (await this.users.resumeAccountDeletion(request.userId)) result.completed++;
                else result.deferred++;
            } catch {
                result.deferred++;
            }
        }
        return result;
    }
}
