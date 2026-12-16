import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import type { WorkspaceSummary } from "@parley/shared";
import type { ApiError } from "../api/client.ts";
import { FormAlert } from "../components/FormAlert.tsx";
import { Link } from "../router.tsx";
import {
  formatWorkspaceUpdatedAt,
  workspaceErrorMessage,
  workspaceRoleLabel,
} from "../workspaces/presentation.ts";
import { useWorkspaces } from "../workspaces/WorkspaceContext.tsx";

type DetailState =
  | { status: "loading" }
  | { status: "ready"; workspace: WorkspaceSummary }
  | { status: "error"; error: ApiError };

export function WorkspaceDetailPage({ workspaceId }: { workspaceId: string }) {
  const { getWorkspace } = useWorkspaces();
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
        className="inline-flex items-center gap-2 text-body text-text-secondary hover:text-text-primary"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>Back to workspaces</span>
      </Link>

      {state.status === "loading" ? (
        <div
          className="mt-8 flex items-center gap-3 text-body text-text-secondary"
          role="status"
          aria-live="polite"
        >
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-border-control border-t-accent" />
          <span>Loading workspace…</span>
        </div>
      ) : null}

      {state.status === "error" ? (
        <div className="mt-8">
          <h1 className="text-page text-text-primary">Workspace unavailable</h1>
          <div className="mt-4">
            {state.error.status === 0 || state.error.status >= 500 ? (
              <FormAlert
                message={workspaceErrorMessage(state.error)}
                retryAction={() => setReloadGeneration((value) => value + 1)}
              />
            ) : (
              <FormAlert message={workspaceErrorMessage(state.error)} />
            )}
          </div>
        </div>
      ) : null}

      {state.status === "ready" ? (
        <>
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="mt-6 break-words text-page text-text-primary"
          >
            {state.workspace.name}
          </h1>

          <dl className="mt-8 border-y border-border-subtle">
            <div className="grid gap-1 border-b border-border-subtle py-4 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
              <dt className="text-body text-text-secondary">Access</dt>
              <dd className="text-body text-text-primary">
                {workspaceRoleLabel(state.workspace.role)}
              </dd>
            </div>
            <div className="grid gap-1 py-4 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
              <dt className="text-body text-text-secondary">Updated</dt>
              <dd className="text-body text-text-primary">
                <time dateTime={state.workspace.updatedAt}>
                  {formatWorkspaceUpdatedAt(state.workspace.updatedAt)}
                </time>
              </dd>
            </div>
          </dl>

          <p className="mt-6 max-w-[640px] text-body text-text-secondary">
            This stage shows workspace details only. Diagram and member
            management controls are not available yet.
          </p>
        </>
      ) : null}
    </section>
  );
}
