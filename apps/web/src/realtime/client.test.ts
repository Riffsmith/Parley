import { describe, expect, test, vi } from "vitest";
import type { DiagramDocument, RealtimeServerMessage } from "@parley/shared";
import {
  DiagramRealtimeClient,
  applyConfirmedOperation,
  areOperationsEqual,
  browserRealtimeUrl,
  createOperationId,
  isValidOperationId,
  parseServerFrame,
  type DiagramRealtimeClientOptions,
  type RealtimeState,
  type RealtimeTransport,
  type RealtimeTransportFactory,
  type RealtimeTransportHandlers,
} from "./index.ts";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const DIAGRAM_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_DIAGRAM_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "44444444-4444-4444-8444-444444444444";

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
        colorToken: "primary-2",
      },
      {
        id: "node-edge",
        type: "router",
        position: { x: 0, y: 0 },
        label: "Edge",
      },
    ],
    edges: [
      {
        id: "link-1",
        source: "node-core",
        target: "node-edge",
        label: "peer",
      },
    ],
  };
}

function snapshotMessage(
  version = 2,
  overrides: Partial<{
    workspaceId: string;
    diagramId: string;
    document: DiagramDocument;
  }> = {},
): RealtimeServerMessage {
  return {
    type: "snapshot",
    workspaceId: overrides.workspaceId ?? WORKSPACE_ID,
    diagramId: overrides.diagramId ?? DIAGRAM_ID,
    version,
    document: overrides.document ?? baseDocument(version),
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

  emitRaw(data: unknown): void {
    this.handlers.onMessage(data);
  }

  emitError(): void {
    this.handlers.onError();
  }

  emitClose(code = 1000, reason = ""): void {
    this.handlers.onClose({ code, reason });
  }

  lastSent(): unknown {
    const raw = this.sent.at(-1);
    if (raw === undefined) {
      throw new Error("No frame was sent");
    }
    return JSON.parse(raw) as unknown;
  }
}

function setup(overrides: Partial<DiagramRealtimeClientOptions> = {}): {
  client: DiagramRealtimeClient;
  transports: FakeTransport[];
  states: RealtimeState[];
} {
  const transports: FakeTransport[] = [];
  const states: RealtimeState[] = [];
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
    ...overrides,
  });
  client.subscribe((state) => states.push(state));
  return { client, transports, states };
}

async function connected(
  overrides: Partial<DiagramRealtimeClientOptions> = {},
): Promise<{
  client: DiagramRealtimeClient;
  transport: FakeTransport;
  transports: FakeTransport[];
  states: RealtimeState[];
}> {
  const { client, transports, states } = setup(overrides);
  expect(client.connect()).toBe(true);
  const transport = transports[0]!;
  transport.emitOpen();
  transport.emitMessage(snapshotMessage(2));
  expect(client.getState().status).toBe("ready");
  return { client, transport, transports, states };
}

describe("realtime wire contract and confirmed snapshot", () => {
  test("connects with the same-origin session route and initializes only from the snapshot", () => {
    const { client, transports, states } = setup();
    expect(client.getState()).toEqual({ status: "idle" });
    expect(client.connect()).toBe(true);
    expect(client.getState()).toEqual({
      status: "connecting",
      workspaceId: WORKSPACE_ID,
      diagramId: DIAGRAM_ID,
    });
    const transport = transports[0]!;
    expect(transport.sent).toEqual([]);
    transport.emitOpen();
    expect(transport.lastSent()).toEqual({
      type: "join",
      workspaceId: WORKSPACE_ID,
      diagramId: DIAGRAM_ID,
    });
    // Open without a snapshot is not ready; operations cannot be sent yet.
    expect(client.getState().status).toBe("connecting");
    expect(transport.sent).toHaveLength(1);

    transport.emitMessage(snapshotMessage(2));
    expect(client.getState()).toEqual({
      status: "ready",
      confirmed: {
        workspaceId: WORKSPACE_ID,
        diagramId: DIAGRAM_ID,
        version: 2,
        document: baseDocument(2),
      },
    });
    expect(states.map((state) => state.status)).toEqual([
      "connecting",
      "ready",
    ]);
    expect(client.getConfirmed()?.document).toEqual(baseDocument(2));

    const lateStates = states.length;
    transport.emitMessage(snapshotMessage(2));
    expect(states).toHaveLength(lateStates);
  });

  test("keeps the browser URL same-origin with no credentials", () => {
    expect(
      browserRealtimeUrl({ protocol: "http:", host: "127.0.0.1:5173" }),
    ).toBe("ws://127.0.0.1:5173/ws");
    expect(
      browserRealtimeUrl({ protocol: "https:", host: "parley.example" }),
    ).toBe("wss://parley.example/ws");
  });

  test("maps submit to the exact operation frame and resolves only on ack", async () => {
    const { client, transport } = await connected();
    let settled = false;
    const result = client.submit({
      opId: "op-rename",
      kind: "node.patch",
      payload: { id: "node-core", changes: { label: "Backbone" } },
    });
    void result.then(() => {
      settled = true;
    });
    expect(transport.lastSent()).toEqual({
      type: "operation",
      operation: {
        opId: "op-rename",
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Backbone" } },
      },
    });
    expect(client.getPendingOperationIds()).toEqual(["op-rename"]);
    await Promise.resolve();
    expect(settled).toBe(false);

    const operation = {
      opId: "op-rename",
      kind: "node.patch" as const,
      payload: { id: "node-core", changes: { label: "Backbone" } },
    };
    transport.emitMessage({
      type: "ack",
      opId: "op-rename",
      receipt: { operation, version: 3 },
      replayed: false,
    });
    await expect(result).resolves.toEqual({
      status: "committed",
      opId: "op-rename",
      receipt: { operation, version: 3 },
      replayed: false,
    });
    expect(client.getPendingOperationIds()).toEqual([]);
    // The acknowledgement alone does not mutate the confirmed graph.
    expect(client.getConfirmed()?.version).toBe(2);

    transport.emitMessage({
      type: "broadcast",
      opId: "op-rename",
      version: 3,
      operation,
    });
    const confirmed = client.getConfirmed();
    expect(confirmed?.version).toBe(3);
    expect(confirmed?.document.version).toBe(3);
    expect(confirmed?.document.nodes[0]?.label).toBe("Backbone");
  });

  test("disconnect sends leave, closes the transport and clears confirmed state", async () => {
    const { client, transport, states } = await connected();
    client.disconnect();
    expect(transport.sent.map((raw) => JSON.parse(raw) as unknown)).toEqual([
      { type: "join", workspaceId: WORKSPACE_ID, diagramId: DIAGRAM_ID },
      { type: "leave" },
    ]);
    expect(transport.closed).toEqual({
      code: 1000,
      reason: "Client disconnected",
    });
    expect(client.getState()).toEqual({ status: "idle" });
    expect(client.getConfirmed()).toBeNull();
    expect(states.at(-1)).toEqual({ status: "idle" });
  });
});

