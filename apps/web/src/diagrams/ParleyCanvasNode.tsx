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
  shapeHandlePositions,
  shapeOutlinePath,
  supportsCornerRounding,
  cornerRoundingForNode,
  isShapeVariant,
} from "./shapeGeometry.ts";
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
  const shapeVariant = isShapeVariant(data.shape)
    ? data.shape
    : ("rectangle" as const);
  const stencil =
    data.nodeType === "shape"
      ? stencils[shapeVariant]
      : stencils[data.nodeType];
  const isText = stencil.type === "text";
  const isShape = stencil.type === "shape";
  const isEllipse = isShape && shapeVariant === "ellipse";
  const roundedShape =
    isShape && supportsCornerRounding(shapeVariant) ? shapeVariant : null;
  const color = colorForNodeToken(data.colorToken);
  const hasExplicitSize = data.size !== undefined;
  const size = data.size ?? {
    width: stencilNodeWidth,
    height: stencilNodeMinHeight,
  };
  const outlinePath = roundedShape
    ? shapeOutlinePath(
        roundedShape,
        size,
        cornerRoundingForNode(roundedShape, data.cornerRounding),
      )
    : null;
  const handles = roundedShape
    ? shapeHandlePositions(roundedShape, size)
    : null;
  const shapePadding =
    roundedShape === "diamond"
      ? "px-[18%] py-2"
      : roundedShape === "parallelogram"
        ? "px-[14%] py-2"
        : "px-3 py-2";

  return (
    <div
      className={[
        "relative flex items-center justify-center gap-2",
        isText
          ? "rounded-control border border-transparent px-3 py-2"
          : isEllipse
            ? "rounded-[50%] border bg-surface-panel px-6 py-2"
            : isShape
              ? shapePadding
              : "rounded-control border border-border-control bg-surface-panel px-3 py-2",
        selected ? "outline-2 outline-offset-2 outline-accent" : "",
      ].join(" ")}
      style={{
        width: hasExplicitSize ? "100%" : stencilNodeWidth,
        ...(hasExplicitSize
          ? { height: "100%" }
          : { minHeight: stencilNodeMinHeight }),
        borderColor: isText || roundedShape ? undefined : color,
      }}
    >
      {outlinePath ? (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox={`0 0 ${size.width} ${size.height}`}
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
        >
          <path
            d={outlinePath}
            fill="var(--color-surface-panel)"
            stroke={color ?? "var(--color-border-control)"}
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
          />
        </svg>
      ) : null}
      <Handle
        type="target"
        position={Position.Left}
        style={
          handles
            ? {
                left: `${handles.left.x * 100}%`,
                top: `${handles.left.y * 100}%`,
              }
            : undefined
        }
      />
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
      <Handle
        type="source"
        position={Position.Right}
        style={
          handles
            ? {
                left: `${handles.right.x * 100}%`,
                top: `${handles.right.y * 100}%`,
              }
            : undefined
        }
      />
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
