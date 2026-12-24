import { fitsReservationDuration, londonMinuteToUtc, requireReservationDate, reservationWindows } from './marketplace-reservation-calendar';
import { draftFixture } from './marketplace-offering.test-fixture';
describe('Marketplace reservation dates and UK clock changes', () => {
    const now = new Date('2026-12-02T12:00:00Z');
    it.each(['2027-02-29','2026-11-30','2026-12-2','2028-01-01', null])('rejects invalid/past/out-of-range date %s', date => {
        expect(() => requireReservationDate(date, now)).toThrow();
    });
    it('uses the London date, including the British summer midnight boundary', () => {
        expect(() => requireReservationDate('2027-06-01', new Date('2027-06-01T23:30:00Z'))).toThrow();
        expect(requireReservationDate('2027-06-02', new Date('2027-06-01T23:30:00Z'))).toBe('2027-06-02');
    });
    it('converts winter, summer and end-of-day without host timezone assumptions', () => {
        expect(londonMinuteToUtc('2026-12-07', 540)?.toISOString()).toBe('2026-12-07T09:00:00.000Z');
        expect(londonMinuteToUtc('2027-06-07', 540)?.toISOString()).toBe('2027-06-07T08:00:00.000Z');
        expect(londonMinuteToUtc('2027-06-07', 1440)?.toISOString()).toBe('2027-06-07T23:00:00.000Z');
    });
    it('fails closed for missing spring and ambiguous autumn local times', () => {
        expect(londonMinuteToUtc('2027-03-28', 90)).toBeNull();
        expect(londonMinuteToUtc('2027-10-31', 90)).toBeNull();
        expect(londonMinuteToUtc('2027-03-28', 150)?.toISOString()).toBe('2027-03-28T01:30:00.000Z');
    });
    it.each([null, undefined, new Date(NaN), '2027-01-01T00:00:00Z'])('fails closed for absent or invalid insurance expiry %s', expires => {
        expect(reservationWindows(draftFixture(), '2026-12-07', expires as Date, now)).toEqual([]);
    });
    it('accepts a valid insurance expiry exactly at the window end', () => {
        expect(reservationWindows(draftFixture(), '2026-12-07', new Date('2026-12-07T17:00:00Z'), now)).toHaveLength(1);
    });
    it.each([0, -1, 1.5, NaN, Infinity, undefined, null, '60', 1441, 1500])('rejects invalid package duration %s even during a 25-hour autumn day', duration => {
        const window = { startsAt: '2027-10-30T23:00:00Z', endsAt: '2027-11-01T00:00:00Z' };
        expect(fitsReservationDuration(window, duration)).toBe(false);
    });
    it('accepts the configured maximum on a 25-hour autumn day', () => {
        expect(fitsReservationDuration({ startsAt: '2027-10-30T23:00:00Z', endsAt: '2027-11-01T00:00:00Z' }, 1440)).toBe(true);
    });
    it('applies working day, holidays, future insurance and elapsed starts', () => {
        const c = draftFixture(), expires = new Date('2027-01-01T00:00:00Z');
        expect(reservationWindows(c, '2026-12-07', expires, now)).toHaveLength(1);
        expect(reservationWindows(c, '2026-12-08', expires, now)).toEqual([]);
        expect(reservationWindows(c, '2026-12-07', new Date('2026-12-07T16:59:00Z'), now)).toEqual([]);
        expect(reservationWindows(c, '2026-12-07', expires, new Date('2026-12-07T09:01:00Z'))).toEqual([]);
        c.availability!.unavailableDates = ['2026-12-07'];
        expect(reservationWindows(c, '2026-12-07', expires, now)).toEqual([]);
    });
});
