import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, Query, Patch, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { StandardResponse } from '../listings/dto/response.dto';
import {
    ServiceOperationsService,
    type AdminCapabilityEvidenceMetadataInput,
    type AdminProviderDetailsUpdateInput,
    type CapabilityEvidenceReviewInput,
    type CapabilityEvidenceUploadInput,
    type ServiceCaseEntryInput,
} from './service-operations.service';
import { TradeTeamService } from './trade-team.service';
import { ServicesService } from './services.service';
import { ForbiddenException } from '@nestjs/common';
import { ResolveDisputeDto } from './dto';
import { BusinessOperatingBaseService } from './business-operating-base.service';

@ApiTags('Trade Exchange provider verification')
@ApiCookieAuth()
@Controller('services/operations')
@UseGuards(SessionAuthGuard)
export class ServiceOperationsController {
    constructor(private readonly operations: ServiceOperationsService, private readonly services: ServicesService, private readonly tradeTeam: TradeTeamService) { }


    // Private phase-1 shared-business evidence; these routes do not enable radius coverage.
    @Inject(BusinessOperatingBaseService)
    private readonly operatingBases!: BusinessOperatingBaseService;

    @Get('capabilities/:id/operating-base')
    @Header('Cache-Control', 'private, no-store')
    async operatingBase(@CurrentUser() user: any, @Param('id') id: string) {
        return new StandardResponse(await this.operatingBases.get(user.id, id));
    }

    @Post('capabilities/:id/operating-base')
    @UseGuards(ThrottlerGuard)
    @Throttle({ default: { limit: 10, ttl: 60_000 } })
    @Header('Cache-Control', 'private, no-store')
    async submitOperatingBase(@CurrentUser() user: any, @Param('id') id: string, @Body() body: unknown) {
        return new StandardResponse(await this.operatingBases.submit(user.id, id, body));
    }

    @Get('capabilities/:id/operating-base/submissions/:submissionId/proof')
    @UseGuards(ThrottlerGuard)
    @Throttle({ default: { limit: 20, ttl: 60_000 } })
    @Header('Cache-Control', 'private, no-store')
    async operatingBaseProof(@CurrentUser() user: any, @Param('id') id: string, @Param('submissionId') submissionId: string) {
        return new StandardResponse(await this.operatingBases.proofPreview(user.id, id, submissionId));
    }

    private async assertParticipant(user: any, id: string) {
        const actor = await this.tradeTeam.tryResolveActor(user.id);
        const job = await this.services.getJob({ userId: user.id, role: user.role, contractorProfileId: actor?.contractorProfileId }, id);
        if (job.viewerRole === 'customer') return 'customer';
        if (!actor || job.contractorId !== actor.contractorProfileId) throw new ForbiddenException('Only the customer or assigned provider can add case evidence.');
        await this.tradeTeam.assertJobPermission(actor, id, 'manage');
        return 'provider';
    }

    @Get('jobs/:id/completion-evidence')
    @Header('Cache-Control', 'private, no-store')
    async completionEvidence(@CurrentUser() user: any, @Param('id') id: string) {
        const actor = await this.tradeTeam.tryResolveActor(user.id);
        const job = await this.services.getJob({ userId: user.id, role: user.role, contractorProfileId: actor?.contractorProfileId }, id);
        if (job.viewerRole === 'customer') return new StandardResponse(await this.operations.customerCompletionEvidence(user.id, id));
        if (user.role !== 'ADMIN') {
            if (!actor || job.contractorId !== actor.contractorProfileId) throw new ForbiddenException('Not a booking participant.');
            await this.tradeTeam.assertJobPermission(actor, id, 'view');
        }
        return new StandardResponse(await this.operations.completionEvidence(id));
    }

    @Post('jobs/:id/completion-evidence')
    @Header('Cache-Control', 'private, no-store')
    @UseGuards(ThrottlerGuard)
    @Throttle({ default: { limit: 10, ttl: 60_000 } })
    @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
    async uploadCompletionEvidence(@CurrentUser() user: any, @Param('id') id: string, @UploadedFile() file: any, @Body() body: { label?: string }) {
        const actor = await this.tradeTeam.tryResolveActor(user.id);
        if (!actor) throw new ForbiddenException('Only the assigned provider can upload completion evidence.');
        await this.tradeTeam.assertJobPermission(actor, id, 'complete');
        return new StandardResponse(await this.operations.uploadCompletionEvidence(user.id, actor.contractorProfileId, id, file, body?.label));
    }

