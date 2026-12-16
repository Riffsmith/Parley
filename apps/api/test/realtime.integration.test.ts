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
  RealtimeAckMessage,
  RealtimeBroadcastMessage,
  RealtimeErrorMessage,
  RealtimeParticipantMessage,
  RealtimeServerMessage,
  RealtimeSnapshotMessage,
  WorkspaceSummary,
} from "@parley/shared";
import { createApp } from "../src/app.ts";
import { SESSION_COOKIE_NAME } from "../src/auth/cookies.ts";
import type { DatabaseHandle } from "../src/db/client.ts";
import {
  TEST_ORIGIN,
  clearTestData,
  createTestDatabase,
  testConfig,
} from "./test-database.ts";

const PASSWORD = "correct-horse-battery";
const UNKNOWN_UUID = "00000000-0000-4000-8000-000000000000";

let database: DatabaseHandle & { url: string };
let app: FastifyInstance;
let wsUrl: string;
let clients: TestClient[] = [];

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(
  condition: () => boolean,
  timeoutMs = 2000,
): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error("Timed out waiting for condition");
    }
    await delay(10);
  }
}

type Waiter = {
  predicate: (message: RealtimeServerMessage) => boolean;
  resolve: (message: RealtimeServerMessage) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
};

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

function isPresence(
  message: RealtimeServerMessage,
): message is RealtimeParticipantMessage {
  return (
    message.type === "participants" ||
    message.type === "participant" ||
    message.type === "participant-left"
  );
}

function isDiagramMessage(message: RealtimeServerMessage): boolean {
  return !isPresence(message);
}

class TestClient {
  readonly socket: WebSocket;
  private messages: RealtimeServerMessage[] = [];
  private waiters: Waiter[] = [];
  private closeInfo: { code: number; reason: string } | null = null;
  private closed = false;

  constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on("message", (data, isBinary) => {
      if (isBinary) {
        return;
      }
      let parsed: RealtimeServerMessage;
      try {
        parsed = JSON.parse(rawDataToString(data)) as RealtimeServerMessage;
      } catch {
        return;
      }
      this.messages.push(parsed);
      this.flushWaiters();
    });
    socket.on("close", (code, reason) => {
      this.closed = true;
      this.closeInfo = { code, reason: reason.toString() };
      this.rejectWaiters(new Error(`Socket closed (${code})`));
    });
    socket.on("error", () => {
      // A close event follows; tests observe the close code or timeout.
    });
  }

  private flushWaiters(): void {
    for (let index = 0; index < this.waiters.length;) {
      const waiter = this.waiters[index]!;
      const messageIndex = this.messages.findIndex(waiter.predicate);
      if (messageIndex >= 0) {
        const [message] = this.messages.splice(messageIndex, 1);
        clearTimeout(waiter.timer);
        this.waiters.splice(index, 1);
        waiter.resolve(message!);
      } else {
        index += 1;
      }
    }
  }

  private rejectWaiters(error: Error): void {
    for (const waiter of this.waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  }

  send(message: unknown): void {
    this.socket.send(JSON.stringify(message));
  }

  sendRaw(data: string | Buffer): void {
    this.socket.send(data);
  }

  next(
    predicate: (message: RealtimeServerMessage) => boolean = isDiagramMessage,
    timeoutMs = 3000,
  ): Promise<RealtimeServerMessage> {
    const messageIndex = this.messages.findIndex(predicate);
    if (messageIndex >= 0) {
      return Promise.resolve(this.messages.splice(messageIndex, 1)[0]!);
    }
    if (this.closed) {
      return Promise.reject(
        new Error(`Socket closed (${this.closeInfo?.code ?? "unknown"})`),
      );
    }
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        predicate,
        resolve,
        reject,
        timer: setTimeout(() => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) {
            this.waiters.splice(index, 1);
          }
          reject(new Error("Timed out waiting for message"));
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  async expectNoMessage(
    predicate: (message: RealtimeServerMessage) => boolean = isDiagramMessage,
    waitMs = 250,
  ): Promise<void> {
    await delay(waitMs);
    const found = this.messages.find(predicate);
    if (found) {
      throw new Error(`Unexpected message: ${JSON.stringify(found)}`);
    }
  }

  async waitForClose(
    timeoutMs = 3000,
  ): Promise<{ code: number; reason: string }> {
    if (this.closeInfo) {
      return this.closeInfo;
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error("Timed out waiting for close"));
      }, timeoutMs);
      this.socket.once("close", (code, reason) => {
        clearTimeout(timer);
        resolve({ code, reason: reason.toString() });
      });
    });
  }

  close(): void {
    if (
      this.socket.readyState === WebSocket.OPEN ||
      this.socket.readyState === WebSocket.CONNECTING
    ) {
      this.socket.close();
    }
  }

  terminate(): void {
    if (this.socket.readyState !== WebSocket.CLOSED) {
      this.socket.terminate();
    }
  }
}

async function connect(
  cookie: string | undefined,
  origin: string | undefined = TEST_ORIGIN,
  autoPong = true,
): Promise<TestClient> {
  const headers: Record<string, string> = {};
  if (cookie !== undefined) {
    headers.cookie = `${SESSION_COOKIE_NAME}=${cookie}`;
  }
  if (origin !== undefined) {
    headers.origin = origin;
  }
  const socket = new WebSocket(wsUrl, { headers, autoPong });
  const client = new TestClient(socket);
  clients.push(client);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("Timed out connecting"));
    }, 3000);
    socket.once("open", () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    socket.once("unexpected-response", (_request, response) => {
      clearTimeout(timer);
      response.resume();
      reject(new Error(`Unexpected upgrade response ${response.statusCode}`));
    });
  });
  return client;
}

