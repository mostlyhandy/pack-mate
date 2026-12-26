import type { InValue, Row } from '@libsql/client';
import { Context, Effect, Layer, Schema } from 'effect';
import { MaxTripFileSize, TripFileJson } from '../shared/contracts';
import { errorMessage, ImportExportError, PackDbError, TemplateError, ValidationError } from '../shared/errors';
import { nameOf, validateTrip } from '../shared/validate';
import { tripFieldNames, type ItemInput, type ItemTemplate, type PackingMode,
  type TemplateInput, type Trip, type TripInput, type TripItem, type TripParameters } from '../shared/model';
import { validateQuantity } from '../shared/quantity';
import { generatePackingList } from '../shared/packing';
import { parseRules } from '../shared/rules';
import { PackDb } from './database';

const tripColumns = [
  'name', 'template_id', ...tripFieldNames, 'start_date', 'end_date', 'departure_time', 'return_departure_time',
  'notes', 'destination_name', 'destination_lat', 'destination_lon',
];
const itemColumns = ['category_id', 'name', 'quantity', 'is_essential', 'notes'];
const templateColumns = ['category_id', 'name', 'quantity_expression', 'is_essential', 'notes', 'conditions'];
const outboundItems = 'COALESCE(is_return_only, 0) = 0';
const returnItems = '(is_packed = 1 OR is_return_only = 1)';
const tripProgress = `
  SELECT t.*,
    COUNT(i.id) FILTER (WHERE COALESCE(i.is_return_only, 0) = 0) AS total_items,
    COUNT(i.id) FILTER (WHERE COALESCE(i.is_return_only, 0) = 0 AND i.is_packed = 1) AS packed_items,
    COUNT(i.id) FILTER (WHERE COALESCE(i.is_return_only, 0) = 0 AND i.is_essential = 1) AS essential_total,
    COUNT(i.id) FILTER (WHERE COALESCE(i.is_return_only, 0) = 0 AND i.is_essential = 1 AND i.is_packed = 1) AS essential_packed,
    COUNT(i.id) FILTER (WHERE i.is_packed = 1 OR i.is_return_only = 1) AS return_total,
    COUNT(i.id) FILTER (WHERE (i.is_packed = 1 OR i.is_return_only = 1) AND i.is_return_packed = 1) AS return_packed
  FROM trips t LEFT JOIN trip_items i ON t.id = i.trip_id`;
const text = (value: unknown) => value == null ? null : String(value);

function tripParameters(row: Row): TripParameters {
  return {
    travel_mode: String(row.travel_mode) as TripParameters['travel_mode'],
    purpose: String(row.purpose) as TripParameters['purpose'],
    climate: String(row.climate) as TripParameters['climate'],
    duration: String(row.duration) as TripParameters['duration'],
    distance: String(row.distance) as TripParameters['distance'],
    companions: (text(row.companions) ?? 'solo') as TripParameters['companions'],
    photo_gear_level: (text(row.photo_gear_level) ?? 'none') as TripParameters['photo_gear_level'],
  };
}

function toTrip(row: Row): Trip {
  return {
    ...tripParameters(row),
    id: Number(row.id), name: String(row.name), template_id: row.template_id == null ? null : Number(row.template_id),
    start_date: text(row.start_date), end_date: text(row.end_date), notes: text(row.notes),
    departure_time: text(row.departure_time), return_departure_time: text(row.return_departure_time),
    destination: row.destination_name != null && row.destination_lat != null && row.destination_lon != null ? {
      name: String(row.destination_name), display_name: String(row.destination_name),
      latitude: Number(row.destination_lat), longitude: Number(row.destination_lon),
    } : null,
    packing_time_seconds: Number(row.packing_time_seconds), total_items: Number(row.total_items),
    packed_items: Number(row.packed_items), essential_total: Number(row.essential_total),
    essential_packed: Number(row.essential_packed), return_total: Number(row.return_total), return_packed: Number(row.return_packed),
  };
}

