import { describe, expect, test } from "vitest";
import type { DiagramDocument, RealtimeServerMessage } from "@parley/shared";
import {
  DiagramRealtimeClient,
  defaultReconnectPolicy,
  isTransientRealtimeFailure,
  reconnectDelayMs,
  type DiagramRealtimeClientOptions,
  type RealtimeState,
  type RealtimeTransport,
  type RealtimeTransportFactory,
  type RealtimeTransportHandlers,
} from "./index.ts";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const DIAGRAM_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_USER_ID = "55555555-5555-4555-8555-555555555555";

function baseDocument(version: number): DiagramDocument {
  return {
    schemaVersion: 1,
    version,
    nodes: [
      {
        id: "node-core",
        type: "shape",
        position: { x: 120, y: -40 },
        label: "Core router",
        shape: "rectangle",
      },
      {
        id: "node-edge",
        type: "router",
        position: { x: 0, y: 0 },
        label: "Edge",
      },
    ],
    edges: [],
  };
}

function snapshotMessage(version = 2): RealtimeServerMessage {
  return {
    type: "snapshot",
    workspaceId: WORKSPACE_ID,
    diagramId: DIAGRAM_ID,
    version,
    document: baseDocument(version),
  };
}

class FakeTransport implements RealtimeTransport {
  readonly sent: string[] = [];
  closed: { code: number | null; reason: string | null } | null = null;
  private readonly handlers: RealtimeTransportHandlers;

  constructor(handlers: RealtimeTransportHandlers) {
    this.handlers = handlers;
  }

  send(raw: string): void {
    this.sent.push(raw);
  }

  close(code?: number, reason?: string): void {
    this.closed = { code: code ?? null, reason: reason ?? null };
  }

  emitOpen(): void {
    this.handlers.onOpen();
  }

  emitMessage(message: RealtimeServerMessage): void {
    this.handlers.onMessage(JSON.stringify(message));
  }

  emitError(): void {
    this.handlers.onError();
  }

  emitClose(code = 1006, reason = ""): void {
    this.handlers.onClose({ code, reason });
  }

  frames(): unknown[] {
    return this.sent.map((raw) => JSON.parse(raw) as unknown);
  }

  operations(): unknown[] {
    return this.frames().filter(
      (frame) => (frame as { type?: string }).type === "operation",
    );
  }
}

class ManualTimers {
  private nextId = 1;
  readonly pending = new Map<
    number,
    { callback: () => void; delayMs: number }
  >();

  set = (callback: () => void, delayMs: number): unknown => {
    const id = this.nextId;
    this.nextId += 1;
    this.pending.set(id, { callback, delayMs });
    return id;
  };

  clear = (handle: unknown): void => {
    this.pending.delete(handle as number);
  };

  delays(): number[] {
    return [...this.pending.values()].map((timer) => timer.delayMs);
  }

  runNext(): boolean {
    const first = this.pending.entries().next();
    if (first.done) {
      return false;
    }
    const [id, timer] = first.value;
    this.pending.delete(id);
    timer.callback();
    return true;
  }
}

function setup(overrides: Partial<DiagramRealtimeClientOptions> = {}): {
  client: DiagramRealtimeClient;
  transports: FakeTransport[];
  states: RealtimeState[];
  timers: ManualTimers;
} {
  const transports: FakeTransport[] = [];
  const timers = new ManualTimers();
  const factory: RealtimeTransportFactory = (handlers) => {
    const transport = new FakeTransport(handlers);
    transports.push(transport);
    return transport;
  };
  const client = new DiagramRealtimeClient({
    workspaceId: WORKSPACE_ID,
    diagramId: DIAGRAM_ID,
    userId: USER_ID,
    transportFactory: factory,
    reconnect: {
      policy: {
        maxAttempts: 2,
        baseDelayMs: 100,
        maxDelayMs: 150,
        jitterRatio: 0,
      },
      random: () => 1,
      timers,
    },
    ...overrides,
  });
  const states: RealtimeState[] = [];
  client.subscribe((state) => states.push(state));
  return { client, transports, states, timers };
}

function connectReady(
  client: DiagramRealtimeClient,
  transports: FakeTransport[],
  version = 2,
): FakeTransport {
  expect(client.connect()).toBe(true);
  const transport = transports[0]!;
  transport.emitOpen();
  transport.emitMessage(snapshotMessage(version));
  expect(client.getState().status).toBe("ready");
  return transport;
}

