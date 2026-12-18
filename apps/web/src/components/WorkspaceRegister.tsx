import type { WorkspaceSummary } from "@parley/shared";
import { Link } from "../router.tsx";
import {
  formatWorkspaceUpdatedAt,
  workspaceRoleLabel,
} from "../workspaces/presentation.ts";

export function WorkspaceRegister({
  workspaces,
}: {
  workspaces: WorkspaceSummary[];
}) {
  return (
    <ul>
      {workspaces.map((workspace) => (
        <li
          key={workspace.id}
          className="border-t border-border-subtle first:border-t-0 first:[&>a]:rounded-t-[5px] last:[&>a]:rounded-b-[5px]"
        >
          <Link
            to={`/workspaces/${workspace.id}`}
            className="group grid min-h-11 grid-cols-1 gap-1 px-5 py-4 text-text-primary hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:grid-cols-[minmax(0,1fr)_9rem_11rem] sm:items-baseline sm:gap-4"
          >
            <span className="min-w-0 break-words text-body font-semibold text-accent group-hover:underline">
              {workspace.name}
            </span>
            <span className="min-w-0 text-body text-text-secondary">
              <span className="sr-only">Access </span>
              {workspaceRoleLabel(workspace.role)}
            </span>
            <span className="whitespace-nowrap text-body text-text-secondary">
              Updated{" "}
              <time dateTime={workspace.updatedAt}>
                {formatWorkspaceUpdatedAt(workspace.updatedAt)}
              </time>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
