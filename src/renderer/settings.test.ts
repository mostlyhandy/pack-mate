import { Effect } from 'effect';
import { expect, it } from 'vitest';
import { loadSettings, SettingsStore } from './settings';

function memoryStorage(entries: Record<string, string>): Storage {
  const data = new Map(Object.entries(entries));
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: key => data.get(key) ?? null,
    key: index => [...data.keys()][index] ?? null,
    removeItem: key => { data.delete(key); },
    setItem: (key, value) => { data.set(key, value); },
  };
}

it('validates each preference independently and reads the previous temperature key', async () => {
  const storage = memoryStorage({
    theme: 'invalid', tempUnit: 'celsius', sidebar: 'collapsed', 'packmate-rules-view': 'advanced',
  });
  const program = Effect.gen(function*() {
    const settings = yield* SettingsStore;
    expect(yield* settings.load('dark')).toEqual({ theme: 'dark', temperatureUnit: 'celsius', sidebar: 'collapsed' });
    expect(yield* settings.loadRulesView()).toBe('advanced');
    yield* settings.write('temperatureUnit', 'fahrenheit');
    expect(yield* settings.load('light')).toEqual({ theme: 'light', temperatureUnit: 'fahrenheit', sidebar: 'collapsed' });
  });
  await Effect.runPromise(program.pipe(Effect.provide(SettingsStore.layer(storage))));
});

it('returns a typed error when browser storage is unavailable', async () => {
  const storage = memoryStorage({});
  storage.getItem = () => { throw new DOMException('Access denied', 'SecurityError'); };
  const program = SettingsStore.use(settings => settings.load('dark')).pipe(Effect.provide(SettingsStore.layer(storage)));
  expect(await Effect.runPromise(Effect.flip(program))).toMatchObject({ _tag: 'ValidationError' });
});

it('reports a denied localStorage getter to the renderer through its promise', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('Access denied'); } });
  try {
    await expect(loadSettings('dark')).rejects.toThrow('Pack Mate could not access your preferences.');
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
