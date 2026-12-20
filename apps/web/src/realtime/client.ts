import { realtimeLimits } from "@parley/shared";
import type {
  DiagramDocument,
  DiagramOperation,
  DiagramOperationReceipt,
  Participant,
  PresenceState,
  RealtimeParticipantMessage,
  RealtimeAckMessage,
  RealtimeBroadcastMessage,
  RealtimeErrorCode,
  RealtimeErrorMessage,
  RealtimeJoinMessage,
  RealtimeLeaveMessage,
  RealtimeOperationMessage,
  RealtimeSnapshotMessage,
} from "@parley/shared";
import { applyConfirmedOperation } from "./model.ts";
import {
  areOperationsEqual,
  createOperationId,
  isValidOperationId,
  parseDiagramOperationValue,
  parseServerFrame,
} from "./messages.ts";
import {
  isTransientRealtimeFailure,
  reconnectDelayMs,
  resolveReconnectPolicy,
  systemReconnectTimers,
  type RealtimeReconnectOptions,
  type RealtimeReconnectPolicy,
  type RealtimeReconnectTimers,
} from "./reconnect.ts";

/**
 * Typed realtime client and confirmed-state model. The transport is
 * injectable so non-browser tests can drive the exact wire contract. S7A adds
 * an opt-in bounded retry loop for transient failures; presence and HTTP
 * fallback remain out of scope.
 */

const PRESENCE_INTERVAL_MS = 100;
const CURSOR_IDLE_MS = 5_000;

const presenceEncoder = new TextEncoder();

function encodePresence(presence: PresenceState): string {
  const frame = JSON.stringify({ type: "presence", ...presence });
  if (
    presenceEncoder.encode(frame).byteLength <= realtimeLimits.maxFrameBytes
  ) {
    return frame;
  }
  // Presence is best-effort. Keep large selections within the same frame
  // budget as other messages so selection alone cannot close the socket.
  const bounded = {
    type: "presence",
    cursor: presence.cursor,
    nodeIds: [] as string[],
    edgeIds: [] as string[],
  };
  let remaining =
    realtimeLimits.maxFrameBytes -
    presenceEncoder.encode(JSON.stringify(bounded)).byteLength;
  for (const kind of ["nodeIds", "edgeIds"] as const) {
    for (const id of presence[kind]) {
      const size = presenceEncoder.encode(JSON.stringify(id)).byteLength + 1;
      if (size > remaining) {
        break;
      }
      bounded[kind].push(id);
      remaining -= size;
    }
  }
  return JSON.stringify(bounded);
}

type PresenceListener = (
  participants: readonly Participant[],
  selfConnectionId: string | null,
) => void;

export type ConfirmedDiagram = {
  workspaceId: string;
  diagramId: string;
  version: number;
  document: DiagramDocument;
};

export type RealtimeUnavailableReason =
  | "connection-error"
  | "connection-closed"
  | "join-failed"
  | "session-unavailable"
  | "diagram-deleted"
  | "access-revoked";

// Mirrors REALTIME_DIAGRAM_DELETED_CLOSE_CODE in the API protocol. The close
// code is a fallback for clients whose DELETED error frame was not received.
const DIAGRAM_DELETED_CLOSE_CODE = 4404;

// Mirrors REALTIME_ACCESS_REVOKED_CLOSE_CODE in the API protocol. The close
// code is a fallback for clients whose ACCESS_REVOKED error frame was lost.
const ACCESS_REVOKED_CLOSE_CODE = 4403;

export type RealtimeResyncReason =
  | "version-gap"
  | "stale-version"
  | "malformed-message"
  | "operation-apply-failed"
  | "server-state";

export type RealtimeState =
  | { status: "idle" }
  | { status: "connecting"; workspaceId: string; diagramId: string }
  | {
      status: "reconnecting";
      workspaceId: string;
      diagramId: string;
      attempt: number;
      maxAttempts: number;
      confirmed: ConfirmedDiagram | null;
      reason: RealtimeUnavailableReason;
      closeCode: number | null;
    }
  | { status: "ready"; confirmed: ConfirmedDiagram }
  | {
      status: "unavailable";
      reason: RealtimeUnavailableReason;
      code: string | null;
      message: string;
      closeCode: number | null;
    }
  | {
      status: "resync-required";
      reason: RealtimeResyncReason;
      confirmed: ConfirmedDiagram | null;
    };