describe("reconnect policy helpers", () => {
  test("bounds exponential backoff and jitter", () => {
    const policy = {
      maxAttempts: 4,
      baseDelayMs: 500,
      maxDelayMs: 8000,
      jitterRatio: 0.25,
    };
    expect(reconnectDelayMs(1, policy, () => 0)).toBe(375);
    expect(reconnectDelayMs(2, policy, () => 0)).toBe(750);
    expect(reconnectDelayMs(3, policy, () => 0)).toBe(1500);
    expect(reconnectDelayMs(4, policy, () => 0)).toBe(3000);
    expect(reconnectDelayMs(5, policy, () => 0)).toBe(6000);
    expect(reconnectDelayMs(10, policy, () => 0)).toBe(6000);
    expect(reconnectDelayMs(1, policy, () => 1)).toBe(500);
    expect(reconnectDelayMs(2, policy, () => 1)).toBe(1000);
    expect(reconnectDelayMs(10, policy, () => 1)).toBe(8000);
    // Out-of-range random samples are clamped.
    expect(reconnectDelayMs(1, policy, () => 5)).toBe(500);
    expect(reconnectDelayMs(1, policy, () => Number.NaN)).toBe(438);
    expect(reconnectDelayMs(1, defaultReconnectPolicy, () => 0)).toBe(375);
  });

  test("classifies terminal and transient failures", () => {
    expect(
      isTransientRealtimeFailure({
        reason: "session-unavailable",
        code: "UNAUTHENTICATED",
        closeCode: null,
      }),
    ).toBe(false);
    expect(
      isTransientRealtimeFailure({
        reason: "join-failed",
        code: "NOT_FOUND",
        closeCode: null,
      }),
    ).toBe(false);
    expect(
      isTransientRealtimeFailure({
        reason: "join-failed",
        code: "INTERNAL_ERROR",
        closeCode: null,
      }),
    ).toBe(true);
    expect(
      isTransientRealtimeFailure({
        reason: "connection-closed",
        code: null,
        closeCode: 4401,
      }),
    ).toBe(false);
    expect(
      isTransientRealtimeFailure({
        reason: "connection-closed",
        code: null,
        closeCode: 1008,
      }),
    ).toBe(false);
    expect(
      isTransientRealtimeFailure({
        reason: "connection-closed",
        code: null,
        closeCode: 1009,
      }),
    ).toBe(false);
    expect(
      isTransientRealtimeFailure({
        reason: "connection-closed",
        code: null,
        closeCode: 1006,
      }),
    ).toBe(true);
    expect(
      isTransientRealtimeFailure({
        reason: "connection-error",
        code: null,
        closeCode: null,
      }),
    ).toBe(true);
  });
});

