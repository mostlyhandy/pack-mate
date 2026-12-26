import { Context, Effect, Layer, Schema } from 'effect';
import { ValidationError } from '../shared/errors';

const settingsSchemas = {
  theme: Schema.Literals(['light', 'dark']),
  temperatureUnit: Schema.Literals(['celsius', 'fahrenheit']),
  sidebar: Schema.Literals(['collapsed', 'expanded']),
  'packmate-rules-view': Schema.Literals(['simple', 'advanced']),
};

type Settings = { [K in keyof typeof settingsSchemas]: (typeof settingsSchemas)[K]['Type'] };

function storageAccess<T>(run: () => T) {
  return Effect.try({
    try: run, catch: cause => new ValidationError({ message: 'Pack Mate could not access your preferences.', cause }),
  });
}

function settingsOperations(storage: Storage) {
  function read<S extends Schema.Constraint>(key: string, schema: S, legacyKey?: string) {
    return storageAccess(() => storage.getItem(key) ?? (legacyKey ? storage.getItem(legacyKey) : null)).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(schema)),
      Effect.catchTag('SchemaError', () => Effect.succeed(null)),
    );
  }

  return {
    load: (defaultTheme: Settings['theme']) => Effect.gen(function*() {
      const theme = yield* read('theme', settingsSchemas.theme);
      const temperatureUnit = yield* read('temperatureUnit', settingsSchemas.temperatureUnit, 'tempUnit');
      const sidebar = yield* read('sidebar', settingsSchemas.sidebar);
      return { theme: theme ?? defaultTheme, temperatureUnit: temperatureUnit ?? 'fahrenheit', sidebar: sidebar ?? 'expanded' } satisfies Omit<Settings, 'packmate-rules-view'>;
    }),
    loadRulesView: () => read('packmate-rules-view', settingsSchemas['packmate-rules-view']),
    write: <K extends keyof Settings>(key: K, value: Settings[K]) =>
      Schema.decodeUnknownEffect(settingsSchemas[key])(value).pipe(
        Effect.flatMap(decoded => storageAccess(() => storage.setItem(key, decoded))),
      ),
  };
}

export class SettingsStore extends Context.Service<SettingsStore, ReturnType<typeof settingsOperations>>()('SettingsStore') {
  static layer(storage?: Storage) {
    return Layer.effect(SettingsStore, storageAccess(() => settingsOperations(storage ?? localStorage)));
  }
}

function runSettings<A, E>(effect: Effect.Effect<A, E, SettingsStore>) {
  return Effect.runPromise(effect.pipe(Effect.provide(SettingsStore.layer())));
}

export const loadSettings = (defaultTheme: Settings['theme']) => runSettings(SettingsStore.use(store => store.load(defaultTheme)));
export const saveSetting = <K extends keyof Settings>(key: K, value: Settings[K]) => runSettings(SettingsStore.use(store => store.write(key, value)));

export const loadRulesView = () => runSettings(SettingsStore.use(store => store.loadRulesView()));
