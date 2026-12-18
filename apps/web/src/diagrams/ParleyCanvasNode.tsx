import { memo, useContext, useEffect } from "react";
import {
  Handle,
  NodeResizeControl,
  Position,
  ResizeControlVariant,
  ViewportPortal,
  useUpdateNodeInternals,
  type ControlPosition,
  type NodeProps,
} from "@xyflow/react";
import { diagramLimits } from "@parley/shared";
import {
  colorForNodeToken,
  shapeFillPaint,
  type ParleyNode,
} from "./document.ts";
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

// A wider stroke makes a transparent shape's outline easy to grab.
const outlineHitTarget = {
  className: "parley-unfilled-shape-stroke",
  fill: "none",
  stroke: "transparent",
  strokeWidth: 10,
  vectorEffect: "non-scaling-stroke",
} as const;

export const ParleyCanvasNode = memo(function ParleyCanvasNode({
  id,
  data,
  isConnectable,
  selected,
  positionAbsoluteX,
  positionAbsoluteY,
  width,
  height,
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
  const fill = shapeFillPaint(data.fill);
  const unfilled = isShape && fill === "none";
  const hasExplicitSize = data.size !== undefined;
  const size = data.size ?? {
    width: stencilNodeWidth,
    height: stencilNodeMinHeight,
  };
  const rounding = cornerRoundingForNode(shapeVariant, data.cornerRounding);
  const outlinePath = roundedShape
    ? shapeOutlinePath(roundedShape, size, rounding)
    : null;
  const handles = roundedShape
    ? shapeHandlePositions(roundedShape, size, rounding)
    : null;
  const leftAnchor = handles?.left.x ?? 0;
  const rightInset = 1 - (handles?.right.x ?? 1);
  const updateNodeInternals = useUpdateNodeInternals();
  useEffect(() => {
    updateNodeInternals(id);
  }, [id, leftAnchor, rightInset, updateNodeInternals]);
  const shapePadding =
    roundedShape === "diamond"
      ? "px-[18%] py-2"
      : roundedShape === "parallelogram"
        ? "px-[14%] py-2"
        : "px-3 py-2";

  const resizeControls =
    canResize && resizeContext
      ? resizeCorners.map((position) => (
          <NodeResizeControl
            key={position}
            position={position}
            variant={ResizeControlVariant.Handle}
            className="parley-resize-handle nopan"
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
      : null;

  return (
    <div
      className={[
        "relative flex items-center justify-center gap-2",
        isText
          ? "rounded-control border border-transparent px-3 py-2"
          : isEllipse
            ? "rounded-[50%] border px-6 py-2"
            : isShape
              ? shapePadding
              : "rounded-control border border-border-control bg-surface-panel px-3 py-2",
        selected && !isShape ? "outline-2 outline-offset-2 outline-accent" : "",
      ].join(" ")}
      style={{
        width: hasExplicitSize ? "100%" : stencilNodeWidth,
        ...(hasExplicitSize
          ? { height: "100%" }
          : { minHeight: stencilNodeMinHeight }),
        borderColor: isText || roundedShape ? undefined : color,
        backgroundColor: isEllipse
          ? unfilled
            ? "transparent"
            : fill
          : undefined,
      }}
    >
      {outlinePath || (isEllipse && unfilled) ? (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox={outlinePath ? `0 0 ${size.width} ${size.height}` : undefined}
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
        >
          {outlinePath ? (
            <path
              d={outlinePath}
              fill={fill}
              stroke={color ?? "var(--color-border-control)"}
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
          ) : null}
          {unfilled ? (
            outlinePath ? (
              <path d={outlinePath} {...outlineHitTarget} />
            ) : (
              <ellipse
                cx="50%"
                cy="50%"
                rx="50%"
                ry="50%"
                {...outlineHitTarget}
              />
            )
          ) : null}
        </svg>
      ) : null}
      <Handle
        id="left"
        type="source"
        position={Position.Left}
        isConnectable={isConnectable}
        isConnectableStart={isConnectable}
        isConnectableEnd={isConnectable}
        style={{ left: `${leftAnchor * 100}%` }}
      />
      {!isText && !isShape ? (
        <stencil.icon
          aria-hidden="true"
          className="h-6 w-6 shrink-0 text-text-secondary"
        />
      ) : null}
      {(!isShape || data.label !== "") && (
        <div
          className={
            isShape || isText
              ? "relative min-w-0 overflow-hidden text-center"
              : "min-w-0 flex-1 overflow-hidden"
          }
        >
          <span
            className={`block whitespace-pre-wrap break-words text-body font-medium leading-5 text-text-primary ${unfilled ? "parley-unfilled-shape-label" : ""}`}
          >
            {isShape ? data.label : data.label || stencil.name}
          </span>
          {!isShape && !isText && data.label && data.label !== stencil.name ? (
            <span className="block text-helper text-text-secondary">
              {stencil.name}
            </span>
          ) : null}
        </div>
      )}
      <Handle
        id="right"
        type="source"
        position={Position.Right}
        isConnectable={isConnectable}
        isConnectableStart={isConnectable}
        isConnectableEnd={isConnectable}
        style={{ right: `${rightInset * 100}%` }}
      />
      {selected && isShape ? (
        <ViewportPortal>
          <div
            className="parley-shape-selection outline-2 outline-offset-2 outline-accent"
            style={{
              left: positionAbsoluteX,
              top: positionAbsoluteY,
              width: width ?? size.width,
              height: height ?? size.height,
              borderRadius: isEllipse ? "50%" : undefined,
            }}
          >
            {resizeControls}
          </div>
        </ViewportPortal>
      ) : (
        resizeControls
      )}
    </div>
  );
});
