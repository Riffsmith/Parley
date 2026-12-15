// Domain errors for resource authorization and membership. Routes map these to
// sanitized status codes; services never disclose whether another user's
// resource exists.

export class WorkspaceNotFoundError extends Error {
  constructor() {
    super("Workspace not found");
    this.name = "WorkspaceNotFoundError";
  }
}

export class DiagramNotFoundError extends Error {
  constructor() {
    super("Diagram not found");
    this.name = "DiagramNotFoundError";
  }
}

export class ForbiddenWorkspaceActionError extends Error {
  constructor() {
    super("Only the workspace owner can perform this action");
    this.name = "ForbiddenWorkspaceActionError";
  }
}
