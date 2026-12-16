import type { Ref } from "react";
import { diagramLimits } from "@parley/shared";
import {
  diagramSelection,
  keepDeletionInInspector,
  propertyColors,
  type PropertyEdit,
  type PropertyTarget,
} from "./properties.ts";
import { stencils } from "./stencils.ts";

export function DiagramProperties({
  selection,
  locked,
  headingRef,
  labelRef,
  onEdit,
  onReturn,
}: {
  selection: ReturnType<typeof diagramSelection>;
  locked: boolean;
  headingRef: Ref<HTMLHeadingElement>;
  labelRef: Ref<HTMLTextAreaElement>;
  onEdit: (target: PropertyTarget, edit: PropertyEdit) => void;
  onReturn: () => void;
}) {
  return (
    <aside
      aria-labelledby="diagram-properties-heading"
      className="min-w-0 self-start rounded-panel border border-border-subtle bg-surface-panel p-3"
      onKeyDown={keepDeletionInInspector}
    >
      <h2
        id="diagram-properties-heading"
        ref={headingRef}
        tabIndex={-1}
        className="text-body font-semibold focus-visible:outline-2 focus-visible:outline-accent"
      >
        Properties
      </h2>
      {selection.kind === "none" || selection.kind === "multiple" ? (
        <p className="mt-2 text-helper text-text-secondary">
          {selection.kind === "none"
            ? "Select a node or connection to edit its properties."
            : "Edit properties one element at a time."}
        </p>
      ) : (
        <PropertyFields
          key={selection.element.id}
          selection={selection}
          locked={locked}
          labelRef={labelRef}
          onEdit={onEdit}
        />
      )}
      <button
        type="button"
        onClick={onReturn}
        className="parley-link mt-3 text-helper"
      >
        Back to canvas
      </button>
    </aside>
  );
}

function PropertyFields({
  selection,
  locked,
  labelRef,
  onEdit,
}: {
  selection: Extract<ReturnType<typeof diagramSelection>, { element: object }>;
  locked: boolean;
  labelRef: Ref<HTMLTextAreaElement>;
  onEdit: (target: PropertyTarget, edit: PropertyEdit) => void;
}) {
  const nodeData = selection.kind === "node" ? selection.element.data : null;
  const nodeType = nodeData?.nodeType;
  const typeName =
    nodeType === undefined
      ? "Connection"
      : nodeType === "shape"
        ? "Shape"
        : stencils[nodeType].name;
  const label =
    selection.kind === "node"
      ? selection.element.data.label
      : typeof selection.element.label === "string"
        ? selection.element.label
        : "";
  const color = selection.element.data?.colorToken ?? "";
  const update = (edit: PropertyEdit) =>
    onEdit({ kind: selection.kind, id: selection.element.id }, edit);

  return (
    <fieldset disabled={locked} className="mt-2 grid min-w-0 gap-3">
      <p className="text-helper text-text-secondary">{typeName}</p>
      <div>
        <label htmlFor="diagram-property-label" className="parley-label">
          {nodeType === "text" ? "Text" : "Label"}
        </label>
        <textarea
          id="diagram-property-label"
          ref={labelRef}
          className="parley-input mt-1 h-auto min-h-14 resize-y py-1.5"
          maxLength={diagramLimits.labelMaxLength}
          aria-describedby="diagram-label-limit"
          rows={2}
          value={label}
          onChange={(event) =>
            update({ field: "label", value: event.currentTarget.value })
          }
        />
        <p
          id="diagram-label-limit"
          className="mt-1 text-helper text-text-secondary"
        >
          {label.length} / {diagramLimits.labelMaxLength}
        </p>
      </div>
      {nodeType === "shape" ? (
        <label className="parley-label">
          Shape
          <select
            className="parley-input mt-1"
            value={nodeData?.shape ?? "rectangle"}
            onChange={(event) => {
              const value = event.currentTarget.value;
              if (value === "rectangle" || value === "ellipse") {
                update({ field: "shape", value });
              }
            }}
          >
            <option value="rectangle">Rectangle</option>
            <option value="ellipse">Ellipse</option>
          </select>
        </label>
      ) : null}
      {nodeType !== "text" ? (
        <label className="parley-label">
          {selection.kind === "edge" ? "Line color" : "Border color"}
          <select
            className="parley-input mt-1"
            value={color}
            onChange={(event) =>
              update({ field: "color", value: event.currentTarget.value })
            }
          >
            {Object.entries(propertyColors).map(([token, name]) => (
              <option key={token} value={token}>
                {name}
              </option>
            ))}
            {!Object.hasOwn(propertyColors, color) ? (
              <option value={color} disabled>
                Existing color
              </option>
            ) : null}
          </select>
        </label>
      ) : null}
    </fieldset>
  );
}
