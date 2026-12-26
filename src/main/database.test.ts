import { createClient, type Client } from '@libsql/client';
import { Deferred, Effect, Exit, Layer, ManagedRuntime, Scope } from 'effect';
import { chmod, copyFile, link, mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setImmediate } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TripInput } from '../shared/model';
import { legacyPaths } from './legacyPaths';
import { migrations } from './migrations';
import { connectApi } from '../shared/api';
import { dispatch, makeAppRuntime } from './appLive';
import { databaseAccess, migrate as migrateEffect, migrationStatements, openDatabase, PackDb, writeTransaction } from './database';
import { TemplateService, TripService } from './store';
import { WeatherService } from './weatherService';

vi.mock(import('node:fs/promises'), async original => {
  const files = await original();
  return { ...files, copyFile: vi.fn(files.copyFile) };
});

const temporary: string[] = [];
const cleanups: Array<() => void | Promise<void>> = [];
const open = async (...args: Parameters<typeof openDatabase>) => {
  const scope = await Effect.runPromise(Scope.make());
  cleanups.push(() => Effect.runPromise(Scope.close(scope, Exit.void)));
  return Effect.runPromise(openDatabase(...args).pipe(Scope.provide(scope)));
};
const migrate = (...args: Parameters<typeof migrateEffect>) => Effect.runPromise(migrateEffect(...args));

function makeApi(db: Client) {
  const runtime = ManagedRuntime.make(Layer.mergeAll(TripService.layer, TemplateService.layer).pipe(
    Layer.provide(Layer.effect(PackDb, databaseAccess(db))),
    Layer.merge(WeatherService.layer()),
  ));
  cleanups.push(runtime.dispose);
  return connectApi((method, args) => runtime.runPromise(dispatch(method, args)));
}

afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
  for (const path of temporary.splice(0)) await rm(path, { recursive: true, force: true });
});

async function scratch() {
  const path = await mkdtemp(join(tmpdir(), 'pack-mate-test-'));
  temporary.push(path);
  return path;
}

const legacyTrip = `INSERT INTO trips (name, travel_mode, purpose, climate, duration, distance)
  VALUES ('Existing trip', 'road_trip', 'pleasure', 'warm', 'weekend', 'near')`;

const input: TripInput = {
  name: 'Packing test', template_id: null, travel_mode: 'road_trip', purpose: 'pleasure',
  climate: 'warm', duration: 'weekend', distance: 'near', companions: 'solo',
  photo_gear_level: 'none', start_date: null, end_date: null, departure_time: null,
  return_departure_time: null, notes: null, destination: null,
};