async function expectUpgradeRejected(options: {
  cookie?: string;
  origin?: string;
}): Promise<{ status: number; body: unknown }> {
  const headers: Record<string, string> = {};
  if (options.cookie !== undefined) {
    headers.cookie = `${SESSION_COOKIE_NAME}=${options.cookie}`;
  }
  if (options.origin !== undefined) {
    headers.origin = options.origin;
  }
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl, { headers });
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        socket.terminate();
        reject(new Error("Timed out waiting for upgrade rejection"));
      }
    }, 3000);
    socket.once("open", () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        socket.close();
        reject(new Error("Expected upgrade rejection but socket opened"));
      }
    });
    socket.once("unexpected-response", (_request, response) => {
      let raw = "";
      response.on("data", (chunk: Buffer) => {
        raw += chunk.toString("utf8");
      });
      response.on("end", () => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        let body: unknown = raw;
        try {
          body = JSON.parse(raw);
        } catch {
          // Keep the raw body for the assertion message.
        }
        socket.terminate();
        resolve({ status: response.statusCode ?? 0, body });
      });
    });
    socket.on("error", () => {
      // Handled by unexpected-response or the timeout.
    });
  });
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
  const outsider = await registerUser("outsider@example.com", "Outsider");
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
  return { owner, member, outsider, workspace, start };
}

async function joinDiagram(
  client: TestClient,
  workspaceId: string,
  diagramId: string,
): Promise<RealtimeSnapshotMessage> {
  client.send({ type: "join", workspaceId, diagramId });
  const message = await client.next(
    (candidate) => candidate.type === "snapshot" || candidate.type === "error",
  );
  if (message.type !== "snapshot") {
    throw new Error(`Join failed: ${JSON.stringify(message)}`);
  }
  return message;
}

function expectError(
  message: RealtimeServerMessage,
  code: RealtimeErrorMessage["error"]["code"],
  opId: string | null,
): void {
  expect(message).toMatchObject({
    type: "error",
    opId,
    error: { code },
  });
}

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
  clients = [];
});

afterEach(async () => {
  for (const client of clients) {
    client.terminate();
  }
  clients = [];
  await app.close();
});

