import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, ServiceType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { resolveDealerActor, hasDealerPermission, DealerPermission } from '../dealers/dealer-access';
import { TradeTeamService } from '../services/trade-team.service';
import { businessCards } from './dashboard-cards.generated';
import { requestedDealerWorkspace } from '../dealers/dealer-workspace-context';

export const THEMES = ['ocean', 'teal', 'emerald', 'amber', 'violet', 'rose'];
export const SIZES = ['compact', 'standard', 'wide'];
export interface Layout { order: string[]; hidden: string[]; removed?: string[]; appearance?: Record<string, {theme?: string; size?: string; metric?: string}> }
const record = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const savedLayouts = (value: unknown): Record<string, any> => record(value) && record(value.businessDashboardLayouts) ? value.businessDashboardLayouts : {};
const ids = new Set<string>(businessCards.map(c => c.id));
export function validateLayout(input: unknown): Layout {
    if (!record(input) || Object.keys(input).some(k => !['order','hidden','removed','appearance'].includes(k))) throw new BadRequestException('Invalid dashboard layout');
    const result: Layout = { order: [], hidden: [] };
    for (const key of ['order','hidden','removed'] as const) {
        const value = input[key] ?? [];
        if (!Array.isArray(value) || value.length > ids.size || value.some(id => typeof id !== 'string' || !ids.has(id)) || new Set(value).size !== value.length) throw new BadRequestException(`Invalid ${key} cards`);
        result[key] = value;
    }
    if (input.appearance !== undefined) {
        if (!record(input.appearance) || Object.keys(input.appearance).length > ids.size) throw new BadRequestException('Invalid card appearance');
        result.appearance = {};
        for (const [id, value] of Object.entries(input.appearance)) {
            const card = businessCards.find(c => c.id === id);
            if (!card || !record(value) || Object.keys(value).some(k => !['theme','size','metric'].includes(k)) ||
                (value.theme !== undefined && !THEMES.includes(value.theme)) || (value.size !== undefined && !SIZES.includes(value.size)) ||
                (value.metric !== undefined && !(card.metrics as readonly string[]).includes(value.metric))) throw new BadRequestException('Invalid card settings');
            result.appearance[id] = value;
        }
    }
    return result;
}

