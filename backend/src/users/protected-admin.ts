import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';

export const PROTECTED_ADMIN_MESSAGE =
    'This is a protected owner administrator account. It cannot be deleted, deactivated or demoted.';

/** Server-owned registry, never a user-editable JWT/profile metadata claim. */
export async function isProtectedAdmin(
    prisma: Pick<PrismaService, '$queryRaw'>,
    userId: string,
): Promise<boolean> {
    const rows = await prisma.$queryRaw<Array<{ protected: boolean }>>`
        SELECT EXISTS (
            SELECT 1 FROM carmazium_security.protected_admin_accounts
            WHERE user_id = ${userId}
        ) AS protected
    `;
    // An unavailable/incorrect registry must never silently allow erasure.
    if (typeof rows?.[0]?.protected !== 'boolean') {
        throw new ServiceUnavailableException('Account protection could not be checked. Please try again.');
    }
    return rows[0].protected;
}

export async function assertAccountNotProtected(
    prisma: Pick<PrismaService, '$queryRaw'>,
    userId: string,
): Promise<void> {
    if (await isProtectedAdmin(prisma, userId)) {
        throw new ForbiddenException(PROTECTED_ADMIN_MESSAGE);
    }
}
