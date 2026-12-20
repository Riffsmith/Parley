import type { Participant, PresenceState } from "@parley/shared";
import type { DiagramDocument, DiagramOperation } from "@parley/shared";
import {
  DiagramRealtimeClient,
  applyConfirmedOperation,
  createOperationId,
  isTransientRealtimeFailure,
  type ConfirmedDiagram,
  type DiagramOperationInput,
  type RealtimeReconnectOptions,
  type RealtimeResyncReason,
  type RealtimeState,
  type RealtimeSubmitResult,
  type RealtimeTransportFactory,
  type RealtimeUnavailableReason,
} from "../realtime/index.ts";
import { parseDiagramOperationValue } from "../realtime/messages.ts";

/**
 * Editor session controller around the S6A/S7A DiagramRealtimeClient. The
 * socket is the only graph write path. Confirmed state comes only from the
 * client's snapshot/broadcast reducer; local intents are kept as a separate
 * ordered overlay and are never applied to the confirmed graph directly.
 */

export type LiveEditorErrorKind =
  | "conflict"
  | "invalid"
  | "denied"
  | "deleted"
  | "access"
  | "uncertain"
  | "connection"
  | "session"
  | "resync";

export type LiveEditorError = {
  kind: LiveEditorErrorKind;
  code: string;
  message: string;
};

type EntryPhase = "queued" | "sending" | "awaiting-broadcast" | "uncertain";

type PendingEntry = {
  opId: string;
  operation: DiagramOperation;
  phase: EntryPhase;
  acceptedVersion: number | null;
};

/**
 * Separate record of local work that was not part of an authoritative fresh
 * snapshot. Settled entries were acknowledged and are covered by the
 * snapshot version. Unknown entries were sent without a confirmed outcome and
 * are never replayed. Never-sent entries were queued locally and never sent.
 */
export type LiveEditorRecovery = {
  neverSent: readonly DiagramOperation[];
  unknown: readonly DiagramOperation[];
  settled: readonly DiagramOperation[];
  dirtyPropertyText: boolean;
};

export type LiveEditorSnapshot = {
  clientStatus: RealtimeState["status"];
  confirmed: ConfirmedDiagram | null;
  confirmedVersion: number | null;
  document: DiagramDocument | null;
  pendingCount: number;
  pendingOperationIds: readonly string[];
  saving: boolean;
  saved: boolean;
  error: LiveEditorError | null;
  notice: string | null;
  recovery: LiveEditorRecovery | null;
  recoveryUnconfirmedCount: number;
  reconnectAttempt: number | null;
  reconnectMaxAttempts: number | null;
  unavailableReason: RealtimeUnavailableReason | null;
  unavailableCode: string | null;
  unavailableMessage: string | null;
  closeCode: number | null;
  resyncReason: RealtimeResyncReason | null;
  canEdit: boolean;
  canResync: boolean;
  canReconnect: boolean;
  sessionExpired: boolean;
};

export type LiveDiagramEditorOptions = {
  workspaceId: string;
  diagramId: string;
  userId: string;
  transportFactory?: RealtimeTransportFactory;
  getActiveUserId?: () => string | null;
  onSessionExpired?: (expectedUserId: string) => void;
  reconnect?: RealtimeReconnectOptions | false;
};

function operationInput(operation: DiagramOperation): DiagramOperationInput {
  switch (operation.kind) {
    case "node.create":
      return {
        opId: operation.opId,
        kind: operation.kind,
        payload: operation.payload,
      };
    case "node.move":
      return {
        opId: operation.opId,
        kind: operation.kind,
        payload: operation.payload,
      };
    case "node.patch":
      return {
        opId: operation.opId,
        kind: operation.kind,
        payload: operation.payload,
      };
    case "node.delete":
      return {
        opId: operation.opId,
        kind: operation.kind,
        payload: operation.payload,
      };
    case "edge.create":
      return {
        opId: operation.opId,
        kind: operation.kind,
        payload: operation.payload,
      };
    case "edge.patch":
      return {
        opId: operation.opId,
        kind: operation.kind,
        payload: operation.payload,
      };
    case "edge.delete":
      return {
        opId: operation.opId,
        kind: operation.kind,
        payload: operation.payload,
      };
  }
}

/**
 * Builds the visible draft by applying local unconfirmed operations on top of
 * the authoritative confirmed document. Operations that no longer apply are
 * skipped rather than corrupting the draft; the server remains authoritative.
 */
