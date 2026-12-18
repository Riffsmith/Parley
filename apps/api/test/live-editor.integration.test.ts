import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { WebSocket } from "ws";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vitest";
import type {
  AuthUser,
  DiagramDetail,
  DiagramDocument,
  DiagramEdge,
  DiagramNode,
  WorkspaceSummary,
} from "@parley/shared";
import { createApp } from "../src/app.ts";
import { SESSION_COOKIE_NAME } from "../src/auth/cookies.ts";
import type { DatabaseHandle } from "../src/db/client.ts";
import {
  LiveDiagramEditor,
  type LiveEditorSnapshot,
} from "../../web/src/diagrams/liveEditor.ts";
import {
  deletionIntents,
  edgeBendPointsIntent,
  edgeCreateIntent,
  edgePropertyIntent,
  moveIntents,
  nodeCreateIntent,
  nodePropertyIntent,
} from "../../web/src/diagrams/intents.ts";
import { nodeResizeIntent } from "../../web/src/diagrams/nodeResize.ts";
import {
  createStencilNode,
  stencils,
} from "../../web/src/diagrams/stencils.ts";
import type { RealtimeTransportFactory } from "../../web/src/realtime/index.ts";
import {
  TEST_ORIGIN,
  clearTestData,
  createTestDatabase,
  testConfig,
} from "./test-database.ts";

const PASSWORD = "correct-horse-battery";

let database: DatabaseHandle & { url: string };
let app: FastifyInstance;
let wsUrl: string;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor<Result>(
  read: () => Result | null | undefined | false,
  timeoutMs = 4000,
): Promise<Result> {
  const started = Date.now();
  for (;;) {
    const value = read();
    if (value) {
      return value;
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error("Timed out waiting for condition");
    }
    await delay(10);
  }
}

function rawDataToString(data: unknown): string {
  if (typeof data === "string") {
    return data;
  }
  if (Buffer.isBuffer(data)) {
    return data.toString("utf8");
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data as Buffer[]).toString("utf8");
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString("utf8");
  }
  return String(data);
}

function nodeTransportFactory(cookie: string): RealtimeTransportFactory {
  return (handlers) => {
    const socket = new WebSocket(wsUrl, {
      headers: {
        origin: TEST_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${cookie}`,
      },
    });
    socket.on("open", () => handlers.onOpen());
    socket.on("message", (data, isBinary) => {
      handlers.onMessage(isBinary ? data : rawDataToString(data));
    });
    socket.on("error", () => handlers.onError());
    socket.on("close", (code, reason) => {
      handlers.onClose({ code, reason: reason.toString() });
    });
    return {
      send: (raw: string) => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(raw);
        }
      },
      close: (code?: number, reason?: string) => {
        if (
          socket.readyState === WebSocket.OPEN ||
          socket.readyState === WebSocket.CONNECTING
        ) {
          socket.close(code, reason);
        }
      },
    };
  };
}

function cookieHeader(cookie?: string): Record<string, string> {
  return cookie ? { cookie: `${SESSION_COOKIE_NAME}=${cookie}` } : {};
}

function unsafeHeaders(cookie?: string): Record<string, string> {
  return {
    origin: TEST_ORIGIN,
    "content-type": "application/json",
    ...cookieHeader(cookie),
  };
}

function readSessionCookie(
  response: LightMyRequestResponse,
): string | undefined {
  return response.cookies.find((cookie) => cookie.name === SESSION_COOKIE_NAME)
    ?.value;
}

async function registerUser(
  email: string,
  displayName = "Test User",
): Promise<{ user: AuthUser; cookie: string }> {
  const response = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    headers: unsafeHeaders(),
    payload: { email, displayName, password: PASSWORD },
  });
  expect(response.statusCode).toBe(201);
  const body = response.json() as { user: AuthUser };
  const cookie = readSessionCookie(response);
  if (!cookie) {
    throw new Error("Expected a session cookie from registration");
  }
  return { user: body.user, cookie };
}

async function createWorkspace(
  cookie: string,
  name = "Workspace",
): Promise<WorkspaceSummary> {
  const response = await app.inject({
    method: "POST",
    url: "/api/workspaces",
    headers: unsafeHeaders(cookie),
    payload: { name },
  });
  expect(response.statusCode).toBe(201);
  return (response.json() as { workspace: WorkspaceSummary }).workspace;
}

async function createDiagram(
  cookie: string,
  workspaceId: string,
  name = "Diagram",
): Promise<DiagramDetail> {
  const response = await app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/diagrams`,
    headers: unsafeHeaders(cookie),
    payload: { name },
  });
  expect(response.statusCode).toBe(201);
  return (response.json() as { diagram: DiagramDetail }).diagram;
}

async function addMember(
  ownerCookie: string,
  workspaceId: string,
  email: string,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/members`,
    headers: unsafeHeaders(ownerCookie),
    payload: { email },
  });
}

function saveDiagram(
  cookie: string,
  workspaceId: string,
  diagramId: string,
  document: DiagramDocument,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "PUT",
    url: `/api/workspaces/${workspaceId}/diagrams/${diagramId}`,
    headers: unsafeHeaders(cookie),
    payload: { document },
  });
}

async function readDiagram(
  cookie: string,
  workspaceId: string,
  diagramId: string,
): Promise<DiagramDetail> {
  const response = await app.inject({
    method: "GET",
    url: `/api/workspaces/${workspaceId}/diagrams/${diagramId}`,
    headers: cookieHeader(cookie),
  });
  expect(response.statusCode).toBe(200);
  return (response.json() as { diagram: DiagramDetail }).diagram;
}

function savedDocument(version: number): DiagramDocument {
  const nodes: DiagramNode[] = [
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
  ];
  const edges: DiagramEdge[] = [
    { id: "link-1", source: "node-core", target: "node-edge", label: "peer" },
  ];
  return { schemaVersion: 1, version, nodes, edges };
}

async function fixture() {
  const owner = await registerUser("owner@example.com", "Owner");
  const member = await registerUser("member@example.com", "Member");
  const workspace = await createWorkspace(owner.cookie, "Core Network");
  const diagram = await createDiagram(owner.cookie, workspace.id, "Topology");
  expect(
    (await addMember(owner.cookie, workspace.id, member.user.email)).statusCode,
  ).toBe(201);
  const response = await saveDiagram(
    owner.cookie,
    workspace.id,
    diagram.id,
    savedDocument(1),
  );
  expect(response.statusCode).toBe(200);
  const start = response.json<{ diagram: DiagramDetail }>().diagram;
  expect(start.version).toBe(2);
  return { owner, member, workspace, start };
}

function createEditor(
  userId: string,
  cookie: string,
  workspaceId: string,
  diagramId: string,
): LiveDiagramEditor {
  return new LiveDiagramEditor({
    workspaceId,
    diagramId,
    userId,
    transportFactory: nodeTransportFactory(cookie),
    getActiveUserId: () => userId,
  });
}

/**
 * Real-socket editor with an automatic reconnect policy slow enough for the
 * test to commit a remote edit while this client is disconnected, and a drop
 * hook that terminates the active transport like a network interruption.
 */
function createRecoverableEditor(
  userId: string,
  cookie: string,
  workspaceId: string,
  diagramId: string,
): { editor: LiveDiagramEditor; drop: () => void } {
  const sockets: WebSocket[] = [];
  const factory: RealtimeTransportFactory = (handlers) => {
    const socket = new WebSocket(wsUrl, {
      headers: {
        origin: TEST_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${cookie}`,
      },
    });
    sockets.push(socket);
    socket.on("open", () => handlers.onOpen());
    socket.on("message", (data, isBinary) => {
      handlers.onMessage(isBinary ? data : rawDataToString(data));
    });
    socket.on("error", () => handlers.onError());
    socket.on("close", (code, reason) => {
      handlers.onClose({ code, reason: reason.toString() });
    });
    return {
      send: (raw: string) => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(raw);
        }
      },
      close: (code?: number, reason?: string) => {
        if (
          socket.readyState === WebSocket.OPEN ||
          socket.readyState === WebSocket.CONNECTING
        ) {
          socket.close(code, reason);
        }
      },
    };
  };
  const editor = new LiveDiagramEditor({
    workspaceId,
    diagramId,
    userId,
    transportFactory: factory,
    getActiveUserId: () => userId,
    reconnect: {
      policy: {
        maxAttempts: 3,
        baseDelayMs: 250,
        maxDelayMs: 500,
        jitterRatio: 0,
      },
      random: () => 1,
    },
  });
  return {
    editor,
    drop: () => {
      const socket = sockets.at(-1);
      socket?.terminate();
    },
  };
}

