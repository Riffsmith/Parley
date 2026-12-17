// Domain errors for diagram decision notes. Routes map these to sanitized
// responses; an unknown or foreign revision never discloses which revision
// IDs exist in another diagram or workspace.

/** Raised when a linked revision is unknown or belongs to another diagram. */
export class DecisionRevisionNotFoundError extends Error {
  constructor() {
    super("Decision revision not found");
    this.name = "DecisionRevisionNotFoundError";
  }
}

/** Raised when a documented decision limit is exhausted. */
export class DecisionLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DecisionLimitError";
  }
}
