import { Controller, Post, Get, Body, Param, Req, UseGuards, Header, Headers } from '@nestjs/common';
import { Request } from 'express';
import { DamageAnalysisService } from './damage.service';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { OptionalSessionAuthGuard } from '../auth/guards/optional-session-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ApiTags, ApiOperation, ApiCookieAuth } from '@nestjs/swagger';
import { getDamageModelCapabilities, type DamageWriteEnvelope } from './damage-model-version';

@ApiTags('Damage Analysis')
@Controller('damage')
export class DamageAnalysisController {
  constructor(private readonly damageService: DamageAnalysisService) {}

  @Get('capabilities')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Read server-activated damage schema and immutable original model catalogue' })
  capabilities() {
    return { success: true, data: getDamageModelCapabilities() };
  }

  @Post('analyze')
  @UseGuards(SessionAuthGuard)
  @ApiCookieAuth()
  @ApiOperation({ summary: 'Run AI damage analysis on images' })
  async analyze(@Body() body: { imageUrls: string[] }) {
    const detections = await this.damageService.analyzeImages(body.imageUrls);
    return {
      success: true,
      data: detections,
    };
  }

  @Post(':listingId/save')
  @UseGuards(SessionAuthGuard)
  @ApiCookieAuth()
  @ApiOperation({ summary: 'Save detected damage records for a listing' })
  async save(
    @Param('listingId') listingId: string,
    @Body() body: { detections: any[] } & DamageWriteEnvelope,
    @CurrentUser() user: { id: string },
    @Req() request: Request,
  ) {
    // main.ts may hydrate req.user from a cached session identity. The session
    // userId is the canonical principal for cookie auth; Bearer-token fallback
    // sets it after verification. Never authorize using a conflicting cache.
    const principal = request.session?.userId ?? user?.id;
    await this.damageService.saveDamageRecords(listingId, body?.detections, principal, {
      schemaVersion: body?.schemaVersion, modelId: body?.modelId,
    });
    return { success: true };
  }

  @Get(':listingId')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Origin, X-CarMazium-Damage-Schema')
  @UseGuards(OptionalSessionAuthGuard)
  @ApiOperation({ summary: 'Get damage records; private drafts require listing owner or dealer permission' })
  async get(
    @Param('listingId') listingId: string,
    @CurrentUser() user?: { id: string },
    @Req() request?: Request,
    @Headers('x-carmazium-damage-schema') capability?: string,
  ) {
    const principal = request?.session?.userId ?? user?.id;
    const report = await this.damageService.getDamageReport(listingId, principal, capability);
    return {
      success: true,
      data: report.records,
      damageSchemaVersion: report.damageSchemaVersion,
      damageModelId: report.damageModelId,
    };
  }
}
