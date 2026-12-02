/** Official published buyer-fee bands, visually checked in Chrome on 2 December 2026.
 * Source is an image: article attachment 32289773496860. Never infer unpublished rates.
 * Terms 6.8: exclusive of VAT unless platform says otherwise. Not seller service fees.
 */
export const motorwaySchedule = {
    source: 'https://help.dealers.motorway.co.uk/hc/en-gb/articles/23946158609436-What-are-Motorway-fees-from-1st-January-2027',
    terms: 'https://pro.motorway.co.uk/terms',
    checkedOn: '2026-12-02',
    effectiveAt: '2027-01-01T16:30:00Z',
    bands: [
        [0,27900],[250000,30900],[500000,34400],[750000,37400],
        [1000000,40900],[1250000,41900],[1500000,43900],[1750000,44900],
        [2000000,48900],[2500000,49900],[3000000,54900],[4000000,58400],
        [5000000,67900],[6000000,77400],[7000000,86900],[8000000,96400],
        [9000000,100400],[10000000,110400],
    ] as readonly (readonly [number,number])[],
} as const
export function motorwayFeePence(vehicleValuePence: number): number | null {
    if (!Number.isSafeInteger(vehicleValuePence) || vehicleValuePence < 0) return null
    return [...motorwaySchedule.bands].reverse().find(([minimum])=>vehicleValuePence>=minimum)?.[1] ?? null
}
/** Rounded to nearest basis point; monetary operands are integer pennies. */
export function feeDifferenceBasisPoints(comparatorPence: number, ourPence: number): number | null {
    if (![comparatorPence,ourPence].every(n=>Number.isSafeInteger(n)&&n>=0) || !comparatorPence || comparatorPence > 100_000_000 || ourPence > 100_000_000) return null
    return Math.round((comparatorPence-ourPence)*10000/comparatorPence)
}
