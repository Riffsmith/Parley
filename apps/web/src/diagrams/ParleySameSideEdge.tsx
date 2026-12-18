import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  Position,
  getBezierPath,
  useReactFlow,
  useStore,
  type EdgeProps,
  type EdgeTypes,
} from "@xyflow/react";
import {
  diagramLimits,
  type DiagramBendPoint,
  type DiagramEdgeSide,
} from "@parley/shared";
import type { ParleyEdge } from "./document.ts";
import { EdgeRouteContext } from "./edgeRouteContext.ts";
import {
  beginBendDrag,
  bendDragConflicts,
  clampRouteCoordinate,
  cloneBendPoints,
  completeBendDrag,
  insertBendPoint,
  isValidBendPoints,
  moveBendPoint,
  offsetControlFromLabel,
  previewBendDrag,
  removeBendPoint,
  routedEdgePath,
  type BendDragSession,
  type RoutedEdgeGeometry,
} from "./edgeRoute.ts";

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

function edgeSide(
  position: Position | undefined,
  fallback: DiagramEdgeSide,
): DiagramEdgeSide {
  if (position === Position.Left) {
    return "left";
  }
  if (position === Position.Right) {
    return "right";
  }
  return fallback;
}

function formatPoint(point: DiagramBendPoint): string {
  return `${point.x}, ${point.y}`;
}

