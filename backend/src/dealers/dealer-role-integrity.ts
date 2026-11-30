import { BadRequestException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** Provider capabilities are separate profiles; replacing a verified dealer's
 * primary role must not silently remove its auction permissions. */
export async function assertDealerRoleRetained(db: PrismaService, userId: string, role: UserRole) {
    if (role === 'DEALER' || role === 'ADMIN') return;
    const dealer = await db.dealerProfile.findUnique({ where: { userId },
        select: { isVerified: true, deletedAt: true } });
    if (dealer?.isVerified && !dealer.deletedAt) {
        throw new BadRequestException('This verified dealership must retain dealer access. Add service capabilities to the existing account instead of replacing its dealer role.');
    }
}
