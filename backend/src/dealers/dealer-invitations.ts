import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** Team membership is an account capability; it never changes the person's primary role. */
export async function acceptDealerInvitation(prisma: PrismaService, token: string, userId: string) {
    if (typeof token !== 'string' || !token.trim() || token.length > 256) {
        throw new BadRequestException('Use a valid invitation link or code.');
    }
    const invite = await prisma.dealerInvite.findUnique({
        where: { token },
        include: { dealerProfile: { include: { user: { select: { role: true, deletedAt: true } } } } },
    });
    if (!invite) throw new NotFoundException('Invitation not found or already used.');
    if (invite.expiresAt <= new Date()) throw new BadRequestException('This invitation has expired.');
    if (invite.dealerProfile.deletedAt || invite.dealerProfile.user.deletedAt || invite.dealerProfile.user.role !== 'DEALER') {
        throw new ForbiddenException('This employer no longer has active dealer access.');
    }
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.deletedAt) throw new NotFoundException('User not found.');
    if (user.email.toLowerCase().trim() !== invite.email.toLowerCase().trim()) {
        throw new ForbiddenException('This invitation was sent to a different email address. Please log in with the invited email.');
    }
    const key = { userId_dealerProfileId: { userId, dealerProfileId: invite.dealerProfileId } };
    const existing = await prisma.dealerStaff.findUnique({ where: key });
    try {
        // Consuming the token and adding/reactivating membership commit together.
        // A competing acceptance or an expired token rolls the entire batch back.
        await prisma.$transaction([
            prisma.dealerInvite.delete({
                where: { token, expiresAt: { gt: new Date() }, email: invite.email, dealerProfileId: invite.dealerProfileId, role: invite.role },
            }),
            prisma.dealerStaff.upsert({
                where: key,
                create: { userId, dealerProfileId: invite.dealerProfileId, role: invite.role },
                update: existing?.isActive ? {} : { isActive: true, role: invite.role },
            }),
        ]);
    } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
            throw new NotFoundException('Invitation expired or already used.');
        }
        throw error;
    }
    return {
        message: existing?.isActive
            ? 'You are already a staff member of this dealership.'
            : `You have successfully joined ${invite.dealerProfile.companyName}.`,
    };
}
