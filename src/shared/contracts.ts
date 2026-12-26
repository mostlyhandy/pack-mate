import { Schema } from 'effect';
import { tripFields } from './model';

export const Nonnegative = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
export const Id = Schema.Int.check(Schema.isGreaterThan(0));
export const PackingModeSchema = Schema.Literals(['outbound', 'return']);
const OptionalText = Schema.NullOr(Schema.String);

const tripParameters = {
  travel_mode: Schema.Literals(Object.keys(tripFields.travel_mode.values) as (keyof typeof tripFields.travel_mode.values)[]),
  purpose: Schema.Literals(Object.keys(tripFields.purpose.values) as (keyof typeof tripFields.purpose.values)[]),
  climate: Schema.Literals(Object.keys(tripFields.climate.values) as (keyof typeof tripFields.climate.values)[]),
  duration: Schema.Literals(Object.keys(tripFields.duration.values) as (keyof typeof tripFields.duration.values)[]),
  distance: Schema.Literals(Object.keys(tripFields.distance.values) as (keyof typeof tripFields.distance.values)[]),
  companions: Schema.Literals(Object.keys(tripFields.companions.values) as (keyof typeof tripFields.companions.values)[]),
  photo_gear_level: Schema.Literals(Object.keys(tripFields.photo_gear_level.values) as (keyof typeof tripFields.photo_gear_level.values)[]),
};

export const LocationSchema = Schema.Struct({
  name: Schema.String,
  display_name: Schema.String,
  latitude: Schema.Finite.check(Schema.isBetween({ minimum: -90, maximum: 90 })),
  longitude: Schema.Finite.check(Schema.isBetween({ minimum: -180, maximum: 180 })),
});

export const TripInputSchema = Schema.Struct({
  ...tripParameters, name: Schema.String, template_id: Schema.NullOr(Id), start_date: OptionalText,
  end_date: OptionalText, departure_time: OptionalText, return_departure_time: OptionalText,
  notes: OptionalText, destination: Schema.NullOr(LocationSchema),
});

const itemFields = {
  category_id: Id, name: Schema.String, is_essential: Schema.Boolean, notes: OptionalText,
};

export const ItemInputSchema = Schema.Struct({ ...itemFields, quantity: Id });
export const TemplateInputSchema = Schema.Struct({
  ...itemFields, quantity_expression: Schema.String, conditions: OptionalText,
});

export const MaxTripFileSize = 2_000_000;
const { template_id: _templateId, ...tripFileFields } = TripInputSchema.fields;
const { category_id: _categoryId, ...tripFileItemFields } = ItemInputSchema.fields;
const TripFile = Schema.Struct({
  version: Schema.Literal(1),
  trip: Schema.Struct({ ...tripFileFields, preset: OptionalText }),
  packing_time_seconds: Nonnegative,
  items: Schema.Array(Schema.Struct({
    ...tripFileItemFields, category: Schema.String,
    is_packed: Schema.Boolean, is_return_packed: Schema.Boolean, is_return_only: Schema.Boolean, is_user_added: Schema.Boolean,
  })),
});

export const TripFileJson = Schema.fromJsonString(TripFile);
