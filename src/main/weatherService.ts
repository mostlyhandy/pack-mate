import { Cause, Context, Effect, Exit, Fiber, FiberHandle, Layer } from 'effect';
import { CancelledError } from '../shared/errors';
import type { Location } from '../shared/model';
import { openMeteo } from '../shared/weather';

function latest(handle: FiberHandle.FiberHandle) {
  return <A, E>(work: Effect.Effect<A, E>) => Effect.gen(function*() {
    const fiber = yield* FiberHandle.run(handle, work);
    const exit = yield* Fiber.await(fiber).pipe(Effect.onInterrupt(() => Fiber.interrupt(fiber)));
    if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) {
      return yield* new CancelledError({ message: 'Weather request replaced.' });
    }
    return yield* exit;
  });
}

const weatherOperations = Effect.fn('WeatherService.open')(function*(fetcher: typeof fetch) {
  const controller = yield* Effect.acquireRelease(Effect.sync(() => new AbortController()),
    controller => Effect.sync(() => controller.abort()));
  const weather = openMeteo((request, options) => fetcher(request, {
    ...options, signal: options?.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal,
  }));
  const search = latest(yield* FiberHandle.make());
  const preview = latest(yield* FiberHandle.make());
  const forecast = latest(yield* FiberHandle.make());
  return {
    searchLocations: (query: string) => search(weather.search(query)),
    forecast: (location: Location, days?: number, forPreview = false) =>
      (forPreview ? preview : forecast)(weather.forecast(location, days)),
  };
});

export class WeatherService extends Context.Service<WeatherService, Effect.Success<ReturnType<typeof weatherOperations>>>()('WeatherService') {
  static layer(fetcher: typeof fetch = fetch) {
    return Layer.effect(WeatherService, weatherOperations(fetcher));
  }
}
