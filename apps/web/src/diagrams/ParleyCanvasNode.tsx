import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { colorForToken, type ParleyNode } from "./document.ts";
import {
  stencilNodeMinHeight,
  stencilNodeWidth,
  stencils,
} from "./stencils.ts";

export const ParleyCanvasNode = memo(function ParleyCanvasNode({
  data,
  selected,
}: NodeProps<ParleyNode>) {
  const stencil =
    data.nodeType === "shape"
      ? stencils[data.shape ?? "rectangle"]
      : stencils[data.nodeType];
  const isText = stencil.type === "text";
  const isShape = stencil.type === "shape";
  const color = colorForToken(data.colorToken);

  return (
    <div
      className={[
        "relative flex items-center justify-center gap-2 border px-3 py-2",
        isText
          ? "rounded-control border-transparent"
          : "border-border-control bg-surface-panel",
        isShape && stencil.shape === "ellipse" ? "rounded-[50%] px-6" : "",
        !isText && !isShape ? "rounded-control" : "",
        selected ? "outline-2 outline-offset-2 outline-accent" : "",
      ].join(" ")}
      style={{
        width: stencilNodeWidth,
        minHeight: stencilNodeMinHeight,
        borderColor: isText ? undefined : color,
      }}
    >
      <Handle type="target" position={Position.Left} />
      {!isText && !isShape ? (
        <stencil.icon
          aria-hidden="true"
          className="h-6 w-6 shrink-0 text-text-secondary"
        />
      ) : null}
      <div
        className={isShape || isText ? "min-w-0 text-center" : "min-w-0 flex-1"}
      >
        <span className="block whitespace-pre-wrap break-words text-body font-medium leading-5 text-text-primary">
          {data.label || stencil.name}
        </span>
        {!isShape && !isText && data.label && data.label !== stencil.name ? (
          <span className="block text-helper text-text-secondary">
            {stencil.name}
          </span>
        ) : null}
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
});
