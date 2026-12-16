import { useRef, useState, type ReactNode } from "react";
import { LogOut, Network } from "lucide-react";
import type { AuthUser } from "@parley/shared";
import type { AuthActionResult } from "../auth/AuthContext.tsx";
import { FormAlert } from "./FormAlert.tsx";
import { Spinner } from "./Spinner.tsx";
import { CreateWorkspaceDialog } from "./CreateWorkspaceDialog.tsx";
import { Link, useRouter } from "../router.tsx";
import { useWorkspaces } from "../workspaces/WorkspaceContext.tsx";

export function AppShell({
  user,
  onLogout,
  children,
  wide = false,
}: {
  user: AuthUser;
  onLogout: () => Promise<AuthActionResult>;
  children: ReactNode;
  /** The diagram editor uses the full content column; other pages keep the
   * dashboard reading width. */
  wide?: boolean;
}) {
  const { route, navigate } = useRouter();
  const { workspaces, status } = useWorkspaces();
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

      <div
        className={`flex flex-col lg:grid lg:grid-cols-[224px_minmax(0,1fr)] ${
          wide ? "lg:h-[calc(100vh-56px)]" : "lg:min-h-[calc(100vh-56px)]"
        }`}
      >
        <aside
          className={`border-b border-border-subtle bg-surface-panel lg:w-56 lg:border-b-0 lg:border-r ${
            wide ? "lg:min-h-0 lg:overflow-y-auto" : ""
          }`}
        >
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

            <nav className="mt-4" aria-label="Workspace shortcuts">
              <Link
                to="/workspaces"
                aria-current={route.kind === "workspaces" ? "page" : undefined}
                className={`block rounded-control px-3 py-2 text-body ${
                  route.kind === "workspaces"
                    ? "bg-accent-soft font-medium text-accent"
                    : "text-text-secondary hover:bg-surface-muted hover:text-text-primary"
                }`}
              >
                All workspaces
              </Link>

              {status === "loading" ? (
                <p className="px-3 py-2 text-helper text-text-secondary">
                  Loading shortcuts…
                </p>
              ) : null}

              <ul className="mt-1 space-y-0.5">
                {workspaces.map((workspace) => {
                  // Highlight the workspace on its detail and diagram routes.
                  const isCurrent =
                    route.kind === "workspace" || route.kind === "diagram"
                      ? route.workspaceId === workspace.id
                      : false;
                  return (
                    <li key={workspace.id}>
                      <Link
                        to={`/workspaces/${workspace.id}`}
                        aria-current={isCurrent ? "page" : undefined}
                        className={`block truncate rounded-control px-3 py-2 text-body ${
                          isCurrent
                            ? "bg-accent-soft font-medium text-accent"
                            : "text-text-secondary hover:bg-surface-muted hover:text-text-primary"
                        }`}
                      >
                        {workspace.name}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>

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

        <main
          className={
            wide
              ? "flex min-w-0 flex-1 flex-col px-4 py-4 sm:px-6 sm:py-5 lg:min-h-0"
              : "min-w-0 flex-1 px-4 py-6 sm:px-8 sm:py-8"
          }
        >
          <div
            className={
              wide
                ? "flex min-w-0 flex-1 flex-col lg:min-h-0"
                : "mx-auto w-full max-w-[960px]"
            }
          >
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
