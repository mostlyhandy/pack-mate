import { createClient, LibsqlError, type Client, type InValue } from '@libsql/client';
import { Context, Effect, Exit, Layer, Semaphore } from 'effect';
import { chmod, copyFile, lstat, link, mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { errorMessage, PackDbError } from '../shared/errors';
import defaults from './defaults.json';
import { migrations } from './migrations';

const dbError = (operation: string, cause: unknown) => new PackDbError({ operation, message: errorMessage(cause), cause });
const io = <A>(operation: string, run: () => Promise<A>) => Effect.tryPromise({
  try: run, catch: cause => dbError(operation, cause),
});
const execute = (db: Client, sql: string, args: InValue[] = []) => io('execute SQL', () => db.execute(sql, args));

export function writeTransaction<A, E, R>(db: Client, effect: Effect.Effect<A, E, R>) {
  return Effect.uninterruptible(Effect.gen(function*() {
    yield* execute(db, 'BEGIN IMMEDIATE');
    return yield* effect.pipe(
      Effect.tap(() => execute(db, 'COMMIT')),
      Effect.onExit(exit => {
        if (Exit.isSuccess(exit)) return Effect.void;
        return execute(db, 'ROLLBACK').pipe(Effect.catchTag('PackDbError', error => {
          // A statement with ON CONFLICT ROLLBACK can end the transaction itself.
          const cause = error.cause;
          if (cause instanceof LibsqlError && cause.code === 'SQLITE_ERROR'
            && cause.cause instanceof Error && cause.cause.message === 'cannot rollback - no transaction is active') {
            return Effect.void;
          }
          // Prevent later operations from using a connection with an unfinished transaction.
          db.close();
          return Effect.fail(error);
        }));
      }),
    );
  }));
}

export function migrationStatements(sql: string): string[] {
  return sql.replace(/^\s*--.*$/gm, '').split(';').map(statement => statement.trim()).filter(Boolean);
}

export const migrate = Effect.fn('PackDb.migrate')(function*(db: Client, list: ReadonlyArray<readonly [string, string]> = migrations) {
  for (const [name, sql] of list) {
    yield* writeTransaction(db, Effect.gen(function*() {
      const tracker = yield* execute(db, "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_migrations'");
      if (tracker.rows.length && (yield* execute(db, 'SELECT 1 FROM _migrations WHERE name = ?', [name])).rows.length) return;
      for (const statement of migrationStatements(sql)) {
        const addition = /^ALTER TABLE (\w+) ADD COLUMN (\w+)/i.exec(statement);
        if (addition?.[1] && addition[2]) {
          const existing = yield* execute(db, 'SELECT 1 FROM pragma_table_info(?) WHERE name = ?', [addition[1], addition[2]]);
          if (existing.rows.length) continue;
        }
        yield* execute(db, statement.replace(/^CREATE INDEX (?!IF NOT EXISTS)/i, 'CREATE INDEX IF NOT EXISTS '));
      }
      yield* execute(db, 'INSERT INTO _migrations (name) VALUES (?)', [name]);
    }));
  }
});

export const seedItemTemplates = Effect.fn('PackDb.seedItemTemplates')(function*(db: Client) {
  const batchSize = 50;
  for (let offset = 0; offset < defaults.items.length; offset += batchSize) {
    const batch = defaults.items.slice(offset, offset + batchSize);
    const placeholders = batch.map(() => '((SELECT id FROM categories WHERE name = ?), ?, ?, ?, ?, ?)').join(', ');
    const args: InValue[] = batch.flatMap(({ category, name, expression, essential, conditions, notes }) => [
      category, name, expression, Number(essential), conditions, notes,
    ]);
    yield* execute(db,
      `INSERT INTO item_templates (category_id, name, quantity_expression, is_essential, conditions, notes) VALUES ${placeholders}`,
      args);
  }
});

function seed(db: Client) {
  return writeTransaction(db, Effect.gen(function*() {
    const categories = yield* execute(db, 'SELECT COUNT(*) AS count FROM categories');
    if (Number(categories.rows[0]?.count) === 0) {
      for (const args of defaults.categories) yield* execute(db, 'INSERT INTO categories (name, icon, sort_order) VALUES (?, ?, ?)', args);
    }
    const items = yield* execute(db, 'SELECT COUNT(*) AS count FROM item_templates');
    if (Number(items.rows[0]?.count) === 0) yield* seedItemTemplates(db);
    const tripTemplates = yield* execute(db, 'SELECT COUNT(*) AS count FROM trip_templates');
    if (Number(tripTemplates.rows[0]?.count) === 0) {
      for (const args of defaults.trips) {
        yield* execute(db,
          `INSERT INTO trip_templates (name, travel_mode, purpose, climate, duration, distance, companions, photo_gear_level, is_default)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, TRUE)`, args);
      }
    }
  }));
}

const connect = Effect.fn('PackDb.connect')(function*(url: string, imported = false) {
  const db = yield* Effect.acquireRelease(
    Effect.try({ try: () => createClient({ url, timeout: 5000 }), catch: cause => dbError('open database', cause) }),
    client => Effect.sync(() => client.close()),
  );
  yield* execute(db, 'PRAGMA foreign_keys = ON');
  if (imported) {
    const tables = yield* execute(db,
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('trips', 'trip_items', 'categories', 'item_templates', 'trip_templates')");
    if (tables.rows.length !== 5) return yield* dbError('import legacy database', 'Legacy database is missing required Pack Mate tables');
  }
  yield* migrate(db);
  yield* seed(db);
  return db;
});

function hasCode(error: PackDbError, ...codes: string[]) {
  const cause = error.cause;
  return typeof cause === 'object' && cause !== null && 'code' in cause && codes.some(code => code === cause.code);
}

function exists(path: string) {
  return io('inspect database path', () => lstat(path)).pipe(
    Effect.as(true),
    Effect.catchTag('PackDbError', error => hasCode(error, 'ENOENT') ? Effect.succeed(false) : Effect.fail(error)),
  );
}

function legacyStat(source: string, ignoreAccess = false) {
  return io('inspect legacy database', () => stat(source, { bigint: true })).pipe(
    Effect.catchTag('PackDbError', error =>
      (ignoreAccess ? hasCode(error, 'ENOENT', 'ENOTDIR', 'EACCES') : hasCode(error, 'ENOENT', 'ENOTDIR'))
        ? Effect.succeed(null)
        : Effect.fail(error)),
  );
}

const legacySuffixes = ['', '-wal', '-journal'];

function versions(source: string) {
  return Effect.forEach(legacySuffixes, suffix => io('inspect legacy snapshot', () => stat(source + suffix, { bigint: true })).pipe(
    Effect.map(file => [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join('/')),
    Effect.catchTag('PackDbError', error => suffix && hasCode(error, 'ENOENT') ? Effect.succeed(null) : Effect.fail(error)),
  ));
}

// SQLite can change sidecars on a read-only connection. Recover them in a private copy.
const copyLegacy = Effect.fn('PackDb.copyLegacy')(function*(source: string, target: string) {
  const before = yield* versions(source);
  for (const [index, suffix] of legacySuffixes.entries()) {
    if (before[index] === null) continue;
    yield* io('copy legacy database', () => copyFile(source + suffix, target + suffix));
    yield* io('set snapshot permissions', () => chmod(target + suffix, 0o600));
  }
  const after = yield* versions(source);
  if (after.some((version, index) => version !== before[index])) {
    return yield* dbError('copy legacy database', 'The legacy database changed during import. Close the old Pack Mate and try again.');
  }
});

const publishDatabase = Effect.fn('PackDb.publishDatabase')(function*(path: string, legacyPaths: readonly string[]) {
  const staging = yield* Effect.acquireRelease(
    io('create staging directory', () => mkdtemp(join(dirname(path), 'database-'))),
    directory => io('remove staging directory', () => rm(directory, { recursive: true, force: true })).pipe(Effect.orDie),
  );
  const target = join(staging, 'packmate.db');
  let imported = false;
  for (const source of legacyPaths) {
    if (!(yield* legacyStat(source))) continue;
    yield* copyLegacy(source, target);
    imported = true;
    break;
  }

  yield* Effect.scoped(Effect.gen(function*() {
    const db = yield* connect(pathToFileURL(target).href, imported);
    // Publishing one file must include every committed page.
    const check = yield* execute(db, 'PRAGMA quick_check');
    if (check.rows[0]?.[0] !== 'ok') return yield* dbError('publish database', 'Pack Mate database integrity check failed');
    if ((yield* execute(db, 'PRAGMA foreign_key_check')).rows.length) {
      return yield* dbError('publish database', 'Pack Mate database contains broken references');
    }
    if ((yield* execute(db, 'PRAGMA journal_mode = DELETE')).rows[0]?.[0] !== 'delete') {
      return yield* dbError('publish database', 'Could not finalize the Pack Mate database snapshot');
    }
  }));
  yield* io('publish database', () => link(target, path)).pipe(
    Effect.catchTag('PackDbError', error => hasCode(error, 'EEXIST') ? Effect.void : Effect.fail(error)),
  );
});

export const openDatabase = Effect.fn('PackDb.open')(function*(path: string | null, legacyPaths: readonly string[] = []) {
  if (path === null) return yield* connect('file::memory:');
  yield* io('create database directory', () => mkdir(dirname(path), { recursive: true }));
  if (!(yield* exists(path))) yield* Effect.uninterruptible(Effect.scoped(publishDatabase(path, legacyPaths)));

  const destination = yield* io('inspect destination', () => stat(path, { bigint: true }));
  for (const source of legacyPaths) {
    const legacy = yield* legacyStat(source, true);
    if (legacy?.ino === destination.ino && legacy.dev === destination.dev) {
      return yield* dbError('open database', 'Pack Mate needs a separate profile from the legacy database.');
    }
  }
  const db = yield* connect(pathToFileURL(path).href);
  yield* execute(db, 'PRAGMA journal_mode = WAL');
  return db;
});

export const databaseAccess = Effect.fn('PackDb.access')(function*(client: Client) {
  const lock = yield* Semaphore.make(1);
  return {
    execute: (sql: string, args?: InValue[]) => execute(client, sql, args),
    // The local client uses one connection. All store operations share this lock.
    serialized: <A, E, R>(effect: Effect.Effect<A, E, R>) => lock.withPermits(1)(Effect.uninterruptible(effect)),
    transaction: <A, E, R>(effect: Effect.Effect<A, E, R>) => lock.withPermits(1)(writeTransaction(client, effect)),
    seedItemTemplates: () => seedItemTemplates(client),
  };
});

export class PackDb extends Context.Service<PackDb, Effect.Success<ReturnType<typeof databaseAccess>>>()('PackDb') {
  static layer(path: string | null, legacyPaths: readonly string[] = []) {
    return Layer.effect(PackDb, openDatabase(path, legacyPaths).pipe(Effect.flatMap(databaseAccess)));
  }
}