    @Post('jobs/:id/case-note')
    async addCaseNote(@CurrentUser() user: any, @Param('id') id: string, @Body() body: { note: string }) {
        const participant = await this.assertParticipant(user, id);
        if (participant === 'customer') return new StandardResponse(await this.operations.customerAddDisputeEntry(user.id, id, { kind: 'NOTE', note: body.note }));
        return new StandardResponse(await this.operations.adminAddDisputeEntry(user.id, id, { kind: 'NOTE', note: body.note }));
    }

    @Post('jobs/:id/evidence')
    @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
    async addCaseEvidence(@CurrentUser() user: any, @Param('id') id: string, @UploadedFile() file: any, @Body() body: { label?: string }) {
        const participant = await this.assertParticipant(user, id);
        if (participant === 'customer') return new StandardResponse(await this.operations.customerUploadDisputeDocument(user.id, id, file, body?.label));
        return new StandardResponse(await this.operations.adminUploadDisputeDocument(user.id, id, file, body?.label));
    }

    @Get('capabilities/:id/attachments')
    @ApiOperation({ summary: 'Verification documents attached to one of the caller’s service applications' })
    async capabilityAttachments(@CurrentUser() user: any, @Param('id') id: string) {
        return new StandardResponse(await this.operations.providerCapabilityEntries(user.id, id));
    }

    @Post('capabilities/:id/declaration')
    async declaration(@CurrentUser() user: any, @Param('id') id: string, @Body() body: Record<string, unknown>) {
        return new StandardResponse(await this.operations.declareProviderBusiness(user.id, id, body));
    }

    @Get('capabilities/:id/verification')
    @ApiOperation({ summary: 'Service-specific provider verification checklist and evidence state' })
    async capabilityVerification(@CurrentUser() user: any, @Param('id') id: string) {
        return new StandardResponse(await this.operations.providerCapabilityVerification(user.id, id));
    }

    @Post('capabilities/:id/attachments')
    @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
    @ApiOperation({ summary: 'Securely upload typed private verification evidence to one service application' })
    async addCapabilityAttachment(
        @CurrentUser() user: any,
        @Param('id') id: string,
        @UploadedFile() file: any,
        @Body() body: CapabilityEvidenceUploadInput,
    ) {
        return new StandardResponse(
            await this.operations.uploadProviderCapabilityDocument(user.id, id, file, body),
        );
    }

    @Delete('capabilities/:id/attachments/:entryId')
    @ApiOperation({ summary: 'Delete one of the caller’s private verification documents' })
    async deleteCapabilityAttachment(
        @CurrentUser() user: any,
        @Param('id') id: string,
        @Param('entryId') entryId: string,
    ) {
        return new StandardResponse(
            await this.operations.deleteProviderCapabilityDocument(user.id, id, entryId),
        );
    }
}

@ApiTags('Admin — Trade Exchange operations')
@ApiCookieAuth()
@Controller('admin/services/operations')
@UseGuards(SessionAuthGuard, RolesGuard, ThrottlerGuard)
@Roles(UserRole.ADMIN)
export class AdminServiceOperationsController {
    constructor(private readonly operations: ServiceOperationsService) { }

    @Inject(BusinessOperatingBaseService)
    private readonly operatingBases!: BusinessOperatingBaseService;

    @Get('capabilities/:id/operating-base')
    @Header('Cache-Control', 'private, no-store')
    async operatingBase(@CurrentUser() admin: any, @Param('id') id: string) {
        return new StandardResponse(await this.operatingBases.get(admin.id, id, true));
    }

    @Post('capabilities/:id/operating-base/submissions/:submissionId/review')
    @Header('Cache-Control', 'private, no-store')
    async reviewOperatingBase(@CurrentUser() admin: any, @Param('id') id: string,
        @Param('submissionId') submissionId: string, @Body() body: unknown) {
        return new StandardResponse(await this.operatingBases.review(admin.id, id, submissionId, body));
    }