export function buildDraftDocument(
  confirmed: DiagramDocument,
  entries: readonly Pick<PendingEntry, "operation">[],
): DiagramDocument {
  let document = confirmed;
  for (const entry of entries) {
    const next = applyConfirmedOperation(document, entry.operation);
    if (next !== null) {
      document = { ...next, version: confirmed.version };
    }
  }
  return document;
}

function recoveryUnconfirmedCount(recovery: LiveEditorRecovery | null): number {
  if (!recovery) {
    return 0;
  }
  return (
    recovery.neverSent.length +
    recovery.unknown.length +
    (recovery.dirtyPropertyText ? 1 : 0)
  );
}

function buildRecoveryNotice(recovery: LiveEditorRecovery): string | null {
  const parts: string[] = [];
  if (recovery.unknown.length === 1) {
    parts.push("1 change may not have been saved and was not reapplied.");
  } else if (recovery.unknown.length > 1) {
    parts.push(
      `${recovery.unknown.length} changes may not have been saved and were not reapplied.`,
    );
  }
  if (recovery.neverSent.length === 1) {
    parts.push("1 change was not sent and was not reapplied.");
  } else if (recovery.neverSent.length > 1) {
    parts.push(
      `${recovery.neverSent.length} changes were not sent and were not reapplied.`,
    );
  }
  if (recovery.dirtyPropertyText) {
    parts.push("Your unsaved property text is still in Properties.");
  }
  if (parts.length === 0) {
    return null;
  }
  return `Recovered the latest diagram. ${parts.join(" ")} Review the diagram and reapply any change you still need.`;
}

export class LiveDiagramEditor {
  readonly workspaceId: string;
  readonly diagramId: string;
  readonly userId: string;

  private readonly client: DiagramRealtimeClient;
  private readonly onSessionExpired:
    ((expectedUserId: string) => void) | undefined;

  private readonly listeners = new Set<
    (snapshot: LiveEditorSnapshot) => void
  >();
  private entries: PendingEntry[] = [];
  private blocked = false;
  private error: LiveEditorError | null = null;
  private notice: string | null = null;
  private recovery: LiveEditorRecovery | null = null;
  private propertyTextDirty = false;
  private saved = false;
  private sessionExpired = false;
  private sessionNotified = false;
  private started = false;
  private stopped = false;
  private lastClientStatus: RealtimeState["status"] = "idle";
  private unsubscribe: (() => void) | null = null;

  constructor(options: LiveDiagramEditorOptions) {
    this.workspaceId = options.workspaceId;
    this.diagramId = options.diagramId;
    this.userId = options.userId;
    this.onSessionExpired = options.onSessionExpired;
    this.client = new DiagramRealtimeClient({
      workspaceId: options.workspaceId,
      diagramId: options.diagramId,
      userId: options.userId,
      ...(options.transportFactory
        ? { transportFactory: options.transportFactory }
        : {}),
      ...(options.getActiveUserId
        ? { getActiveUserId: options.getActiveUserId }
        : {}),
      // Automatic recovery is enabled by default for the live editor. Tests
      // can inject a policy, clock, or disable it with false.
      reconnect:
        options.reconnect === false ? false : (options.reconnect ?? {}),
    });
  }

  start(): void {
    if (this.started || this.stopped) {
      return;
    }
    this.started = true;
    this.unsubscribe = this.client.subscribe((state) =>
      this.handleClientState(state),
    );
    this.client.connect();
    this.emit();
  }

  stop(): void {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.client.disconnect();
    this.entries = [];
    this.recovery = null;
    this.propertyTextDirty = false;
    this.blocked = false;
    this.error = null;
    this.notice = null;
    this.saved = false;
    this.listeners.clear();
  }

  subscribePresence(
    listener: (
      participants: readonly Participant[],
      selfConnectionId: string | null,
    ) => void,
  ): () => void {
    return this.client.subscribePresence(listener);
  }

  updatePresence(update: Partial<PresenceState>): void {
    this.client.updatePresence(update);
  }

