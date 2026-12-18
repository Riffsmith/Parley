import { useEffect, useRef, useState, type RefObject } from "react";
import { ArrowLeft } from "lucide-react";
import type { WorkspaceSummary } from "@parley/shared";
import type { ApiError } from "../api/client.ts";
import { FormAlert } from "../components/FormAlert.tsx";
import { DiagramsSection } from "../components/DiagramsSection.tsx";
import { MembersSection } from "../components/MembersSection.tsx";
import { Link } from "../router.tsx";
import {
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
}: {
  workspace: WorkspaceSummary;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  return (
    <header className="mt-4">
      <h1
        id="workspace-heading"
        ref={headingRef}
        tabIndex={-1}
        className="break-words text-page text-text-primary"
      >
        {workspace.name}
      </h1>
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
          />

          <div className="mt-8 space-y-8">
            <MembersSection
              workspaceId={workspaceId}
              role={state.workspace.role}
              fallbackFocusRef={headingRef}
            />
            <DiagramsSection
              workspaceId={workspaceId}
              fallbackFocusRef={headingRef}
            />
          </div>
        </>
      ) : null}
    </section>
  );
}
