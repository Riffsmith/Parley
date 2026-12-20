import { useEffect, useRef, useState, type RefObject } from "react";
import { ArrowLeft } from "lucide-react";
import { workspaceLimits, type WorkspaceSummary } from "@parley/shared";
import type { ApiError, ApiResult } from "../api/client.ts";
import { FormAlert } from "../components/FormAlert.tsx";
import { DeleteWorkspaceDialog } from "../components/DeleteWorkspaceDialog.tsx";
import { DiagramsSection } from "../components/DiagramsSection.tsx";
import { MembersSection } from "../components/MembersSection.tsx";
import { Link, useRouter } from "../router.tsx";
import { RenameDialog } from "../components/RenameDialog.tsx";
import { validateWorkspaceName } from "../workspaces/validation.ts";
import {
  canDeleteWorkspace,
  canRenameWorkspace,
  formatWorkspaceUpdatedAt,
  isRetryableError,
  workspaceErrorMessage,
  workspaceRoleLabel,
} from "../workspaces/presentation.ts";
import { useWorkspaces } from "../workspaces/WorkspaceContext.tsx";

type DetailState =
  | { status: "loading" }
  | { status: "ready"; workspace: WorkspaceSummary }
  | { status: "error"; error: ApiError };

export function WorkspaceHeader({
  workspace,
  headingRef,
  onRename,
  onRenamed,
}: {
  workspace: WorkspaceSummary;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  onRename?: (name: string) => Promise<ApiResult<WorkspaceSummary>>;
  onRenamed?: (workspace: WorkspaceSummary) => void;
}) {
  return (
    <header className="mt-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1
          id="workspace-heading"
          ref={headingRef}
          tabIndex={-1}
          className="min-w-0 break-words text-page text-text-primary"
        >
          {workspace.name}
        </h1>
        {onRename && onRenamed && canRenameWorkspace(workspace.role) ? (
          <RenameDialog<WorkspaceSummary>
            triggerLabel="Rename workspace"
            triggerClassName="parley-button parley-button--secondary parley-button--auto shrink-0"
            title="Rename workspace"
            description="Update the name shown in workspaces, navigation and diagram headers."
            fieldLabel="Workspace name"
            inputName="name"
            maxLength={workspaceLimits.nameMaxLength}
            placeholder="Network review"
            submitLabel="Save name"
            currentName={workspace.name}
            validate={validateWorkspaceName}
            onSubmit={onRename}
            onRenamed={onRenamed}
            fallbackFocusRef={headingRef}
          />
        ) : null}
      </div>
      <p className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-body text-text-secondary">
        <span>
          <span className="sr-only">Access </span>
          {workspaceRoleLabel(workspace.role)}
        </span>
        <span className="whitespace-nowrap">
          Updated{" "}
          <time dateTime={workspace.updatedAt}>
            {formatWorkspaceUpdatedAt(workspace.updatedAt)}
          </time>
        </span>
      </p>
    </header>
  );
}

/**
 * The workspace interior. The workspace detail drives the heading and the
 * members section permission; diagrams and members each own their request
 * state so one failing section never erases the other.
 */
export function WorkspaceDetailPage({ workspaceId }: { workspaceId: string }) {
  const { navigate } = useRouter();
  const { getWorkspace, renameWorkspace, deleteWorkspace } = useWorkspaces();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [state, setState] = useState<DetailState>({ status: "loading" });
  const [reloadGeneration, setReloadGeneration] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setState({ status: "loading" });

    void getWorkspace(workspaceId, controller.signal).then((result) => {
      if (!active) {
        return;
      }
      if (!result.ok) {
        if (result.error.status === 401) {
          return;
        }
        setState({ status: "error", error: result.error });
        return;
      }
      setState({ status: "ready", workspace: result.data });
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [getWorkspace, reloadGeneration, workspaceId]);

  useEffect(() => {
    if (state.status === "ready") {
      headingRef.current?.focus();
    }
  }, [state.status]);

  return (
    <section aria-labelledby="workspace-heading">
      <Link
        to="/workspaces"
        className="inline-flex min-h-11 items-center gap-2 rounded-control text-body text-text-secondary hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>Back to All workspaces</span>
      </Link>

      {state.status === "loading" ? (
        <>
          <h1 id="workspace-heading" className="sr-only">
            Workspace
          </h1>
          <div
            className="mt-8 flex items-center gap-3 text-body text-text-secondary"
            role="status"
            aria-live="polite"
          >
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-border-control border-t-accent" />
            <span>Loading workspace…</span>
          </div>
        </>
      ) : null}

      {state.status === "error" ? (
        <div className="mt-8">
          <h1 id="workspace-heading" className="text-page text-text-primary">
            Workspace unavailable
          </h1>
          <div className="mt-4">
            <FormAlert
              message={workspaceErrorMessage(state.error)}
              {...(isRetryableError(state.error)
                ? {
                    retryAction: () =>
                      setReloadGeneration((value) => value + 1),
                  }
                : {})}
            />
          </div>
        </div>
      ) : null}

      {state.status === "ready" ? (
        <>
          <WorkspaceHeader
            workspace={state.workspace}
            headingRef={headingRef}
            onRename={(name) => renameWorkspace(workspaceId, name)}
            onRenamed={(workspace) => setState({ status: "ready", workspace })}
          />

          <div className="mt-8 space-y-8">
            <MembersSection
              workspaceId={workspaceId}
              workspaceName={state.workspace.name}
              role={state.workspace.role}
              fallbackFocusRef={headingRef}
            />
            <DiagramsSection
              workspaceId={workspaceId}
              role={state.workspace.role}
              fallbackFocusRef={headingRef}
            />
            {canDeleteWorkspace(state.workspace.role) ? (
              <section
                aria-labelledby="workspace-actions-heading"
                className="border-t border-border-subtle pt-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2
                      id="workspace-actions-heading"
                      className="text-section text-text-primary"
                    >
                      Workspace actions
                    </h2>
                    <p className="mt-1 max-w-[640px] text-body text-text-secondary">
                      Permanently delete this workspace and all of its diagrams
                      and review history.
                    </p>
                  </div>
                  <DeleteWorkspaceDialog
                    workspaceName={state.workspace.name}
                    onDelete={() => deleteWorkspace(workspaceId)}
                    onDeleted={() => navigate("/workspaces")}
                    fallbackFocusRef={headingRef}
                  />
                </div>
              </section>
            ) : null}
          </div>
        </>
      ) : null}
    </section>
  );
}