function toItem(row: Row): TripItem {
  return {
    id: Number(row.id), category_id: Number(row.category_id), name: String(row.name), notes: text(row.notes),
    quantity: Number(row.quantity ?? 1), is_essential: Boolean(row.is_essential), is_packed: Boolean(row.is_packed),
    is_return_packed: Boolean(row.is_return_packed), is_return_only: Boolean(row.is_return_only), is_user_added: Boolean(row.is_user_added),
  };
}

function toTemplate(row: Row): ItemTemplate {
  return {
    id: Number(row.id), category_id: Number(row.category_id), name: String(row.name), notes: text(row.notes),
    quantity_expression: String(row.quantity_expression ?? '1'), is_essential: Boolean(row.is_essential),
    conditions: text(row.conditions), is_user_created: Boolean(row.is_user_created),
  };
}

function tripValues(input: TripInput): InValue[] {
  validateTrip(input);
  return [nameOf(input.name), input.template_id, ...tripFieldNames.map(field => input[field]),
    input.start_date, input.end_date, input.departure_time, input.return_departure_time, input.notes,
    input.destination?.display_name ?? null, input.destination?.latitude ?? null, input.destination?.longitude ?? null];
}

function itemValues(input: ItemInput): InValue[] {
  if (!Number.isSafeInteger(input.quantity) || input.quantity < 1) throw new ValidationError({ message: 'Quantity must be a positive whole number' });
  return [input.category_id, nameOf(input.name), input.quantity, Number(input.is_essential), input.notes];
}

const validate = <A>(run: () => A) => Effect.try({
  try: run, catch: cause => cause instanceof ValidationError ? cause : new ValidationError({ message: errorMessage(cause), cause }),
});

function packingUpdate(mode: PackingMode, packed: boolean) {
  if (mode === 'return') return { set: 'is_return_packed = ?', args: [Number(packed)] as InValue[], eligible: returnItems };
  return packed
    ? { set: 'is_packed = ?, is_return_packed = CASE WHEN is_packed = 1 THEN is_return_packed ELSE 0 END', args: [1] as InValue[], eligible: outboundItems }
    : { set: 'is_packed = ?, is_return_packed = ?', args: [0, 0] as InValue[], eligible: outboundItems };
}

function queries(db: typeof PackDb.Service) {
  return {
    rows: (sql: string, args?: InValue[]) => db.execute(sql, args).pipe(Effect.map(result => result.rows)),
    insert: Effect.fn('PackDb.insert')(function*(table: string, columns: string[], args: InValue[]) {
      const result = yield* db.execute(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${args.map(() => '?').join(', ')})`, args);
      return Number(result.lastInsertRowid);
    }),
    insertMany: Effect.fn('PackDb.insertMany')(function*(table: string, columns: string[], records: InValue[][]) {
      const batchSize = 50;
      const rowPlaceholders = `(${columns.map(() => '?').join(', ')})`;
      for (let offset = 0; offset < records.length; offset += batchSize) {
        const batch = records.slice(offset, offset + batchSize);
        const placeholders = batch.map(() => rowPlaceholders).join(', ');
        yield* db.execute(`INSERT INTO ${table} (${columns.join(', ')}) VALUES ${placeholders}`, batch.flat());
      }
    }),
    update: Effect.fn('PackDb.update')(function*(table: string, columns: string[], args: InValue[], id: number) {
      const sets = columns.map(column => `${column} = ?`);
      if (table !== 'trip_items') sets.push('updated_at = CURRENT_TIMESTAMP');
      const result = yield* db.execute(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = ?`, [...args, id]);
      if (!result.rowsAffected) {
        return yield* new ValidationError({ message: 'This record no longer exists. Reopen the list to see the latest changes.' });
      }
    }),
  };
}

