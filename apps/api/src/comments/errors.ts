// Domain errors for contextual comment threads. Routes map these to sanitized
// responses; a missing or inaccessible thread never discloses which thread IDs
// exist in another diagram or workspace.

/** Raised when the addressed thread does not belong to the route's diagram. */
export class CommentNotFoundError extends Error {
  constructor() {
    super("Comment thread not found");
    this.name = "CommentNotFoundError";
  }
}

/**
 * Raised when a thread is anchored to an element id that does not exist in
 * the diagram's current graph (checked under the diagram write lock, so a
 * competing delete can never produce a half-valid create).
 */
export class CommentAnchorNotFoundError extends Error {
  constructor() {
    super("Comment anchor not found");
    this.name = "CommentAnchorNotFoundError";
  }
}

/** Raised when a documented comment limit is exhausted. */
export class CommentLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CommentLimitError";
  }
}
