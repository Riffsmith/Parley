/**
 * Bounded reconnect policy for transient live-connection failures. The
 * client schedules at most one retry timer per scoped client (one diagram and
 * account) and discards stale attempt callbacks through its attempt token.
 */

export type RealtimeReconnectPolicy = {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  jitterRatio: number;
};

export type RealtimeReconnectTimers = {
  set: (callback: () => void, delayMs: number) => unknown;
  clear: (handle: unknown) => void;
};

export type RealtimeReconnectOptions = {
  policy?: Partial<RealtimeReconnectPolicy>;
  random?: () => number;
  timers?: Partial<RealtimeReconnectTimers>;
};

export const defaultReconnectPolicy: RealtimeReconnectPolicy = {
  maxAttempts: 4,
  baseDelayMs: 500,
  maxDelayMs: 8000,
  jitterRatio: 0.25,
};

function clampNumber(
  value: number | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(maximum, Math.max(minimum, value));
}

function clampInteger(
  value: number | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    !Number.isInteger(value)
  ) {
    return fallback;
  }
  return Math.min(maximum, Math.max(minimum, value));
}

export function resolveReconnectPolicy(
  overrides: Partial<RealtimeReconnectPolicy> = {},
): RealtimeReconnectPolicy {
  const maxAttempts = clampInteger(
    overrides.maxAttempts,
    defaultReconnectPolicy.maxAttempts,
    0,
    20,
  );
  const baseDelayMs = clampNumber(
    overrides.baseDelayMs,
    defaultReconnectPolicy.baseDelayMs,
    1,
    60_000,
  );
  const maxDelayMs = clampNumber(
    overrides.maxDelayMs,
    defaultReconnectPolicy.maxDelayMs,
    baseDelayMs,
    300_000,
  );
  const jitterRatio = clampNumber(
    overrides.jitterRatio,
    defaultReconnectPolicy.jitterRatio,
    0,
    1,
  );
  return { maxAttempts, baseDelayMs, maxDelayMs, jitterRatio };
}

/**
 * Computes the delay before retry attempt `attempt` (1-based). The
 * exponential base is bounded by `maxDelayMs`, then jitter reduces it by a
 * fraction in [0, jitterRatio] so repeated failures do not synchronize.
 */
export function reconnectDelayMs(
  attempt: number,
  policy: RealtimeReconnectPolicy = defaultReconnectPolicy,
  random: () => number = Math.random,
): number {
  const step = Math.max(1, Math.floor(attempt));
  const exponential = Math.min(
    policy.maxDelayMs,
    policy.baseDelayMs * 2 ** (step - 1),
  );
  const sample = random();
  const clampedSample = Number.isFinite(sample)
    ? Math.min(1, Math.max(0, sample))
    : 0.5;
  const factor = 1 - policy.jitterRatio + policy.jitterRatio * clampedSample;
  return Math.min(
    policy.maxDelayMs,
    Math.max(0, Math.round(exponential * factor)),
  );
}

/**
 * Failure classification shared by the client retry loop and presentation.
 * Expired sessions, denied joins, protocol violations and unsupported close
 * codes are terminal; ordinary transport errors, unexpected closes and
 * transient server join failures are eligible for bounded retry.
 */
export function isTransientRealtimeFailure(failure: {
  reason: string;
  code: string | null;
  closeCode: number | null;
}): boolean {
  if (
    failure.reason === "session-unavailable" ||
    failure.reason === "diagram-deleted" ||
    failure.reason === "access-revoked"
  ) {
    return false;
  }
  if (failure.reason === "join-failed") {
    return failure.code === "INTERNAL_ERROR";
  }
  if (failure.reason === "connection-closed") {
    return (
      failure.closeCode !== 4401 &&
      failure.closeCode !== 4404 &&
      failure.closeCode !== 4403 &&
      failure.closeCode !== 1008 &&
      failure.closeCode !== 1009
    );
  }
  return failure.reason === "connection-error";
}

export const systemReconnectTimers: RealtimeReconnectTimers = {
  set: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  clear: (handle) => {
    globalThis.clearTimeout(
      handle as Parameters<typeof globalThis.clearTimeout>[0],
    );
  },
};
