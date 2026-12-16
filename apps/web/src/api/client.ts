import type { ApiErrorBody } from "@parley/shared";

export type ApiError = {
  status: number;
  code: string;
  message: string;
  fieldErrors?: Record<string, string>;
};

export type ApiResult<T> =
  { ok: true; data: T } | { ok: false; error: ApiError };

const NETWORK_ERROR_MESSAGE =
  "Unable to reach the server. Check that the API is running and try again.";
const FALLBACK_ERROR_MESSAGE = "Something went wrong. Please try again.";
const INVALID_RESPONSE_MESSAGE = "The server returned an unexpected response.";
const ABORTED_REQUEST_MESSAGE = "The request was cancelled.";

function isApiErrorBody(value: unknown): value is ApiErrorBody {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as { error?: unknown };
  if (typeof candidate.error !== "object" || candidate.error === null) {
    return false;
  }
  const error = candidate.error as {
    code?: unknown;
    message?: unknown;
    fieldErrors?: unknown;
  };
  if (typeof error.code !== "string" || typeof error.message !== "string") {
    return false;
  }
  if (
    error.fieldErrors !== undefined &&
    (typeof error.fieldErrors !== "object" || error.fieldErrors === null)
  ) {
    return false;
  }
  return true;
}

async function parseError(response: Response): Promise<ApiError> {
  try {
    const body: unknown = await response.json();
    if (isApiErrorBody(body)) {
      const fieldErrors: Record<string, string> = {};
      for (const [key, value] of Object.entries(body.error.fieldErrors ?? {})) {
        if (typeof value === "string") {
          fieldErrors[key] = value;
        }
      }
      const error: ApiError = {
        status: response.status,
        code: body.error.code,
        message: body.error.message,
      };
      if (Object.keys(fieldErrors).length > 0) {
        error.fieldErrors = fieldErrors;
      }
      return error;
    }
  } catch {
    // Fall through to the generic message when the body is not JSON.
  }
  return {
    status: response.status,
    code: "REQUEST_FAILED",
    message:
      response.status >= 500
        ? FALLBACK_ERROR_MESSAGE
        : "The request could not be completed.",
  };
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "AbortError"
  );
}

function invalidResponse(status: number): ApiResult<never> {
  return {
    ok: false,
    error: {
      status,
      code: "INVALID_RESPONSE",
      message: INVALID_RESPONSE_MESSAGE,
    },
  };
}

/**
 * Shared browser API boundary. Callers supply a parser that narrows the
 * response body from unknown; malformed successful responses never reach UI
 * state as trusted data.
 */
export async function apiRequest<T>(
  path: string,
  init: RequestInit,
  parse: (value: unknown) => T,
  options?: { expectedStatus?: number },
): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(path, { ...init, credentials: "same-origin" });
  } catch (error) {
    if (isAbortError(error) || init.signal?.aborted) {
      return {
        ok: false,
        error: {
          status: 0,
          code: "REQUEST_ABORTED",
          message: ABORTED_REQUEST_MESSAGE,
        },
      };
    }
    return {
      ok: false,
      error: {
        status: 0,
        code: "NETWORK_ERROR",
        message: NETWORK_ERROR_MESSAGE,
      },
    };
  }

  if (!response.ok) {
    return { ok: false, error: await parseError(response) };
  }

  if (
    options?.expectedStatus !== undefined &&
    response.status !== options.expectedStatus
  ) {
    return invalidResponse(response.status);
  }

  let body: unknown;
  if (response.status === 204) {
    body = undefined;
  } else {
    try {
      body = await response.json();
    } catch {
      return invalidResponse(response.status);
    }
  }

  try {
    return { ok: true, data: parse(body) };
  } catch {
    return invalidResponse(response.status);
  }
}
