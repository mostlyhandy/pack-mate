import { Data } from 'effect';

type Details = { readonly message: string; readonly cause?: unknown };

export class PackDbError extends Data.TaggedError('PackDbError')<Details & { readonly operation: string }> {}
export class WeatherError extends Data.TaggedError('WeatherError')<Details & { readonly retryable: boolean }> {}
export class TemplateError extends Data.TaggedError('TemplateError')<Details> {}
export class ImportExportError extends Data.TaggedError('ImportExportError')<Details> {}
export class ValidationError extends Data.TaggedError('ValidationError')<Details> {}
export class IpcContractError extends Data.TaggedError('IpcContractError')<Details> {}
export class TimeoutError extends Data.TaggedError('TimeoutError')<Details> {}
export class CancelledError extends Data.TaggedError('CancelledError')<Details> {}

export const errorMessage = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
