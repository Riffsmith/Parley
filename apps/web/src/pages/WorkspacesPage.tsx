import { useRef } from "react";
import { useRouter } from "../router.tsx";
import { FormAlert } from "../components/FormAlert.tsx";
import { CreateWorkspaceDialog } from "../components/CreateWorkspaceDialog.tsx";
import { WorkspaceRegister } from "../components/WorkspaceRegister.tsx";
import { useWorkspaces } from "../workspaces/WorkspaceContext.tsx";

function EmptyWorkspacesMotif() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 96 24"
      className="h-6 w-24 text-border-control"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    >
      <rect x="1" y="6" width="12" height="12" rx="2" />
      <circle cx="48" cy="12" r="6" />
      <rect x="83" y="6" width="12" height="12" rx="2" />
      <path d="M13 12h29M54 12h29" />
    </svg>
  );
}

export function WorkspacesPage() {
  const { navigate } = useRouter();
  const { status, workspaces, error, loadWorkspaces } = useWorkspaces();
  const headingRef = useRef<HTMLHeadingElement>(null);

  return (
    <section
      aria-labelledby="workspaces-heading"
      aria-busy={status === "loading"}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1
            id="workspaces-heading"
            ref={headingRef}
            tabIndex={-1}
            className="text-page text-text-primary"
          >
            All workspaces
          </h1>
          <p className="mt-2 max-w-[640px] text-body text-text-secondary">
            Open a technical review space you own or a workspace shared with
            you.
          </p>
        </div>
        <CreateWorkspaceDialog
          fallbackFocusRef={headingRef}
          onCreated={(workspace) => navigate(`/workspaces/${workspace.id}`)}
        />
      </div>

      <div className="mt-6 rounded-control border border-border-subtle bg-surface-panel">
        {status === "loading" ? (
          <div className="px-5 py-5" role="status" aria-live="polite">
            <p className="text-body text-text-secondary">Loading workspaces…</p>
            <div className="mt-4 space-y-3" aria-hidden="true">
              {[0, 1, 2].map((row) => (
                <div
                  key={row}
                  className="h-5 rounded-control bg-surface-muted"
                />
              ))}
            </div>
          </div>
        ) : null}

        {status === "error" && error ? (
          <div className="px-5 py-5">
            <FormAlert
              message={error.message}
              retryAction={() => void loadWorkspaces()}
            />
          </div>
        ) : null}

        {status === "ready" && workspaces.length === 0 ? (
          <div className="px-5 py-8">
            <EmptyWorkspacesMotif />
            <h2 className="mt-4 text-section text-text-primary">
              No workspaces yet
            </h2>
            <p className="mt-2 max-w-[560px] text-body text-text-secondary">
              Workspaces group technical-review diagrams. A workspace owner can
              add existing accounts so they can collaborate.
            </p>
          </div>
        ) : null}

        {status === "ready" && workspaces.length > 0 ? (
          <WorkspaceRegister workspaces={workspaces} />
        ) : null}
      </div>
    </section>
  );
}
