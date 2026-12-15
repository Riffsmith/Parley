import type {
  ApiErrorBody,
  AuthSessionResponse,
  LoginRequest,
  RegisterRequest,
} from "@parley/shared";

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

async function request<T>(
  path: string,
  init: RequestInit,
): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(path, { credentials: "same-origin", ...init });
  } catch {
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
  if (response.status === 204) {
    return { ok: true, data: undefined as T };
  }
  try {
    const data = (await response.json()) as T;
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      error: {
        status: response.status,
        code: "INVALID_RESPONSE",
        message: "The server returned an unexpected response.",
      },
    };
  }
}

function postJson<T>(path: string, payload: unknown): Promise<ApiResult<T>> {
  return request<T>(path, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(payload),
  });
}

export function fetchSession(): Promise<ApiResult<AuthSessionResponse>> {
  return request<AuthSessionResponse>("/api/auth/session", {
    method: "GET",
    headers: { accept: "application/json" },
  });
}

export function loginRequest(
  input: LoginRequest,
): Promise<ApiResult<AuthSessionResponse>> {
  return postJson<AuthSessionResponse>("/api/auth/login", input);
}

export function registerRequest(
  input: RegisterRequest,
): Promise<ApiResult<AuthSessionResponse>> {
  return postJson<AuthSessionResponse>("/api/auth/register", input);
}

export function logoutRequest(): Promise<ApiResult<void>> {
  return postJson<void>("/api/auth/logout", {});
}