  subscribe(listener: (snapshot: LiveEditorSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): LiveEditorSnapshot {
    const state = this.client.getState();
    const confirmed = this.client.getConfirmed();
    const document = confirmed
      ? buildDraftDocument(confirmed.document, this.entries)
      : null;
    const ready = state.status === "ready";
    const canEdit =
      ready && !this.blocked && !this.sessionExpired && !this.stopped;
    const canResync =
      !this.sessionExpired &&
      !this.stopped &&
      (state.status === "resync-required" ||
        (ready && (this.blocked || this.error !== null)));
    const canReconnect =
      !this.sessionExpired &&
      !this.stopped &&
      state.status === "unavailable" &&
      isTransientRealtimeFailure({
        reason: state.reason,
        code: state.code,
        closeCode: state.closeCode,
      });

    return {
      clientStatus: state.status,
      confirmed,
      confirmedVersion: confirmed?.version ?? null,
      document,
      pendingCount: this.entries.length,
      pendingOperationIds: this.entries.map((entry) => entry.opId),
      saving: ready && this.entries.length > 0 && this.error === null,
      saved:
        this.saved && this.entries.length === 0 && this.error === null && ready,
      error: this.error,
      notice: this.notice,
      recovery: this.recovery,
      recoveryUnconfirmedCount: recoveryUnconfirmedCount(this.recovery),
      reconnectAttempt: state.status === "reconnecting" ? state.attempt : null,
      reconnectMaxAttempts:
        state.status === "reconnecting" ? state.maxAttempts : null,
      unavailableReason: state.status === "unavailable" ? state.reason : null,
      unavailableCode: state.status === "unavailable" ? state.code : null,
      unavailableMessage: state.status === "unavailable" ? state.message : null,
      closeCode: state.status === "unavailable" ? state.closeCode : null,
      resyncReason: state.status === "resync-required" ? state.reason : null,
      canEdit,
      canResync,
      canReconnect,
      sessionExpired: this.sessionExpired,
    };
  }

  /**
   * Queues one local intent. Operation IDs are generated here and preserved
   * for the lifetime of the entry; the controller never reuses an ID.
   */
  enqueue(input: DiagramOperationInput): boolean {
    if (this.stopped || !this.getSnapshot().canEdit) {
      return false;
    }
    const opId =
      "opId" in input && typeof input.opId === "string"
        ? input.opId
        : createOperationId();
    if (this.entries.some((entry) => entry.opId === opId)) {
      return false;
    }
    const operation = parseDiagramOperationValue({
      opId,
      kind: input.kind,
      payload: input.payload,
    });
    if (!operation) {
      this.error = {
        kind: "invalid",
        code: "INVALID_OPERATION",
        message: "This change is not valid and was not sent.",
      };
      this.saved = false;
      this.emit();
      return false;
    }
    this.entries.push({
      opId,
      operation,
      phase: "queued",
      acceptedVersion: null,
    });
    this.saved = false;
    if (this.recovery === null) {
      this.notice = null;
    }
    this.emit();
    this.pump();
    return true;
  }

  enqueueAll(inputs: readonly DiagramOperationInput[]): number {
    let count = 0;
    for (const input of inputs) {
      if (!this.enqueue(input)) {
        break;
      }
      count += 1;
    }
    return count;
  }

  /** Explicit resync through the documented join path. Never automatic. */
  resync(): boolean {
    if (this.stopped) {
      return false;
    }
    const state = this.client.getState();
    if (state.status !== "ready" && state.status !== "resync-required") {
      return false;
    }
    const started = this.client.resync();
    if (started) {
      this.error = null;
      this.emit();
    }
    return started;
  }

  /** Manual Retry after automatic attempts are exhausted. */
  reconnect(): boolean {
    if (this.stopped || this.sessionExpired) {
      return false;
    }
    const state = this.client.getState();
    if (state.status !== "unavailable") {
      return false;
    }
    if (
      !isTransientRealtimeFailure({
        reason: state.reason,
        code: state.code,
        closeCode: state.closeCode,
      })
    ) {
      return false;
    }
    const started = this.client.connect();
    if (started) {
      this.error = null;
      this.blocked = false;
      this.emit();
    }
    return started;
  }

  /**
   * Tracks whether the Properties label field holds unsent text. The text
   * itself stays in the inspector; the controller records that dirty text was
   * present when a fresh snapshot replaced the graph so the recovery notice
   * can distinguish it from queued or sent operations.
   */
  setPropertyTextDirty(dirty: boolean): void {
    if (this.stopped || this.propertyTextDirty === dirty) {
      return;
    }
    this.propertyTextDirty = dirty;
    if (this.recovery && this.recovery.dirtyPropertyText !== dirty) {
      const next: LiveEditorRecovery = {
        ...this.recovery,
        dirtyPropertyText: dirty,
      };
      this.recovery = next;
      this.notice = buildRecoveryNotice(next);
      this.emit();
    }
  }

  /** Explicitly dismisses the recovery notice and its historical record. */
  dismissRecovery(): boolean {
    if (this.stopped || this.recovery === null) {
      return false;
    }
    this.recovery = null;
    this.notice = null;
    this.emit();
    return true;
  }

  private handleClientState(state: RealtimeState): void {
    if (this.stopped) {
      return;
    }
    const previousStatus = this.lastClientStatus;
    this.lastClientStatus = state.status;

    if (state.status === "unavailable") {
      this.markInFlightUncertain();
      this.saved = false;
      if (state.reason === "session-unavailable") {
        this.sessionExpired = true;
        this.clearLocalDrafts();
        this.error = {
          kind: "session",
          code: state.code ?? "UNAUTHENTICATED",
          message: state.message,
        };
        this.notifySessionExpired();
      } else if (state.reason === "diagram-deleted") {
        this.clearLocalDrafts();
        this.error = {
          kind: "deleted",
          code: state.code ?? "DELETED",
          message: "Diagram no longer available.",
        };
      } else if (state.reason === "access-revoked") {
        this.clearLocalDrafts();
        this.error = {
          kind: "access",
          code: state.code ?? "ACCESS_REVOKED",
          message:
            state.message || "Your access to this workspace was removed.",
        };
      } else if (state.reason === "join-failed") {
        if (state.code === "NOT_FOUND") {
          this.clearLocalDrafts();
        }
        this.error = {
          kind: "denied",
          code: state.code ?? "JOIN_FAILED",
          message:
            state.code === "NOT_FOUND"
              ? "Diagram not found or you do not have access."
              : state.message,
        };
      } else {
        this.error = {
          kind: "connection",
          code: state.code ?? "CONNECTION",
          message: state.message,
        };
      }
      this.emit();
      return;
    }

    if (state.status === "resync-required") {
      this.markInFlightUncertain();
      this.saved = false;
      this.error = {
        kind: "resync",
        code: "RESYNC_REQUIRED",
        message:
          "The diagram is out of sync. Resync to load the latest version.",
      };
      this.emit();
      return;
    }

    if (state.status === "reconnecting") {
      this.markInFlightUncertain();
      this.saved = false;
      this.error = null;
      this.emit();
      return;
    }

    if (state.status === "connecting") {
      this.markInFlightUncertain();
      this.emit();
      return;
    }

    if (state.status === "ready") {
      const confirmed = state.confirmed;
      const freshSnapshot =
        previousStatus === "connecting" ||
        previousStatus === "idle" ||
        previousStatus === "reconnecting";
      if (freshSnapshot) {
        this.reconcileFreshSnapshot(confirmed);
        this.emit();
        this.pump();
        return;
      }

      const hadEntries = this.entries.length > 0;
      this.removeConfirmedEntries(confirmed.version);
      if (hadEntries && this.entries.length === 0 && this.error === null) {
        this.saved = true;
      }
      this.emit();
      this.pump();
      return;
    }

    this.emit();
  }

  private handleSubmitResult(opId: string, result: RealtimeSubmitResult): void {
    if (this.stopped) {
      return;
    }
    const index = this.entries.findIndex((entry) => entry.opId === opId);
    if (index === -1) {
      return;
    }
    const entry = this.entries[index]!;

    if (result.status === "committed") {
      entry.acceptedVersion = result.receipt.version;
      const confirmed = this.client.getConfirmed();
      if (confirmed && confirmed.version >= result.receipt.version) {
        this.entries.splice(index, 1);
        this.markSavedIfSettled();
      } else {
        entry.phase = "awaiting-broadcast";
      }
      this.emit();
      this.pump();
      return;
    }

    const { code, message, retryable } = result.error;
    if (code === "DELETED") {
      // The diagram was deleted before this edit committed. Never report it
      // as saved and never replay it against the missing diagram.
      this.clearLocalDrafts();
      this.saved = false;
      this.error = {
        kind: "deleted",
        code,
        message: "Diagram no longer available.",
      };
      this.emit();
      return;
    }

    if (code === "ACCESS_REVOKED") {
      // Workspace access was revoked before this edit committed. Discard the
      // inaccessible graph and pending edits, and never report them as saved.
      this.clearLocalDrafts();
      this.saved = false;
      this.error = {
        kind: "access",
        code,
        message: message || "Your access to this workspace was removed.",
      };
      this.emit();
      return;
    }

    if (code === "SESSION_UNAVAILABLE" || code === "UNAUTHENTICATED") {
      entry.phase = "uncertain";
      this.sessionExpired = true;
      this.clearLocalDrafts();
      this.error = { kind: "session", code, message };
      this.notifySessionExpired();
      this.emit();
      return;
    }

    if (
      retryable ||
      code === "RESYNC_REQUIRED" ||
      code === "CONNECTION_CLOSED" ||
      code === "CONNECTION_ERROR" ||
      code === "INTERNAL_ERROR" ||
      code === "NOT_READY" ||
      code === "DISCONNECTED"
    ) {
      entry.phase = "uncertain";
      this.blocked = true;
      this.saved = false;
      this.error = {
        kind: code === "RESYNC_REQUIRED" ? "resync" : "uncertain",
        code,
        message:
          code === "INTERNAL_ERROR"
            ? "The server could not confirm this change. Resync to check the latest diagram."
            : message,
      };
      this.emit();
      return;
    }

    // A definite rejection is not applied locally. The error stays visible
    // and the queue waits for an explicit resync before sending more.
    if (code === "NOT_FOUND") {
      this.clearLocalDrafts();
      this.blocked = false;
    } else {
      this.entries.splice(index, 1);
      this.blocked = true;
    }
    this.saved = false;
    if (code === "CONFLICT") {
      this.error = {
        kind: "conflict",
        code,
        message:
          "This change conflicts with the current diagram. Resync to load the latest version.",
      };
    } else if (code === "NOT_FOUND") {
      this.error = {
        kind: "denied",
        code,
        message: "Diagram not found or you do not have access.",
      };
    } else if (code === "INVALID_OPERATION") {
      this.error = {
        kind: "invalid",
        code,
        message: "This change is not valid and was not saved.",
      };
    } else {
      this.error = { kind: "invalid", code, message };
    }
    this.emit();
  }

  private reconcileFreshSnapshot(confirmed: ConfirmedDiagram): void {
    const previous = this.entries;
    this.entries = [];
    this.blocked = false;
    this.error = null;
    this.saved = false;
    const hadDirtyPropertyText = this.propertyTextDirty;
    if (previous.length === 0 && !hadDirtyPropertyText) {
      return;
    }

    const neverSent: DiagramOperation[] = [];
    const unknown: DiagramOperation[] = [];
    const settled: DiagramOperation[] = [];
    for (const entry of previous) {
      if (entry.phase === "queued") {
        neverSent.push(entry.operation);
      } else if (
        entry.acceptedVersion !== null &&
        confirmed.version >= entry.acceptedVersion
      ) {
        // The server acknowledged this exact operation at a committed
        // version and the fresh snapshot includes that version.
        settled.push(entry.operation);
      } else {
        // Sending/uncertain operations have an unknown outcome. Never infer
        // success from graph similarity or replay them automatically.
        unknown.push(entry.operation);
      }
    }

    const merged: LiveEditorRecovery = {
      neverSent: [...(this.recovery?.neverSent ?? []), ...neverSent],
      unknown: [...(this.recovery?.unknown ?? []), ...unknown],
      settled: [...(this.recovery?.settled ?? []), ...settled],
      dirtyPropertyText:
        (this.recovery?.dirtyPropertyText ?? false) || hadDirtyPropertyText,
    };
    this.recovery = merged;
    this.notice = buildRecoveryNotice(merged);
  }

  private clearLocalDrafts(): void {
    this.entries = [];
    this.recovery = null;
    this.propertyTextDirty = false;
    this.notice = null;
    this.blocked = false;
    this.saved = false;
  }

  private pump(): void {
    if (this.stopped || this.blocked) {
      return;
    }
    if (this.client.getState().status !== "ready") {
      return;
    }
    if (
      this.entries.some(
        (entry) =>
          entry.phase === "sending" || entry.phase === "awaiting-broadcast",
      )
    ) {
      return;
    }
    const next = this.entries.find((entry) => entry.phase === "queued");
    if (!next) {
      return;
    }
    next.phase = "sending";
    this.emit();
    void this.client
      .submit(operationInput(next.operation))
      .then((result) => this.handleSubmitResult(next.opId, result));
  }

  private removeConfirmedEntries(version: number): void {
    this.entries = this.entries.filter(
      (entry) =>
        entry.acceptedVersion === null || entry.acceptedVersion > version,
    );
  }

  private markSavedIfSettled(): void {
    if (
      this.entries.length === 0 &&
      this.error === null &&
      this.client.getState().status === "ready"
    ) {
      this.saved = true;
    }
  }

  private markInFlightUncertain(): void {
    for (const entry of this.entries) {
      if (entry.phase === "sending") {
        entry.phase = "uncertain";
      }
    }
  }

  private notifySessionExpired(): void {
    if (this.sessionNotified) {
      return;
    }
    this.sessionNotified = true;
    this.onSessionExpired?.(this.userId);
  }

  private emit(): void {
    if (this.stopped) {
      return;
    }
    const snapshot = this.getSnapshot();
    for (const listener of [...this.listeners]) {
      listener(snapshot);
    }
  }
}