describe("authenticated diagram WebSocket transport", () => {
  test("two clients join, edit different elements and observe committed versions in order", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerClient = await connect(owner.cookie);
    const memberClient = await connect(member.cookie);

    const ownerSnapshot = await joinDiagram(
      ownerClient,
      workspace.id,
      start.id,
    );
    expect(ownerSnapshot).toMatchObject({
      type: "snapshot",
      workspaceId: workspace.id,
      diagramId: start.id,
      version: 2,
    });
    expect(ownerSnapshot.document).toEqual(start.document);

    const memberSnapshot = await joinDiagram(
      memberClient,
      workspace.id,
      start.id,
    );
    expect(memberSnapshot).toMatchObject({
      type: "snapshot",
      workspaceId: workspace.id,
      diagramId: start.id,
      version: 2,
    });
    expect(memberSnapshot.document).toEqual(start.document);

    ownerClient.send({
      type: "operation",
      operation: {
        opId: "owner-rename",
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Backbone" } },
      },
    });
    const ownerAck = await ownerClient.next();
    expect(ownerAck).toMatchObject({
      type: "ack",
      opId: "owner-rename",
      replayed: false,
      receipt: {
        version: 3,
        operation: {
          opId: "owner-rename",
          kind: "node.patch",
          payload: { id: "node-core", changes: { label: "Backbone" } },
        },
      },
    });
    const ownerBroadcast = await ownerClient.next();
    expect(ownerBroadcast).toMatchObject({
      type: "broadcast",
      opId: "owner-rename",
      version: 3,
    });
    const memberBroadcast = await memberClient.next();
    expect(memberBroadcast).toMatchObject({
      type: "broadcast",
      opId: "owner-rename",
      version: 3,
    });
    await memberClient.expectNoMessage((message) => message.type === "ack");

    memberClient.send({
      type: "operation",
      operation: {
        opId: "member-move",
        kind: "node.move",
        payload: { id: "node-edge", position: { x: 10, y: 20 } },
      },
    });
    const memberAck = await memberClient.next();
    expect(memberAck).toMatchObject({
      type: "ack",
      opId: "member-move",
      replayed: false,
      receipt: { version: 4 },
    });
    const memberSecondBroadcast = await memberClient.next();
    expect(memberSecondBroadcast).toMatchObject({
      type: "broadcast",
      opId: "member-move",
      version: 4,
    });
    const ownerSecondBroadcast = await ownerClient.next();
    expect(ownerSecondBroadcast).toMatchObject({
      type: "broadcast",
      opId: "member-move",
      version: 4,
    });

    const current = await readDiagram(member.cookie, workspace.id, start.id);
    expect(current.version).toBe(4);
    expect(current.document.version).toBe(4);
    expect(current.document.nodes).toEqual([
      { ...start.document.nodes[0], label: "Backbone" },
      { ...start.document.nodes[1], position: { x: 10, y: 20 } },
    ]);
    expect(current.document.edges).toEqual(start.document.edges);
  });

  test("denies anonymous, bad-origin, outsider and mismatched joins without leaking data", async () => {
    const { owner, outsider, workspace, start } = await fixture();

    const anonymous = await expectUpgradeRejected({ origin: TEST_ORIGIN });
    expect(anonymous).toEqual({
      status: 401,
      body: {
        error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
      },
    });
    const invalidCookie = await expectUpgradeRejected({
      cookie: "not-a-session",
      origin: TEST_ORIGIN,
    });
    expect(invalidCookie.status).toBe(401);
    const badOrigin = await expectUpgradeRejected({
      cookie: owner.cookie,
      origin: "http://evil.example",
    });
    expect(badOrigin).toEqual({
      status: 403,
      body: {
        error: {
          code: "FORBIDDEN_ORIGIN",
          message: "Request origin is not permitted.",
        },
      },
    });
    const missingOrigin = await expectUpgradeRejected({ cookie: owner.cookie });
    expect(missingOrigin.status).toBe(403);

    const outsiderClient = await connect(outsider.cookie);
    outsiderClient.send({
      type: "join",
      workspaceId: workspace.id,
      diagramId: start.id,
    });
    const outsiderError = await outsiderClient.next();
    expectError(outsiderError, "NOT_FOUND", null);
    expect(JSON.stringify(outsiderError)).not.toContain("node-core");
    await outsiderClient.expectNoMessage(
      (message) => message.type === "snapshot",
    );
    expect(app.realtimeHub.memberCount(start.id)).toBe(0);

    const ownerClient = await connect(owner.cookie);
    const otherWorkspace = await createWorkspace(owner.cookie, "Other");
    ownerClient.send({
      type: "join",
      workspaceId: otherWorkspace.id,
      diagramId: start.id,
    });
    const mismatchError = await ownerClient.next();
    expectError(mismatchError, "NOT_FOUND", null);
    await ownerClient.expectNoMessage((message) => message.type === "snapshot");
    ownerClient.send({
      type: "join",
      workspaceId: workspace.id,
      diagramId: UNKNOWN_UUID,
    });
    const missingError = await ownerClient.next();
    expectError(missingError, "NOT_FOUND", null);
    expect(app.realtimeHub.memberCount(start.id)).toBe(0);
  });

  test("isolates rooms and cleans up on leave and close", async () => {
    const { owner, workspace, start } = await fixture();
    const second = await createDiagram(owner.cookie, workspace.id, "Second");
    const firstClient = await connect(owner.cookie);
    const secondClient = await connect(owner.cookie);
    await joinDiagram(firstClient, workspace.id, start.id);
    await joinDiagram(secondClient, workspace.id, second.id);

    firstClient.send({
      type: "operation",
      operation: {
        opId: "first-edit",
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "First" } },
      },
    });
    expect(await firstClient.next()).toMatchObject({
      type: "ack",
      opId: "first-edit",
      receipt: { version: 3 },
    });
    expect(await firstClient.next()).toMatchObject({
      type: "broadcast",
      version: 3,
    });
    await secondClient.expectNoMessage();

    secondClient.send({
      type: "operation",
      operation: {
        opId: "second-create",
        kind: "node.create",
        payload: {
          node: {
            id: "second-node",
            type: "text",
            position: { x: 0, y: 0 },
            label: "Second",
          },
        },
      },
    });
    expect(await secondClient.next()).toMatchObject({
      type: "ack",
      opId: "second-create",
      receipt: { version: 2 },
    });
    expect(await secondClient.next()).toMatchObject({
      type: "broadcast",
      version: 2,
    });
    await firstClient.expectNoMessage();

    secondClient.send({ type: "leave" });
    await waitFor(() => app.realtimeHub.memberCount(second.id) === 0);
    secondClient.send({
      type: "operation",
      operation: {
        opId: "after-leave",
        kind: "node.patch",
        payload: { id: "second-node", changes: { label: "Nope" } },
      },
    });
    expectError(await secondClient.next(), "NOT_JOINED", "after-leave");

    firstClient.send({
      type: "operation",
      operation: {
        opId: "first-edit-2",
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "First again" } },
      },
    });
    expect(await firstClient.next()).toMatchObject({
      type: "ack",
      opId: "first-edit-2",
      receipt: { version: 4 },
    });
    expect(await firstClient.next()).toMatchObject({
      type: "broadcast",
      version: 4,
    });
    await secondClient.expectNoMessage();

    const rejoined = await joinDiagram(secondClient, workspace.id, second.id);
    expect(rejoined).toMatchObject({ type: "snapshot", version: 2 });

    firstClient.close();
    await firstClient.waitForClose();
    secondClient.close();
    await secondClient.waitForClose();
    await waitFor(() => app.realtimeHub.roomCount() === 0);
  });

  test("serializes concurrent operations and keeps broadcast order consistent", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerClient = await connect(owner.cookie);
    const memberClient = await connect(member.cookie);
    await joinDiagram(ownerClient, workspace.id, start.id);
    await joinDiagram(memberClient, workspace.id, start.id);

    ownerClient.send({
      type: "operation",
      operation: {
        opId: "concurrent-owner",
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Owner edit" } },
      },
    });
    memberClient.send({
      type: "operation",
      operation: {
        opId: "concurrent-member",
        kind: "node.move",
        payload: { id: "node-edge", position: { x: 5, y: 6 } },
      },
    });

    const ownerAck = await ownerClient.next(
      (message) => message.type === "ack",
    );
    const memberAck = await memberClient.next(
      (message) => message.type === "ack",
    );
    expect(ownerAck).toMatchObject({
      type: "ack",
      opId: "concurrent-owner",
      replayed: false,
    });
    expect(memberAck).toMatchObject({
      type: "ack",
      opId: "concurrent-member",
      replayed: false,
    });
    const ownerAckVersion = (ownerAck as RealtimeAckMessage).receipt.version;
    const memberAckVersion = (memberAck as RealtimeAckMessage).receipt.version;
    expect([ownerAckVersion, memberAckVersion].sort()).toEqual([3, 4]);

    const ownerFirst = await ownerClient.next(
      (message) => message.type === "broadcast",
    );
    const ownerSecond = await ownerClient.next(
      (message) => message.type === "broadcast",
    );
    const memberFirst = await memberClient.next(
      (message) => message.type === "broadcast",
    );
    const memberSecond = await memberClient.next(
      (message) => message.type === "broadcast",
    );
    const ownerBroadcasts = [
      ownerFirst,
      ownerSecond,
    ] as RealtimeBroadcastMessage[];
    const memberBroadcasts = [
      memberFirst,
      memberSecond,
    ] as RealtimeBroadcastMessage[];
    expect(ownerBroadcasts.map((message) => message.version)).toEqual([3, 4]);
    expect(memberBroadcasts.map((message) => message.version)).toEqual([3, 4]);
    expect(ownerBroadcasts.map((message) => message.opId)).toEqual(
      memberBroadcasts.map((message) => message.opId),
    );

    const current = await readDiagram(owner.cookie, workspace.id, start.id);
    expect(current.version).toBe(4);
    expect(current.document.nodes[0]?.label).toBe("Owner edit");
    expect(current.document.nodes[1]?.position).toEqual({ x: 5, y: 6 });
  });

  test("replays return the original receipt without rebroadcast and reject altered reuse", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerClient = await connect(owner.cookie);
    const memberClient = await connect(member.cookie);
    await joinDiagram(ownerClient, workspace.id, start.id);
    await joinDiagram(memberClient, workspace.id, start.id);

    const operation = {
      opId: "replay-op",
      kind: "node.patch",
      payload: { id: "node-core", changes: { label: "Once" } },
    };
    ownerClient.send({ type: "operation", operation });
    expect(await ownerClient.next()).toMatchObject({
      type: "ack",
      opId: "replay-op",
      replayed: false,
      receipt: { version: 3 },
    });
    expect(await ownerClient.next()).toMatchObject({
      type: "broadcast",
      opId: "replay-op",
      version: 3,
    });
    expect(await memberClient.next()).toMatchObject({
      type: "broadcast",
      opId: "replay-op",
      version: 3,
    });

    ownerClient.send({ type: "operation", operation });
    expect(await ownerClient.next()).toMatchObject({
      type: "ack",
      opId: "replay-op",
      replayed: true,
      receipt: { version: 3, operation },
    });
    await ownerClient.expectNoMessage(
      (message) => message.type === "broadcast",
    );
    await memberClient.expectNoMessage();

    ownerClient.send({
      type: "operation",
      operation: {
        ...operation,
        payload: { id: "node-core", changes: { label: "Twice" } },
      },
    });
    expectError(await ownerClient.next(), "CONFLICT", "replay-op");
    await ownerClient.expectNoMessage(
      (message) => message.type === "broadcast",
    );
    await memberClient.expectNoMessage();
    expect(
      (await readDiagram(owner.cookie, workspace.id, start.id)).document
        .nodes[0]?.label,
    ).toBe("Once");

    ownerClient.send({
      type: "operation",
      operation: {
        opId: "delete-core",
        kind: "node.delete",
        payload: { id: "node-core" },
      },
    });
    expect(await ownerClient.next()).toMatchObject({
      type: "ack",
      opId: "delete-core",
      receipt: { version: 4 },
    });
    expect(await ownerClient.next()).toMatchObject({
      type: "broadcast",
      opId: "delete-core",
      version: 4,
    });
    expect(await memberClient.next()).toMatchObject({
      type: "broadcast",
      opId: "delete-core",
      version: 4,
    });

    ownerClient.send({ type: "operation", operation });
    expect(await ownerClient.next()).toMatchObject({
      type: "ack",
      opId: "replay-op",
      replayed: true,
      receipt: { version: 3, operation },
    });
    await ownerClient.expectNoMessage(
      (message) => message.type === "broadcast",
    );
    await memberClient.expectNoMessage();
    const current = await readDiagram(owner.cookie, workspace.id, start.id);
    expect(current.version).toBe(4);
    expect(current.document.nodes.map((node) => node.id)).toEqual([
      "node-edge",
    ]);
    expect(current.document.edges).toEqual([]);
  });

  test("rejects malformed messages and invalid operations without closing a healthy socket", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerClient = await connect(owner.cookie);
    const memberClient = await connect(member.cookie);
    await joinDiagram(ownerClient, workspace.id, start.id);
    await joinDiagram(memberClient, workspace.id, start.id);

    ownerClient.sendRaw("{not json");
    expectError(await ownerClient.next(), "INVALID_MESSAGE", null);
    ownerClient.send({ type: "unknown" });
    expectError(await ownerClient.next(), "INVALID_MESSAGE", null);
    ownerClient.send({
      type: "join",
      workspaceId: workspace.id,
      diagramId: start.id,
      extra: true,
    });
    expectError(await ownerClient.next(), "INVALID_MESSAGE", null);
    ownerClient.sendRaw(Buffer.from(JSON.stringify({ type: "leave" })));
    expectError(await ownerClient.next(), "INVALID_MESSAGE", null);

    ownerClient.send({
      type: "operation",
      operation: { opId: "bad-kind", kind: "node.explode", payload: {} },
    });
    expectError(await ownerClient.next(), "INVALID_OPERATION", "bad-kind");

    ownerClient.send({
      type: "operation",
      operation: {
        opId: "actor-spoof",
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Spoof" } },
      },
      actorId: member.user.id,
    });
    expectError(await ownerClient.next(), "INVALID_MESSAGE", "actor-spoof");

    ownerClient.send({
      type: "operation",
      operation: {
        opId: "payload-spoof",
        kind: "node.patch",
        payload: {
          id: "node-core",
          changes: { label: "Spoof" },
          workspaceId: workspace.id,
        },
      },
    });
    expectError(await ownerClient.next(), "INVALID_OPERATION", "payload-spoof");

    const unjoined = await connect(owner.cookie);
    unjoined.send({
      type: "operation",
      operation: {
        opId: "before-join",
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Nope" } },
      },
    });
    expectError(await unjoined.next(), "NOT_JOINED", "before-join");
    await joinDiagram(unjoined, workspace.id, start.id);

    await memberClient.expectNoMessage();

    ownerClient.send({
      type: "operation",
      operation: {
        opId: "healthy-edit",
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Healthy" } },
      },
    });
    expect(await ownerClient.next()).toMatchObject({
      type: "ack",
      opId: "healthy-edit",
      replayed: false,
      receipt: { version: 3 },
    });
    expect(await ownerClient.next()).toMatchObject({
      type: "broadcast",
      version: 3,
    });
    expect(await memberClient.next()).toMatchObject({
      type: "broadcast",
      opId: "healthy-edit",
      version: 3,
    });
    const current = await readDiagram(owner.cookie, workspace.id, start.id);
    expect(current.version).toBe(3);
    expect(current.document.nodes[0]?.label).toBe("Healthy");
  });

  test("closes oversized frames at the transport limit without mutating or broadcasting", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerClient = await connect(owner.cookie);
    const memberClient = await connect(member.cookie);
    await joinDiagram(ownerClient, workspace.id, start.id);
    await joinDiagram(memberClient, workspace.id, start.id);

    const oversized = JSON.stringify({
      type: "operation",
      operation: {
        opId: "oversized",
        kind: "node.patch",
        payload: {
          id: "node-core",
          changes: { label: "x".repeat(70_000) },
        },
      },
    });
    expect(Buffer.byteLength(oversized, "utf8")).toBeGreaterThan(64 * 1024);
    ownerClient.sendRaw(oversized);
    const closed = await ownerClient.waitForClose();
    expect(closed.code).toBe(1009);
    await memberClient.expectNoMessage();
    const unchanged = await readDiagram(owner.cookie, workspace.id, start.id);
    expect(unchanged.version).toBe(2);
    expect(unchanged.document).toEqual(start.document);
    await waitFor(() => app.realtimeHub.memberCount(start.id) === 1);

    memberClient.send({
      type: "operation",
      operation: {
        opId: "after-oversized",
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Still healthy" } },
      },
    });
    expect(await memberClient.next()).toMatchObject({
      type: "ack",
      opId: "after-oversized",
      receipt: { version: 3 },
    });
    expect(await memberClient.next()).toMatchObject({
      type: "broadcast",
      version: 3,
    });
  });

  test("returns conflict and failed-write errors without success events and allows retry", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerClient = await connect(owner.cookie);
    const memberClient = await connect(member.cookie);
    await joinDiagram(ownerClient, workspace.id, start.id);
    await joinDiagram(memberClient, workspace.id, start.id);

    ownerClient.send({
      type: "operation",
      operation: {
        opId: "missing-target",
        kind: "node.delete",
        payload: { id: "ghost" },
      },
    });
    expectError(await ownerClient.next(), "CONFLICT", "missing-target");
    await memberClient.expectNoMessage();

    await database.pool.query(
      "ALTER TABLE diagram_operation_receipts ADD CONSTRAINT test_ws_reject_receipt CHECK (false)",
    );
    try {
      ownerClient.send({
        type: "operation",
        operation: {
          opId: "retry-op",
          kind: "node.patch",
          payload: { id: "node-core", changes: { label: "Retry" } },
        },
      });
      expectError(await ownerClient.next(), "INTERNAL_ERROR", "retry-op");
      await ownerClient.expectNoMessage(
        (message) => message.type === "ack" || message.type === "broadcast",
      );
      await memberClient.expectNoMessage();
      const unchanged = await readDiagram(owner.cookie, workspace.id, start.id);
      expect(unchanged.version).toBe(2);
      expect(unchanged.document).toEqual(start.document);
    } finally {
      await database.pool.query(
        "ALTER TABLE diagram_operation_receipts DROP CONSTRAINT test_ws_reject_receipt",
      );
    }

    ownerClient.send({
      type: "operation",
      operation: {
        opId: "retry-op",
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Retry" } },
      },
    });
    expect(await ownerClient.next()).toMatchObject({
      type: "ack",
      opId: "retry-op",
      replayed: false,
      receipt: { version: 3 },
    });
    expect(await ownerClient.next()).toMatchObject({
      type: "broadcast",
      opId: "retry-op",
      version: 3,
    });
    expect(await memberClient.next()).toMatchObject({
      type: "broadcast",
      opId: "retry-op",
      version: 3,
    });
    expect(
      (await readDiagram(owner.cookie, workspace.id, start.id)).document
        .nodes[0]?.label,
    ).toBe("Retry");
  });

  test("rechecks session expiry and revocation on protected operations", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerClient = await connect(owner.cookie);
    const memberClient = await connect(member.cookie);
    await joinDiagram(ownerClient, workspace.id, start.id);
    await joinDiagram(memberClient, workspace.id, start.id);

    const logout = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: unsafeHeaders(owner.cookie),
      payload: {},
    });
    expect(logout.statusCode).toBe(204);
    ownerClient.send({
      type: "operation",
      operation: {
        opId: "after-logout",
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Revoked" } },
      },
    });
    expectError(await ownerClient.next(), "UNAUTHENTICATED", "after-logout");
    expect((await ownerClient.waitForClose()).code).toBe(4401);
    await memberClient.expectNoMessage();
    await waitFor(() => app.realtimeHub.memberCount(start.id) === 1);

    await database.pool.query(
      "UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE user_id = $1",
      [member.user.id],
    );
    memberClient.send({
      type: "operation",
      operation: {
        opId: "after-expiry",
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Expired" } },
      },
    });
    expectError(await memberClient.next(), "UNAUTHENTICATED", "after-expiry");
    expect((await memberClient.waitForClose()).code).toBe(4401);
    await waitFor(() => app.realtimeHub.roomCount() === 0);

    const late = await registerUser("late@example.com", "Late");
    const lateClient = await connect(late.cookie);
    await database.pool.query(
      "UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE user_id = $1",
      [late.user.id],
    );
    lateClient.send({
      type: "join",
      workspaceId: workspace.id,
      diagramId: start.id,
    });
    expectError(await lateClient.next(), "UNAUTHENTICATED", null);
    expect((await lateClient.waitForClose()).code).toBe(4401);
    await lateClient.expectNoMessage((message) => message.type === "snapshot");

    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: unsafeHeaders(),
      payload: { email: owner.user.email, password: PASSWORD },
    });
    expect(login.statusCode).toBe(200);
    const freshOwnerCookie = readSessionCookie(login);
    if (!freshOwnerCookie) {
      throw new Error("Expected a fresh owner session cookie");
    }
    const unchanged = await readDiagram(
      freshOwnerCookie,
      workspace.id,
      start.id,
    );
    expect(unchanged.version).toBe(2);
    expect(unchanged.document).toEqual(start.document);
  });

  test("snapshot-to-live transition does not miss or reorder a commit during join", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerClient = await connect(owner.cookie);
    await joinDiagram(ownerClient, workspace.id, start.id);

    const lockClient = await database.pool.connect();
    try {
      await lockClient.query("BEGIN");
      await lockClient.query(
        "SELECT id FROM diagrams WHERE id = $1 FOR UPDATE",
        [start.id],
      );
      ownerClient.send({
        type: "operation",
        operation: {
          opId: "during-join",
          kind: "node.patch",
          payload: { id: "node-core", changes: { label: "During join" } },
        },
      });
      await delay(100);
      await ownerClient.expectNoMessage(
        (message) => message.type === "ack" || message.type === "broadcast",
        50,
      );

      const memberClient = await connect(member.cookie);
      memberClient.send({
        type: "join",
        workspaceId: workspace.id,
        diagramId: start.id,
      });
      await delay(100);
      await memberClient.expectNoMessage(
        (message) => message.type === "snapshot",
        50,
      );

      await lockClient.query("COMMIT");
      expect(await ownerClient.next()).toMatchObject({
        type: "ack",
        opId: "during-join",
        replayed: false,
        receipt: { version: 3 },
      });
      expect(await ownerClient.next()).toMatchObject({
        type: "broadcast",
        opId: "during-join",
        version: 3,
      });
      const memberFirst = await memberClient.next();
      expect(memberFirst).toMatchObject({
        type: "snapshot",
        workspaceId: workspace.id,
        diagramId: start.id,
        version: 3,
      });
      expect(
        (memberFirst as RealtimeSnapshotMessage).document.nodes[0]?.label,
      ).toBe("During join");
      await memberClient.expectNoMessage(
        (message) => message.type === "broadcast",
        100,
      );

      ownerClient.send({
        type: "operation",
        operation: {
          opId: "after-join",
          kind: "node.patch",
          payload: { id: "node-core", changes: { label: "After join" } },
        },
      });
      expect(await ownerClient.next()).toMatchObject({
        type: "ack",
        opId: "after-join",
        receipt: { version: 4 },
      });
      expect(await ownerClient.next()).toMatchObject({
        type: "broadcast",
        version: 4,
      });
      expect(await memberClient.next()).toMatchObject({
        type: "broadcast",
        opId: "after-join",
        version: 4,
      });
    } finally {
      await lockClient.query("ROLLBACK").catch(() => undefined);
      lockClient.release();
    }
  });

  test("HTTP PUT while a room is active creates a version gap exposed on the wire", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerClient = await connect(owner.cookie);
    const memberClient = await connect(member.cookie);
    await joinDiagram(ownerClient, workspace.id, start.id);
    await joinDiagram(memberClient, workspace.id, start.id);

    ownerClient.send({
      type: "operation",
      operation: {
        opId: "socket-1",
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Socket edit" } },
      },
    });
    expect(await ownerClient.next()).toMatchObject({
      type: "ack",
      opId: "socket-1",
      receipt: { version: 3 },
    });
    expect(await ownerClient.next()).toMatchObject({
      type: "broadcast",
      version: 3,
    });
    expect(await memberClient.next()).toMatchObject({
      type: "broadcast",
      version: 3,
    });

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
    await ownerClient.expectNoMessage();
    await memberClient.expectNoMessage();

    memberClient.send({
      type: "operation",
      operation: {
        opId: "socket-2",
        kind: "node.move",
        payload: { id: "node-core", position: { x: 1, y: 2 } },
      },
    });
    expect(await memberClient.next()).toMatchObject({
      type: "ack",
      opId: "socket-2",
      receipt: { version: 5 },
    });
    expect(await memberClient.next()).toMatchObject({
      type: "broadcast",
      version: 5,
    });
    expect(await ownerClient.next()).toMatchObject({
      type: "broadcast",
      version: 5,
    });

    const final = await readDiagram(owner.cookie, workspace.id, start.id);
    expect(final.version).toBe(5);
    expect(final.document.nodes[0]?.position).toEqual({ x: 1, y: 2 });
    expect(final.document.nodes[1]?.label).toBe("HTTP edit");

    const resynced = await joinDiagram(memberClient, workspace.id, start.id);
    expect(resynced).toMatchObject({ type: "snapshot", version: 5 });
    expect(resynced.document).toEqual(final.document);
  });

  test("denies operations after membership revocation and stops room delivery", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerClient = await connect(owner.cookie);
    const memberClient = await connect(member.cookie);
    await joinDiagram(ownerClient, workspace.id, start.id);
    await joinDiagram(memberClient, workspace.id, start.id);

    await database.pool.query(
      "DELETE FROM workspace_memberships WHERE workspace_id = $1 AND user_id = $2",
      [workspace.id, member.user.id],
    );
    memberClient.send({
      type: "operation",
      operation: {
        opId: "revoked-member",
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Revoked" } },
      },
    });
    expectError(await memberClient.next(), "NOT_FOUND", "revoked-member");
    await waitFor(() => app.realtimeHub.memberCount(start.id) === 1);

    ownerClient.send({
      type: "operation",
      operation: {
        opId: "owner-after-revoke",
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Owner only" } },
      },
    });
    expect(await ownerClient.next()).toMatchObject({
      type: "ack",
      opId: "owner-after-revoke",
      receipt: { version: 3 },
    });
    expect(await ownerClient.next()).toMatchObject({
      type: "broadcast",
      version: 3,
    });
    await memberClient.expectNoMessage();

    memberClient.send({
      type: "join",
      workspaceId: workspace.id,
      diagramId: start.id,
    });
    expectError(await memberClient.next(), "NOT_FOUND", null);
    const current = await readDiagram(owner.cookie, workspace.id, start.id);
    expect(current.version).toBe(3);
    expect(current.document.nodes[0]?.label).toBe("Owner only");
  });
});

