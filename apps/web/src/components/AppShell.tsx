import {
  useRef,
  useState,
  type PointerEventHandler,
  type ReactNode,
} from "react";
import { LogOut, Network } from "lucide-react";
import type { AuthUser } from "@parley/shared";
import type { AuthActionResult } from "../auth/AuthContext.tsx";
import { FormAlert } from "./FormAlert.tsx";
import { Spinner } from "./Spinner.tsx";
import { EditorDisclosure } from "./EditorDisclosure.tsx";
import { Link, useRouter } from "../router.tsx";

export function useLogout(onLogout: () => Promise<AuthActionResult>) {
  const { navigate } = useRouter();
  const pendingRef = useRef(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);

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
        return;
      }
      navigate("/login", { replace: true });
    } finally {
      pendingRef.current = false;
      setLoggingOut(false);
    }
  }

  return { handleLogout, loggingOut, logoutError };
}

function LogoutButton({
  onClick,
  pending,
}: {
  onClick: () => Promise<void>;
  pending: boolean;
}) {
  return (
    <button
      type="button"
      onClick={() => void onClick()}
      disabled={pending}
      className="parley-button parley-button--secondary parley-button--auto"
    >
      {pending ? (
        <Spinner />
      ) : (
        <LogOut className="h-4 w-4" aria-hidden="true" />
      )}
      <span>Log out</span>
    </button>
  );
}

export function EditorAccount({
  user,
  logout,
  onPointerDown,
}: {
  user: AuthUser;
  logout: ReturnType<typeof useLogout>;
  onPointerDown?: PointerEventHandler<HTMLElement>;
}) {
  const { handleLogout, loggingOut, logoutError } = logout;
  return (
    <EditorDisclosure
      label="Account"
      {...(onPointerDown ? { onPointerDown } : {})}
    >
      <p className="break-words font-medium">{user.displayName}</p>
      <p className="mb-2 break-all text-helper text-text-secondary">
        {user.email}
      </p>
      <LogoutButton onClick={handleLogout} pending={loggingOut} />
      {logoutError ? (
        <div className="mt-2">
          <FormAlert
            message={logoutError}
            retryAction={() => void handleLogout()}
          />
        </div>
      ) : null}
    </EditorDisclosure>
  );
}

export function AppShell({
  user,
  onLogout,
  children,
}: {
  user: AuthUser;
  onLogout: () => Promise<AuthActionResult>;
  children: ReactNode;
}) {
  const { route } = useRouter();
  const logout = useLogout(onLogout);
  const isIndex = route.kind === "workspaces";

  return (
    <div className="min-h-screen bg-surface-app">
      <header className="relative z-20 h-14 border-b border-border-subtle bg-surface-panel">
        <div className="flex h-full items-center justify-between gap-4 px-4 sm:px-6">
          <Link to="/workspaces" className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-control bg-accent-soft text-accent">
              <Network className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="text-section font-semibold tracking-tight text-text-primary">
              Parley
            </span>
          </Link>

          <div className="relative">
            <EditorAccount user={user} logout={logout} />
          </div>
        </div>
      </header>

      <div className="lg:grid lg:min-h-[calc(100vh-56px)] lg:grid-cols-[160px_minmax(0,1fr)]">
        <nav
          aria-label="Workspace navigation"
          className="border-b border-border-subtle bg-surface-panel px-4 py-2 lg:border-b-0 lg:border-r lg:px-3 lg:py-5"
        >
          <Link
            to="/workspaces"
            aria-current={isIndex ? "page" : undefined}
            className={`inline-flex min-h-11 items-center rounded-control px-3 text-body lg:flex lg:w-full ${
              isIndex
                ? "bg-accent-soft font-medium text-accent"
                : "text-text-secondary hover:bg-surface-muted hover:text-text-primary"
            }`}
          >
            All workspaces
          </Link>
        </nav>

        <main className="min-w-0 flex-1 px-5 py-6 sm:px-8 sm:py-8">
          <div className="w-full max-w-[1040px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
