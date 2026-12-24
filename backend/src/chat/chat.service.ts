import { ConfigService } from '@nestjs/config';
import { serviceUnreadCounts, serviceMessageSides, markServiceMessagesRead } from './service-chat-messages';
import { ServiceCustomerActor, ServiceCustomerPermissionsService } from '../services/service-customer-permissions.service';
import { requestedDealerWorkspace } from '../dealers/dealer-workspace-context';
import { SupportMessageEvents } from './support-message-events';
import { supportReplyPlan, supportNeedsHumanReply, SUPPORT_ESCALATION_REPLIES, SUPPORT_UNAVAILABLE_REPLY, HUMAN_HANDOFF_REPLY, SUPPORT_HELP_OFFER } from './support-automatic-responses';
import { BadRequestException, Optional, Injectable, NotFoundException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { BlockChatRoomDto, CreateRoomDto, OpenDisputeDto, ReportChatMessageDto, SendChatAttachmentDto, SendMessageDto, UpdateChatReportDto } from './dto';
import { ChatContext, ChatReportStatus, DisputeStatus, Message, Prisma, ServicePaymentStatus, UserRole } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { messageInboxLink } from './chat-routing';
import { ChatAttachmentService } from './chat-attachment.service';
import { TradeTeamService } from '../services/trade-team.service';
import { DealersService } from '../dealers/dealers.service';
import { ChatContentSafetyService } from './chat-content-safety.service';
import { requestsHumanSupport, supportAutoReplyClientMessageId } from './mazium-support-policy';

/**
 * Chat service handling all chat room and message operations
 */
const DISPUTE_EVENT_PREFIX = '__CARMAZIUM_DISPUTE_EVENT_V1__:';

@Injectable()
export class ChatService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly notificationsService: NotificationsService,
        private readonly notificationsGateway: NotificationsGateway,
        private readonly chatAttachmentService: ChatAttachmentService,
        private readonly tradeTeamService: TradeTeamService,
        private readonly dealersService: DealersService,
        private readonly chatContentSafety: ChatContentSafetyService,
        @Optional() private readonly supportEvents?: SupportMessageEvents,
        @Optional() private readonly chatConfig: ConfigService = new ConfigService(),
    ) { }

    /**
     * Relations every room needs before it can be handed to the frontend —
     * shared so findOrCreateRoom/getRoom/getUserRooms never drift into
     * returning a bare row that's missing the computed `otherUser` the
     * frontend's ChatRoom type (and ChatWindow/ChatRoomList) require.
     */
    private readonly roomInclude = {
        initiator: {
            select: { id: true, firstName: true, lastName: true, profileImage: true, role: true },
        },
        participant: {
            select: { id: true, firstName: true, lastName: true, profileImage: true, role: true },
        },
        supportAssignedAdmin: {
            select: { id: true, firstName: true, lastName: true, email: true, profileImage: true },
        },
        disputeCase: {
            select: {
                id: true,
                sourceRoomId: true,
                chatRoomId: true,
                listingId: true,
                buyerId: true,
                sellerId: true,
                openedById: true,
                joinedAdminId: true,
                resolvedById: true,
                status: true,
                reason: true,
                adminJoinedAt: true,
                resolvedAt: true,
                createdAt: true,
                updatedAt: true,
                buyer: {
                    select: { id: true, firstName: true, lastName: true, email: true, profileImage: true, role: true },
                },
                seller: {
                    select: { id: true, firstName: true, lastName: true, email: true, profileImage: true, role: true },
                },
                joinedAdmin: {
                    select: { id: true, firstName: true, lastName: true, email: true, profileImage: true, role: true },
                },
            },
        },
        disputeAsSource: {
            select: {
                id: true,
                chatRoomId: true,
                status: true,
            },
        },
        blocks: {
            where: { revokedAt: null },
            select: {
                id: true,
                blockerId: true,
                blockedUserId: true,
                reason: true,
                createdAt: true,
            },
        },
        listing: {
            select: {
                id: true,
                title: true,
                slug: true,
                vrm: true,
                images: true,
                type: true,
                status: true,
                sellerId: true,
                deletedAt: true,
                price: true,
                auction: {
                    select: {
                        id: true,
                        status: true,
                        winnerId: true,
                        buyerFeePaid: true,
                        winningBidAmount: true,
                    },
                },
            },
        },
        serviceJob: {
            select: {
                id: true,
                title: true,
                status: true,
                serviceType: true,
                customerId: true,
                contractorId: true,
                contractor: {
                    select: {
                        id: true,
                        businessName: true,
                        userId: true,
                    },
                },
                payment: {
                    select: { status: true },
                },
            },
        },
    };

    /** Adds the computed `otherUser` field the frontend actually reads. */
    private withOtherUser<T extends {
        initiatorId: string;
        participantId?: string;
        context?: ChatContext;
        initiator: any;
        participant: any;
        // Loaded by roomInclude for DISPUTE rooms. Declared here because the
        // DISPUTE branch below reads it; without it the constraint silently
        // excluded the field and the read was a type error.
        disputeCase?: any;
    }>(
        room: T,
        userId: string,
        serviceCustomer = false,
    ) {
        let otherUser: any;
        if (room.initiatorId === userId) {
            otherUser = room.participant;
        } else if (room.participantId === userId) {
            otherUser = room.initiator;
        } else if (room.context === ChatContext.SUPPORT) {
            // Explicitly authorised support agents who are not one of the
            // canonical pair still see the customer, never another staff member.
            otherUser = room.initiator?.role === UserRole.ADMIN
                ? room.participant
                : room.initiator;
        } else if (room.context === ChatContext.DISPUTE) {
            // Joined admins see the buyer as the primary counterpart in the
            // generic two-party shell; disputeCase exposes both buyer + seller.
            otherUser = room.disputeCase?.buyer || room.initiator;
        } else if (room.context === ChatContext.SERVICE_JOB) {
            // Delegates retain actual identity while viewing the other business side.
            otherUser = serviceCustomer ? room.participant : room.initiator;
        } else {
            otherUser = room.initiator;
        }

        const blocks = Array.isArray((room as any).blocks)
            ? (room as any).blocks
            : [];
        const myBlock = blocks.find((block: any) => block.blockerId === userId);
        const canonicalMember =
            room.initiatorId === userId || room.participantId === userId;
        const blockableContext =
            room.context === ChatContext.RETAIL || room.context === ChatContext.AUCTION;

        const viewerRole =
            room.initiatorId === userId
                ? room.initiator?.role
                : room.participantId === userId
                    ? room.participant?.role
                    : room.context === ChatContext.DISPUTE &&
                        (room as any).disputeCase?.joinedAdminId === userId
                        ? UserRole.ADMIN
                        : null;
        const viewerIsAdmin = viewerRole === UserRole.ADMIN;

        // Never expose raw block records or internal support operations to
        // ordinary members. The admin support workspace fetches these fields
        // through the same room service, but member payloads must not reveal
        // assignment, tags, staff identity/email or closed-state metadata.
        const {
            blocks: _privateBlocks,
            supportAssignedAdmin,
            supportAssignedAdminId,
            supportTags,
            supportClosedAt,
            disputeCase,
            ...safeRoom
        } = room as any;

        // Dispute members need participant identity in the three-party UI, but
        // they do not need private contact addresses. Joined admins retain the
        // richer case payload because their access is explicit and audited.
        const stripEmail = (value: any) => {
            if (!value) return value;
            const { email: _email, ...rest } = value;
            return rest;
        };
        const safeDisputeCase = disputeCase && !viewerIsAdmin
            ? {
                ...disputeCase,
                buyer: stripEmail(disputeCase.buyer),
                seller: stripEmail(disputeCase.seller),
                joinedAdmin: stripEmail(disputeCase.joinedAdmin),
            }
            : disputeCase;

        return {
            ...safeRoom,
            ...(viewerIsAdmin
                ? {
                    supportAssignedAdmin,
                    supportAssignedAdminId,
                    supportTags,
                    supportClosedAt,
                }
                : {}),
            disputeCase: safeDisputeCase,
            otherUser,
            ...(room.context === ChatContext.SERVICE_JOB ? { serviceViewerSide: serviceCustomer || room.initiatorId === userId ? 'customer' : 'provider' } : {}),
            chatBlocked: blocks.length > 0,
            blockedByMe: !!myBlock,
            blockReason: myBlock?.reason ?? null,
            canBlockChat: canonicalMember && blockableContext && blocks.length === 0,
            canUnblockChat: canonicalMember && blockableContext && !!myBlock,
        };
    }

    private supportCustomerId(room: any): string | null {
        if (room.context !== ChatContext.SUPPORT) return null;
        if (room.initiator?.role === UserRole.ADMIN) return room.participantId;
        if (room.participant?.role === UserRole.ADMIN) return room.initiatorId;
        return null;
    }

    private supportCanonicalAdminId(room: any): string | null {
        if (room.context !== ChatContext.SUPPORT) return null;
        if (room.initiator?.role === UserRole.ADMIN) return room.initiatorId;
        if (room.participant?.role === UserRole.ADMIN) return room.participantId;
        return null;
    }

    private async canAccessServiceJob(
        job: any,
        userId: string,
        action: 'view' | 'chat' = 'view',
    ): Promise<boolean> {
        if (!job?.customerId) return false;
        if (await this.serviceCustomer(userId, job.customerId, job.id)) return true;
        return this.canAccessServiceProvider(job, userId, action);
    }

    private async canAccessServiceProvider(job: any, userId: string, action: 'view' | 'chat' = 'view') {
        if (!job?.contractorId) return false;
        if (job.contractor?.userId === userId && requestedDealerWorkspace(userId) === undefined) return true;

        const actor = await this.tradeTeamService.tryResolveActor(userId);
        if (
            !actor ||
            actor.contractorProfileId !== job.contractorId ||
            !actor.allowedServiceTypes.includes(job.serviceType)
        ) {
            return false;
        }
        if (!actor.isStaff) return true;
        return action === 'chat' ? actor.canChat : actor.canView;
    }

    private customerPermissions() { return new ServiceCustomerPermissionsService(this.prisma, this.chatConfig); }

    private async serviceCustomer(userId: string, customerId?: string, jobId?: string): Promise<ServiceCustomerActor | null> {
        try { return jobId ? await this.customerPermissions().job(userId, 'BOOK', jobId, undefined, customerId) : await this.customerPermissions().runtime(userId, 'BOOK', undefined, customerId); }
        catch (error) { if (error instanceof ForbiddenException) return null; throw error; }
    }

    private serviceRoomIdentityMatches(room: any): boolean {
        return !!room.serviceJob?.customerId && room.initiatorId === room.serviceJob.customerId &&
            (!room.serviceJob.contractor?.userId || room.participantId === room.serviceJob.contractor.userId);
    }

    private assertServiceRoomIdentity(room: any): void {
        if (!this.serviceRoomIdentityMatches(room)) {
            throw new ForbiddenException('Service conversation participants changed. Please contact support.');
        }
    }

    private assertServiceJobPaid(job: any): void {
        if (
            !job?.contractorId ||
            !job?.contractor?.userId ||
            !job?.payment ||
            ![ServicePaymentStatus.PAID, ServicePaymentStatus.RELEASED].includes(job.payment.status)
        ) {
            throw new ForbiddenException(
                'Service job chat opens after CarMazium has confirmed payment.',
            );
        }
    }

    private async serviceActorForRooms(userId: string) {
        try {
            return await this.tradeTeamService.tryResolveActor(userId);
        } catch {
            return null;
        }
    }

    private async actorRole(userId: string): Promise<UserRole | null> {
        const actor = await this.prisma.user.findUnique({
            where: { id: userId },
            select: { role: true, deletedAt: true },
        });
        return actor && !actor.deletedAt ? actor.role : null;
    }

    private canonicalPair(userA: string, userB: string): [string, string] {
        return userA < userB ? [userA, userB] : [userB, userA];
    }

    private conversationKey(
        context: ChatContext,
        scopeId: string,
        userA: string,
        userB: string,
    ): string {
        const [firstUserId, secondUserId] = this.canonicalPair(userA, userB);
        return `${context}:${scopeId}:${firstUserId}:${secondUserId}`;
    }

    private async loadUsers(userId: string, participantId: string) {
        const users = await this.prisma.user.findMany({
            where: { id: { in: [userId, participantId] }, deletedAt: null },
            select: { id: true, role: true },
        });
        if (users.length !== 2) {
            throw new NotFoundException('Chat participant not found');
        }
        return users;
    }

    private async loadListingPolicy(listingId: string) {
        const listing = await this.prisma.listing.findUnique({
            where: { id: listingId },
            select: {
                id: true,
                sellerId: true,
                type: true,
                status: true,
                deletedAt: true,
                auction: {
                    select: {
                        id: true,
                        status: true,
                        winnerId: true,
                        buyerFeePaid: true,
                    },
                },
                offers: {
                    where: { status: 'ACCEPTED' },
                    orderBy: { updatedAt: 'desc' },
                    take: 1,
                    select: { buyerId: true },
                },
                sale: {
                    select: { buyerId: true },
                },
            },
        });

        if (!listing) {
            throw new NotFoundException('Listing not found');
        }
        return listing;
    }

    private pairMatches(
        initiatorId: string,
        participantId: string,
        userA: string,
        userB: string,
    ): boolean {
        const [roomA, roomB] = this.canonicalPair(initiatorId, participantId);
        const [expectedA, expectedB] = this.canonicalPair(userA, userB);
        return roomA === expectedA && roomB === expectedB;
    }

    private async resolveConversationRequest(
        userId: string,
        participantId: string,
        listingId?: string,
    ): Promise<{
        context: ChatContext;
        conversationKey: string;
        listingId: string | null;
        listing: any | null;
        users: Array<{ id: string; role: string }>;
    }> {
        if (userId === participantId) {
            throw new BadRequestException('You cannot create a chat with yourself');
        }

        const users = await this.loadUsers(userId, participantId);

        if (listingId) {
            const listing = await this.loadListingPolicy(listingId);
            const context = listing.type === 'AUCTION' ? ChatContext.AUCTION : ChatContext.RETAIL;
            const scopeId = context === ChatContext.AUCTION
                ? listing.auction?.id ?? listing.id
                : listing.id;

            return {
                context,
                conversationKey: this.conversationKey(context, scopeId, userId, participantId),
                listingId,
                listing,
                users,
            };
        }

        const admins = users.filter((user) => user.role === UserRole.ADMIN);
        const customers = users.filter((user) => user.role !== UserRole.ADMIN);
        if (admins.length !== 1 || customers.length !== 1) {
            throw new ForbiddenException(
                'Direct chat requires one CarMazium admin and one member.',
            );
        }

        return {
            context: ChatContext.SUPPORT,
            conversationKey: `SUPPORT:CARMAZIUM:${customers[0].id}`,
            listingId: null,
            listing: null,
            users,
        };
    }

    private assertAuctionPolicy(
        listing: any,
        initiatorId: string,
        participantId: string,
    ): void {
        if (
            listing.deletedAt ||
            !listing.sellerId ||
            !listing.auction ||
            listing.auction.status !== 'ENDED' ||
            !listing.auction.winnerId ||
            !listing.auction.buyerFeePaid
        ) {
            throw new ForbiddenException(
                'Auction chat opens only after the auction has ended and the winner has paid the £125 CarMazium fee.',
            );
        }

        if (!this.pairMatches(
            initiatorId,
            participantId,
            listing.sellerId,
            listing.auction.winnerId,
        )) {
            throw new ForbiddenException(
                'Only the auction winner and seller can use this conversation.',
            );
        }
    }

    private acceptedRetailBuyerId(listing: any): string | null {
        return listing.offers?.[0]?.buyerId ?? listing.sale?.buyerId ?? null;
    }

    private assertRetailPair(listing: any, initiatorId: string, participantId: string): string {
        if (!listing.sellerId) {
            throw new ForbiddenException('This listing does not have a seller available for chat.');
        }

        if (initiatorId !== listing.sellerId && participantId !== listing.sellerId) {
            throw new ForbiddenException('Vehicle chat must be with the listing seller.');
        }

        return initiatorId === listing.sellerId ? participantId : initiatorId;
    }

    private assertCanCreateRetailConversation(
        listing: any,
        userId: string,
        participantId: string,
    ): void {
        if (listing.deletedAt) {
            throw new ForbiddenException('This listing is no longer active.');
        }

        const buyerId = this.assertRetailPair(listing, userId, participantId);

        if (listing.status === 'ACTIVE') {
            if (userId === listing.sellerId) {
                throw new ForbiddenException(
                    'A new retail enquiry must be started by the buyer.',
                );
            }
            return;
        }

        if (listing.status === 'OFFER_ACCEPTED') {
            const acceptedBuyerId = this.acceptedRetailBuyerId(listing);
            if (!acceptedBuyerId || acceptedBuyerId !== buyerId) {
                throw new ForbiddenException(
                    'This vehicle is sale pending. Only the accepted buyer and seller can start this conversation.',
                );
            }
            return;
        }

        if (listing.status === 'SOLD') {
            throw new ForbiddenException(
                'New conversations cannot be started after a vehicle is sold.',
            );
        }

        throw new ForbiddenException('This listing is not available for new conversations.');
    }

    private assertCanMessageRetailConversation(
        listing: any,
        initiatorId: string,
        participantId: string,
    ): void {
        if (listing.deletedAt) {
            throw new ForbiddenException('This listing is no longer active. The conversation is read-only.');
        }

        const buyerId = this.assertRetailPair(listing, initiatorId, participantId);

        if (listing.status === 'ACTIVE') {
            return;
        }

        if (listing.status === 'OFFER_ACCEPTED') {
            const acceptedBuyerId = this.acceptedRetailBuyerId(listing);
            if (acceptedBuyerId === buyerId) {
                return;
            }
            throw new ForbiddenException(
                'This vehicle is sale pending. Only the accepted buyer and seller can continue messaging.',
            );
        }

        if (listing.status === 'SOLD') {
            const completedBuyerId = listing.sale?.buyerId ?? this.acceptedRetailBuyerId(listing);
            if (completedBuyerId && completedBuyerId === buyerId) {
                return;
            }
            throw new ForbiddenException(
                'This vehicle has been sold. Only the completed buyer and seller can continue this conversation.',
            );
        }

        throw new ForbiddenException(
            'This listing is no longer active. The conversation is read-only.',
        );
    }

    private async assertConversationCanBeCreated(
        resolved: {
            context: ChatContext;
            conversationKey: string;
            listingId: string | null;
            listing: any | null;
            users: Array<{ id: string; role: string }>;
        },
        userId: string,
        participantId: string,
    ): Promise<void> {
        if (resolved.context === ChatContext.SUPPORT) {
            return;
        }
        if (!resolved.listing) {
            throw new ForbiddenException('Conversation context is incomplete.');
        }
        if (resolved.context === ChatContext.AUCTION) {
            this.assertAuctionPolicy(resolved.listing, userId, participantId);
            return;
        }
        if (resolved.context === ChatContext.RETAIL) {
            this.assertCanCreateRetailConversation(resolved.listing, userId, participantId);
            return;
        }
        throw new ForbiddenException('This conversation type cannot be created directly.');
    }

    /**
     * Find or create a context-specific conversation.
     * A buyer/seller pair may have separate rooms for separate vehicles, while
     * the database-level conversationKey prevents duplicate rooms for the same
     * context under concurrent requests.
     */
    async findOrCreateRoom(userId: string, dto: CreateRoomDto) {
        const { participantId, listingId } = dto;
        const resolved = await this.resolveConversationRequest(userId, participantId, listingId);

        const existingRoom = await this.prisma.chatRoom.findUnique({
            where: { conversationKey: resolved.conversationKey },
            include: this.roomInclude,
        });

        if (existingRoom && !existingRoom.deletedAt) {
            await this.assertCanMessageRoom(existingRoom.id, userId);
            return this.withOtherUser(existingRoom, userId);
        }

        await this.assertConversationCanBeCreated(resolved, userId, participantId);

        const room = await this.prisma.chatRoom.upsert({
            where: { conversationKey: resolved.conversationKey },
            update: {
                deletedAt: null,
            },
            create: {
                initiatorId: userId,
                participantId,
                listingId: resolved.listingId,
                context: resolved.context,
                conversationKey: resolved.conversationKey,
                supportAssignedAdminId: resolved.context === ChatContext.SUPPORT
                    ? resolved.users.find((candidate) => candidate.role === UserRole.ADMIN)?.id
                    : undefined,
            },
            include: this.roomInclude,
        });

        return this.withOtherUser(room, userId);
    }

    /**
     * Get or create the current user's conversation with the official
     * CarMazium support account.
     */
    async findOrCreateSupportRoom(userId: string) {
        const supportAccount = await this.prisma.user.findFirst({
            where: { role: 'ADMIN', deletedAt: null },
            select: { id: true },
            orderBy: { createdAt: 'asc' },
        });

        if (!supportAccount) {
            throw new NotFoundException('Support is not available right now.');
        }
        if (supportAccount.id === userId) {
            throw new ForbiddenException('You are the support account.');
        }

        return this.findOrCreateRoom(userId, { participantId: supportAccount.id });
    }

    /**
     * Get or create the private customer/provider conversation for a paid
     * TradeXchange service job. The room belongs to the job, not merely the
     * two users, so every delivery/inspection engagement keeps its own history.
     */
    async findOrCreateServiceJobRoom(jobId: string, userId: string) {
        const job = await this.prisma.serviceJob.findUnique({
            where: { id: jobId },
            select: {
                id: true,
                title: true,
                status: true,
                serviceType: true,
                customerId: true,
                contractorId: true,
                contractor: {
                    select: {
                        id: true,
                        userId: true,
                        businessName: true,
                    },
                },
                payment: { select: { status: true } },
            },
        });

        if (!job) throw new NotFoundException('Service job not found.');
        if (!(await this.canAccessServiceJob(job, userId, 'chat'))) {
            throw new ForbiddenException('Your business role does not allow access to this service job chat.');
        }
        this.assertServiceJobPaid(job);

        const conversationKey = `SERVICE_JOB:${job.id}`;
        const customer = await this.serviceCustomer(userId, job.customerId);
        const persist = (db: PrismaService | Prisma.TransactionClient) => db.chatRoom.upsert({
            where: { conversationKey },
            update: { deletedAt: null },
            create: {
                initiatorId: job.customerId,
                participantId: job.contractor!.userId,
                serviceJobId: job.id,
                context: ChatContext.SERVICE_JOB,
                conversationKey,
            },
            include: this.roomInclude,
        });

        const room = await this.prisma.$transaction(async tx => {
            const actor = customer ? await this.customerPermissions().job(userId, 'BOOK', job.id, tx, job.customerId) : null;
            await tx.$queryRaw(Prisma.sql`SELECT id FROM service_jobs WHERE id = ${job.id} FOR SHARE`);
            const current = await tx.serviceJob.findUnique({ where: { id: job.id }, include: { contractor: true, payment: true } });
            if (!current || current.customerId !== job.customerId || current.contractorId !== job.contractorId) throw new ForbiddenException('Job participants changed.');
            this.assertServiceJobPaid(current);
            if (!actor && !(await this.canAccessServiceProvider(current, userId, 'chat'))) throw new ForbiddenException('Service chat permission changed.');
            const result = await persist(tx);
            this.assertServiceRoomIdentity(result);
            if (actor) await this.customerPermissions().audit(tx, actor, 'CUSTOMER_CHAT_OPENED', result.id);
            return result;
        });
        const actor = !customer ? await this.tradeTeamService.tryResolveActor(userId) : null;
        if (actor?.isStaff) {
            await this.tradeTeamService.logAction(actor, job.id, 'CHAT_OPENED');
        }
        if (customer) await this.customerPermissions().job(userId, 'BOOK', job.id, undefined, job.customerId);
        return this.withOtherUser(room, userId, !!customer);
    }

    /**
     * Candidate users only: every socket must still pass getRoom in its own
     * workspace. Customer colleagues come from the immutable purchase scope,
     * never merely from the customer's ownership of a dealership.
     */
    async getServiceRoomSubscriberCandidates(roomId: string): Promise<string[]> {
        const room = await this.prisma.chatRoom.findUnique({
            where: { id: roomId },
            select: {
                context: true, deletedAt: true, initiatorId: true, participantId: true,
                serviceJob: { select: {
                    customerId: true,
                    contractor: { select: { userId: true } },
                    marketplaceBooking: { select: { hold: { select: { quotation: {
                        select: { customerId: true, details: true },
                    } } } } },
                } },
            },
        });
        if (!room || room.deletedAt || room.context !== ChatContext.SERVICE_JOB ||
            !room.serviceJob?.contractor?.userId || !this.serviceRoomIdentityMatches(room)) return [];

        const businesses: Prisma.DealerProfileWhereInput[] = [{ userId: room.participantId }];
        const quotation = room.serviceJob.marketplaceBooking?.hold.quotation;
        const details = quotation?.details as Record<string, unknown> | null | undefined;
        const workspace = details?.purchaseWorkspace;
        if (quotation?.customerId === room.initiatorId &&
            typeof workspace === 'string' && workspace.startsWith('dealer:') && workspace.length > 7) {
            businesses.push({ id: workspace.slice(7), userId: room.initiatorId });
        }
        const staff = await this.prisma.dealerStaff.findMany({
            where: {
                isActive: true,
                user: { deletedAt: null },
                dealerProfile: { deletedAt: null, user: { deletedAt: null }, OR: businesses },
            },
            select: { userId: true },
        });
        return [...new Set([room.initiatorId, room.participantId, ...staff.map(member => member.userId)])];
    }

    private disputeEventContent(
        type: 'OPENED' | 'ADMIN_JOINED' | 'RESOLVED',
        payload: Record<string, unknown> = {},
    ) {
        return DISPUTE_EVENT_PREFIX + JSON.stringify({ type, ...payload });
    }

    private async notifyDisputeParticipant(
        userId: string,
        role: UserRole,
        roomId: string,
        type: string,
        title: string,
        message: string,
        disputeId: string,
    ) {
        try {
            const notification = await this.notificationsService.create({
                userId,
                type,
                title,
                message,
                link: messageInboxLink(role, roomId),
                data: { roomId, disputeId },
            });
            this.notificationsGateway.sendNotification(userId, notification);
        } catch (error: any) {
            console.warn(
                `[ChatService] Failed to notify dispute participant ${userId}: ${error?.message}`,
            );
        }
    }

    /**
     * Open one dispute case from an existing vehicle conversation. The original
     * RETAIL/AUCTION thread stays private; the dispute gets its own room.
     */
    async openDispute(
        sourceRoomId: string,
        userId: string,
        dto: OpenDisputeDto,
    ) {
        const sourceRoom: any = await this.getRoom(sourceRoomId, userId);
        if (
            sourceRoom.context !== ChatContext.RETAIL &&
            sourceRoom.context !== ChatContext.AUCTION
        ) {
            throw new BadRequestException(
                'A dispute can only be opened from a vehicle transaction conversation.',
            );
        }
        if (
            sourceRoom.initiatorId !== userId &&
            sourceRoom.participantId !== userId
        ) {
            throw new ForbiddenException('Only the buyer or seller can open this dispute.');
        }
        if (!sourceRoom.listingId || !sourceRoom.listing?.sellerId) {
            throw new BadRequestException('This conversation does not have a valid vehicle seller.');
        }
        if (
            sourceRoom.context === ChatContext.RETAIL &&
            !['OFFER_ACCEPTED', 'SOLD'].includes(sourceRoom.listing.status)
        ) {
            throw new BadRequestException(
                'Retail disputes are available after an offer has been accepted or the vehicle has been sold.',
            );
        }

        const sellerId = sourceRoom.listing.sellerId;
        if (
            sourceRoom.initiatorId !== sellerId &&
            sourceRoom.participantId !== sellerId
        ) {
            throw new BadRequestException(
                'The source conversation no longer matches the vehicle seller.',
            );
        }
        const buyerId = sourceRoom.initiatorId === sellerId
            ? sourceRoom.participantId
            : sourceRoom.initiatorId;

        const existingCase = await this.prisma.disputeCase.findUnique({
            where: { sourceRoomId },
        });
        if (existingCase) {
            return {
                room: await this.getRoom(existingCase.chatRoomId, userId),
                dispute: existingCase,
                eventMessage: null,
                created: false,
            };
        }

        const reason = dto.reason?.trim() || null;

        try {
            const created = await this.prisma.$transaction(async (tx) => {
                const disputeRoom = await tx.chatRoom.create({
                    data: {
                        initiatorId: buyerId,
                        participantId: sellerId,
                        listingId: sourceRoom.listingId,
                        context: ChatContext.DISPUTE,
                        conversationKey: `DISPUTE:${sourceRoomId}`,
                    },
                });

                const dispute = await tx.disputeCase.create({
                    data: {
                        sourceRoomId,
                        chatRoomId: disputeRoom.id,
                        listingId: sourceRoom.listingId,
                        buyerId,
                        sellerId,
                        openedById: userId,
                        reason,
                    },
                });

                await tx.disputeReadState.createMany({
                    data: [
                        {
                            disputeId: dispute.id,
                            userId: buyerId,
                            lastReadAt: userId === buyerId ? new Date() : null,
                        },
                        {
                            disputeId: dispute.id,
                            userId: sellerId,
                            lastReadAt: userId === sellerId ? new Date() : null,
                        },
                    ],
                });

                const eventMessage = await tx.message.create({
                    data: {
                        chatRoomId: disputeRoom.id,
                        senderId: userId,
                        content: this.disputeEventContent('OPENED', {
                            disputeId: dispute.id,
                            reason,
                        }),
                    },
                    include: this.messageInclude,
                });

                await tx.chatRoom.update({
                    where: { id: disputeRoom.id },
                    data: { updatedAt: new Date() },
                });

                const hydratedRoom = await tx.chatRoom.findUnique({
                    where: { id: disputeRoom.id },
                    include: this.roomInclude,
                });

                return { dispute, eventMessage, hydratedRoom };
            });

            if (!created.hydratedRoom) {
                throw new NotFoundException('Dispute conversation could not be created.');
            }

            const otherId = userId === buyerId ? sellerId : buyerId;
            const otherRole = sourceRoom.initiatorId === otherId
                ? sourceRoom.initiator.role
                : sourceRoom.participant.role;
            await this.notifyDisputeParticipant(
                otherId,
                otherRole as UserRole,
                created.dispute.chatRoomId,
                'DISPUTE_OPENED',
                'Vehicle dispute opened',
                'A dispute has been opened for your CarMazium vehicle transaction.',
                created.dispute.id,
            );

            const admins = await this.prisma.user.findMany({
                where: { role: UserRole.ADMIN, deletedAt: null },
                select: { id: true },
            });
            for (const admin of admins) {
                try {
                    const notification = await this.notificationsService.create({
                        userId: admin.id,
                        type: 'DISPUTE_OPENED',
                        title: 'New vehicle dispute',
                        message: sourceRoom.listing?.title
                            ? `A dispute was opened for ${sourceRoom.listing.title}.`
                            : 'A new vehicle dispute requires review.',
                        link: `/dashboard/admin/messages?mode=disputes&dispute=${created.dispute.id}`,
                        data: {
                            disputeId: created.dispute.id,
                            roomId: created.dispute.chatRoomId,
                            sourceRoomId,
                        },
                    });
                    this.notificationsGateway.sendNotification(admin.id, notification);
                } catch (error: any) {
                    console.warn(
                        `[ChatService] Failed to notify admin ${admin.id} of dispute: ${error?.message}`,
                    );
                }
            }

            return {
                room: this.withOtherUser(created.hydratedRoom, userId),
                dispute: created.dispute,
                eventMessage: created.eventMessage,
                created: true,
            };
        } catch (error) {
            if (
                error instanceof Prisma.PrismaClientKnownRequestError &&
                error.code === 'P2002'
            ) {
                const concurrent = await this.prisma.disputeCase.findUnique({
                    where: { sourceRoomId },
                });
                if (concurrent) {
                    return {
                        room: await this.getRoom(concurrent.chatRoomId, userId),
                        dispute: concurrent,
                        eventMessage: null,
                        created: false,
                    };
                }
            }
            throw error;
        }
    }

    async listDisputes(
        page = 1,
        limit = 30,
        status?: string,
        search?: string,
    ) {
        const safePage = Math.max(page, 1);
        const safeLimit = Math.min(Math.max(limit, 1), 100);
        const where: Prisma.DisputeCaseWhereInput = {};

        if (status) {
            if (!Object.values(DisputeStatus).includes(status as DisputeStatus)) {
                throw new BadRequestException('Unknown dispute status.');
            }
            where.status = status as DisputeStatus;
        }

        const cleanSearch = search?.trim();
        if (cleanSearch) {
            where.OR = [
                { listing: { title: { contains: cleanSearch, mode: 'insensitive' } } },
                { buyer: { email: { contains: cleanSearch, mode: 'insensitive' } } },
                { seller: { email: { contains: cleanSearch, mode: 'insensitive' } } },
                { reason: { contains: cleanSearch, mode: 'insensitive' } },
            ];
        }

        const include = {
            listing: {
                select: {
                    id: true,
                    title: true,
                    slug: true,
                    images: true,
                    type: true,
                    status: true,
                },
            },
            buyer: {
                select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    email: true,
                    profileImage: true,
                    role: true,
                },
            },
            seller: {
                select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    email: true,
                    profileImage: true,
                    role: true,
                },
            },
            openedBy: {
                select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    email: true,
                    role: true,
                },
            },
            joinedAdmin: {
                select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    email: true,
                    profileImage: true,
                },
            },
            resolvedBy: {
                select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    email: true,
                },
            },
            chatRoom: {
                select: {
                    id: true,
                    updatedAt: true,
                    messages: {
                        orderBy: { createdAt: 'desc' as const },
                        take: 1,
                        select: {
                            id: true,
                            content: true,
                            senderId: true,
                            createdAt: true,
                        },
                    },
                },
            },
        };

        const [data, total] = await Promise.all([
            this.prisma.disputeCase.findMany({
                where,
                include,
                orderBy: { createdAt: 'desc' },
                skip: (safePage - 1) * safeLimit,
                take: safeLimit,
            }),
            this.prisma.disputeCase.count({ where }),
        ]);

        return {
            data,
            pagination: {
                total,
                page: safePage,
                limit: safeLimit,
                totalPages: Math.ceil(total / safeLimit),
            },
        };
    }

    async joinDispute(disputeId: string, adminId: string) {
        const role = await this.actorRole(adminId);
        if (role !== UserRole.ADMIN) {
            throw new ForbiddenException('Only an active CarMazium admin can join a dispute.');
        }

        const existing = await this.prisma.disputeCase.findUnique({
            where: { id: disputeId },
        });
        if (!existing) {
            throw new NotFoundException('Dispute not found.');
        }
        if (existing.joinedAdminId === adminId) {
            return {
                room: await this.getRoom(existing.chatRoomId, adminId),
                eventMessage: null,
                joined: false,
            };
        }
        if (existing.status !== DisputeStatus.OPEN) {
            throw new BadRequestException('Only an open dispute can be joined.');
        }
        if (existing.joinedAdminId) {
            throw new BadRequestException('This dispute is already assigned to another admin.');
        }

        const result = await this.prisma.$transaction(async (tx) => {
            const claim = await tx.disputeCase.updateMany({
                where: {
                    id: disputeId,
                    status: DisputeStatus.OPEN,
                    joinedAdminId: null,
                },
                data: {
                    joinedAdminId: adminId,
                    adminJoinedAt: new Date(),
                },
            });
            if (claim.count !== 1) {
                throw new BadRequestException('This dispute was claimed by another admin.');
            }

            const dispute = await tx.disputeCase.findUnique({
                where: { id: disputeId },
            });
            if (!dispute) {
                throw new NotFoundException('Dispute not found.');
            }

            await tx.disputeReadState.upsert({
                where: {
                    disputeId_userId: {
                        disputeId,
                        userId: adminId,
                    },
                },
                update: {},
                create: {
                    disputeId,
                    userId: adminId,
                    lastReadAt: null,
                },
            });

            const eventMessage = await tx.message.create({
                data: {
                    chatRoomId: dispute.chatRoomId,
                    senderId: adminId,
                    content: this.disputeEventContent('ADMIN_JOINED', {
                        disputeId,
                    }),
                },
                include: this.messageInclude,
            });
            await tx.chatRoom.update({
                where: { id: dispute.chatRoomId },
                data: { updatedAt: new Date() },
            });

            const room = await tx.chatRoom.findUnique({
                where: { id: dispute.chatRoomId },
                include: this.roomInclude,
            });
            return { dispute, eventMessage, room };
        });

        if (!result.room) {
            throw new NotFoundException('Dispute conversation not found.');
        }

        for (const participant of [
            { id: result.dispute.buyerId, role: result.room.initiatorId === result.dispute.buyerId ? result.room.initiator.role : result.room.participant.role },
            { id: result.dispute.sellerId, role: result.room.initiatorId === result.dispute.sellerId ? result.room.initiator.role : result.room.participant.role },
        ]) {
            await this.notifyDisputeParticipant(
                participant.id,
                participant.role as UserRole,
                result.dispute.chatRoomId,
                'DISPUTE_ADMIN_JOINED',
                'CarMazium joined your dispute',
                'A CarMazium support agent has joined the dispute conversation.',
                result.dispute.id,
            );
        }

        return {
            room: this.withOtherUser(result.room, adminId),
            eventMessage: result.eventMessage,
            joined: true,
        };
    }

    async resolveDispute(disputeId: string, adminId: string) {
        const role = await this.actorRole(adminId);
        if (role !== UserRole.ADMIN) {
            throw new ForbiddenException('Only an active CarMazium admin can resolve a dispute.');
        }

        const current = await this.prisma.disputeCase.findUnique({
            where: { id: disputeId },
        });
        if (!current) {
            throw new NotFoundException('Dispute not found.');
        }
        if (current.status === DisputeStatus.RESOLVED) {
            return {
                room: await this.getRoom(current.chatRoomId, adminId),
                eventMessage: null,
                resolved: false,
            };
        }
        if (current.joinedAdminId !== adminId) {
            throw new ForbiddenException(
                'Only the admin who joined this dispute can resolve it.',
            );
        }

        const result = await this.prisma.$transaction(async (tx) => {
            const resolution = await tx.disputeCase.updateMany({
                where: {
                    id: disputeId,
                    status: DisputeStatus.OPEN,
                    joinedAdminId: adminId,
                },
                data: {
                    status: DisputeStatus.RESOLVED,
                    resolvedById: adminId,
                    resolvedAt: new Date(),
                },
            });
            if (resolution.count !== 1) {
                throw new BadRequestException('This dispute changed before it could be resolved.');
            }

            const dispute = await tx.disputeCase.findUnique({
                where: { id: disputeId },
            });
            if (!dispute) {
                throw new NotFoundException('Dispute not found.');
            }

            const eventMessage = await tx.message.create({
                data: {
                    chatRoomId: dispute.chatRoomId,
                    senderId: adminId,
                    content: this.disputeEventContent('RESOLVED', {
                        disputeId,
                    }),
                },
                include: this.messageInclude,
            });
            await tx.chatRoom.update({
                where: { id: dispute.chatRoomId },
                data: { updatedAt: new Date() },
            });

            const room = await tx.chatRoom.findUnique({
                where: { id: dispute.chatRoomId },
                include: this.roomInclude,
            });
            return { dispute, eventMessage, room };
        });

        if (!result.room) {
            throw new NotFoundException('Dispute conversation not found.');
        }

        for (const participant of [
            { id: result.dispute.buyerId, role: result.room.initiatorId === result.dispute.buyerId ? result.room.initiator.role : result.room.participant.role },
            { id: result.dispute.sellerId, role: result.room.initiatorId === result.dispute.sellerId ? result.room.initiator.role : result.room.participant.role },
        ]) {
            await this.notifyDisputeParticipant(
                participant.id,
                participant.role as UserRole,
                result.dispute.chatRoomId,
                'DISPUTE_RESOLVED',
                'Vehicle dispute resolved',
                'CarMazium has marked this dispute as resolved. The transcript remains available.',
                result.dispute.id,
            );
        }

        return {
            room: this.withOtherUser(result.room, adminId),
            eventMessage: result.eventMessage,
            resolved: true,
        };
    }

    async blockRoom(
        roomId: string,
        userId: string,
        dto: BlockChatRoomDto,
    ) {
        const room: any = await this.getRoom(roomId, userId);
        if (
            room.context !== ChatContext.RETAIL &&
            room.context !== ChatContext.AUCTION
        ) {
            throw new BadRequestException(
                'Only private vehicle conversations can be blocked.',
            );
        }
        if (room.initiatorId !== userId && room.participantId !== userId) {
            throw new ForbiddenException('Only a participant can block this conversation.');
        }

        const blockedUserId = room.initiatorId === userId
            ? room.participantId
            : room.initiatorId;
        const reason = dto.reason?.trim() || null;

        await this.prisma.chatBlock.upsert({
            where: {
                chatRoomId_blockerId_blockedUserId: {
                    chatRoomId: roomId,
                    blockerId: userId,
                    blockedUserId,
                },
            },
            update: {
                revokedAt: null,
                reason,
            },
            create: {
                chatRoomId: roomId,
                blockerId: userId,
                blockedUserId,
                reason,
            },
        });

        return this.getRoom(roomId, userId);
    }

    async unblockRoom(roomId: string, userId: string) {
        const room: any = await this.getRoom(roomId, userId);
        if (
            room.context !== ChatContext.RETAIL &&
            room.context !== ChatContext.AUCTION
        ) {
            throw new BadRequestException(
                'Only private vehicle conversations can be unblocked.',
            );
        }
        if (room.initiatorId !== userId && room.participantId !== userId) {
            throw new ForbiddenException('Only a participant can unblock this conversation.');
        }

        const blockedUserId = room.initiatorId === userId
            ? room.participantId
            : room.initiatorId;
        const existing = await this.prisma.chatBlock.findUnique({
            where: {
                chatRoomId_blockerId_blockedUserId: {
                    chatRoomId: roomId,
                    blockerId: userId,
                    blockedUserId,
                },
            },
        });

        if (existing && !existing.revokedAt) {
            await this.prisma.chatBlock.update({
                where: { id: existing.id },
                data: { revokedAt: new Date() },
            });
        }

        return this.getRoom(roomId, userId);
    }

    private async hydrateChatReport(report: any) {
        return this.chatAttachmentService.hydrateMessage(report);
    }

    async reportMessage(
        messageId: string,
        reporterId: string,
        dto: ReportChatMessageDto,
    ) {
        const reporterRole = await this.actorRole(reporterId);
        if (!reporterRole || reporterRole === UserRole.ADMIN) {
            throw new ForbiddenException('Only CarMazium members can report chat messages.');
        }

        const message = await this.prisma.message.findUnique({
            where: { id: messageId },
            include: {
                sender: {
                    select: {
                        id: true,
                        firstName: true,
                        lastName: true,
                        email: true,
                        profileImage: true,
                        role: true,
                    },
                },
                chatRoom: {
                    select: {
                        id: true,
                        initiatorId: true,
                        participantId: true,
                        context: true,
                        listingId: true,
                        deletedAt: true,
                        listing: {
                            select: { id: true, title: true },
                        },
                    },
                },
            },
        });

        if (!message || message.deletedAt || message.chatRoom.deletedAt) {
            throw new NotFoundException('Message not found.');
        }

        await this.getRoom(message.chatRoomId, reporterId);

        if (message.senderId === reporterId) {
            throw new BadRequestException('You cannot report your own message.');
        }
        if (message.sender.role === UserRole.ADMIN) {
            throw new BadRequestException(
                'This moderation channel is for member-to-member messages.',
            );
        }
        if (message.chatRoom.context === ChatContext.SUPPORT) {
            throw new BadRequestException(
                'Support conversations are handled directly by CarMazium support.',
            );
        }
        if (message.content.startsWith(DISPUTE_EVENT_PREFIX)) {
            throw new BadRequestException('System dispute events cannot be reported.');
        }

        const existing = await this.prisma.chatReport.findUnique({
            where: {
                messageId_reporterId: {
                    messageId,
                    reporterId,
                },
            },
            include: {
                reporter: {
                    select: { id: true, firstName: true, lastName: true, email: true },
                },
                reportedUser: {
                    select: { id: true, firstName: true, lastName: true, email: true, role: true },
                },
                reviewedBy: {
                    select: { id: true, firstName: true, lastName: true, email: true },
                },
            },
        });
        if (existing) {
            return {
                report: await this.hydrateChatReport(existing),
                created: false,
            };
        }

        let report: any;
        try {
            report = await this.prisma.chatReport.create({
                data: {
                    chatRoomId: message.chatRoomId,
                    messageId: message.id,
                    reporterId,
                    reportedUserId: message.senderId,
                    reason: dto.reason,
                    details: dto.details?.trim() || null,
                    messageContent: message.content,
                    attachmentPath: message.attachmentPath,
                    attachmentName: message.attachmentName,
                    attachmentMime: message.attachmentMime,
                    attachmentSize: message.attachmentSize,
                    roomContext: message.chatRoom.context,
                    listingId: message.chatRoom.listingId,
                    listingTitle: message.chatRoom.listing?.title ?? null,
                },
                include: {
                    reporter: {
                        select: { id: true, firstName: true, lastName: true, email: true },
                    },
                    reportedUser: {
                        select: { id: true, firstName: true, lastName: true, email: true, role: true },
                    },
                    reviewedBy: {
                        select: { id: true, firstName: true, lastName: true, email: true },
                    },
                },
            });
        } catch (error) {
            if (
                error instanceof Prisma.PrismaClientKnownRequestError &&
                error.code === 'P2002'
            ) {
                const concurrent = await this.prisma.chatReport.findUnique({
                    where: {
                        messageId_reporterId: {
                            messageId,
                            reporterId,
                        },
                    },
                    include: {
                        reporter: {
                            select: { id: true, firstName: true, lastName: true, email: true },
                        },
                        reportedUser: {
                            select: { id: true, firstName: true, lastName: true, email: true, role: true },
                        },
                        reviewedBy: {
                            select: { id: true, firstName: true, lastName: true, email: true },
                        },
                    },
                });

                if (concurrent) {
                    return {
                        report: await this.hydrateChatReport(concurrent),
                        created: false,
                    };
                }
            }
            throw error;
        }

        const admins = await this.prisma.user.findMany({
            where: { role: UserRole.ADMIN, deletedAt: null },
            select: { id: true },
        });

        for (const admin of admins) {
            try {
                const notification = await this.notificationsService.create({
                    userId: admin.id,
                    type: 'CHAT_REPORT_OPENED',
                    title: 'Chat message reported',
                    message: report.listingTitle
                        ? `A member reported a message about ${report.listingTitle}.`
                        : 'A member reported a chat message.',
                    link: '/dashboard/admin/messages?mode=moderation',
                    data: {
                        reportId: report.id,
                        chatRoomId: report.chatRoomId,
                        messageId: report.messageId,
                    },
                });
                this.notificationsGateway.sendNotification(admin.id, notification);
            } catch (error: any) {
                console.warn(
                    `[ChatService] Failed to notify admin ${admin.id} of chat report: ${error?.message}`,
                );
            }
        }

        return {
            report: await this.hydrateChatReport(report),
            created: true,
        };
    }

    async listChatReports(
        page = 1,
        limit = 30,
        status?: string,
        search?: string,
    ) {
        const safePage = Math.max(page, 1);
        const safeLimit = Math.min(Math.max(limit, 1), 100);
        const where: Prisma.ChatReportWhereInput = {};

        if (status) {
            if (!Object.values(ChatReportStatus).includes(status as ChatReportStatus)) {
                throw new BadRequestException('Unknown chat report status.');
            }
            where.status = status as ChatReportStatus;
        }

        const cleanSearch = search?.trim();
        if (cleanSearch) {
            where.OR = [
                { messageContent: { contains: cleanSearch, mode: 'insensitive' } },
                { details: { contains: cleanSearch, mode: 'insensitive' } },
                { listingTitle: { contains: cleanSearch, mode: 'insensitive' } },
                { reporter: { email: { contains: cleanSearch, mode: 'insensitive' } } },
                { reportedUser: { email: { contains: cleanSearch, mode: 'insensitive' } } },
            ];
        }

        const include = {
            reporter: {
                select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    email: true,
                    profileImage: true,
                    role: true,
                },
            },
            reportedUser: {
                select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    email: true,
                    profileImage: true,
                    role: true,
                },
            },
            reviewedBy: {
                select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    email: true,
                },
            },
        };

        const [rows, total] = await Promise.all([
            this.prisma.chatReport.findMany({
                where,
                include,
                orderBy: { createdAt: 'desc' },
                skip: (safePage - 1) * safeLimit,
                take: safeLimit,
            }),
            this.prisma.chatReport.count({ where }),
        ]);

        return {
            data: await Promise.all(rows.map((row) => this.hydrateChatReport(row))),
            pagination: {
                total,
                page: safePage,
                limit: safeLimit,
                totalPages: Math.ceil(total / safeLimit),
            },
        };
    }

    async updateChatReport(
        reportId: string,
        adminId: string,
        dto: UpdateChatReportDto,
    ) {
        const role = await this.actorRole(adminId);
        if (role !== UserRole.ADMIN) {
            throw new ForbiddenException('Only an active CarMazium admin can review chat reports.');
        }
        if (dto.status === ChatReportStatus.OPEN) {
            throw new BadRequestException(
                'Use Reviewing, Resolved or Dismissed when handling a report.',
            );
        }

        const existing = await this.prisma.chatReport.findUnique({
            where: { id: reportId },
        });
        if (!existing) {
            throw new NotFoundException('Chat report not found.');
        }

        if (
            existing.status === ChatReportStatus.RESOLVED ||
            existing.status === ChatReportStatus.DISMISSED
        ) {
            throw new BadRequestException('This chat report has already been closed.');
        }

        const noteData = dto.adminNote !== undefined
            ? { adminNote: dto.adminNote.trim() || null }
            : {};

        if (dto.status === ChatReportStatus.REVIEWING) {
            if (
                existing.status === ChatReportStatus.REVIEWING &&
                existing.reviewedById !== adminId
            ) {
                throw new ForbiddenException('This report is being reviewed by another admin.');
            }

            if (existing.status === ChatReportStatus.OPEN) {
                const claim = await this.prisma.chatReport.updateMany({
                    where: {
                        id: reportId,
                        status: ChatReportStatus.OPEN,
                        reviewedById: null,
                    },
                    data: {
                        status: ChatReportStatus.REVIEWING,
                        reviewedById: adminId,
                        reviewedAt: new Date(),
                        ...noteData,
                    },
                });

                if (claim.count !== 1) {
                    const refreshed = await this.prisma.chatReport.findUnique({
                        where: { id: reportId },
                        select: {
                            status: true,
                            reviewedById: true,
                        },
                    });
                    if (
                        refreshed?.status === ChatReportStatus.REVIEWING &&
                        refreshed.reviewedById !== adminId
                    ) {
                        throw new ForbiddenException(
                            'This report was claimed by another admin.',
                        );
                    }
                    throw new BadRequestException(
                        'This report changed before it could be claimed. Refresh and try again.',
                    );
                }
            } else {
                await this.prisma.chatReport.update({
                    where: { id: reportId },
                    data: noteData,
                });
            }
        } else {
            if (
                existing.status !== ChatReportStatus.REVIEWING ||
                existing.reviewedById !== adminId
            ) {
                throw new ForbiddenException(
                    'Start reviewing this report before resolving or dismissing it.',
                );
            }

            const close = await this.prisma.chatReport.updateMany({
                where: {
                    id: reportId,
                    status: ChatReportStatus.REVIEWING,
                    reviewedById: adminId,
                },
                data: {
                    status: dto.status,
                    reviewedAt: new Date(),
                    ...noteData,
                },
            });

            if (close.count !== 1) {
                throw new BadRequestException(
                    'This report changed before it could be closed. Refresh and try again.',
                );
            }
        }

        const updated = await this.prisma.chatReport.findUnique({
            where: { id: reportId },
            include: {
                reporter: {
                    select: {
                        id: true,
                        firstName: true,
                        lastName: true,
                        email: true,
                        profileImage: true,
                        role: true,
                    },
                },
                reportedUser: {
                    select: {
                        id: true,
                        firstName: true,
                        lastName: true,
                        email: true,
                        profileImage: true,
                        role: true,
                    },
                },
                reviewedBy: {
                    select: { id: true, firstName: true, lastName: true, email: true },
                },
            },
        });

        if (!updated) {
            throw new NotFoundException('Chat report not found.');
        }

        if (
            dto.status === ChatReportStatus.RESOLVED ||
            dto.status === ChatReportStatus.DISMISSED
        ) {
            try {
                const notification = await this.notificationsService.create({
                    userId: updated.reporterId,
                    type: 'CHAT_REPORT_REVIEWED',
                    title: 'Chat report reviewed',
                    message: 'CarMazium has reviewed the chat message you reported.',
                    link: messageInboxLink(
                        updated.reporter.role as UserRole,
                        updated.chatRoomId,
                    ),
                    data: {
                        reportId: updated.id,
                        chatRoomId: updated.chatRoomId,
                        status: updated.status,
                    },
                });
                this.notificationsGateway.sendNotification(
                    updated.reporterId,
                    notification,
                );
            } catch (error: any) {
                console.warn(
                    `[ChatService] Failed to notify reporter ${updated.reporterId}: ${error?.message}`,
                );
            }
        }

        return this.hydrateChatReport(updated);
    }

    /**
     * Enforces the current business rule whenever somebody attempts to send
     * or emit an interactive room event. Historical transcripts remain readable
     * even when the vehicle is no longer available.
     */
    async assertCanMessageRoom(roomId: string, userId: string) {
        const room = await this.prisma.chatRoom.findUnique({
            where: { id: roomId },
            select: {
                id: true,
                initiatorId: true,
                participantId: true,
                listingId: true,
                context: true,
                supportAssignedAdminId: true,
                supportClosedAt: true,
                supportAiConsentAt: true,
                supportAiOptedOutAt: true,
                supportHumanTakeoverAt: true,
                deletedAt: true,
                disputeCase: {
                    select: {
                        id: true,
                        status: true,
                        joinedAdminId: true,
                    },
                },
                serviceJob: {
                    select: {
                        id: true,
                        status: true,
                        serviceType: true,
                        customerId: true,
                        contractorId: true,
                        contractor: { select: { userId: true } },
                        payment: { select: { status: true } },
                    },
                },
                blocks: {
                    where: { revokedAt: null },
                    select: { id: true, blockerId: true, blockedUserId: true },
                },
                initiator: { select: { role: true } },
                participant: { select: { role: true } },
            },
        });

        if (!room || room.deletedAt) {
            throw new NotFoundException('Chat room not found');
        }
        if (room.initiatorId !== userId && room.participantId !== userId) {
            const role = await this.actorRole(userId);
            const authorisedSupportAdmin =
                room.context === ChatContext.SUPPORT && role === UserRole.ADMIN;
            const authorisedDisputeAdmin =
                room.context === ChatContext.DISPUTE &&
                role === UserRole.ADMIN &&
                room.disputeCase?.joinedAdminId === userId;
            const authorisedServiceActor =
                room.context === ChatContext.SERVICE_JOB &&
                await this.canAccessServiceJob(room.serviceJob, userId, 'view');

            if (!authorisedSupportAdmin && !authorisedDisputeAdmin && !authorisedServiceActor) {
                throw new ForbiddenException('You are not a member of this chat room');
            }
        }

        if (room.context === ChatContext.SUPPORT) {
            return room;
        }
        if (room.context === ChatContext.DISPUTE) {
            if (!room.disputeCase) {
                throw new ForbiddenException('This dispute conversation is missing its case record.');
            }
            if (room.disputeCase.status !== DisputeStatus.OPEN) {
                throw new ForbiddenException('This dispute has been resolved. The conversation is read-only.');
            }
            return room;
        }
        if (room.context === ChatContext.SERVICE_JOB) {
            if (!room.serviceJob || !(await this.canAccessServiceJob(room.serviceJob, userId, 'chat'))) {
                throw new ForbiddenException('Your business role does not allow messaging on this service job.');
            }
            this.assertServiceJobPaid(room.serviceJob);
            return this.getRoom(roomId, userId);
        }
        if (room.context === ChatContext.LEGACY) {
            throw new ForbiddenException('This historical conversation is read-only.');
        }
        if (
            (room.context === ChatContext.RETAIL || room.context === ChatContext.AUCTION) &&
            (room.blocks?.length ?? 0) > 0
        ) {
            throw new ForbiddenException(
                'Messaging is paused because this conversation has been blocked. The transcript remains available.',
            );
        }
        if (!room.listingId) {
            throw new ForbiddenException('This conversation is missing its vehicle context.');
        }

        const listing = await this.loadListingPolicy(room.listingId);
        if (room.context === ChatContext.AUCTION) {
            this.assertAuctionPolicy(listing, room.initiatorId, room.participantId);
            return room;
        }
        if (room.context === ChatContext.RETAIL) {
            this.assertCanMessageRetailConversation(listing, room.initiatorId, room.participantId);
            return room;
        }

        throw new ForbiddenException('This conversation is not available for messaging.');
    }

    /**
     * Get all chat rooms for a user with last message preview
     */
    async getUserRooms(
        userId: string,
        options: { limit?: number; before?: Date; beforeId?: string } = {},
    ): Promise<any[]> {
        const role = await this.actorRole(userId);
        const customer = await this.serviceCustomer(userId);
        const serviceActor = role === UserRole.ADMIN
            ? null
            : await this.serviceActorForRooms(userId);
        const membership: Prisma.ChatRoomWhereInput[] = role === UserRole.ADMIN
            ? [
                { context: ChatContext.SUPPORT },
                {
                    context: ChatContext.DISPUTE,
                    disputeCase: { is: { joinedAdminId: userId } },
                },
                { initiatorId: userId, NOT: { context: ChatContext.SERVICE_JOB } },
                { participantId: userId, NOT: { context: ChatContext.SERVICE_JOB } },
            ]
            : [
                { initiatorId: userId, NOT: { context: ChatContext.SERVICE_JOB } },
                { participantId: userId, NOT: { context: ChatContext.SERVICE_JOB } },
            ];
        if (customer) membership.push({ context: ChatContext.SERVICE_JOB, serviceJob: { is: this.customerPermissions().jobsWhere(customer) } });
        if (serviceActor && (!serviceActor.isStaff || serviceActor.canView)) {
            membership.push({
                context: ChatContext.SERVICE_JOB,
                serviceJob: {
                    is: {
                        contractorId: serviceActor.contractorProfileId,
                        serviceType: { in: serviceActor.allowedServiceTypes },
                    },
                },
            });
        }
        const usingCursor = !!options.before && !!options.beforeId;
        const rooms = await this.prisma.chatRoom.findMany({
            where: {
                deletedAt: null,
                AND: [
                    { OR: membership },
                    ...(usingCursor
                        ? [{
                            OR: [
                                { updatedAt: { lt: options.before } },
                                { updatedAt: options.before, id: { lt: options.beforeId } },
                            ],
                        }]
                        : []),
                ],
            },
            include: {
                ...this.roomInclude,
                messages: {
                    orderBy: { createdAt: 'desc' },
                    take: 1,
                    select: {
                        id: true,
                        content: true,
                        attachmentPath: true,
                        senderId: true,
                        aiGenerated: true,
                        isRead: true,
                        createdAt: true,
                        sender: { select: { role: true } },
                    },
                },
            },
            orderBy: [
                { updatedAt: 'desc' },
                { id: 'desc' },
            ],
            ...(options.limit
                ? { take: Math.min(Math.max(options.limit, 1), 101) }
                : {}),
        });

        const serviceCounts = await serviceUnreadCounts(this.prisma, rooms.filter(r => r.context === ChatContext.SERVICE_JOB).map(r => r.id));

        // Aggregate unread two-party/support messages in one query instead
        // of issuing one COUNT per room. Disputes keep their per-user read
        // cursor logic below because each room can have a different timestamp.
        const nonDisputeRoomIds = rooms
            .filter((room) => room.context !== ChatContext.DISPUTE)
            .map((room) => room.id);
        const unreadGroups = nonDisputeRoomIds.length > 0
            ? await this.prisma.message.groupBy({
                by: ['chatRoomId', 'senderId'],
                where: {
                    chatRoomId: { in: nonDisputeRoomIds },
                    isRead: false,
                    deletedAt: null,
                },
                _count: { _all: true },
            })
            : [];
        const unreadByRoom = new Map<string, Map<string, number>>();
        for (const group of unreadGroups as any[]) {
            const bySender = unreadByRoom.get(group.chatRoomId) ?? new Map<string, number>();
            bySender.set(group.senderId, group._count._all);
            unreadByRoom.set(group.chatRoomId, bySender);
        }

        // A later AI answer must not hide an unresolved escalation. Batch the
        // latest server escalation receipts and real staff replies for this page.
        const supportRoomIds = role === UserRole.ADMIN
            ? rooms.filter(room => room.context === ChatContext.SUPPORT && !room.supportClosedAt).map(room => room.id)
            : [];
        const pendingReview = new Set<string>();
        if (supportRoomIds.length) {
            const [escalations, staffReplies] = await Promise.all([
                this.prisma.message.groupBy({
                    by: ['chatRoomId'],
                    where: { chatRoomId: { in: supportRoomIds }, deletedAt: null,
                        aiGenerated: true, content: { in: SUPPORT_ESCALATION_REPLIES } },
                    _max: { createdAt: true },
                }),
                this.prisma.message.groupBy({
                    by: ['chatRoomId'],
                    where: { chatRoomId: { in: supportRoomIds }, deletedAt: null,
                        aiGenerated: false, sender: { role: UserRole.ADMIN } },
                    _max: { createdAt: true },
                }),
            ]);
            const staffByRoom = new Map(staffReplies.map(group => [group.chatRoomId, group._max.createdAt]));
            for (const group of escalations) {
                const staffAt = staffByRoom.get(group.chatRoomId);
                if (group._max.createdAt && (!staffAt || group._max.createdAt > staffAt)) pendingReview.add(group.chatRoomId);
            }
        }

        // Add unread count and format response
        const views = await Promise.all(
            rooms.map(async (room) => {
                const customerId = this.supportCustomerId(room);
                let unreadCount: number;

                if (room.context === ChatContext.DISPUTE && room.disputeCase) {
                    const readState = await this.prisma.disputeReadState.findUnique({
                        where: {
                            disputeId_userId: {
                                disputeId: room.disputeCase.id,
                                userId,
                            },
                        },
                        select: { lastReadAt: true },
                    });

                    unreadCount = await this.prisma.message.count({
                        where: {
                            chatRoomId: room.id,
                            senderId: { not: userId },
                            deletedAt: null,
                            ...(readState?.lastReadAt
                                ? { createdAt: { gt: readState.lastReadAt } }
                                : {}),
                        },
                    });
                } else {
                    const bySender = unreadByRoom.get(room.id) ?? new Map<string, number>();
                    if (room.context === ChatContext.SUPPORT && role === UserRole.ADMIN && customerId) {
                        unreadCount = bySender.get(customerId) ?? 0;
                    } else if (room.context === ChatContext.SERVICE_JOB && room.serviceJob?.customerId) {
                        const customerSide = customer?.customerId === room.serviceJob.customerId;
                        const counts = serviceCounts.get(room.id);
                        unreadCount = customerSide ? counts?.provider ?? 0 : counts?.customer ?? 0;
                    } else {
                        unreadCount = Array.from(bySender.entries())
                            .filter(([senderId]) => senderId !== userId)
                            .reduce((total, [, count]) => total + count, 0);
                    }
                }

                if (room.context === ChatContext.SERVICE_JOB) this.assertServiceRoomIdentity(room);
                if (room.context === ChatContext.SERVICE_JOB && !(await this.canAccessServiceJob(room.serviceJob, userId))) throw new ForbiddenException('Service chat access changed.');
                const roomView = this.withOtherUser(room, userId, customer?.customerId === room.serviceJob?.customerId);
                const { otherUser } = roomView;
                const rawLastMessage = room.messages[0] || null;
                const lastMessage = rawLastMessage && room.serviceJob ? (await serviceMessageSides(this.prisma, [rawLastMessage], room.serviceJob.customerId))[0] : rawLastMessage;
                const needsReply = room.context === ChatContext.SUPPORT
                    && !room.supportClosedAt
                    && (pendingReview.has(room.id) || supportNeedsHumanReply(lastMessage));

                return {
                    id: room.id,
                    context: room.context,
                    conversationKey: room.conversationKey,
                    otherUser,
                    // Give every client the actual support preference and
                    // takeover status after reload, not a fabricated default.
                    ...(room.context === ChatContext.SUPPORT ? {
                        supportAiConsentAt: room.supportAiConsentAt,
                        supportAiOptedOutAt: room.supportAiOptedOutAt,
                        supportHumanTakeoverAt: room.supportHumanTakeoverAt,
                    } : {}),
                    listing: room.listing,
                    serviceJob: room.serviceJob,
                    ...(room.context === ChatContext.SERVICE_JOB ? { serviceViewerSide: roomView.serviceViewerSide } : {}),
                    listingUnavailable: !!room.listing && (
                        !!room.listing.deletedAt ||
                        !['ACTIVE', 'OFFER_ACCEPTED', 'SOLD'].includes(room.listing.status)
                    ),
                    ...(role === UserRole.ADMIN
                        ? {
                            supportAssignedAdmin: room.supportAssignedAdmin,
                            supportAssignedAdminId: room.supportAssignedAdminId,
                            supportTags: room.supportTags,
                            supportClosedAt: room.supportClosedAt,
                        }
                        : {}),
                    disputeCase: roomView.disputeCase,
                    sourceDispute: room.disputeAsSource,
                    chatBlocked: roomView.chatBlocked,
                    blockedByMe: roomView.blockedByMe,
                    blockReason: roomView.blockReason,
                    canBlockChat: roomView.canBlockChat,
                    canUnblockChat: roomView.canUnblockChat,
                    canOpenDispute:
                        !room.disputeAsSource &&
                        (
                            room.context === ChatContext.AUCTION ||
                            (
                                room.context === ChatContext.RETAIL &&
                                !!room.listing &&
                                ['OFFER_ACCEPTED', 'SOLD'].includes(room.listing.status)
                            )
                        ),
                    ...(role === UserRole.ADMIN ? { needsReply } : {}),
                    lastMessage,
                    unreadCount,
                    updatedAt: room.updatedAt,
                };
            })
        );
        if (customer) await this.customerPermissions().runtime(userId, 'BOOK', undefined, customer.customerId);
        return views;
    }

    /**
     * Get a single room with authorization check
     */
    async getRoom(roomId: string, userId: string) {
        const room = await this.prisma.chatRoom.findUnique({
            where: { id: roomId },
            include: this.roomInclude,
        });

        if (!room || room.deletedAt) {
            throw new NotFoundException('Chat room not found');
        }

        if (room.initiatorId !== userId && room.participantId !== userId) {
            const role = await this.actorRole(userId);
            const authorisedSupportAdmin =
                room.context === ChatContext.SUPPORT && role === UserRole.ADMIN;
            const authorisedDisputeAdmin =
                room.context === ChatContext.DISPUTE &&
                role === UserRole.ADMIN &&
                room.disputeCase?.joinedAdminId === userId;
            const authorisedServiceActor =
                room.context === ChatContext.SERVICE_JOB &&
                await this.canAccessServiceJob(room.serviceJob, userId);

            if (!authorisedSupportAdmin && !authorisedDisputeAdmin && !authorisedServiceActor) {
                throw new ForbiddenException('You are not a member of this chat room');
            }
        }

        if (room.context === ChatContext.SERVICE_JOB) this.assertServiceRoomIdentity(room);
        const customer = room.context === ChatContext.SERVICE_JOB ? await this.serviceCustomer(userId, room.serviceJob!.customerId, room.serviceJob!.id) : null;
        if (room.context === ChatContext.SERVICE_JOB && !customer && !(await this.canAccessServiceProvider(room.serviceJob, userId))) {
            throw new ForbiddenException('This workspace cannot access this service conversation.');
        }
        return this.withOtherUser(room, userId, !!customer);
    }

    /**
     * Customer-controlled pause/resume for automated official support.
     * Routine AI help is available by default under the published support
     * privacy notice. An opt-out is respected by the final delivery gate,
     * including during races with an in-flight AI response.
     *
     * The existing endpoint/body remain for mobile compatibility; the
     * "consent" flag now expresses an on/off preference, not a claim that
     * the user granted UK GDPR consent.
     */
    async setSupportAiConsent(roomId: string, userId: string, consent: boolean) {
        return this.prisma.$transaction(async tx => {
            // Serialize explicit resume with actual staff sends and in-flight replies.
            await tx.$queryRaw`SELECT id FROM "chat_rooms" WHERE id = ${roomId} FOR UPDATE`;
            const room = await tx.chatRoom.findUnique({
                where: { id: roomId },
                include: { initiator: { select: { role: true } }, participant: { select: { role: true } } },
            });
            if (!room || room.deletedAt || room.supportClosedAt || room.context !== ChatContext.SUPPORT) {
                throw new NotFoundException('Open support conversation not found');
            }
            const customerId = room.initiator.role === UserRole.ADMIN && room.participant.role !== UserRole.ADMIN
                ? room.participantId
                : room.participant.role === UserRole.ADMIN && room.initiator.role !== UserRole.ADMIN
                    ? room.initiatorId : null;
            if (!customerId || customerId !== userId) {
                throw new ForbiddenException('Only the support customer can change AI consent');
            }
            const now = new Date();
            if (consent && room.supportHumanTakeoverAt) {
                // A queued customer handoff is not an agent actively replying.
                // Customers may change their mind immediately, while actual
                // recent staff activity remains protected from bot interruption.
                const recentStaffReply = await tx.message.findFirst({
                    where: { chatRoomId: roomId, aiGenerated: false, deletedAt: null,
                        sender: { role: UserRole.ADMIN },
                        createdAt: { gte: new Date(now.getTime() - 15 * 60_000) } },
                    select: { id: true },
                });
                if (recentStaffReply) throw new BadRequestException('A human agent is replying in this conversation. Please wait before resuming AI assistance.');
            }
            await tx.chatRoom.update({
                where: { id: roomId },
                data: consent
                    ? { supportAiConsentAt: now, supportAiOptedOutAt: null, supportHumanTakeoverAt: null }
                    : { supportAiConsentAt: null, supportAiOptedOutAt: now },
            });
            return { consentToAi: consent, humanTakeoverActive: !consent && Boolean(room.supportHumanTakeoverAt) };
        });
    }

    /** Read only server-authored offers; customer text cannot forge handoff state. */
    private async planSupportReply(db: PrismaService | Prisma.TransactionClient, room: any, content: string, createdAt: Date) {
        // Recovered messages must re-evaluate the staff-only window at delivery
        // time; their original send time would keep them blocked indefinitely.
        const decisionAt = new Date();
        const couldConfirm = /^(?:yes(?: please)?|please do|go ahead|pass it on|connect me|no(?: thanks?)?|you can help(?: me)?|help me instead|let'?s try|no thanks?[, ]*human please)[.!? ]*$/i.test(content.trim());
        if (!requestsHumanSupport(content) && !couldConfirm) return supportReplyPlan(room, content, decisionAt);
        const botId = process.env.MAZIUM_SUPPORT_BOT_USER_ID;
        if (!botId) return supportReplyPlan(room, content, decisionAt);
        const offer = await db.message.findFirst({
            where: { chatRoomId: room.id, senderId: botId, aiGenerated: true, deletedAt: null, content: SUPPORT_HELP_OFFER },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: { content: true, createdAt: true },
        });
        let pending = false;
        if (couldConfirm && offer?.content === SUPPORT_HELP_OFFER && createdAt.getTime() - offer.createdAt.getTime() < 30 * 60_000) {
            const lastBot = await db.message.findFirst({
                where: { chatRoomId: room.id, senderId: botId, aiGenerated: true, deletedAt: null },
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                select: { content: true },
            });
            pending = lastBot?.content === SUPPORT_HELP_OFFER;
        }
        return supportReplyPlan({ ...room, supportHelpOffered: offer?.content === SUPPORT_HELP_OFFER,
            supportHelpOfferPending: pending }, content, decisionAt);
    }

    /**
     * Backend-only final gate for a pending MaziuM response. This performs no
     * writes and grants no permission to send: the delivery transaction must
     * repeat these checks under a room-level lock before inserting a message.
     */
    async inspectSupportAutoReply(roomId: string, sourceMessageId: string) {
        const room = await this.prisma.chatRoom.findUnique({
            where: { id: roomId },
            include: {
                initiator: { select: { role: true } },
                participant: { select: { role: true } },
            },
        });
        if (!room || room.context !== ChatContext.SUPPORT || room.deletedAt || room.supportClosedAt) {
            return { eligible: false, reason: 'NOT_OPEN_SUPPORT' } as const;
        }
        const supportId = room.initiator.role === UserRole.ADMIN && room.participant.role !== UserRole.ADMIN
            ? room.initiatorId
            : room.participant.role === UserRole.ADMIN && room.initiator.role !== UserRole.ADMIN
                ? room.participantId : null;
        const customerId = supportId === room.initiatorId ? room.participantId : room.initiatorId;
        if (!supportId || !customerId || supportId === customerId) {
            return { eligible: false, reason: 'INVALID_SUPPORT_PARTICIPANTS' } as const;
        }
        const latest = await this.prisma.message.findFirst({
            where: { chatRoomId: roomId, deletedAt: null },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        });
        if (!latest || latest.id !== sourceMessageId || latest.senderId !== customerId
            || latest.aiGenerated || (latest.attachmentPath && !requestsHumanSupport(latest.content)) || !latest.content?.trim()) {
            return { eligible: false, reason: 'NOT_LATEST_CUSTOMER_TEXT' } as const;
        }
        const existing = await this.prisma.message.findFirst({
            where: { aiSourceMessageId: sourceMessageId },
            select: { id: true },
        });
        if (existing) return { eligible: false, reason: 'ALREADY_REPLIED' } as const;
        const plan = await this.planSupportReply(this.prisma, room, latest.content, latest.createdAt);
        if (!plan) return { eligible: false, reason: 'HUMAN_HANDLING' } as const;
        const history = plan.kind === 'AI' ? await this.prisma.message.findMany({
            where: { chatRoomId: roomId, deletedAt: null, attachmentPath: null,
                OR: [{ senderId: customerId, aiGenerated: false },
                    { senderId: process.env.MAZIUM_SUPPORT_BOT_USER_ID || '', aiGenerated: true }],
                AND: [{ OR: [{ createdAt: { lt: latest.createdAt } },
                    { createdAt: latest.createdAt, id: { lte: latest.id } }] }],
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 40,
            select: { content: true, senderId: true, aiGenerated: true },
        }) : [];
        const { safeSupportConversation } = await import('./support-conversation-context');
        const conversation = safeSupportConversation(history.reverse(), customerId, latest.content);
        const customerRole = customerId === room.initiatorId ? room.initiator.role : room.participant.role;
        return { eligible: true, reason: 'READY', customerId, supportId, customerRole, content: latest.content, conversation, plan } as const;
    }

    /**
     * Server-only MaziuM message persistence. Caller must supply a separately
     * provisioned bot user ID, never the official human support account.
     * The room row lock serialises concurrent AI attempts. A later human
     * message or customer opt-out makes the final recheck fail closed.
     */
    async persistSupportAutoReply(
        roomId: string,
        sourceMessageId: string,
        botUserId: string,
        reply: string,
        kind: 'AI' | 'FIXED' = 'AI',
    ) {
        // A caller-supplied user ID must never be enough to impersonate a
        // customer or staff account. The bot is explicitly configured by ops.
        if (process.env.MAZIUM_SUPPORT_AUTO_REPLY_ENABLED !== 'true'
            || !process.env.MAZIUM_SUPPORT_BOT_USER_ID
            || botUserId !== process.env.MAZIUM_SUPPORT_BOT_USER_ID) {
            throw new ForbiddenException('MaziuM automatic support replies are disabled or bot identity is invalid');
        }
        if (!botUserId || !reply.trim() || reply.length > 6000) {
            throw new BadRequestException('Invalid MaziuM reply');
        }
        const { safeAutomaticSupportReply, supportAutoReplyClientMessageId } =
            await import('./mazium-support-policy');
        if (kind === 'AI' && !safeAutomaticSupportReply(reply)) {
            throw new BadRequestException('MaziuM reply requires human review');
        }
        const outcome = await this.prisma.$transaction(async (tx) => {
            // A write lock on the room serialises AI retries and room state checks.
            await tx.$queryRaw`SELECT id FROM "chat_rooms" WHERE id = ${roomId} FOR UPDATE`;
            const room = await tx.chatRoom.findUnique({
                where: { id: roomId },
                include: {
                    initiator: { select: { role: true } },
                    participant: { select: { role: true } },
                },
            });
            if (!room || room.context !== ChatContext.SUPPORT || room.deletedAt || room.supportClosedAt) {
                return { created: false, reason: 'SUPPORT_NOT_ELIGIBLE' } as const;
            }
            const adminId = room.initiator.role === UserRole.ADMIN && room.participant.role !== UserRole.ADMIN
                ? room.initiatorId
                : room.participant.role === UserRole.ADMIN && room.initiator.role !== UserRole.ADMIN
                    ? room.participantId : null;
            if (!adminId || botUserId === adminId || botUserId === room.initiatorId || botUserId === room.participantId) {
                return { created: false, reason: 'INVALID_BOT_IDENTITY' } as const;
            }
            const bot = await tx.user.findUnique({
                where: { id: botUserId },
                select: { id: true, role: true, deletedAt: true, lockoutUntil: true },
            });
            // Only a permanently locked, non-admin system identity may
            // author autonomous support messages.
            if (!bot || bot.role === UserRole.ADMIN || bot.deletedAt
                || !bot.lockoutUntil || bot.lockoutUntil.getTime() <= Date.now()) {
                return { created: false, reason: 'INVALID_BOT_IDENTITY' } as const;
            }
            const customerId = adminId === room.initiatorId ? room.participantId : room.initiatorId;
            const latest = await tx.message.findFirst({
                where: { chatRoomId: roomId, deletedAt: null },
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            });
            if (!latest || latest.id !== sourceMessageId || latest.senderId !== customerId
                || latest.aiGenerated || (latest.attachmentPath && !requestsHumanSupport(latest.content))) {
                return { created: false, reason: 'SOURCE_CHANGED_OR_SENSITIVE' } as const;
            }
            const plan = await this.planSupportReply(tx, room, latest.content, latest.createdAt);
            if (!plan || (kind === 'AI' && plan.kind !== 'AI')
                || (kind === 'FIXED' && reply !== (plan.kind === 'FIXED' ? plan.reply : SUPPORT_UNAVAILABLE_REPLY))) {
                return { created: false, reason: 'CONSENT_OR_REPLY_CHANGED' } as const;
            }
            const duplicate = await tx.message.findUnique({
                where: { aiSourceMessageId: sourceMessageId },
                select: { id: true },
            });
            if (duplicate) return { created: false, reason: 'ALREADY_REPLIED' } as const;
            // Serialize the daily cap across different support rooms. A room
            // lock alone does not prevent two rooms exceeding the quota.
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(186729, 1)::text`;
            // Global daily cap and room cooldown are checked inside the
            // transaction. The advisory lock serialises the global quota,
            // but provider-side spending limits are still necessary.
            const maxDaily = Math.min(1000, Math.max(1,
                Number(process.env.MAZIUM_SUPPORT_MAX_DAILY_REPLIES || 200) || 200));
            const dayStart = new Date();
            dayStart.setUTCHours(0, 0, 0, 0);
            const sentToday = await tx.message.count({
                where: { aiGenerated: true, createdAt: { gte: dayStart } },
            });
            if (kind === 'AI' && sentToday >= maxDaily) {
                return { created: false, reason: 'DAILY_LIMIT_REACHED' } as const;
            }
            const lastBotReply = await tx.message.findFirst({
                where: { chatRoomId: roomId, aiGenerated: true },
                orderBy: { createdAt: 'desc' },
                select: { createdAt: true },
            });
            if (kind === 'AI' && lastBotReply && Date.now() - lastBotReply.createdAt.getTime() < 1000) {
                return { created: false, reason: 'ROOM_COOLDOWN' } as const;
            }
            const message = await tx.message.create({
                data: {
                    chatRoomId: roomId,
                    senderId: botUserId,
                    clientMessageId: supportAutoReplyClientMessageId(sourceMessageId),
                    aiGenerated: true,
                    aiSourceMessageId: sourceMessageId,
                    content: reply.trim(),
                },
                include: this.messageInclude,
            });
            await tx.chatRoom.update({ where: { id: roomId }, data: { updatedAt: new Date(),
                ...(reply === HUMAN_HANDOFF_REPLY ? { supportAiOptedOutAt: new Date(), supportHumanTakeoverAt: new Date() } : {}),
            } });
            return { created: true, message, customerId } as const;
        });
        if (outcome.created) {
            const customer = await this.prisma.user.findUnique({
                where: { id: outcome.customerId }, select: { role: true },
            });
            if (customer) {
                try {
                    const text = outcome.message.content as string;
                    await this.notifyMessageRecipients(
                        [{ id: outcome.customerId, role: customer.role }], roomId,
                        outcome.message.id, 'MaziuM AI support reply',
                        text.substring(0, 50) + (text.length > 50 ? '...' : ''),
                        { aiGenerated: true },
                    );
                } catch (error) {
                    console.error('[MaziuM] Support reply saved but notification failed', error);
                }
            }
        }
        return outcome;
    }

    /**
     * Get paginated messages for a room
     */
    async getRoomMessages(
        roomId: string,
        userId: string,
        page = 1,
        limit = 50,
        before?: Date,
        beforeId?: string,
    ): Promise<{
        data: any[];
        total: number;
        hasMore: boolean;
        nextCursor: { createdAt: string; id: string } | null;
    }> {
        // Historical transcripts remain readable to room members even when the
        // room has become read-only.
        const room = await this.getRoom(roomId, userId);

        const safeLimit = Math.min(Math.max(limit, 1), 100);
        const safePage = Math.max(page, 1);
        const usingCursor = !!before && !!beforeId;

        const where: Prisma.MessageWhereInput = {
            chatRoomId: roomId,
            deletedAt: null,
            ...(usingCursor ? {
                OR: [
                    { createdAt: { lt: before } },
                    { createdAt: before, id: { lt: beforeId } },
                ],
            } : {}),
        };

        const [rows, total] = await Promise.all([
            this.prisma.message.findMany({
                where,
                include: {
                    sender: {
                        select: { id: true, firstName: true, lastName: true, profileImage: true, role: true },
                    },
                },
                orderBy: [
                    { createdAt: 'desc' },
                    { id: 'desc' },
                ],
                skip: usingCursor ? 0 : (safePage - 1) * safeLimit,
                take: usingCursor ? safeLimit + 1 : safeLimit,
            }),
            this.prisma.message.count({
                where: { chatRoomId: roomId, deletedAt: null },
            }),
        ]);

        const hasMore = usingCursor
            ? rows.length > safeLimit
            : safePage * safeLimit < total;
        const visibleRows = (usingCursor ? rows.slice(0, safeLimit) : rows).reverse();
        const oldest = visibleRows[0];

        const sidedRows = room.context === ChatContext.SERVICE_JOB ? await serviceMessageSides(this.prisma, visibleRows, room.serviceJob.customerId) : visibleRows;
        const hydratedRows = await this.chatAttachmentService.hydrateMessages(sidedRows);
        await this.getRoom(roomId, userId);

        return {
            data: hydratedRows,
            total,
            hasMore,
            nextCursor: oldest
                ? { createdAt: oldest.createdAt.toISOString(), id: oldest.id }
                : null,
        };
    }

    private readonly messageInclude = {
        sender: {
            select: { id: true, firstName: true, lastName: true, profileImage: true, role: true },
        },
    };

    private async messageForViewer(room: any, userId: string, message: any, hydrate = false) {
        const sided = room.context === ChatContext.SERVICE_JOB
            ? (await serviceMessageSides(this.prisma, [message], room.serviceJob.customerId))[0] : message;
        const result = hydrate ? await this.chatAttachmentService.hydrateMessage(sided) : sided;
        if (room.context === ChatContext.SERVICE_JOB) await this.getRoom(room.id, userId);
        return result;
    }

    private async findMessageByClientId(senderId: string, clientMessageId: string) {
        return this.prisma.message.findFirst({
            where: { senderId, clientMessageId },
            include: this.messageInclude,
        });
    }

    private async resolveMessageRouting(room: any, senderId: string, serviceSide?: 'customer' | 'provider') {
        const senderRole = await this.actorRole(senderId);
        if (!senderRole) {
            throw new ForbiddenException('Chat sender is not available.');
        }

        if (room.context === ChatContext.SUPPORT) {
            const customerId = this.supportCustomerId(room);
            const canonicalAdminId = this.supportCanonicalAdminId(room);
            if (!customerId || !canonicalAdminId) {
                throw new ForbiddenException('Support conversation participants are invalid.');
            }

            if (senderRole === UserRole.ADMIN) {
                const customerRole = room.initiatorId === customerId
                    ? room.initiator.role
                    : room.participant.role;
                return {
                    senderRole,
                    recipients: [{
                        id: customerId,
                        role: customerRole as UserRole,
                    }],
                    roomUpdate: {
                        supportClosedAt: null,
                        ...(room.supportAssignedAdminId
                            ? {}
                            : { supportAssignedAdminId: senderId }),
                    },
                };
            }

            return {
                senderRole,
                recipients: [{
                    id: room.supportAssignedAdminId || canonicalAdminId,
                    role: UserRole.ADMIN,
                }],
                roomUpdate: { supportClosedAt: null },
            };
        }

        if (room.context === ChatContext.DISPUTE) {
            if (!room.disputeCase || room.disputeCase.status !== DisputeStatus.OPEN) {
                throw new ForbiddenException('This dispute is not open for messaging.');
            }

            const recipients = [
                room.initiatorId !== senderId
                    ? { id: room.initiatorId, role: room.initiator.role as UserRole }
                    : null,
                room.participantId !== senderId
                    ? { id: room.participantId, role: room.participant.role as UserRole }
                    : null,
                room.disputeCase.joinedAdminId && room.disputeCase.joinedAdminId !== senderId
                    ? { id: room.disputeCase.joinedAdminId, role: UserRole.ADMIN }
                    : null,
            ].filter(Boolean) as Array<{ id: string; role: UserRole }>;

            return {
                senderRole,
                recipients: Array.from(
                    new Map(recipients.map((recipient) => [recipient.id, recipient])).values(),
                ),
                roomUpdate: {},
            };
        }

        const fromCustomer = room.context === ChatContext.SERVICE_JOB ? serviceSide === 'customer' : room.initiatorId === senderId;
        return {
            senderRole,
            recipients: [{
                id: fromCustomer
                    ? room.participantId
                    : room.initiatorId,
                role: (
                    fromCustomer
                        ? room.participant.role
                        : room.initiator.role
                ) as UserRole,
            }],
            roomUpdate: {},
        };
    }

    private async notifyMessageRecipients(
        recipients: Array<{ id: string; role: UserRole }>,
        roomId: string,
        messageId: string,
        title: string,
        preview: string,
        data: Record<string, unknown> = {},
    ) {
        for (const recipient of recipients) {
            try {
                const notification = await this.notificationsService.create({
                    userId: recipient.id,
                    type: 'MESSAGE_RECEIVED',
                    title,
                    message: preview,
                    link: messageInboxLink(recipient.role, roomId),
                    data: { roomId, messageId, ...data },
                });
                this.notificationsGateway.sendNotification(recipient.id, notification);
            } catch (notifErr: any) {
                console.warn(
                    `[ChatService] Failed to send chat notification to ${recipient.id}: ${notifErr?.message}`,
                );
            }
        }
    }

    private assertIdempotentMessageMatches(
        existing: any,
        roomId: string,
        content: string,
    ): void {
        if (
            existing.chatRoomId !== roomId ||
            existing.content !== content ||
            existing.attachmentPath ||
            existing.deletedAt
        ) {
            throw new BadRequestException(
                'This message retry key has already been used for a different message.',
            );
        }
    }

    /** Both human sends and automated replies share the room lock. */
    private async createInboundMessage(room: any, senderId: string, data: Prisma.MessageUncheckedCreateInput) {
        if (room.context === ChatContext.SERVICE_JOB) {
            const customer = await this.serviceCustomer(senderId, room.serviceJob.customerId, room.serviceJob.id);
            return this.prisma.$transaction(async tx => {
                const actor = customer ? await this.customerPermissions().job(senderId, 'BOOK', room.serviceJob.id, tx, room.serviceJob.customerId) : null;
                await tx.$queryRaw(Prisma.sql`SELECT id FROM service_jobs WHERE id = ${room.serviceJob.id} FOR SHARE`);
                await tx.$queryRaw(Prisma.sql`SELECT id FROM chat_rooms WHERE id = ${room.id} FOR UPDATE`);
                const current = await tx.chatRoom.findUnique({ where: { id: room.id }, include: this.roomInclude });
                if (!current || current.deletedAt || current.context !== ChatContext.SERVICE_JOB
                    || current.serviceJob?.customerId !== room.serviceJob.customerId || current.serviceJob?.contractorId !== room.serviceJob.contractorId)
                    throw new ForbiddenException('Service conversation changed.');
                this.assertServiceRoomIdentity(current);
                if (!actor && !(await this.canAccessServiceProvider(current.serviceJob, senderId, 'chat'))) throw new ForbiddenException('Service chat permission changed.');
                this.assertServiceJobPaid(current.serviceJob);
                const message = await tx.message.create({ data, include: this.messageInclude });
                if (actor) await this.customerPermissions().audit(tx, actor, 'CUSTOMER_CHAT_MESSAGE_SENT', message.id);
                await tx.chatRoom.update({ where: { id: room.id }, data: { updatedAt: new Date() } });
                return { ...message, serviceSide: actor ? 'customer' as const : 'provider' as const };
            });
        }
        if (room.context !== ChatContext.SUPPORT) {
            return this.prisma.message.create({ data, include: this.messageInclude });
        }
        return this.prisma.$transaction(async tx => {
            await tx.$queryRaw`SELECT id FROM "chat_rooms" WHERE id = ${room.id} FOR UPDATE`;
            const sender = await tx.user.findUnique({ where: { id: senderId }, select: { role: true } });
            if (sender?.role === UserRole.ADMIN) {
                await tx.chatRoom.update({ where: { id: room.id }, data: { supportHumanTakeoverAt: new Date() } });
            } else if (requestsHumanSupport(data.content)) {
                await tx.chatRoom.update({ where: { id: room.id }, data: { supportAiOptedOutAt: new Date(), supportHumanTakeoverAt: new Date() } });
            }
            return tx.message.create({ data, include: this.messageInclude });
        });
    }

    /**
     * Human handoff receipts are part of the same database transaction as the
     * customer's support request. They cannot silently fail after the UI says
     * the request was delivered. The locked system user is verified inside the
     * transaction; the customer never controls the reply author or wording.
     *
     * This fixed receipt is not AI-generated content and does not require
     * consent to send text to an external AI service.
     */
    private async createHumanSupportRequestWithReceipt(
        room: any,
        senderId: string,
        data: Prisma.MessageUncheckedCreateInput,
        options: { reply?: string; humanHandoff?: boolean } = {},
    ): Promise<{ message: any; automaticReply: any }> {
        const handoffRequest = options.humanHandoff !== false;
        let fixedReply = handoffRequest ? HUMAN_HANDOFF_REPLY : options.reply;
        if (!fixedReply) {
            throw new BadRequestException('Missing trusted support response');
        }
        const botUserId = process.env.MAZIUM_SUPPORT_BOT_USER_ID;
        if (!botUserId) {
            throw new ServiceUnavailableException('Human support receipt is temporarily unavailable. Please try again.');
        }
        return this.prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM "chat_rooms" WHERE id = ${room.id} FOR UPDATE`;
            const currentRoom = await tx.chatRoom.findUnique({
                where: { id: room.id },
                include: {
                    initiator: { select: { role: true } },
                    participant: { select: { role: true } },
                },
            });
            if (!currentRoom || currentRoom.context !== ChatContext.SUPPORT ||
                currentRoom.deletedAt || currentRoom.supportClosedAt) {
                throw new NotFoundException('Open support conversation not found');
            }
            const adminId = currentRoom.initiator.role === UserRole.ADMIN &&
                currentRoom.participant.role !== UserRole.ADMIN
                    ? currentRoom.initiatorId
                    : currentRoom.participant.role === UserRole.ADMIN &&
                        currentRoom.initiator.role !== UserRole.ADMIN
                        ? currentRoom.participantId : null;
            const customerId = adminId === currentRoom.initiatorId
                ? currentRoom.participantId : currentRoom.initiatorId;
            if (!adminId || senderId !== customerId || botUserId === adminId ||
                botUserId === currentRoom.initiatorId || botUserId === currentRoom.participantId) {
                throw new ForbiddenException('Invalid human-support sender or room identity');
            }
            const bot = await tx.user.findUnique({
                where: { id: botUserId },
                select: { role: true, deletedAt: true, lockoutUntil: true },
            });
            if (!bot || bot.role === UserRole.ADMIN || bot.deletedAt ||
                !bot.lockoutUntil || bot.lockoutUntil.getTime() <= Date.now()) {
                throw new ServiceUnavailableException('Human support receipt is temporarily unavailable. Please try again.');
            }
            // Check the plan while holding the room lock so a concurrent
            // opt-out or staff takeover cannot race a fixed automatic reply.
            const incoming = typeof data.content === 'string' ? data.content : '';
            const plan = await this.planSupportReply(tx, currentRoom, incoming, new Date());
            if (handoffRequest && plan?.kind === 'FIXED' && [HUMAN_HANDOFF_REPLY, SUPPORT_HELP_OFFER].includes(plan.reply)) {
                fixedReply = plan.reply;
            }
            if (plan?.kind !== 'FIXED' || plan.reply !== fixedReply) {
                throw new ForbiddenException('Automatic response no longer eligible');
            }
            const now = new Date();
            if (fixedReply === HUMAN_HANDOFF_REPLY) {
                await tx.chatRoom.update({
                    where: { id: room.id },
                    data: { supportAiOptedOutAt: now, supportHumanTakeoverAt: now },
                });
            }
            const message = await tx.message.create({
                data,
                include: this.messageInclude,
            });
            const automaticReply = await tx.message.create({
                data: {
                    chatRoomId: room.id,
                    senderId: botUserId,
                    clientMessageId: supportAutoReplyClientMessageId(message.id),
                    aiGenerated: true,
                    aiSourceMessageId: message.id,
                    content: fixedReply,
                    // PostgreSQL now() is fixed for this transaction. Keep the
                    // receipt after its customer message when history is reloaded.
                    createdAt: new Date(Math.max(Date.now(), message.createdAt.getTime() + 1)),
                },
                include: this.messageInclude,
            });
            await tx.chatRoom.update({ where: { id: room.id }, data: { updatedAt: new Date() } });
            return { message, automaticReply };
        });
    }

    /**
     * Persist a message exactly once. The client-generated message ID survives
     * WebSocket timeouts and HTTP fallback retries, so a lost acknowledgement
     * cannot create a duplicate message.
     */
    async sendMessage(
        roomId: string,
        senderId: string,
        dto: SendMessageDto,
    ): Promise<{ message: any; created: boolean; automaticReply?: any }> {
        const room = await this.assertCanMessageRoom(roomId, senderId);
        if (dto.clientMessageId?.startsWith('mazium-support-')) {
            throw new BadRequestException('This message identifier is reserved for CarMazium system messages.');
        }
        if (dto.content.startsWith(DISPUTE_EVENT_PREFIX)) {
            throw new BadRequestException('This message format is reserved for CarMazium dispute events.');
        }
        await this.chatContentSafety.assertAllowedText(dto.content, 'MESSAGE');

        if (dto.clientMessageId) {
            const existing = await this.findMessageByClientId(
                senderId,
                dto.clientMessageId,
            );
            if (existing) {
                this.assertIdempotentMessageMatches(existing, roomId, dto.content);
                return { message: await this.messageForViewer(room, senderId, existing), created: false };
            }
        }

        const supportSender = room.context === ChatContext.SUPPORT
            ? await this.prisma.user.findUnique({
                where: { id: senderId }, select: { role: true },
            })
            : null;
        const supportSenderIsAdmin = supportSender?.role === UserRole.ADMIN;
        let message: any;
        let automaticReply: any | undefined;
        try {
            const data = {
                chatRoomId: roomId,
                senderId,
                clientMessageId: dto.clientMessageId,
                content: dto.content,
            };
            if (room.context === ChatContext.SUPPORT && !supportSenderIsAdmin) {
                const plan = await this.planSupportReply(this.prisma, room, dto.content, new Date());
                if (plan?.kind === 'FIXED' && [HUMAN_HANDOFF_REPLY, SUPPORT_HELP_OFFER].includes(plan.reply)) {
                    ({ message, automaticReply } = await this.createHumanSupportRequestWithReceipt(
                        room, senderId, data,
                    ));
                } else if (plan?.kind === 'FIXED') {
                    // Known FAQs, greetings and protected staff escalations are
                    // persisted atomically with the customer's message. This
                    // works even when a scheduled AI dispatcher misses events.
                    ({ message, automaticReply } = await this.createHumanSupportRequestWithReceipt(
                        room, senderId, data, { humanHandoff: false, reply: plan.reply },
                    ));
                } else {
                    message = await this.createInboundMessage(room, senderId, data);
                }
            } else {
                message = await this.createInboundMessage(room, senderId, data);
            }
        } catch (error) {
            // Two retries can race. The unique sender/clientMessageId index is
            // the final authority; if another request won, return that exact
            // saved message rather than surfacing a false failure.
            if (
                dto.clientMessageId &&
                error instanceof Prisma.PrismaClientKnownRequestError &&
                error.code === 'P2002'
            ) {
                const existing = await this.findMessageByClientId(
                    senderId,
                    dto.clientMessageId,
                );
                if (existing) {
                    this.assertIdempotentMessageMatches(existing, roomId, dto.content);
                    return { message: await this.messageForViewer(room, senderId, existing), created: false };
                }
            }
            throw error;
        }

        const routing = await this.resolveMessageRouting(room, senderId, message.serviceSide);
        await this.prisma.chatRoom.update({
            where: { id: roomId },
            data: {
                updatedAt: new Date(),
                ...routing.roomUpdate,
            },
        });

        await this.notifyMessageRecipients(
            routing.recipients,
            roomId,
            message.id,
            'New Message',
            dto.content.substring(0, 50) + (dto.content.length > 50 ? '...' : ''),
        );

        if (room.context === ChatContext.RETAIL && room.listingId) {
            try {
                await this.dealersService.syncRetailLeadActivity({
                    listingId: room.listingId,
                    buyerId: senderId,
                    source: 'chat',
                });
            } catch (error) {
                console.error('[ChatService] Failed to sync retail message to dealer CRM:', error);
            }
        }

        // No separate acknowledgement attempt is needed: explicit handoffs
        // were persisted atomically with their receipts before this point.
        // Other support messages continue through the existing dispatcher.
        if (automaticReply) {
            await this.notifyMessageRecipients(
                [{ id: senderId, role: supportSender!.role }],
                roomId, automaticReply.id, 'MaziuM support reply',
                (automaticReply.content as string).substring(0, 50) + '...',
                { aiGenerated: true },
            );
        }
        if (room.context === ChatContext.SUPPORT && !supportSenderIsAdmin && !automaticReply) {
            this.supportEvents?.publish(roomId, message.id);
        }
        return { message: await this.messageForViewer(room, senderId, message), created: true, automaticReply };
    }

    private assertIdempotentAttachmentMatches(
        existing: any,
        roomId: string,
        dto: SendChatAttachmentDto,
    ): void {
        const content = dto.caption?.trim() || '';
        if (
            existing.chatRoomId !== roomId ||
            existing.content !== content ||
            existing.attachmentPath !== dto.path ||
            existing.attachmentName !== dto.name ||
            existing.attachmentMime !== dto.mime ||
            existing.attachmentSize !== dto.size ||
            existing.deletedAt
        ) {
            throw new BadRequestException(
                'This message retry key has already been used for a different message.',
            );
        }
    }

    /**
     * Send a private photo message. Storage access is scoped to the room and
     * sender path; recipients only receive a short-lived signed read URL.
     */
    async sendAttachmentMessage(
        roomId: string,
        senderId: string,
        dto: SendChatAttachmentDto,
    ): Promise<{ message: any; created: boolean }> {
        const room = await this.assertCanMessageRoom(roomId, senderId);
        if (dto.clientMessageId?.startsWith('mazium-support-')) {
            throw new BadRequestException('This message identifier is reserved for CarMazium system messages.');
        }
        this.chatAttachmentService.validateMetadata(dto.name, dto.mime, dto.size);
        this.chatAttachmentService.assertPathOwnership(dto.path, roomId, senderId);

        const content = dto.caption?.trim() || '';
        if (content.startsWith(DISPUTE_EVENT_PREFIX)) {
            throw new BadRequestException('This message format is reserved for CarMazium dispute events.');
        }
        await this.chatContentSafety.assertAllowedText(content, 'ATTACHMENT_CAPTION');

        if (dto.clientMessageId) {
            const existing = await this.findMessageByClientId(
                senderId,
                dto.clientMessageId,
            );
            if (existing) {
                this.assertIdempotentAttachmentMatches(existing, roomId, dto);
                return {
                    message: await this.messageForViewer(room, senderId, existing, true),
                    created: false,
                };
            }
        }

        await this.chatAttachmentService.assertUploaded(dto.path, dto.mime, dto.size);

        let message: any;
        try {
            message = await this.createInboundMessage(room, senderId, {
                    chatRoomId: roomId,
                    senderId,
                    clientMessageId: dto.clientMessageId,
                    content,
                    attachmentPath: dto.path,
                    attachmentName: dto.name.trim(),
                    attachmentMime: dto.mime,
                    attachmentSize: dto.size,
            });
        } catch (error) {
            if (
                dto.clientMessageId &&
                error instanceof Prisma.PrismaClientKnownRequestError &&
                error.code === 'P2002'
            ) {
                const existing = await this.findMessageByClientId(
                    senderId,
                    dto.clientMessageId,
                );
                if (existing) {
                    this.assertIdempotentAttachmentMatches(existing, roomId, dto);
                    return {
                        message: await this.messageForViewer(room, senderId, existing, true),
                        created: false,
                    };
                }
            }
            throw error;
        }

        const supportSender = room.context === ChatContext.SUPPORT
            ? await this.prisma.user.findUnique({
                where: { id: senderId }, select: { role: true },
            })
            : null;
        const supportSenderIsAdmin = supportSender?.role === UserRole.ADMIN;

        const routing = await this.resolveMessageRouting(room, senderId, message.serviceSide);
        await this.prisma.chatRoom.update({
            where: { id: roomId },
            data: {
                updatedAt: new Date(),
                ...routing.roomUpdate,
            },
        });

        const preview = content
            ? `Photo: ${content.slice(0, 60)}${content.length > 60 ? '…' : ''}`
            : 'You received a photo.';

        await this.notifyMessageRecipients(
            routing.recipients,
            roomId,
            message.id,
            'New Photo',
            preview,
            { hasAttachment: true },
        );

        if (room.context === ChatContext.RETAIL && room.listingId) {
            try {
                await this.dealersService.syncRetailLeadActivity({
                    listingId: room.listingId,
                    buyerId: senderId,
                    source: 'chat',
                });
            } catch (error) {
                console.error('[ChatService] Failed to sync retail photo to dealer CRM:', error);
            }
        }

        if (room.context === ChatContext.SUPPORT && !supportSenderIsAdmin && requestsHumanSupport(content)) {
            this.supportEvents?.publish(roomId, message.id);
        }
        return {
            message: await this.messageForViewer(room, senderId, message, true),
            created: true,
        };
    }

    /**
     * Mark messages as read
     */
    async markRoomRead(roomId: string, userId: string) {
        let serviceReaderSide: 'customer' | 'provider' | undefined;
        const count = await this.markMessagesAsRead(roomId, userId, side => { serviceReaderSide = side; });
        return { count, serviceReaderSide };
    }

    async markMessagesAsRead(roomId: string, userId: string, onServiceSide?: (side: 'customer' | 'provider') => void): Promise<number> {
        const room: any = await this.getRoom(roomId, userId);
        if (room.context === ChatContext.SERVICE_JOB) {
            const customer = room.serviceViewerSide === 'customer';
            const count = await this.prisma.$transaction(async tx => {
                const actor = customer ? await this.customerPermissions().job(userId, 'BOOK', room.serviceJob.id, tx, room.serviceJob.customerId) : null;
                await tx.$queryRaw(Prisma.sql`SELECT id FROM service_jobs WHERE id = ${room.serviceJob.id} FOR SHARE`);
                await tx.$queryRaw(Prisma.sql`SELECT id FROM chat_rooms WHERE id = ${roomId} FOR UPDATE`);
                const current = await tx.chatRoom.findUnique({ where: { id: roomId }, include: this.roomInclude });
                if (!current || current.deletedAt || current.context !== ChatContext.SERVICE_JOB
                    || current.serviceJob?.customerId !== room.serviceJob.customerId || current.serviceJob?.contractorId !== room.serviceJob.contractorId)
                    throw new ForbiddenException('Service conversation changed.');
                this.assertServiceRoomIdentity(current);
                if (!actor && !(await this.canAccessServiceProvider(current.serviceJob, userId))) throw new ForbiddenException('Service chat access changed.');
                const result = await markServiceMessagesRead(tx, roomId, room.serviceJob.customerId, !!actor);
                if (actor) await this.customerPermissions().audit(tx, actor, 'CUSTOMER_CHAT_READ', roomId);
                return result;
            });
            onServiceSide?.(customer ? 'customer' : 'provider');
            return count;
        }
        const role = await this.actorRole(userId);

        if (room.context === ChatContext.DISPUTE) {
            if (!room.disputeCase) {
                throw new ForbiddenException('This dispute conversation is missing its case record.');
            }

            const readState = await this.prisma.disputeReadState.findUnique({
                where: {
                    disputeId_userId: {
                        disputeId: room.disputeCase.id,
                        userId,
                    },
                },
                select: { lastReadAt: true },
            });
            const markedCount = await this.prisma.message.count({
                where: {
                    chatRoomId: roomId,
                    senderId: { not: userId },
                    deletedAt: null,
                    ...(readState?.lastReadAt
                        ? { createdAt: { gt: readState.lastReadAt } }
                        : {}),
                },
            });

            await this.prisma.disputeReadState.upsert({
                where: {
                    disputeId_userId: {
                        disputeId: room.disputeCase.id,
                        userId,
                    },
                },
                update: { lastReadAt: new Date() },
                create: {
                    disputeId: room.disputeCase.id,
                    userId,
                    lastReadAt: new Date(),
                },
            });
            return markedCount;
        }

        const customerId = this.supportCustomerId(room);

        // In a multi-agent SUPPORT room, an admin opening the thread must only
        // mark customer-authored messages as read. Otherwise an agent could
        // accidentally mark a CarMazium reply as "read" on the customer's behalf.
        const senderFilter = room.context === ChatContext.SUPPORT
            && role === UserRole.ADMIN
            && customerId
            ? customerId
            : room.context === ChatContext.SERVICE_JOB && room.serviceJob?.customerId
                ? (room.serviceJob.customerId === userId
                    ? { not: userId }
                    : room.serviceJob.customerId)
                : { not: userId };

        const result = await this.prisma.message.updateMany({
            where: {
                chatRoomId: roomId,
                senderId: senderFilter as any,
                isRead: false,
            },
            data: { isRead: true },
        });

        return result.count;
    }

    /**
     * Get total unread message count for a user
     */
    async getUnreadCount(userId: string): Promise<number> {
        const rooms = await this.getUserRooms(userId);
        return rooms.reduce((total, room) => total + Number(room.unreadCount || 0), 0);
    }

    /**
     * Lightweight counterpart lookup for the initial presence snapshot. Do not
     * hydrate message previews or unread counts during every socket connect.
     */
    async getUserPresencePartnerIds(userId: string): Promise<string[]> {
        const role = await this.actorRole(userId);
        const customer = await this.serviceCustomer(userId);
        const serviceActor = role === UserRole.ADMIN
            ? null
            : await this.serviceActorForRooms(userId);
        const membership: Prisma.ChatRoomWhereInput[] = role === UserRole.ADMIN
            ? [
                        { context: ChatContext.SUPPORT },
                        {
                            context: ChatContext.DISPUTE,
                            disputeCase: { is: { joinedAdminId: userId } },
                        },
                        { initiatorId: userId, NOT: { context: ChatContext.SERVICE_JOB } },
                        { participantId: userId, NOT: { context: ChatContext.SERVICE_JOB } },
                    ]
                    : [
                        { initiatorId: userId, NOT: { context: ChatContext.SERVICE_JOB } },
                        { participantId: userId, NOT: { context: ChatContext.SERVICE_JOB } },
                    ];
        if (customer) membership.push({ context: ChatContext.SERVICE_JOB, serviceJob: { is: this.customerPermissions().jobsWhere(customer) } });
        if (serviceActor && (!serviceActor.isStaff || serviceActor.canView)) {
            membership.push({
                context: ChatContext.SERVICE_JOB,
                serviceJob: {
                    is: {
                        contractorId: serviceActor.contractorProfileId,
                        serviceType: { in: serviceActor.allowedServiceTypes },
                    },
                },
            });
        }
        const rooms = await this.prisma.chatRoom.findMany({
            where: {
                OR: membership,
                deletedAt: null,
                blocks: { none: { revokedAt: null } },
            },
            select: {
                initiatorId: true,
                participantId: true,
                context: true,
                initiator: { select: { role: true } },
                participant: { select: { role: true } },
                disputeCase: {
                    select: {
                        buyerId: true,
                        joinedAdminId: true,
                    },
                },
                serviceJob: {
                    select: { customerId: true, contractor: { select: { userId: true } } },
                },
            },
        });

        if (customer) await this.customerPermissions().runtime(userId, 'BOOK', undefined, customer.customerId);
        return Array.from(new Set(rooms
            .filter(room => room.context !== ChatContext.SERVICE_JOB || this.serviceRoomIdentityMatches(room))
            .map((room) => {
                if (room.initiatorId === userId) return room.participantId;
                if (room.participantId === userId) return room.initiatorId;
                if (room.context === ChatContext.SUPPORT) {
                    return room.initiator.role === UserRole.ADMIN
                        ? room.participantId
                        : room.initiatorId;
                }
                if (
                    room.context === ChatContext.DISPUTE &&
                    room.disputeCase?.joinedAdminId === userId
                ) {
                    return room.disputeCase.buyerId;
                }
                if (room.context === ChatContext.SERVICE_JOB) {
                    return customer?.customerId === room.serviceJob?.customerId ? room.participantId : room.serviceJob?.customerId ?? room.initiatorId;
                }
                return null;
            })
            .filter((id): id is string => !!id)));
    }

    /**
     * Get room IDs for a user (for WebSocket room joining)
     */
    async getUserRoomIds(userId: string): Promise<string[]> {
        const role = await this.actorRole(userId);
        const customer = await this.serviceCustomer(userId);
        const serviceActor = role === UserRole.ADMIN
            ? null
            : await this.serviceActorForRooms(userId);
        const membership: Prisma.ChatRoomWhereInput[] = role === UserRole.ADMIN
            ? [
                        { context: ChatContext.SUPPORT },
                        {
                            context: ChatContext.DISPUTE,
                            disputeCase: { is: { joinedAdminId: userId } },
                        },
                        { initiatorId: userId, NOT: { context: ChatContext.SERVICE_JOB } },
                        { participantId: userId, NOT: { context: ChatContext.SERVICE_JOB } },
                    ]
                    : [
                        { initiatorId: userId, NOT: { context: ChatContext.SERVICE_JOB } },
                        { participantId: userId, NOT: { context: ChatContext.SERVICE_JOB } },
                    ];
        if (customer) membership.push({ context: ChatContext.SERVICE_JOB, serviceJob: { is: this.customerPermissions().jobsWhere(customer) } });
        if (serviceActor && (!serviceActor.isStaff || serviceActor.canView)) {
            membership.push({
                context: ChatContext.SERVICE_JOB,
                serviceJob: {
                    is: {
                        contractorId: serviceActor.contractorProfileId,
                        serviceType: { in: serviceActor.allowedServiceTypes },
                    },
                },
            });
        }
        const rooms = await this.prisma.chatRoom.findMany({
            where: {
                OR: membership,
                deletedAt: null,
                blocks: { none: { revokedAt: null } },
            },
            select: { id: true, context: true, initiatorId: true, participantId: true,
                serviceJob: { select: { customerId: true, contractor: { select: { userId: true } } } } },
        });

        if (customer) await this.customerPermissions().runtime(userId, 'BOOK', undefined, customer.customerId);
        return rooms.filter(r => r.context !== ChatContext.SERVICE_JOB || this.serviceRoomIdentityMatches(r)).map(r => r.id);
    }
}
