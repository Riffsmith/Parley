import { useEffect, useMemo, useRef } from "react";
import { X } from "lucide-react";
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Controls,
  ReactFlow,
  type NodeTypes,
} from "@xyflow/react";
import type { DiagramRevisionDetail } from "@parley/shared";
import { parleyEdgeTypes } from "./ParleySameSideEdge.tsx";
import { ParleyCanvasNode } from "./ParleyCanvasNode.tsx";
import { toFlow, type ParleyEdge, type ParleyNode } from "./document.ts";
import {
  revisionPreviewMeta,
  revisionReadOnlyNote,
} from "./revisionPresentation.ts";

const nodeTypes: NodeTypes = { parley: ParleyCanvasNode };

/**
 * Read-only preview of one saved revision (S9B). The page overlays this on
 * the canvas; the component maps `revision.document` onto React Flow with
 * every mutation path disabled, so panning and zooming are the only
 * interactions. It never touches the live editor, presence or the API.
 */
export function DiagramRevisionPreview({
  revision,
  onClose,
}: {
  revision: DiagramRevisionDetail;
  onClose: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const onCloseRef = useRef(onClose);
  const flow = useMemo(() => toFlow(revision.document), [revision.document]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Move focus to the heading on open so the read-only state is announced.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // Listen at the window capture phase: React Flow and its controls can take
  // focus or handle Escape themselves, so a section-only key handler is not
  // reliable. While the preview is mounted Escape always returns to the live
  // editor, whichever element currently has focus.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key !== "Escape" || event.isComposing) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
    }
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, []);

  const isEmpty = flow.nodes.length === 0;

  return (
    <section
      aria-labelledby="revision-preview-heading"
      aria-describedby="revision-preview-note"
      className="flex h-full min-h-[480px] flex-col overflow-hidden rounded-panel border border-border-subtle bg-surface-panel"
    >
      <header className="flex shrink-0 flex-wrap items-start justify-between gap-2 border-b border-border-subtle bg-surface-panel p-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              id="revision-preview-heading"
              ref={headingRef}
              tabIndex={-1}
              className="break-words text-body font-semibold text-text-primary focus-visible:outline-2 focus-visible:outline-accent"
            >
              Revision preview: {revision.name}
            </h2>
            <span className="shrink-0 rounded-control bg-accent-soft px-1.5 py-0.5 text-helper font-medium text-accent">
              Read only
            </span>
          </div>
          <p className="mt-0.5 text-helper text-text-secondary">
            {revisionPreviewMeta(revision)}
          </p>
          <p
            id="revision-preview-note"
            className="mt-1 text-helper text-text-secondary"
          >
            {revisionReadOnlyNote}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close preview"
          className="parley-icon-button shrink-0"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>
      <div className="relative min-h-0 flex-1 bg-surface-app">
        <ReactFlow<ParleyNode, ParleyEdge>
          nodes={flow.nodes}
          edges={flow.edges}
          nodeTypes={nodeTypes}
          edgeTypes={parleyEdgeTypes}
          connectionMode={ConnectionMode.Loose}
          className="parley-flow"
          aria-label="Saved revision canvas"
          aria-describedby="revision-preview-help"
          fitView
          fitViewOptions={{ padding: 0.2, maxZoom: 1.2 }}
          minZoom={0.2}
          maxZoom={2}
          // Read-only by contract: no drag, connect, selection, focus or
          // delete path may reach the stored document.
          nodesDraggable={false}
          nodesConnectable={false}
          edgesReconnectable={false}
          elementsSelectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          deleteKeyCode={null}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={20}
            size={1}
            color="var(--color-border-subtle)"
          />
          <Controls showInteractive={false} position="bottom-left" />
        </ReactFlow>
        {isEmpty ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
            <p className="max-w-[360px] rounded-panel border border-border-subtle bg-surface-panel px-4 py-3 text-center text-body text-text-secondary">
              This saved revision has no diagram elements.
            </p>
          </div>
        ) : null}
      </div>
      <p
        id="revision-preview-help"
        className="shrink-0 border-t border-border-subtle bg-surface-panel px-3 py-2 text-helper text-text-secondary"
      >
        Drag to pan and use the controls to zoom. This preview is read only.
      </p>
    </section>
  );
}
