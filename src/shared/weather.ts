import { Effect, Schedule, Schema } from 'effect';
import { TimeoutError, WeatherError } from './errors';
import type { Location, WeatherForecast } from './model';

const Geocoding = Schema.Struct({
  results: Schema.optional(Schema.Array(Schema.Struct({
    name: Schema.String,
    latitude: Schema.Number,
    longitude: Schema.Number,
    admin1: Schema.optional(Schema.String),
    country: Schema.optional(Schema.String),
  }))),
});
const dailyNumbers = Schema.Array(Schema.NullOr(Schema.Number));
const Forecast = Schema.Struct({
  daily: Schema.Struct({
    time: Schema.Array(Schema.String),
    temperature_2m_max: dailyNumbers,
    temperature_2m_min: dailyNumbers,
    precipitation_probability_max: dailyNumbers,
    weather_code: dailyNumbers,
  }),
});

const weatherCodes: [number[], string, string][] = [
  [[0], 'Clear sky', 'sun'], [[1], 'Mainly clear', 'sun'], [[2], 'Partly cloudy', 'cloud-sun'],
  [[3], 'Overcast', 'cloud'], [[45, 48], 'Foggy', 'cloud-fog'], [[51, 53, 55], 'Drizzle', 'cloud-drizzle'],
  [[56, 57], 'Freezing drizzle', 'cloud-drizzle'], [[61, 63, 65], 'Rain', 'cloud-rain'],
  [[66, 67], 'Freezing rain', 'cloud-rain'], [[71, 73, 75], 'Snow', 'snowflake'],
  [[77], 'Snow grains', 'snowflake'], [[80, 81, 82], 'Rain showers', 'cloud-rain'],
  [[85, 86], 'Snow showers', 'snowflake'], [[95], 'Thunderstorm', 'cloud-lightning'],
  [[96, 99], 'Thunderstorm with hail', 'cloud-lightning'],
];

export function openMeteo(fetcher: typeof fetch = fetch) {
  const request = Effect.fn('OpenMeteo.request')((url: URL) => Effect.tryPromise({
    try: async (signal): Promise<unknown> => {
      const response = await fetcher(url, { signal });
      if (!response.ok) {
        const cause = await response.body?.cancel().catch((error: unknown) => error);
        throw new WeatherError({
          message: `Open-Meteo returned HTTP ${response.status}`,
          retryable: response.status === 429 || response.status >= 500, cause,
        });
      }
      return response.json().catch((cause: unknown) => {
        throw new WeatherError({ message: 'Open-Meteo returned invalid JSON.', retryable: false, cause });
      });
    },
    catch: cause => cause instanceof WeatherError ? cause
      : new WeatherError({ message: 'Could not reach Open-Meteo.', retryable: true, cause }),
  }));

  function read<S extends Schema.Constraint>(url: URL, schema: S) {
    return request(url).pipe(
      Effect.retry({ schedule: Schedule.exponential('250 millis'), times: 2, while: error => error.retryable }),
      Effect.timeoutOrElse({ duration: '10 seconds', orElse: () => Effect.fail(new TimeoutError({ message: 'Open-Meteo took too long to respond.' })) }),
      Effect.flatMap(Schema.decodeUnknownEffect(schema)),
      Effect.catchTag('SchemaError', cause => Effect.fail(new WeatherError({
        message: 'Open-Meteo returned an unexpected response.', retryable: false, cause,
      }))),
    );
  }

  return {
    search(query: string): Effect.Effect<Location[], WeatherError | TimeoutError> {
      if (query.trim().length < 2) return Effect.succeed([]);
      const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
      url.search = new URLSearchParams({ name: query.trim(), count: '5', language: 'en', format: 'json' }).toString();
      return read(url, Geocoding).pipe(
        Effect.map(data => (data.results ?? []).map(({ name, admin1, country, latitude, longitude }) => ({
          name, display_name: [name, admin1, country].filter(Boolean).join(', '), latitude, longitude,
        }))),
      );
    },
    forecast(location: Location, days = 7): Effect.Effect<WeatherForecast, WeatherError | TimeoutError> {
      const url = new URL('https://api.open-meteo.com/v1/forecast');
      url.search = new URLSearchParams({
        latitude: String(location.latitude), longitude: String(location.longitude), timezone: 'auto',
        forecast_days: String(Math.max(1, Math.min(16, Math.trunc(days)))),
        daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code',
      }).toString();
      return read(url, Forecast).pipe(
        Effect.map(({ daily }) => ({
          location_name: location.display_name,
          forecast: daily.time.map((date, i) => {
            const code = daily.weather_code[i];
            const weather = code == null ? undefined : weatherCodes.find(([codes]) => codes.includes(code));
            return {
              date, temp_high: daily.temperature_2m_max[i] ?? null,
              temp_low: daily.temperature_2m_min[i] ?? null,
              precipitation_chance: daily.precipitation_probability_max[i] ?? null,
              weather_description: weather?.[1] ?? 'Unavailable', weather_icon: weather?.[2] ?? 'cloud',
            };
          }),
        })),
      );
    },
  };
}