describe("remote operations and ordered versions", () => {
  test("applies every supported operation only at the next contiguous version", async () => {
    const { client, transport } = await connected();
    const broadcast = (version: number, operation: unknown): void => {
      transport.emitMessage({
        type: "broadcast",
        opId: (operation as { opId: string }).opId,
        version,
        operation: operation as never,
      });
    };

    broadcast(3, {
      opId: "create-node",
      kind: "node.create",
      payload: {
        node: {
          id: "node-new",
          type: "text",
          position: { x: 5, y: 6 },
          label: "Note",
        },
      },
    });
    expect(
      client.getConfirmed()?.document.nodes.map((node) => node.id),
    ).toEqual(["node-core", "node-edge", "node-new"]);

    broadcast(4, {
      opId: "move-node",
      kind: "node.move",
      payload: { id: "node-edge", position: { x: 10, y: 20 } },
    });
    expect(client.getConfirmed()?.document.nodes[1]?.position).toEqual({
      x: 10,
      y: 20,
    });

    broadcast(5, {
      opId: "create-edge",
      kind: "edge.create",
      payload: {
        edge: {
          id: "link-2",
          source: "node-edge",
          target: "node-new",
          colorToken: "accent",
        },
      },
    });
    expect(client.getConfirmed()?.document.edges).toHaveLength(2);

    broadcast(6, {
      opId: "patch-node",
      kind: "node.patch",
      payload: {
        id: "node-core",
        changes: { shape: "ellipse", colorToken: null },
      },
    });
    expect(client.getConfirmed()?.document.nodes[0]).toMatchObject({
      shape: "ellipse",
    });
    expect(client.getConfirmed()?.document.nodes[0]).not.toHaveProperty(
      "colorToken",
    );

    broadcast(7, {
      opId: "patch-edge",
      kind: "edge.patch",
      payload: { id: "link-1", changes: { label: null, colorToken: "danger" } },
    });
    expect(client.getConfirmed()?.document.edges[0]).not.toHaveProperty(
      "label",
    );
    expect(client.getConfirmed()?.document.edges[0]?.colorToken).toBe("danger");

    broadcast(8, {
      opId: "delete-edge",
      kind: "edge.delete",
      payload: { id: "link-2" },
    });
    expect(
      client.getConfirmed()?.document.edges.map((edge) => edge.id),
    ).toEqual(["link-1"]);

    broadcast(9, {
      opId: "delete-node",
      kind: "node.delete",
      payload: { id: "node-core" },
    });
    expect(client.getConfirmed()?.version).toBe(9);
    expect(client.getConfirmed()?.document.version).toBe(9);
    expect(
      client.getConfirmed()?.document.nodes.map((node) => node.id),
    ).toEqual(["node-edge", "node-new"]);
    expect(client.getConfirmed()?.document.edges).toEqual([]);

    // Duplicate and older broadcasts never roll back.
    broadcast(8, {
      opId: "delete-edge",
      kind: "edge.delete",
      payload: { id: "link-2" },
    });
    expect(client.getConfirmed()?.version).toBe(9);
    expect(client.getConfirmed()?.document.nodes).toHaveLength(2);
  });
});

