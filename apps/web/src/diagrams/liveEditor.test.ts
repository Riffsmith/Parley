import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { DiagramDocument, RealtimeServerMessage } from "@parley/shared";
import {
  type RealtimeTransport,
  type RealtimeTransportFactory,
  type RealtimeTransportHandlers,
} from "../realtime/index.ts";
import {
  deletionIntents,
  edgeCreateIntent,
  edgePropertyIntent,
  moveIntents,
  nodeCreateIntent,
  nodePropertyIntent,
} from "./intents.ts";
import { nodeResizeIntent } from "./nodeResize.ts";
import {
  LiveDiagramEditor,
  type LiveDiagramEditorOptions,
  type LiveEditorSnapshot,
} from "./liveEditor.ts";
import { describeLiveStatus } from "./livePresentation.ts";
import {
  changePropertyText,
  commitPropertyText,
  commitPropertyTextOnBlur,
  createPropertyTextState,
  propertyLabelKey,
  syncPropertyText,
} from "./propertyEditor.ts";
import { createStencilNode, stencils } from "./stencils.ts";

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
        colorToken: "primary-2",
      },
      {
        id: "node-edge",
        type: "router",
        position: { x: 0, y: 0 },
        label: "Edge",
      },
      {
        id: "node-other",
        type: "server",
        position: { x: 300, y: 80 },
        label: "Other",
      },
    ],
    edges: [
      {
        id: "link-1",
        source: "node-core",
        target: "node-edge",
        label: "peer",
      },
      {
        id: "link-2",
        source: "node-edge",
        target: "node-other",
      },
    ],
  };
}