function tripOperations(db: typeof PackDb.Service) {
  const { rows, insert, insertMany, update } = queries(db);
  const readTrip = Effect.fn('TripService.read')(function*(id: number) {
    const [trip] = yield* rows(`${tripProgress} WHERE t.id = ? GROUP BY t.id`, [id]);
    if (!trip) return yield* new ValidationError({ message: 'Trip not found' });
    const items = yield* rows('SELECT * FROM trip_items WHERE trip_id = ? ORDER BY is_essential DESC, name COLLATE NOCASE, id', [id]);
    return { trip: toTrip(trip), items: items.map(toItem) };
  });

  return {
    listTrips: () => db.serialized(rows(`${tripProgress} GROUP BY t.id ORDER BY t.created_at DESC, t.id DESC`).pipe(Effect.map(result => result.map(toTrip)))),
    getTrip: (id: number) => db.serialized(readTrip(id)),
    createTrip: Effect.fn('TripService.create')(function*(input: TripInput) {
      const values = yield* validate(() => tripValues(input));
      return yield* db.transaction(Effect.gen(function*() {
        const id = yield* insert('trips', tripColumns, values);
        const templates = (yield* rows('SELECT * FROM item_templates ORDER BY category_id, name, id')).map(toTemplate);
        const records: InValue[][] = [];
        for (const item of generatePackingList(input, templates)) {
          const itemArgs = yield* validate(() => itemValues(item));
          records.push([id, item.id, ...itemArgs]);
        }
        yield* insertMany('trip_items', ['trip_id', 'source_template_id', ...itemColumns], records);
        return id;
      }));
    }),
    updateTrip: Effect.fn('TripService.update')(function*(id: number, input: TripInput) {
      const values = yield* validate(() => tripValues(input));
      yield* db.serialized(update('trips', tripColumns, values, id));
    }),
    deleteTrip: (id: number) => db.serialized(db.execute('DELETE FROM trips WHERE id = ?', [id])).pipe(Effect.asVoid),
    duplicateTrip: Effect.fn('TripService.duplicate')(function*(id: number, name: string) {
      const title = yield* validate(() => nameOf(name));
      return yield* db.transaction(Effect.gen(function*() {
        const [source] = yield* rows('SELECT * FROM trips WHERE id = ?', [id]);
        if (!source) return yield* new ValidationError({ message: 'Trip not found' });
        const columns = ['name', 'template_id', ...tripFieldNames, 'notes'];
        const trip = yield* insert('trips', columns, [title, ...columns.slice(1).map(column => source[column] ?? null)]);
        yield* db.execute(`
          INSERT INTO trip_items (trip_id, source_template_id, ${itemColumns.join(', ')}, is_user_added)
          SELECT ?, source_template_id, ${itemColumns.join(', ')}, is_user_added FROM trip_items
          WHERE trip_id = ? AND ${outboundItems}`, [trip, id]);
        return trip;
      }));
    }),
    trackPackingTime: Effect.fn('TripService.trackPackingTime')(function*(id: number, seconds: number) {
      if (!Number.isSafeInteger(seconds) || seconds < 0) {
        return yield* new ValidationError({ message: 'Invalid packing time.' });
      }
      const result = yield* db.serialized(db.execute(
        'UPDATE trips SET packing_time_seconds = packing_time_seconds + ? WHERE id = ? AND packing_time_seconds <= ?',
        [seconds, id, Number.MAX_SAFE_INTEGER - seconds]));
      if (!result.rowsAffected) return yield* new ValidationError({ message: 'Could not add packing time to this trip.' });
    }),
    setPacked: (id: number, mode: PackingMode, packed: boolean) => {
      const updateSpec = packingUpdate(mode, packed);
      return db.serialized(db.execute(`UPDATE trip_items SET ${updateSpec.set} WHERE id = ? AND ${updateSpec.eligible}`,
        [...updateSpec.args, id])).pipe(Effect.asVoid);
    },
    setCategoryPacked: (trip: number, category: number | null, mode: PackingMode, packed: boolean) => {
      const updateSpec = packingUpdate(mode, packed);
      return db.serialized(db.execute(`UPDATE trip_items SET ${updateSpec.set} WHERE trip_id = ? AND ${updateSpec.eligible}
        AND (? IS NULL OR category_id = ?)`, [...updateSpec.args, trip, category, category])).pipe(Effect.asVoid);
    },
    addItem: Effect.fn('TripService.addItem')(function*(trip: number, mode: PackingMode, input: ItemInput) {
      const values = yield* validate(() => itemValues(input));
      yield* db.serialized(insert('trip_items', ['trip_id', ...itemColumns, 'is_user_added', 'is_return_only'],
        [trip, ...values, 1, Number(mode === 'return')]));
    }),
    updateItem: Effect.fn('TripService.updateItem')(function*(id: number, input: ItemInput) {
      const values = yield* validate(() => itemValues(input));
      yield* db.serialized(update('trip_items', itemColumns, values, id));
    }),
    deleteItem: (id: number) => db.serialized(db.execute('DELETE FROM trip_items WHERE id = ?', [id])).pipe(Effect.asVoid),
    exportTrip: Effect.fn('TripService.export')(function*(id: number) {
      const file = yield* db.serialized(Effect.gen(function*() {
        const { trip, items } = yield* readTrip(id);
        const categories = new Map((yield* rows('SELECT id, name FROM categories')).map(row => [Number(row.id), String(row.name)]));
        const [preset] = trip.template_id === null ? [] : yield* rows('SELECT name FROM trip_templates WHERE id = ?', [trip.template_id]);
        if (trip.template_id !== null && !preset) {
          return yield* new ImportExportError({ message: 'The trip preset could not be found.' });
        }
        const fileItems = [];
        for (const item of items) {
          const category = categories.get(item.category_id);
          if (category === undefined) return yield* new ImportExportError({ message: 'A checklist category could not be found.' });
          fileItems.push({ ...item, category });
        }
        return { version: 1 as const, trip: { ...trip, preset: preset ? String(preset.name) : null },
          items: fileItems, packing_time_seconds: trip.packing_time_seconds };
      }));
      const json = yield* Schema.encodeEffect(TripFileJson)(file).pipe(
        Effect.mapError(cause => new ImportExportError({ message: 'This trip could not be exported.', cause })),
      );
      if (Buffer.byteLength(json) > MaxTripFileSize) return yield* new ImportExportError({ message: 'This trip exceeds the 2 MB trip file size limit.' });
      return json;
    }),
    importTrip: Effect.fn('TripService.import')(function*(json: string) {
      if (Buffer.byteLength(json) > MaxTripFileSize) return yield* new ImportExportError({ message: 'This trip file is larger than 2 MB.' });
      const file = yield* Schema.decodeUnknownEffect(TripFileJson)(json).pipe(
        Effect.mapError(cause => new ImportExportError({ message: 'Choose a valid Pack Mate trip file.', cause })),
      );
      return yield* db.transaction(Effect.gen(function*() {
        const categories = new Map((yield* rows('SELECT id, name FROM categories')).map(row => [String(row.name), Number(row.id)]));
        let template_id: number | null = null;
        if (file.trip.preset !== null) {
          const presets = yield* rows('SELECT id FROM trip_templates WHERE name = ? LIMIT 2', [file.trip.preset]);
          const [preset] = presets;
          if (!preset || presets.length > 1) return yield* new ImportExportError({ message: `Could not match trip preset "${file.trip.preset}".` });
          template_id = Number(preset.id);
        }
        const values = yield* validate(() => tripValues({ ...file.trip, template_id }));
        const id = yield* insert('trips', [...tripColumns, 'packing_time_seconds'], [...values, file.packing_time_seconds]);
        const records: InValue[][] = [];
        for (const item of file.items) {
          const category_id = categories.get(item.category);
          if (category_id === undefined) return yield* new ImportExportError({ message: `Could not match category "${item.category}".` });
          const itemArgs = yield* validate(() => itemValues({ ...item, category_id }));
          const isPacked = item.is_return_only ? false : item.is_packed;
          const isReturnPacked = (isPacked || item.is_return_only) && item.is_return_packed;
          records.push([id, ...itemArgs, Number(isPacked), Number(isReturnPacked), Number(item.is_return_only), Number(item.is_user_added)]);
        }
        yield* insertMany('trip_items', ['trip_id', ...itemColumns, 'is_packed', 'is_return_packed', 'is_return_only', 'is_user_added'], records);
        return id;
      })).pipe(
        Effect.catchTag('ValidationError', cause => Effect.fail(new ImportExportError({ message: cause.message, cause }))),
        Effect.catchTag('PackDbError', cause => Effect.fail(new ImportExportError({ message: 'Could not import this trip.', cause }))),
      );
    }),
  };
}