    @Post('capabilities/:id/operating-base/submissions/:submissionId/withdraw')
    @Throttle({ default: { limit: 10, ttl: 60_000 } })
    @Header('Cache-Control', 'private, no-store')
    async withdrawOperatingBase(@CurrentUser() admin: any, @Param('id') id: string,
        @Param('submissionId') submissionId: string, @Body() body: unknown) {
        return new StandardResponse(await this.operatingBases.withdraw(admin.id, id, submissionId, body));
    }

    @Get('capabilities/:id/operating-base/submissions/:submissionId/proof')
    @UseGuards(ThrottlerGuard)
    @Throttle({ default: { limit: 20, ttl: 60_000 } })
    @Header('Cache-Control', 'private, no-store')
    async operatingBaseProof(@CurrentUser() admin: any, @Param('id') id: string, @Param('submissionId') submissionId: string) {
        return new StandardResponse(await this.operatingBases.proofPreview(admin.id, id, submissionId, true));
    }


    @Get('capabilities/:id')
    @ApiOperation({ summary: 'Provider application detail including uploaded verification documents' })
    async capability(@Param('id') id: string) {
        return new StandardResponse(await this.operations.adminCapabilityDetail(id));
    }

    @Patch('capabilities/:id/provider')
    @ApiOperation({ summary: 'Correct provider business details from the admin review screen' })
    async updateProviderDetails(
        @CurrentUser() admin: any,
        @Param('id') id: string,
        @Body() body: AdminProviderDetailsUpdateInput,
    ) {
        return new StandardResponse(
            await this.operations.adminUpdateProviderDetails(admin.id, id, body),
        );
    }

    @Post('capabilities/:id/evidence/upload')
    @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
    @ApiOperation({ summary: 'Upload private verification evidence on behalf of a provider' })
    async uploadCapabilityEvidence(
        @CurrentUser() admin: any,
        @Param('id') id: string,
        @UploadedFile() file: any,
        @Body() body: CapabilityEvidenceUploadInput,
    ) {
        return new StandardResponse(
            await this.operations.adminUploadCapabilityDocument(admin.id, id, file, body),
        );
    }

    @Patch('capabilities/:id/evidence/:entryId/metadata')
    @ApiOperation({ summary: 'Correct verification evidence classification and metadata; reviewed evidence returns to pending review' })
    async updateCapabilityEvidenceMetadata(
        @CurrentUser() admin: any,
        @Param('id') id: string,
        @Param('entryId') entryId: string,
        @Body() body: AdminCapabilityEvidenceMetadataInput,
    ) {
        return new StandardResponse(
            await this.operations.adminUpdateCapabilityEvidenceMetadata(admin.id, id, entryId, body),
        );
    }

    @Patch('capabilities/:id/evidence/:entryId')
    @ApiOperation({ summary: 'Approve or reject one provider verification evidence item' })
    async reviewCapabilityEvidence(
        @CurrentUser() admin: any,
        @Param('id') id: string,
        @Param('entryId') entryId: string,
        @Body() body: CapabilityEvidenceReviewInput,
    ) {
        return new StandardResponse(
            await this.operations.adminReviewCapabilityEvidence(admin.id, id, entryId, body),
        );
    }

    @Get('jobs/:id')
    @ApiOperation({ summary: 'Read-only admin view of a Trade Exchange job, quotes, payment and dispute case entries' })
    async job(@Param('id') id: string) {
        return new StandardResponse(await this.operations.adminJobDetail(id));
    }

    @Get('leads/:id')
    @ApiOperation({ summary: 'Finance / Warranty enquiry detail with every matched provider and response' })
    async lead(@Param('id') id: string) {
        return new StandardResponse(await this.operations.adminLeadDetail(id));
    }

    @Post('jobs/:id/case-entry')
    @ApiOperation({ summary: 'Add an admin note to a disputed service job' })
    async addCaseEntry(
        @CurrentUser() admin: any,
        @Param('id') id: string,
        @Body() body: ServiceCaseEntryInput,
    ) {
        return new StandardResponse(await this.operations.adminAddDisputeEntry(admin.id, id, body));
    }

