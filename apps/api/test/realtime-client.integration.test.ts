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
import { DiagramRealtimeClient } from "../../web/src/realtime/index.ts";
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

function createClient(
  userId: string,
  cookie: string,
  workspaceId: string,
  diagramId: string,
): DiagramRealtimeClient {
  return new DiagramRealtimeClient({
    workspaceId,
    diagramId,
    userId,
    transportFactory: nodeTransportFactory(cookie),
    getActiveUserId: () => userId,
  });
}

async function waitForReady(
  client: DiagramRealtimeClient,
  minimumVersion?: number,
) {
  return waitFor(() => {
    const state = client.getState();
    if (state.status !== "ready") {
      return null;
    }
    if (
      minimumVersion !== undefined &&
      state.confirmed.version < minimumVersion
    ) {
      return null;
    }
    return state;
  });
}

const clients: DiagramRealtimeClient[] = [];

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
  clients.length = 0;
});

afterEach(async () => {
  for (const client of clients) {
    client.disconnect();
  }
  clients.length = 0;
  await app.close();
});

describe("frontend realtime client against the real S5B server", () => {
  test("two signed-in sessions converge on different edits and a fresh read shows both", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerClient = createClient(
      owner.user.id,
      owner.cookie,
      workspace.id,
      start.id,
    );
    const memberClient = createClient(
      member.user.id,
      member.cookie,
      workspace.id,
      start.id,
    );
    clients.push(ownerClient, memberClient);

    expect(ownerClient.connect()).toBe(true);
    expect(memberClient.connect()).toBe(true);
    const ownerSnapshot = await waitForReady(ownerClient);
    const memberSnapshot = await waitForReady(memberClient);
    expect(ownerSnapshot.confirmed).toEqual({
      workspaceId: workspace.id,
      diagramId: start.id,
      version: 2,
      document: start.document,
    });
    expect(memberSnapshot.confirmed).toEqual(ownerSnapshot.confirmed);

    const ownerResult = ownerClient.submit({
      opId: "client-owner-patch",
      kind: "node.patch",
      payload: { id: "node-core", changes: { label: "Backbone" } },
    });
    const memberResult = memberClient.submit({
      opId: "client-member-move",
      kind: "node.move",
      payload: { id: "node-edge", position: { x: 10, y: 20 } },
    });
    const [ownerOutcome, memberOutcome] = await Promise.all([
      ownerResult,
      memberResult,
    ]);
    expect(ownerOutcome).toMatchObject({
      status: "committed",
      opId: "client-owner-patch",
      replayed: false,
    });
    expect(memberOutcome).toMatchObject({
      status: "committed",
      opId: "client-member-move",
      replayed: false,
    });
    if (
      ownerOutcome.status === "committed" &&
      memberOutcome.status === "committed"
    ) {
      expect(
        [ownerOutcome.receipt.version, memberOutcome.receipt.version].sort(),
      ).toEqual([3, 4]);
    }

    const ownerFinal = await waitForReady(ownerClient, 4);
    const memberFinal = await waitForReady(memberClient, 4);
    expect(ownerFinal.confirmed.version).toBe(4);
    expect(memberFinal.confirmed.version).toBe(4);
    expect(ownerFinal.confirmed.document).toEqual(
      memberFinal.confirmed.document,
    );
    expect(ownerFinal.confirmed.document.nodes[0]?.label).toBe("Backbone");
    expect(ownerFinal.confirmed.document.nodes[1]?.position).toEqual({
      x: 10,
      y: 20,
    });
    expect(ownerFinal.confirmed.document.edges).toEqual(start.document.edges);

    const fresh = await readDiagram(member.cookie, workspace.id, start.id);
    expect(fresh.version).toBe(4);
    expect(fresh.document).toEqual(ownerFinal.confirmed.document);
  });

  test("exposes a real HTTP PUT version gap and recovers both clients by explicit rejoin", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerClient = createClient(
      owner.user.id,
      owner.cookie,
      workspace.id,
      start.id,
    );
    const memberClient = createClient(
      member.user.id,
      member.cookie,
      workspace.id,
      start.id,
    );
    clients.push(ownerClient, memberClient);
    ownerClient.connect();
    memberClient.connect();
    await waitForReady(ownerClient);
    await waitForReady(memberClient);

    const first = await ownerClient.submit({
      opId: "socket-1",
      kind: "node.patch",
      payload: { id: "node-core", changes: { label: "Socket edit" } },
    });
    expect(first).toMatchObject({
      status: "committed",
      receipt: { version: 3 },
    });
    await waitForReady(ownerClient, 3);
    await waitForReady(memberClient, 3);

    const current = await readDiagram(owner.cookie, workspace.id, start.id);
    const httpDocument: DiagramDocument = {
      ...current.document,
      version: current.version,
      nodes: current.document.nodes.map((node) =>
        node.id === "node-edge" ? { ...node, label: "HTTP edit" } : node,
      ),
    };
    const saved = await saveDiagram(
      owner.cookie,
      workspace.id,
      start.id,
      httpDocument,
    );
    expect(saved.statusCode).toBe(200);
    expect(saved.json<{ diagram: DiagramDetail }>().diagram.version).toBe(4);

    const second = await memberClient.submit({
      opId: "socket-2",
      kind: "node.move",
      payload: { id: "node-core", position: { x: 1, y: 2 } },
    });
    expect(second).toMatchObject({
      status: "committed",
      receipt: { version: 5 },
    });

    for (const client of [ownerClient, memberClient]) {
      const state = await waitFor(() => {
        const candidate = client.getState();
        return candidate.status === "resync-required" ? candidate : null;
      });
      expect(state.reason).toBe("version-gap");
      expect(state.confirmed?.version).toBe(3);
    }

    expect(ownerClient.resync()).toBe(true);
    expect(memberClient.resync()).toBe(true);
    const ownerResynced = await waitForReady(ownerClient, 5);
    const memberResynced = await waitForReady(memberClient, 5);
    expect(ownerResynced.confirmed.version).toBe(5);
    expect(memberResynced.confirmed.version).toBe(5);
    expect(ownerResynced.confirmed.document).toEqual(
      memberResynced.confirmed.document,
    );

    const final = await readDiagram(owner.cookie, workspace.id, start.id);
    expect(final.version).toBe(5);
    expect(final.document).toEqual(ownerResynced.confirmed.document);
    expect(final.document.nodes[0]?.position).toEqual({ x: 1, y: 2 });
    expect(final.document.nodes[1]?.label).toBe("HTTP edit");
  });
});
