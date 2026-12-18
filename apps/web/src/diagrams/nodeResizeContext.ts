import { createContext } from "react";
import type { NodeGeometry } from "./nodeResize.ts";

/**
 * Editor-only resize wiring for canvas nodes. Read-only previews mount the
 * same renderer without this provider, so they never receive resize handles.
 */
export type NodeResizeContextValue = {
  canResize: boolean;
  onResizeStart: (nodeId: string) => void;
  onResizeEnd: (nodeId: string, geometry: NodeGeometry) => void;
};

export const NodeResizeContext = createContext<NodeResizeContextValue | null>(
  null,
);
