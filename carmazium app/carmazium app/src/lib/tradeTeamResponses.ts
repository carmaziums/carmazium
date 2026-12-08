/** Runtime responses must be complete before service setup can report success. */
const flags = ['deliveryEnabled', 'inspectionEnabled', 'canView', 'canChat', 'canQuote', 'canManage', 'canComplete'] as const;
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]+$/.test(v);
const permission = (v: any) => v && id(v.id) && typeof v.email === 'string' && v.email.includes('@') && flags.every(k => typeof v[k] === 'boolean');
export function validatedTradeTeam<T>(value: T): T {
    const v = value as any;
    if (!v || !id(v.dealerProfileId) || typeof v.companyName !== 'string'
        || !v.stripeConnect || typeof v.stripeConnect.connected !== 'boolean' || typeof v.stripeConnect.complete !== 'boolean'
        || !Array.isArray(v.capabilities) || !v.capabilities.every((c: any) => c && id(c.id)
            && ['DELIVERY', 'INSPECTION', 'FINANCE', 'WARRANTY'].includes(c.serviceType)
            && ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'].includes(c.status))
        || !Array.isArray(v.permissions) || !v.permissions.every(permission))
        throw new Error('Service permissions could not be verified. Refresh before making changes.');
    return value;
}
export function validatedTradePermission<T>(value: T, input: { email: string }, businessId: string): T {
    const v = value as any, draft = input as any;
    if (!permission(v) || v.dealerProfileId !== businessId || v.email.toLowerCase() !== input.email.toLowerCase()
        || !flags.every(k => v[k] === draft[k]))
        throw new Error('Saved permissions could not be verified. Refresh before making changes.');
    return value;
}
export function validatedTradeApplication<T>(value: T, requested: string): T {
    const v = value as any;
    if (!v || !id(v.id) || v.serviceType !== requested || !['PENDING', 'APPROVED'].includes(v.status))
        throw new Error('Service application could not be verified. Refresh before trying again.');
    return value;
}
