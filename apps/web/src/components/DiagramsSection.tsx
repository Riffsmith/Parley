import { useEffect, useState } from "react";
import type { DiagramSummary } from "@parley/shared";
import type { ApiError } from "../api/client.ts";
import { Link, useRouter, type RoutePath } from "../router.tsx";
import { useWorkspaces } from "../workspaces/WorkspaceContext.tsx";
import {
  diagramListErrorMessage,
  formatWorkspaceUpdatedAt,
  isRetryableError,
} from "../workspaces/presentation.ts";
import { CreateDiagramDialog } from "./CreateDiagramDialog.tsx";
import { FormAlert } from "./FormAlert.tsx";

type DiagramsState =
  | { status: "loading" }
  | { status: "ready"; diagrams: DiagramSummary[] }
  | { status: "error"; error: ApiError };

/**
 * Independent diagram register for one workspace. Its request state is local
 * so a diagram failure never affects the members section or workspace list.
 */
export function DiagramsSection({ workspaceId }: { workspaceId: string }) {
  const { navigate } = useRouter();
  const { listDiagrams } = useWorkspaces();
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

  return (
    <section aria-labelledby="diagrams-heading">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 id="diagrams-heading" className="text-section text-text-primary">
          Diagrams
        </h2>
        {state.status === "ready" ? (
          <CreateDiagramDialog
            workspaceId={workspaceId}
            onCreated={(diagram) => openDiagram(diagram)}
          />
        ) : null}
      </div>

      {state.status === "loading" ? (
        <div className="mt-4" role="status" aria-live="polite" aria-busy="true">
          <p className="text-body text-text-secondary">Loading diagrams…</p>
          <div
            className="mt-3 border-y border-border-subtle"
            aria-hidden="true"
          >
            {[0, 1, 2].map((row) => (
              <div
                key={row}
                className="h-[57px] border-b border-border-subtle bg-surface-muted/50 last:border-b-0"
              />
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
        <div className="mt-4 border-y border-border-subtle py-8">
          <h3 className="text-section text-text-primary">No diagrams yet</h3>
          <p className="mt-2 max-w-[560px] text-body text-text-secondary">
            Diagrams hold the technical-review drawings for this workspace.
            Create the first one to get started.
          </p>
        </div>
      ) : null}

      {state.status === "ready" && state.diagrams.length > 0 ? (
        <div className="mt-4">
          <div
            className="hidden grid-cols-[minmax(0,1fr)_10rem_auto] gap-4 border-b border-border-subtle pb-2 text-helper font-medium text-text-secondary sm:grid"
            aria-hidden="true"
          >
            <span>Diagram</span>
            <span>Updated</span>
            <span>Action</span>
          </div>
          <ul className="border-b border-border-subtle">
            {state.diagrams.map((diagram) => {
              const diagramPath: RoutePath = `/workspaces/${workspaceId}/diagrams/${diagram.id}`;
              return (
                <li
                  key={diagram.id}
                  className="grid gap-2 border-t border-border-subtle py-4 first:border-t-0 sm:grid-cols-[minmax(0,1fr)_10rem_auto] sm:items-center sm:gap-4"
                >
                  <div className="min-w-0">
                    <Link to={diagramPath} className="parley-link break-words">
                      {diagram.name}
                    </Link>
                  </div>
                  <p className="whitespace-nowrap text-body text-text-secondary">
                    <span className="not-sr-only sm:sr-only">Updated </span>
                    <time dateTime={diagram.updatedAt}>
                      {formatWorkspaceUpdatedAt(diagram.updatedAt)}
                    </time>
                  </p>
                  <div>
                    <Link to={diagramPath} className="parley-link text-body">
                      <span className="sr-only">Open {diagram.name}</span>
                      <span aria-hidden="true">Open</span>
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
