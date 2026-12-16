// Domain errors for diagram document mutation. Routes map these to sanitized
// status codes; messages never disclose whether a diagram exists for an
// unauthorized user. DiagramNotFoundError stays in ../access/errors.ts so
// retrieval and save paths share one class.

/**
 * Raised when the submitted document.version no longer matches the locked row
 * version, meaning the client saved against a stale load. The service raises
 * it before any update so a losing concurrent save never changes data.
 */
export class DiagramVersionConflictError extends Error {
  constructor() {
    super("Diagram version conflict");
    this.name = "DiagramVersionConflictError";
  }
}