describe('SQLite migrations', () => {
  it('finds the former application-data directory on Linux and macOS', () => {
    expect(legacyPaths('linux', '/profile', '/profile/.config', '/data')[0]).toBe('/data/com.nvc.packmate/packmate.db');
    expect(legacyPaths('linux', '/profile', '/profile/.config', 'relative')[0]).toBe('/profile/.local/share/com.nvc.packmate/packmate.db');
    expect(legacyPaths('darwin', '/profile', '/profile/Library/Application Support')[0])
      .toBe('/profile/Library/Application Support/com.nvc.packmate/packmate.db');
  });

  it.each([0, 1, 2, 3, 4, 5])('resumes after %d untracked trip-upgrade statements', async partial => {
    const db = createClient({ url: 'file::memory:' });
    cleanups.push(() => db.close());
    await migrate(db, migrations.slice(0, 4));
    await db.execute(legacyTrip);
    const additions = migrations.slice(4).flatMap(([, sql]) => migrationStatements(sql));
    for (const sql of additions.slice(0, partial)) await db.execute(sql);
    await migrate(db);
    await migrate(db);
    expect((await db.execute('SELECT name, departure_time, return_departure_time FROM trips')).rows)
      .toMatchObject([{ name: 'Existing trip', departure_time: null, return_departure_time: null }]);
    expect((await db.execute('SELECT name FROM _migrations ORDER BY id')).rows.map(row => row.name))
      .toEqual(migrations.map(([name]) => name));
    expect((await db.execute('SELECT is_return_packed, is_return_only FROM trip_items')).columns).toEqual(['is_return_packed', 'is_return_only']);
  });

  it('rolls back both the schema work and tracking when the tracking insert fails', async () => {
    const db = await open(null);
    await db.execute("CREATE TRIGGER reject_tracking BEFORE INSERT ON _migrations BEGIN SELECT RAISE(ABORT, 'fixture'); END");
    await expect(migrate(db, [['probe', 'CREATE TABLE rollback_probe (id INTEGER)']])).rejects.toThrow('fixture');
    expect((await db.execute("SELECT name FROM sqlite_master WHERE name = 'rollback_probe'")).rows).toHaveLength(0);
    expect((await db.execute("SELECT name FROM _migrations WHERE name = 'probe'")).rows).toHaveLength(0);
    await db.execute('DROP TRIGGER reject_tracking');
    await migrate(db, [['probe', 'CREATE TABLE rollback_probe (id INTEGER)']]);
    expect((await db.execute("SELECT name FROM _migrations WHERE name = 'probe'")).rows).toHaveLength(1);
  });

  it('keeps the connection usable after SQLite has already rolled back a transaction', async () => {
    const db = await open(null);
    await db.execute("CREATE TRIGGER reject_tracking BEFORE INSERT ON _migrations BEGIN SELECT RAISE(ROLLBACK, 'fixture rollback'); END");
    await expect(migrate(db, [['probe', 'CREATE TABLE rollback_probe (id INTEGER)']])).rejects.toThrow('fixture rollback');
    expect((await db.execute("SELECT name FROM sqlite_master WHERE name = 'rollback_probe'")).rows).toEqual([]);
  });

  it('closes the connection if it cannot roll back unfinished writes', async () => {
    const path = join(await scratch(), 'transaction.db');
    const db = await open(path);
    const execute = db.execute.bind(db);
    vi.spyOn(db, 'execute').mockImplementation((sql, args) => {
      if (sql === 'ROLLBACK') return Promise.reject(new Error('fixture rollback unavailable'));
      return typeof sql === 'string' ? execute(sql, args) : execute(sql);
    });
    const operation = Effect.gen(function*() {
      yield* Effect.promise(() => db.execute("UPDATE categories SET name = 'Unsaved' WHERE id = 1"));
      return yield* Effect.fail('fixture operation failed');
    });
    await expect(Effect.runPromise(writeTransaction(db, operation))).rejects.toThrow();
    expect(db.closed).toBe(true);
    await expect(db.execute('SELECT 1')).rejects.toThrow('closed');
    const reader = new DatabaseSync(path, { readOnly: true });
    try { expect(reader.prepare("SELECT id FROM categories WHERE name = 'Unsaved'").all()).toEqual([]); }
    finally { reader.close(); }
  });

  it('waits for an active SQLite transaction before disposing the application runtime', async () => {
    const path = join(await scratch(), 'quit.db');
    const runtime = makeAppRuntime(path);
    const writing = Deferred.makeUnsafe<void>();
    const resume = Deferred.makeUnsafe<void>();
    const write = runtime.runPromiseExit(PackDb.use(db => db.transaction(Effect.gen(function*() {
      yield* db.execute('CREATE TABLE quit_probe (id INTEGER)');
      yield* Deferred.succeed(writing, undefined);
      yield* Deferred.await(resume);
      yield* db.execute('INSERT INTO quit_probe VALUES (1)');
    }))));
    await Effect.runPromise(Deferred.await(writing));
    let disposed = false;
    const closing = runtime.dispose().then(() => { disposed = true; });
    try {
      await setImmediate();
      expect(disposed).toBe(false);
    } finally {
      await Effect.runPromise(Deferred.succeed(resume, undefined));
      await Promise.all([write, closing]);
    }
    const reader = new DatabaseSync(path, { readOnly: true });
    try { expect(reader.prepare('SELECT id FROM quit_probe').all()).toEqual([{ id: 1 }]); }
    finally { reader.close(); }
  });

  it('takes a read-only snapshot of committed legacy WAL rows and publishes the copy once', async () => {
    const root = await scratch();
    const source = join(root, 'legacy folder', 'packmate.db');
    const destination = join(root, 'Pack Mate #1', 'packmate.db');
    const original = await open(source);
    const legacy = makeApi(original);
    const id = await legacy.createTrip({ ...input, departure_time: '06:10', return_departure_time: '13:45' });
    const details = await legacy.getTrip(id);
    const socks = details.items.find(item => item.name === 'Socks')!;
    const template = (await legacy.listTemplates()).find(item => item.name === 'Socks')!;
    await legacy.saveTemplate(template.id, { ...template, notes: 'Saved legacy edit' });
    await legacy.setPacked(socks.id, 'outbound', true);
    await legacy.setPacked(socks.id, 'return', true);
    await legacy.trackPackingTime(id, 42);
    await original.execute('BEGIN IMMEDIATE');
    await original.execute("UPDATE trips SET name = 'Uncommitted change' WHERE id = ?", [id]);
    const originalBytes = await readFile(source);
    const walBytes = await readFile(source + '-wal');
    const sharedMemory = await readFile(source + '-shm');
    expect(walBytes.length).toBeGreaterThan(32);
    await chmod(source, 0o444);
    await chmod(source + '-wal', 0o444);
    const current = makeApi(await open(destination, [source]));
    expect((await current.getTrip(id)).trip).toMatchObject({
      name: 'Packing test', departure_time: '06:10', return_departure_time: '13:45', packing_time_seconds: 42,
    });
    expect((await current.getTrip(id)).items.find(item => item.id === socks.id)).toMatchObject({ is_packed: true, is_return_packed: true });
    expect((await current.listTemplates()).find(item => item.id === template.id)?.notes).toBe('Saved legacy edit');
    await current.updateTrip(id, { ...input, name: 'Updated copy' });
    expect(await readFile(source)).toEqual(originalBytes);
    expect(await readFile(source + '-wal')).toEqual(walBytes);
    expect(await readFile(source + '-shm')).toEqual(sharedMemory);
    await original.execute('ROLLBACK');
    const reopened = makeApi(await open(destination, [source]));
    expect((await reopened.getTrip(id)).trip.name).toBe('Updated copy');
  });

  it('imports a closed WAL database from a read-only directory without creating sidecars', async () => {
    const root = await scratch();
    const folder = join(root, 'legacy');
    await mkdir(folder);
    const source = join(folder, 'packmate.db');
    const original = new DatabaseSync(source);
    original.exec('PRAGMA journal_mode = WAL');
    for (const [, sql] of migrations) original.exec(sql);
    original.exec(legacyTrip);
    original.close();
    const bytes = await readFile(source);
    expect(await readdir(folder)).toEqual(['packmate.db']);
    await chmod(source, 0o444);
    await chmod(folder, 0o555);
    try {
      const imported = makeApi(await open(join(root, 'new.db'), [source]));
      expect((await imported.getTrip(1)).trip.name).toBe('Existing trip');
      expect(await readdir(folder)).toEqual(['packmate.db']);
      expect(await readFile(source)).toEqual(bytes);
    } finally {
      await chmod(folder, 0o755);
    }
  });

  it('refuses to upgrade in place if the destination aliases the legacy file', async () => {
    const root = await scratch();
    const source = join(root, 'legacy.db');
    const destination = join(root, 'new.db');
    const old = new DatabaseSync(source);
    old.exec(migrations[0]![1]);
    old.close();
    await link(source, destination);
    const bytes = await readFile(source);
    await expect(open(destination, [source])).rejects.toThrow('legacy database');
    expect(await readFile(source)).toEqual(bytes);
  });

  it('refuses a snapshot that changes mid-copy and imports the committed update on retry', async () => {
    const root = await scratch();
    const source = join(root, 'legacy.db');
    const target = join(root, 'new.db');
    const original = await open(source);
    const id = await makeApi(original).createTrip(input);
    const files = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
    vi.mocked(copyFile).mockImplementationOnce(async (from, to) => {
      await files.copyFile(from, to);
      await original.execute('UPDATE trips SET name = ? WHERE id = ?', ['Last legacy save', id]);
    });
    await expect(open(target, [source])).rejects.toThrow('changed during import');
    await expect(stat(target)).rejects.toMatchObject({ code: 'ENOENT' });
    const imported = makeApi(await open(target, [source]));
    expect((await imported.getTrip(id)).trip.name).toBe('Last legacy save');
  });

  it('fails without publishing an empty database when a legacy directory returns EACCES', async () => {
    const root = await scratch();
    const blockedDir = join(root, 'restricted');
    const source = join(blockedDir, 'packmate.db');
    const destination = join(root, 'new.db');
    await mkdir(blockedDir);
    const legacy = new DatabaseSync(source);
    for (const [, sql] of migrations) legacy.exec(sql);
    legacy.exec(legacyTrip);
    legacy.close();

    await chmod(blockedDir, 0o000);
    try {
      await expect(open(destination, [source])).rejects.toThrow(/EACCES|permission/i);
      await expect(stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await chmod(blockedDir, 0o755);
    }

    // Once access is restored, the next launch imports the legacy database instead of stranding it.
    const recovered = makeApi(await open(destination, [source]));
    expect((await recovered.getTrip(1)).trip.name).toBe('Existing trip');
  });

  it('skips non-directory and broken-symlink legacy candidates instead of failing first launch', async () => {
    const root = await scratch();
    const blockedParent = join(root, 'not-a-directory');
    const brokenLink = join(root, 'broken-link.db');
    const validSource = join(root, 'valid', 'packmate.db');
    const destination = join(root, 'new.db');
    await mkdir(join(root, 'valid'));
    const valid = new DatabaseSync(validSource);
    for (const [, sql] of migrations) valid.exec(sql);
    valid.exec(legacyTrip);
    valid.close();
    // Create a regular file where a parent directory is expected (ENOTDIR) and a dangling symlink.
    const { symlink, writeFile } = await import('node:fs/promises');
    await writeFile(blockedParent, 'file');
    await symlink(join(root, 'does-not-exist.db'), brokenLink);

    const imported = makeApi(await open(destination, [join(blockedParent, 'packmate.db'), brokenLink, validSource]));
    expect((await imported.getTrip(1)).trip.name).toBe('Existing trip');

    const freshDestination = join(root, 'fresh.db');
    const fresh = makeApi(await open(freshDestination, [join(blockedParent, 'packmate.db'), brokenLink]));
    expect(await fresh.listTrips()).toEqual([]);
  });

  it('retries a legacy upgrade without publishing a failed copy', async () => {
    const root = await scratch();
    const source = join(root, 'old.db');
    const destination = join(root, 'new.db');
    const legacy = createClient({ url: pathToFileURL(source).href });
    await migrate(legacy, migrations.slice(0, 4));
    await legacy.execute(legacyTrip);
    await legacy.execute('ALTER TABLE trips ADD COLUMN departure_time TEXT');
    await legacy.execute("CREATE TRIGGER reject_tracking BEFORE INSERT ON _migrations BEGIN SELECT RAISE(ABORT, 'fixture'); END");
    legacy.close();
    await expect(open(destination, [source])).rejects.toThrow('fixture');
    await expect(stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
    const sourceConnection = new DatabaseSync(source);
    sourceConnection.exec('DROP TRIGGER reject_tracking');
    sourceConnection.close();

    const db = await open(destination, [source]);
    expect((await makeApi(db).listTrips())[0]!).toMatchObject({ name: 'Existing trip', return_departure_time: null });
    const reader = new DatabaseSync(source, { readOnly: true });
    try {
      expect(reader.prepare('SELECT COUNT(*) AS count FROM _migrations').get()?.count).toBe(4);
      expect(reader.prepare('SELECT name FROM pragma_table_info(?) WHERE name = ?').get('trips', 'return_departure_time')).toBeUndefined();
    } finally { reader.close(); }
  });
});

describe('trip and template store', () => {
  it('generates the original checklist and essential counts for all seven trip presets', async () => {
    const api = makeApi(await open(null));
    expect(await api.databaseStatus()).toEqual({ migrations: 6, categories: 16, itemTemplates: 196, tripTemplates: 7 });
    const templates = await api.listTripTemplates();
    const results = [];
    for (const { id, ...preset } of templates) {
      const trip = await api.getTrip(await api.createTrip({ ...input, ...preset, template_id: id }));
      results.push([trip.trip.name, trip.trip.total_items, trip.trip.essential_total]);
    }
    expect(results).toEqual([
      ['Weekend Getaway (Carry-On)', 109, 38], ['Business Trip', 119, 32],
      ['Beach Vacation', 131, 40], ['Winter Ski Trip', 130, 40], ['Family Road Trip', 151, 48],
      ['Photography Assignment', 153, 45], ['Quick Road Trip', 129, 47],
    ]);
  });

  it('generates dated and undated quantities with all four photography tiers and road-trip rules', async () => {
    const api = makeApi(await open(null));
    const categories = await api.listCategories();
    const photoCategories = categories.filter(category => category.name.startsWith('Photography'));
    for (const [index, photo_gear_level] of (['none', 'minimal', 'standard', 'work'] as const).entries()) {
      const dated = index !== 3;
      const id = await api.createTrip({ ...input, photo_gear_level,
        start_date: dated ? '2026-03-07' : null, end_date: dated ? '2026-03-10' : null });
      const { items } = await api.getTrip(id);
      expect(items.find(item => item.name === 'Socks')?.quantity).toBe(dated ? 5 : 4);
      expect(photoCategories.map(category => items.some(item => item.category_id === category.id)))
        .toEqual([index >= 1, index >= 2, index >= 3]);
      expect(items.some(item => item.category_id === categories.find(c => c.name === 'Road Trip Essentials')?.id)).toBe(true);
    }
  });

  it('keeps outbound packing, return packing, edits, duplication and recorded time independent', async () => {
    const api = makeApi(await open(null));
    const id = await api.createTrip(input);
    const { items } = await api.getTrip(id);
    const [first, next] = items;
    if (!first || !next) throw new Error('Fixture must generate at least two items');
    await api.setPacked(next.id, 'return', true);
    await api.setPacked(first.id, 'outbound', true);
    await api.addItem(id, 'return', { category_id: first.category_id, name: 'Souvenir', quantity: 2, is_essential: false, notes: null });
    await api.setCategoryPacked(id, null, 'return', true);
    await api.trackPackingTime(id, 13);
    await api.trackPackingTime(id, 9);
    await api.updateTrip(id, { ...input, name: 'Renamed', departure_time: '08:00' });
    await api.updateItem(first.id, { ...first, notes: 'Edited item', quantity: 6 });
    const updated = await api.getTrip(id);
    expect(updated.trip).toMatchObject({
      name: 'Renamed', packing_time_seconds: 22, packed_items: 1, total_items: items.length,
      return_total: 2, return_packed: 2,
    });
    expect(updated.items.find(item => item.id === first.id)).toMatchObject({ quantity: 6, notes: 'Edited item', is_packed: true, is_return_packed: true });
    expect(updated.items.find(item => item.id === next.id)?.is_return_packed).toBe(false);
    expect(updated.items.find(item => item.name === 'Souvenir')).toMatchObject({ is_return_only: true, is_packed: false });
    await api.setCategoryPacked(id, null, 'outbound', true);
    expect((await api.getTrip(id)).items.find(item => item.name === 'Souvenir')?.is_packed).toBe(false);
    const duplicate = await api.getTrip(await api.duplicateTrip(id, 'Copy'));
    expect(duplicate.trip).toMatchObject({ name: 'Copy', packed_items: 0, return_total: 0, total_items: items.length, packing_time_seconds: 0 });
    expect(duplicate.items.find(item => item.name === 'Souvenir')).toBeUndefined();
    await api.deleteTrip(id);
    await expect(api.getTrip(id)).rejects.toThrow('Trip not found');
  });

  it('clears return-packed state when items are unpacked outbound', async () => {
    const api = makeApi(await open(null));
    const id = await api.createTrip(input);
    const { items } = await api.getTrip(id);
    const [first, second] = items;
    if (!first || !second) throw new Error('Fixture must generate at least two items');

    await api.setPacked(first.id, 'outbound', true);
    await api.setPacked(second.id, 'outbound', true);
    await api.addItem(id, 'return', { category_id: first.category_id, name: 'Gift', quantity: 1, is_essential: false, notes: null });
    await api.setCategoryPacked(id, null, 'return', true);
    expect((await api.getTrip(id)).trip).toMatchObject({ return_total: 3, return_packed: 3 });

    // Unpacking a single item outbound clears its return-packed flag so repacking does not ghost-pack return.
    await api.setPacked(first.id, 'outbound', false);
    await api.setPacked(first.id, 'outbound', true);
    expect((await api.getTrip(id)).items.find(item => item.id === first.id)).toMatchObject({
      is_packed: true, is_return_packed: false,
    });
    expect((await api.getTrip(id)).trip).toMatchObject({ return_total: 3, return_packed: 2 });

    // Bulk-unpacking outbound clears return-packed on outbound items while preserving return-only items.
    await api.setCategoryPacked(id, null, 'outbound', false);
    await api.setPacked(second.id, 'outbound', true);
    const afterBulk = await api.getTrip(id);
    expect(afterBulk.items.find(item => item.id === second.id)).toMatchObject({ is_packed: true, is_return_packed: false });
    expect(afterBulk.items.find(item => item.name === 'Gift')).toMatchObject({ is_return_only: true, is_return_packed: true });
    expect(afterBulk.trip).toMatchObject({ return_total: 2, return_packed: 1 });
  });

  it('scrubs latent corrupt return-packed flags on outbound repack without wiping already-packed items', async () => {
    const db = await open(null);
    const api = makeApi(db);
    const id = await api.createTrip(input);
    const { items } = await api.getTrip(id);
    const [alreadyPacked, corruptUnpacked] = items;
    if (!alreadyPacked || !corruptUnpacked) throw new Error('Fixture must generate at least two items');

    await api.setPacked(alreadyPacked.id, 'outbound', true);
    await api.setPacked(alreadyPacked.id, 'return', true);
    // Simulate a pre-existing DB row with is_packed = 0 and stale is_return_packed = 1.
    await db.execute('UPDATE trip_items SET is_return_packed = 1 WHERE id = ?', [corruptUnpacked.id]);

    await api.setCategoryPacked(id, null, 'outbound', true);
    const after = await api.getTrip(id);
    expect(after.items.find(item => item.id === alreadyPacked.id)).toMatchObject({ is_packed: true, is_return_packed: true });
    expect(after.items.find(item => item.id === corruptUnpacked.id)).toMatchObject({ is_packed: true, is_return_packed: false });
  });

  it('saves template conditions, preserves generated items and resets atomically', async () => {
    const db = await open(null);
    const api = makeApi(db);
    const category = (await api.listCategories())[0]!;
    await api.saveTemplate(null, { category_id: category.id, name: 'Family kit', quantity_expression: '{days} + 2',
      conditions: '[{"field":"companions","operator":"eq","value":"family"}]', notes: null, is_essential: true });
    const created = (await api.listTemplates()).find(item => item.name === 'Family kit')!;
    const [solo, family] = await Promise.all([api.createTrip(input), api.createTrip({ ...input, companions: 'family' })]);
    expect((await api.getTrip(solo)).items.some(item => item.name === 'Family kit')).toBe(false);
    expect((await api.getTrip(family)).items.find(item => item.name === 'Family kit')?.quantity).toBe(5);
    await api.saveTemplate(created.id, { ...created, conditions: null });
    expect((await api.listTemplates()).find(item => item.id === created.id)?.conditions).toBeNull();
    await api.deleteTemplate(created.id);
    await expect(api.saveTemplate(created.id, created)).rejects.toThrow('no longer exists');
    await db.execute("CREATE TRIGGER reject_seed BEFORE INSERT ON item_templates BEGIN SELECT RAISE(ABORT, 'fixture'); END");
    const before = await api.listTemplates();
    await expect(api.resetTemplates()).rejects.toThrow('fixture');
    expect(await api.listTemplates()).toEqual(before);
    await db.execute('DROP TRIGGER reject_seed');
    await db.execute('UPDATE categories SET name = ? WHERE id = ?', ['Renamed category', category.id]);
    await expect(api.resetTemplates()).rejects.toThrow();
    expect(await api.listTemplates()).toEqual(before);
    await db.execute('UPDATE categories SET name = ? WHERE id = ?', [category.name, category.id]);
    await api.resetTemplates();
    expect(await api.listTemplates()).toHaveLength(196);
    expect((await api.getTrip(family)).items.find(item => item.name === 'Family kit')?.quantity).toBe(5);
    expect((await db.execute('PRAGMA foreign_key_check')).rows).toEqual([]);
  });
});
