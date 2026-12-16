import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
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
export type SessionEndReason = "expired" | "logged-out" | null;

export type AuthActionResult = { ok: true } | { ok: false; error: ApiError };

type AuthContextValue = {
  status: AuthStatus;
  user: AuthUser | null;
  sessionError: string | null;
  sessionEndReason: SessionEndReason;
  login: (input: LoginRequest) => Promise<AuthActionResult>;
  register: (input: RegisterRequest) => Promise<AuthActionResult>;
  logout: () => Promise<AuthActionResult>;
  expireSession: (expectedUserId: string) => void;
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
  const [sessionEndReason, setSessionEndReason] =
    useState<SessionEndReason>(null);
  const userRef = useRef<AuthUser | null>(null);

  const updateUser = useCallback((nextUser: AuthUser | null) => {
    userRef.current = nextUser;
    setUser(nextUser);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchSession().then((result) => {
      if (cancelled) {
        return;
      }
      if (result.ok) {
        updateUser(result.data.user);
        setStatus("authenticated");
        setSessionError(null);
        setSessionEndReason(null);
      } else {
        updateUser(null);
        setStatus("anonymous");
        setSessionError(
          result.error.status === 401 ? null : result.error.message,
        );
        setSessionEndReason(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [updateUser]);

  const applySession = useCallback(
    (nextUser: AuthUser) => {
      updateUser(nextUser);
      setStatus("authenticated");
      setSessionError(null);
      setSessionEndReason(null);
    },
    [updateUser],
  );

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
    updateUser(null);
    setStatus("anonymous");
    setSessionError(null);
    setSessionEndReason("logged-out");
    return { ok: true };
  }, [updateUser]);

  const expireSession = useCallback(
    (expectedUserId: string) => {
      // A late response from an earlier account must never clear a newer
      // account's session. Workspace request generations additionally prevent
      // an earlier request for the same account from reaching this boundary.
      if (userRef.current?.id !== expectedUserId) {
        return;
      }
      updateUser(null);
      setStatus("anonymous");
      setSessionError("Your session has expired. Sign in to continue.");
      setSessionEndReason("expired");
    },
    [updateUser],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      sessionError,
      sessionEndReason,
      login,
      register,
      logout,
      expireSession,
    }),
    [
      status,
      user,
      sessionError,
      sessionEndReason,
      login,
      register,
      logout,
      expireSession,
    ],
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