describe("client bounded retry loop", () => {
  test("retries with bounded backoff, keeps confirmed state and resets after snapshot", () => {
    const { client, transports, timers } = setup();
    const first = connectReady(client, transports);
    first.emitClose(1006, "Connection lost");
    let state = client.getState();
    expect(state).toMatchObject({
      status: "reconnecting",
      attempt: 1,
      maxAttempts: 2,
      confirmed: { version: 2 },
    });
    expect(client.getConfirmed()?.version).toBe(2);
    expect(timers.delays()).toEqual([100]);
    expect(transports).toHaveLength(1);

    // A duplicate failure event must not schedule another timer or attempt.
    first.emitError();
    first.emitClose(1006, "Duplicate");
    expect(timers.delays()).toEqual([100]);
    expect(transports).toHaveLength(1);

    expect(timers.runNext()).toBe(true);
    expect(transports).toHaveLength(2);
    const second = transports[1]!;
    expect(client.getState().status).toBe("reconnecting");
    second.emitOpen();
    expect(second.frames()).toEqual([
      { type: "join", workspaceId: WORKSPACE_ID, diagramId: DIAGRAM_ID },
    ]);
    // Late events from the old connection are ignored.
    first.emitMessage(snapshotMessage(9));
    first.emitClose(1006, "Late");
    expect(client.getState().status).toBe("reconnecting");
    expect(client.getConfirmed()?.version).toBe(2);

    second.emitClose(1006, "Second failure");
    state = client.getState();
    expect(state).toMatchObject({ status: "reconnecting", attempt: 2 });
    expect(timers.delays()).toEqual([150]);
    timers.runNext();
    const third = transports[2]!;
    third.emitOpen();
    third.emitMessage(snapshotMessage(4));
    state = client.getState();
    expect(state).toMatchObject({
      status: "ready",
      confirmed: { version: 4 },
    });
    expect(timers.pending.size).toBe(0);

    // A later failure restarts the bounded sequence.
    third.emitClose(1006, "Later");
    expect(client.getState()).toMatchObject({
      status: "reconnecting",
      attempt: 1,
    });
    expect(timers.delays()).toEqual([100]);
    client.disconnect();
    expect(timers.pending.size).toBe(0);
  });

  test("rejects pending operations on disconnect and never replays them after recovery", async () => {
    const { client, transports, timers } = setup();
    const first = connectReady(client, transports);
    const pending = client.submit({
      opId: "op-unknown",
      kind: "node.patch",
      payload: { id: "node-core", changes: { label: "Mine" } },
    });
    first.emitClose(1006, "Lost");
    await expect(pending).resolves.toMatchObject({
      status: "rejected",
      error: { code: "CONNECTION_CLOSED", retryable: true },
    });
    expect(client.getPendingOperationIds()).toEqual([]);
    timers.runNext();
    const second = transports[1]!;
    second.emitOpen();
    second.emitMessage(snapshotMessage(3));
    expect(client.getState()).toMatchObject({
      status: "ready",
      confirmed: { version: 3 },
    });
    expect(second.operations()).toEqual([]);
    client.disconnect();
  });

  test("exposes unavailable after attempts are exhausted and allows a manual retry", () => {
    const { client, transports, timers } = setup();
    const first = connectReady(client, transports);
    first.emitClose(1006, "Lost");
    timers.runNext();
    const second = transports[1]!;
    second.emitOpen();
    second.emitClose(1006, "Lost again");
    timers.runNext();
    const third = transports[2]!;
    third.emitOpen();
    third.emitClose(1006, "Exhausted");
    expect(client.getState()).toEqual({
      status: "unavailable",
      reason: "connection-closed",
      code: null,
      message: "The live connection closed.",
      closeCode: 1006,
    });
    expect(client.getConfirmed()?.version).toBe(2);
    expect(timers.pending.size).toBe(0);

    expect(client.connect()).toBe(true);
    expect(client.getState().status).toBe("connecting");
    const retried = transports[3]!;
    retried.emitOpen();
    retried.emitMessage(snapshotMessage(5));
    expect(client.getState()).toMatchObject({
      status: "ready",
      confirmed: { version: 5 },
    });
    client.disconnect();
  });

  test("does not retry terminal session, join denial or protocol-close failures", () => {
    {
      const { client, transports, timers } = setup();
      const transport = connectReady(client, transports);
      transport.emitMessage({
        type: "error",
        opId: null,
        error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
      });
      expect(client.getState()).toMatchObject({
        status: "unavailable",
        reason: "session-unavailable",
      });
      expect(client.getConfirmed()).toBeNull();
      expect(timers.pending.size).toBe(0);
      transport.emitClose(4401, "Session expired");
      expect(client.getState()).toMatchObject({
        status: "unavailable",
        reason: "session-unavailable",
        closeCode: 4401,
      });
      expect(timers.pending.size).toBe(0);
    }
    {
      const { client, transports, timers } = setup();
      expect(client.connect()).toBe(true);
      const transport = transports[0]!;
      transport.emitOpen();
      transport.emitMessage({
        type: "error",
        opId: null,
        error: { code: "NOT_FOUND", message: "Diagram not found." },
      });
      expect(client.getState()).toEqual({
        status: "unavailable",
        reason: "join-failed",
        code: "NOT_FOUND",
        message: "Diagram not found.",
        closeCode: null,
      });
      expect(timers.pending.size).toBe(0);
    }
    {
      const { client, transports, timers } = setup();
      const transport = connectReady(client, transports);
      transport.emitClose(1009, "Too big");
      expect(client.getState()).toEqual({
        status: "unavailable",
        reason: "connection-closed",
        code: null,
        message: "The live connection closed.",
        closeCode: 1009,
      });
      expect(timers.pending.size).toBe(0);
    }
  });

  test("cancels retry on disconnect, account change and successful rejoin", () => {
    {
      const { client, transports, timers } = setup();
      const transport = connectReady(client, transports);
      transport.emitClose(1006, "Lost");
      expect(timers.pending.size).toBe(1);
      client.disconnect();
      expect(timers.pending.size).toBe(0);
      expect(client.getState()).toEqual({ status: "idle" });
      expect(client.getConfirmed()).toBeNull();
      timers.runNext();
      expect(transports).toHaveLength(1);
    }
    {
      let activeUserId: string | null = USER_ID;
      const { client, transports, timers } = setup({
        getActiveUserId: () => activeUserId,
      });
      const transport = connectReady(client, transports);
      transport.emitClose(1006, "Lost");
      expect(timers.pending.size).toBe(1);
      activeUserId = OTHER_USER_ID;
      timers.runNext();
      expect(client.getState()).toMatchObject({
        status: "unavailable",
        reason: "session-unavailable",
      });
      expect(client.getConfirmed()).toBeNull();
      expect(transports).toHaveLength(1);
      expect(timers.pending.size).toBe(0);
    }
    {
      const { client, transports, timers } = setup();
      const transport = connectReady(client, transports);
      transport.emitClose(1006, "Lost");
      timers.runNext();
      const second = transports[1]!;
      second.emitOpen();
      second.emitMessage(snapshotMessage(3));
      expect(client.getState().status).toBe("ready");
      expect(timers.pending.size).toBe(0);
      client.disconnect();
    }
  });
});
