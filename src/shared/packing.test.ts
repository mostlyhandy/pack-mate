import { describe, expect, it } from 'vitest';
import { calendarDays, countdown, durationForDays, inclusiveDays, packingDays, tripPhase } from './dates';
import type { ItemTemplate, TripInput } from './model';
import { generatePackingList } from './packing';
import { quantity, validateQuantity } from './quantity';
import { matchesRules, parseRules, serializeRules } from './rules';

const trip: TripInput = {
  name: 'Coast', template_id: null, travel_mode: 'road_trip', purpose: 'pleasure', climate: 'cold',
  duration: 'two_weeks', distance: 'far', companions: 'family', photo_gear_level: 'standard',
  start_date: null, end_date: null, departure_time: null, return_departure_time: null, notes: null, destination: null,
};

describe('quantity expressions', () => {
  it.each([
    ['5', 3, 5], ['{days} + 1', 4, 5], ['min({days}, 7)', 9, 7],
    ['min(ceil({days} / 3), 3)', 8, 3], ['max(2, floor({days} / 3))', 10, 3],
    ['10 - 3 + 2', 1, 9], ['8 / 2 * 3', 1, 12], ['2 + (3 * 4)', 1, 14],
    ['ceil(1 + {days} / 2)', 5, 4], ['floor(7 / 3)', 1, 2], ['5 / 2', 1, 2],
    ['-2', 1, 1], ['0', 1, 1], ['oops(5)', 1, 1], ['{days} / 0', 1, 1],
  ] as const)('%s with %d days yields %d', (expression, days, expected) => {
    expect(quantity(expression, days)).toBe(expected);
  });

  it.each(['', '10 apples', '3 +', 'floor(1, 2)', 'min()', 'alert(1)', '5 / 0', 'Math.max(1, 2)'])('rejects %s when saving', expression => {
    expect(() => validateQuantity(expression)).toThrow();
  });
});

describe('packing dates', () => {
  it.each([
    ['2026-03-07', '2026-03-09', 3], ['2026-10-31', '2026-11-02', 3],
    ['2028-02-28', '2028-03-01', 3], ['2026-11-01', '2026-11-01', 1],
    ['2026-11-03', '2026-11-01', 1], ['2026-02-30', '2026-03-03', null],
  ] as const)('counts %s through %s inclusively', (start, end, days) => {
    expect(inclusiveDays(start, end)).toBe(days);
  });

  it('returns signed calendar day spans so past return dates and inverted ranges are distinguishable', () => {
    expect(calendarDays('2026-12-03', '2026-12-07')).toBe(4);
    expect(calendarDays('2026-12-07', '2026-12-07')).toBe(0);
    expect(calendarDays('2026-12-10', '2026-12-07')).toBe(-3);
    expect(calendarDays('2026-02-30', '2026-03-03')).toBeNull();
    expect(calendarDays(null, '2026-12-07')).toBeNull();
  });

  it('uses the chosen duration when either date is missing', () => {
    expect(packingDays({ ...trip, start_date: '2026-01-02' })).toBe(14);
    expect(packingDays({ ...trip, duration: 'overnight', end_date: '2026-01-02' })).toBe(2);
    expect(durationForDays(14)).toBe('two_weeks');
  });

  it('switches to return packing one calendar day before return', () => {
    const dated = { start_date: '2026-12-03', end_date: '2026-12-07' };
    expect(tripPhase(dated, new Date(2026, 11, 2, 23, 59))).toBe('pre-trip');
    expect(tripPhase(dated, new Date(2026, 11, 3, 0, 1))).toBe('on-trip');
    expect(tripPhase(dated, new Date(2026, 11, 5, 23, 59))).toBe('on-trip');
    expect(tripPhase(dated, new Date(2026, 11, 6, 0, 0))).toBe('return-packing');
    expect(tripPhase({ ...dated, end_date: null }, new Date(2026, 11, 7))).toBe('on-trip');
    expect(tripPhase({ ...dated, start_date: null }, new Date(2026, 11, 7))).toBe('pre-trip');
  });

  it('counts down to the selected local time', () => {
    expect(countdown('2026-12-03', '14:30', new Date(2026, 11, 3, 12, 15))).toEqual({
      past: false, urgent: true, text: '2h 15m',
    });
    expect(countdown('2026-12-03', '14:30', new Date(2026, 11, 3, 14, 31))?.past).toBe(true);
  });
});

describe('conditions', () => {
  it('requires every condition in a group and accepts any complete group', () => {
    const groups = parseRules(JSON.stringify([
      [{ field: 'climate', operator: 'eq', value: 'warm' }, { field: 'distance', operator: 'eq', value: 'far' }],
      [{ field: 'companions', operator: 'in', value: ['family', 'partner'] }, { field: 'days', operator: 'gte', value: '7' }],
    ]));
    expect(matchesRules(groups, trip, 14)).toBe(true);
    expect(matchesRules(groups, trip, 4)).toBe(false);
    expect(matchesRules(groups, { ...trip, climate: 'warm' }, 4)).toBe(true);
    expect(parseRules(serializeRules(groups))).toEqual(groups);
  });

  it.each([
    ['eq', '14', true], ['neq', '14', false], ['in', ['7', '14'], true], ['not_in', ['7', '14'], false],
    ['gt', '7', true], ['lt', '7', false], ['gte', '14', true], ['lte', '14', true], ['gte', '14.1', false],
  ] as const)('evaluates days %s %s', (operator, value, expected) => {
    const groups = parseRules(JSON.stringify([{ field: 'days', operator, value }]));
    expect(matchesRules(groups, trip, 14)).toBe(expected);
  });

  it('uses all trip fields, including the legacy duration buckets', () => {
    for (const [field, value] of Object.entries({
      travel_mode: 'road_trip', purpose: 'pleasure', climate: 'cold', duration: 'week',
      distance: 'far', companions: 'family', photo_gear_level: 'standard',
    })) {
      expect(matchesRules(parseRules(JSON.stringify({ field, operator: 'eq', value })), trip, 14)).toBe(true);
    }
    expect(matchesRules(parseRules('{"conditions":[{"field":"duration","operator":"eq","value":"two_weeks"}]}'), trip, 14)).toBe(true);
    expect(() => parseRules('[{"field":"unknown","operator":"eq","value":"yes"}]')).toThrow();
  });

  it('generates checklist items using inclusive dates and includes malformed legacy conditions', () => {
    const templates: ItemTemplate[] = [
      { id: 1, category_id: 1, name: 'Socks', quantity_expression: '{days} + 1', is_essential: true, conditions: null, notes: null, is_user_created: false },
      { id: 2, category_id: 1, name: 'Legacy item', quantity_expression: '2', is_essential: false, conditions: '{not valid json', notes: null, is_user_created: true },
      { id: 3, category_id: 1, name: 'Warm only', quantity_expression: '1', is_essential: false, conditions: '[{"field":"climate","operator":"eq","value":"warm"}]', notes: null, is_user_created: false },
    ];
    const generated = generatePackingList({ ...trip, start_date: '2026-06-01', end_date: '2026-06-04' }, templates);
    expect(generated.map(item => [item.name, item.quantity])).toEqual([['Socks', 5], ['Legacy item', 2]]);
  });
});
