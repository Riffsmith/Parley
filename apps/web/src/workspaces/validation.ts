import { workspaceLimits } from "@parley/shared";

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
