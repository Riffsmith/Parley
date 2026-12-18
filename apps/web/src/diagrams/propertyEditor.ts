/**
 * Local text state for the Properties label field. Typing stays local until a
 * deliberate commit (Enter without Shift, or blur). A rejected commit leaves
 * the typed value visible for feedback instead of silently reverting it.
 */
export type PropertyTextState = {
  value: string;
  base: string;
  lastSubmitted: string | null;
};

export function createPropertyTextState(value: string): PropertyTextState {
  return { value, base: value, lastSubmitted: null };
}

export function changePropertyText(
  state: PropertyTextState,
  value: string,
): PropertyTextState {
  return { ...state, value };
}

/**
 * Synchronizes an external authoritative/draft value. Clean fields follow the
 * external value. A field with unsent local text keeps that text; once the
 * external value catches up (for example after confirmation) it becomes clean.
 */
export function syncPropertyText(
  state: PropertyTextState,
  external: string,
): PropertyTextState {
  if (external === state.value) {
    return { value: state.value, base: external, lastSubmitted: null };
  }
  if (state.value === state.base) {
    return { value: external, base: external, lastSubmitted: null };
  }
  return state;
}

/**
 * Returns a commit value only when the text is deliberate and new. Repeated
 * blur or Enter events after a failed commit do not resend the same value.
 */
export function commitPropertyText(state: PropertyTextState): {
  state: PropertyTextState;
  commit: string | null;
} {
  if (state.value === state.base || state.value === state.lastSubmitted) {
    return { state, commit: null };
  }
  return {
    state: { ...state, lastSubmitted: state.value },
    commit: state.value,
  };
}

export function propertyLabelKey(
  key: string,
  shiftKey: boolean,
): "commit" | "newline" {
  return key === "Enter" && !shiftKey ? "commit" : "newline";
}

/**
 * Blur normally commits a deliberate label change. During an inspector
 * collapse or breakpoint transition, blur must leave the draft untouched so
 * hiding neither submits nor discards it. Enter commits separately.
 */
export function commitPropertyTextOnBlur(
  state: PropertyTextState,
  suspended: boolean,
): { state: PropertyTextState; commit: string | null } {
  if (suspended) {
    return { state, commit: null };
  }
  return commitPropertyText(state);
}
