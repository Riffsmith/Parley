import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { AuthUser, LoginRequest, RegisterRequest } from "@parley/shared";
import {
  fetchSession,
  loginRequest,
  logoutRequest,
  registerRequest,
  type ApiError,
} from "./api.ts";

export type AuthStatus = "loading" | "authenticated" | "anonymous";

export type AuthActionResult = { ok: true } | { ok: false; error: ApiError };

type AuthContextValue = {
  status: AuthStatus;
  user: AuthUser | null;
  sessionError: string | null;
  login: (input: LoginRequest) => Promise<AuthActionResult>;
  register: (input: RegisterRequest) => Promise<AuthActionResult>;
  logout: () => Promise<AuthActionResult>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Single client-side source of authentication state. Every transition is driven
 * by the backend response (session lookup, login, registration, logout) and no
 * token is ever written to localStorage or sessionStorage.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchSession().then((result) => {
      if (cancelled) {
        return;
      }
      if (result.ok) {
        setUser(result.data.user);
        setStatus("authenticated");
        setSessionError(null);
      } else {
        setUser(null);
        setStatus("anonymous");
        setSessionError(
          result.error.status === 401 ? null : result.error.message,
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const applySession = useCallback((nextUser: AuthUser) => {
    setUser(nextUser);
    setStatus("authenticated");
    setSessionError(null);
  }, []);

  const login = useCallback(
    async (input: LoginRequest): Promise<AuthActionResult> => {
      const result = await loginRequest(input);
      if (!result.ok) {
        return { ok: false, error: result.error };
      }
      applySession(result.data.user);
      return { ok: true };
    },
    [applySession],
  );

  const register = useCallback(
    async (input: RegisterRequest): Promise<AuthActionResult> => {
      const result = await registerRequest(input);
      if (!result.ok) {
        return { ok: false, error: result.error };
      }
      applySession(result.data.user);
      return { ok: true };
    },
    [applySession],
  );

  const logout = useCallback(async (): Promise<AuthActionResult> => {
    const result = await logoutRequest();
    if (!result.ok && result.error.status !== 401) {
      return { ok: false, error: result.error };
    }
    // Only clear local protected state after the server confirms invalidation.
    setUser(null);
    setStatus("anonymous");
    setSessionError(null);
    return { ok: true };
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ status, user, sessionError, login, register, logout }),
    [status, user, sessionError, login, register, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
