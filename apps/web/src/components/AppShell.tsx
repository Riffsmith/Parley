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
import { CreateWorkspaceDialog } from "./CreateWorkspaceDialog.tsx";
import { WorkspaceNavigationList } from "./WorkspaceNavigationList.tsx";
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
  onPointerDown: PointerEventHandler<HTMLElement>;
}) {
  const { handleLogout, loggingOut, logoutError } = logout;
  return (
    <EditorDisclosure label="Account" onPointerDown={onPointerDown}>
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
  const { navigate } = useRouter();
  const { handleLogout, loggingOut, logoutError } = useLogout(onLogout);

  return (
    <div className="min-h-screen bg-surface-app">
      <header className="h-14 border-b border-border-subtle bg-surface-panel">
        <div className="flex h-full items-center justify-between gap-4 px-4 sm:px-6">
          <Link to="/workspaces" className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-control bg-accent-soft text-accent">
              <Network className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="text-section font-semibold tracking-tight text-text-primary">
              Parley
            </span>
          </Link>

          <div className="flex items-center gap-3 sm:gap-4">
            <div className="text-right">
              <p className="text-body font-medium text-text-primary">
                {user.displayName}
              </p>
              <p className="hidden text-helper text-text-secondary sm:block">
                {user.email}
              </p>
            </div>
            <LogoutButton onClick={handleLogout} pending={loggingOut} />
          </div>
        </div>
      </header>

      {logoutError ? (
        <div className="border-b border-border-subtle bg-surface-panel px-4 py-3 sm:px-6">
          <div className="mx-auto max-w-[1120px]">
            <FormAlert
              message={logoutError}
              retryAction={() => void handleLogout()}
            />
          </div>
        </div>
      ) : null}

      <div className="flex flex-col lg:grid lg:min-h-[calc(100vh-56px)] lg:grid-cols-[224px_minmax(0,1fr)]">
        <aside className="border-b border-border-subtle bg-surface-panel lg:w-56 lg:border-b-0 lg:border-r">
          <div className="p-4 lg:px-3 lg:py-5">
            <div className="flex items-center justify-between gap-3 px-1 lg:block">
              <div>
                <p className="text-body font-semibold text-text-primary">
                  Workspaces
                </p>
                <p className="mt-0.5 text-helper text-text-secondary">
                  Technical review spaces
                </p>
              </div>
            </div>

            <WorkspaceNavigationList />

            <div className="mt-4 px-1">
              <CreateWorkspaceDialog
                variant="secondary"
                onCreated={(workspace) =>
                  navigate(`/workspaces/${workspace.id}`)
                }
              />
            </div>
          </div>
        </aside>

        <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 sm:py-8">
          <div className="mx-auto w-full max-w-[960px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