    @Post('jobs/:id/case-entry/upload')
    @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
    @ApiOperation({ summary: 'Securely upload private evidence to a disputed service job' })
    async uploadCaseEntry(
        @CurrentUser() admin: any,
        @Param('id') id: string,
        @UploadedFile() file: any,
        @Body() body: { label?: string },
    ) {
        return new StandardResponse(
            await this.operations.adminUploadDisputeDocument(admin.id, id, file, body?.label),
        );
    }

    @Delete('jobs/:id/case-entry/:entryId')
    @ApiOperation({ summary: 'Delete a private evidence document from a service dispute case' })
    async deleteCaseEntry(
        @Param('id') id: string,
        @Param('entryId') entryId: string,
    ) {
        return new StandardResponse(await this.operations.adminDeleteDisputeDocument(id, entryId));
    }

    @Get('jobs/:id/commission-previews')
    @Header('Cache-Control', 'private, no-store')
    async commissionPreviews(@Param('id') id: string) {
        return new StandardResponse(await this.operations.commissionPreviews(id));
    }

    @Post('jobs/:id/commission-previews')
    @Throttle({ default: { limit: 10, ttl: 60000 } })
    @Header('Cache-Control', 'private, no-store')
    async prepareCommissionPreviews(@Param('id') id: string, @CurrentUser() user: any, @Body() body: unknown) {
        return new StandardResponse(await this.operations.prepareCommissionPreviews(id, user.id, body));
    }

    @Get('jobs/:id/supplier-receipts')
    @Header('Cache-Control', 'private, no-store')
    async supplierReceipts(@Param('id') id: string) {
        return new StandardResponse(await this.operations.adminSupplierReceipts(id));
    }

    @Post('jobs/:id/supplier-receipts')
    @Throttle({ default: { limit: 10, ttl: 60000 } })
    @Header('Cache-Control', 'private, no-store')
    async recordSupplierReceipt(@Param('id') id: string, @CurrentUser() user: any, @Body() body: unknown) {
        return new StandardResponse(await this.operations.recordSupplierReceipt(id, user.id, body));
    }

    @Get('pending-refunds')
    @Throttle({ default: { limit: 20, ttl: 60000 } })
    @Header('Cache-Control', 'private, no-store')
    @ApiOperation({ summary: 'List unfinished sandbox refunds, oldest first' })
    async pendingRefundCases(@Query('after') after?:string) {
        return new StandardResponse(await this.operations.pendingRefundCases(after));
    }

    @Post('jobs/:id/sandbox-customer-refund')
    @Throttle({ default: { limit: 3, ttl: 60000 } })
    @Header('Cache-Control', 'private, no-store')
    @ApiOperation({ summary: 'Run or reconcile one confirmed customer refund in the isolated sandbox' })
    async refundCustomerChargeSandbox(@Param('id') id:string,@CurrentUser() admin:any,@Body() body:unknown) {
        return new StandardResponse(await this.operations.refundCustomerChargeSandbox(id,admin.id,body));
    }

    @Post('jobs/:id/payout-match')
    @HttpCode(200)
    @Header('Cache-Control', 'private, no-store')
    @Throttle({ default: { limit: 5, ttl: 60000 } })
    @ApiOperation({ summary: 'Check whether a supplier transfer credit appears in an automatic payout' })
    async payoutMatch(@Param('id') id: string, @Body() body: unknown) {
        return new StandardResponse(await this.operations.adminPayoutMatch(id, body));
    }

    @Get('jobs/:id/payment-allocation')
    @Header('Cache-Control', 'private, no-store')
    @Throttle({ default: { limit: 10, ttl: 60000 } })
    @ApiOperation({ summary: 'Review supplier allocation before transfers and recoveries' })
    async paymentAllocation(@Param('id') id: string, @Query('serviceRefundPence') amount?: string) {
        return new StandardResponse(await this.operations.adminPaymentAllocation(id,amount));
    }

    @Post('jobs/:id/resolve')
    @Throttle({ default: { limit: 5, ttl: 60_000 } })
    @ApiOperation({ summary: 'Resolve a disputed service job through the audited settlement workflow' })
    async resolve(
        @CurrentUser() admin: any,
        @Param('id') id: string,
        @Body() body: ResolveDisputeDto,
    ) {
        return new StandardResponse(await this.operations.adminResolveDispute(admin.id, id, body));
    }
}
