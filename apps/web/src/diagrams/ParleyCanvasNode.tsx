import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import {
  colorForToken,
  diagramNodeTypeLabel,
  type ParleyNodeData,
} from "./document.ts";

function shapeLabel(data: ParleyNodeData): string {
  if (data.nodeType === "shape") {
    return data.shape === "ellipse" ? "Ellipse" : "Rectangle";
  }
  return diagramNodeTypeLabel(data.nodeType);
}

/**
 * One readable canvas node for every supported document type. S3B does not
 * expose type/shape editing; the small caption keeps stored technical types
 * and shape variants intelligible instead of flattening them into a generic
 * box.
 */
export const ParleyCanvasNode = memo(function ParleyCanvasNode({
  data,
  selected,
}: NodeProps) {
  // React Flow's NodeTypes registry is intentionally untyped at this
  // boundary; only this editor creates parley nodes, so the document adapter's
  // data shape is restored here without an `any`.
  const nodeData = data as ParleyNodeData;
  const isText = nodeData.nodeType === "text";
  const isEllipse = nodeData.shape === "ellipse";
  const color = colorForToken(nodeData.colorToken);
  const label =
    nodeData.label.length > 0 ? nodeData.label : shapeLabel(nodeData);
  const caption = shapeLabel(nodeData);

  return (
    <div
      className={[
        "parley-canvas-node relative flex min-w-[148px] max-w-[220px] flex-col px-3 py-2 text-left",
        isText ? "bg-transparent" : "border bg-surface-panel",
        isEllipse ? "rounded-full" : "rounded-control",
        isText && !selected ? "border border-dashed border-border-control" : "",
        !isText && !selected ? "border-border-control" : "",
        selected ? "border-accent shadow-floating" : "",
      ].join(" ")}
      style={
        !selected && !isText && color !== undefined
          ? { borderColor: color }
          : undefined
      }
    >
      <Handle type="target" position={Position.Left} />
      <span className="w-full break-words text-body font-medium leading-5 text-text-primary">
        {label}
      </span>
      <span className="mt-0.5 text-helper text-text-secondary">{caption}</span>
      <Handle type="source" position={Position.Right} />
    </div>
  );
});
