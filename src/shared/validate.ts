import { inclusiveDays } from './dates';
import { ValidationError } from './errors';
import { tripFieldNames, tripFields, type TripInput } from './model';

export function nameOf(name: string): string {
  if (!name.trim()) throw new ValidationError({ message: 'A name is required' });
  return name.trim();
}

export function validateTrip(input: TripInput) {
  for (const field of tripFieldNames) {
    if (!Object.hasOwn(tripFields[field].values, input[field])) throw new ValidationError({ message: `Invalid ${tripFields[field].label.toLowerCase()}` });
  }
  for (const date of [input.start_date, input.end_date]) {
    if (date !== null && inclusiveDays(date, date) === null) throw new ValidationError({ message: 'Enter a valid date' });
  }
  if (input.start_date && input.end_date && input.end_date < input.start_date) throw new ValidationError({ message: 'Return must be on or after departure' });
  for (const time of [input.departure_time, input.return_departure_time]) {
    if (time !== null && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new ValidationError({ message: 'Enter a valid departure time' });
  }
}