function snapshotMessage(
  version = 2,
  document: DiagramDocument = baseDocument(version),
): RealtimeServerMessage {
  return {
    type: "snapshot",
    workspaceId: WORKSPACE_ID,
    diagramId: DIAGRAM_ID,
    version,
    document,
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

  emitError(): void {
    this.handlers.onError();
  }

  emitMessage(message: RealtimeServerMessage): void {
    this.handlers.onMessage(JSON.stringify(message));
  }

  emitClose(code = 1000, reason = ""): void {
    this.handlers.onClose({ code, reason });
  }

  frames(): unknown[] {
    return this.sent.map((raw) => JSON.parse(raw) as unknown);
  }

  operations(): {
    opId: string;
    kind: string;
    payload: Record<string, unknown>;
  }[] {
    return this.frames().flatMap((frame) => {
      const record = frame as {
        type?: string;
        operation?: {
          opId: string;
          kind: string;
          payload: Record<string, unknown>;
        };
      };
      return record.type === "operation" && record.operation
        ? [record.operation]
        : [];
    });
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

function setup(overrides: Partial<LiveDiagramEditorOptions> = {}): {
  editor: LiveDiagramEditor;
  transports: FakeTransport[];
  snapshots: LiveEditorSnapshot[];
  timers: ManualTimers;
} {
  const transports: FakeTransport[] = [];
  const timers = new ManualTimers();
  const factory: RealtimeTransportFactory = (handlers) => {
    const transport = new FakeTransport(handlers);
    transports.push(transport);
    return transport;
  };
  const editor = new LiveDiagramEditor({
    workspaceId: WORKSPACE_ID,
    diagramId: DIAGRAM_ID,
    userId: USER_ID,
    transportFactory: factory,
    reconnect: {
      policy: {
        maxAttempts: 2,
        baseDelayMs: 100,
        maxDelayMs: 400,
        jitterRatio: 0,
      },
      random: () => 1,
      timers,
    },
    ...overrides,
  });
  const snapshots: LiveEditorSnapshot[] = [];
  editor.subscribe((snapshot) => snapshots.push(snapshot));
  editor.start();
  return { editor, transports, snapshots, timers };
}

function connectReady(
  editor: LiveDiagramEditor,
  transports: FakeTransport[],
  version = 2,
  document: DiagramDocument = baseDocument(version),
): FakeTransport {
  const transport = transports[0]!;
  transport.emitOpen();
  transport.emitMessage(snapshotMessage(version, document));
  expect(editor.getSnapshot().clientStatus).toBe("ready");
  return transport;
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("editor intent mapping", () => {
  test("maps palette placement, connections and property edits to S5A intents", () => {
    const node = createStencilNode(
      stencils.router,
      { x: 12, y: -4 },
      "node-new",
    );
    expect(node).toEqual({
      id: "node-new",
      type: "router",
      position: { x: 12, y: -4 },
      label: "Router",
    });
    expect(nodeCreateIntent(node)).toEqual({
      kind: "node.create",
      payload: { node },
    });
    expect(
      edgeCreateIntent({
        id: "edge-new",
        source: "node-new",
        target: "node-core",
      }),
    ).toEqual({
      kind: "edge.create",
      payload: {
        edge: { id: "edge-new", source: "node-new", target: "node-core" },
      },
    });

    const document = baseDocument(2);
    const core = document.nodes[0]!;
    const edge = document.edges[0]!;
    expect(
      nodePropertyIntent(core, { field: "label", value: "Backbone" }),
    ).toEqual({
      kind: "node.patch",
      payload: { id: "node-core", changes: { label: "Backbone" } },
    });
    expect(
      nodePropertyIntent(core, { field: "label", value: "Core router" }),
    ).toBeNull();
    expect(nodePropertyIntent(core, { field: "color", value: "" })).toEqual({
      kind: "node.patch",
      payload: { id: "node-core", changes: { colorToken: null } },
    });
    expect(
      nodePropertyIntent(document.nodes[1]!, {
        field: "shape",
        value: "ellipse",
      }),
    ).toBeNull();
    expect(edgePropertyIntent(edge, { field: "label", value: "" })).toEqual({
      kind: "edge.patch",
      payload: { id: "link-1", changes: { label: null } },
    });
    expect(
      edgePropertyIntent(edge, { field: "color", value: "accent" }),
    ).toEqual({
      kind: "edge.patch",
      payload: { id: "link-1", changes: { colorToken: "accent" } },
    });
    expect(edgePropertyIntent(edge, { field: "color", value: "" })).toBeNull();
  });

  test("maps custom node border colors and keeps edge colors preset-only", () => {
    const document = baseDocument(2);
    const core = document.nodes[0]!;
    const edge = document.edges[0]!;
    expect(
      nodePropertyIntent(core, { field: "color", value: "#12A4D9" }),
    ).toEqual({
      kind: "node.patch",
      payload: { id: "node-core", changes: { colorToken: "#12A4D9" } },
    });
    expect(
      nodePropertyIntent(core, { field: "color", value: "accent" }),
    ).toEqual({
      kind: "node.patch",
      payload: { id: "node-core", changes: { colorToken: "accent" } },
    });
    expect(
      edgePropertyIntent(edge, { field: "color", value: "#12A4D9" }),
    ).toBeNull();
    expect(
      nodePropertyIntent(core, { field: "color", value: "#12a4d9" }),
    ).toBeNull();
  });

  test("maps only changed nodes to move intents at drag end", () => {
    const document = baseDocument(2);
    const intents = moveIntents(
      document.nodes,
      new Map([
        ["node-core", { x: 120, y: -40 }],
        ["node-edge", { x: 10, y: 20 }],
        ["missing", { x: 1, y: 1 }],
      ]),
    );
    expect(intents).toEqual([
      {
        kind: "node.move",
        payload: { id: "node-edge", position: { x: 10, y: 20 } },
      },
    ]);
    expect(
      moveIntents(
        document.nodes,
        new Map([["node-edge", { x: Number.NaN, y: 0 }]]),
      ),
    ).toEqual([]);
  });

  test("orders multi-selection deletion and skips incident edges", () => {
    const document = baseDocument(2);
    const intents = deletionIntents(
      document.nodes,
      document.edges,
      new Set(["node-core"]),
      new Set(["link-1", "link-2"]),
    );
    expect(intents).toEqual([
      { kind: "node.delete", payload: { id: "node-core" } },
      { kind: "edge.delete", payload: { id: "link-2" } },
    ]);
  });
});

describe("property commit timing", () => {
  test("keeps typing local until a deliberate Enter or blur commit", () => {
    let state = createPropertyTextState("Router");
    state = changePropertyText(state, "Core router");
    expect(state).toEqual({
      value: "Core router",
      base: "Router",
      lastSubmitted: null,
    });
    expect(propertyLabelKey("Enter", false)).toBe("commit");
    expect(propertyLabelKey("Enter", true)).toBe("newline");
    expect(propertyLabelKey("a", false)).toBe("newline");

    const first = commitPropertyText(state);
    expect(first.commit).toBe("Core router");
    expect(first.state.lastSubmitted).toBe("Core router");
    // A blur immediately after Enter does not resend the same value.
    expect(commitPropertyText(first.state).commit).toBeNull();

    const confirmed = syncPropertyText(first.state, "Core router");
    expect(confirmed).toEqual({
      value: "Core router",
      base: "Core router",
      lastSubmitted: null,
    });
    expect(syncPropertyText(confirmed, "Remote rename").value).toBe(
      "Remote rename",
    );
  });

  test("retains a failed local edit and does not overwrite unsent text with remote values", () => {
    let state = createPropertyTextState("Router");
    state = changePropertyText(state, "Mine");
    const attempt = commitPropertyText(state);
    expect(attempt.commit).toBe("Mine");
    // The server rejected the edit, so the external value is still "Router".
    const afterFailure = syncPropertyText(attempt.state, "Router");
    expect(afterFailure.value).toBe("Mine");
    expect(afterFailure.base).toBe("Router");
    expect(commitPropertyText(afterFailure).commit).toBeNull();

    // A remote change to the same element also leaves unsent local text alone.
    expect(syncPropertyText(afterFailure, "Remote").value).toBe("Mine");
  });

  test("suppresses a hide-time blur without discarding or committing the draft", () => {
    let state = createPropertyTextState("Router");
    state = changePropertyText(state, "Unsent rename");
    const hidden = commitPropertyTextOnBlur(state, true);
    expect(hidden.commit).toBeNull();
    expect(hidden.state).toBe(state);
    expect(hidden.state.value).toBe("Unsent rename");
    expect(hidden.state.base).toBe("Router");

    // An ordinary blur after reopening still commits the preserved draft once.
    const normal = commitPropertyTextOnBlur(hidden.state, false);
    expect(normal.commit).toBe("Unsent rename");
    expect(commitPropertyTextOnBlur(normal.state, false).commit).toBeNull();
  });
});

describe("live editor controller", () => {
  test("takes the initial graph and version only from the socket snapshot", () => {
    const { editor, transports } = setup();
    expect(describeLiveStatus(editor.getSnapshot()).text).toBe("Connecting…");
    expect(editor.getSnapshot().document).toBeNull();
    expect(editor.getSnapshot().canEdit).toBe(false);

    const transport = transports[0]!;
    transport.emitOpen();
    expect(transport.frames()).toEqual([
      { type: "join", workspaceId: WORKSPACE_ID, diagramId: DIAGRAM_ID },
    ]);
    expect(editor.getSnapshot().canEdit).toBe(false);

    transport.emitMessage(snapshotMessage(2));
    const snapshot = editor.getSnapshot();
    expect(snapshot.confirmedVersion).toBe(2);
    expect(snapshot.document).toEqual(baseDocument(2));
    expect(snapshot.canEdit).toBe(true);
    expect(describeLiveStatus(snapshot).text).toBe("Live");
  });

  test("submits one drag-end move and never sends intermediate positions", () => {
    const { editor, transports } = setup();
    const transport = connectReady(editor, transports);
    expect(transport.operations()).toEqual([]);

    const document = baseDocument(2);
    const intents = moveIntents(
      document.nodes,
      new Map([["node-edge", { x: 10, y: 20 }]]),
    );
    expect(editor.enqueueAll(intents)).toBe(1);
    expect(transport.operations()).toEqual([
      {
        opId: expect.any(String),
        kind: "node.move",
        payload: { id: "node-edge", position: { x: 10, y: 20 } },
      },
    ]);
    expect(editor.getSnapshot().document?.nodes[1]?.position).toEqual({
      x: 10,
      y: 20,
    });
    expect(editor.getSnapshot().confirmed?.document.nodes[1]?.position).toEqual(
      { x: 0, y: 0 },
    );
  });

  test("sequences multi-selection deletion one operation at a time", async () => {
    const { editor, transports } = setup();
    const transport = connectReady(editor, transports);
    const document = baseDocument(2);
    const intents = deletionIntents(
      document.nodes,
      document.edges,
      new Set(["node-core"]),
      new Set(["link-1", "link-2"]),
    );
    expect(editor.enqueueAll(intents)).toBe(2);
    expect(transport.operations().map((operation) => operation.kind)).toEqual([
      "node.delete",
    ]);
    expect(editor.getSnapshot().pendingCount).toBe(2);
    expect(editor.getSnapshot().saved).toBe(false);

    const first = transport.operations()[0]!;
    transport.emitMessage({
      type: "ack",
      opId: first.opId,
      receipt: { operation: first as never, version: 3 },
      replayed: false,
    });
    await flush();
    expect(editor.getSnapshot().saved).toBe(false);
    expect(transport.operations().map((operation) => operation.kind)).toEqual([
      "node.delete",
    ]);

    transport.emitMessage({
      type: "broadcast",
      opId: first.opId,
      version: 3,
      operation: first as never,
    });
    await flush();
    expect(transport.operations().map((operation) => operation.kind)).toEqual([
      "node.delete",
      "edge.delete",
    ]);
    expect(editor.getSnapshot().saved).toBe(false);
    expect(editor.getSnapshot().pendingCount).toBe(1);

    const second = transport.operations()[1]!;
    transport.emitMessage({
      type: "ack",
      opId: second.opId,
      receipt: { operation: second as never, version: 4 },
      replayed: false,
    });
    transport.emitMessage({
      type: "broadcast",
      opId: second.opId,
      version: 4,
      operation: second as never,
    });
    await flush();
    const snapshot = editor.getSnapshot();
    expect(snapshot.pendingCount).toBe(0);
    expect(snapshot.saved).toBe(true);
    expect(snapshot.confirmedVersion).toBe(4);
    expect(snapshot.document?.nodes.map((node) => node.id)).toEqual([
      "node-edge",
      "node-other",
    ]);
    expect(snapshot.document?.edges).toEqual([]);
    expect(describeLiveStatus(snapshot).text).toBe("Saved");
  });

  test("applies live custom border colors and presets without overwriting geometry or labels", async () => {
    const document = baseDocument(2);
    document.nodes[0] = {
      ...document.nodes[0]!,
      position: { x: 100, y: -20 },
      size: { width: 240, height: 96 },
    };
    const invalid = setup();
    const invalidTransport = connectReady(
      invalid.editor,
      invalid.transports,
      2,
      document,
    );
    // Invalid or non-canonical colors never enter the operation queue.
    expect(
      invalid.editor.enqueue({
        kind: "node.patch",
        payload: {
          id: "node-core",
          changes: { colorToken: "#12a4d9" },
        },
      }),
    ).toBe(false);
    expect(invalid.editor.getSnapshot().error?.kind).toBe("invalid");
    expect(invalidTransport.operations()).toEqual([]);
    invalid.editor.stop();

    const { editor, transports } = setup();
    const transport = connectReady(editor, transports, 2, document);

    const custom = nodePropertyIntent(document.nodes[0]!, {
      field: "color",
      value: "#12A4D9",
    });
    expect(custom).not.toBeNull();
    expect(editor.enqueue(custom!)).toBe(true);
    const first = transport.operations()[0]!;
    expect(first).toEqual({
      opId: expect.any(String),
      kind: "node.patch",
      payload: { id: "node-core", changes: { colorToken: "#12A4D9" } },
    });
    expect(editor.getSnapshot().document?.nodes[0]).toMatchObject({
      colorToken: "#12A4D9",
      position: { x: 100, y: -20 },
      size: { width: 240, height: 96 },
      label: "Core router",
      shape: "rectangle",
    });
    transport.emitMessage({
      type: "ack",
      opId: first.opId,
      receipt: { operation: first as never, version: 3 },
      replayed: false,
    });
    transport.emitMessage({
      type: "broadcast",
      opId: first.opId,
      version: 3,
      operation: first as never,
    });
    await flush();
    let snapshot = editor.getSnapshot();
    expect(snapshot.saved).toBe(true);
    expect(snapshot.confirmed?.document.nodes[0]).toMatchObject({
      colorToken: "#12A4D9",
      position: { x: 100, y: -20 },
      size: { width: 240, height: 96 },
      label: "Core router",
      shape: "rectangle",
    });

    // Switching back to a preset replaces the custom color and keeps geometry.
    const preset = nodePropertyIntent(snapshot.confirmed!.document.nodes[0]!, {
      field: "color",
      value: "accent",
    });
    expect(editor.enqueue(preset!)).toBe(true);
    const second = transport.operations()[1]!;
    transport.emitMessage({
      type: "ack",
      opId: second.opId,
      receipt: { operation: second as never, version: 4 },
      replayed: false,
    });
    transport.emitMessage({
      type: "broadcast",
      opId: second.opId,
      version: 4,
      operation: second as never,
    });
    await flush();
    snapshot = editor.getSnapshot();
    expect(snapshot.confirmed?.document.nodes[0]).toMatchObject({
      colorToken: "accent",
      position: { x: 100, y: -20 },
      size: { width: 240, height: 96 },
      label: "Core router",
      shape: "rectangle",
    });
  });

  test("never calls HTTP PUT from the live editor", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { editor, transports } = setup();
    const transport = connectReady(editor, transports);
    const node = createStencilNode(stencils.server, { x: 5, y: 6 }, "node-new");
    expect(editor.enqueue(nodeCreateIntent(node))).toBe(true);
    const operation = transport.operations()[0]!;
    transport.emitMessage({
      type: "ack",
      opId: operation.opId,
      receipt: { operation: operation as never, version: 3 },
      replayed: false,
    });
    transport.emitMessage({
      type: "broadcast",
      opId: operation.opId,
      version: 3,
      operation: operation as never,
    });
    await flush();
    expect(editor.getSnapshot().saved).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    const pageSource = readFileSync(
      fileURLToPath(new URL("../pages/DiagramEditorPage.tsx", import.meta.url)),
      "utf8",
    );
    expect(pageSource).not.toContain("saveDiagram");
    expect(pageSource).not.toContain("PUT");
  });

  test("applies remote broadcasts without sending them back or looping", async () => {
    const { editor, transports } = setup();
    const transport = connectReady(editor, transports);
    transport.emitMessage({
      type: "broadcast",
      opId: "remote-1",
      version: 3,
      operation: {
        opId: "remote-1",
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Remote" } },
      },
    });
    expect(editor.getSnapshot().document?.nodes[0]?.label).toBe("Remote");
    expect(editor.getSnapshot().confirmedVersion).toBe(3);
    expect(transport.operations()).toEqual([]);

    // A local pending edit and an independent remote edit both stay visible.
    expect(
      editor.enqueue({
        kind: "node.move",
        payload: { id: "node-edge", position: { x: 7, y: 8 } },
      }),
    ).toBe(true);
    expect(transport.operations()).toHaveLength(1);
    transport.emitMessage({
      type: "broadcast",
      opId: "remote-2",
      version: 4,
      operation: {
        opId: "remote-2",
        kind: "node.patch",
        payload: { id: "node-other", changes: { label: "Remote other" } },
      },
    });
    const draft = editor.getSnapshot().document;
    expect(draft?.nodes[1]?.position).toEqual({ x: 7, y: 8 });
    expect(draft?.nodes[2]?.label).toBe("Remote other");
    expect(transport.operations()).toHaveLength(1);

    const local = transport.operations()[0]!;
    transport.emitMessage({
      type: "ack",
      opId: local.opId,
      receipt: { operation: local as never, version: 5 },
      replayed: false,
    });
    transport.emitMessage({
      type: "broadcast",
      opId: local.opId,
      version: 5,
      operation: local as never,
    });
    await flush();
    expect(editor.getSnapshot().confirmedVersion).toBe(5);
    expect(editor.getSnapshot().saved).toBe(true);
    expect(transport.operations()).toHaveLength(1);
  });

  test("keeps pending edits distinct from confirmed state until the broadcast arrives", async () => {
    const { editor, transports } = setup();
    const transport = connectReady(editor, transports);
    expect(
      editor.enqueue({
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Backbone" } },
      }),
    ).toBe(true);
    const operation = transport.operations()[0]!;
    let snapshot = editor.getSnapshot();
    expect(snapshot.pendingCount).toBe(1);
    expect(snapshot.saving).toBe(true);
    expect(snapshot.saved).toBe(false);
    expect(snapshot.document?.nodes[0]?.label).toBe("Backbone");
    expect(snapshot.confirmed?.document.nodes[0]?.label).toBe("Core router");
    expect(describeLiveStatus(snapshot).text).toBe("Saving…");

    // Ack confirms receipt only; the confirmed graph is still version 2.
    transport.emitMessage({
      type: "ack",
      opId: operation.opId,
      receipt: { operation: operation as never, version: 3 },
      replayed: false,
    });
    await flush();
    snapshot = editor.getSnapshot();
    expect(snapshot.pendingCount).toBe(1);
    expect(snapshot.saved).toBe(false);
    expect(snapshot.confirmedVersion).toBe(2);
    expect(snapshot.document?.nodes[0]?.label).toBe("Backbone");

    transport.emitMessage({
      type: "broadcast",
      opId: operation.opId,
      version: 3,
      operation: operation as never,
    });
    await flush();
    snapshot = editor.getSnapshot();
    expect(snapshot.pendingCount).toBe(0);
    expect(snapshot.saved).toBe(true);
    expect(snapshot.confirmedVersion).toBe(3);
    expect(snapshot.confirmed?.document.nodes[0]?.label).toBe("Backbone");
    expect(describeLiveStatus(snapshot).text).toBe("Saved");
  });

  test("handles broadcast-before-ack overlap without applying a create twice", async () => {
    const { editor, transports } = setup();
    const transport = connectReady(editor, transports);
    const node = createStencilNode(stencils.server, { x: 5, y: 6 }, "node-new");
    expect(editor.enqueue(nodeCreateIntent(node))).toBe(true);
    const operation = transport.operations()[0]!;
    transport.emitMessage({
      type: "broadcast",
      opId: operation.opId,
      version: 3,
      operation: operation as never,
    });
    expect(editor.getSnapshot().document?.nodes).toHaveLength(4);
    expect(editor.getSnapshot().confirmedVersion).toBe(3);
    expect(editor.getSnapshot().saved).toBe(false);

    transport.emitMessage({
      type: "ack",
      opId: operation.opId,
      receipt: { operation: operation as never, version: 3 },
      replayed: false,
    });
    await flush();
    const snapshot = editor.getSnapshot();
    expect(snapshot.document?.nodes).toHaveLength(4);
    expect(snapshot.pendingCount).toBe(0);
    expect(snapshot.saved).toBe(true);
  });

  test("resolves a replay receipt with no broadcast and no version rollback", async () => {
    const document = baseDocument(2);
    document.nodes[0] = { ...document.nodes[0]!, label: "Backbone" };
    const { editor, transports } = setup();
    const transport = connectReady(editor, transports, 2, document);
    expect(
      editor.enqueue({
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Backbone" } },
      }),
    ).toBe(true);
    const operation = transport.operations()[0]!;
    transport.emitMessage({
      type: "ack",
      opId: operation.opId,
      receipt: { operation: operation as never, version: 2 },
      replayed: true,
    });
    await flush();
    const snapshot = editor.getSnapshot();
    expect(snapshot.confirmedVersion).toBe(2);
    expect(snapshot.pendingCount).toBe(0);
    expect(snapshot.saved).toBe(true);
    expect(snapshot.document?.nodes[0]?.label).toBe("Backbone");
  });

  test("retains the confirmed graph read-only and starts one retry when the connection closes before the broadcast", async () => {
    const { editor, transports, timers } = setup();
    const transport = connectReady(editor, transports);
    expect(
      editor.enqueue({
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Backbone" } },
      }),
    ).toBe(true);
    const operation = transport.operations()[0]!;
    transport.emitMessage({
      type: "ack",
      opId: operation.opId,
      receipt: { operation: operation as never, version: 3 },
      replayed: false,
    });
    await flush();
    transport.emitClose(1006, "Connection lost");
    await flush();
    const snapshot = editor.getSnapshot();
    expect(snapshot.clientStatus).toBe("reconnecting");
    expect(snapshot.confirmedVersion).toBe(2);
    expect(snapshot.document?.nodes[0]?.label).toBe("Backbone");
    expect(snapshot.canEdit).toBe(false);
    expect(snapshot.saving).toBe(false);
    expect(snapshot.pendingCount).toBe(1);
    expect(snapshot.error).toBeNull();
    expect(snapshot.reconnectAttempt).toBe(1);
    expect(snapshot.reconnectMaxAttempts).toBe(2);
    expect(timers.delays()).toEqual([100]);
    const status = describeLiveStatus(snapshot);
    expect(status.kind).toBe("reconnecting");
    expect(status.text).toBe("Reconnecting…");
    expect(status.detail).toContain("read-only");
    expect(status.action).toBeNull();
    editor.stop();
    expect(timers.pending.size).toBe(0);
  });

  test("retains unconfirmed input on a version gap and reconciles on explicit resync", async () => {
    const { editor, transports } = setup();
    const transport = connectReady(editor, transports);
    expect(
      editor.enqueue({
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Local" } },
      }),
    ).toBe(true);
    expect(transport.operations()).toHaveLength(1);

    transport.emitMessage({
      type: "broadcast",
      opId: "gap-op",
      version: 5,
      operation: {
        opId: "gap-op",
        kind: "node.patch",
        payload: { id: "node-other", changes: { label: "Remote" } },
      },
    });
    await flush();
    let snapshot = editor.getSnapshot();
    expect(snapshot.clientStatus).toBe("resync-required");
    expect(snapshot.canResync).toBe(true);
    expect(snapshot.canEdit).toBe(false);
    expect(snapshot.pendingCount).toBe(1);
    expect(snapshot.document?.nodes[0]?.label).toBe("Local");
    expect(describeLiveStatus(snapshot).kind).toBe("resync");
    // No automatic rejoin or replay.
    expect(
      transport
        .frames()
        .filter((frame) => (frame as { type: string }).type === "join"),
    ).toHaveLength(1);
    expect(transport.operations()).toHaveLength(1);

    expect(editor.resync()).toBe(true);
    expect(
      transport
        .frames()
        .filter((frame) => (frame as { type: string }).type === "join"),
    ).toHaveLength(2);
    const remoteDocument = baseDocument(5);
    remoteDocument.nodes[0] = { ...remoteDocument.nodes[0]!, label: "Remote" };
    transport.emitMessage(snapshotMessage(5, remoteDocument));
    await flush();
    snapshot = editor.getSnapshot();
    expect(snapshot.clientStatus).toBe("ready");
    expect(snapshot.confirmedVersion).toBe(5);
    expect(snapshot.pendingCount).toBe(0);
    expect(snapshot.document).toEqual(remoteDocument);
    expect(snapshot.notice).toContain("may not have been saved");
    expect(snapshot.recovery?.unknown).toHaveLength(1);
    expect(snapshot.recoveryUnconfirmedCount).toBe(1);
    expect(snapshot.canEdit).toBe(true);
    expect(transport.operations()).toHaveLength(1);
    expect(editor.dismissRecovery()).toBe(true);
    expect(editor.getSnapshot().recovery).toBeNull();
    expect(editor.getSnapshot().notice).toBeNull();
    expect(editor.getSnapshot().recoveryUnconfirmedCount).toBe(0);
  });

  test("routes session expiry through the auth callback and ignores stale account events", async () => {
    let activeUserId: string | null = USER_ID;
    const expired: string[] = [];
    const { editor, transports, snapshots } = setup({
      getActiveUserId: () => activeUserId,
      onSessionExpired: (expectedUserId) => expired.push(expectedUserId),
    });
    const transport = connectReady(editor, transports);
    activeUserId = OTHER_USER_ID;
    transport.emitMessage({
      type: "broadcast",
      opId: "stale-account",
      version: 3,
      operation: {
        opId: "stale-account",
        kind: "node.delete",
        payload: { id: "node-core" },
      },
    });
    await flush();
    const snapshot = editor.getSnapshot();
    expect(snapshot.sessionExpired).toBe(true);
    expect(snapshot.canEdit).toBe(false);
    expect(snapshot.confirmedVersion).toBeNull();
    expect(snapshot.document).toBeNull();
    expect(expired).toEqual([USER_ID]);
    expect(transport.closed).toEqual({
      code: 1000,
      reason: "Session changed",
    });
    const count = snapshots.length;
    transport.emitMessage({
      type: "broadcast",
      opId: "stale-account-2",
      version: 3,
      operation: {
        opId: "stale-account-2",
        kind: "node.delete",
        payload: { id: "node-core" },
      },
    });
    expect(snapshots).toHaveLength(count);
  });

  test("stops cleanly on route change so stale events cannot update the next editor", async () => {
    const first = setup();
    const firstTransport = connectReady(first.editor, first.transports);
    const firstCount = first.snapshots.length;
    first.editor.stop();
    expect(first.editor.getSnapshot().clientStatus).toBe("idle");
    expect(first.editor.getSnapshot().document).toBeNull();
    expect(firstTransport.closed).toEqual({
      code: 1000,
      reason: "Client disconnected",
    });

    const second = setup();
    const secondTransport = connectReady(second.editor, second.transports);
    firstTransport.emitMessage({
      type: "broadcast",
      opId: "stale-route",
      version: 3,
      operation: {
        opId: "stale-route",
        kind: "node.delete",
        payload: { id: "node-core" },
      },
    });
    expect(first.snapshots).toHaveLength(firstCount);
    expect(second.editor.getSnapshot().confirmedVersion).toBe(2);
    expect(secondTransport.operations()).toEqual([]);
  });

  test("shows non-disclosing join denial and handles UNAUTHENTICATED errors", async () => {
    {
      const { editor, transports } = setup();
      const transport = transports[0]!;
      transport.emitOpen();
      transport.emitMessage({
        type: "error",
        opId: null,
        error: { code: "NOT_FOUND", message: "Diagram not found." },
      });
      const snapshot = editor.getSnapshot();
      expect(snapshot.canEdit).toBe(false);
      expect(snapshot.canReconnect).toBe(false);
      const status = describeLiveStatus(snapshot);
      expect(status.kind).toBe("unavailable");
      expect(status.text).toBe("Diagram unavailable");
      expect(status.detail).toBe(
        "Diagram not found or you do not have access.",
      );
    }
    {
      const expired: string[] = [];
      const { editor, transports } = setup({
        onSessionExpired: (expectedUserId) => expired.push(expectedUserId),
      });
      const transport = connectReady(editor, transports);
      expect(
        editor.enqueue({
          kind: "node.delete",
          payload: { id: "node-core" },
        }),
      ).toBe(true);
      const operation = transport.operations()[0]!;
      transport.emitMessage({
        type: "error",
        opId: operation.opId,
        error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
      });
      await flush();
      const snapshot = editor.getSnapshot();
      expect(snapshot.sessionExpired).toBe(true);
      expect(snapshot.canEdit).toBe(false);
      expect(expired).toEqual([USER_ID]);
      expect(describeLiveStatus(snapshot).kind).toBe("session");
    }
  });

  test("reports conflict and exposes explicit resync without replaying", async () => {
    const { editor, transports } = setup();
    const transport = connectReady(editor, transports);
    expect(
      editor.enqueue({
        kind: "node.delete",
        payload: { id: "node-core" },
      }),
    ).toBe(true);
    const operation = transport.operations()[0]!;
    transport.emitMessage({
      type: "error",
      opId: operation.opId,
      error: {
        code: "CONFLICT",
        message: "The operation conflicts with the current diagram.",
      },
    });
    await flush();
    let snapshot = editor.getSnapshot();
    expect(snapshot.error?.kind).toBe("conflict");
    expect(snapshot.canEdit).toBe(false);
    expect(snapshot.canResync).toBe(true);
    expect(snapshot.pendingCount).toBe(0);
    expect(describeLiveStatus(snapshot).text).toBe("Not saved — conflict");
    expect(transport.operations()).toHaveLength(1);

    expect(editor.resync()).toBe(true);
    transport.emitMessage(snapshotMessage(2));
    await flush();
    snapshot = editor.getSnapshot();
    expect(snapshot.clientStatus).toBe("ready");
    expect(snapshot.error).toBeNull();
    expect(snapshot.canEdit).toBe(true);
    expect(transport.operations()).toHaveLength(1);
  });

  test("keeps INTERNAL_ERROR uncertain and waits for explicit resync", async () => {
    const { editor, transports } = setup();
    const transport = connectReady(editor, transports);
    expect(
      editor.enqueue({
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Retry" } },
      }),
    ).toBe(true);
    const operation = transport.operations()[0]!;
    transport.emitMessage({
      type: "error",
      opId: operation.opId,
      error: { code: "INTERNAL_ERROR", message: "Unexpected server error." },
    });
    await flush();
    let snapshot = editor.getSnapshot();
    expect(snapshot.error?.kind).toBe("uncertain");
    expect(snapshot.pendingCount).toBe(1);
    expect(snapshot.canEdit).toBe(false);
    expect(snapshot.canResync).toBe(true);
    expect(describeLiveStatus(snapshot).text).toBe("Not confirmed");
    expect(transport.operations()).toHaveLength(1);

    expect(editor.resync()).toBe(true);
    transport.emitMessage(snapshotMessage(2));
    await flush();
    snapshot = editor.getSnapshot();
    expect(snapshot.pendingCount).toBe(0);
    expect(snapshot.error).toBeNull();
    expect(snapshot.notice).toContain("may not have been saved");
    expect(snapshot.recovery?.unknown).toHaveLength(1);
    expect(transport.operations()).toHaveLength(1);
  });
});

describe("S7A automatic recovery and fresh-snapshot reconciliation", () => {
  test("recovers automatically with bounded backoff and keeps one timer per client", () => {
    const { editor, transports, timers } = setup();
    const first = connectReady(editor, transports);
    first.emitClose(1006, "Connection lost");
    let snapshot = editor.getSnapshot();
    expect(snapshot.clientStatus).toBe("reconnecting");
    expect(snapshot.reconnectAttempt).toBe(1);
    expect(snapshot.confirmedVersion).toBe(2);
    expect(timers.delays()).toEqual([100]);
    expect(transports).toHaveLength(1);

    // Duplicate close/error events from the old connection cannot schedule
    // a second timer or transport.
    first.emitError();
    first.emitClose(1006, "Duplicate");
    expect(timers.delays()).toEqual([100]);
    expect(transports).toHaveLength(1);

    expect(timers.runNext()).toBe(true);
    expect(transports).toHaveLength(2);
    const second = transports[1]!;
    snapshot = editor.getSnapshot();
    expect(snapshot.clientStatus).toBe("reconnecting");
    expect(snapshot.reconnectAttempt).toBe(1);
    second.emitOpen();
    expect(second.frames()).toEqual([
      { type: "join", workspaceId: WORKSPACE_ID, diagramId: DIAGRAM_ID },
    ]);
    // Broadcasts cannot mutate the graph while rejoining.
    second.emitMessage({
      type: "broadcast",
      opId: "during-reconnect",
      version: 3,
      operation: {
        opId: "during-reconnect",
        kind: "node.delete",
        payload: { id: "node-core" },
      },
    });
    expect(editor.getSnapshot().confirmedVersion).toBe(2);

    second.emitMessage(snapshotMessage(4, baseDocument(4)));
    snapshot = editor.getSnapshot();
    expect(snapshot.clientStatus).toBe("ready");
    expect(snapshot.confirmedVersion).toBe(4);
    expect(snapshot.reconnectAttempt).toBeNull();
    expect(timers.pending.size).toBe(0);

    // A later failure starts the bounded sequence again after cancellation.
    second.emitClose(1006, "Again");
    expect(editor.getSnapshot().reconnectAttempt).toBe(1);
    expect(timers.delays()).toEqual([100]);
    editor.stop();
    expect(timers.pending.size).toBe(0);
  });

  test("uses bounded increasing backoff and exposes Retry after attempts are exhausted", () => {
    const manual = new ManualTimers();
    const custom = setup({
      reconnect: {
        policy: {
          maxAttempts: 2,
          baseDelayMs: 100,
          maxDelayMs: 150,
          jitterRatio: 0,
        },
        random: () => 1,
        timers: manual,
      },
    });
    const first = connectReady(custom.editor, custom.transports);
    first.emitClose(1006, "Lost");
    expect(manual.delays()).toEqual([100]);
    expect(custom.editor.getSnapshot().reconnectAttempt).toBe(1);
    manual.runNext();
    const second = custom.transports[1]!;
    second.emitOpen();
    second.emitClose(1006, "Lost again");
    expect(custom.editor.getSnapshot().reconnectAttempt).toBe(2);
    expect(manual.delays()).toEqual([150]);
    manual.runNext();
    const third = custom.transports[2]!;
    third.emitOpen();
    third.emitClose(1006, "Exhausted");
    const snapshot = custom.editor.getSnapshot();
    expect(snapshot.clientStatus).toBe("unavailable");
    expect(snapshot.canReconnect).toBe(true);
    expect(snapshot.confirmedVersion).toBe(2);
    expect(manual.pending.size).toBe(0);
    const status = describeLiveStatus(snapshot);
    expect(status.kind).toBe("unavailable");
    expect(status.action).toBe("retry");
    expect(status.detail).toContain("read-only");

    expect(custom.editor.reconnect()).toBe(true);
    expect(custom.editor.getSnapshot().clientStatus).toBe("connecting");
    const retried = custom.transports[3]!;
    retried.emitOpen();
    retried.emitMessage(snapshotMessage(3));
    expect(custom.editor.getSnapshot().clientStatus).toBe("ready");
    expect(custom.editor.getSnapshot().confirmedVersion).toBe(3);
    custom.editor.stop();
  });

  test("does not retry session expiry, denied joins or terminal close codes", () => {
    {
      const { editor, transports, timers } = setup({
        onSessionExpired: () => undefined,
      });
      const transport = connectReady(editor, transports);
      transport.emitMessage({
        type: "error",
        opId: null,
        error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
      });
      expect(editor.getSnapshot().sessionExpired).toBe(true);
      expect(timers.pending.size).toBe(0);
      expect(editor.getSnapshot().canReconnect).toBe(false);
      editor.stop();
    }
    {
      const { editor, transports, timers } = setup();
      const transport = transports[0]!;
      transport.emitOpen();
      transport.emitMessage({
        type: "error",
        opId: null,
        error: { code: "NOT_FOUND", message: "Diagram not found." },
      });
      expect(editor.getSnapshot().unavailableCode).toBe("NOT_FOUND");
      expect(editor.getSnapshot().canReconnect).toBe(false);
      expect(timers.pending.size).toBe(0);
      editor.stop();
    }
    {
      const { editor, transports, timers } = setup();
      const transport = connectReady(editor, transports);
      transport.emitClose(1009, "Too big");
      expect(editor.getSnapshot().clientStatus).toBe("unavailable");
      expect(editor.getSnapshot().closeCode).toBe(1009);
      expect(editor.getSnapshot().canReconnect).toBe(false);
      expect(timers.pending.size).toBe(0);
      expect(describeLiveStatus(editor.getSnapshot()).action).toBeNull();
      editor.stop();
    }
    {
      const { editor, transports, timers } = setup();
      const transport = connectReady(editor, transports);
      transport.sent.length = 0;
      transport.emitMessage({ type: "snapshot" } as never);
      expect(editor.getSnapshot().clientStatus).toBe("resync-required");
      expect(timers.pending.size).toBe(0);
      // No malformed-frame resync loop: only the explicit Resync action sends
      // another join.
      const joins = () =>
        transport
          .frames()
          .filter((frame) => (frame as { type: string }).type === "join");
      expect(joins()).toHaveLength(0);
      expect(editor.resync()).toBe(true);
      expect(joins()).toHaveLength(1);
      editor.stop();
    }
  });

  test("cancels a pending retry on unmount, disconnect, account change or successful rejoin", async () => {
    {
      const { editor, transports, timers } = setup();
      const transport = connectReady(editor, transports);
      transport.emitClose(1006, "Lost");
      expect(timers.pending.size).toBe(1);
      editor.stop();
      expect(timers.pending.size).toBe(0);
      expect(editor.getSnapshot().document).toBeNull();
      expect(transports).toHaveLength(1);
      timers.runNext();
      expect(transports).toHaveLength(1);
    }
    {
      let activeUserId: string | null = USER_ID;
      const manual = new ManualTimers();
      const { editor, transports } = setup({
        getActiveUserId: () => activeUserId,
        reconnect: {
          policy: {
            maxAttempts: 2,
            baseDelayMs: 100,
            maxDelayMs: 400,
            jitterRatio: 0,
          },
          random: () => 1,
          timers: manual,
        },
      });
      const transport = connectReady(editor, transports);
      transport.emitClose(1006, "Lost");
      expect(manual.pending.size).toBe(1);
      activeUserId = OTHER_USER_ID;
      manual.runNext();
      const snapshot = editor.getSnapshot();
      expect(snapshot.clientStatus).toBe("unavailable");
      expect(snapshot.sessionExpired).toBe(true);
      expect(snapshot.confirmedVersion).toBeNull();
      expect(transports).toHaveLength(1);
      expect(manual.pending.size).toBe(0);
      editor.stop();
    }
  });

  test("settles an acknowledged operation whose broadcast was missed from the fresh snapshot", async () => {
    const { editor, transports, timers } = setup();
    const transport = connectReady(editor, transports);
    expect(
      editor.enqueue({
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Backbone" } },
      }),
    ).toBe(true);
    const operation = transport.operations()[0]!;
    transport.emitMessage({
      type: "ack",
      opId: operation.opId,
      receipt: { operation: operation as never, version: 3 },
      replayed: false,
    });
    await flush();
    expect(editor.getSnapshot().pendingCount).toBe(1);
    transport.emitClose(1006, "Connection lost");
    expect(editor.getSnapshot().clientStatus).toBe("reconnecting");
    expect(editor.getSnapshot().recovery).toBeNull();

    timers.runNext();
    const recovered = transports[1]!;
    recovered.emitOpen();
    const recoveredDocument = baseDocument(3);
    recoveredDocument.nodes[0] = {
      ...recoveredDocument.nodes[0]!,
      label: "Backbone",
    };
    recovered.emitMessage(snapshotMessage(3, recoveredDocument));
    await flush();
    const snapshot = editor.getSnapshot();
    expect(snapshot.clientStatus).toBe("ready");
    expect(snapshot.confirmedVersion).toBe(3);
    expect(snapshot.document).toEqual(recoveredDocument);
    expect(snapshot.pendingCount).toBe(0);
    expect(snapshot.recovery).toEqual({
      neverSent: [],
      unknown: [],
      settled: [operation],
      dirtyPropertyText: false,
    });
    expect(snapshot.recoveryUnconfirmedCount).toBe(0);
    expect(snapshot.notice).toBeNull();
    expect(recovered.operations()).toEqual([]);
    expect(snapshot.canEdit).toBe(true);
    editor.stop();
  });

  test("keeps an unknown sent edit out of the recovered graph and never replays it", async () => {
    const { editor, transports, timers } = setup();
    const transport = connectReady(editor, transports);
    expect(
      editor.enqueue({
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Backbone" } },
      }),
    ).toBe(true);
    const localOperation = transport.operations()[0]!;
    transport.emitClose(1006, "Connection lost");
    timers.runNext();
    const recovered = transports[1]!;
    recovered.emitOpen();
    // The recovered graph happens to match the uncertain local edit. The
    // controller must not infer success from graph similarity.
    const recoveredDocument = baseDocument(3);
    recoveredDocument.nodes[0] = {
      ...recoveredDocument.nodes[0]!,
      label: "Backbone",
    };
    recovered.emitMessage(snapshotMessage(3, recoveredDocument));
    await flush();
    const snapshot = editor.getSnapshot();
    expect(snapshot.confirmedVersion).toBe(3);
    expect(snapshot.document).toEqual(recoveredDocument);
    expect(snapshot.pendingCount).toBe(0);
    expect(snapshot.recovery).toEqual({
      neverSent: [],
      unknown: [localOperation],
      settled: [],
      dirtyPropertyText: false,
    });
    expect(snapshot.recoveryUnconfirmedCount).toBe(1);
    expect(snapshot.notice).toContain("may not have been saved");
    expect(recovered.operations()).toEqual([]);
    expect(snapshot.canEdit).toBe(true);

    // A deliberate new edit uses a fresh operation ID and is not a replay.
    expect(
      editor.enqueue({
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Backbone" } },
      }),
    ).toBe(true);
    const nextOperation = recovered.operations()[0]!;
    expect(nextOperation.opId).not.toBe(localOperation.opId);
    expect(editor.dismissRecovery()).toBe(true);
    expect(editor.getSnapshot().recovery).toBeNull();
    editor.stop();
  });

  test("records never-sent queued work instead of dropping it silently", async () => {
    const { editor, transports, timers } = setup();
    const transport = connectReady(editor, transports);
    expect(
      editor.enqueue({
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "First" } },
      }),
    ).toBe(true);
    expect(
      editor.enqueue({
        kind: "node.patch",
        payload: { id: "node-other", changes: { label: "Second" } },
      }),
    ).toBe(true);
    expect(transport.operations()).toHaveLength(1);
    transport.emitClose(1006, "Connection lost");
    timers.runNext();
    const recovered = transports[1]!;
    recovered.emitOpen();
    recovered.emitMessage(snapshotMessage(3, baseDocument(3)));
    await flush();
    const snapshot = editor.getSnapshot();
    expect(snapshot.pendingCount).toBe(0);
    expect(snapshot.recovery?.unknown).toHaveLength(1);
    expect(snapshot.recovery?.neverSent).toHaveLength(1);
    expect(snapshot.recovery?.neverSent[0]?.payload).toEqual({
      id: "node-other",
      changes: { label: "Second" },
    });
    expect(snapshot.recoveryUnconfirmedCount).toBe(2);
    expect(snapshot.notice).toContain("may not have been saved");
    expect(snapshot.notice).toContain("was not sent");
    expect(recovered.operations()).toEqual([]);
    expect(snapshot.document).toEqual(baseDocument(3));

    // Dirty inspector text is also kept locally by the property editor when a
    // recovered snapshot changes the confirmed value.
    const dirty = changePropertyText(
      createPropertyTextState("Core router"),
      "Typed but not sent",
    );
    expect(syncPropertyText(dirty, "Remote label").value).toBe(
      "Typed but not sent",
    );

    expect(editor.dismissRecovery()).toBe(true);
    expect(editor.getSnapshot().recoveryUnconfirmedCount).toBe(0);
    editor.stop();
  });

  test("records dirty inspector text separately on a fresh snapshot", async () => {
    const { editor, transports, timers } = setup();
    const transport = connectReady(editor, transports);
    editor.setPropertyTextDirty(true);
    transport.emitClose(1006, "Connection lost");
    timers.runNext();
    const recovered = transports[1]!;
    recovered.emitOpen();
    recovered.emitMessage(snapshotMessage(3, baseDocument(3)));
    await flush();
    let snapshot = editor.getSnapshot();
    expect(snapshot.recovery).toEqual({
      neverSent: [],
      unknown: [],
      settled: [],
      dirtyPropertyText: true,
    });
    expect(snapshot.recoveryUnconfirmedCount).toBe(1);
    expect(snapshot.notice).toContain(
      "Your unsaved property text is still in Properties.",
    );

    // Committing or clearing the text removes that unconfirmed category.
    editor.setPropertyTextDirty(false);
    snapshot = editor.getSnapshot();
    expect(snapshot.recovery?.dirtyPropertyText).toBe(false);
    expect(snapshot.notice).toBeNull();
    expect(snapshot.recoveryUnconfirmedCount).toBe(0);
    editor.stop();
  });

  test("clears local drafts on session expiry", async () => {
    const expired: string[] = [];
    const { editor, transports } = setup({
      onSessionExpired: (expectedUserId) => expired.push(expectedUserId),
    });
    const transport = connectReady(editor, transports);
    expect(
      editor.enqueue({
        kind: "node.delete",
        payload: { id: "node-core" },
      }),
    ).toBe(true);
    const operation = transport.operations()[0]!;
    transport.emitMessage({
      type: "error",
      opId: operation.opId,
      error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
    });
    await flush();
    const snapshot = editor.getSnapshot();
    expect(snapshot.sessionExpired).toBe(true);
    expect(snapshot.pendingCount).toBe(0);
    expect(snapshot.confirmedVersion).toBeNull();
    expect(snapshot.document).toBeNull();
    expect(snapshot.recovery).toBeNull();
    expect(expired).toEqual([USER_ID]);
    editor.stop();
  });
});

describe("node resize convergence and preservation", () => {
  test("commits one geometry patch at drag end and keeps a remote label edit", async () => {
    const { editor, transports } = setup();
    const transport = connectReady(editor, transports);
    const original = baseDocument(2).nodes[0]!;
    expect(
      editor.enqueue(
        nodeResizeIntent(original, {
          position: { x: 100, y: 20 },
          size: { width: 260, height: 110 },
        })!,
      ),
    ).toBe(true);
    expect(transport.operations()).toEqual([
      {
        opId: expect.any(String),
        kind: "node.patch",
        payload: {
          id: "node-core",
          changes: {
            position: { x: 100, y: 20 },
            size: { width: 260, height: 110 },
          },
        },
      },
    ]);
    const resize = transport.operations()[0]!;

    // A peer renames the same node first. The local overlay still shows the
    // pending resize and the newly confirmed label together.
    transport.emitMessage({
      type: "broadcast",
      opId: "remote-label",
      version: 3,
      operation: {
        opId: "remote-label",
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Remote backbone" } },
      },
    });
    let draft = editor.getSnapshot().document;
    expect(draft?.nodes[0]?.label).toBe("Remote backbone");
    expect(draft?.nodes[0]?.position).toEqual({ x: 100, y: 20 });
    expect(draft?.nodes[0]?.size).toEqual({ width: 260, height: 110 });
    expect(draft?.nodes[0]?.shape).toBe("rectangle");
    expect(draft?.nodes[0]?.colorToken).toBe("primary-2");

    transport.emitMessage({
      type: "ack",
      opId: resize.opId,
      receipt: { operation: resize as never, version: 4 },
      replayed: false,
    });
    transport.emitMessage({
      type: "broadcast",
      opId: resize.opId,
      version: 4,
      operation: resize as never,
    });
    await flush();
    const snapshot = editor.getSnapshot();
    expect(snapshot.saved).toBe(true);
    expect(snapshot.confirmedVersion).toBe(4);
    draft = snapshot.document;
    expect(draft?.nodes[0]?.label).toBe("Remote backbone");
    expect(draft?.nodes[0]?.position).toEqual({ x: 100, y: 20 });
    expect(draft?.nodes[0]?.size).toEqual({ width: 260, height: 110 });
    expect(original.size).toBeUndefined();
    expect(original.position).toEqual({ x: 120, y: -40 });
  });

  test("keeps a pending local label edit when a remote resize converges", async () => {
    const { editor, transports } = setup();
    const transport = connectReady(editor, transports);
    expect(
      editor.enqueue({
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Local backbone" } },
      }),
    ).toBe(true);
    const labelOperation = transport.operations()[0]!;

    transport.emitMessage({
      type: "broadcast",
      opId: "remote-resize",
      version: 3,
      operation: {
        opId: "remote-resize",
        kind: "node.patch",
        payload: {
          id: "node-core",
          changes: { size: { width: 280, height: 120 } },
        },
      },
    });
    let draft = editor.getSnapshot().document;
    expect(draft?.nodes[0]?.label).toBe("Local backbone");
    expect(draft?.nodes[0]?.size).toEqual({ width: 280, height: 120 });

    transport.emitMessage({
      type: "ack",
      opId: labelOperation.opId,
      receipt: { operation: labelOperation as never, version: 4 },
      replayed: false,
    });
    transport.emitMessage({
      type: "broadcast",
      opId: labelOperation.opId,
      version: 4,
      operation: labelOperation as never,
    });
    await flush();
    const snapshot = editor.getSnapshot();
    expect(snapshot.saved).toBe(true);
    draft = snapshot.document;
    expect(draft?.nodes[0]?.label).toBe("Local backbone");
    expect(draft?.nodes[0]?.size).toEqual({ width: 280, height: 120 });
  });
});
