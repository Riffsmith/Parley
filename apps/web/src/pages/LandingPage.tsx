import { useRef, useState } from "react";
import { LogOut, Network } from "lucide-react";
import type { AuthUser } from "@parley/shared";
import type { AuthActionResult } from "../auth/AuthContext.tsx";
import { FormAlert } from "../components/FormAlert.tsx";
import { Spinner } from "../components/Spinner.tsx";

export function LandingPage({
  user,
  onLogout,
}: {
  user: AuthUser;
  onLogout: () => Promise<AuthActionResult>;
}) {
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const pendingRef = useRef(false);

  async function handleLogout() {
    if (pendingRef.current) {
      return;
    }
    pendingRef.current = true;
    setLoggingOut(true);
    setLogoutError(null);
    try {
      const result = await onLogout();
      if (!result.ok) {
        setLogoutError(result.error.message);
      }
    } finally {
      pendingRef.current = false;
      setLoggingOut(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-surface-app">
      <header className="border-b border-border-subtle bg-surface-panel">
        <div className="mx-auto flex h-14 max-w-[1120px] items-center justify-between gap-4 px-6">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-control bg-accent-soft text-accent">
              <Network className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="text-section font-semibold tracking-tight text-text-primary">
              Parley
            </span>
          </div>
          <div className="flex items-center gap-4">
            <div className="text-right">
              <p className="text-body font-medium text-text-primary">
                {user.displayName}
              </p>
              <p className="text-helper text-text-secondary">{user.email}</p>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              disabled={loggingOut}
              className="parley-button parley-button--secondary parley-button--auto"
            >
              {loggingOut ? (
                <Spinner />
              ) : (
                <LogOut className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Log out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1120px] flex-1 flex-col px-6 py-8">
        {logoutError ? (
          <FormAlert
            message={logoutError}
            retryAction={() => void handleLogout()}
          />
        ) : null}

        <section className="max-w-[640px]">
          <h1 className="text-page text-text-primary">
            Welcome, {user.displayName}
          </h1>
          <p className="mt-2 text-body text-text-secondary">
            You are signed in to Parley. Workspaces and diagrams arrive in the
            next session.
          </p>
        </section>

        <section
          aria-label="Authenticated session"
          className="mt-6 max-w-[640px] rounded-panel border border-border-subtle bg-surface-panel p-6"
        >
          <h2 className="text-section text-text-primary">
            Authenticated session
          </h2>
          <dl className="mt-4 grid grid-cols-[140px_1fr] gap-x-4 gap-y-3 text-body">
            <dt className="text-text-secondary">Name</dt>
            <dd className="text-text-primary">{user.displayName}</dd>
            <dt className="text-text-secondary">Email</dt>
            <dd className="break-all text-text-primary">{user.email}</dd>
            <dt className="text-text-secondary">User ID</dt>
            <dd className="break-all font-mono text-helper text-text-secondary">
              {user.id}
            </dd>
          </dl>
        </section>
      </main>
    </div>
  );
}
