import { BadRequestException } from '@nestjs/common';
import { requireUkPostcode } from './service-validation';

/** Addresses stay inside private quotations; never place them in share URLs or public cards. */
export function requireMarketplaceAddress(value: unknown, postcode: string, label: string): string {
    const expected = requireUkPostcode(postcode, label + ' postcode').replace(/\s/g, '');
    if (typeof value !== 'string' || value.length > 300 || /[\x00-\x1f\x7f|]/.test(value)) {
        throw new BadRequestException(`Enter a complete ${label.toLowerCase()} with its postcode.`);
    }
    const address = value.trim().replace(/\s+/g, ' ');
    const matches = [...address.matchAll(/\b([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/gi)];
    const match = matches[0];
    if (matches.length !== 1 || match[1].replace(/\s/g, '').toUpperCase() !== expected ||
        address.slice(0, match.index).replace(/[,\s]/g, '').length < 3 ||
        !/^(?:\s*,?\s*(?:UK|United Kingdom))?$/i.test(address.slice(match.index! + match[0].length))) {
        throw new BadRequestException(`Include the full ${label.toLowerCase()} ending with the selected postcode.`);
    }
    return address;
}

/** A route resolved to another/missing postcode is unsafe to price automatically. */
export function resolvedAddressMatchesPostcode(value: unknown, postcode: string): boolean {
    if (typeof value !== 'string') return false;
    const matches = [...value.matchAll(/\b([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/gi)];
    return matches.length === 1 && matches[0][1].replace(/\s/g, '').toUpperCase() === postcode.replace(/\s/g, '').toUpperCase();
}