describe("acknowledgement, broadcast overlap and replay", () => {
  test("handles broadcast before ack and a duplicate broadcast without double apply", async () => {
    const { client, transport } = await connected();
    const operation = {
      opId: "op-move",
      kind: "node.move" as const,
      payload: { id: "node-edge", position: { x: 3, y: 4 } },
    };
    const pending = client.submit(operation);
    transport.emitMessage({
      type: "broadcast",
      opId: "op-move",
      version: 3,
      operation,
    });
    expect(client.getConfirmed()?.version).toBe(3);
    transport.emitMessage({
      type: "ack",
      opId: "op-move",
      receipt: { operation, version: 3 },
      replayed: false,
    });
    await expect(pending).resolves.toMatchObject({
      status: "committed",
      replayed: false,
    });

    // Duplicate broadcast and duplicate ack are ignored.
    transport.emitMessage({
      type: "broadcast",
      opId: "op-move",
      version: 3,
      operation,
    });
    transport.emitMessage({
      type: "ack",
      opId: "op-move",
      receipt: { operation, version: 3 },
      replayed: false,
    });
    expect(client.getConfirmed()?.version).toBe(3);
    expect(client.getConfirmed()?.document.nodes[1]?.position).toEqual({
      x: 3,
      y: 4,
    });
  });

  test("resolves a replay receipt without rebroadcast or version rollback", async () => {
    const { client, transport } = await connected();
    transport.emitMessage({
      type: "broadcast",
      opId: "other-op",
      version: 3,
      operation: {
        opId: "other-op",
        kind: "node.move",
        payload: { id: "node-edge", position: { x: 1, y: 1 } },
      },
    });
    expect(client.getConfirmed()?.version).toBe(3);

    const operation = {
      opId: "op-replay",
      kind: "node.patch" as const,
      payload: { id: "node-core", changes: { label: "Replayed" } },
    };
    const pending = client.submit(operation);
    transport.emitMessage({
      type: "ack",
      opId: "op-replay",
      receipt: { operation, version: 2 },
      replayed: true,
    });
    await expect(pending).resolves.toEqual({
      status: "committed",
      opId: "op-replay",
      receipt: { operation, version: 2 },
      replayed: true,
    });
    expect(client.getConfirmed()?.version).toBe(3);
    expect(client.getConfirmed()?.document.nodes[0]?.label).toBe("Core router");
  });

  test("rejects mismatched acknowledgement operations and requires resync", async () => {
    const { client, transport } = await connected();
    const pending = client.submit({
      opId: "op-patch",
      kind: "node.patch",
      payload: { id: "node-core", changes: { label: "Mine" } },
    });
    transport.emitMessage({
      type: "ack",
      opId: "op-patch",
      receipt: {
        operation: {
          opId: "op-patch",
          kind: "node.patch",
          payload: { id: "node-core", changes: { label: "Other" } },
        },
        version: 3,
      },
      replayed: false,
    });
    await expect(pending).resolves.toMatchObject({
      status: "rejected",
      error: { code: "PROTOCOL_ERROR", retryable: false },
    });
    expect(client.getState()).toMatchObject({
      status: "resync-required",
      reason: "server-state",
    });
  });
});

