import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { requireUkPostcode } from './service-validation';

type HttpClient = { get: (url: string, config: { params: Record<string, string>; timeout: number; maxRedirects: number }) => Promise<{ data: any }> };

/** Reuses the existing Google Distance Matrix integration and key. Opt-in only.
 * No persistent cache or automatic retries. A comparison request should resolve
 * its common journey once and pass that result to eligible provider calculators.
 * Not registered as a live endpoint: budget, licence/storage and attribution
 * approval must precede integration. Full-address re-quotation remains required.
 */
export class MarketplaceRoadRouting {
    constructor(private readonly http: HttpClient, private readonly config: {
        enabled: boolean; googleMapsApiKey?: string;
    }) {}

    async postcodeRoute(collectionPostcode: string, destinationPostcode: string) {
        const collection = requireUkPostcode(collectionPostcode, 'Collection postcode');
        const destination = requireUkPostcode(destinationPostcode, 'Destination postcode');
        if (!this.config.enabled || !this.config.googleMapsApiKey) {
            throw new ServiceUnavailableException('Automatic road quotations are not yet available. No payment has been requested.');
        }
        let data: any;
        try {
            ({ data } = await this.http.get('https://maps.googleapis.com/maps/api/distancematrix/json', {
                params: {
                    origins: `${collection}, UK`, destinations: `${destination}, UK`,
                    mode: 'driving', units: 'imperial', key: this.config.googleMapsApiKey,
                },
                timeout: 5000, maxRedirects: 0,
            }));
        } catch {
            // Do not return/log Axios errors: their config can contain the key and addresses.
            throw new ServiceUnavailableException('The road route could not be verified. Please try again before booking.');
        }
        const element = data?.rows?.[0]?.elements?.[0];
        if (data?.status !== 'OK') throw new ServiceUnavailableException('The road routing service is unavailable.');
        if (element?.status !== 'OK') throw new BadRequestException('No supported driving route was found for those postcodes.');
        const metres = element.distance?.value;
        if (!Number.isSafeInteger(metres) || metres < 0 || metres > 100_000_000) {
            throw new ServiceUnavailableException('The road routing service returned an invalid distance.');
        }
        return { collectionPostcode: collection, destinationPostcode: destination,
            distanceMillimetres: metres * 1000, source: 'GOOGLE_DISTANCE_MATRIX' as const,
            attribution: 'Google Maps', precision: 'POSTCODE_ESTIMATE' as const };
    }
}
