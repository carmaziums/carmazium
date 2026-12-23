import { BadRequestException } from '@nestjs/common';
import { OfferingConfiguration } from './marketplace-offering-config';
const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function localParts(date: Date) {
    const p = Object.fromEntries(formatter.formatToParts(date).map(p => [p.type, p.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, minute: Number(p.hour) * 60 + Number(p.minute) };
}
export function requireReservationDate(value: unknown, now = new Date()): string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value ||
        value < localParts(now).date || Date.parse(value) > now.getTime() + 366 * 86_400_000) {
        throw new BadRequestException('Choose an available date within the next year.');
    }
    return value;
}
/** Never guess at a skipped/repeated UK clock-change time. */
export function londonMinuteToUtc(date: string, minute: number): Date | null {
    if (!Number.isInteger(minute) || minute < 0 || minute > 1440) return null;
    const midnight = Date.parse(date + 'T00:00:00Z');
    if (!Number.isFinite(midnight)) return null;
    const targetDate = minute === 1440 ? new Date(midnight + 86_400_000).toISOString().slice(0, 10) : date;
    const targetMinute = minute === 1440 ? 0 : minute;
    const matches = [0, 60].map(offset => new Date(midnight + (minute - offset) * 60_000))
        .filter(d => { const p = localParts(d); return p.date === targetDate && p.minute === targetMinute; });
    return matches.length === 1 ? matches[0] : null;
}
/** Package duration is elapsed time, not the difference between UK clock labels. */
export function fitsReservationDuration(window: { startsAt: string; endsAt: string }, durationMinutes: unknown): boolean {
    const elapsed = Date.parse(window.endsAt) - Date.parse(window.startsAt);
    return typeof durationMinutes === 'number' && Number.isSafeInteger(durationMinutes) && durationMinutes >= 1 && durationMinutes <= 1440 &&
        Number.isFinite(elapsed) && elapsed > 0 && elapsed >= durationMinutes * 60_000;
}
export function reservationWindows(config: OfferingConfiguration, date: string, insuranceExpires: Date, now = new Date()) {
    requireReservationDate(date, now);
    // Missing or malformed verification evidence must never advertise or reserve capacity.
    if (!(insuranceExpires instanceof Date) || !Number.isFinite(insuranceExpires.getTime())) return [];
    if (!config.availability || config.availability.unavailableDates.includes(date)) return [];
    const day = new Date(date + 'T12:00:00Z').getUTCDay();
    return config.availability.weekly.filter(w => w.day === day).flatMap(w => {
        const start = londonMinuteToUtc(date, w.startMinute), end = londonMinuteToUtc(date, w.endMinute);
        if (!start || !end || start <= now || end <= start || insuranceExpires < end) return [];
        return [{ ...w, startsAt: start.toISOString(), endsAt: end.toISOString() }];
    });
}
