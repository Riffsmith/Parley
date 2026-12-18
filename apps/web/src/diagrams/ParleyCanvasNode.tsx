import { memo, useContext } from "react";
import {
  Handle,
  NodeResizeControl,
  Position,
  ResizeControlVariant,
  type ControlPosition,
  type NodeProps,
} from "@xyflow/react";
import { diagramLimits } from "@parley/shared";
import { colorForNodeToken, type ParleyNode } from "./document.ts";
import { isNodeGeometryInBounds } from "./nodeResize.ts";
import { NodeResizeContext } from "./nodeResizeContext.ts";
import {
  stencilNodeMinHeight,
  stencilNodeWidth,
  stencils,
} from "./stencils.ts";

const resizeCorners: readonly ControlPosition[] = [
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
];

export const ParleyCanvasNode = memo(function ParleyCanvasNode({
  id,
  data,
  selected,
}: NodeProps<ParleyNode>) {
  const resizeContext = useContext(NodeResizeContext);
  const canResize = resizeContext?.canResize ?? false;
  const stencil =
    data.nodeType === "shape"
      ? stencils[data.shape ?? "rectangle"]
      : stencils[data.nodeType];
  const isText = stencil.type === "text";
  const isShape = stencil.type === "shape";
  const color = colorForNodeToken(data.colorToken);
  const hasExplicitSize = data.size !== undefined;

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
        width: hasExplicitSize ? "100%" : stencilNodeWidth,
        ...(hasExplicitSize
          ? { height: "100%" }
          : { minHeight: stencilNodeMinHeight }),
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
        className={
          isShape || isText
            ? "min-w-0 overflow-hidden text-center"
            : "min-w-0 flex-1 overflow-hidden"
        }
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
      {canResize && resizeContext
        ? resizeCorners.map((position) => (
            <NodeResizeControl
              key={position}
              position={position}
              variant={ResizeControlVariant.Handle}
              className="parley-resize-handle"
              minWidth={diagramLimits.nodeMinWidth}
              minHeight={diagramLimits.nodeMinHeight}
              maxWidth={diagramLimits.nodeMaxWidth}
              maxHeight={diagramLimits.nodeMaxHeight}
              shouldResize={(_event, params) =>
                isNodeGeometryInBounds({
                  position: { x: params.x, y: params.y },
                  size: { width: params.width, height: params.height },
                })
              }
              onResizeStart={() => resizeContext.onResizeStart(id)}
              onResizeEnd={(_event, params) =>
                resizeContext.onResizeEnd(id, {
                  position: { x: params.x, y: params.y },
                  size: { width: params.width, height: params.height },
                })
              }
            />
          ))
        : null}
    </div>
  );
});