describe("operation IDs, errors and resynchronization", () => {
  test("validates and generates operation IDs and rejects duplicate pending IDs", async () => {
    const { client, transport } = await connected();
    expect(isValidOperationId(createOperationId())).toBe(true);
    expect(isValidOperationId("bad id!")).toBe(false);

    const invalidId = await client.submit({
      opId: "bad id!",
      kind: "node.delete",
      payload: { id: "node-core" },
    });
    expect(invalidId).toMatchObject({
      status: "rejected",
      error: { code: "INVALID_OPERATION_ID" },
    });
    const invalidOperation = await client.submit({
      opId: "op-invalid",
      kind: "node.patch",
      payload: { id: "node-core", changes: {} },
    });
    expect(invalidOperation).toMatchObject({
      status: "rejected",
      error: { code: "INVALID_OPERATION" },
    });
    expect(transport.sent).toHaveLength(1);

    const withoutId = client.submit({
      kind: "node.move",
      payload: { id: "node-edge", position: { x: 2, y: 2 } },
    });
    const sent = transport.lastSent() as {
      operation: { opId: string };
    };
    expect(isValidOperationId(sent.operation.opId)).toBe(true);
    expect(sent.operation.opId.startsWith("op-")).toBe(true);
    expect(client.getPendingOperationIds()).toEqual([sent.operation.opId]);

    const duplicate = await client.submit({
      opId: sent.operation.opId,
      kind: "node.delete",
      payload: { id: "node-core" },
    });
    expect(duplicate).toMatchObject({
      status: "rejected",
      error: { code: "DUPLICATE_OPERATION_ID" },
    });
    transport.emitMessage({
      type: "error",
      opId: sent.operation.opId,
      error: { code: "CONFLICT", message: "Conflict." },
    });
    await expect(withoutId).resolves.toMatchObject({
      status: "rejected",
      error: { code: "CONFLICT", retryable: false },
    });
    const reused = await client.submit({
      opId: sent.operation.opId,
      kind: "node.delete",
      payload: { id: "node-core" },
    });
    expect(reused).toMatchObject({
      status: "rejected",
      error: { code: "OPERATION_ID_REUSED" },
    });
  });

  test("keeps INTERNAL_ERROR uncertain and allows retry with the original opId", async () => {
    const { client, transport } = await connected();
    const input = {
      opId: "op-retry",
      kind: "node.patch" as const,
      payload: { id: "node-core", changes: { label: "Retry" } },
    };
    const first = client.submit(input);
    transport.emitMessage({
      type: "error",
      opId: "op-retry",
      error: { code: "INTERNAL_ERROR", message: "Unexpected server error." },
    });
    await expect(first).resolves.toMatchObject({
      status: "rejected",
      error: { code: "INTERNAL_ERROR", retryable: true },
    });
    expect(client.getState().status).toBe("ready");

    const second = client.submit(input);
    expect(transport.lastSent()).toEqual({
      type: "operation",
      operation: input,
    });
    transport.emitMessage({
      type: "ack",
      opId: "op-retry",
      receipt: { operation: input, version: 3 },
      replayed: true,
    });
    await expect(second).resolves.toMatchObject({
      status: "committed",
      replayed: true,
    });
  });

  test("exposes a version-gap resync state without corrupting and recovers on explicit resync", async () => {
    const { client, transport } = await connected();
    const pending = client.submit({
      opId: "op-waiting",
      kind: "node.move",
      payload: { id: "node-edge", position: { x: 9, y: 9 } },
    });
    transport.emitMessage({
      type: "broadcast",
      opId: "op-gap",
      version: 5,
      operation: {
        opId: "op-gap",
        kind: "node.move",
        payload: { id: "node-edge", position: { x: 1, y: 2 } },
      },
    });
    expect(client.getState()).toEqual({
      status: "resync-required",
      reason: "version-gap",
      confirmed: {
        workspaceId: WORKSPACE_ID,
        diagramId: DIAGRAM_ID,
        version: 2,
        document: baseDocument(2),
      },
    });
    await expect(pending).resolves.toMatchObject({
      status: "rejected",
      error: { code: "RESYNC_REQUIRED", retryable: true },
    });
    expect(client.getConfirmed()?.document).toEqual(baseDocument(2));

    expect(client.resync()).toBe(true);
    expect(transport.lastSent()).toEqual({
      type: "join",
      workspaceId: WORKSPACE_ID,
      diagramId: DIAGRAM_ID,
    });
    const resyncedDocument: DiagramDocument = {
      ...baseDocument(5),
      nodes: baseDocument(2).nodes.map((node) =>
        node.id === "node-edge" ? { ...node, position: { x: 1, y: 2 } } : node,
      ),
    };
    transport.emitMessage(snapshotMessage(5, { document: resyncedDocument }));
    expect(client.getState()).toEqual({
      status: "ready",
      confirmed: {
        workspaceId: WORKSPACE_ID,
        diagramId: DIAGRAM_ID,
        version: 5,
        document: resyncedDocument,
      },
    });
  });

  test("rejects malformed, stale, wrong-scope and unapplicable server messages safely", async () => {
    // Malformed frame after ready.
    {
      const { client, transport } = await connected();
      transport.emitRaw("{not json");
      expect(client.getState()).toMatchObject({
        status: "resync-required",
        reason: "malformed-message",
      });
      expect(client.getConfirmed()?.version).toBe(2);
    }
    // Non-string frame.
    {
      const { client, transport } = await connected();
      transport.emitRaw(new Uint8Array([1, 2, 3]));
      expect(client.getState()).toMatchObject({
        status: "resync-required",
        reason: "malformed-message",
      });
    }
    // Wrong diagram snapshot on initial connect never becomes ready.
    {
      const { client, transports } = setup();
      client.connect();
      const transport = transports[0]!;
      transport.emitOpen();
      transport.emitMessage(
        snapshotMessage(2, { diagramId: OTHER_DIAGRAM_ID }),
      );
      expect(client.getState()).toMatchObject({
        status: "resync-required",
        reason: "server-state",
        confirmed: null,
      });
      expect(client.getConfirmed()).toBeNull();
    }
    // Stale snapshot during explicit resync does not roll back.
    {
      const { client, transport } = await connected();
      client.resync();
      transport.emitMessage(
        snapshotMessage(1, {
          document: baseDocument(1),
        }),
      );
      expect(client.getState()).toMatchObject({
        status: "resync-required",
        reason: "stale-version",
      });
      expect(client.getConfirmed()?.version).toBe(2);
    }
    // Broadcast whose operation cannot apply to the confirmed graph.
    {
      const { client, transport } = await connected();
      transport.emitMessage({
        type: "broadcast",
        opId: "op-missing",
        version: 3,
        operation: {
          opId: "op-missing",
          kind: "node.patch",
          payload: { id: "ghost", changes: { label: "Nope" } },
        },
      });
      expect(client.getState()).toMatchObject({
        status: "resync-required",
        reason: "operation-apply-failed",
      });
      expect(client.getConfirmed()?.document).toEqual(baseDocument(2));
    }
    // Server says the connection is no longer joined.
    {
      const { client, transport } = await connected();
      const pending = client.submit({
        opId: "op-after-leave",
        kind: "node.delete",
        payload: { id: "node-core" },
      });
      transport.emitMessage({
        type: "error",
        opId: "op-after-leave",
        error: { code: "NOT_JOINED", message: "Join first." },
      });
      await expect(pending).resolves.toMatchObject({
        status: "rejected",
        error: { code: "NOT_JOINED" },
      });
      expect(client.getState()).toMatchObject({
        status: "resync-required",
        reason: "server-state",
      });
    }
  });

  test("handles join denial, UNAUTHENTICATED and connection close as unavailable", async () => {
    {
      const { client, transports } = setup();
      client.connect();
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
      const submit = await client.submit({
        opId: "op-after-denial",
        kind: "node.delete",
        payload: { id: "node-core" },
      });
      expect(submit).toMatchObject({
        status: "rejected",
        error: { code: "NOT_READY" },
      });
    }
    {
      const { client, transport } = await connected();
      const pending = client.submit({
        opId: "op-expired",
        kind: "node.delete",
        payload: { id: "node-core" },
      });
      transport.emitMessage({
        type: "error",
        opId: "op-expired",
        error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
      });
      await expect(pending).resolves.toMatchObject({
        status: "rejected",
        error: { code: "UNAUTHENTICATED", retryable: false },
      });
      expect(client.getState()).toEqual({
        status: "unavailable",
        reason: "session-unavailable",
        code: "UNAUTHENTICATED",
        message: "Sign in to continue.",
        closeCode: null,
      });
      transport.emitClose(4401, "Session expired");
      expect(client.getState()).toMatchObject({
        status: "unavailable",
        reason: "session-unavailable",
        closeCode: 4401,
      });
    }
    {
      const { client, transport } = await connected();
      const pending = client.submit({
        opId: "op-closing",
        kind: "node.delete",
        payload: { id: "node-core" },
      });
      transport.emitClose(1009, "Too big");
      await expect(pending).resolves.toMatchObject({
        status: "rejected",
        error: { code: "CONNECTION_CLOSED", retryable: true },
      });
      expect(client.getState()).toEqual({
        status: "unavailable",
        reason: "connection-closed",
        code: null,
        message: "The live connection closed.",
        closeCode: 1009,
      });
    }
  });
});

