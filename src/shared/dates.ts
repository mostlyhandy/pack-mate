import type { TripInput, TripParameters, TripPhase } from './model';

const DAY_MS = 86_400_000;
const durationDays: Record<TripParameters['duration'], number> = {
  day_trip: 1, overnight: 2, weekend: 3, week: 7, two_weeks: 14, month: 30, extended: 60,
};

function dayNumber(value: string | null): number | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) return null;
  return +date / DAY_MS;
}

export function calendarDays(start: string | null, end: string | null): number | null {
  const first = dayNumber(start);
  const last = dayNumber(end);
  return first === null || last === null ? null : last - first;
}

export function inclusiveDays(start: string | null, end: string | null): number | null {
  const span = calendarDays(start, end);
  return span === null ? null : Math.max(1, span + 1);
}

export function packingDays(trip: Pick<TripInput, 'start_date' | 'end_date' | 'duration'>): number {
  return inclusiveDays(trip.start_date, trip.end_date) ?? durationDays[trip.duration] ?? 7;
}

export function durationForDays(days: number): TripParameters['duration'] {
  if (days <= 1) return 'day_trip';
  if (days === 2) return 'overnight';
  if (days <= 4) return 'weekend';
  if (days <= 7) return 'week';
  if (days <= 14) return 'two_weeks';
  if (days <= 30) return 'month';
  return 'extended';
}

export function localDate(date: Date): string {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

export function tripPhase(trip: Pick<TripInput, 'start_date' | 'end_date'>, now = new Date()): TripPhase {
  const today = dayNumber(localDate(now))!;
  const start = dayNumber(trip.start_date);
  const end = dayNumber(trip.end_date);
  if (start === null || today < start) return 'pre-trip';
  return end !== null && today >= end - 1 ? 'return-packing' : 'on-trip';
}

export function countdown(date: string, time: string | null, now: Date) {
  if (dayNumber(date) === null) return null;
  const target = new Date(date + 'T' + (time || '00:00'));
  if (!Number.isFinite(+target)) return null;
  const minutes = Math.max(0, Math.ceil((+target - +now) / 60_000));
  return {
    past: target <= now,
    urgent: minutes > 0 && minutes <= 360,
    text: minutes >= 1440
      ? `${Math.floor(minutes / 1440)}d ${Math.floor(minutes / 60) % 24}h ${minutes % 60}m`
      : minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`,
  };
}
