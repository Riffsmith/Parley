import { diagramLimits } from "@parley/shared";
import { isValidCornerRounding } from "./shapeGeometry.ts";

/**
 * Pure state machine for the Corner rounding slider. Pointer movement previews
 * locally and commits only when the adjustment ends; keyboard changes preview
 * and commit each adjustment immediately. Invalid or out-of-range values from
 * the DOM are ignored.
 */
export type RoundingControlState = {
  value: number;
  committed: number;
  pointerActive: boolean;
};

export function createRoundingControlState(
  committed: number,
): RoundingControlState {
  const safe = isValidCornerRounding(committed) ? committed : 0;
  return { value: safe, committed: safe, pointerActive: false };
}

export function beginRoundingPointer(
  state: RoundingControlState,
): RoundingControlState {
  return state.pointerActive ? state : { ...state, pointerActive: true };
}

export function changeRoundingValue(
  state: RoundingControlState,
  value: number,
): { state: RoundingControlState; commit: number | null } {
  if (
    !isValidCornerRounding(value) ||
    value < diagramLimits.cornerRoundingMin ||
    value > diagramLimits.cornerRoundingMax
  ) {
    return { state, commit: null };
  }
  if (state.pointerActive) {
    return { state: { ...state, value }, commit: null };
  }
  if (value === state.committed && value === state.value) {
    return { state, commit: null };
  }
  return {
    state: { value, committed: value, pointerActive: false },
    commit: value === state.committed ? null : value,
  };
}

export function endRoundingPointer(state: RoundingControlState): {
  state: RoundingControlState;
  commit: number | null;
} {
  if (!state.pointerActive) {
    return { state, commit: null };
  }
  const commit = state.value === state.committed ? null : state.value;
  return {
    state: {
      value: state.value,
      committed: state.value,
      pointerActive: false,
    },
    commit,
  };
}

export function cancelRoundingPointer(
  state: RoundingControlState,
): RoundingControlState {
  return {
    value: state.committed,
    committed: state.committed,
    pointerActive: false,
  };
}

export function syncRoundingValue(
  state: RoundingControlState,
  external: number,
): RoundingControlState {
  if (state.pointerActive) {
    return state;
  }
  const safe = isValidCornerRounding(external) ? external : 0;
  if (state.value === safe && state.committed === safe) {
    return state;
  }
  return { value: safe, committed: safe, pointerActive: false };
}