describe("cleanup and stale-message isolation", () => {
  test("ignores late messages and close from an old connection after reconnect", async () => {
    const { client, transports, states } = setup();
    client.connect();
    const first = transports[0]!;
    first.emitOpen();
    first.emitMessage(snapshotMessage(2));
    client.disconnect();

    client.connect();
    const second = transports[1]!;
    expect(second).not.toBe(first);
    // Late events from the disposed transport cannot mutate the new attempt.
    first.emitMessage(snapshotMessage(8));
    first.emitClose(1011, "Old connection");
    expect(client.getState()).toEqual({
      status: "connecting",
      workspaceId: WORKSPACE_ID,
      diagramId: DIAGRAM_ID,
    });
    expect(client.getConfirmed()).toBeNull();
    second.emitOpen();
    second.emitMessage(snapshotMessage(3));
    expect(client.getState()).toMatchObject({
      status: "ready",
      confirmed: { version: 3 },
    });
    const stateCount = states.length;
    first.emitMessage({
      type: "broadcast",
      opId: "stale-op",
      version: 4,
      operation: {
        opId: "stale-op",
        kind: "node.delete",
        payload: { id: "node-core" },
      },
    });
    first.emitClose(4401, "Late close");
    expect(states).toHaveLength(stateCount);
    expect(client.getConfirmed()?.version).toBe(3);
  });

  test("ignores inbound events after the authenticated session changes", async () => {
    let activeUserId: string | null = USER_ID;
    const { client, transport } = await connected({
      getActiveUserId: () => activeUserId,
    });
    const pending = client.submit({
      opId: "op-session",
      kind: "node.delete",
      payload: { id: "node-core" },
    });
    activeUserId = "55555555-5555-4555-8555-555555555555";
    transport.emitMessage({
      type: "broadcast",
      opId: "other-session",
      version: 3,
      operation: {
        opId: "other-session",
        kind: "node.delete",
        payload: { id: "node-core" },
      },
    });
    await expect(pending).resolves.toMatchObject({
      status: "rejected",
      error: { code: "SESSION_UNAVAILABLE" },
    });
    expect(client.getState()).toMatchObject({
      status: "unavailable",
      reason: "session-unavailable",
    });
    expect(client.getConfirmed()).toBeNull();
    expect(transport.closed).toEqual({ code: 1000, reason: "Session changed" });
  });

  test("another diagram client cannot accept a snapshot for this diagram scope", async () => {
    const other = setup({ diagramId: OTHER_DIAGRAM_ID, userId: USER_ID });
    other.client.connect();
    const transport = other.transports[0]!;
    transport.emitOpen();
    transport.emitMessage(snapshotMessage(2, { diagramId: DIAGRAM_ID }));
    expect(other.client.getState()).toMatchObject({
      status: "resync-required",
      reason: "server-state",
      confirmed: null,
    });
  });
});

