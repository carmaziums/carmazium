import { CanActivate, ExecutionContext, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

/**
 * Dedicated, read-only partner identity. Do not accept user sessions, Supabase
 * bearer tokens or credentials used by other CarMazium APIs.
 */
@Injectable()
export class SimpleDmsGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    // Three independent kill switches. The final production-approval gate remains
    // absent in deployment configuration until bilateral written acceptance.
    if (this.config.get<string>('PARTNER_API_ENABLED') !== 'true' ||
        this.config.get<string>('PARTNER_API_SIMPLEDMS_ENABLED') !== 'true' ||
        this.config.get<string>('PARTNER_API_SIMPLEDMS_PRODUCTION_APPROVED') !== 'true') {
      throw new NotFoundException();
    }

    // Optional, paired UTC bounds for separately authorised controlled tests.
    // Check every request: expiry does not depend on a timer or laptop connection.
    const notBefore = this.config.get<string>('PARTNER_API_SIMPLEDMS_ACCESS_NOT_BEFORE');
    const expiresAt = this.config.get<string>('PARTNER_API_SIMPLEDMS_ACCESS_EXPIRES_AT');
    if (notBefore !== undefined || expiresAt !== undefined) {
      const parseUtc = (value: unknown): number => {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return NaN;
        const timestamp = Date.parse(value);
        return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value ? timestamp : NaN;
      };
      const start = parseUtc(notBefore);
      const end = parseUtc(expiresAt);
      const now = Date.now();
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || now < start || now >= end) {
        throw new NotFoundException();
      }
    }

    // Store only SHA-256 digests in server-side secret management. A comma-
    // separated overlap permits credential rotation without interruption.
    const hashes = (this.config.get<string>('PARTNER_API_SIMPLEDMS_KEY_SHA256') || '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter((value) => /^[0-9a-f]{64}$/.test(value));

    if (hashes.length === 0) {
      // Never accidentally publish an unprotected feed after misconfiguration.
      throw new ServiceUnavailableException('Partner feed is not configured');
    }

    const request = context.switchToHttp().getRequest<Request>();
    const supplied = request.header('x-partner-key');
    if (!supplied || supplied.length < 32 || supplied.length > 256) {
      throw new UnauthorizedException('Invalid partner credentials');
    }

    const receivedDigest = createHash('sha256').update(supplied, 'utf8').digest();
    let valid = false;
    for (const expectedHash of hashes) {
      const expectedDigest = Buffer.from(expectedHash, 'hex');
      // Always compare fixed-length digests in constant time.
      valid = timingSafeEqual(receivedDigest, expectedDigest) || valid;
    }

    if (!valid) throw new UnauthorizedException('Invalid partner credentials');
    return true;
  }
}
