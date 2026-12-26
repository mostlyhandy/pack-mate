import { tripFields, type TripField, type TripInput } from './model';

export const operators = {
  eq: 'is', neq: 'is not', in: 'is one of', not_in: 'is not one of',
  gt: 'is greater than', lt: 'is less than', gte: 'is at least', lte: 'is at most',
} as const;
export type RuleField = TripField | 'days';
export type RuleOperator = keyof typeof operators;

export interface Condition {
  field: RuleField;
  operator: RuleOperator;
  value: string | string[];
}

export type RuleGroups = Condition[][];

function isCondition(value: unknown): value is Condition {
  if (typeof value !== 'object' || value === null) return false;
  const { field, operator, value: expected } = value as Record<string, unknown>;
  return typeof field === 'string' && (Object.hasOwn(tripFields, field) || field === 'days')
    && typeof operator === 'string' && Object.hasOwn(operators, operator)
    && (typeof expected === 'string' || (Array.isArray(expected) && expected.every(x => typeof x === 'string')));
}

export function parseRules(json: string | null): RuleGroups {
  if (!json) return [];
  const decoded: unknown = JSON.parse(json);
  if (isCondition(decoded)) return [[decoded]];
  if (Array.isArray(decoded) && decoded.every(isCondition)) return decoded.length ? [decoded] : [];
  if (Array.isArray(decoded) && decoded.every(group => Array.isArray(group) && group.length && group.every(isCondition))) {
    return decoded;
  }
  if (decoded && typeof decoded === 'object' && 'conditions' in decoded && Array.isArray(decoded.conditions)
      && decoded.conditions.every(isCondition)) return decoded.conditions.length ? [decoded.conditions] : [];
  throw new Error('Packing rules must contain valid conditions');
}

export function serializeRules(groups: RuleGroups): string | null {
  if (groups.length === 0) return null;
  return JSON.stringify(groups.length === 1 ? groups[0] : groups);
}

// Existing duration rules used these three buckets. Specific duration values may also be matched.
function durationGroup(duration: TripInput['duration']) {
  switch (duration) {
    case 'day_trip': case 'overnight': return 'weekend';
    case 'two_weeks': return 'week';
    case 'month': return 'extended';
    default: return duration;
  }
}

export function matchesRules(groups: RuleGroups, trip: TripInput, days: number): boolean {
  return groups.length === 0 || groups.some(group => group.every(({ field, operator, value }) => {
    const actual = field === 'days' ? String(days) : trip[field];
    const expected = Array.isArray(value) ? value : [value];
    const first = expected[0];
    const equals = (target: string) => actual === target
      || (field === 'duration' && durationGroup(trip.duration) === target);
    switch (operator) {
      case 'eq': return first !== undefined && equals(first);
      case 'neq': return first === undefined || !equals(first);
      case 'in': return expected.some(equals);
      case 'not_in': return !expected.some(equals);
    }
    if (!/^[+-]?\d+$/.test(actual) || !/^[+-]?\d+$/.test(first ?? '')) return false;
    const a = Number(actual);
    const b = Number(first);
    switch (operator) {
      case 'gt': return a > b;
      case 'lt': return a < b;
      case 'gte': return a >= b;
      case 'lte': return a <= b;
    }
  }));
}