export type RealtimeClientErrorCode =
  | "NOT_READY"
  | "INVALID_OPERATION_ID"
  | "INVALID_OPERATION"
  | "DUPLICATE_OPERATION_ID"
  | "OPERATION_ID_REUSED"
  | "PROTOCOL_ERROR"
  | "CONNECTION_ERROR"
  | "CONNECTION_CLOSED"
  | "DISCONNECTED"
  | "RESYNC_REQUIRED"
  | "SESSION_UNAVAILABLE";

export type RealtimeSubmitError = {
  code: RealtimeErrorCode | RealtimeClientErrorCode;
  message: string;
  retryable: boolean;
};

export type RealtimeSubmitResult =
  | {
      status: "committed";
      opId: string;
      receipt: DiagramOperationReceipt;
      replayed: boolean;
    }
  | {
      status: "rejected";
      opId: string;
      error: RealtimeSubmitError;
    };

type OperationPayloads = {
  [Kind in DiagramOperation["kind"]]: Extract<
    DiagramOperation,
    { kind: Kind }
  >["payload"];
};

export type DiagramOperationInput = {
  [Kind in DiagramOperation["kind"]]: {
    opId?: string;
    kind: Kind;
    payload: OperationPayloads[Kind];
  };
}[DiagramOperation["kind"]];

export type RealtimeTransportHandlers = {
  onOpen: () => void;
  onMessage: (data: unknown) => void;
  onError: () => void;
  onClose: (info: { code: number; reason: string }) => void;
};

export type RealtimeTransport = {
  send: (raw: string) => void;
  close: (code?: number, reason?: string) => void;
};

export type RealtimeTransportFactory = (
  handlers: RealtimeTransportHandlers,
) => RealtimeTransport;

export type BrowserLocationLike = {
  protocol: string;
  host: string;
};

/**
 * Same-origin WebSocket address. Session identity travels only in the
 * browser's existing same-origin cookie on the upgrade request.
 */
