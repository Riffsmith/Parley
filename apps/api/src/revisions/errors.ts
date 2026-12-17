// Domain errors for named diagram revisions. Routes map these to sanitized
// responses; a missing or inaccessible revision never discloses which
// revision IDs exist in another diagram or workspace.

/** Raised when the addressed revision does not belong to the route's diagram. */
export class RevisionNotFoundError extends Error {
  constructor() {
    super("Diagram revision not found");
    this.name = "RevisionNotFoundError";
  }
}

/** Raised when a documented revision limit is exhausted. */
export class RevisionLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RevisionLimitError";
  }
}
