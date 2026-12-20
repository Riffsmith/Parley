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
  CommentThread,
  DiagramDecision,
  DiagramDetail,
  DiagramDocument,
  DiagramRevisionDetail,
  RealtimeErrorMessage,
  RealtimeServerMessage,
  ThreadReply,
  WorkspaceMember,
  WorkspaceSummary,
} from "@parley/shared";
import { createApp } from "../src/app.ts";
import { SESSION_COOKIE_NAME } from "../src/auth/cookies.ts";
import type { DatabaseHandle } from "../src/db/client.ts";
import { applyDiagramOperation } from "../src/diagrams/service.ts";
import {
  LiveDiagramEditor,
  type LiveEditorSnapshot,
} from "../../web/src/diagrams/liveEditor.ts";
import { nodePropertyIntent } from "../../web/src/diagrams/intents.ts";
import type { RealtimeTransportFactory } from "../../web/src/realtime/index.ts";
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
const openEditors: LiveDiagramEditor[] = [];
const openSockets: RawSocket[] = [];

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

async function waitForWaitingLock(minimum = 1): Promise<void> {
  const started = Date.now();
  for (;;) {
    const result = await database.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM pg_stat_activity
       WHERE datname = current_database()
         AND pid <> pg_backend_pid()
         AND wait_event_type = 'Lock'`,
    );
    if (Number(result.rows[0]?.count ?? "0") >= minimum) {
      return;
    }
    if (Date.now() - started > 4000) {
      throw new Error(`Timed out waiting for ${minimum} lock waiters`);
    }
    await delay(10);
  }
}

class RawSocket {
  readonly socket: WebSocket;
  private messages: RealtimeServerMessage[] = [];
  private waiters: Array<{
    predicate: (message: RealtimeServerMessage) => boolean;
    resolve: (message: RealtimeServerMessage) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];
  private closeInfo: { code: number; reason: string } | null = null;

  constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on("message", (data, isBinary) => {
      if (isBinary) {
        return;
      }
      let parsed: RealtimeServerMessage;
      try {
        parsed = JSON.parse(
          Buffer.isBuffer(data) ? data.toString("utf8") : String(data),
        ) as RealtimeServerMessage;
      } catch {
        return;
      }
      this.messages.push(parsed);
      this.flush();
    });
    socket.on("close", (code, reason) => {
      this.closeInfo = { code, reason: reason.toString() };
      for (const waiter of this.waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error(`Socket closed (${code})`));
      }
    });
  }

  private flush(): void {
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

  send(message: unknown): void {
    this.socket.send(JSON.stringify(message));
  }

  next(
    predicate: (message: RealtimeServerMessage) => boolean,
    timeoutMs = 3000,
  ): Promise<RealtimeServerMessage> {
    const index = this.messages.findIndex(predicate);
    if (index >= 0) {
      return Promise.resolve(this.messages.splice(index, 1)[0]!);
    }
    if (this.closeInfo) {
      return Promise.reject(
        new Error(`Socket closed (${this.closeInfo.code})`),
      );
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        predicate,
        resolve,
        reject,
        timer: setTimeout(() => {
          const waiterIndex = this.waiters.indexOf(waiter);
          if (waiterIndex >= 0) {
            this.waiters.splice(waiterIndex, 1);
          }
          reject(new Error("Timed out waiting for message"));
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  async waitForClose(
    timeoutMs = 3000,
  ): Promise<{ code: number; reason: string }> {
    if (this.closeInfo) {
      return this.closeInfo;
    }
    const started = Date.now();
    for (;;) {
      if (this.closeInfo) {
        return this.closeInfo;
      }
      if (Date.now() - started > timeoutMs) {
        throw new Error("Timed out waiting for close");
      }
      await delay(10);
    }
  }

  terminate(): void {
    if (this.socket.readyState !== WebSocket.CLOSED) {
      this.socket.terminate();
    }
  }
}

async function connectSocket(cookie: string): Promise<RawSocket> {
  const socket = new WebSocket(wsUrl, {
    headers: {
      origin: TEST_ORIGIN,
      cookie: `${SESSION_COOKIE_NAME}=${cookie}`,
    },
  });
  const client = new RawSocket(socket);
  openSockets.push(client);
  await new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", reject);
  });
  return client;
}

async function joinSocket(
  client: RawSocket,
  workspaceId: string,
  diagramId: string,
): Promise<void> {
  client.send({ type: "join", workspaceId, diagramId });
  const message = await client.next(
    (candidate) => candidate.type === "snapshot" || candidate.type === "error",
  );
  if (message.type !== "snapshot") {
    throw new Error(`Join failed: ${JSON.stringify(message)}`);
  }
  await client.next((candidate) => candidate.type === "participants");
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
});

afterEach(async () => {
  for (const editor of openEditors.splice(0)) {
    editor.stop();
  }
  for (const socket of openSockets.splice(0)) {
    socket.terminate();
  }
  await app.close();
});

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

function removeMember(
  cookie: string | undefined,
  workspaceId: string,
  userId: string,
  headers: Record<string, string> = unsafeHeaders(cookie),
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "DELETE",
    url: `/api/workspaces/${workspaceId}/members/${userId}`,
    headers,
    payload: {},
  });
}

function savedDocument(
  version: number,
  label = "Core router",
): DiagramDocument {
  return {
    schemaVersion: 1,
    version,
    nodes: [
      {
        id: "node-router",
        type: "router",
        position: { x: 10, y: 20 },
        label,
      },
    ],
    edges: [],
  };
}

async function saveDocument(
  cookie: string,
  workspaceId: string,
  diagramId: string,
  document: DiagramDocument,
): Promise<DiagramDetail> {
  const response = await app.inject({
    method: "PUT",
    url: `/api/workspaces/${workspaceId}/diagrams/${diagramId}`,
    headers: unsafeHeaders(cookie),
    payload: { document },
  });
  expect(response.statusCode).toBe(200);
  return (response.json() as { diagram: DiagramDetail }).diagram;
}

async function getJson<T>(
  cookie: string,
  url: string,
  expectedStatus: number,
): Promise<T> {
  const response = await app.inject({
    method: "GET",
    url,
    headers: cookieHeader(cookie),
  });
  expect(response.statusCode).toBe(expectedStatus);
  return response.json<T>();
}

function rawTransportFactory(cookie: string): RealtimeTransportFactory {
  return (handlers) => {
    const socket = new WebSocket(wsUrl, {
      headers: {
        origin: TEST_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${cookie}`,
      },
    });
    socket.on("open", () => handlers.onOpen());
    socket.on("message", (data, isBinary) => {
      handlers.onMessage(
        isBinary
          ? data
          : Buffer.isBuffer(data)
            ? data.toString("utf8")
            : String(data),
      );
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

function createEditor(
  userId: string,
  cookie: string,
  workspaceId: string,
  diagramId: string,
  onTransport?: () => void,
  onTimerSet?: () => void,
): LiveDiagramEditor {
  const editor = new LiveDiagramEditor({
    workspaceId,
    diagramId,
    userId,
    transportFactory: (handlers) => {
      onTransport?.();
      return rawTransportFactory(cookie)(handlers);
    },
    getActiveUserId: () => userId,
    reconnect: {
      policy: {
        maxAttempts: 4,
        baseDelayMs: 10,
        maxDelayMs: 20,
        jitterRatio: 0,
      },
      random: () => 1,
      timers: {
        set: (callback, delayMs) => {
          onTimerSet?.();
          return setTimeout(callback, delayMs);
        },
        clear: (handle) => clearTimeout(handle as NodeJS.Timeout),
      },
    },
  });
  openEditors.push(editor);
  return editor;
}

async function waitForEditorReady(
  editor: LiveDiagramEditor,
  minimumVersion: number,
): Promise<LiveEditorSnapshot> {
  return waitFor(() => {
    const snapshot = editor.getSnapshot();
    if (snapshot.clientStatus !== "ready") {
      return null;
    }
    if ((snapshot.confirmedVersion ?? 0) < minimumVersion) {
      return null;
    }
    return snapshot;
  });
}

async function waitForEditorUnavailable(
  editor: LiveDiagramEditor,
  reason: "access-revoked" | "diagram-deleted",
): Promise<LiveEditorSnapshot> {
  return waitFor(() => {
    const snapshot = editor.getSnapshot();
    return snapshot.clientStatus === "unavailable" &&
      snapshot.unavailableReason === reason
      ? snapshot
      : null;
  });
}

async function membershipCounts() {
  const result = await database.pool.query<{
    memberships: string;
    users: string;
    sessions: string;
    diagrams: string;
    threads: string;
    replies: string;
    revisions: string;
    decisions: string;
    receipts: string;
  }>(
    `SELECT
      (SELECT count(*) FROM workspace_memberships)::text AS memberships,
      (SELECT count(*) FROM users)::text AS users,
      (SELECT count(*) FROM sessions)::text AS sessions,
      (SELECT count(*) FROM diagrams)::text AS diagrams,
      (SELECT count(*) FROM diagram_threads)::text AS threads,
      (SELECT count(*) FROM diagram_thread_replies)::text AS replies,
      (SELECT count(*) FROM diagram_revisions)::text AS revisions,
      (SELECT count(*) FROM diagram_decisions)::text AS decisions,
      (SELECT count(*) FROM diagram_operation_receipts)::text AS receipts`,
  );
  const row = result.rows[0]!;
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, Number(value)]),
  ) as Record<keyof typeof row, number>;
}

