import { useEffect, useState } from "react";
import type { DiagramSummary, WorkspaceRole } from "@parley/shared";
import type { ApiError, ApiResult } from "../api/client.ts";
import { Link, useRouter, type RoutePath } from "../router.tsx";
import { useWorkspaces } from "../workspaces/WorkspaceContext.tsx";
import {
  canDeleteDiagram,
  diagramListErrorMessage,
  formatWorkspaceUpdatedAt,
  isRetryableError,
} from "../workspaces/presentation.ts";
import { CreateDiagramDialog } from "./CreateDiagramDialog.tsx";
import { DeleteDiagramDialog } from "./DeleteDiagramDialog.tsx";
import { FormAlert } from "./FormAlert.tsx";

type DiagramsState =
  | { status: "loading" }
  | { status: "ready"; diagrams: DiagramSummary[] }
  | { status: "error"; error: ApiError };

export function DiagramRegister({
  workspaceId,
  diagrams,
  role,
  onDelete,
  onDeleted,
  fallbackFocusRef,
}: {
  workspaceId: string;
  diagrams: DiagramSummary[];
  role?: WorkspaceRole | undefined;
  onDelete?: ((diagramId: string) => Promise<ApiResult<void>>) | undefined;
  onDeleted?: ((diagramId: string) => void) | undefined;
  fallbackFocusRef?: { readonly current: HTMLElement | null } | undefined;
}) {
  const showDelete = role !== undefined && canDeleteDiagram(role);
  return (
    <ul className="rounded-control border border-border-subtle bg-surface-panel">
      {diagrams.map((diagram) => {
        const diagramPath: RoutePath = `/workspaces/${workspaceId}/diagrams/${diagram.id}`;
        return (
          <li
            key={diagram.id}
            className="border-t border-border-subtle first:border-t-0 first:[&>div>a]:rounded-t-[5px] last:[&>div>a]:rounded-b-[5px]"
          >
            <div className="flex items-stretch">
              <Link
                to={diagramPath}
                className="group grid min-h-11 flex-1 grid-cols-1 gap-1 px-5 py-4 text-text-primary hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:grid-cols-[minmax(0,1fr)_11rem] sm:items-baseline sm:gap-4"
              >
                <span className="min-w-0 break-words text-body font-semibold text-accent group-hover:underline">
                  {diagram.name}
                </span>
                <span className="whitespace-nowrap text-body text-text-secondary">
                  Updated{" "}
                  <time dateTime={diagram.updatedAt}>
                    {formatWorkspaceUpdatedAt(diagram.updatedAt)}
                  </time>
                </span>
              </Link>
              {showDelete && onDelete && onDeleted ? (
                <div className="flex shrink-0 items-center pr-3">
                  <DeleteDiagramDialog
                    diagramName={diagram.name}
                    onDelete={() => onDelete(diagram.id)}
                    onDeleted={() => onDeleted(diagram.id)}
                    fallbackFocusRef={fallbackFocusRef}
                  />
                </div>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Independent diagram register for one workspace. Its request state is local
 * so a diagram failure never affects the members section or workspace list.
 */
export function DiagramsSection({
  workspaceId,
  role,
  fallbackFocusRef,
}: {
  workspaceId: string;
  role?: WorkspaceRole | undefined;
  fallbackFocusRef?: { readonly current: HTMLElement | null } | undefined;
}) {
  const { navigate } = useRouter();
  const { listDiagrams, deleteDiagram } = useWorkspaces();
  const [state, setState] = useState<DiagramsState>({ status: "loading" });
  const [reloadGeneration, setReloadGeneration] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setState({ status: "loading" });

    void listDiagrams(workspaceId, controller.signal).then((result) => {
      if (!active) {
        return;
      }
      if (!result.ok) {
        // A 401 is routed to the shared expiry path; never flash protected or
        // error content for a session that is ending.
        if (result.error.status === 401) {
          return;
        }
        setState({ status: "error", error: result.error });
        return;
      }
      setState({ status: "ready", diagrams: result.data });
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [listDiagrams, reloadGeneration, workspaceId]);

  function openDiagram(diagram: DiagramSummary) {
    navigate(`/workspaces/${workspaceId}/diagrams/${diagram.id}`);
  }

  function handleDeleted(diagramId: string) {
    // Remove the row in place after the server confirms deletion. Failures
    // never reach this callback, so the list stays unchanged on error.
    setState((current) =>
      current.status === "ready"
        ? {
            status: "ready",
            diagrams: current.diagrams.filter(
              (diagram) => diagram.id !== diagramId,
            ),
          }
        : current,
    );
    // The row and its opener are gone; move focus to the workspace heading.
    window.requestAnimationFrame(() => {
      fallbackFocusRef?.current?.focus();
    });
  }

  return (
    <section aria-labelledby="diagrams-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="diagrams-heading" className="text-section text-text-primary">
          Diagrams
        </h2>
        {state.status === "ready" ? (
          <CreateDiagramDialog
            workspaceId={workspaceId}
            onCreated={(diagram) => openDiagram(diagram)}
            fallbackFocusRef={fallbackFocusRef}
          />
        ) : null}
      </div>

      {state.status === "loading" ? (
        <div
          className="mt-4 rounded-control border border-border-subtle bg-surface-panel px-5 py-5"
          role="status"
          aria-live="polite"
          aria-busy="true"
        >
          <p className="text-body text-text-secondary">Loading diagrams…</p>
          <div className="mt-4 space-y-3" aria-hidden="true">
            {[0, 1, 2].map((row) => (
              <div key={row} className="h-5 rounded-control bg-surface-muted" />
            ))}
          </div>
        </div>
      ) : null}

      {state.status === "error" ? (
        <div className="mt-4">
          <FormAlert
            message={diagramListErrorMessage(state.error)}
            {...(isRetryableError(state.error)
              ? { retryAction: () => setReloadGeneration((value) => value + 1) }
              : {})}
          />
        </div>
      ) : null}

      {state.status === "ready" && state.diagrams.length === 0 ? (
        <div className="mt-4 rounded-control border border-border-subtle bg-surface-panel px-5 py-8">
          <h3 className="text-section text-text-primary">No diagrams yet</h3>
          <p className="mt-2 max-w-[560px] text-body text-text-secondary">
            Diagrams hold the technical-review drawings for this workspace.
            Create the first one to get started.
          </p>
        </div>
      ) : null}

      {state.status === "ready" && state.diagrams.length > 0 ? (
        <div className="mt-4">
          <DiagramRegister
            workspaceId={workspaceId}
            diagrams={state.diagrams}
            role={role}
            onDelete={(diagramId) => deleteDiagram(workspaceId, diagramId)}
            onDeleted={handleDeleted}
            fallbackFocusRef={fallbackFocusRef}
          />
        </div>
      ) : null}
    </section>
  );
}
