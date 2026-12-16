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
    <div className="mt-6">
      <div
        className="hidden grid-cols-[minmax(0,1fr)_10rem_9rem_auto] gap-4 border-b border-border-subtle pb-2 text-helper font-medium text-text-secondary sm:grid"
        aria-hidden="true"
      >
        <span>Workspace</span>
        <span>Access</span>
        <span>Updated</span>
        <span>Action</span>
      </div>
      <ul className="border-b border-border-subtle">
        {workspaces.map((workspace) => (
          <li
            key={workspace.id}
            className="grid gap-2 border-t border-border-subtle py-4 first:border-t-0 sm:grid-cols-[minmax(0,1fr)_10rem_9rem_auto] sm:items-center sm:gap-4"
          >
            <div className="min-w-0">
              <Link
                to={`/workspaces/${workspace.id}`}
                className="parley-link break-words"
              >
                {workspace.name}
              </Link>
            </div>
            <p className="text-body text-text-secondary">
              <span className="sr-only">Access </span>
              {workspaceRoleLabel(workspace.role)}
            </p>
            <p className="whitespace-nowrap text-body text-text-secondary">
              <span className="not-sr-only sm:sr-only">Updated </span>
              <time dateTime={workspace.updatedAt}>
                {formatWorkspaceUpdatedAt(workspace.updatedAt)}
              </time>
            </p>
            <div>
              <Link
                to={`/workspaces/${workspace.id}`}
                className="parley-link text-body"
              >
                <span className="sr-only">Open {workspace.name}</span>
                <span aria-hidden="true">Open</span>
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