export function browserRealtimeUrl(
  location: BrowserLocationLike | undefined = globalThis.location,
): string {
  if (!location) {
    throw new Error("A browser location is required for the realtime URL");
  }
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${location.host}/ws`;
}

export function createBrowserTransportFactory(
  options: { url?: string } = {},
): RealtimeTransportFactory {
  return (handlers: RealtimeTransportHandlers): RealtimeTransport => {
    const socket = new WebSocket(options.url ?? browserRealtimeUrl());
    socket.onopen = () => handlers.onOpen();
    socket.onmessage = (event: MessageEvent<unknown>) =>
      handlers.onMessage(event.data);
    socket.onerror = () => handlers.onError();
    socket.onclose = (event: CloseEvent) =>
      handlers.onClose({ code: event.code, reason: event.reason });
    return {
      send: (raw: string) => {
        socket.send(raw);
      },
      close: (code?: number, reason?: string) => {
        socket.close(code, reason);
      },
    };
  };
}

export const browserRealtimeTransportFactory = createBrowserTransportFactory();

export type DiagramRealtimeClientOptions = {
  workspaceId: string;
  diagramId: string;
  userId: string;
  transportFactory?: RealtimeTransportFactory;
  /**
   * Optional guard for S6B: return the currently authenticated user ID. When
   * it stops matching this client's session, inbound events from the old
   * connection are ignored and can never mutate this client's state.
   */
  getActiveUserId?: () => string | null;
  /**
   * Bounded retry for transient connection failures. Omit or pass false to
   * keep the original manual-only lifecycle; pass `{}` to enable the default
   * policy. LiveDiagramEditor enables it by default.
   */
  reconnect?: RealtimeReconnectOptions | false;
};

type PendingOperation = {
  operation: DiagramOperation;
  resolve: (result: RealtimeSubmitResult) => void;
};

type UnavailableFailure = {
  reason: RealtimeUnavailableReason;
  code: string | null;
  message: string;
  closeCode: number | null;
};

function rejected(
  opId: string,
  code: RealtimeSubmitError["code"],
  message: string,
  retryable: boolean,
): RealtimeSubmitResult {
  return { status: "rejected", opId, error: { code, message, retryable } };
}

export class DiagramRealtimeClient {
  readonly workspaceId: string;
  readonly diagramId: string;
  readonly userId: string;

  private readonly transportFactory: RealtimeTransportFactory;
  private readonly getActiveUserId: (() => string | null) | undefined;
  private readonly reconnectPolicy: RealtimeReconnectPolicy | null;
  private readonly reconnectRandom: () => number;
  private readonly reconnectTimers: RealtimeReconnectTimers;

  private state: RealtimeState = { status: "idle" };
  private confirmed: ConfirmedDiagram | null = null;
  private readonly listeners = new Set<(state: RealtimeState) => void>();

  private transport: RealtimeTransport | null = null;
  private transportOpen = false;
  private attempt = 0;
  private retryTimer: unknown | null = null;
  private retryAttempt = 0;

  private readonly pending = new Map<string, PendingOperation>();
  private readonly usedOperationIds = new Set<string>();
  private readonly retryableOperationIds = new Set<string>();

  constructor(options: DiagramRealtimeClientOptions) {
    this.workspaceId = options.workspaceId;
    this.diagramId = options.diagramId;
    this.userId = options.userId;
    this.transportFactory =
      options.transportFactory ?? browserRealtimeTransportFactory;
    this.getActiveUserId = options.getActiveUserId;

    const reconnect = options.reconnect;
    if (reconnect === undefined || reconnect === false) {
      this.reconnectPolicy = null;
      this.reconnectRandom = Math.random;
      this.reconnectTimers = systemReconnectTimers;
    } else {
      this.reconnectPolicy = resolveReconnectPolicy(reconnect.policy);
      this.reconnectRandom = reconnect.random ?? Math.random;
      this.reconnectTimers = {
        set: reconnect.timers?.set ?? systemReconnectTimers.set,
        clear: reconnect.timers?.clear ?? systemReconnectTimers.clear,
      };
    }
  }

  private participants = new Map<string, Participant>();
  private ownConnectionId: string | null = null;
  private presenceListeners = new Set<PresenceListener>();
  private outgoingPresence: PresenceState = {
    cursor: null,
    nodeIds: [],
    edgeIds: [],
  };
  private presenceTimer: ReturnType<typeof setTimeout> | undefined;
  private cursorIdleTimer: ReturnType<typeof setTimeout> | undefined;

  subscribePresence(listener: PresenceListener): () => void {
    this.presenceListeners.add(listener);
    return () => {
      this.presenceListeners.delete(listener);
    };
  }

  updatePresence(update: Partial<PresenceState>): void {
    if (
      this.state.status !== "ready" ||
      !this.ownConnectionId ||
      !this.isSessionCurrent()
    ) {
      return;
    }
    this.outgoingPresence = { ...this.outgoingPresence, ...update };
    if (update.cursor !== undefined) {
      clearTimeout(this.cursorIdleTimer);
      if (update.cursor !== null) {
        this.cursorIdleTimer = setTimeout(
          () => this.updatePresence({ cursor: null }),
          CURSOR_IDLE_MS,
        );
      }
    }
    this.presenceTimer ??= setTimeout(() => {
      this.presenceTimer = undefined;
      if (
        this.state.status !== "ready" ||
        !this.isSessionCurrent() ||
        !this.transportOpen
      ) {
        return;
      }
      try {
        this.transport?.send(encodePresence(this.outgoingPresence));
      } catch {
        this.handleTransportError(this.attempt);
      }
    }, PRESENCE_INTERVAL_MS);
  }

  private emitPresence(): void {
    const participants = [...this.participants.values()];
    for (const listener of this.presenceListeners) {
      listener(participants, this.ownConnectionId);
    }
  }

  private clearPresence(): void {
    clearTimeout(this.presenceTimer);
    clearTimeout(this.cursorIdleTimer);
    this.presenceTimer = undefined;
    this.cursorIdleTimer = undefined;
    this.outgoingPresence = { cursor: null, nodeIds: [], edgeIds: [] };
    this.ownConnectionId = null;
    if (this.participants.size > 0) {
      this.participants.clear();
      this.emitPresence();
    }
  }

  private handlePresence(message: RealtimeParticipantMessage): void {
    if (this.state.status !== "ready" || message.diagramId !== this.diagramId) {
      return;
    }
    if (message.type === "participants") {
      const own = message.participants.find(
        (participant) =>
          participant.connectionId === message.selfConnectionId &&
          participant.userId === this.userId,
      );
      if (!own) {
        return;
      }
      this.ownConnectionId = own.connectionId;
      this.participants = new Map(
        message.participants.map((participant) => [
          participant.connectionId,
          participant,
        ]),
      );
    } else if (!this.ownConnectionId) {
      return;
    } else if (message.type === "participant") {
      this.participants.set(
        message.participant.connectionId,
        message.participant,
      );
    } else {
      this.participants.delete(message.connectionId);
    }
    this.emitPresence();
  }

  getState(): RealtimeState {
    return this.state;
  }

  /** Last confirmed authoritative state, retained across resync states. */
  getConfirmed(): ConfirmedDiagram | null {
    return this.confirmed;
  }

  getPendingOperationIds(): string[] {
    return [...this.pending.keys()];
  }

  subscribe(listener: (state: RealtimeState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Opens a fresh connection, sends join on open and waits for the
   * authoritative snapshot before the state becomes ready. A manual retry
   * cancels any pending retry timer and resets the retry counter.
   */
  connect(): boolean {
    if (
      this.state.status === "connecting" ||
      this.state.status === "ready" ||
      this.state.status === "reconnecting"
    ) {
      return false;
    }
    if (!this.isSessionCurrent()) {
      this.deactivateForSession();
      return false;
    }

    this.cancelRetryTimer();
    this.retryAttempt = 0;
    const previous = this.transport;
    this.attempt += 1;
    const attempt = this.attempt;
    this.rejectAllPending(
      "DISCONNECTED",
      "The live connection was replaced.",
      true,
    );
    this.transport = null;
    this.transportOpen = false;
    // Keep the last confirmed graph while reconnecting a transiently
    // unavailable diagram. disconnect(), terminal failures and session
    // changes clear it explicitly.
    if (previous) {
      try {
        previous.close(1000, "Client reconnect");
      } catch {
        // The old transport is already invalidated by the attempt token.
      }
    }

    this.setState({
      status: "connecting",
      workspaceId: this.workspaceId,
      diagramId: this.diagramId,
    });

    let transport: RealtimeTransport;
    try {
      transport = this.transportFactory({
        onOpen: () => this.handleOpen(attempt),
        onMessage: (data) => this.handleRawMessage(attempt, data),
        onError: () => this.handleTransportError(attempt),
        onClose: (info) => this.handleClose(attempt, info),
      });
    } catch {
      this.handleConnectionFailure(
        attempt,
        {
          reason: "connection-error",
          code: null,
          message: "Live updates are unavailable.",
          closeCode: null,
        },
        {
          code: "CONNECTION_ERROR",
          message: "Live updates are unavailable.",
        },
      );
      return false;
    }
    this.transport = transport;
    return true;
  }

  /**
   * Explicit cleanup: cancels any retry timer, invalidates callbacks from
   * this connection, rejects pending operations, sends leave when open and
   * closes the transport.
   */
  disconnect(): void {
    this.cancelRetryTimer();
    this.retryAttempt = 0;
    this.attempt += 1;
    const transport = this.transport;
    const open = this.transportOpen;
    this.transport = null;
    this.transportOpen = false;
    this.confirmed = null;
    this.rejectAllPending(
      "DISCONNECTED",
      "The live connection was closed.",
      true,
    );
    if (transport) {
      if (open) {
        try {
          transport.send(
            JSON.stringify({ type: "leave" } satisfies RealtimeLeaveMessage),
          );
        } catch {
          // The transport is closing anyway.
        }
      }
      try {
        transport.close(1000, "Client disconnected");
      } catch {
        // Ignore close failures from an already-closed transport.
      }
    }
    this.setState({ status: "idle" });
  }

  /**
   * Explicit resync via the documented join path. No automatic loop calls
   * this; the editor decides when to recover from a resync-required state.
   */
  resync(): boolean {
    if (!this.isSessionCurrent()) {
      this.deactivateForSession();
      return false;
    }
    if (
      this.state.status !== "ready" &&
      this.state.status !== "resync-required"
    ) {
      return false;
    }
    const transport = this.transport;
    if (!transport || !this.transportOpen) {
      return false;
    }
    this.cancelRetryTimer();
    this.retryAttempt = 0;
    this.rejectAllPending(
      "RESYNC_REQUIRED",
      "The live diagram state needs to be resynchronized.",
      true,
    );
    this.setState({
      status: "connecting",
      workspaceId: this.workspaceId,
      diagramId: this.diagramId,
    });
    try {
      transport.send(
        JSON.stringify({
          type: "join",
          workspaceId: this.workspaceId,
          diagramId: this.diagramId,
        } satisfies RealtimeJoinMessage),
      );
    } catch {
      this.transportOpen = false;
      this.handleConnectionFailure(
        this.attempt,
        {
          reason: "connection-error",
          code: null,
          message: "Live updates are unavailable.",
          closeCode: null,
        },
        {
          code: "CONNECTION_ERROR",
          message: "Live updates are unavailable.",
        },
      );
      return false;
    }
    return true;
  }

  /**
   * Submits one operation and resolves only on the server acknowledgement or
   * a correlated error. Sending a frame alone never counts as a save.
   */
  submit(input: DiagramOperationInput): Promise<RealtimeSubmitResult> {
    const requestedOpId =
      "opId" in input && typeof input.opId === "string"
        ? input.opId
        : undefined;
    const opId = requestedOpId ?? createOperationId();
    if (!isValidOperationId(opId)) {
      return Promise.resolve(
        rejected(
          opId,
          "INVALID_OPERATION_ID",
          "Operation IDs must be 1 to 128 letters, digits, underscores or dashes.",
          false,
        ),
      );
    }
    const operation = parseDiagramOperationValue({
      opId,
      kind: input.kind,
      payload: input.payload,
    });
    if (!operation) {
      return Promise.resolve(
        rejected(
          opId,
          "INVALID_OPERATION",
          "The operation is not valid.",
          false,
        ),
      );
    }
    if (!this.isSessionCurrent()) {
      this.deactivateForSession();
      return Promise.resolve(
        rejected(opId, "SESSION_UNAVAILABLE", "Sign in to continue.", false),
      );
    }
    const transport = this.transport;
    if (this.state.status !== "ready" || !this.transportOpen || !transport) {
      return Promise.resolve(
        rejected(opId, "NOT_READY", "The live connection is not ready.", true),
      );
    }
    if (this.pending.has(opId)) {
      return Promise.resolve(
        rejected(
          opId,
          "DUPLICATE_OPERATION_ID",
          "This operation is already pending.",
          false,
        ),
      );
    }
    if (this.usedOperationIds.has(opId)) {
      return Promise.resolve(
        rejected(
          opId,
          "OPERATION_ID_REUSED",
          "Generate a fresh operation ID for a new operation.",
          false,
        ),
      );
    }
    this.retryableOperationIds.delete(opId);

    let resolveResult!: (result: RealtimeSubmitResult) => void;
    const result = new Promise<RealtimeSubmitResult>((resolve) => {
      resolveResult = resolve;
    });
    this.pending.set(opId, { operation, resolve: resolveResult });

    try {
      transport.send(
        JSON.stringify({
          type: "operation",
          operation,
        } satisfies RealtimeOperationMessage),
      );
    } catch {
      this.transportOpen = false;
      this.handleConnectionFailure(
        this.attempt,
        {
          reason: "connection-error",
          code: null,
          message: "Live updates are unavailable.",
          closeCode: null,
        },
        {
          code: "CONNECTION_ERROR",
          message: "Live updates are unavailable.",
        },
      );
    }
    return result;
  }

  private isSessionCurrent(): boolean {
    if (!this.getActiveUserId) {
      return true;
    }
    try {
      return this.getActiveUserId() === this.userId;
    } catch {
      return false;
    }
  }

  private setState(next: RealtimeState): void {
    this.state = next;
    if (next.status !== "ready") {
      this.clearPresence();
    }
    for (const listener of [...this.listeners]) {
      listener(next);
    }
  }

  private cancelRetryTimer(): void {
    if (this.retryTimer === null) {
      return;
    }
    const timer = this.retryTimer;
    this.retryTimer = null;
    try {
      this.reconnectTimers.clear(timer);
    } catch {
      // Ignore timer cleanup failures from an invalidated scheduler.
    }
  }

  private scheduleRetry(failure: UnavailableFailure): void {
    const policy = this.reconnectPolicy;
    if (!policy) {
      return;
    }
    // At most one retry timer per scoped client. A duplicate failure event
    // from the same transport cannot schedule a second attempt.
    if (this.retryTimer !== null) {
      return;
    }
    if (this.retryAttempt >= policy.maxAttempts) {
      this.setState({
        status: "unavailable",
        reason: failure.reason,
        code: failure.code,
        message: failure.message,
        closeCode: failure.closeCode,
      });
      return;
    }
    this.retryAttempt += 1;
    const attemptNumber = this.retryAttempt;
    const delay = reconnectDelayMs(attemptNumber, policy, this.reconnectRandom);
    this.setState({
      status: "reconnecting",
      workspaceId: this.workspaceId,
      diagramId: this.diagramId,
      attempt: attemptNumber,
      maxAttempts: policy.maxAttempts,
      confirmed: this.confirmed,
      reason: failure.reason,
      closeCode: failure.closeCode,
    });
    if (this.state.status !== "reconnecting") {
      // A state listener disconnected or changed scope while notifying.
      return;
    }
    const timer = this.reconnectTimers.set(() => {
      if (this.retryTimer !== timer) {
        return;
      }
      this.retryTimer = null;
      if (!this.isSessionCurrent()) {
        this.deactivateForSession();
        return;
      }
      if (this.state.status !== "reconnecting") {
        return;
      }
      this.openRetryTransport();
    }, delay);
    this.retryTimer = timer;
  }

  private openRetryTransport(): void {
    if (this.state.status !== "reconnecting") {
      return;
    }
    this.attempt += 1;
    const attempt = this.attempt;
    let transport: RealtimeTransport;
    try {
      transport = this.transportFactory({
        onOpen: () => this.handleOpen(attempt),
        onMessage: (data) => this.handleRawMessage(attempt, data),
        onError: () => this.handleTransportError(attempt),
        onClose: (info) => this.handleClose(attempt, info),
      });
    } catch {
      this.handleConnectionFailure(
        attempt,
        {
          reason: "connection-error",
          code: null,
          message: "Live updates are unavailable.",
          closeCode: null,
        },
        {
          code: "CONNECTION_ERROR",
          message: "Live updates are unavailable.",
        },
      );
      return;
    }
    this.transport = transport;
  }

  private handleConnectionFailure(
    attempt: number,
    failure: UnavailableFailure,
    reject: {
      code: RealtimeSubmitError["code"];
      message: string;
    } = {
      code: "CONNECTION_ERROR",
      message: "Live updates are unavailable.",
    },
  ): void {
    if (attempt !== this.attempt) {
      return;
    }
    // Invalidate the failed transport and any late callbacks it can emit.
    this.attempt += 1;
    const transport = this.transport;
    this.transport = null;
    this.transportOpen = false;
    if (transport) {
      try {
        transport.close(1000, "Client reconnecting");
      } catch {
        // Ignore close failures from an already-closed transport.
      }
    }
    this.rejectAllPending(reject.code, reject.message, true);
    if (!this.isSessionCurrent()) {
      this.deactivateForSession();
      return;
    }

    if (!isTransientRealtimeFailure(failure)) {
      this.cancelRetryTimer();
      this.retryAttempt = 0;
      if (
        failure.reason === "session-unavailable" ||
        (failure.reason === "join-failed" && failure.code === "NOT_FOUND")
      ) {
        // Access or session is no longer valid: never keep the protected
        // graph after terminal failure.
        this.confirmed = null;
      }
      this.setState({
        status: "unavailable",
        reason: failure.reason,
        code: failure.code,
        message: failure.message,
        closeCode: failure.closeCode,
      });
      return;
    }

    if (
      this.reconnectPolicy &&
      this.retryAttempt < this.reconnectPolicy.maxAttempts
    ) {
      this.scheduleRetry(failure);
      return;
    }

    this.cancelRetryTimer();
    this.setState({
      status: "unavailable",
      reason: failure.reason,
      code: failure.code,
      message: failure.message,
      closeCode: failure.closeCode,
    });
  }

  private handleOpen(attempt: number): void {
    if (attempt !== this.attempt) {
      return;
    }
    if (!this.isSessionCurrent()) {
      this.deactivateForSession();
      return;
    }
    this.transportOpen = true;
    try {
      this.transport?.send(
        JSON.stringify({
          type: "join",
          workspaceId: this.workspaceId,
          diagramId: this.diagramId,
        } satisfies RealtimeJoinMessage),
      );
    } catch {
      this.transportOpen = false;
      this.handleConnectionFailure(
        attempt,
        {
          reason: "connection-error",
          code: null,
          message: "Live updates are unavailable.",
          closeCode: null,
        },
        {
          code: "CONNECTION_ERROR",
          message: "Live updates are unavailable.",
        },
      );
    }
  }

  private handleRawMessage(attempt: number, data: unknown): void {
    if (attempt !== this.attempt) {
      return;
    }
    if (!this.isSessionCurrent()) {
      this.deactivateForSession();
      return;
    }
    if (typeof data !== "string") {
      this.enterResync("malformed-message");
      return;
    }
    const parsed = parseServerFrame(data);
    if (!parsed.ok) {
      if (!parsed.ephemeral) {
        this.enterResync("malformed-message");
      }
      return;
    }
    const message = parsed.message;
    switch (message.type) {
      case "participants":
      case "participant":
      case "participant-left":
        this.handlePresence(message);
        break;
      case "snapshot":
        this.handleSnapshot(message);
        break;
      case "ack":
        this.handleAck(message);
        break;
      case "broadcast":
        this.handleBroadcast(message);
        break;
      case "error":
        this.handleServerError(message);
        break;
    }
  }

  private handleSnapshot(message: RealtimeSnapshotMessage): void {
    if (
      this.state.status !== "connecting" &&
      this.state.status !== "reconnecting"
    ) {
      // A duplicate or unexpected snapshot cannot roll back a ready diagram.
      return;
    }
    if (
      message.workspaceId !== this.workspaceId ||
      message.diagramId !== this.diagramId
    ) {
      this.enterResync("server-state");
      return;
    }
    if (this.confirmed && message.version < this.confirmed.version) {
      this.enterResync("stale-version");
      return;
    }
    this.cancelRetryTimer();
    this.retryAttempt = 0;
    const confirmed: ConfirmedDiagram = {
      workspaceId: message.workspaceId,
      diagramId: message.diagramId,
      version: message.version,
      document: message.document,
    };
    this.confirmed = confirmed;
    this.setState({ status: "ready", confirmed });
  }

  private handleAck(message: RealtimeAckMessage): void {
    const pending = this.pending.get(message.opId);
    if (!pending) {
      // Duplicate or late acknowledgement for an already resolved operation.
      return;
    }
    if (!areOperationsEqual(pending.operation, message.receipt.operation)) {
      this.rejectOperation(
        message.opId,
        "PROTOCOL_ERROR",
        "The server acknowledgement did not match the submitted operation.",
        false,
      );
      this.enterResync("server-state");
      return;
    }
    this.pending.delete(message.opId);
    this.usedOperationIds.add(message.opId);
    const confirmed = this.confirmed;
    pending.resolve({
      status: "committed",
      opId: message.opId,
      receipt: message.receipt,
      replayed: message.replayed,
    });
    // A replay has no matching broadcast. If its receipt is ahead of the
    // confirmed graph, the client missed commits and must resync.
    if (
      message.replayed &&
      (!confirmed || message.receipt.version > confirmed.version)
    ) {
      this.enterResync("version-gap");
    }
  }

  private handleBroadcast(message: RealtimeBroadcastMessage): void {
    if (this.state.status !== "ready") {
      // While connecting/reconnecting the snapshot is authoritative; while
      // unavailable or resync-required no broadcast may mutate the graph.
      return;
    }
    const confirmed = this.state.confirmed;
    if (message.version <= confirmed.version) {
      // Duplicate or older broadcast: never roll the version backwards.
      return;
    }
    if (message.version !== confirmed.version + 1) {
      this.enterResync("version-gap");
      return;
    }
    const updated = applyConfirmedOperation(
      confirmed.document,
      message.operation,
    );
    if (!updated) {
      this.enterResync("operation-apply-failed");
      return;
    }
    const document: DiagramDocument = {
      ...updated,
      version: message.version,
    };
    const next: ConfirmedDiagram = {
      ...confirmed,
      version: message.version,
      document,
    };
    this.confirmed = next;
    this.setState({ status: "ready", confirmed: next });
  }

  private handleServerError(message: RealtimeErrorMessage): void {
    const { code } = message.error;
    const text = message.error.message;

    if (code === "DELETED" && message.opId === null) {
      // The diagram was permanently deleted. Clear pending edits, drop the
      // protected graph and never reconnect to the missing diagram.
      this.cancelRetryTimer();
      this.retryAttempt = 0;
      this.rejectAllPending(code, text, false);
      this.confirmed = null;
      this.setState({
        status: "unavailable",
        reason: "diagram-deleted",
        code,
        message: text.length > 0 ? text : "Diagram no longer available.",
        closeCode: null,
      });
      return;
    }

    if (code === "ACCESS_REVOKED" && message.opId === null) {
      // Workspace membership was removed. This is terminal for the affected
      // editor: drop pending edits and protected graph state, stop retrying,
      // and keep the failure distinct from diagram or workspace deletion.
      this.cancelRetryTimer();
      this.retryAttempt = 0;
      this.rejectAllPending(code, text, false);
      this.confirmed = null;
      this.setState({
        status: "unavailable",
        reason: "access-revoked",
        code,
        message:
          text.length > 0 ? text : "Your access to this workspace was removed.",
        closeCode: null,
      });
      return;
    }

    if (code === "UNAUTHENTICATED") {
      if (message.opId !== null) {
        this.rejectOperation(message.opId, code, text, false);
      }
      this.cancelRetryTimer();
      this.retryAttempt = 0;
      this.rejectAllPending(code, text, false);
      this.confirmed = null;
      this.setState({
        status: "unavailable",
        reason: "session-unavailable",
        code,
        message: text,
        closeCode: null,
      });
      return;
    }

    if (message.opId !== null) {
      const pending = this.pending.get(message.opId);
      if (!pending) {
        return;
      }
      const retryable = code === "INTERNAL_ERROR";
      this.rejectOperation(message.opId, code, text, retryable);
      if (code === "NOT_JOINED" || code === "NOT_FOUND") {
        this.enterResync("server-state");
      }
      return;
    }

    if (
      this.state.status === "connecting" ||
      this.state.status === "reconnecting"
    ) {
      this.handleConnectionFailure(
        this.attempt,
        {
          reason: "join-failed",
          code,
          message: text,
          closeCode: null,
        },
        {
          code: "CONNECTION_CLOSED",
          message: "The diagram connection failed.",
        },
      );
      return;
    }

    if (
      this.state.status === "ready" ||
      this.state.status === "resync-required"
    ) {
      this.enterResync("server-state");
    }
  }

  private handleTransportError(attempt: number): void {
    if (attempt !== this.attempt) {
      return;
    }
    if (!this.isSessionCurrent()) {
      this.deactivateForSession();
      return;
    }
    this.transportOpen = false;
    this.handleConnectionFailure(
      attempt,
      {
        reason: "connection-error",
        code: null,
        message: "Live updates are unavailable.",
        closeCode: null,
      },
      {
        code: "CONNECTION_ERROR",
        message: "Live updates are unavailable.",
      },
    );
  }

  private handleClose(
    attempt: number,
    info: { code: number; reason: string },
  ): void {
    if (attempt !== this.attempt) {
      return;
    }
    this.transportOpen = false;
    this.transport = null;
    if (this.state.status === "unavailable") {
      this.setState({ ...this.state, closeCode: info.code });
      return;
    }
    if (info.code === DIAGRAM_DELETED_CLOSE_CODE) {
      this.cancelRetryTimer();
      this.retryAttempt = 0;
      this.rejectAllPending("DELETED", "Diagram no longer available.", false);
      this.confirmed = null;
      this.setState({
        status: "unavailable",
        reason: "diagram-deleted",
        code: "DELETED",
        message: "Diagram no longer available.",
        closeCode: info.code,
      });
      return;
    }
    if (info.code === ACCESS_REVOKED_CLOSE_CODE) {
      this.cancelRetryTimer();
      this.retryAttempt = 0;
      this.rejectAllPending(
        "ACCESS_REVOKED",
        "Your access to this workspace was removed.",
        false,
      );
      this.confirmed = null;
      this.setState({
        status: "unavailable",
        reason: "access-revoked",
        code: "ACCESS_REVOKED",
        message: "Your access to this workspace was removed.",
        closeCode: info.code,
      });
      return;
    }
    this.handleConnectionFailure(
      attempt,
      {
        reason: "connection-closed",
        code: null,
        message: "The live connection closed.",
        closeCode: info.code,
      },
      {
        code: "CONNECTION_CLOSED",
        message: "The live connection closed.",
      },
    );
  }

  private enterResync(reason: RealtimeResyncReason): void {
    this.cancelRetryTimer();
    this.retryAttempt = 0;
    this.rejectAllPending(
      "RESYNC_REQUIRED",
      "The live diagram state needs to be resynchronized.",
      true,
    );
    this.setState({
      status: "resync-required",
      reason,
      confirmed: this.confirmed,
    });
  }

  private deactivateForSession(): void {
    this.cancelRetryTimer();
    this.retryAttempt = 0;
    this.attempt += 1;
    const transport = this.transport;
    this.transport = null;
    this.transportOpen = false;
    this.confirmed = null;
    this.rejectAllPending("SESSION_UNAVAILABLE", "Sign in to continue.", true);
    if (transport) {
      try {
        transport.close(1000, "Session changed");
      } catch {
        // Ignore close failures from an already-closed transport.
      }
    }
    this.setState({
      status: "unavailable",
      reason: "session-unavailable",
      code: "UNAUTHENTICATED",
      message: "Sign in to continue.",
      closeCode: null,
    });
  }

  private rejectOperation(
    opId: string,
    code: RealtimeSubmitError["code"],
    message: string,
    retryable: boolean,
  ): void {
    const pending = this.pending.get(opId);
    if (!pending) {
      return;
    }
    this.pending.delete(opId);
    if (retryable) {
      this.retryableOperationIds.add(opId);
    } else {
      this.usedOperationIds.add(opId);
    }
    pending.resolve(rejected(opId, code, message, retryable));
  }

  private rejectAllPending(
    code: RealtimeSubmitError["code"],
    message: string,
    retryable: boolean,
  ): void {
    for (const opId of [...this.pending.keys()]) {
      this.rejectOperation(opId, code, message, retryable);
    }
  }
}
