import { packingDays } from './dates';
import type { ItemTemplate, TripInput } from './model';
import { quantity } from './quantity';
import { matchesRules, parseRules, type RuleGroups } from './rules';

export function generatePackingList(trip: TripInput, templates: ItemTemplate[]) {
  const days = packingDays(trip);
  return templates.flatMap(template => {
    let groups: RuleGroups;
    try {
      groups = parseRules(template.conditions);
    } catch {
      // Legacy malformed rules always included their item.
      groups = [];
    }
    if (!matchesRules(groups, trip, days)) return [];
    return [{ ...template, quantity: quantity(template.quantity_expression, days) }];
  });
}