async function populateMemberContributions(
  ownerCookie: string,
  memberCookie: string,
  memberId: string,
  ownerId: string,
  workspaceId: string,
  diagramId: string,
) {
  await saveDocument(ownerCookie, workspaceId, diagramId, savedDocument(1));
  const threadResponse = await app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/diagrams/${diagramId}/threads`,
    headers: unsafeHeaders(memberCookie),
    payload: {
      anchorKind: "node",
      anchorId: "node-router",
      body: "Member discussion",
    },
  });
  expect(threadResponse.statusCode).toBe(201);
  const thread = threadResponse.json<{ thread: CommentThread }>().thread;
  const replyResponse = await app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/diagrams/${diagramId}/threads/${thread.id}/replies`,
    headers: unsafeHeaders(memberCookie),
    payload: { body: "Member reply" },
  });
  expect(replyResponse.statusCode).toBe(201);
  const reply = replyResponse.json<{ reply: ThreadReply }>().reply;
  const revisionResponse = await app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/diagrams/${diagramId}/revisions`,
    headers: unsafeHeaders(memberCookie),
    payload: { name: "Member snapshot" },
  });
  expect(revisionResponse.statusCode).toBe(201);
  const revision = revisionResponse.json<{ revision: DiagramRevisionDetail }>()
    .revision;
  const decisionResponse = await app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/diagrams/${diagramId}/decisions`,
    headers: unsafeHeaders(memberCookie),
    payload: {
      title: "Member decision",
      explanation: "Decision linked to the member snapshot.",
      revisionId: revision.id,
    },
  });
  expect(decisionResponse.statusCode).toBe(201);
  const decision = decisionResponse.json<{ decision: DiagramDecision }>()
    .decision;
  const outcome = await applyDiagramOperation(
    database.db,
    { diagramId, workspaceId, actorId: memberId },
    {
      opId: "member-seed-operation",
      kind: "node.patch",
      payload: { id: "node-router", changes: { label: "Member edit kept" } },
    },
  );
  expect(outcome.replayed).toBe(false);
  // Keep ownerId in the fixture so callers can assert owner attribution stays.
  void ownerId;
  return { thread, reply, revision, decision };
}