@Injectable()
export class BusinessDashboardService {
    constructor(private readonly prisma: PrismaService, private readonly config: ConfigService, private readonly team: TradeTeamService) {}
    private async context(userId: string) {
        if (requestedDealerWorkspace(userId) === 'personal') throw new ForbiddenException('Choose a Work account to open its business dashboard.');
        if (this.config.get('BUSINESS_DASHBOARD_ENABLED') !== 'true') throw new NotFoundException();
        const user = await this.prisma.user.findUnique({where:{id:userId}, select:{id:true,deletedAt:true,preferences:true}});
        if (!user || user.deletedAt) throw new ForbiddenException('Account unavailable');
        const dealer = await resolveDealerActor(this.prisma, userId);
        const ownProvider = await this.prisma.contractorProfile.findUnique({where:{userId},select:{id:true,deletedAt:true}});
        const actor = await this.team.tryResolveActor(userId);
        // Never mix an owned business with another business where this user is staff.
        const ownerId = dealer?.ownerUserId ?? (ownProvider && !ownProvider.deletedAt ? userId : actor?.businessOwnerUserId);
        if (!ownerId) throw new ForbiddenException('A business account or active membership is required');
        const business = await this.prisma.dealerProfile.findUnique({where:{userId:ownerId},select:{id:true,companyName:true,deletedAt:true,isVerified:true,user:{select:{role:true,deletedAt:true,stripeConnectOnboardingComplete:true}}}});
        if (!business || business.deletedAt || business.user.deletedAt) throw new ForbiddenException('Business unavailable');
        const provider = await this.prisma.contractorProfile.findUnique({where:{userId:ownerId},select:{id:true,deletedAt:true,capabilities:{select:{serviceType:true,status:true,verificationExpiresAt:true}}}});
        const trade = actor?.businessOwnerUserId === ownerId && provider && !provider.deletedAt ? actor : null;
        const owner = ownerId === userId;
        const validProvider = provider && !provider.deletedAt ? provider : null;
        const cards = businessCards.filter(c => {
            if (c.access === 'business') return true;
            if (c.access === 'owner') return owner;
            if (c.access === 'providerOwner') return owner && !!validProvider;
            if (c.access === 'providerView') return (owner && !!validProvider) || !!trade?.canView;
            return business.user.role === 'DEALER' && business.isVerified && !!dealer && hasDealerPermission(dealer, c.access as DealerPermission);
        }).map(c => c.id === 'dealer-messages' && business.user.role !== 'DEALER'
            ? {...c,href:'/dashboard/service/messages',stackScreen:'ProviderMessages'} : {...c});
        const stored = savedLayouts(user.preferences)[business.id];
        let preferences: Layout = {order:[],hidden:[]};
        if (record(stored)) { try { preferences = validateLayout(stored.preferences); } catch { /* Corrupt saved cosmetics cannot grant permissions. */ } }
        return {userId,ownerId,business,owner,provider:validProvider,trade,cards,preferences,revision:Number.isSafeInteger(stored?.revision) ? stored.revision : 0};
    }
    async save(userId: string, input: unknown) {
        if (!record(input) || Object.keys(input).some(k => !['businessId','expectedRevision','preferences'].includes(k)) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 || input.expectedRevision >= Number.MAX_SAFE_INTEGER) throw new BadRequestException('Invalid layout revision');
        const preferences = validateLayout(input.preferences);
        const ctx = await this.context(userId);
        if (input.businessId !== ctx.business.id) throw new ForbiddenException('Business context changed. Reload your dashboard.');
        await this.prisma.$transaction(async tx => {
            const rows = await tx.$queryRaw<{preferences:Prisma.JsonValue}[]>`SELECT preferences FROM users WHERE id = ${userId} AND "deletedAt" IS NULL FOR UPDATE`;
            if (!rows.length) throw new ForbiddenException('Account unavailable');
            const current = savedLayouts(rows[0].preferences)[ctx.business.id];
            if ((current?.revision ?? 0) !== input.expectedRevision) throw new ConflictException('Your dashboard changed on another device. Reload before saving.');
            const entry = JSON.stringify({[ctx.business.id]:{schemaVersion:2,revision:input.expectedRevision+1,preferences}});
            await tx.$executeRaw`UPDATE users SET preferences = COALESCE(preferences, '{}'::jsonb) || jsonb_build_object('businessDashboardLayouts', COALESCE(preferences->'businessDashboardLayouts','{}'::jsonb) || ${entry}::jsonb), "updatedAt"=NOW() WHERE id=${userId}`;
        });
        return this.get(userId);
    }
    async get(userId: string) {
        const c = await this.context(userId);
        const jobScope = c.owner && c.provider ? {contractorId:c.provider.id,serviceType:{in:[ServiceType.DELIVERY, ServiceType.INSPECTION]}} : c.trade?.canView ? {contractorId:c.trade.contractorProfileId,serviceType:{in:c.trade.allowedServiceTypes}} : null;
        const cards = await Promise.all(c.cards.map(async card => {
            const metric = c.preferences.appearance?.[card.id]?.metric ?? card.metrics[0];
            if (c.preferences.hidden.includes(card.id) || c.preferences.removed?.includes(card.id)) return card;
            try {
                return await this.metric(card, metric, c, jobScope);
            } catch { return {...card,value:'Unavailable',detail:'Could not load this metric. Try refreshing.',error:true}; }
        }));
        const alerts: {id:string;label:string;href:string;stackScreen:string;stackParams?:object}[] = [];
        const setup = {href:'/dashboard/partner#provider-business',stackScreen:'PartnerDashboard',stackParams:{openSection:'business'}};
        if (c.owner && !c.business.isVerified) alerts.push({id:'business-verification',label:'Complete your business verification',...setup});
        if (c.owner && c.provider) {
            if (!c.business.user.stripeConnectOnboardingComplete) alerts.push({id:'payments',label:'Complete your payment account checks',...setup});
            if (c.provider.capabilities.some(cap => cap.status !== 'APPROVED' || !cap.verificationExpiresAt || cap.verificationExpiresAt <= new Date())) alerts.push({id:'insurance',label:'Review service eligibility and insurance',...setup});
        }
        if (jobScope) {
            const destination = {href:'/dashboard/service/jobs?tab=mine',stackScreen:'ProviderJobs',stackParams:{initialTab:'assigned'}};
            try {
                const [disputes, failures] = await Promise.all([
                    this.prisma.serviceJob.count({where:{...jobScope,status:'DISPUTED'}}),
                    this.prisma.servicePayment.count({where:{contractorId:jobScope.contractorId,job:{serviceType:jobScope.serviceType},status:'FAILED'}}),
                ]);
                if (disputes) alerts.push({id:'disputes',label:`${disputes} service dispute${disputes === 1 ? '' : 's'} need attention`,...destination});
                if (failures) alerts.push({id:'payment-failures',label:`${failures} failed service payment${failures === 1 ? '' : 's'} need attention`,...destination});
            } catch { alerts.push({id:'alerts-unavailable',label:'Payment and dispute alerts could not be checked. Review your bookings.',...destination}); }
        }
        return {businessId:c.business.id,businessName:c.business.companyName,revision:c.revision,preferences:c.preferences,cards,alerts};
    }
    private async metric(card: any, metric: string, c: Awaited<ReturnType<BusinessDashboardService['context']>>, jobScope: any) {
        let value: string | number = 'Open'; let detail = 'Go directly to this section';
        if (metric === 'activeListings' || metric === 'allListings') {
            value = await this.prisma.listing.count({where:{sellerId:c.ownerId,deletedAt:null,...(metric === 'activeListings' ? {status:'ACTIVE' as const} : {})}});
            detail = metric === 'activeListings' ? 'Currently active vehicles' : 'All retained vehicle listings';
        } else if (metric === 'activeAuctions') {
            value = await this.prisma.auction.count({where:{status:'ACTIVE',listing:{sellerId:c.ownerId,deletedAt:null}}}); detail = 'Currently active vehicle auctions';
        } else if (metric === 'approvedServices') {
            value = c.provider?.capabilities.filter(cap => cap.status === 'APPROVED' && cap.verificationExpiresAt && cap.verificationExpiresAt > new Date()).length ?? 0; detail = 'Current approved service capabilities';
        } else if ((metric === 'activeJobs' || metric === 'completedJobs') && jobScope) {
            value = await this.prisma.serviceJob.count({where:{...jobScope,status:{in:metric === 'activeJobs' ? ['ACCEPTED','PAID','IN_PROGRESS'] : ['COMPLETED','RELEASED']}}}); detail = metric === 'activeJobs' ? 'Assigned work in progress' : 'Completed work · all time';
        } else if ((metric === 'releasedTransfers' || metric === 'awaitingRelease') && c.owner && c.provider) {
            const total = await this.prisma.servicePayment.aggregate({where:{contractorId:c.provider.id,status:metric === 'releasedTransfers' ? 'RELEASED' : 'PAID',refundAmountPence:0,stripeReversalId:null,externalDisputeId:null,...(metric === 'releasedTransfers' ? {stripeTransferId:{not:null}} : {})},_sum:{contractorPence:true}});
            if (!Number.isSafeInteger(total._sum.contractorPence ?? 0)) throw new Error('Financial aggregate exceeds safe minor-unit representation');
            value = new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format((total._sum.contractorPence ?? 0)/100);
            detail = metric === 'releasedTransfers' ? 'Transfers released · all time · not bank payouts; excludes refunded, reversed or disputed payments' : 'Provider allocation awaiting release · all time; excludes refunded or disputed payments';
        }
        return {...card,value,detail};
    }
}
