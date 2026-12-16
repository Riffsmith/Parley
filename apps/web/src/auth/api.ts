import type {
  AuthSessionResponse,
  AuthUser,
  LoginRequest,
  RegisterRequest,
} from "@parley/shared";
import { apiRequest, type ApiResult } from "../api/client.ts";

export type { ApiError, ApiResult } from "../api/client.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseAuthUser(value: unknown): AuthUser {
  if (!isRecord(value)) {
    throw new Error("Invalid authentication response");
  }
  if (
    typeof value.id !== "string" ||
    typeof value.email !== "string" ||
    typeof value.displayName !== "string" ||
    typeof value.createdAt !== "string" ||
    Number.isNaN(Date.parse(value.createdAt))
  ) {
    throw new Error("Invalid authentication response");
  }
  return {
    id: value.id,
    email: value.email,
    displayName: value.displayName,
    createdAt: value.createdAt,
  };
}

function parseAuthSessionResponse(value: unknown): AuthSessionResponse {
  if (!isRecord(value)) {
    throw new Error("Invalid authentication response");
  }
  return { user: parseAuthUser(value.user) };
}

function postJson<T>(
  path: string,
  payload: unknown,
  parse: (value: unknown) => T,
  expectedStatus: number,
): Promise<ApiResult<T>> {
  return apiRequest<T>(
    path,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(payload),
    },
    parse,
    { expectedStatus },
  );
}

export function fetchSession(): Promise<ApiResult<AuthSessionResponse>> {
  return apiRequest<AuthSessionResponse>(
    "/api/auth/session",
    {
      method: "GET",
      headers: { accept: "application/json" },
    },
    parseAuthSessionResponse,
    { expectedStatus: 200 },
  );
}

export function loginRequest(
  input: LoginRequest,
): Promise<ApiResult<AuthSessionResponse>> {
  return postJson("/api/auth/login", input, parseAuthSessionResponse, 200);
}

export function registerRequest(
  input: RegisterRequest,
): Promise<ApiResult<AuthSessionResponse>> {
  return postJson("/api/auth/register", input, parseAuthSessionResponse, 201);
}

export function logoutRequest(): Promise<ApiResult<void>> {
  return apiRequest<void>(
    "/api/auth/logout",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({}),
    },
    () => undefined,
    { expectedStatus: 204 },
  );
}