async function roster(client: TestClient) {
  const message = await client.next(
    (candidate) => candidate.type === "participants",
  );
  if (message.type !== "participants") {
    throw new Error("Expected participants");
  }
  return message;
}

const cursorSample = {
  type: "presence",
  cursor: { x: 124, y: -35 },
  nodeIds: ["node-core", "missing"],
  edgeIds: ["link-1"],
};

describe("diagram presence over authenticated WebSockets", () => {
  test("publishes current diagram-scoped state and never writes presence to the graph or receipts", async () => {
    const { owner, member, outsider, workspace, start } = await fixture();
    const other = await createDiagram(
      owner.cookie,
      workspace.id,
      "Separate topology",
    );
    const ownerClient = await connect(owner.cookie);
    const memberClient = await connect(member.cookie);
    const outsideClient = await connect(outsider.cookie);
    const otherClient = await connect(owner.cookie);
    await joinDiagram(ownerClient, workspace.id, start.id);
    const initial = await roster(ownerClient);
    expect(initial).toEqual({
      type: "participants",
      diagramId: start.id,
      selfConnectionId: initial.selfConnectionId,
      participants: [
        {
          connectionId: initial.selfConnectionId,
          userId: owner.user.id,
          displayName: "Owner",
          cursor: null,
          nodeIds: [],
          edgeIds: [],
        },
      ],
    });
    await joinDiagram(otherClient, workspace.id, other.id);
    await roster(otherClient);

    outsideClient.send({
      type: "join",
      workspaceId: workspace.id,
      diagramId: start.id,
    });
    expectError(await outsideClient.next(), "NOT_FOUND", null);
    outsideClient.send(cursorSample);
    expectError(await outsideClient.next(), "NOT_JOINED", null);

    ownerClient.send(cursorSample);
    const current = await ownerClient.next(
      (message) => message.type === "participant",
    );
    expect(current).toMatchObject({
      participant: {
        cursor: cursorSample.cursor,
        nodeIds: ["node-core"],
        edgeIds: ["link-1"],
      },
    });
    await joinDiagram(memberClient, workspace.id, start.id);
    const memberRoster = await roster(memberClient);
    expect(memberRoster.participants).toEqual([
      {
        ...initial.participants[0],
        cursor: cursorSample.cursor,
        nodeIds: ["node-core"],
        edgeIds: ["link-1"],
      },
      {
        connectionId: memberRoster.selfConnectionId,
        userId: member.user.id,
        displayName: "Member",
        cursor: null,
        nodeIds: [],
        edgeIds: [],
      },
    ]);
    expect(await ownerClient.next(isPresence)).toMatchObject({
      type: "participant",
      participant: { userId: member.user.id },
    });
    await Promise.all([
      otherClient.expectNoMessage(isPresence),
      outsideClient.expectNoMessage(isPresence),
    ]);
    expect(await readDiagram(owner.cookie, workspace.id, start.id)).toEqual(
      start,
    );
    const { rows } = await database.pool.query(
      "SELECT count(*)::integer AS count FROM diagram_operation_receipts WHERE diagram_id = $1",
      [start.id],
    );
    expect(rows).toEqual([{ count: 0 }]);
  });

  test("cleans up individual tabs on leave and close and rebuilds empty markers on rejoin", async () => {
    const { owner, member, workspace, start } = await fixture();
    const observer = await connect(member.cookie);
    const first = await connect(owner.cookie);
    const second = await connect(owner.cookie);
    await joinDiagram(observer, workspace.id, start.id);
    await roster(observer);
    await joinDiagram(first, workspace.id, start.id);
    const firstId = (await roster(first)).selfConnectionId;
    await joinDiagram(second, workspace.id, start.id);
    const secondRoster = await roster(second);
    expect(
      secondRoster.participants.filter(
        (entry) => entry.userId === owner.user.id,
      ),
    ).toHaveLength(2);

    first.send(cursorSample);
    expect(
      await observer.next(
        (message) =>
          message.type === "participant" && message.participant.cursor !== null,
      ),
    ).toMatchObject({ participant: { connectionId: firstId } });
    first.send({ type: "leave" });
    expect(
      await observer.next((message) => message.type === "participant-left"),
    ).toMatchObject({ connectionId: firstId });
    expect(app.realtimeHub.memberCount(start.id)).toBe(2);

    await joinDiagram(first, workspace.id, start.id);
    const rejoined = await roster(first);
    expect(rejoined.selfConnectionId).not.toBe(firstId);
    expect(
      rejoined.participants.find(
        (entry) => entry.connectionId === rejoined.selfConnectionId,
      ),
    ).toMatchObject({ cursor: null, nodeIds: [], edgeIds: [] });
    second.terminate();
    expect(
      await observer.next((message) => message.type === "participant-left"),
    ).toMatchObject({ connectionId: secondRoster.selfConnectionId });
    expect(app.realtimeHub.memberCount(start.id)).toBe(2);
  });

  test("rejects forged identity, malformed coordinates and invalid selections and limits bursts", async () => {
    const { owner, workspace, start } = await fixture();
    const client = await connect(owner.cookie);
    await joinDiagram(client, workspace.id, start.id);
    await roster(client);
    for (const payload of [
      { userId: owner.user.id },
      { cursor: { x: 1_000_001, y: 0 } },
      { cursor: { x: "1", y: 0 } },
      { cursor: { x: 1, y: 0, z: 1 } },
      { nodeIds: ["node-core", "node-core"] },
      { edgeIds: [123] },
      { nodeIds: ["x".repeat(129)] },
      { nodeIds: Array.from({ length: 501 }, (_, index) => `n${index}`) },
    ]) {
      client.send({ ...cursorSample, ...payload });
      expectError(await client.next(), "INVALID_MESSAGE", null);
    }
    client.send(cursorSample);
    client.send({ ...cursorSample, cursor: { x: 100, y: 100 } });
    expect(await client.next(isPresence)).toMatchObject({
      participant: { cursor: cursorSample.cursor },
    });
    await client.expectNoMessage(isPresence);
    client.send({ ...cursorSample, cursor: null, nodeIds: [], edgeIds: [] });
    expect(await client.next(isPresence)).toMatchObject({
      participant: { cursor: null, nodeIds: [], edgeIds: [] },
    });
  });

  test("prunes removed nodes and incident edges and denies presence after access revocation", async () => {
    const { owner, member, workspace, start } = await fixture();
    const ownerClient = await connect(owner.cookie);
    const memberClient = await connect(member.cookie);
    await joinDiagram(ownerClient, workspace.id, start.id);
    await roster(ownerClient);
    await joinDiagram(memberClient, workspace.id, start.id);
    const { selfConnectionId } = await roster(memberClient);
    memberClient.send(cursorSample);
    await ownerClient.next(
      (message) =>
        message.type === "participant" &&
        message.participant.nodeIds.length > 0,
    );

    ownerClient.send({
      type: "operation",
      operation: {
        opId: "remove-selected",
        kind: "node.delete",
        payload: { id: "node-core" },
      },
    });
    expect(await ownerClient.next()).toMatchObject({ type: "ack" });
    expect(
      await ownerClient.next(
        (message) =>
          message.type === "participant" &&
          message.participant.connectionId === selfConnectionId &&
          message.participant.cursor !== null,
      ),
    ).toMatchObject({ participant: { nodeIds: [], edgeIds: [] } });

    await database.pool.query(
      "DELETE FROM workspace_memberships WHERE workspace_id = $1 AND user_id = $2",
      [workspace.id, member.user.id],
    );
    // Allow the next sample through the minimum interval even on a fast database.
    await delay(45);
    memberClient.send({ ...cursorSample, cursor: null });
    expect(await memberClient.next()).toMatchObject({ type: "broadcast" });
    expectError(await memberClient.next(), "NOT_FOUND", null);
    expect(
      await ownerClient.next((message) => message.type === "participant-left"),
    ).toMatchObject({ connectionId: selfConnectionId });
  });

  test("removes a silent socket that stops answering WebSocket pings", async () => {
    const { owner, member, workspace, start } = await fixture();
    const observer = await connect(owner.cookie);
    const silent = await connect(member.cookie, TEST_ORIGIN, false);
    await joinDiagram(observer, workspace.id, start.id);
    await roster(observer);
    await joinDiagram(silent, workspace.id, start.id);
    const { selfConnectionId } = await roster(silent);
    silent.send(cursorSample);
    await observer.next(
      (message) =>
        message.type === "participant" && message.participant.cursor !== null,
    );
    expect(
      await observer.next(
        (message) => message.type === "participant-left",
        32_000,
      ),
    ).toMatchObject({ connectionId: selfConnectionId });
    expect(app.realtimeHub.memberCount(start.id)).toBe(1);
  }, 35_000);
});
