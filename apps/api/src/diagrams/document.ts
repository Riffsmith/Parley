import type { DiagramDocument } from "@parley/shared";

export const DIAGRAM_SCHEMA_VERSION = 1 as const;
export const INITIAL_DIAGRAM_VERSION = 1;

/**
 * Builds the valid empty document for a newly created diagram. The document's
 * embedded version and the diagrams.version column start equal (1) and will
 * advance together on future accepted mutations.
 */
export function createEmptyDiagramDocument(
  version: number = INITIAL_DIAGRAM_VERSION,
): DiagramDocument {
  return {
    schemaVersion: DIAGRAM_SCHEMA_VERSION,
    version,
    nodes: [],
    edges: [],
  };
}
