import { memo } from "react";
import {
  BaseEdge,
  Position,
  useStore,
  type EdgeProps,
  type EdgeTypes,
} from "@xyflow/react";
import type { ParleyEdge } from "./document.ts";

type SameSideGeometry = Pick<
  EdgeProps<ParleyEdge>,
  "sourceX" | "sourceY" | "targetX" | "targetY" | "sourcePosition"
>;

export function sameSideEdgePath({
  outsideBoundaryX,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
}: SameSideGeometry & { outsideBoundaryX?: number }): {
  path: string;
  labelX: number;
  labelY: number;
} {
  const left = sourcePosition === Position.Left;
  const outward = left ? -1 : 1;
  const verticalGap = targetY - sourceY;
  const clearance = Math.min(96, Math.max(32, Math.abs(verticalGap) / 3));
  const outside = left ? Math.min : Math.max;
  const handleBoundaryX = outside(sourceX, targetX);
  const outerX =
    outside(handleBoundaryX, outsideBoundaryX ?? handleBoundaryX) +
    outward * clearance;

  // Run horizontally until both endpoints are clear, then turn on the
  // outside. A tapered sweep gives nearly aligned ends a visible curve.
  const shoulderX = outerX - (outward * clearance) / 2;
  const sweep = Math.max(0, 24 - Math.abs(verticalGap));
  const labelY = (sourceY + targetY) / 2 - sweep;
  const joinX = (outward * sweep) / 2;
  const joinY = verticalGap / 4;
  const path = [
    `M ${sourceX},${sourceY} L ${shoulderX},${sourceY}`,
    `C ${outerX},${sourceY} ${outerX - joinX},${labelY - joinY} ${outerX},${labelY}`,
    `C ${outerX + joinX},${labelY + joinY} ${outerX},${targetY} ${shoulderX},${targetY}`,
    `L ${targetX},${targetY}`,
  ].join(" ");
  return { path, labelX: outerX, labelY };
}

const ParleySameSideEdge = memo(function ParleySameSideEdge(
  props: EdgeProps<ParleyEdge>,
) {
  const outsideBoundaryX = useStore(({ nodeLookup }) => {
    const left = props.sourcePosition === Position.Left;
    const outside = left ? Math.min : Math.max;
    const source = nodeLookup.get(props.source);
    const target = nodeLookup.get(props.target);
    if (!source || !target) return outside(props.sourceX, props.targetX);
    const sourceX = source.internals.positionAbsolute.x;
    const targetX = target.internals.positionAbsolute.x;
    if (left) return outside(sourceX, targetX);
    return outside(
      sourceX + (source.measured.width ?? source.width ?? 0),
      targetX + (target.measured.width ?? target.width ?? 0),
    );
  });
  const { path, labelX, labelY } = sameSideEdgePath({
    ...props,
    outsideBoundaryX,
  });
  return (
    <BaseEdge
      id={props.id}
      path={path}
      labelX={labelX}
      labelY={labelY}
      label={props.label}
      {...(props.labelStyle === undefined
        ? {}
        : { labelStyle: props.labelStyle })}
      {...(props.labelShowBg === undefined
        ? {}
        : { labelShowBg: props.labelShowBg })}
      {...(props.labelBgStyle === undefined
        ? {}
        : { labelBgStyle: props.labelBgStyle })}
      {...(props.labelBgPadding === undefined
        ? {}
        : { labelBgPadding: props.labelBgPadding })}
      {...(props.labelBgBorderRadius === undefined
        ? {}
        : { labelBgBorderRadius: props.labelBgBorderRadius })}
      {...(props.style === undefined ? {} : { style: props.style })}
      {...(props.markerStart === undefined
        ? {}
        : { markerStart: props.markerStart })}
      {...(props.markerEnd === undefined ? {} : { markerEnd: props.markerEnd })}
      {...(props.interactionWidth === undefined
        ? {}
        : { interactionWidth: props.interactionWidth })}
    />
  );
});

export const parleyEdgeTypes: EdgeTypes = { "same-side": ParleySameSideEdge };
