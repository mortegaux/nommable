/**
 * Shared error-narrowing helpers for AI providers.
 *
 * Provider SDKs and axios throw heterogeneous errors: HTTP errors carry
 * `response` (status + data), plain Errors carry `message`, and anything
 * can be thrown from a badly-behaved adapter. These helpers narrow
 * `unknown` catch values to readable messages/statuses without `any`.
 * Extracted from ai.service.ts (issue #149 burn-down) so providers can
 * reuse them without importing the service (which would be circular).
 */

/**
 * Shape of the error objects thrown by AI provider SDKs / axios (HTTP errors
 * carry `response.data`, plain Errors carry `message`). Used to narrow
 * `unknown` catch values without `any`.
 */
export interface ProviderErrorShape {
  response?: {
    status?: unknown;
    data?: {
      error?: { message?: unknown };
      message?: unknown;
    };
  };
  message?: unknown;
}

/** Best-effort human-readable message from an unknown thrown value. */
export function errMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  const shaped = e as ProviderErrorShape | null | undefined;
  const candidates = [
    shaped?.response?.data?.error?.message,
    shaped?.response?.data?.message,
    shaped?.message,
  ];
  const found = candidates.find((c): c is string => typeof c === 'string' && c.length > 0);
  return typeof found === 'string' ? found : '';
}

/** HTTP status of an axios-style error, if any. */
export function httpStatus(e: unknown): number | undefined {
  const shaped = e as ProviderErrorShape | null | undefined;
  const status = shaped?.response?.status;
  return typeof status === 'number' ? status : undefined;
}