function templateOperations(db: typeof PackDb.Service) {
  const { rows, insert, update } = queries(db);
  return {
    listCategories: () => db.serialized(rows(`
      SELECT c.id, c.name, c.icon, COUNT(i.id) item_count
      FROM categories c LEFT JOIN item_templates i ON i.category_id = c.id GROUP BY c.id ORDER BY c.sort_order, c.id`)
      .pipe(Effect.map(result => result.map(row => ({ id: Number(row.id), name: String(row.name), icon: text(row.icon), item_count: Number(row.item_count) }))))),
    listTripTemplates: () => db.serialized(rows('SELECT * FROM trip_templates ORDER BY id').pipe(
      Effect.map(result => result.map(row => ({ ...tripParameters(row), id: Number(row.id), name: String(row.name) }))))),
    listTemplates: () => db.serialized(rows('SELECT * FROM item_templates ORDER BY category_id, name COLLATE NOCASE, id').pipe(
      Effect.map(result => result.map(toTemplate)))),
    saveTemplate: Effect.fn('TemplateService.save')(function*(id: number | null, input: TemplateInput) {
      const values = yield* Effect.try({
        try: () => {
          const conditions = input.conditions?.trim() ? input.conditions : null;
          validateQuantity(input.quantity_expression);
          parseRules(conditions);
          return [input.category_id, nameOf(input.name), input.quantity_expression, Number(input.is_essential), input.notes, conditions];
        },
        catch: cause => new TemplateError({ message: errorMessage(cause), cause }),
      });
      if (id === null) yield* db.serialized(insert('item_templates', [...templateColumns, 'is_user_created'], [...values, 1]));
      else yield* db.serialized(update('item_templates', templateColumns, values, id));
    }),
    deleteTemplate: (id: number) => db.transaction(Effect.gen(function*() {
      const [template] = yield* rows('SELECT is_user_created FROM item_templates WHERE id = ?', [id]);
      if (!template?.is_user_created) return yield* new TemplateError({ message: 'Only user-created templates can be deleted' });
      yield* db.execute('UPDATE trip_items SET source_template_id = NULL WHERE source_template_id = ?', [id]);
      yield* db.execute('DELETE FROM item_templates WHERE id = ?', [id]);
    })),
    resetTemplates: () => db.transaction(Effect.gen(function*() {
      yield* db.execute('UPDATE trip_items SET source_template_id = NULL WHERE source_template_id IS NOT NULL');
      yield* db.execute('DELETE FROM item_templates');
      yield* db.seedItemTemplates();
    })),
    databaseStatus: () => db.serialized(Effect.gen(function*() {
      const [row] = yield* rows(`SELECT
        (SELECT COUNT(*) FROM _migrations) AS migrations,
        (SELECT COUNT(*) FROM categories) AS categories,
        (SELECT COUNT(*) FROM item_templates) AS itemTemplates,
        (SELECT COUNT(*) FROM trip_templates) AS tripTemplates`);
      if (!row) return yield* new PackDbError({ operation: 'database status', message: 'Database status unavailable' });
      return { migrations: Number(row.migrations), categories: Number(row.categories),
        itemTemplates: Number(row.itemTemplates), tripTemplates: Number(row.tripTemplates) };
    })),
  };
}

export class TripService extends Context.Service<TripService, ReturnType<typeof tripOperations>>()('TripService') {
  static readonly layer = Layer.effect(TripService, PackDb.pipe(Effect.map(tripOperations)));
}

export class TemplateService extends Context.Service<TemplateService, ReturnType<typeof templateOperations>>()('TemplateService') {
  static readonly layer = Layer.effect(TemplateService, PackDb.pipe(Effect.map(templateOperations)));
}