describe("protocol boundary and reducer helpers", () => {
  test("rejects malformed server frames and extra keys", () => {
    const cases = [
      "{not json",
      "null",
      JSON.stringify({ type: "snapshot", workspaceId: WORKSPACE_ID }),
      JSON.stringify({
        type: "ack",
        opId: "op-1",
        receipt: {
          operation: { opId: "op-1", kind: "node.explode", payload: {} },
          version: 3,
        },
        replayed: false,
      }),
      JSON.stringify({
        type: "broadcast",
        opId: "op-1",
        version: 3,
        operation: {
          opId: "op-1",
          kind: "node.delete",
          payload: { id: "node-core" },
        },
        extra: true,
      }),
      JSON.stringify({
        type: "error",
        opId: null,
        error: { code: "SOMETHING", message: "x" },
      }),
    ];
    for (const raw of cases) {
      expect(parseServerFrame(raw).ok).toBe(false);
    }
  });

  test("accepts Client and Load balancer frames and rejects unknown node types", () => {
    const document: DiagramDocument = {
      schemaVersion: 1,
      version: 3,
      nodes: [
        {
          id: "n-client",
          type: "client",
          position: { x: 0, y: 0 },
          label: "Client",
        },
        {
          id: "n-lb",
          type: "load-balancer",
          position: { x: 160, y: 0 },
          label: "Load balancer",
        },
      ],
      edges: [{ id: "e-1", source: "n-client", target: "n-lb" }],
    };
    const snapshot = parseServerFrame(
      JSON.stringify({
        type: "snapshot",
        workspaceId: WORKSPACE_ID,
        diagramId: DIAGRAM_ID,
        version: 3,
        document,
      }),
    );
    expect(snapshot.ok).toBe(true);
    if (snapshot.ok && snapshot.message.type === "snapshot") {
      expect(snapshot.message.document.nodes.map((node) => node.type)).toEqual([
        "client",
        "load-balancer",
      ]);
    }
    const broadcast = parseServerFrame(
      JSON.stringify({
        type: "broadcast",
        opId: "op-create-lb",
        version: 4,
        operation: {
          opId: "op-create-lb",
          kind: "node.create",
          payload: {
            node: {
              id: "n-lb-2",
              type: "load-balancer",
              position: { x: 320, y: 0 },
              label: "Edge balancer",
            },
          },
        },
      }),
    );
    expect(broadcast.ok).toBe(true);

    for (const type of [
      "uml-component",
      "Client",
      "Load balancer",
      "loadbalancer",
      "Component",
      "components",
    ]) {
      const unknown = parseServerFrame(
        JSON.stringify({
          type: "snapshot",
          workspaceId: WORKSPACE_ID,
          diagramId: DIAGRAM_ID,
          version: 3,
          document: {
            ...document,
            nodes: [
              {
                id: "n-unknown",
                type,
                position: { x: 0, y: 0 },
                label: "Unknown",
              },
            ],
            edges: [],
          },
        }),
      );
      expect(unknown.ok).toBe(false);
    }
  });

  test("accepts Queue and Worker snapshot and node.create frames and rejects near-matches", () => {
    const document: DiagramDocument = {
      schemaVersion: 1,
      version: 3,
      nodes: [
        {
          id: "n-queue",
          type: "queue",
          position: { x: 0, y: 0 },
          label: "Order jobs",
        },
        {
          id: "n-worker",
          type: "worker",
          position: { x: 160, y: 0 },
          label: "Order processor",
        },
        {
          id: "n-db",
          type: "database",
          position: { x: 320, y: 0 },
          label: "Orders DB",
        },
      ],
      edges: [
        {
          id: "e-queue-worker",
          source: "n-queue",
          target: "n-worker",
          label: "Deliver job",
          endArrowhead: "arrow",
        },
        {
          id: "e-worker-db",
          source: "n-worker",
          target: "n-db",
          label: "Write order record",
          endArrowhead: "arrow",
        },
      ],
    };
    const snapshot = parseServerFrame(
      JSON.stringify({
        type: "snapshot",
        workspaceId: WORKSPACE_ID,
        diagramId: DIAGRAM_ID,
        version: 3,
        document,
      }),
    );
    expect(snapshot.ok).toBe(true);
    if (snapshot.ok && snapshot.message.type === "snapshot") {
      expect(snapshot.message.document.nodes.map((node) => node.type)).toEqual([
        "queue",
        "worker",
        "database",
      ]);
      expect(snapshot.message.document.edges[0]?.label).toBe("Deliver job");
    }
    const broadcast = parseServerFrame(
      JSON.stringify({
        type: "broadcast",
        opId: "op-create-worker",
        version: 4,
        operation: {
          opId: "op-create-worker",
          kind: "node.create",
          payload: {
            node: {
              id: "n-worker-2",
              type: "worker",
              position: { x: 480, y: 0 },
              label: "Order processor",
            },
          },
        },
      }),
    );
    expect(broadcast.ok).toBe(true);

    for (const type of [
      "Queue",
      "Worker",
      "queues",
      "workers",
      "message-queue",
      "queue-node",
      "worker-node",
      "job-worker",
    ]) {
      const unknown = parseServerFrame(
        JSON.stringify({
          type: "snapshot",
          workspaceId: WORKSPACE_ID,
          diagramId: DIAGRAM_ID,
          version: 3,
          document: {
            ...document,
            nodes: [
              {
                id: "n-unknown",
                type,
                position: { x: 0, y: 0 },
                label: "Unknown",
              },
            ],
            edges: [],
          },
        }),
      );
      expect(unknown.ok).toBe(false);
    }
  });

  test("accepts Component snapshot and node.create frames and rejects Component near-matches", () => {
    const document: DiagramDocument = {
      schemaVersion: 1,
      version: 3,
      nodes: [
        {
          id: "n-component",
          type: "component",
          position: { x: 0, y: 0 },
          label: "Component",
        },
        {
          id: "n-db",
          type: "database",
          position: { x: 160, y: 0 },
          label: "PostgreSQL",
        },
      ],
      edges: [
        {
          id: "e-1",
          source: "n-component",
          target: "n-db",
          label: "SQL",
        },
      ],
    };
    const snapshot = parseServerFrame(
      JSON.stringify({
        type: "snapshot",
        workspaceId: WORKSPACE_ID,
        diagramId: DIAGRAM_ID,
        version: 3,
        document,
      }),
    );
    expect(snapshot.ok).toBe(true);
    if (snapshot.ok && snapshot.message.type === "snapshot") {
      expect(snapshot.message.document.nodes.map((node) => node.type)).toEqual([
        "component",
        "database",
      ]);
      expect(snapshot.message.document.edges[0]?.label).toBe("SQL");
    }
    const broadcast = parseServerFrame(
      JSON.stringify({
        type: "broadcast",
        opId: "op-create-component",
        version: 4,
        operation: {
          opId: "op-create-component",
          kind: "node.create",
          payload: {
            node: {
              id: "n-component-2",
              type: "component",
              position: { x: 320, y: 0 },
              label: "Checkout service",
            },
          },
        },
      }),
    );
    expect(broadcast.ok).toBe(true);

    for (const type of [
      "Component",
      "uml-component",
      "components",
      "component-diagram",
      "uml",
    ]) {
      const unknown = parseServerFrame(
        JSON.stringify({
          type: "snapshot",
          workspaceId: WORKSPACE_ID,
          diagramId: DIAGRAM_ID,
          version: 3,
          document: {
            ...document,
            nodes: [
              {
                id: "n-unknown",
                type,
                position: { x: 0, y: 0 },
                label: "Unknown",
              },
            ],
            edges: [],
          },
        }),
      );
      expect(unknown.ok).toBe(false);
    }
  });

  test("compares canonical operations independent of key order", () => {
    const left = {
      opId: "op-1",
      kind: "node.patch" as const,
      payload: { changes: { label: "A", colorToken: null }, id: "node-core" },
    };
    const right = {
      opId: "op-1",
      kind: "node.patch" as const,
      payload: { id: "node-core", changes: { colorToken: null, label: "A" } },
    };
    expect(areOperationsEqual(left as never, right as never)).toBe(true);
  });

  test("reducer returns null instead of mutating when an operation cannot apply", () => {
    const document = baseDocument(2);
    expect(
      applyConfirmedOperation(document, {
        opId: "op-missing",
        kind: "node.delete",
        payload: { id: "ghost" },
      }),
    ).toBeNull();
    expect(
      applyConfirmedOperation(document, {
        opId: "op-shape",
        kind: "node.patch",
        payload: { id: "node-edge", changes: { shape: "ellipse" } },
      }),
    ).toBeNull();
    expect(document.nodes[0]?.label).toBe("Core router");
  });

  test("parses and applies geometry patches while preserving unrelated fields", () => {
    const raw = JSON.stringify({
      type: "broadcast",
      opId: "op-resize",
      version: 3,
      operation: {
        opId: "op-resize",
        kind: "node.patch",
        payload: {
          id: "node-core",
          changes: {
            position: { x: 80, y: -20 },
            size: { width: 240, height: 96 },
          },
        },
      },
    });
    const parsed = parseServerFrame(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || parsed.message.type !== "broadcast") {
      return;
    }
    const document = baseDocument(2);
    const updated = applyConfirmedOperation(document, parsed.message.operation);
    expect(updated?.nodes[0]).toEqual({
      ...document.nodes[0],
      position: { x: 80, y: -20 },
      size: { width: 240, height: 96 },
    });
    expect(document.nodes[0]?.size).toBeUndefined();

    expect(
      applyConfirmedOperation(document, {
        opId: "op-bad-size",
        kind: "node.patch",
        payload: {
          id: "node-core",
          changes: { size: { width: 10, height: 96 } },
        },
      }),
    ).toBeNull();
    expect(
      parseServerFrame(
        JSON.stringify({
          type: "broadcast",
          opId: "op-bad-size",
          version: 3,
          operation: {
            opId: "op-bad-size",
            kind: "node.patch",
            payload: {
              id: "node-core",
              changes: { size: { width: 10, height: 96 } },
            },
          },
        }),
      ).ok,
    ).toBe(false);
  });
});

