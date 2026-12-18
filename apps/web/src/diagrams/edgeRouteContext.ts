import { createContext } from "react";
import type { DiagramBendPoint } from "@parley/shared";

/**
 * Editor-only bend-point wiring for canvas connections. Read-only revision
 * previews mount the same edge renderer without this provider, so they never
 * receive edit handles or a write path.
 */
export type EdgeRouteContextValue = {
  editable: boolean;
  commitBendPoints: (
    edgeId: string,
    expected: readonly DiagramBendPoint[],
    next: readonly DiagramBendPoint[] | null,
  ) => boolean;
  beginRouteEdit: () => void;
  endRouteEdit: () => void;
};

export const EdgeRouteContext = createContext<EdgeRouteContextValue | null>(
  null,
);