describe("workspace member removal", () => {
  test("owner removes a member, preserves contributions and other workspaces, revokes HTTP access and allows re-adding", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const otherOwner = await registerUser("other@example.com", "Other Owner");
    const workspace = await createWorkspace(owner.cookie, "Core Network");
    expect(
      (await addMember(owner.cookie, workspace.id, member.user.email))
        .statusCode,
    ).toBe(201);
    const diagram = await createDiagram(owner.cookie, workspace.id, "Topology");
    const contributions = await populateMemberContributions(
      owner.cookie,
      member.cookie,
      member.user.id,
      owner.user.id,
      workspace.id,
      diagram.id,
    );
    const otherWorkspace = await createWorkspace(
      otherOwner.cookie,
      "Other Network",
    );
    expect(
      (await addMember(otherOwner.cookie, otherWorkspace.id, member.user.email))
        .statusCode,
    ).toBe(201);
    const otherDiagram = await createDiagram(
      otherOwner.cookie,
      otherWorkspace.id,
      "Preserved",
    );
    await saveDocument(
      otherOwner.cookie,
      otherWorkspace.id,
      otherDiagram.id,
      savedDocument(1, "Other diagram"),
    );

    const before = await membershipCounts();
    const response = await removeMember(
      owner.cookie,
      workspace.id,
      member.user.id,
    );
    expect(response.statusCode).toBe(204);
    expect(response.body).toBe("");
    const after = await membershipCounts();
    expect(after).toEqual({
      ...before,
      memberships: before.memberships - 1,
    });

    // Only the membership row disappeared. Accounts, sessions, workspace,
    // diagram and every contribution with attribution stay.
    const memberList = await getJson<{ workspaces: WorkspaceSummary[] }>(
      member.cookie,
      "/api/workspaces",
      200,
    );
    expect(memberList.workspaces.map((item) => item.id)).toEqual([
      otherWorkspace.id,
    ]);
    const session = await app.inject({
      method: "GET",
      url: "/api/auth/session",
      headers: cookieHeader(member.cookie),
    });
    expect(session.statusCode).toBe(200);
    expect((session.json() as { user: AuthUser }).user.id).toBe(member.user.id);

    const notFoundWorkspace = {
      error: { code: "NOT_FOUND", message: "Workspace not found." },
    };
    for (const url of [
      `/api/workspaces/${workspace.id}`,
      `/api/workspaces/${workspace.id}/members`,
      `/api/workspaces/${workspace.id}/diagrams`,
    ]) {
      const attempt = await app.inject({
        method: "GET",
        url,
        headers: cookieHeader(member.cookie),
      });
      expect(attempt.statusCode).toBe(404);
      expect(attempt.json()).toEqual(notFoundWorkspace);
    }
    const notFoundDiagram = {
      error: { code: "NOT_FOUND", message: "Diagram not found." },
    };
    for (const url of [
      `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`,
      `/api/diagrams/${diagram.id}`,
    ]) {
      const attempt = await app.inject({
        method: "GET",
        url,
        headers: cookieHeader(member.cookie),
      });
      expect(attempt.statusCode).toBe(404);
      expect(attempt.json()).toEqual(notFoundDiagram);
    }
    const saveAttempt = await app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`,
      headers: unsafeHeaders(member.cookie),
      payload: { document: savedDocument(4, "Revoked edit") },
    });
    expect(saveAttempt.statusCode).toBe(404);
    expect(saveAttempt.json()).toEqual(notFoundDiagram);
    for (const [method, url, payload] of [
      [
        "GET",
        `/api/workspaces/${workspace.id}/diagrams/${diagram.id}/threads`,
        undefined,
      ],
      [
        "POST",
        `/api/workspaces/${workspace.id}/diagrams/${diagram.id}/threads`,
        {
          anchorKind: "node",
          anchorId: "node-router",
          body: "Denied",
        },
      ],
      [
        "GET",
        `/api/workspaces/${workspace.id}/diagrams/${diagram.id}/revisions`,
        undefined,
      ],
      [
        "POST",
        `/api/workspaces/${workspace.id}/diagrams/${diagram.id}/revisions`,
        { name: "Denied" },
      ],
      [
        "GET",
        `/api/workspaces/${workspace.id}/diagrams/${diagram.id}/decisions`,
        undefined,
      ],
      [
        "POST",
        `/api/workspaces/${workspace.id}/diagrams/${diagram.id}/decisions`,
        { title: "Denied", explanation: "Denied" },
      ],
    ] as const) {
      const attempt = await app.inject({
        method,
        url,
        headers: unsafeHeaders(member.cookie),
        ...(payload === undefined ? {} : { payload }),
      });
      expect(attempt.statusCode).toBe(404);
      expect(attempt.json()).toEqual(notFoundDiagram);
    }

    // Owner sees the workspace, only the owner membership, and all member
    // contributions with the removed member's attribution.
    const ownerMembers = await getJson<{ members: WorkspaceMember[] }>(
      owner.cookie,
      `/api/workspaces/${workspace.id}/members`,
      200,
    );
    expect(ownerMembers.members.map((item) => item.userId)).toEqual([
      owner.user.id,
    ]);
    const threads = await getJson<{ threads: CommentThread[] }>(
      owner.cookie,
      `/api/workspaces/${workspace.id}/diagrams/${diagram.id}/threads`,
      200,
    );
    expect(threads.threads[0]).toMatchObject({
      id: contributions.thread.id,
      author: { id: member.user.id, displayName: "Member" },
      body: "Member discussion",
      replies: [
        {
          id: contributions.reply.id,
          author: { id: member.user.id, displayName: "Member" },
        },
      ],
    });
    const revisions = await getJson<{
      revisions: Array<{ id: string; author: { id: string } }>;
    }>(
      owner.cookie,
      `/api/workspaces/${workspace.id}/diagrams/${diagram.id}/revisions`,
      200,
    );
    expect(revisions.revisions[0]).toMatchObject({
      id: contributions.revision.id,
      author: { id: member.user.id },
    });
    const decisions = await getJson<{
      decisions: Array<{
        id: string;
        author: { id: string };
        revision: { id: string } | null;
      }>;
    }>(
      owner.cookie,
      `/api/workspaces/${workspace.id}/diagrams/${diagram.id}/decisions`,
      200,
    );
    expect(decisions.decisions[0]).toMatchObject({
      id: contributions.decision.id,
      author: { id: member.user.id },
      revision: { id: contributions.revision.id },
    });
    const ownerDiagram = await getJson<{ diagram: DiagramDetail }>(
      owner.cookie,
      `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`,
      200,
    );
    expect(ownerDiagram.diagram.document.nodes[0]?.label).toBe(
      "Member edit kept",
    );

    // Another workspace keeps the removed member's access and data.
    const otherDetail = await getJson<{ workspace: WorkspaceSummary }>(
      member.cookie,
      `/api/workspaces/${otherWorkspace.id}`,
      200,
    );
    expect(otherDetail.workspace.role).toBe("member");
    const otherDiagrams = await getJson<{ diagrams: DiagramDetail[] }>(
      member.cookie,
      `/api/workspaces/${otherWorkspace.id}/diagrams`,
      200,
    );
    expect(otherDiagrams.diagrams.map((item) => item.id)).toEqual([
      otherDiagram.id,
    ]);
    const otherThread = await app.inject({
      method: "POST",
      url: `/api/workspaces/${otherWorkspace.id}/diagrams/${otherDiagram.id}/threads`,
      headers: unsafeHeaders(member.cookie),
      payload: {
        anchorKind: "node",
        anchorId: "node-router",
        body: "Still able to contribute",
      },
    });
    expect(otherThread.statusCode).toBe(201);

    // Repeated removal and an unrelated target use the same non-disclosing
    // Member-not-found response; other-workspace membership is untouched.
    for (const targetId of [member.user.id, UNKNOWN_UUID, otherOwner.user.id]) {
      const repeat = await removeMember(owner.cookie, workspace.id, targetId);
      expect(repeat.statusCode).toBe(404);
      expect(repeat.json()).toEqual({
        error: { code: "NOT_FOUND", message: "Member not found." },
      });
    }
    const otherMembers = await getJson<{ members: WorkspaceMember[] }>(
      otherOwner.cookie,
      `/api/workspaces/${otherWorkspace.id}/members`,
      200,
    );
    expect(otherMembers.members.map((item) => item.userId)).toEqual([
      otherOwner.user.id,
      member.user.id,
    ]);

    // The existing owner add flow re-adds the removed member. They can open
    // the workspace and diagram again with a fresh socket.
    const readd = await addMember(
      owner.cookie,
      workspace.id,
      member.user.email,
    );
    expect(readd.statusCode).toBe(201);
    const reopened = await getJson<{ workspace: WorkspaceSummary }>(
      member.cookie,
      `/api/workspaces/${workspace.id}`,
      200,
    );
    expect(reopened.workspace.id).toBe(workspace.id);
    const freshSocket = await connectSocket(member.cookie);
    freshSocket.send({
      type: "join",
      workspaceId: workspace.id,
      diagramId: diagram.id,
    });
    const freshSnapshot = await freshSocket.next(
      (message) => message.type === "snapshot",
    );
    expect(freshSnapshot).toMatchObject({
      type: "snapshot",
      workspaceId: workspace.id,
      diagramId: diagram.id,
    });
    const snapshotDocument = (
      freshSnapshot as Extract<typeof freshSnapshot, { type: "snapshot" }>
    ).document;
    expect(snapshotDocument.nodes[0]?.label).toBe("Member edit kept");
  });

  test("enforces owner-only authorization, owner protection, target scoping, validation and repeat responses", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const secondMember = await registerUser("second@example.com", "Second");
    const outsider = await registerUser("outsider@example.com", "Outsider");
    const otherOwner = await registerUser("other@example.com", "Other Owner");
    const workspace = await createWorkspace(owner.cookie, "Core Network");
    await addMember(owner.cookie, workspace.id, member.user.email);
    await addMember(owner.cookie, workspace.id, secondMember.user.email);
    const otherWorkspace = await createWorkspace(
      otherOwner.cookie,
      "Other Network",
    );

    const memberAttempt = await removeMember(
      member.cookie,
      workspace.id,
      secondMember.user.id,
    );
    expect(memberAttempt.statusCode).toBe(403);
    expect(memberAttempt.json()).toEqual({
      error: {
        code: "FORBIDDEN",
        message: "Only the workspace owner can perform this action.",
      },
    });
    const memberOnOwner = await removeMember(
      member.cookie,
      workspace.id,
      owner.user.id,
    );
    expect(memberOnOwner.statusCode).toBe(403);
    expect(memberOnOwner.json()).toEqual({
      error: {
        code: "FORBIDDEN",
        message: "Only the workspace owner can perform this action.",
      },
    });

    const ownerSelf = await removeMember(
      owner.cookie,
      workspace.id,
      owner.user.id,
    );
    expect(ownerSelf.statusCode).toBe(403);
    expect(ownerSelf.json()).toEqual({
      error: {
        code: "FORBIDDEN",
        message: "The workspace owner cannot be removed.",
      },
    });

    const memberNotFound = {
      error: { code: "NOT_FOUND", message: "Member not found." },
    };
    for (const targetId of [
      outsider.user.id,
      otherOwner.user.id,
      UNKNOWN_UUID,
    ]) {
      const attempt = await removeMember(owner.cookie, workspace.id, targetId);
      expect(attempt.statusCode).toBe(404);
      expect(attempt.json()).toEqual(memberNotFound);
    }

    const workspaceNotFound = {
      error: { code: "NOT_FOUND", message: "Workspace not found." },
    };
    for (const [cookie, workspaceId] of [
      [outsider.cookie, workspace.id],
      [owner.cookie, UNKNOWN_UUID],
      [otherOwner.cookie, workspace.id],
    ] as const) {
      const attempt = await removeMember(cookie, workspaceId, member.user.id);
      expect(attempt.statusCode).toBe(404);
      expect(attempt.json()).toEqual(workspaceNotFound);
    }

    const unauthenticated = await removeMember(
      undefined,
      workspace.id,
      member.user.id,
      { origin: TEST_ORIGIN, "content-type": "application/json" },
    );
    expect(unauthenticated.statusCode).toBe(401);
    expect(unauthenticated.json()).toEqual({
      error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
    });
    const badOrigin = await removeMember(
      owner.cookie,
      workspace.id,
      member.user.id,
      {
        origin: "http://evil.example",
        "content-type": "application/json",
        ...cookieHeader(owner.cookie),
      },
    );
    expect(badOrigin.statusCode).toBe(403);
    expect(badOrigin.json()).toEqual({
      error: {
        code: "FORBIDDEN_ORIGIN",
        message: "Request origin is not permitted.",
      },
    });

    const badWorkspace = await removeMember(
      owner.cookie,
      "bad",
      member.user.id,
    );
    expect(badWorkspace.statusCode).toBe(400);
    expect(badWorkspace.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: { id: expect.any(String) },
      },
    });
    const badTarget = await removeMember(owner.cookie, workspace.id, "bad");
    expect(badTarget.statusCode).toBe(400);
    expect(badTarget.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: { userId: expect.any(String) },
      },
    });

    const membersStillThere = await getJson<{ members: WorkspaceMember[] }>(
      owner.cookie,
      `/api/workspaces/${workspace.id}/members`,
      200,
    );
    expect(membersStillThere.members.map((item) => item.userId)).toEqual([
      owner.user.id,
      member.user.id,
      secondMember.user.id,
    ]);
    const otherMembers = await getJson<{ members: WorkspaceMember[] }>(
      otherOwner.cookie,
      `/api/workspaces/${otherWorkspace.id}/members`,
      200,
    );
    expect(otherMembers.members.map((item) => item.userId)).toEqual([
      otherOwner.user.id,
    ]);
  });

  test("a failed removal transaction rolls back the membership and leaves live editors untouched", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const workspace = await createWorkspace(owner.cookie, "Core Network");
    await addMember(owner.cookie, workspace.id, member.user.email);
    const diagram = await createDiagram(owner.cookie, workspace.id, "Topology");
    const start = await saveDocument(
      owner.cookie,
      workspace.id,
      diagram.id,
      savedDocument(1),
    );
    const editor = createEditor(
      member.user.id,
      member.cookie,
      workspace.id,
      diagram.id,
    );
    editor.start();
    await waitForEditorReady(editor, 2);
    expect(editor.getSnapshot().canEdit).toBe(true);
    expect(app.realtimeHub.memberCount(diagram.id)).toBe(1);

    try {
      await database.pool.query(
        `CREATE OR REPLACE FUNCTION parley_test_block_member_delete() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'blocked member delete'; END; $$ LANGUAGE plpgsql`,
      );
      await database.pool.query(
        "CREATE TRIGGER parley_test_block_member_delete BEFORE DELETE ON workspace_memberships FOR EACH ROW EXECUTE FUNCTION parley_test_block_member_delete()",
      );
      const failed = await removeMember(
        owner.cookie,
        workspace.id,
        member.user.id,
      );
      expect(failed.statusCode).toBe(500);
      expect(failed.json()).toEqual({
        error: { code: "INTERNAL_ERROR", message: "Unexpected server error." },
      });
      expect(app.realtimeHub.memberCount(diagram.id)).toBe(1);
      const snapshot = editor.getSnapshot();
      expect(snapshot.clientStatus).toBe("ready");
      expect(snapshot.canEdit).toBe(true);
      expect(snapshot.unavailableReason).toBeNull();

      const node = start.document.nodes[0]!;
      expect(
        editor.enqueue(
          nodePropertyIntent(node, { field: "label", value: "Still live" })!,
        ),
      ).toBe(true);
      const saved = await waitFor(() => {
        const current = editor.getSnapshot();
        return current.saved && current.confirmedVersion === 3 ? current : null;
      });
      expect(saved.confirmed?.document.nodes[0]?.label).toBe("Still live");
      const members = await getJson<{ members: WorkspaceMember[] }>(
        owner.cookie,
        `/api/workspaces/${workspace.id}/members`,
        200,
      );
      expect(members.members).toHaveLength(2);
    } finally {
      await database.pool.query(
        "DROP TRIGGER IF EXISTS parley_test_block_member_delete ON workspace_memberships",
      );
      await database.pool.query(
        "DROP FUNCTION IF EXISTS parley_test_block_member_delete()",
      );
    }
  });

  test("revokes only the removed member's sockets across rooms, removes presence and keeps other members and workspaces active", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const collaborator = await registerUser(
      "collab@example.com",
      "Collaborator",
    );
    const workspace = await createWorkspace(owner.cookie, "Core Network");
    await addMember(owner.cookie, workspace.id, member.user.email);
    await addMember(owner.cookie, workspace.id, collaborator.user.email);
    const first = await createDiagram(owner.cookie, workspace.id, "First");
    const second = await createDiagram(owner.cookie, workspace.id, "Second");
    const firstStart = await saveDocument(
      owner.cookie,
      workspace.id,
      first.id,
      savedDocument(1),
    );
    await saveDocument(owner.cookie, workspace.id, second.id, savedDocument(1));

    const otherWorkspace = await createWorkspace(owner.cookie, "Other Network");
    const otherDiagram = await createDiagram(
      owner.cookie,
      otherWorkspace.id,
      "Other",
    );
    const otherStart = await saveDocument(
      owner.cookie,
      otherWorkspace.id,
      otherDiagram.id,
      savedDocument(1),
    );
    expect(
      (await addMember(owner.cookie, otherWorkspace.id, member.user.email))
        .statusCode,
    ).toBe(201);

    let memberTransports = 0;
    let reconnectTimers = 0;
    const memberEditor = createEditor(
      member.user.id,
      member.cookie,
      workspace.id,
      first.id,
      () => {
        memberTransports += 1;
      },
      () => {
        reconnectTimers += 1;
      },
    );
    memberEditor.start();
    await waitForEditorReady(memberEditor, 2);

    const memberTabSameRoom = await connectSocket(member.cookie);
    await joinSocket(memberTabSameRoom, workspace.id, first.id);
    const memberOtherRoom = await connectSocket(member.cookie);
    await joinSocket(memberOtherRoom, workspace.id, second.id);
    const memberOtherWorkspace = await connectSocket(member.cookie);
    await joinSocket(memberOtherWorkspace, otherWorkspace.id, otherDiagram.id);
    const ownerClient = await connectSocket(owner.cookie);
    await joinSocket(ownerClient, workspace.id, first.id);
    const collaboratorClient = await connectSocket(collaborator.cookie);
    await joinSocket(collaboratorClient, workspace.id, first.id);

    expect(app.realtimeHub.memberCount(first.id)).toBe(4);
    expect(app.realtimeHub.memberCount(second.id)).toBe(1);
    expect(app.realtimeHub.memberCount(otherDiagram.id)).toBe(1);

    const response = await removeMember(
      owner.cookie,
      workspace.id,
      member.user.id,
    );
    expect(response.statusCode).toBe(204);

    const terminal = await waitForEditorUnavailable(
      memberEditor,
      "access-revoked",
    );
    expect(terminal.canEdit).toBe(false);
    expect(terminal.saved).toBe(false);
    expect(terminal.document).toBeNull();
    expect(terminal.pendingCount).toBe(0);
    expect(terminal.pendingOperationIds).toEqual([]);
    expect(terminal.canReconnect).toBe(false);
    expect(terminal.canResync).toBe(false);
    expect(terminal.error).toMatchObject({
      kind: "access",
      code: "ACCESS_REVOKED",
    });
    expect(terminal.unavailableMessage).toBe(
      "Your access to this workspace was removed.",
    );

    for (const socket of [memberTabSameRoom, memberOtherRoom]) {
      const terminalError = await socket.next(
        (message) =>
          message.type === "error" &&
          (message as RealtimeErrorMessage).error.code === "ACCESS_REVOKED",
      );
      expect(terminalError).toEqual({
        type: "error",
        opId: null,
        error: {
          code: "ACCESS_REVOKED",
          message: "Your access to this workspace was removed.",
        },
      });
      expect(await socket.waitForClose()).toEqual({
        code: 4403,
        reason: "Workspace access removed",
      });
    }

    // Presence of both removed connections in the first room is withdrawn
    // from the remaining members before they keep editing.
    for (let index = 0; index < 2; index += 1) {
      expect(
        await collaboratorClient.next(
          (message) => message.type === "participant-left",
        ),
      ).toMatchObject({ type: "participant-left", diagramId: first.id });
      expect(
        await ownerClient.next(
          (message) => message.type === "participant-left",
        ),
      ).toMatchObject({ type: "participant-left", diagramId: first.id });
    }
    expect(app.realtimeHub.memberCount(first.id)).toBe(2);
    expect(app.realtimeHub.memberCount(second.id)).toBe(0);

    // Owner and collaborator in the room stay connected and can still edit.
    ownerClient.send({
      type: "operation",
      operation: {
        opId: "owner-after-removal",
        kind: "node.patch",
        payload: {
          id: firstStart.document.nodes[0]!.id,
          changes: { label: "Owner still edits" },
        },
      },
    });
    expect(
      await ownerClient.next((message) => message.type === "ack"),
    ).toMatchObject({
      type: "ack",
      opId: "owner-after-removal",
      receipt: { version: 3 },
    });
    expect(
      await ownerClient.next((message) => message.type === "broadcast"),
    ).toMatchObject({ type: "broadcast", version: 3 });
    expect(
      await collaboratorClient.next((message) => message.type === "broadcast"),
    ).toMatchObject({ type: "broadcast", opId: "owner-after-removal" });

    collaboratorClient.send({
      type: "operation",
      operation: {
        opId: "collab-after-removal",
        kind: "node.patch",
        payload: {
          id: firstStart.document.nodes[0]!.id,
          changes: { label: "Collaborator still edits" },
        },
      },
    });
    expect(
      await collaboratorClient.next((message) => message.type === "ack"),
    ).toMatchObject({
      type: "ack",
      opId: "collab-after-removal",
      receipt: { version: 4 },
    });
    await collaboratorClient.next(
      (message) =>
        message.type === "broadcast" && message.opId === "collab-after-removal",
    );
    expect(
      await ownerClient.next(
        (message) =>
          message.type === "broadcast" &&
          message.opId === "collab-after-removal",
      ),
    ).toMatchObject({ type: "broadcast", version: 4 });

    // The member stays connected and editable in another workspace.
    expect(app.realtimeHub.memberCount(otherDiagram.id)).toBe(1);
    memberOtherWorkspace.send({
      type: "operation",
      operation: {
        opId: "other-workspace-edit",
        kind: "node.patch",
        payload: {
          id: otherStart.document.nodes[0]!.id,
          changes: { label: "Other workspace still works" },
        },
      },
    });
    expect(
      await memberOtherWorkspace.next((message) => message.type === "ack"),
    ).toMatchObject({
      type: "ack",
      opId: "other-workspace-edit",
      receipt: { version: 3 },
    });
    await memberOtherWorkspace.next((message) => message.type === "broadcast");

    // The affected editor never schedules a reconnect and rejects new local
    // edits after terminal access loss.
    const transportsAfter = memberTransports;
    await delay(120);
    expect(memberTransports).toBe(transportsAfter);
    expect(reconnectTimers).toBe(0);
    expect(
      memberEditor.enqueue(
        nodePropertyIntent(firstStart.document.nodes[0]!, {
          field: "label",
          value: "After removal",
        })!,
      ),
    ).toBe(false);
    expect(
      await getJson<{ diagram: DiagramDetail }>(
        owner.cookie,
        `/api/workspaces/${workspace.id}/diagrams/${first.id}`,
        200,
      ),
    ).toMatchObject({
      diagram: {
        version: 4,
        document: { nodes: [{ label: "Collaborator still edits" }] },
      },
    });
  });

  test("an edit holding the diagram lock commits before removal, then its socket is disconnected", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const workspace = await createWorkspace(owner.cookie, "Core Network");
    await addMember(owner.cookie, workspace.id, member.user.email);
    const diagram = await createDiagram(owner.cookie, workspace.id, "Topology");
    const start = await saveDocument(
      owner.cookie,
      workspace.id,
      diagram.id,
      savedDocument(1),
    );
    const memberSocket = await connectSocket(member.cookie);
    await joinSocket(memberSocket, workspace.id, diagram.id);

    const blocker = await database.pool.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM diagrams WHERE id = $1 FOR UPDATE", [
        diagram.id,
      ]);
      memberSocket.send({
        type: "operation",
        operation: {
          opId: "edit-before-removal",
          kind: "node.patch",
          payload: {
            id: start.document.nodes[0]!.id,
            changes: { label: "Committed before removal" },
          },
        },
      });
      await waitForWaitingLock(1);
      const removalPromise = removeMember(
        owner.cookie,
        workspace.id,
        member.user.id,
      );
      await waitForWaitingLock(2);
      await blocker.query("COMMIT");

      expect(
        await memberSocket.next((message) => message.type === "ack"),
      ).toMatchObject({
        type: "ack",
        opId: "edit-before-removal",
        receipt: { version: 3 },
      });
      expect(
        await memberSocket.next((message) => message.type === "broadcast"),
      ).toMatchObject({ type: "broadcast", opId: "edit-before-removal" });
      expect((await removalPromise).statusCode).toBe(204);
      expect(
        await memberSocket.next(
          (message) =>
            message.type === "error" &&
            (message as RealtimeErrorMessage).error.code === "ACCESS_REVOKED",
        ),
      ).toMatchObject({
        type: "error",
        opId: null,
        error: { code: "ACCESS_REVOKED" },
      });
      expect(await memberSocket.waitForClose()).toEqual({
        code: 4403,
        reason: "Workspace access removed",
      });
      expect(
        await getJson<{ diagram: DiagramDetail }>(
          owner.cookie,
          `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`,
          200,
        ),
      ).toMatchObject({
        diagram: {
          version: 3,
          document: { nodes: [{ label: "Committed before removal" }] },
        },
      });
    } finally {
      await blocker.query("ROLLBACK").catch(() => undefined);
      blocker.release();
    }
  });

  test("an edit queued behind removal is rejected on a stale membership check and never commits", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const workspace = await createWorkspace(owner.cookie, "Core Network");
    await addMember(owner.cookie, workspace.id, member.user.email);
    const diagram = await createDiagram(owner.cookie, workspace.id, "Topology");
    const start = await saveDocument(
      owner.cookie,
      workspace.id,
      diagram.id,
      savedDocument(1, "Unchanged"),
    );
    const memberSocket = await connectSocket(member.cookie);
    await joinSocket(memberSocket, workspace.id, diagram.id);

    const blocker = await database.pool.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM diagrams WHERE id = $1 FOR UPDATE", [
        diagram.id,
      ]);
      const removalPromise = removeMember(
        owner.cookie,
        workspace.id,
        member.user.id,
      );
      await waitForWaitingLock(1);
      memberSocket.send({
        type: "operation",
        operation: {
          opId: "edit-after-removal",
          kind: "node.patch",
          payload: {
            id: start.document.nodes[0]!.id,
            changes: { label: "Must not commit" },
          },
        },
      });
      await waitForWaitingLock(2);
      await blocker.query("COMMIT");
      expect((await removalPromise).statusCode).toBe(204);

      expect(
        await memberSocket.next(
          (message) =>
            message.type === "error" &&
            (message as RealtimeErrorMessage).opId === "edit-after-removal",
        ),
      ).toMatchObject({
        type: "error",
        opId: "edit-after-removal",
        error: { code: "NOT_FOUND" },
      });
      expect(
        await memberSocket.next(
          (message) =>
            message.type === "error" &&
            (message as RealtimeErrorMessage).error.code === "ACCESS_REVOKED",
        ),
      ).toMatchObject({
        type: "error",
        opId: null,
        error: { code: "ACCESS_REVOKED" },
      });
      expect(await memberSocket.waitForClose()).toEqual({
        code: 4403,
        reason: "Workspace access removed",
      });
      const unchanged = await getJson<{ diagram: DiagramDetail }>(
        owner.cookie,
        `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`,
        200,
      );
      expect(unchanged.diagram.version).toBe(2);
      expect(unchanged.diagram.document.nodes[0]?.label).toBe("Unchanged");
      const receipts = await database.pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM diagram_operation_receipts WHERE diagram_id = $1",
        [diagram.id],
      );
      expect(receipts.rows[0]?.count).toBe("0");
    } finally {
      await blocker.query("ROLLBACK").catch(() => undefined);
      blocker.release();
    }
  });

  test("a client joining while removal is waiting is evicted after commit", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const workspace = await createWorkspace(owner.cookie, "Core Network");
    await addMember(owner.cookie, workspace.id, member.user.email);
    const diagram = await createDiagram(owner.cookie, workspace.id, "Topology");
    await saveDocument(
      owner.cookie,
      workspace.id,
      diagram.id,
      savedDocument(1),
    );

    const blocker = await database.pool.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM diagrams WHERE id = $1 FOR UPDATE", [
        diagram.id,
      ]);
      const removalPromise = removeMember(
        owner.cookie,
        workspace.id,
        member.user.id,
      );
      await waitForWaitingLock(1);

      const joining = await connectSocket(member.cookie);
      joining.send({
        type: "join",
        workspaceId: workspace.id,
        diagramId: diagram.id,
      });
      expect(
        await joining.next((message) => message.type === "snapshot"),
      ).toMatchObject({ type: "snapshot", version: 2 });
      await joining.next((message) => message.type === "participants");
      expect(app.realtimeHub.memberCount(diagram.id)).toBe(1);

      await blocker.query("COMMIT");
      expect((await removalPromise).statusCode).toBe(204);
      expect(
        await joining.next(
          (message) =>
            message.type === "error" &&
            (message as RealtimeErrorMessage).error.code === "ACCESS_REVOKED",
        ),
      ).toMatchObject({
        type: "error",
        opId: null,
        error: { code: "ACCESS_REVOKED" },
      });
      expect(await joining.waitForClose()).toEqual({
        code: 4403,
        reason: "Workspace access removed",
      });
      expect(app.realtimeHub.memberCount(diagram.id)).toBe(0);
    } finally {
      await blocker.query("ROLLBACK").catch(() => undefined);
      blocker.release();
    }
  });

  test("re-adding opens fresh access without reviving the old socket or replaying a discarded edit", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const workspace = await createWorkspace(owner.cookie, "Core Network");
    await addMember(owner.cookie, workspace.id, member.user.email);
    const diagram = await createDiagram(owner.cookie, workspace.id, "Topology");
    await saveDocument(
      owner.cookie,
      workspace.id,
      diagram.id,
      savedDocument(1, "Original"),
    );

    let oldTransports = 0;
    let oldReconnectTimers = 0;
    const oldEditor = createEditor(
      member.user.id,
      member.cookie,
      workspace.id,
      diagram.id,
      () => {
        oldTransports += 1;
      },
      () => {
        oldReconnectTimers += 1;
      },
    );
    oldEditor.start();
    const ready = await waitForEditorReady(oldEditor, 2);
    expect(ready.canEdit).toBe(true);

    const blocker = await database.pool.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM diagrams WHERE id = $1 FOR UPDATE", [
        diagram.id,
      ]);
      const removalPromise = removeMember(
        owner.cookie,
        workspace.id,
        member.user.id,
      );
      await waitForWaitingLock(1);
      expect(
        oldEditor.enqueue(
          nodePropertyIntent(ready.confirmed!.document.nodes[0]!, {
            field: "label",
            value: "Discarded edit",
          })!,
        ),
      ).toBe(true);
      await waitForWaitingLock(2);
      await blocker.query("COMMIT");
      expect((await removalPromise).statusCode).toBe(204);

      const terminal = await waitForEditorUnavailable(
        oldEditor,
        "access-revoked",
      );
      expect(terminal.document).toBeNull();
      expect(terminal.pendingCount).toBe(0);
      expect(terminal.saved).toBe(false);
      expect(terminal.canReconnect).toBe(false);

      // The discarded edit never committed.
      const afterRemoval = await getJson<{ diagram: DiagramDetail }>(
        owner.cookie,
        `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`,
        200,
      );
      expect(afterRemoval.diagram.version).toBe(2);
      expect(afterRemoval.diagram.document.nodes[0]?.label).toBe("Original");

      // Re-add through the existing owner flow.
      expect(
        (await addMember(owner.cookie, workspace.id, member.user.email))
          .statusCode,
      ).toBe(201);
      const reopened = await getJson<{ workspace: WorkspaceSummary }>(
        member.cookie,
        `/api/workspaces/${workspace.id}`,
        200,
      );
      expect(reopened.workspace.id).toBe(workspace.id);

      // The old editor stays terminal and never reconnects or replays.
      const transportsBefore = oldTransports;
      await delay(120);
      expect(oldTransports).toBe(transportsBefore);
      expect(oldReconnectTimers).toBe(0);
      expect(oldEditor.getSnapshot().clientStatus).toBe("unavailable");

      // A new editor opens the current diagram fresh; the discarded edit is
      // absent and new edits save normally.
      const freshEditor = createEditor(
        member.user.id,
        member.cookie,
        workspace.id,
        diagram.id,
      );
      freshEditor.start();
      const fresh = await waitForEditorReady(freshEditor, 2);
      expect(fresh.canEdit).toBe(true);
      expect(fresh.saved).toBe(false);
      expect(fresh.document?.nodes[0]?.label).toBe("Original");
      expect(
        freshEditor.enqueue(
          nodePropertyIntent(fresh.document!.nodes[0]!, {
            field: "label",
            value: "Saved after re-add",
          })!,
        ),
      ).toBe(true);
      const savedAfterReadd = await waitFor(() => {
        const snapshot = freshEditor.getSnapshot();
        return snapshot.saved && snapshot.confirmedVersion === 3
          ? snapshot
          : null;
      });
      expect(savedAfterReadd.document?.nodes[0]?.label).toBe(
        "Saved after re-add",
      );
      const receipts = await database.pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM diagram_operation_receipts WHERE diagram_id = $1",
        [diagram.id],
      );
      expect(receipts.rows[0]?.count).toBe("1");
    } finally {
      await blocker.query("ROLLBACK").catch(() => undefined);
      blocker.release();
    }
  });
});