async function waitForReady(
  editor: LiveDiagramEditor,
  minimumVersion?: number,
): Promise<LiveEditorSnapshot> {
  return waitFor(() => {
    const snapshot = editor.getSnapshot();
    if (snapshot.clientStatus !== "ready") {
      return null;
    }
    if (
      minimumVersion !== undefined &&
      (snapshot.confirmedVersion ?? 0) < minimumVersion
    ) {
      return null;
    }
    return snapshot;
  });
}

const editors: LiveDiagramEditor[] = [];

beforeAll(async () => {
  database = await createTestDatabase();
});

afterAll(async () => {
  await database.close();
});

beforeEach(async () => {
  await clearTestData(database);
  app = createApp({ config: testConfig(database.url), database: database.db });
  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  wsUrl = `${address.replace(/^http/, "ws")}/ws`;
  editors.length = 0;
});

afterEach(async () => {
  for (const editor of editors) {
    editor.stop();
  }
  editors.length = 0;
  await app.close();
});

describe("live editor controller against the real S5B server", () => {
  test("two signed-in editors rename and move different devices and persist both", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerEditor = createEditor(
      owner.user.id,
      owner.cookie,
      workspace.id,
      start.id,
    );
    const memberEditor = createEditor(
      member.user.id,
      member.cookie,
      workspace.id,
      start.id,
    );
    editors.push(ownerEditor, memberEditor);
    ownerEditor.start();
    memberEditor.start();
    const ownerReady = await waitForReady(ownerEditor, 2);
    const memberReady = await waitForReady(memberEditor, 2);
    expect(ownerReady.document).toEqual(start.document);
    expect(memberReady.document).toEqual(start.document);

    const core = start.document.nodes.find((node) => node.id === "node-core")!;
    expect(
      ownerEditor.enqueue(
        nodePropertyIntent(core, { field: "label", value: "Backbone" })!,
      ),
    ).toBe(true);
    const ownerSaved = await waitFor(() => {
      const snapshot = ownerEditor.getSnapshot();
      return snapshot.saved && snapshot.confirmedVersion === 3
        ? snapshot
        : null;
    });
    expect(ownerSaved.confirmed?.document.nodes[0]?.label).toBe("Backbone");
    await waitForReady(memberEditor, 3);

    const memberMoves = moveIntents(
      start.document.nodes,
      new Map([["node-edge", { x: 10, y: 20 }]]),
    );
    expect(memberEditor.enqueueAll(memberMoves)).toBe(1);
    const memberSaved = await waitFor(() => {
      const snapshot = memberEditor.getSnapshot();
      return snapshot.saved && snapshot.confirmedVersion === 4
        ? snapshot
        : null;
    });
    expect(memberSaved.confirmed?.document.nodes[1]?.position).toEqual({
      x: 10,
      y: 20,
    });
    const ownerFinal = await waitForReady(ownerEditor, 4);
    expect(ownerFinal.confirmed?.document).toEqual(
      memberSaved.confirmed?.document,
    );
    expect(ownerFinal.confirmed?.document.nodes[0]?.label).toBe("Backbone");
    expect(ownerFinal.confirmed?.document.nodes[1]?.position).toEqual({
      x: 10,
      y: 20,
    });

    const fresh = await readDiagram(member.cookie, workspace.id, start.id);
    expect(fresh.version).toBe(4);
    expect(fresh.document).toEqual(ownerFinal.confirmed?.document);
  });

  test("deleting a node through the live editor removes incident edges on both sessions", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerEditor = createEditor(
      owner.user.id,
      owner.cookie,
      workspace.id,
      start.id,
    );
    const memberEditor = createEditor(
      member.user.id,
      member.cookie,
      workspace.id,
      start.id,
    );
    editors.push(ownerEditor, memberEditor);
    ownerEditor.start();
    memberEditor.start();
    await waitForReady(ownerEditor, 2);
    await waitForReady(memberEditor, 2);

    const intents = deletionIntents(
      start.document.nodes,
      start.document.edges,
      new Set(["node-core"]),
      new Set(["link-1"]),
    );
    expect(intents).toEqual([
      { kind: "node.delete", payload: { id: "node-core" } },
    ]);
    expect(ownerEditor.enqueueAll(intents)).toBe(1);
    const ownerSaved = await waitFor(() => {
      const snapshot = ownerEditor.getSnapshot();
      return snapshot.saved && snapshot.confirmedVersion === 3
        ? snapshot
        : null;
    });
    expect(ownerSaved.confirmed?.document.nodes.map((node) => node.id)).toEqual(
      ["node-edge"],
    );
    expect(ownerSaved.confirmed?.document.edges).toEqual([]);
    const memberFinal = await waitForReady(memberEditor, 3);
    expect(memberFinal.confirmed?.document).toEqual(
      ownerSaved.confirmed?.document,
    );

    const fresh = await readDiagram(owner.cookie, workspace.id, start.id);
    expect(fresh.version).toBe(3);
    expect(fresh.document).toEqual(ownerSaved.confirmed?.document);
  });

  test("a disconnected editor reconnects after another editor commits and catches up without undoing the change", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerClient = createRecoverableEditor(
      owner.user.id,
      owner.cookie,
      workspace.id,
      start.id,
    );
    const memberEditor = createEditor(
      member.user.id,
      member.cookie,
      workspace.id,
      start.id,
    );
    editors.push(ownerClient.editor, memberEditor);
    ownerClient.editor.start();
    memberEditor.start();
    await waitForReady(ownerClient.editor, 2);
    await waitForReady(memberEditor, 2);

    ownerClient.drop();
    await waitFor(() =>
      ownerClient.editor.getSnapshot().clientStatus === "reconnecting"
        ? true
        : null,
    );
    const ownerDuringDrop = ownerClient.editor.getSnapshot();
    expect(ownerDuringDrop.canEdit).toBe(false);
    expect(ownerDuringDrop.confirmedVersion).toBe(2);
    expect(ownerDuringDrop.document).toEqual(start.document);

    // The connected editor commits while the other client is offline.
    const core = start.document.nodes.find((node) => node.id === "node-core")!;
    expect(
      memberEditor.enqueue(
        nodePropertyIntent(core, { field: "label", value: "Member edit" })!,
      ),
    ).toBe(true);
    const memberSaved = await waitFor(() => {
      const snapshot = memberEditor.getSnapshot();
      return snapshot.saved && snapshot.confirmedVersion === 3
        ? snapshot
        : null;
    });
    expect(memberSaved.confirmed?.document.nodes[0]?.label).toBe("Member edit");

    // Automatic recovery joins again and replaces the stale graph from the
    // authoritative snapshot without replaying or undoing anything.
    const ownerRecovered = await waitForReady(ownerClient.editor, 3);
    expect(ownerRecovered.confirmed?.document).toEqual(
      memberSaved.confirmed?.document,
    );
    expect(ownerRecovered.confirmed?.document.nodes[0]?.label).toBe(
      "Member edit",
    );
    expect(ownerRecovered.pendingCount).toBe(0);
    expect(ownerRecovered.recovery).toBeNull();
    expect(ownerRecovered.canEdit).toBe(true);

    const fresh = await readDiagram(owner.cookie, workspace.id, start.id);
    expect(fresh.version).toBe(3);
    expect(fresh.document.nodes[0]?.label).toBe("Member edit");
    expect(fresh.document).toEqual(ownerRecovered.confirmed?.document);
  });

  test("a simultaneous resize and label edit both persist without overwriting each other", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerEditor = createEditor(
      owner.user.id,
      owner.cookie,
      workspace.id,
      start.id,
    );
    const memberEditor = createEditor(
      member.user.id,
      member.cookie,
      workspace.id,
      start.id,
    );
    editors.push(ownerEditor, memberEditor);
    ownerEditor.start();
    memberEditor.start();
    await waitForReady(ownerEditor, 2);
    await waitForReady(memberEditor, 2);

    const core = start.document.nodes.find((node) => node.id === "node-core")!;
    expect(
      ownerEditor.enqueue(
        nodeResizeIntent(core, {
          position: { x: 100, y: -20 },
          size: { width: 240, height: 96 },
        })!,
      ),
    ).toBe(true);
    expect(
      memberEditor.enqueue(
        nodePropertyIntent(core, { field: "label", value: "Backbone" })!,
      ),
    ).toBe(true);

    const converged = await waitFor(() => {
      const ownerSnapshot = ownerEditor.getSnapshot();
      const memberSnapshot = memberEditor.getSnapshot();
      if (
        ownerSnapshot.confirmedVersion === 4 &&
        memberSnapshot.confirmedVersion === 4 &&
        ownerSnapshot.pendingCount === 0 &&
        memberSnapshot.pendingCount === 0 &&
        ownerSnapshot.saved &&
        memberSnapshot.saved
      ) {
        return { ownerSnapshot, memberSnapshot };
      }
      return null;
    });
    expect(converged.ownerSnapshot.confirmed?.document).toEqual(
      converged.memberSnapshot.confirmed?.document,
    );
    const finalCore = converged.ownerSnapshot.document?.nodes.find(
      (node) => node.id === "node-core",
    );
    expect(finalCore).toMatchObject({
      label: "Backbone",
      position: { x: 100, y: -20 },
      size: { width: 240, height: 96 },
      shape: "rectangle",
      colorToken: "primary-2",
    });

    const fresh = await readDiagram(owner.cookie, workspace.id, start.id);
    expect(fresh.version).toBe(4);
    expect(fresh.document).toEqual(converged.ownerSnapshot.confirmed?.document);
  });

  test("a live custom border color update preserves saved geometry and switches back to a preset", async () => {
    const { owner, workspace, start } = await fixture();
    const editor = createEditor(
      owner.user.id,
      owner.cookie,
      workspace.id,
      start.id,
    );
    editors.push(editor);
    editor.start();
    await waitForReady(editor, 2);

    const core = start.document.nodes.find((node) => node.id === "node-core")!;
    expect(
      editor.enqueue(
        nodeResizeIntent(core, {
          position: { x: 100, y: -20 },
          size: { width: 240, height: 96 },
        })!,
      ),
    ).toBe(true);
    const resized = await waitFor(() => {
      const snapshot = editor.getSnapshot();
      return snapshot.saved && snapshot.confirmedVersion === 3
        ? snapshot
        : null;
    });
    const resizedCore = resized.confirmed!.document.nodes.find(
      (node) => node.id === "node-core",
    )!;
    expect(resizedCore.size).toEqual({ width: 240, height: 96 });

    expect(
      editor.enqueue(
        nodePropertyIntent(resizedCore, {
          field: "color",
          value: "#12A4D9",
        })!,
      ),
    ).toBe(true);
    const recolored = await waitFor(() => {
      const snapshot = editor.getSnapshot();
      return snapshot.saved && snapshot.confirmedVersion === 4
        ? snapshot
        : null;
    });
    expect(
      recolored.confirmed?.document.nodes.find(
        (node) => node.id === "node-core",
      ),
    ).toMatchObject({
      colorToken: "#12A4D9",
      position: { x: 100, y: -20 },
      size: { width: 240, height: 96 },
      label: "Core router",
      shape: "rectangle",
    });
    const freshCustom = await readDiagram(owner.cookie, workspace.id, start.id);
    expect(freshCustom.version).toBe(4);
    expect(freshCustom.document).toEqual(recolored.confirmed?.document);

    const coloredCore = recolored.confirmed!.document.nodes.find(
      (node) => node.id === "node-core",
    )!;
    expect(
      editor.enqueue(
        nodePropertyIntent(coloredCore, {
          field: "color",
          value: "accent",
        })!,
      ),
    ).toBe(true);
    const preset = await waitFor(() => {
      const snapshot = editor.getSnapshot();
      return snapshot.saved && snapshot.confirmedVersion === 5
        ? snapshot
        : null;
    });
    expect(
      preset.confirmed?.document.nodes.find((node) => node.id === "node-core"),
    ).toMatchObject({
      colorToken: "accent",
      position: { x: 100, y: -20 },
      size: { width: 240, height: 96 },
      label: "Core router",
      shape: "rectangle",
    });
    const freshPreset = await readDiagram(owner.cookie, workspace.id, start.id);
    expect(freshPreset.version).toBe(5);
    expect(freshPreset.document).toEqual(preset.confirmed?.document);
  });

  test("two signed-in editors create and sync Client and Load balancer nodes with mixed legacy connections", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerEditor = createEditor(
      owner.user.id,
      owner.cookie,
      workspace.id,
      start.id,
    );
    const memberEditor = createEditor(
      member.user.id,
      member.cookie,
      workspace.id,
      start.id,
    );
    editors.push(ownerEditor, memberEditor);
    ownerEditor.start();
    memberEditor.start();
    await waitForReady(ownerEditor, 2);
    await waitForReady(memberEditor, 2);

    const waitSaved = (editor: LiveDiagramEditor, version: number) =>
      waitFor(() => {
        const snapshot = editor.getSnapshot();
        return snapshot.saved && snapshot.confirmedVersion === version
          ? snapshot
          : null;
      });

    const clientNode = createStencilNode(
      stencils.client,
      { x: 40, y: 40 },
      "node-client",
    );
    const balancerNode = createStencilNode(
      stencils["load-balancer"],
      { x: 240, y: 40 },
      "node-load-balancer",
    );
    expect(ownerEditor.enqueue(nodeCreateIntent(clientNode))).toBe(true);
    const ownerCreatedClient = await waitSaved(ownerEditor, 3);
    expect(
      ownerCreatedClient.confirmed?.document.nodes.find(
        (node) => node.id === "node-client",
      ),
    ).toEqual(clientNode);
    await waitForReady(memberEditor, 3);

    expect(memberEditor.enqueue(nodeCreateIntent(balancerNode))).toBe(true);
    const memberCreatedBalancer = await waitSaved(memberEditor, 4);
    expect(
      memberCreatedBalancer.confirmed?.document.nodes.find(
        (node) => node.id === "node-load-balancer",
      ),
    ).toEqual(balancerNode);
    await waitForReady(ownerEditor, 4);

    expect(
      ownerEditor.enqueue(
        edgeCreateIntent({
          id: "edge-client-lb",
          source: "node-client",
          target: "node-load-balancer",
        }),
      ),
    ).toBe(true);
    await waitSaved(ownerEditor, 5);
    await waitForReady(memberEditor, 5);
    expect(
      ownerEditor.enqueue(
        edgeCreateIntent({
          id: "edge-lb-router",
          source: "node-load-balancer",
          target: "node-edge",
        }),
      ),
    ).toBe(true);
    await waitSaved(ownerEditor, 6);
    await waitForReady(memberEditor, 6);

    const balancerBeforeEdit = memberEditor
      .getSnapshot()
      .confirmed!.document.nodes.find(
        (node) => node.id === "node-load-balancer",
      )!;
    expect(
      memberEditor.enqueue(
        nodePropertyIntent(balancerBeforeEdit, {
          field: "label",
          value: "Primary balancer",
        })!,
      ),
    ).toBe(true);
    await waitSaved(memberEditor, 7);
    await waitForReady(ownerEditor, 7);

    const balancerRenamed = memberEditor
      .getSnapshot()
      .confirmed!.document.nodes.find(
        (node) => node.id === "node-load-balancer",
      )!;
    expect(
      memberEditor.enqueue(
        nodeResizeIntent(balancerRenamed, {
          position: { x: 240, y: 40 },
          size: { width: 240, height: 96 },
        })!,
      ),
    ).toBe(true);
    await waitSaved(memberEditor, 8);
    await waitForReady(ownerEditor, 8);

    const balancerResized = memberEditor
      .getSnapshot()
      .confirmed!.document.nodes.find(
        (node) => node.id === "node-load-balancer",
      )!;
    expect(
      memberEditor.enqueue(
        nodePropertyIntent(balancerResized, {
          field: "color",
          value: "#12A4D9",
        })!,
      ),
    ).toBe(true);
    await waitSaved(memberEditor, 9);
    const ownerFinal = await waitForReady(ownerEditor, 9);
    const memberFinal = await waitForReady(memberEditor, 9);
    expect(ownerFinal.confirmed?.document).toEqual(
      memberFinal.confirmed?.document,
    );

    const finalDocument = ownerFinal.confirmed!.document;
    expect(finalDocument.nodes.map((node) => node.type)).toEqual([
      "shape",
      "router",
      "client",
      "load-balancer",
    ]);
    expect(
      finalDocument.nodes.find((node) => node.id === "node-client"),
    ).toEqual(clientNode);
    expect(
      finalDocument.nodes.find((node) => node.id === "node-load-balancer"),
    ).toMatchObject({
      id: "node-load-balancer",
      type: "load-balancer",
      label: "Primary balancer",
      position: { x: 240, y: 40 },
      size: { width: 240, height: 96 },
      colorToken: "#12A4D9",
    });
    expect(
      finalDocument.nodes.find((node) => node.id === "node-edge")?.type,
    ).toBe("router");
    expect(finalDocument.edges).toEqual(
      expect.arrayContaining([
        {
          id: "edge-client-lb",
          source: "node-client",
          target: "node-load-balancer",
        },
        {
          id: "edge-lb-router",
          source: "node-load-balancer",
          target: "node-edge",
        },
        {
          id: "link-1",
          source: "node-core",
          target: "node-edge",
          label: "peer",
        },
      ]),
    );
    expect(finalDocument.edges).toHaveLength(3);

    const fresh = await readDiagram(member.cookie, workspace.id, start.id);
    expect(fresh.version).toBe(9);
    expect(fresh.document).toEqual(finalDocument);
  });

  test("two signed-in editors create and sync a UML Component with a labeled connection", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerEditor = createEditor(
      owner.user.id,
      owner.cookie,
      workspace.id,
      start.id,
    );
    const memberEditor = createEditor(
      member.user.id,
      member.cookie,
      workspace.id,
      start.id,
    );
    editors.push(ownerEditor, memberEditor);
    ownerEditor.start();
    memberEditor.start();
    await waitForReady(ownerEditor, 2);
    await waitForReady(memberEditor, 2);

    const waitSaved = (editor: LiveDiagramEditor, version: number) =>
      waitFor(() => {
        const snapshot = editor.getSnapshot();
        return snapshot.saved && snapshot.confirmedVersion === version
          ? snapshot
          : null;
      });

    // The palette's UML Component stencil creates an ordinary persisted node.
    const componentNode = createStencilNode(
      stencils.component,
      { x: 40, y: 40 },
      "node-component",
    );
    expect(componentNode.type).toBe("component");
    expect(componentNode.label).toBe("Component");
    expect(ownerEditor.enqueue(nodeCreateIntent(componentNode))).toBe(true);
    const ownerCreatedComponent = await waitSaved(ownerEditor, 3);
    expect(
      ownerCreatedComponent.confirmed?.document.nodes.find(
        (node) => node.id === "node-component",
      ),
    ).toEqual(componentNode);
    await waitForReady(memberEditor, 3);

    const databaseNode = createStencilNode(
      stencils.database,
      { x: 240, y: 40 },
      "node-database",
    );
    expect(memberEditor.enqueue(nodeCreateIntent(databaseNode))).toBe(true);
    await waitSaved(memberEditor, 4);
    await waitForReady(ownerEditor, 4);

    // The labeled HTTPS connection is an existing diagram edge, not a UML
    // dependency with its own semantics.
    expect(
      ownerEditor.enqueue(
        edgeCreateIntent({
          id: "edge-component-db",
          source: "node-component",
          target: "node-database",
          label: "HTTPS",
        }),
      ),
    ).toBe(true);
    await waitSaved(ownerEditor, 5);
    const memberAfterEdge = await waitForReady(memberEditor, 5);
    expect(memberAfterEdge.confirmed?.document.edges).toEqual(
      expect.arrayContaining([
        {
          id: "edge-component-db",
          source: "node-component",
          target: "node-database",
          label: "HTTPS",
        },
      ]),
    );

    // Renaming the Component in the other profile keeps its canonical identity.
    const componentBeforeEdit = memberEditor
      .getSnapshot()
      .confirmed!.document.nodes.find((node) => node.id === "node-component")!;
    expect(
      memberEditor.enqueue(
        nodePropertyIntent(componentBeforeEdit, {
          field: "label",
          value: "Checkout UI",
        })!,
      ),
    ).toBe(true);
    await waitSaved(memberEditor, 6);
    const ownerFinal = await waitForReady(ownerEditor, 6);
    const memberFinal = await waitForReady(memberEditor, 6);
    expect(ownerFinal.confirmed?.document).toEqual(
      memberFinal.confirmed?.document,
    );

    const finalDocument = ownerFinal.confirmed!.document;
    expect(finalDocument.nodes.map((node) => node.type)).toEqual([
      "shape",
      "router",
      "component",
      "database",
    ]);
    expect(
      finalDocument.nodes.find((node) => node.id === "node-component"),
    ).toEqual({ ...componentNode, label: "Checkout UI" });
    expect(
      finalDocument.nodes.find((node) => node.id === "node-database"),
    ).toEqual(databaseNode);
    expect(finalDocument.edges).toEqual(
      expect.arrayContaining([
        {
          id: "edge-component-db",
          source: "node-component",
          target: "node-database",
          label: "HTTPS",
        },
      ]),
    );

    const fresh = await readDiagram(owner.cookie, workspace.id, start.id);
    expect(fresh.version).toBe(6);
    expect(fresh.document).toEqual(finalDocument);
  });

  test("two signed-in editors create, connect, rename and sync Queue and Worker nodes", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerEditor = createEditor(
      owner.user.id,
      owner.cookie,
      workspace.id,
      start.id,
    );
    const memberEditor = createEditor(
      member.user.id,
      member.cookie,
      workspace.id,
      start.id,
    );
    editors.push(ownerEditor, memberEditor);
    ownerEditor.start();
    memberEditor.start();
    await waitForReady(ownerEditor, 2);
    await waitForReady(memberEditor, 2);

    const waitSaved = (editor: LiveDiagramEditor, version: number) =>
      waitFor(() => {
        const snapshot = editor.getSnapshot();
        return snapshot.saved && snapshot.confirmedVersion === version
          ? snapshot
          : null;
      });

    // The Services & data stencils create ordinary persisted nodes.
    const queueNode = createStencilNode(
      stencils.queue,
      { x: 40, y: 40 },
      "node-queue",
    );
    const workerNode = createStencilNode(
      stencils.worker,
      { x: 240, y: 40 },
      "node-worker",
    );
    expect(queueNode.type).toBe("queue");
    expect(queueNode.label).toBe("Queue");
    expect(workerNode.type).toBe("worker");
    expect(workerNode.label).toBe("Worker");
    expect(ownerEditor.enqueue(nodeCreateIntent(queueNode))).toBe(true);
    const ownerCreatedQueue = await waitSaved(ownerEditor, 3);
    expect(
      ownerCreatedQueue.confirmed?.document.nodes.find(
        (node) => node.id === "node-queue",
      ),
    ).toEqual(queueNode);
    await waitForReady(memberEditor, 3);

    expect(memberEditor.enqueue(nodeCreateIntent(workerNode))).toBe(true);
    await waitSaved(memberEditor, 4);
    await waitForReady(ownerEditor, 4);

    expect(
      ownerEditor.enqueue(
        edgeCreateIntent({
          id: "edge-queue-worker",
          source: "node-queue",
          target: "node-worker",
          label: "Deliver job",
          endArrowhead: "arrow",
        }),
      ),
    ).toBe(true);
    await waitSaved(ownerEditor, 5);
    await waitForReady(memberEditor, 5);

    // Renaming in the other profile keeps both canonical identities.
    const queueBeforeEdit = memberEditor
      .getSnapshot()
      .confirmed!.document.nodes.find((node) => node.id === "node-queue")!;
    expect(
      memberEditor.enqueue(
        nodePropertyIntent(queueBeforeEdit, {
          field: "label",
          value: "Order jobs",
        })!,
      ),
    ).toBe(true);
    await waitSaved(memberEditor, 6);
    await waitForReady(ownerEditor, 6);

    const workerBeforeEdit = ownerEditor
      .getSnapshot()
      .confirmed!.document.nodes.find((node) => node.id === "node-worker")!;
    expect(
      ownerEditor.enqueue(
        nodePropertyIntent(workerBeforeEdit, {
          field: "label",
          value: "Order processor",
        })!,
      ),
    ).toBe(true);
    await waitSaved(ownerEditor, 7);
    const memberFinal = await waitForReady(memberEditor, 7);
    const ownerFinal = await waitForReady(ownerEditor, 7);
    expect(ownerFinal.confirmed?.document).toEqual(
      memberFinal.confirmed?.document,
    );

    const finalDocument = ownerFinal.confirmed!.document;
    expect(finalDocument.nodes.map((node) => node.type)).toEqual([
      "shape",
      "router",
      "queue",
      "worker",
    ]);
    expect(
      finalDocument.nodes.find((node) => node.id === "node-queue"),
    ).toEqual({ ...queueNode, label: "Order jobs" });
    expect(
      finalDocument.nodes.find((node) => node.id === "node-worker"),
    ).toEqual({ ...workerNode, label: "Order processor" });
    expect(finalDocument.edges).toEqual(
      expect.arrayContaining([
        {
          id: "edge-queue-worker",
          source: "node-queue",
          target: "node-worker",
          label: "Deliver job",
          endArrowhead: "arrow",
        },
      ]),
    );

    const fresh = await readDiagram(member.cookie, workspace.id, start.id);
    expect(fresh.version).toBe(7);
    expect(fresh.document).toEqual(finalDocument);
  });

  test("two signed-in editors sync Diamond, Parallelogram and rounded corners", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerEditor = createEditor(
      owner.user.id,
      owner.cookie,
      workspace.id,
      start.id,
    );
    const memberEditor = createEditor(
      member.user.id,
      member.cookie,
      workspace.id,
      start.id,
    );
    editors.push(ownerEditor, memberEditor);
    ownerEditor.start();
    memberEditor.start();
    await waitForReady(ownerEditor, 2);
    await waitForReady(memberEditor, 2);

    const waitSaved = (editor: LiveDiagramEditor, version: number) =>
      waitFor(() => {
        const snapshot = editor.getSnapshot();
        return snapshot.saved && snapshot.confirmedVersion === version
          ? snapshot
          : null;
      });

    const decision = createStencilNode(
      stencils.diamond,
      { x: 40, y: 40 },
      "node-decision",
    );
    expect(ownerEditor.enqueue(nodeCreateIntent(decision))).toBe(true);
    await waitSaved(ownerEditor, 3);
    await waitForReady(memberEditor, 3);

    const input = createStencilNode(
      stencils.parallelogram,
      { x: 280, y: 40 },
      "node-input",
    );
    expect(memberEditor.enqueue(nodeCreateIntent(input))).toBe(true);
    await waitSaved(memberEditor, 4);
    await waitForReady(ownerEditor, 4);

    expect(
      ownerEditor.enqueue(
        edgeCreateIntent({
          id: "edge-yes",
          source: "node-decision",
          target: "node-input",
        }),
      ),
    ).toBe(true);
    await waitSaved(ownerEditor, 5);
    await waitForReady(memberEditor, 5);

    const decisionBefore = ownerEditor
      .getSnapshot()
      .confirmed!.document.nodes.find((node) => node.id === "node-decision")!;
    expect(
      ownerEditor.enqueue(
        nodePropertyIntent(decisionBefore, {
          field: "cornerRounding",
          value: 60,
        })!,
      ),
    ).toBe(true);
    await waitSaved(ownerEditor, 6);
    await waitForReady(memberEditor, 6);

    const inputBefore = memberEditor
      .getSnapshot()
      .confirmed!.document.nodes.find((node) => node.id === "node-input")!;
    expect(
      memberEditor.enqueue(
        nodePropertyIntent(inputBefore, {
          field: "cornerRounding",
          value: 25,
        })!,
      ),
    ).toBe(true);
    await waitSaved(memberEditor, 7);
    const ownerFinal = await waitForReady(ownerEditor, 7);
    const memberFinal = await waitForReady(memberEditor, 7);
    expect(ownerFinal.confirmed?.document).toEqual(
      memberFinal.confirmed?.document,
    );
    const synced = ownerFinal.confirmed!.document;
    expect(synced.nodes.find((node) => node.id === "node-decision")).toEqual({
      ...decision,
      cornerRounding: 60,
    });
    expect(synced.nodes.find((node) => node.id === "node-input")).toEqual({
      ...input,
      cornerRounding: 25,
    });
    expect(synced.edges).toEqual(
      expect.arrayContaining([
        {
          id: "edge-yes",
          source: "node-decision",
          target: "node-input",
        },
      ]),
    );

    const reloaded = await readDiagram(owner.cookie, workspace.id, start.id);
    expect(reloaded.version).toBe(7);
    expect(reloaded.document).toEqual(synced);

    const decisionCurrent = memberEditor
      .getSnapshot()
      .confirmed!.document.nodes.find((node) => node.id === "node-decision")!;
    expect(
      memberEditor.enqueue(
        nodePropertyIntent(decisionCurrent, {
          field: "shape",
          value: "ellipse",
        })!,
      ),
    ).toBe(true);
    await waitSaved(memberEditor, 8);
    const ownerSwitched = await waitForReady(ownerEditor, 8);
    const switched = ownerSwitched.confirmed!.document.nodes.find(
      (node) => node.id === "node-decision",
    )!;
    expect(switched.shape).toBe("ellipse");
    expect("cornerRounding" in switched).toBe(false);
  });

  test("two signed-in editors sync connection arrowheads independently", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerEditor = createEditor(
      owner.user.id,
      owner.cookie,
      workspace.id,
      start.id,
    );
    const memberEditor = createEditor(
      member.user.id,
      member.cookie,
      workspace.id,
      start.id,
    );
    editors.push(ownerEditor, memberEditor);
    ownerEditor.start();
    memberEditor.start();
    await waitForReady(ownerEditor, 2);
    await waitForReady(memberEditor, 2);

    const waitSaved = (editor: LiveDiagramEditor, version: number) =>
      waitFor(() => {
        const snapshot = editor.getSnapshot();
        return snapshot.saved && snapshot.confirmedVersion === version
          ? snapshot
          : null;
      });
    const edgeOf = (editor: LiveDiagramEditor) =>
      editor
        .getSnapshot()
        .confirmed!.document.edges.find((edge) => edge.id === startEdge.id)!;
    const startEdge = start.document.edges[0]!;

    expect(
      ownerEditor.enqueue(
        edgePropertyIntent(startEdge, {
          field: "startArrowhead",
          value: "arrow",
        })!,
      ),
    ).toBe(true);
    await waitSaved(ownerEditor, 3);
    await waitForReady(memberEditor, 3);
    expect(edgeOf(memberEditor)).toEqual({
      ...startEdge,
      startArrowhead: "arrow",
    });

    expect(
      memberEditor.enqueue(
        edgePropertyIntent(edgeOf(memberEditor), {
          field: "endArrowhead",
          value: "arrow",
        })!,
      ),
    ).toBe(true);
    await waitSaved(memberEditor, 4);
    await waitForReady(ownerEditor, 4);
    expect(edgeOf(ownerEditor)).toEqual({
      ...startEdge,
      startArrowhead: "arrow",
      endArrowhead: "arrow",
    });

    expect(
      ownerEditor.enqueue(
        edgePropertyIntent(edgeOf(ownerEditor), {
          field: "color",
          value: "accent",
        })!,
      ),
    ).toBe(true);
    await waitSaved(ownerEditor, 5);
    await waitForReady(memberEditor, 5);
    expect(edgeOf(memberEditor)).toEqual({
      ...startEdge,
      colorToken: "accent",
      startArrowhead: "arrow",
      endArrowhead: "arrow",
    });

    expect(
      memberEditor.enqueue(
        edgePropertyIntent(edgeOf(memberEditor), {
          field: "startArrowhead",
          value: "none",
        })!,
      ),
    ).toBe(true);
    await waitSaved(memberEditor, 6);
    await waitForReady(ownerEditor, 6);
    expect(edgeOf(ownerEditor)).toEqual({
      ...startEdge,
      colorToken: "accent",
      endArrowhead: "arrow",
    });
    const afterClear = await readDiagram(owner.cookie, workspace.id, start.id);
    expect(afterClear.version).toBe(6);
    expect(afterClear.document.edges[0]).toEqual(edgeOf(ownerEditor));

    expect(
      ownerEditor.enqueue(
        edgePropertyIntent(edgeOf(ownerEditor), {
          field: "startArrowhead",
          value: "arrow",
        })!,
      ),
    ).toBe(true);
    await waitSaved(ownerEditor, 7);
    await waitForReady(memberEditor, 7);
    expect(
      memberEditor.enqueue(
        edgePropertyIntent(edgeOf(memberEditor), {
          field: "endArrowhead",
          value: "none",
        })!,
      ),
    ).toBe(true);
    await waitSaved(memberEditor, 8);
    const ownerFinal = await waitForReady(ownerEditor, 8);
    const memberFinal = await waitForReady(memberEditor, 8);
    expect(ownerFinal.confirmed?.document).toEqual(
      memberFinal.confirmed?.document,
    );
    expect(ownerFinal.confirmed!.document.edges[0]).toEqual({
      ...startEdge,
      colorToken: "accent",
      startArrowhead: "arrow",
    });
    const reloaded = await readDiagram(owner.cookie, workspace.id, start.id);
    expect(reloaded.version).toBe(8);
    expect(reloaded.document.edges[0]).toEqual(
      ownerFinal.confirmed!.document.edges[0],
    );
  });

  test("two signed-in editors sync saved bend points, a node move and an explicit clear", async () => {
    const { owner, member, workspace, start } = await fixture();
    const first = createEditor(
      owner.user.id,
      owner.cookie,
      workspace.id,
      start.id,
    );
    const second = createEditor(
      member.user.id,
      member.cookie,
      workspace.id,
      start.id,
    );
    editors.push(first, second);
    first.start();
    second.start();
    await Promise.all([waitForReady(first, 2), waitForReady(second, 2)]);

    const edgeOf = (editor: LiveDiagramEditor, id: string) =>
      editor
        .getSnapshot()
        .confirmed!.document.edges.find((edge) => edge.id === id)!;
    const created: DiagramEdge = {
      id: "routed-edge",
      source: start.document.nodes[0]!.id,
      target: start.document.nodes[1]!.id,
      sourceSide: "left",
      targetSide: "left",
      label: "Routed",
      colorToken: "accent",
      endArrowhead: "arrow",
    };
    expect(first.enqueue(edgeCreateIntent(created))).toBe(true);
    await waitForReady(second, 3);
    expect(edgeOf(second, created.id)).toEqual(created);

    const bends = [
      { x: 30, y: -10 },
      { x: 260, y: 140 },
    ];
    expect(
      second.enqueue(edgeBendPointsIntent(edgeOf(second, created.id), bends)!),
    ).toBe(true);
    await waitForReady(first, 4);
    expect(edgeOf(first, created.id)).toEqual({
      ...created,
      bendPoints: bends,
    });

    const node = first.getSnapshot().confirmed!.document.nodes[0]!;
    const movedPosition = { x: 640, y: 180 };
    expect(
      second.enqueue(
        moveIntents([node], new Map([[node.id, movedPosition]]))[0]!,
      ),
    ).toBe(true);
    await waitForReady(first, 5);
    expect(
      first
        .getSnapshot()
        .confirmed!.document.nodes.find((item) => item.id === node.id)
        ?.position,
    ).toEqual(movedPosition);
    // Moving an endpoint leaves saved bend points fixed in diagram space.
    expect(edgeOf(first, created.id)).toEqual({
      ...created,
      bendPoints: bends,
    });

    expect(
      second.enqueue(edgeBendPointsIntent(edgeOf(second, created.id), null)!),
    ).toBe(true);
    const [firstFinal, secondFinal] = await Promise.all([
      waitForReady(first, 6),
      waitForReady(second, 6),
    ]);
    expect(firstFinal.confirmed?.document).toEqual(
      secondFinal.confirmed?.document,
    );
    const cleared = edgeOf(first, created.id);
    expect(cleared).toEqual(created);
    expect("bendPoints" in cleared).toBe(false);
    const reloaded = await readDiagram(owner.cookie, workspace.id, start.id);
    expect(reloaded.version).toBe(6);
    expect(reloaded.document).toEqual(firstFinal.confirmed!.document);
  });

  test("two clients sync every side pair, a move and resize, an arrowhead, and a cleared shape label", async () => {
    const { owner, member, workspace, start } = await fixture();
    const first = createEditor(
      owner.user.id,
      owner.cookie,
      workspace.id,
      start.id,
    );
    const second = createEditor(
      member.user.id,
      member.cookie,
      workspace.id,
      start.id,
    );
    editors.push(first, second);
    first.start();
    second.start();
    await Promise.all([waitForReady(first, 2), waitForReady(second, 2)]);

    const [shape, target] = start.document.nodes;
    const edges: DiagramEdge[] = [];
    for (const sourceSide of ["left", "right"] as const) {
      for (const targetSide of ["left", "right"] as const) {
        edges.push({
          id: `${sourceSide}-${targetSide}`,
          source: shape!.id,
          target: target!.id,
          sourceSide,
          targetSide,
        });
      }
    }
    first.enqueueAll(edges.map(edgeCreateIntent));
    const joined = await waitForReady(second, 6);
    expect(joined.confirmed!.document.edges).toEqual([
      ...start.document.edges,
      ...edges,
    ]);

    const firstEdge = joined.confirmed!.document.edges.find(
      (edge) => edge.id === "left-left",
    )!;
    const position = { x: 800, y: 220 };
    const size = { width: 230, height: 120 };
    second.enqueueAll([
      edgePropertyIntent(firstEdge, { field: "endArrowhead", value: "arrow" })!,
      ...moveIntents([shape!], new Map([[shape!.id, position]])),
      { kind: "node.patch", payload: { id: shape!.id, changes: { size } } },
      nodePropertyIntent(shape!, { field: "label", value: "" })!,
    ]);
    const [firstFinal, secondFinal] = await Promise.all([
      waitForReady(first, 10),
      waitForReady(second, 10),
    ]);
    const final = firstFinal.confirmed!.document;
    expect(secondFinal.confirmed!.document).toEqual(final);
    expect(final.nodes[0]).toEqual({ ...shape, position, size, label: "" });
    expect(final.edges).toEqual([
      ...start.document.edges,
      { ...edges[0], endArrowhead: "arrow" },
      ...edges.slice(1),
    ]);
    expect(
      (await readDiagram(owner.cookie, workspace.id, start.id)).document,
    ).toEqual(final);
  });

  test("two clients merge fill and border edits from the same base version", async () => {
    const { owner, member, workspace, start } = await fixture();
    const first = createEditor(
      owner.user.id,
      owner.cookie,
      workspace.id,
      start.id,
    );
    const second = createEditor(
      member.user.id,
      member.cookie,
      workspace.id,
      start.id,
    );
    editors.push(first, second);
    first.start();
    second.start();
    await Promise.all([waitForReady(first, 2), waitForReady(second, 2)]);
    const node = start.document.nodes[0]!;
    expect(
      first.enqueue(
        nodePropertyIntent(node, { field: "fill", value: "#12A4D9" })!,
      ),
    ).toBe(true);
    expect(
      second.enqueue(
        nodePropertyIntent(node, { field: "color", value: "danger" })!,
      ),
    ).toBe(true);
    const [firstSaved, secondSaved] = await Promise.all([
      waitForReady(first, 4),
      waitForReady(second, 4),
    ]);
    const expected = { ...node, colorToken: "danger", fill: "#12A4D9" };
    expect(firstSaved.confirmed?.document.nodes[0]).toEqual(expected);
    expect(secondSaved.confirmed?.document.nodes[0]).toEqual(expected);
    expect(
      (await readDiagram(owner.cookie, workspace.id, start.id)).document
        .nodes[0],
    ).toEqual(expected);
    expect(
      second.enqueue(
        nodePropertyIntent(firstSaved.confirmed!.document.nodes[0]!, {
          field: "fill",
          value: "none",
        })!,
      ),
    ).toBe(true);
    expect((await waitForReady(first, 5)).confirmed?.document.nodes[0]).toEqual(
      { ...expected, fill: "none" },
    );
    expect(
      (await waitForReady(second, 5)).confirmed?.document.nodes[0],
    ).toEqual({ ...expected, fill: "none" });
  });
});
