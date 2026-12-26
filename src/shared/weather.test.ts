import { Effect, Fiber } from 'effect';
import { TestClock } from 'effect/testing';
import { expect, it, vi } from 'vitest';
import { openMeteo } from './weather';
import { forecastForDates, suggestedClimate } from './climate';

const place = { name: 'Montréal', display_name: 'Montréal, Quebec, Canada', latitude: 45.5, longitude: -73.56 };
const json = (data: unknown) => new Response(JSON.stringify(data));

it('normalizes geocoding, encodes the query and skips short searches', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json({
    results: [{ name: place.name, latitude: place.latitude, longitude: place.longitude, admin1: 'Quebec', country: 'Canada' }],
  }));
  const weather = openMeteo(fetcher);
  expect(await Effect.runPromise(weather.search(' M '))).toEqual([]);
  expect(fetcher).not.toHaveBeenCalled();
  expect(await Effect.runPromise(weather.search(' Montréal & '))).toEqual([place]);
  const url = fetcher.mock.calls[0]?.[0] as URL;
  expect(url.hostname).toBe('geocoding-api.open-meteo.com');
  expect(url.searchParams.get('name')).toBe('Montréal &');
  expect(url.searchParams.get('count')).toBe('5');
});

it('maps weather codes and missing values and clamps the forecast window', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json({ daily: {
    time: ['2026-12-03', '2026-12-04'], temperature_2m_max: [8, null], temperature_2m_min: [0, null],
    precipitation_probability_max: [72, null], weather_code: [73, null],
  } }));
  const result = await Effect.runPromise(openMeteo(fetcher).forecast(place, 30));
  expect(result.forecast).toEqual([
    { date: '2026-12-03', temp_high: 8, temp_low: 0, precipitation_chance: 72, weather_description: 'Snow', weather_icon: 'snowflake' },
    { date: '2026-12-04', temp_high: null, temp_low: null, precipitation_chance: null, weather_description: 'Unavailable', weather_icon: 'cloud' },
  ]);
  expect(suggestedClimate(result)).toBe('cold');
  const secondDay = forecastForDates(result, { start_date: '2026-12-04', end_date: '2026-12-05' });
  expect(secondDay.forecast).toEqual([result.forecast[1]]);
  expect(suggestedClimate(secondDay)).toBeNull();
  expect(forecastForDates(result, { start_date: '2026-12-05', end_date: null }).forecast).toEqual([]);
  const url = fetcher.mock.calls[0]?.[0] as URL;
  expect(url.hostname).toBe('api.open-meteo.com');
  expect(url.searchParams.get('forecast_days')).toBe('16');
  expect(url.searchParams.get('timezone')).toBe('auto');
  expect(url.searchParams.get('longitude')).toBe('-73.56');
});

it('handles an empty search, HTTP failure and invalid forecast payload', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(json({}))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(json({ daily: { time: 'tomorrow' } }));
  const weather = openMeteo(fetcher);
  const program = Effect.gen(function*() {
    expect(yield* weather.search('London')).toEqual([]);
    const failing = yield* Effect.flip(weather.search('London')).pipe(Effect.forkChild({ startImmediately: true }));
    yield* TestClock.adjust('250 millis');
    yield* TestClock.adjust('500 millis');
    expect((yield* Fiber.join(failing)).message).toContain('HTTP 503');
    expect(yield* Effect.flip(weather.forecast(place))).toMatchObject({ _tag: 'WeatherError', retryable: false });
  });
  await Effect.runPromise(program.pipe(Effect.provide(TestClock.layer())));
});

it('retries transient failures with exponential delays on the test clock', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockRejectedValueOnce(new TypeError('connection reset'))
    .mockResolvedValueOnce(json({}));
  const program = Effect.gen(function*() {
    const fiber = yield* openMeteo(fetcher).search('Paris').pipe(Effect.forkChild({ startImmediately: true }));
    yield* TestClock.adjust('249 millis');
    expect(fetcher).toHaveBeenCalledTimes(1);
    yield* TestClock.adjust('1 millis');
    expect(fetcher).toHaveBeenCalledTimes(2);
    yield* TestClock.adjust('499 millis');
    expect(fetcher).toHaveBeenCalledTimes(2);
    yield* TestClock.adjust('1 millis');
    expect(yield* Fiber.join(fiber)).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  await Effect.runPromise(program.pipe(Effect.provide(TestClock.layer())));
});

it('times out and aborts a pending fetch at the request deadline', async () => {
  let signal: AbortSignal | null | undefined;
  const fetcher = vi.fn<typeof fetch>().mockImplementation((_url, options) => {
    signal = options?.signal;
    return new Promise(() => undefined);
  });
  const program = Effect.gen(function*() {
    const fiber = yield* Effect.result(openMeteo(fetcher).forecast(place)).pipe(Effect.forkChild({ startImmediately: true }));
    yield* TestClock.adjust('10 seconds');
    const result = yield* Fiber.join(fiber);
    expect(result).toMatchObject({ _tag: 'Failure', failure: { _tag: 'TimeoutError' } });
    expect(signal?.aborted).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  await Effect.runPromise(program.pipe(Effect.provide(TestClock.layer())));
});

it('reports a bad response as a non-retryable typed error', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json({ results: 1 }));
  const error = await Effect.runPromise(Effect.flip(openMeteo(fetcher).search('Paris')));
  expect(error).toMatchObject({ _tag: 'WeatherError', retryable: false });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