describe("ephemeral presence", () => {
  const connectionId = "55555555-5555-4555-8555-555555555555";
  const peerId = "66666666-6666-4666-8666-666666666666";
  const self = {
    connectionId,
    userId: USER_ID,
    displayName: "Local user",
    cursor: null,
    nodeIds: [],
    edgeIds: [],
  };
  const peer = { ...self, connectionId: peerId, displayName: "Other tab" };
  const currentRoster: RealtimeServerMessage = {
    type: "participants",
    diagramId: DIAGRAM_ID,
    selfConnectionId: connectionId,
    participants: [self, peer],
  };

  test("coalesces cursor and selection, clears idle cursor, and discards pending markers on rejoin", async () => {
    vi.useFakeTimers();
    try {
      const { client, transport, transports } = await connected();
      const presence = vi.fn();
      client.subscribePresence(presence);
      const confirmed = client.getConfirmed();
      transport.emitMessage(currentRoster);
      expect(presence).toHaveBeenLastCalledWith([self, peer], connectionId);
      client.updatePresence({ cursor: { x: 1, y: 2 } });
      client.updatePresence({
        cursor: { x: 10, y: -20 },
        nodeIds: ["node-core"],
      });
      expect(transport.sent).toHaveLength(1);
      vi.advanceTimersByTime(100);
      expect(transport.sent).toHaveLength(2);
      expect(transport.lastSent()).toEqual({
        type: "presence",
        cursor: { x: 10, y: -20 },
        nodeIds: ["node-core"],
        edgeIds: [],
      });
      vi.advanceTimersByTime(5000);
      expect(transport.lastSent()).toMatchObject({
        cursor: null,
        nodeIds: ["node-core"],
      });
      expect(client.getConfirmed()).toBe(confirmed);
      expect(client.getPendingOperationIds()).toEqual([]);

      client.updatePresence({ cursor: { x: 11, y: 12 } });
      transport.emitClose(1006);
      expect(presence).toHaveBeenLastCalledWith([], null);
      vi.advanceTimersByTime(1000);
      expect(transport.sent).toHaveLength(3);
      expect(client.connect()).toBe(true);
      const rejoined = transports[1]!;
      rejoined.emitOpen();
      rejoined.emitMessage(snapshotMessage());
      rejoined.emitMessage(currentRoster);
      client.updatePresence({ cursor: { x: 20, y: 25 } });
      vi.advanceTimersByTime(100);
      expect(rejoined.lastSent()).toMatchObject({
        type: "presence",
        cursor: { x: 20, y: 25 },
        nodeIds: [],
        edgeIds: [],
      });
      transport.emitMessage({
        type: "participant-left",
        diagramId: DIAGRAM_ID,
        connectionId: peerId,
      });
      expect(presence).toHaveBeenLastCalledWith([self, peer], connectionId);
      client.disconnect();
      expect(presence).toHaveBeenLastCalledWith([], null);
    } finally {
      vi.useRealTimers();
    }
  });

  test("discards malformed or cross-diagram presence and clears on terminal session denial", async () => {
    const { client, transport } = await connected();
    const presence = vi.fn();
    client.subscribePresence(presence);
    transport.emitMessage({ ...currentRoster, diagramId: OTHER_DIAGRAM_ID });
    transport.emitRaw(
      JSON.stringify({
        ...currentRoster,
        participants: [{ ...self, email: "private@example.com" }],
      }),
    );
    expect(presence).not.toHaveBeenCalled();
    expect(client.getState().status).toBe("ready");
    transport.emitMessage(currentRoster);
    transport.emitMessage({
      type: "participant-left",
      diagramId: DIAGRAM_ID,
      connectionId: peerId,
    });
    expect(presence).toHaveBeenLastCalledWith([self], connectionId);
    transport.emitMessage({
      type: "error",
      opId: null,
      error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
    });
    expect(presence).toHaveBeenLastCalledWith([], null);
    expect(client.getState().status).toBe("unavailable");
  });
});

