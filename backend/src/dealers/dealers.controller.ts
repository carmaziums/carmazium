import {
    Controller,
    UploadedFile,
    UseInterceptors,
    BadRequestException,
    Get,
    Headers,
    Post,
    Patch,
    Delete,
    Body,
    Param,
    Query,
    UseGuards,
    HttpCode,
    HttpStatus,
    ParseIntPipe,
    DefaultValuePipe,
    Res,
} from '@nestjs/common';
import {
    ApiTags,
    ApiOperation,
    ApiParam,
    ApiQuery,
    ApiResponse,
    ApiCookieAuth,
    ApiProduces,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { DealersService } from './dealers.service';
import { requestedDealerWorkspace } from './dealer-workspace-context';
import { PurchaseReceiptPdfService } from './purchase-receipt-pdf.service';
import { KycDocumentsService, isKycDocumentField } from './kyc-documents.service';
import { CreateLeadDto } from './dto/create-lead.dto';
import { UpdateLeadDto } from './dto/update-lead.dto';
import { TrackDealerCallDto } from './dto/track-dealer-call.dto';
import { InviteStaffDto } from './dto/invite-staff.dto';
import { CreateKycDto } from './dto/create-kyc.dto';
import { CreateInspectionNoteDto } from './dto/create-inspection-note.dto';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { StandardResponse, PaginatedResponse } from '../listings/dto/response.dto';

@ApiTags('Dealers')
@Controller('dealers')
@UseGuards(SessionAuthGuard)
@ApiCookieAuth()
export class DealersController {
    constructor(
        private readonly dealersService: DealersService,
        private readonly purchaseReceiptPdf: PurchaseReceiptPdfService,
        private readonly kycDocuments: KycDocumentsService,
    ) {}

    @Get('workspace-context')
    @ApiOperation({ summary: 'Confirm selected workspace support before scoped actions' })
    async workspaceContext(@CurrentUser() user: any): Promise<StandardResponse<any>> {
        const workspace = requestedDealerWorkspace(user.id);
        if (workspace !== 'personal') await this.dealersService.getDealerAccess(user.id);
        return new StandardResponse({ version: 1, workspace });
    }

    @Get('access')
    @ApiOperation({ summary: 'Get canonical dealership identity and staff permissions' })
    async getAccess(@CurrentUser() user: any): Promise<StandardResponse<any>> {
        return new StandardResponse(await this.dealersService.getDealerAccess(user.id));
    }

    // ─── Dashboard Stats ────────────────────────────────────────────

    @Get('stats')
    @ApiOperation({ summary: 'Get dealer dashboard KPIs' })
    @ApiResponse({ status: 200, description: 'Dashboard statistics' })
    async getStats(@CurrentUser() user: any): Promise<StandardResponse<any>> {
        const stats = await this.dealersService.getStats(user.id);
        return new StandardResponse(stats);
    }

    // ─── Analytics ───────────────────────────────────────────────────

    @Get('analytics')
    @ApiOperation({ summary: 'Get dealer analytics data with charts and trends' })
    @ApiQuery({ name: 'range', required: false, description: 'Date range preset', example: '30d', enum: ['7d', '30d', '90d', 'custom'] })
    @ApiQuery({ name: 'from', required: false, description: 'Custom range start (YYYY-MM-DD)', example: '2026-01-01' })
    @ApiQuery({ name: 'to', required: false, description: 'Custom range end (YYYY-MM-DD)', example: '2026-05-12' })
    @ApiResponse({ status: 200, description: 'Analytics data with KPIs, trends, funnels, and charts' })
    async getAnalytics(
        @CurrentUser() user: any,
        @Query('range') range?: string,
        @Query('from') from?: string,
        @Query('to') to?: string,
    ): Promise<StandardResponse<any>> {
        const data = await this.dealersService.getAnalytics(user.id, range || '30d', from, to);
        return new StandardResponse(data);
    }

    // ─── Leads (CRM) ───────────────────────────────────────────────

    @Get('leads')
    @ApiOperation({ summary: 'List all leads for the dealership' })
    @ApiQuery({ name: 'status', required: false, description: 'Filter by lead status', example: 'NEW' })
    @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
    @ApiQuery({ name: 'limit', required: false, type: Number, example: 20 })
    async getLeads(
        @CurrentUser() user: any,
        @Query('status') status?: string,
        @Query('page', new DefaultValuePipe(1), ParseIntPipe) page?: number,
        @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit?: number,
    ): Promise<PaginatedResponse<any>> {
        const { data, total } = await this.dealersService.getLeads(user.id, status, page, limit);
        return new PaginatedResponse(data, total, page!, limit!);
    }

    @Post('leads/activity/call')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({ summary: 'Track a buyer clicking the dealer call button for a retail listing' })
    async trackDealerCall(
        @CurrentUser() user: any,
        @Body() dto: TrackDealerCallDto,
    ): Promise<StandardResponse<any>> {
        const lead = await this.dealersService.syncRetailLeadActivity({
            listingId: dto.listingId,
            buyerId: user.id,
            source: 'phone',
        });
        return new StandardResponse({ tracked: Boolean(lead), leadId: lead?.id ?? null });
    }

    @Post('leads')
    @HttpCode(HttpStatus.CREATED)
    @ApiOperation({ summary: 'Create a new lead' })
    @ApiResponse({ status: 201, description: 'Lead created' })
    async createLead(
        @CurrentUser() user: any,
        @Body() dto: CreateLeadDto,
    ): Promise<StandardResponse<any>> {
        const lead = await this.dealersService.createLead(user.id, dto);
        return new StandardResponse(lead);
    }

    @Patch('leads/:id')
    @ApiOperation({ summary: 'Update lead status or assignment' })
    @ApiParam({ name: 'id', description: 'Lead ID' })
    async updateLead(
        @CurrentUser() user: any,
        @Param('id') id: string,
        @Body() dto: UpdateLeadDto,
    ): Promise<StandardResponse<any>> {
        const lead = await this.dealersService.updateLead(user.id, id, dto);
        return new StandardResponse(lead);
    }

    // ─── Staff (RBAC) ───────────────────────────────────────────────

    @Get('staff')
    @ApiOperation({ summary: 'List dealership staff members' })
    async getStaff(@CurrentUser() user: any): Promise<StandardResponse<any>> {
        const staff = await this.dealersService.getStaff(user.id);
        return new StandardResponse(staff);
    }

    @Post('staff')
    @HttpCode(HttpStatus.CREATED)
    @ApiOperation({ summary: 'Invite a staff member to the dealership' })
    @ApiResponse({ status: 201, description: 'Staff member invited' })
    async inviteStaff(
        @CurrentUser() user: any,
        @Body() dto: InviteStaffDto,
    ): Promise<StandardResponse<any>> {
        const staff = await this.dealersService.inviteStaff(user.id, dto);
        return new StandardResponse(staff);
    }

    @Delete('staff/:id')
    @ApiOperation({ summary: 'Remove a staff member (deactivate)' })
    @ApiParam({ name: 'id', description: 'DealerStaff record ID' })
    async removeStaff(
        @CurrentUser() user: any,
        @Param('id') id: string,
    ): Promise<StandardResponse<any>> {
        const result = await this.dealersService.removeStaff(user.id, id);
        return new StandardResponse(result);
    }

    @Post('invites/accept')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({ summary: 'Accept a staff invitation by token' })
    @ApiResponse({ status: 200, description: 'Invitation accepted, staff record created' })
    async acceptInvite(
        @Body('token') token: string,
        @CurrentUser() user: any,
    ): Promise<StandardResponse<any>> {
        const result = await this.dealersService.acceptInvite(token, user.id);
        return new StandardResponse(result);
    }

    // ─── Purchases ───────────────────────────────────────────────────

    @Get('purchases')
    @ApiOperation({ summary: 'List dealer purchases (Sales where buyer is this dealer)' })
    @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
    @ApiQuery({ name: 'limit', required: false, type: Number, example: 20 })
    async getDealerPurchases(
        @CurrentUser() user: any,
        @Query('page', new DefaultValuePipe(1), ParseIntPipe) page?: number,
        @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit?: number,
    ): Promise<PaginatedResponse<any>> {
        const { data, total } = await this.dealersService.getDealerPurchases(user.id, page, limit);
        return new PaginatedResponse(data, total, page!, limit!);
    }


    @Get('purchases/reconciled')
    @ApiOperation({ summary: 'Recovered completed purchases confirmed by dealership owner' })
    async listReconciledPurchases(@CurrentUser() user: any): Promise<StandardResponse<any>> {
        return new StandardResponse(await this.dealersService.getDealerReconciledPurchases(user.id));
    }


    @Get('purchases/reconciled/:id/receipt.pdf')
    @ApiOperation({ summary: 'Download buyer-scoped recovered purchase record PDF (not VAT invoice)' })
    @ApiProduces('application/pdf')
    async reconciledPurchasePdf(
        @CurrentUser() user: any,
        @Param('id') id: string,
        @Res() res: Response,
    ) {
        const pdf = await this.purchaseReceiptPdf.renderForReconciled(id, user.id);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('Content-Disposition', `attachment; filename="carmazium-owner-confirmed-acquisition-${id.slice(0, 8)}.pdf"`);
        res.setHeader('Content-Length', String(pdf.length));
        res.end(pdf);
    }

    @Get('purchases/reconciled/:id')
    @ApiOperation({ summary: 'Get one owner-confirmed recovered purchase' })
    async reconciledPurchaseDetail(
        @CurrentUser() user: any,
        @Param('id') id: string,
    ): Promise<StandardResponse<any>> {
        return new StandardResponse(await this.dealersService.getDealerReconciledPurchaseDetail(user.id, id));
    }

    @Get('purchases/listing-lookup')
    @ApiOperation({ summary: 'Find this dealer\'s recorded purchases for a set of auction listing IDs' })
    @ApiQuery({ name: 'listingIds', required: true, description: 'Comma-separated listing UUIDs (up to 50)' })
    async lookupDealerPurchaseIds(
        @CurrentUser() user: any,
        @Query('listingIds') listingIds: string,
    ): Promise<StandardResponse<any>> {
        const ids = (listingIds || '').split(',');
        return new StandardResponse(await this.dealersService.getDealerPurchaseLookup(user.id, ids));
    }

    /** Collected sale record only. It is NOT a CarMazium VAT or payment invoice. */
    @Get('purchases/:id/receipt.pdf')
    @ApiOperation({ summary: 'Download collected vehicle purchase PDF for buyer accounting' })
    @ApiParam({ name: 'id', description: 'Sale ID belonging to this buyer dealership' })
    @ApiProduces('application/pdf')
    async downloadPurchaseReceipt(
        @CurrentUser() user: any,
        @Param('id') id: string,
        @Res() res: Response,
    ) {
        const pdf = await this.purchaseReceiptPdf.renderForPurchase(id, user.id);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('Content-Disposition', `attachment; filename="carmazium-vehicle-purchase-${id.slice(0, 8)}.pdf"`);
        res.setHeader('Content-Length', String(pdf.length));
        res.end(pdf);
    }

    @Get('purchases/:id')
    @ApiOperation({ summary: 'Get one recorded dealership purchase, with fee, delivery and handover status' })
    @ApiParam({ name: 'id', description: 'Sale ID — only the buyer and its VIEW_PURCHASES staff' })
    async getDealerPurchaseDetail(
        @CurrentUser() user: any,
        @Param('id') id: string,
        @Headers('x-carmazium-damage-schema') capability?: string,
    ): Promise<StandardResponse<any>> {
        return new StandardResponse(await this.dealersService.getDealerPurchaseDetail(user.id, id, capability));
    }

    @Get('purchases/:id/inspection-notes')
    @ApiOperation({ summary: 'This dealership\'s inspection notes for a purchased vehicle' })
    @ApiParam({ name: 'id', description: 'Sale ID — only the buyer and its VIEW_PURCHASES staff' })
    async getPurchaseInspectionNotes(
        @CurrentUser() user: any,
        @Param('id') id: string,
    ): Promise<StandardResponse<any>> {
        return new StandardResponse(await this.dealersService.getPurchaseInspectionNotes(user.id, id));
    }

    @Post('purchases/:id/inspection-notes')
    @ApiOperation({ summary: 'Record an inspection finding; never changes the agreed price or status' })
    @ApiParam({ name: 'id', description: 'Sale ID — only the buyer and its VIEW_PURCHASES staff' })
    async addPurchaseInspectionNote(
        @CurrentUser() user: any,
        @Param('id') id: string,
        @Body() dto: CreateInspectionNoteDto,
    ): Promise<StandardResponse<any>> {
        return new StandardResponse(await this.dealersService.addPurchaseInspectionNote(user.id, id, dto));
    }

    @Get('purchases/:id/seller')
    @ApiOperation({ summary: 'Seller contact and address for a purchased vehicle (fee-gated for auction winners)' })
    @ApiParam({ name: 'id', description: 'Sale ID from the dealer purchase history' })
    async getPurchaseSellerDetails(
        @CurrentUser() user: any,
        @Param('id') id: string,
    ): Promise<StandardResponse<any>> {
        const details = await this.dealersService.getPurchaseSellerDetails(user.id, id);
        return new StandardResponse(details);
    }

    // ─── KYC (Business Verification) ───────────────────────────────

    @Get('kyc')
    @ApiOperation({ summary: 'Get current dealer KYC status and document statuses' })
    @ApiResponse({ status: 200, description: 'KYC data' })
    async getKyc(@CurrentUser() user: any): Promise<StandardResponse<any>> {
        const kyc = await this.dealersService.getKyc(user.id);
        // Object keys never leave the server; each document becomes a
        // short-lived signed URL, or its legacy public URL for older records.
        return new StandardResponse(await this.kycDocuments.hydrateDocuments(kyc));
    }

    @Post('kyc/documents/:field')
    @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
    @ApiOperation({ summary: 'Upload one KYC document to private storage' })
    @ApiResponse({ status: 201, description: 'Document stored; returns a short-lived view URL' })
    async uploadKycDocument(
        @CurrentUser() user: any,
        @Param('field') field: string,
        @UploadedFile() file: any,
    ): Promise<StandardResponse<any>> {
        await this.dealersService.assertDealerOwner(user.id);
        if (!isKycDocumentField(field)) {
            throw new BadRequestException('Unknown KYC document type.');
        }
        if (!file) {
            throw new BadRequestException('No document was uploaded.');
        }
        const storagePath = await this.kycDocuments.storeDocument(user.id, field, file);
        return new StandardResponse({
            field,
            // The caller gets a viewable link, never the storage key.
            url: await this.kycDocuments.signPath(storagePath),
        });
    }

    @Post('kyc/checkout')
    @HttpCode(HttpStatus.CREATED)
    @ApiOperation({ summary: 'Create a Stripe Checkout Session for the £1 KYC verification fee' })
    @ApiResponse({ status: 201, description: 'Checkout session URL or alreadyPaid flag' })
    async createKycCheckoutSession(@CurrentUser() user: any): Promise<StandardResponse<any>> {
        const result = await this.dealersService.createKycCheckoutSession(user.id);
        return new StandardResponse(result);
    }

    @Post('kyc')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({ summary: 'Submit or update dealer KYC business documents' })
    @ApiResponse({ status: 200, description: 'KYC application submitted' })
    async submitKyc(
        @CurrentUser() user: any,
        @Body() dto: CreateKycDto,
    ): Promise<StandardResponse<any>> {
        const kyc = await this.dealersService.submitKyc(user.id, dto);
        return new StandardResponse(kyc);
    }
}

