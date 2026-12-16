import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import type { DiagramDetail, WorkspaceSummary } from "@parley/shared";
import type { ApiError } from "../api/client.ts";
import { FormAlert } from "../components/FormAlert.tsx";
import { Link } from "../router.tsx";
import {
  diagramErrorMessage,
  formatWorkspaceUpdatedAt,
  isRetryableError,
  workspaceErrorMessage,
} from "../workspaces/presentation.ts";
import { useWorkspaces } from "../workspaces/WorkspaceContext.tsx";

type DiagramDetailState =
  | { status: "loading" }
  | {
      status: "ready";
      workspace: WorkspaceSummary;
      diagram: DiagramDetail;
    }
  | { status: "unavailable"; source: "diagram" | "workspace"; error: ApiError };

/**
 * Read-only saved diagram record. The nested retrieval is authoritative and
 * rejects mismatched workspace/diagram identifiers, so a diagram paired with
 * the wrong workspace shows the same non-disclosing state as an outsider.
 */
export function DiagramDetailPage({
  workspaceId,
  diagramId,
}: {
  workspaceId: string;
  diagramId: string;
}) {
  const { getWorkspace, getDiagram } = useWorkspaces();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [state, setState] = useState<DiagramDetailState>({
    status: "loading",
  });
  const [reloadGeneration, setReloadGeneration] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setState({ status: "loading" });

    void Promise.all([
      getDiagram(workspaceId, diagramId, controller.signal),
      getWorkspace(workspaceId, controller.signal),
    ]).then(([diagramResult, workspaceResult]) => {
      if (!active) {
        return;
      }
      if (!diagramResult.ok) {
        if (diagramResult.error.status === 401) {
          return;
        }
        setState({
          status: "unavailable",
          source: "diagram",
          error: diagramResult.error,
        });
        return;
      }
      if (!workspaceResult.ok) {
        if (workspaceResult.error.status === 401) {
          return;
        }
        setState({
          status: "unavailable",
          source: "workspace",
          error: workspaceResult.error,
        });
        return;
      }
      setState({
        status: "ready",
        workspace: workspaceResult.data,
        diagram: diagramResult.data,
      });
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [getWorkspace, getDiagram, reloadGeneration, workspaceId, diagramId]);

  useEffect(() => {
    if (state.status === "ready") {
      headingRef.current?.focus();
    }
  }, [state.status]);

  const backToWorkspaces = (
    <Link
      to="/workspaces"
      className="inline-flex items-center gap-2 text-body text-text-secondary hover:text-text-primary"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      <span>Back to workspaces</span>
    </Link>
  );

  if (state.status === "loading") {
    return (
      <section>
        {backToWorkspaces}
        <div
          className="mt-8 flex items-center gap-3 text-body text-text-secondary"
          role="status"
          aria-live="polite"
        >
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-border-control border-t-accent" />
          <span>Loading diagram…</span>
        </div>
      </section>
    );
  }

  // A 401 belongs to the shared expiry path; render nothing so no protected
  // or error content flashes while the login redirect runs.
  if (state.status === "unavailable" && state.error.status === 401) {
    return null;
  }

  if (state.status === "unavailable") {
    const message =
      state.source === "diagram"
        ? diagramErrorMessage(state.error)
        : workspaceErrorMessage(state.error);
    return (
      <section aria-labelledby="diagram-heading">
        {backToWorkspaces}
        <div className="mt-8">
          <h1
            id="diagram-heading"
            tabIndex={-1}
            className="text-page text-text-primary"
          >
            Diagram unavailable
          </h1>
          <div className="mt-4">
            <FormAlert
              message={message}
              {...(isRetryableError(state.error)
                ? {
                    retryAction: () =>
                      setReloadGeneration((value) => value + 1),
                  }
                : {})}
            />
          </div>
          {state.error.status === 400 || state.error.status === 404 ? (
            <p className="mt-6 max-w-[560px] text-body text-text-secondary">
              If you were removed from a workspace or followed an outdated link,
              return to your workspaces to continue.
            </p>
          ) : null}
        </div>
      </section>
    );
  }

  const elementCount =
    state.diagram.document.nodes.length + state.diagram.document.edges.length;

  return (
    <section aria-labelledby="diagram-heading">
      <Link
        to={`/workspaces/${workspaceId}`}
        className="inline-flex items-center gap-2 text-body text-text-secondary hover:text-text-primary"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>Back to {state.workspace.name}</span>
      </Link>

      <h1
        id="diagram-heading"
        ref={headingRef}
        tabIndex={-1}
        className="mt-6 break-words text-page text-text-primary"
      >
        {state.diagram.name}
      </h1>

      <dl className="mt-8 border-y border-border-subtle">
        <div className="grid gap-1 border-b border-border-subtle py-4 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
          <dt className="text-body text-text-secondary">Workspace</dt>
          <dd className="text-body text-text-primary">
            <Link
              to={`/workspaces/${workspaceId}`}
              className="parley-link break-words"
            >
              {state.workspace.name}
            </Link>
          </dd>
        </div>
        <div className="grid gap-1 border-b border-border-subtle py-4 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
          <dt className="text-body text-text-secondary">Updated</dt>
          <dd className="text-body text-text-primary">
            <time dateTime={state.diagram.updatedAt}>
              {formatWorkspaceUpdatedAt(state.diagram.updatedAt)}
            </time>
          </dd>
        </div>
        <div className="grid gap-1 py-4 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
          <dt className="text-body text-text-secondary">Elements</dt>
          <dd className="text-body text-text-primary">{elementCount}</dd>
        </div>
      </dl>

      <p className="mt-6 max-w-[640px] text-body text-text-secondary">
        Diagram editing arrives in a later release. This page shows the saved
        diagram record; the canvas is not available yet.
      </p>
      {elementCount === 0 ? (
        <p className="mt-2 max-w-[640px] text-body text-text-secondary">
          This diagram has no elements yet.
        </p>
      ) : null}
    </section>
  );
}
