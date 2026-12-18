import { Link, useRouter } from "../router.tsx";
import { useWorkspaces } from "../workspaces/WorkspaceContext.tsx";

export type WorkspaceNavigationVariant = "rail" | "overlay";

/**
 * The workspace shortcuts shared by the dashboard rail and the editor's
 * on-demand navigation. The overlay variant lets long names wrap inside the
 * bounded panel; the rail keeps its established single-line truncation.
 */
export function WorkspaceNavigationList({
  variant = "rail",
  currentWorkspaceId = null,
}: {
  variant?: WorkspaceNavigationVariant;
  currentWorkspaceId?: string | null;
}) {
  const { route } = useRouter();
  const { workspaces, status } = useWorkspaces();
  const activeWorkspaceId =
    currentWorkspaceId ??
    (route.kind === "workspace" || route.kind === "diagram"
      ? route.workspaceId
      : null);
  const nameClass =
    variant === "overlay" ? "line-clamp-2 break-words" : "block truncate";

  return (
    <nav
      className={variant === "overlay" ? "" : "mt-4"}
      aria-label="Workspace shortcuts"
    >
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
          const isCurrent = workspace.id === activeWorkspaceId;
          return (
            <li key={workspace.id}>
              <Link
                to={`/workspaces/${workspace.id}`}
                aria-current={isCurrent ? "page" : undefined}
                className={`${nameClass} rounded-control px-3 py-2 text-body ${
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
  );
}
