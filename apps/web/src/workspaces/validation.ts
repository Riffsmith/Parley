import { authLimits, diagramLimits, workspaceLimits } from "@parley/shared";

/** Mirrors the shared email rule used by registration, login and member add. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type WorkspaceNameValidation =
  { ok: true; value: string } | { ok: false; error: string };

export function validateWorkspaceName(name: string): WorkspaceNameValidation {
  const value = name.trim();
  if (value.length < workspaceLimits.nameMinLength) {
    return { ok: false, error: "Enter a workspace name." };
  }
  if (value.length > workspaceLimits.nameMaxLength) {
    return {
      ok: false,
      error: `Workspace name must be at most ${workspaceLimits.nameMaxLength} characters.`,
    };
  }
  return { ok: true, value };
}

export type DiagramNameValidation =
  { ok: true; value: string } | { ok: false; error: string };

export function validateDiagramName(name: string): DiagramNameValidation {
  const value = name.trim();
  if (value.length < diagramLimits.nameMinLength) {
    return { ok: false, error: "Enter a diagram name." };
  }
  if (value.length > diagramLimits.nameMaxLength) {
    return {
      ok: false,
      error: `Diagram name must be at most ${diagramLimits.nameMaxLength} characters.`,
    };
  }
  return { ok: true, value };
}

export type MemberEmailValidation =
  { ok: true; value: string } | { ok: false; error: string };

/**
 * Normalizes and validates the member email exactly like the server:
 * trim + lowercase, shared maximum length and pattern.
 */
export function validateMemberEmail(email: string): MemberEmailValidation {
  const value = email.trim().toLowerCase();
  if (value.length === 0) {
    return { ok: false, error: "Enter an email address." };
  }
  if (value.length > authLimits.emailMaxLength || !EMAIL_PATTERN.test(value)) {
    return { ok: false, error: "Enter a valid email address." };
  }
  return { ok: true, value };
}