const ParleyEdge = memo(function ParleyEdge(props: EdgeProps<ParleyEdge>) {
  const routeContext = useContext(EdgeRouteContext);
  const routeContextRef = useRef(routeContext);
  routeContextRef.current = routeContext;
  const reactFlow = useReactFlow();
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

  const storedPoints = useMemo<DiagramBendPoint[]>(
    () =>
      isValidBendPoints(props.data?.bendPoints)
        ? cloneBendPoints(props.data.bendPoints)
        : [],
    [props.data?.bendPoints],
  );
  const storedPointsRef = useRef(storedPoints);
  storedPointsRef.current = storedPoints;
  const storedKey = storedPoints
    .map((point) => `${point.x},${point.y}`)
    .join(";");

  const [drag, setDrag] = useState<BendDragSession | null>(null);
  const dragRef = useRef<BendDragSession | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const gestureActiveRef = useRef(false);
  const focusAfterUpdateRef = useRef<number | null>(null);
  const handleButtonsRef = useRef(new Map<number, HTMLButtonElement>());

  const showEdit =
    routeContext?.editable === true &&
    props.selected === true &&
    props.selectable !== false;

  const isSameSide = props.type === "same-side";
  const sourceSide = edgeSide(props.sourcePosition, "right");
  const targetSide = edgeSide(props.targetPosition, "left");
  const displayPoints = drag?.points ?? storedPoints;
  const hasBendPoints = displayPoints.length > 0;

  let routeGeometry: RoutedEdgeGeometry | null = null;
  let path: string;
  let labelX: number;
  let labelY: number;
  if (hasBendPoints) {
    routeGeometry = routedEdgePath({
      sourceX: props.sourceX,
      sourceY: props.sourceY,
      targetX: props.targetX,
      targetY: props.targetY,
      sourceSide,
      targetSide,
      bendPoints: displayPoints,
    });
    path = routeGeometry.path;
    labelX = routeGeometry.labelX;
    labelY = routeGeometry.labelY;
  } else if (isSameSide) {
    const sameSide = sameSideEdgePath({ ...props, outsideBoundaryX });
    path = sameSide.path;
    labelX = sameSide.labelX;
    labelY = sameSide.labelY;
  } else {
    const [bezierPath, bezierLabelX, bezierLabelY] = getBezierPath({
      sourceX: props.sourceX,
      sourceY: props.sourceY,
      sourcePosition: props.sourcePosition,
      targetX: props.targetX,
      targetY: props.targetY,
      targetPosition: props.targetPosition,
      curvature: props.pathOptions?.curvature,
    });
    path = bezierPath;
    labelX = bezierLabelX;
    labelY = bezierLabelY;
  }

  const endGesture = useCallback(() => {
    if (gestureActiveRef.current) {
      gestureActiveRef.current = false;
      routeContextRef.current?.endRouteEdit();
    }
  }, []);

  const clearDrag = useCallback(() => {
    dragRef.current = null;
    pointerIdRef.current = null;
    setDrag(null);
  }, []);

  const cancelDrag = useCallback(() => {
    clearDrag();
    endGesture();
  }, [clearDrag, endGesture]);

  useEffect(() => {
    return () => {
      if (dragRef.current) {
        dragRef.current = null;
        pointerIdRef.current = null;
        if (gestureActiveRef.current) {
          gestureActiveRef.current = false;
          routeContextRef.current?.endRouteEdit();
        }
      }
    };
  }, []);

  // A remote route change, edge deselection, locking or deletion discards the
  // local preview instead of later overwriting the newer stored route.
  useEffect(() => {
    const session = dragRef.current;
    if (!session) {
      return;
    }
    if (!showEdit || bendDragConflicts(session, storedPointsRef.current)) {
      cancelDrag();
    }
  }, [cancelDrag, showEdit, storedKey]);

  useEffect(() => {
    if (drag === null) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key !== "Escape" || event.isComposing) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      cancelDrag();
    }
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [cancelDrag, drag]);

  useEffect(() => {
    const index = focusAfterUpdateRef.current;
    if (index === null) {
      return;
    }
    focusAfterUpdateRef.current = null;
    if (index < storedPoints.length) {
      handleButtonsRef.current.get(index)?.focus();
    }
  }, [storedPoints]);

  const pointFromEvent = useCallback(
    (event: { clientX: number; clientY: number }): DiagramBendPoint | null => {
      const point = reactFlow.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        return null;
      }
      return {
        x: clampRouteCoordinate(point.x),
        y: clampRouteCoordinate(point.y),
      };
    },
    [reactFlow],
  );

  const commitRoute = useCallback(
    (
      expected: readonly DiagramBendPoint[],
      next: readonly DiagramBendPoint[] | null,
    ): boolean => {
      const committed =
        routeContextRef.current?.commitBendPoints(props.id, expected, next) ??
        false;
      if (!committed) {
        focusAfterUpdateRef.current = null;
      }
      return committed;
    },
    [props.id],
  );

  function handleBendPointerDown(
    index: number,
    event: ReactPointerEvent<HTMLButtonElement>,
  ): void {
    if (!showEdit || dragRef.current !== null || event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const session = beginBendDrag(props.id, index, storedPoints);
    if (session === null) {
      return;
    }
    event.currentTarget.focus({ preventScroll: true });
    pointerIdRef.current = event.pointerId;
    if (typeof event.currentTarget.setPointerCapture === "function") {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is best-effort; window Escape and cancel still work.
      }
    }
    dragRef.current = session;
    setDrag(session);
    if (!gestureActiveRef.current) {
      gestureActiveRef.current = true;
      routeContextRef.current?.beginRouteEdit();
    }
  }

  function handleBendPointerMove(
    index: number,
    event: ReactPointerEvent<HTMLButtonElement>,
  ): void {
    const session = dragRef.current;
    if (
      session === null ||
      session.index !== index ||
      pointerIdRef.current !== event.pointerId
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const point = pointFromEvent(event);
    if (point === null) {
      return;
    }
    const next = previewBendDrag(session, point);
    if (next === session) {
      return;
    }
    dragRef.current = next;
    setDrag(next);
  }

  function finishBendDrag(
    index: number,
    event: ReactPointerEvent<HTMLButtonElement>,
    cancel: boolean,
  ): void {
    const session = dragRef.current;
    if (
      session === null ||
      session.index !== index ||
      pointerIdRef.current !== event.pointerId
    ) {
      return;
    }
    event.stopPropagation();
    if (cancel) {
      cancelDrag();
      return;
    }
    event.preventDefault();
    const releasePoint =
      pointFromEvent(event) ?? session.points[session.index] ?? null;
    const outcome = completeBendDrag(
      session,
      releasePoint,
      storedPointsRef.current,
      true,
    );
    const base = session.base;
    clearDrag();
    endGesture();
    if (outcome.outcome === "commit") {
      commitRoute(base, outcome.points);
    }
    if (
      typeof event.currentTarget.releasePointerCapture === "function" &&
      event.currentTarget.hasPointerCapture(event.pointerId)
    ) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Capture may already be released by the browser.
      }
    }
  }

  function removePointAt(index: number): void {
    if (storedPoints.length === 0) {
      return;
    }
    const next = removeBendPoint(storedPoints, index);
    if (next === null) {
      return;
    }
    const committed = commitRoute(storedPoints, next.length > 0 ? next : null);
    if (committed) {
      focusAfterUpdateRef.current =
        next.length > 0 ? Math.min(index, next.length - 1) : null;
    }
  }

  function handleBendKeyDown(
    index: number,
    event: ReactKeyboardEvent<HTMLButtonElement>,
  ): void {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) {
      return;
    }
    const key = event.key;
    if (
      key === "ArrowLeft" ||
      key === "ArrowRight" ||
      key === "ArrowUp" ||
      key === "ArrowDown"
    ) {
      event.preventDefault();
      if (dragRef.current !== null) {
        return;
      }
      const current = storedPoints[index];
      if (!current) {
        return;
      }
      const step = event.shiftKey ? 1 : 8;
      const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
      const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0;
      const nextPoint = {
        x: clampRouteCoordinate(current.x + dx),
        y: clampRouteCoordinate(current.y + dy),
      };
      const next = moveBendPoint(storedPoints, index, nextPoint);
      if (next === null) {
        return;
      }
      if (commitRoute(storedPoints, next)) {
        focusAfterUpdateRef.current = index;
      }
      return;
    }
    if (key === "Delete" || key === "Backspace") {
      event.preventDefault();
      if (dragRef.current !== null) {
        return;
      }
      removePointAt(index);
      return;
    }
    if (key === "Escape") {
      return;
    }
  }

  function handleBendDoubleClick(
    index: number,
    event: ReactMouseEvent<HTMLButtonElement>,
  ): void {
    event.preventDefault();
    event.stopPropagation();
    if (dragRef.current !== null) {
      return;
    }
    removePointAt(index);
  }

  function handleAddPoint(
    insertIndex: number,
    point: DiagramBendPoint,
    event: ReactMouseEvent<HTMLButtonElement>,
  ): void {
    event.preventDefault();
    event.stopPropagation();
    if (!showEdit || dragRef.current !== null) {
      return;
    }
    const next = insertBendPoint(storedPoints, insertIndex, point);
    if (next === null) {
      return;
    }
    if (commitRoute(storedPoints, next)) {
      focusAfterUpdateRef.current = insertIndex;
    }
  }

  const hasLabel =
    typeof props.label === "string" && props.label.trim().length > 0;
  const labelPoint = { x: labelX, y: labelY };
  const insertionControls: {
    insertIndex: number;
    point: DiagramBendPoint;
    x: number;
    y: number;
  }[] = [];
  if (showEdit && drag === null) {
    if (storedPoints.length > 0 && routeGeometry !== null) {
      for (const anchor of routeGeometry.insertionAnchors) {
        const control = offsetControlFromLabel(anchor, labelPoint, hasLabel);
        insertionControls.push({
          insertIndex: anchor.insertIndex,
          point: { x: anchor.x, y: anchor.y },
          x: control.x,
          y: control.y,
        });
      }
    } else if (storedPoints.length === 0) {
      const tangent = isSameSide
        ? { x: 0, y: 1 }
        : {
            x: props.targetX - props.sourceX,
            y: props.targetY - props.sourceY,
          };
      const control = offsetControlFromLabel(
        { x: labelX, y: labelY, tangentX: tangent.x, tangentY: tangent.y },
        labelPoint,
        hasLabel,
      );
      insertionControls.push({
        insertIndex: 0,
        point: { x: labelX, y: labelY },
        x: control.x,
        y: control.y,
      });
    }
  }

  const editControls =
    showEdit && routeContext ? (
      <EdgeLabelRenderer>
        {displayPoints.map((point, index) => (
          <button
            key={`bend-${props.id}-${index}`}
            ref={(node) => {
              if (node) {
                handleButtonsRef.current.set(index, node);
              } else {
                handleButtonsRef.current.delete(index);
              }
            }}
            type="button"
            aria-label={`Bend point ${index + 1} of ${displayPoints.length} at ${formatPoint(point)}. Use arrow keys to move. Press Delete or Backspace to remove.`}
            title={`Bend point ${index + 1} of ${displayPoints.length}`}
            className="parley-edge-bend nodrag nopan"
            style={{
              transform: `translate(${point.x}px, ${point.y}px) translate(-50%, -50%)`,
            }}
            onPointerDown={(event) => handleBendPointerDown(index, event)}
            onPointerMove={(event) => handleBendPointerMove(index, event)}
            onPointerUp={(event) => finishBendDrag(index, event, false)}
            onPointerCancel={(event) => finishBendDrag(index, event, true)}
            onLostPointerCapture={(event) => {
              const session = dragRef.current;
              if (
                session !== null &&
                session.index === index &&
                pointerIdRef.current === event.pointerId
              ) {
                cancelDrag();
              }
            }}
            onKeyDown={(event) => handleBendKeyDown(index, event)}
            onDoubleClick={(event) => handleBendDoubleClick(index, event)}
            onPointerDownCapture={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            onContextMenu={(event) => event.stopPropagation()}
          >
            <span aria-hidden="true" className="parley-edge-bend-dot" />
          </button>
        ))}
        {insertionControls.map((control) => {
          const atLimit = displayPoints.length >= diagramLimits.maxBendPoints;
          const addLabel =
            displayPoints.length === 0
              ? "Add bend point"
              : `Add bend point on segment ${control.insertIndex + 1} of ${displayPoints.length + 1}`;
          return (
            <button
              key={`add-${props.id}-${control.insertIndex}`}
              type="button"
              aria-label={addLabel}
              title={atLimit ? "Maximum bend points reached" : addLabel}
              disabled={atLimit}
              className="parley-edge-add nodrag nopan"
              style={{
                transform: `translate(${control.x}px, ${control.y}px) translate(-50%, -50%)`,
              }}
              onPointerDown={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Delete" || event.key === "Backspace") {
                  event.preventDefault();
                }
              }}
              onClick={(event) =>
                handleAddPoint(control.insertIndex, control.point, event)
              }
              onContextMenu={(event) => event.stopPropagation()}
            >
              <span aria-hidden="true">+</span>
            </button>
          );
        })}
      </EdgeLabelRenderer>
    ) : null;

  return (
    <>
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
        {...(props.markerEnd === undefined
          ? {}
          : { markerEnd: props.markerEnd })}
        {...(props.interactionWidth === undefined
          ? {}
          : { interactionWidth: props.interactionWidth })}
      />
      {editControls}
    </>
  );
});

export const parleyEdgeTypes: EdgeTypes = {
  default: ParleyEdge,
  "same-side": ParleyEdge,
};