test("fits large presence selections within the socket frame budget", async () => {
  vi.useFakeTimers();
  try {
    const { client, transport } = await connected();
    const connectionId = "55555555-5555-4555-8555-555555555555";
    transport.emitMessage({
      type: "participants",
      diagramId: DIAGRAM_ID,
      selfConnectionId: connectionId,
      participants: [
        {
          connectionId,
          userId: USER_ID,
          displayName: "Local user",
          cursor: null,
          nodeIds: [],
          edgeIds: [],
        },
      ],
    });
    const ids = Array.from(
      { length: 1000 },
      (_, index) => `${index}${"é".repeat(120)}`,
    );
    client.updatePresence({ edgeIds: ids });
    vi.advanceTimersByTime(100);
    const frame = transport.sent.at(-1)!;
    expect(new TextEncoder().encode(frame).byteLength).toBeLessThanOrEqual(
      64 * 1024,
    );
    const bounded = JSON.parse(frame) as { type: string; edgeIds: string[] };
    expect(bounded.type).toBe("presence");
    expect(bounded.edgeIds.length).toBeGreaterThan(0);
    expect(bounded.edgeIds.length).toBeLessThan(ids.length);
    expect(bounded.edgeIds).toEqual(ids.slice(0, bounded.edgeIds.length));
    client.disconnect();
  } finally {
    vi.useRealTimers();
  }
});
