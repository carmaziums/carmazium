import { PRICING_VEHICLE_CONDITIONS } from './marketplace-pricing-context';

export type TransportVehicleCondition = typeof PRICING_VEHICLE_CONDITIONS[number];
export type TransportVehicleConditions = { version: 1; supported: TransportVehicleCondition[] };
type Configuration = { transportVehicleConditions?: unknown };

export function isTransportVehicleCondition(value: unknown): value is TransportVehicleCondition {
    return typeof value === 'string' && (PRICING_VEHICLE_CONDITIONS as readonly string[]).includes(value);
}
/** Owner-declared capability only: no equipment, insurance or surcharge is inferred. */
export function parseTransportVehicleConditions(value: unknown): TransportVehicleConditions {
    const policy = value as TransportVehicleConditions;
    if (!policy || typeof policy !== 'object' || Array.isArray(policy)
        || Object.keys(policy).length !== 2 || Object.keys(policy).some(key => !['version', 'supported'].includes(key))
        || policy.version !== 1 || !Array.isArray(policy.supported) || policy.supported.length < 1 || policy.supported.length > 3
        || new Set(policy.supported).size !== policy.supported.length || !policy.supported.every(isTransportVehicleCondition))
        throw new Error('Choose a supported transport vehicle condition at least once, without duplicates.');
    return { version: 1, supported: [...policy.supported] };
}
/** Legacy saved JSON stays unchanged and supports only running vehicles. */
export function effectiveTransportVehicleConditions(configuration: Configuration): TransportVehicleConditions {
    return Object.prototype.hasOwnProperty.call(configuration, 'transportVehicleConditions')
        ? parseTransportVehicleConditions(configuration.transportVehicleConditions)
        : { version: 1, supported: ['RUNNING'] };
}
export function supportsTransportVehicleCondition(configuration: Configuration, condition: unknown): boolean {
    if (!isTransportVehicleCondition(condition)) return false;
    try { return effectiveTransportVehicleConditions(configuration).supported.includes(condition); }
    catch { return false; }
}
export function validTransportConditionConfiguration(category: string, configuration: Configuration): boolean {
    if (category === 'inspection') return !Object.prototype.hasOwnProperty.call(configuration, 'transportVehicleConditions');
    try { effectiveTransportVehicleConditions(configuration); return true; } catch { return false; }
}
