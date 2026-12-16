import { useRouter } from "../router.tsx";
import { FormAlert } from "../components/FormAlert.tsx";
import { CreateWorkspaceDialog } from "../components/CreateWorkspaceDialog.tsx";
import { WorkspaceRegister } from "../components/WorkspaceRegister.tsx";
import { useWorkspaces } from "../workspaces/WorkspaceContext.tsx";

export function WorkspacesPage() {
  const { navigate } = useRouter();
  const { status, workspaces, error, loadWorkspaces } = useWorkspaces();
  const showHeaderCreateAction = status !== "ready" || workspaces.length > 0;

  return (
    <section
      aria-labelledby="workspaces-heading"
      aria-busy={status === "loading"}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 id="workspaces-heading" className="text-page text-text-primary">
            Workspaces
          </h1>
          <p className="mt-2 max-w-[640px] text-body text-text-secondary">
            Open a technical review space you own or a workspace shared with
            you.
          </p>
        </div>
        {showHeaderCreateAction ? (
          <CreateWorkspaceDialog
            onCreated={(workspace) => navigate(`/workspaces/${workspace.id}`)}
          />
        ) : null}
      </div>

      {status === "loading" ? (
        <div className="mt-6" role="status" aria-live="polite">
          <p className="text-body text-text-secondary">Loading workspaces…</p>
          <div
            className="mt-3 border-y border-border-subtle"
            aria-hidden="true"
          >
            {[0, 1, 2].map((row) => (
              <div
                key={row}
                className="h-[73px] border-b border-border-subtle bg-surface-muted/50 last:border-b-0"
              />
            ))}
          </div>
        </div>
      ) : null}

      {status === "error" && error ? (
        <div className="mt-6">
          <FormAlert
            message={error.message}
            retryAction={() => void loadWorkspaces()}
          />
        </div>
      ) : null}

      {status === "ready" && workspaces.length === 0 ? (
        <div className="mt-8 border-y border-border-subtle py-8">
          <h2 className="text-section text-text-primary">No workspaces yet</h2>
          <p className="mt-2 max-w-[560px] text-body text-text-secondary">
            Workspaces group technical-review diagrams. A workspace owner can
            add existing accounts so they can collaborate.
          </p>
          <div className="mt-6">
            <CreateWorkspaceDialog
              onCreated={(workspace) => navigate(`/workspaces/${workspace.id}`)}
            />
          </div>
        </div>
      ) : null}

      {status === "ready" && workspaces.length > 0 ? (
        <WorkspaceRegister workspaces={workspaces} />
      ) : null}
    </section>
  );
}
