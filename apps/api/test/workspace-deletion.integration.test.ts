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
  RealtimeServerMessage,
  ThreadReply,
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
): Promise<void> {
  const response = await app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/members`,
    headers: unsafeHeaders(ownerCookie),
    payload: { email },
  });
  expect(response.statusCode).toBe(201);
}

function deleteWorkspace(
  cookie: string | undefined,
  workspaceId: string,
  headers: Record<string, string> = unsafeHeaders(cookie),
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "DELETE",
    url: `/api/workspaces/${workspaceId}`,
    headers,
    payload: {},
  });
}

function savedDocument(version: number): DiagramDocument {
  return {
    schemaVersion: 1,
    version,
    nodes: [
      {
        id: "node-router",
        type: "router",
        position: { x: 10, y: 20 },
        label: "Core router",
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

async function populateDiagram(
  ownerCookie: string,
  memberCookie: string,
  workspaceId: string,
  diagramId: string,
  actorId: string,
) {
  const saved = await saveDocument(
    ownerCookie,
    workspaceId,
    diagramId,
    savedDocument(1),
  );
  const revisionResponse = await app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/diagrams/${diagramId}/revisions`,
    headers: unsafeHeaders(ownerCookie),
    payload: { name: "Before delete" },
  });
  expect(revisionResponse.statusCode).toBe(201);
  const revision = revisionResponse.json<{ revision: DiagramRevisionDetail }>()
    .revision;
  const threadResponse = await app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/diagrams/${diagramId}/threads`,
    headers: unsafeHeaders(memberCookie),
    payload: {
      anchorKind: "node",
      anchorId: "node-router",
      body: "Keep this discussion",
    },
  });
  expect(threadResponse.statusCode).toBe(201);
  const thread = threadResponse.json<{ thread: CommentThread }>().thread;
  const replyResponse = await app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/diagrams/${diagramId}/threads/${thread.id}/replies`,
    headers: unsafeHeaders(memberCookie),
    payload: { body: "A reply on the thread" },
  });
  expect(replyResponse.statusCode).toBe(201);
  const reply = replyResponse.json<{ reply: ThreadReply }>().reply;
  const decisionResponse = await app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/diagrams/${diagramId}/decisions`,
    headers: unsafeHeaders(ownerCookie),
    payload: {
      title: "Retire this diagram",
      explanation: "The note is linked to the revision.",
      revisionId: revision.id,
    },
  });
  expect(decisionResponse.statusCode).toBe(201);
  const decision = decisionResponse.json<{ decision: DiagramDecision }>()
    .decision;
  const operation = {
    opId: "seed-operation",
    kind: "node.patch",
    payload: { id: "node-router", changes: { label: "Seed" } },
  };
  await database.pool.query(
    "INSERT INTO diagram_operation_receipts (diagram_id, actor_id, op_id, operation, version) VALUES ($1, $2, $3, $4::jsonb, $5)",
    [diagramId, actorId, operation.opId, JSON.stringify(operation), 3],
  );
  return { saved, revision, thread, reply, decision };
}

async function workspaceCounts(workspaceId: string) {
  const result = await database.pool.query<{
    workspaces: string;
    memberships: string;
    diagrams: string;
    threads: string;
    replies: string;
    revisions: string;
    decisions: string;
    receipts: string;
  }>(
    `SELECT
      (SELECT count(*) FROM workspaces WHERE id = $1)::text AS workspaces,
      (SELECT count(*) FROM workspace_memberships WHERE workspace_id = $1)::text AS memberships,
      (SELECT count(*) FROM diagrams WHERE workspace_id = $1)::text AS diagrams,
      (SELECT count(*) FROM diagram_threads t JOIN diagrams d ON d.id = t.diagram_id WHERE d.workspace_id = $1)::text AS threads,
      (SELECT count(*) FROM diagram_thread_replies r JOIN diagram_threads t ON t.id = r.thread_id JOIN diagrams d ON d.id = t.diagram_id WHERE d.workspace_id = $1)::text AS replies,
      (SELECT count(*) FROM diagram_revisions r JOIN diagrams d ON d.id = r.diagram_id WHERE d.workspace_id = $1)::text AS revisions,
      (SELECT count(*) FROM diagram_decisions x JOIN diagrams d ON d.id = x.diagram_id WHERE d.workspace_id = $1)::text AS decisions,
      (SELECT count(*) FROM diagram_operation_receipts o JOIN diagrams d ON d.id = o.diagram_id WHERE d.workspace_id = $1)::text AS receipts`,
    [workspaceId],
  );
  const row = result.rows[0]!;
  return {
    workspaces: Number(row.workspaces),
    memberships: Number(row.memberships),
    diagrams: Number(row.diagrams),
    threads: Number(row.threads),
    replies: Number(row.replies),
    revisions: Number(row.revisions),
    decisions: Number(row.decisions),
    receipts: Number(row.receipts),
  };
}

async function diagramChildCounts(diagramId: string) {
  const result = await database.pool.query<{
    diagrams: string;
    threads: string;
    replies: string;
    revisions: string;
    decisions: string;
    receipts: string;
  }>(
    `SELECT
      (SELECT count(*) FROM diagrams WHERE id = $1)::text AS diagrams,
      (SELECT count(*) FROM diagram_threads WHERE diagram_id = $1)::text AS threads,
      (SELECT count(*) FROM diagram_thread_replies r JOIN diagram_threads t ON t.id = r.thread_id WHERE t.diagram_id = $1)::text AS replies,
      (SELECT count(*) FROM diagram_revisions WHERE diagram_id = $1)::text AS revisions,
      (SELECT count(*) FROM diagram_decisions WHERE diagram_id = $1)::text AS decisions,
      (SELECT count(*) FROM diagram_operation_receipts WHERE diagram_id = $1)::text AS receipts`,
    [diagramId],
  );
  const row = result.rows[0]!;
  return {
    diagrams: Number(row.diagrams),
    threads: Number(row.threads),
    replies: Number(row.replies),
    revisions: Number(row.revisions),
    decisions: Number(row.decisions),
    receipts: Number(row.receipts),
  };
}

const POPULATED_COUNTS = {
  diagrams: 1,
  threads: 1,
  replies: 1,
  revisions: 1,
  decisions: 1,
  receipts: 1,
};

const EMPTY_COUNTS = {
  diagrams: 0,
  threads: 0,
  replies: 0,
  revisions: 0,
  decisions: 0,
  receipts: 0,
};

function rawTransportFactory(
  cookie: string,
  onSocket?: (socket: WebSocket) => void,
): RealtimeTransportFactory {
  return (handlers) => {
    const socket = new WebSocket(wsUrl, {
      headers: {
        origin: TEST_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${cookie}`,
      },
    });
    onSocket?.(socket);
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
): LiveDiagramEditor {
  return new LiveDiagramEditor({
    workspaceId,
    diagramId,
    userId,
    transportFactory: rawTransportFactory(cookie, () => onTransport?.()),
    getActiveUserId: () => userId,
    reconnect: {
      policy: {
        maxAttempts: 4,
        baseDelayMs: 10,
        maxDelayMs: 20,
        jitterRatio: 0,
      },
      random: () => 1,
    },
  });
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

describe("workspace deletion", () => {
  test("owner permanently deletes a populated workspace with multiple diagrams and preserves another workspace, accounts and sessions", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const otherOwner = await registerUser("other@example.com", "Other Owner");
    const workspace = await createWorkspace(owner.cookie, "Core Network");
    await addMember(owner.cookie, workspace.id, member.user.email);
    const first = await createDiagram(owner.cookie, workspace.id, "First");
    const second = await createDiagram(owner.cookie, workspace.id, "Second");
    const other = await createWorkspace(otherOwner.cookie, "Other Network");
    await addMember(otherOwner.cookie, other.id, member.user.email);
    const preserved = await createDiagram(
      otherOwner.cookie,
      other.id,
      "Preserved",
    );
    await populateDiagram(
      owner.cookie,
      member.cookie,
      workspace.id,
      first.id,
      owner.user.id,
    );
    await populateDiagram(
      owner.cookie,
      member.cookie,
      workspace.id,
      second.id,
      owner.user.id,
    );
    const otherData = await populateDiagram(
      otherOwner.cookie,
      member.cookie,
      other.id,
      preserved.id,
      otherOwner.user.id,
    );

    expect(await workspaceCounts(workspace.id)).toEqual({
      workspaces: 1,
      memberships: 2,
      diagrams: 2,
      threads: 2,
      replies: 2,
      revisions: 2,
      decisions: 2,
      receipts: 2,
    });
    const usersBefore = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM users",
    );
    const sessionsBefore = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM sessions",
    );

    const response = await deleteWorkspace(owner.cookie, workspace.id);
    expect(response.statusCode).toBe(204);
    expect(response.body).toBe("");

    expect(await workspaceCounts(workspace.id)).toEqual({
      workspaces: 0,
      memberships: 0,
      diagrams: 0,
      threads: 0,
      replies: 0,
      revisions: 0,
      decisions: 0,
      receipts: 0,
    });
    expect(await diagramChildCounts(first.id)).toEqual(EMPTY_COUNTS);
    expect(await diagramChildCounts(second.id)).toEqual(EMPTY_COUNTS);

    // The other workspace and all of its records stay intact.
    expect(await workspaceCounts(other.id)).toEqual({
      workspaces: 1,
      memberships: 2,
      diagrams: 1,
      threads: 1,
      replies: 1,
      revisions: 1,
      decisions: 1,
      receipts: 1,
    });
    expect(await diagramChildCounts(preserved.id)).toEqual(POPULATED_COUNTS);
    const preservedThreads = await app.inject({
      method: "GET",
      url: `/api/workspaces/${other.id}/diagrams/${preserved.id}/threads`,
      headers: cookieHeader(member.cookie),
    });
    expect(preservedThreads.statusCode).toBe(200);
    expect(
      preservedThreads.json<{ threads: CommentThread[] }>().threads[0],
    ).toMatchObject({
      id: otherData.thread.id,
      replies: [{ id: otherData.reply.id }],
    });

    // Accounts and sessions are untouched; member still sees the other workspace.
    const usersAfter = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM users",
    );
    const sessionsAfter = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM sessions",
    );
    expect(usersAfter.rows[0]?.count).toBe(usersBefore.rows[0]?.count);
    expect(sessionsAfter.rows[0]?.count).toBe(sessionsBefore.rows[0]?.count);
    const memberList = await app.inject({
      method: "GET",
      url: "/api/workspaces",
      headers: cookieHeader(member.cookie),
    });
    expect(memberList.statusCode).toBe(200);
    expect(
      (memberList.json() as { workspaces: WorkspaceSummary[] }).workspaces.map(
        (item) => item.id,
      ),
    ).toEqual([other.id]);
    const ownerList = await app.inject({
      method: "GET",
      url: "/api/workspaces",
      headers: cookieHeader(owner.cookie),
    });
    expect(ownerList.statusCode).toBe(200);
    expect(
      (ownerList.json() as { workspaces: WorkspaceSummary[] }).workspaces,
    ).toEqual([]);

    // A repeat deletion is a plain 404 and never touches the other workspace.
    const repeat = await deleteWorkspace(owner.cookie, workspace.id);
    expect(repeat.statusCode).toBe(404);
    expect(repeat.json()).toEqual({
      error: { code: "NOT_FOUND", message: "Workspace not found." },
    });
    expect(await workspaceCounts(other.id)).toEqual({
      workspaces: 1,
      memberships: 2,
      diagrams: 1,
      threads: 1,
      replies: 1,
      revisions: 1,
      decisions: 1,
      receipts: 1,
    });
  });

  test("rejects members and hides missing, outsider and unauthenticated callers without deleting data", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const outsider = await registerUser("outsider@example.com", "Outsider");
    const workspace = await createWorkspace(owner.cookie, "Home");
    await addMember(owner.cookie, workspace.id, member.user.email);
    const diagram = await createDiagram(owner.cookie, workspace.id, "Locked");
    await populateDiagram(
      owner.cookie,
      member.cookie,
      workspace.id,
      diagram.id,
      owner.user.id,
    );
    const intact = {
      workspaces: 1,
      memberships: 2,
      diagrams: 1,
      threads: 1,
      replies: 1,
      revisions: 1,
      decisions: 1,
      receipts: 1,
    };

    const memberAttempt = await deleteWorkspace(member.cookie, workspace.id);
    expect(memberAttempt.statusCode).toBe(403);
    expect(memberAttempt.json()).toEqual({
      error: {
        code: "FORBIDDEN",
        message: "Only the workspace owner can perform this action.",
      },
    });

    const notFound = {
      error: { code: "NOT_FOUND", message: "Workspace not found." },
    };
    const outsiderAttempt = await deleteWorkspace(
      outsider.cookie,
      workspace.id,
    );
    const missingAttempt = await deleteWorkspace(owner.cookie, UNKNOWN_UUID);
    for (const attempt of [outsiderAttempt, missingAttempt]) {
      expect(attempt.statusCode).toBe(404);
      expect(attempt.json()).toEqual(notFound);
    }

    const unauthenticated = await deleteWorkspace(undefined, workspace.id, {
      origin: TEST_ORIGIN,
      "content-type": "application/json",
    });
    expect(unauthenticated.statusCode).toBe(401);
    expect(unauthenticated.json()).toEqual({
      error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
    });

    const badOrigin = await deleteWorkspace(owner.cookie, workspace.id, {
      origin: "http://evil.example",
      "content-type": "application/json",
      ...cookieHeader(owner.cookie),
    });
    expect(badOrigin.statusCode).toBe(403);
    expect(badOrigin.json()).toEqual({
      error: {
        code: "FORBIDDEN_ORIGIN",
        message: "Request origin is not permitted.",
      },
    });

    const invalidId = await deleteWorkspace(owner.cookie, "bad");
    expect(invalidId.statusCode).toBe(400);
    expect(invalidId.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: { id: expect.any(String) },
      },
    });

    expect(await workspaceCounts(workspace.id)).toEqual(intact);
    expect(await diagramChildCounts(diagram.id)).toEqual(POPULATED_COUNTS);
  });

  test("a failed delete transaction rolls back data and leaves live rooms and clients intact", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const workspace = await createWorkspace(owner.cookie, "Core Network");
    await addMember(owner.cookie, workspace.id, member.user.email);
    const diagram = await createDiagram(owner.cookie, workspace.id, "Topology");
    const populated = await populateDiagram(
      owner.cookie,
      member.cookie,
      workspace.id,
      diagram.id,
      owner.user.id,
    );
    const start = populated.saved;
    const editor = createEditor(
      owner.user.id,
      owner.cookie,
      workspace.id,
      diagram.id,
    );
    editor.start();
    try {
      const ready = await waitForEditorReady(editor, 2);
      expect(ready.canEdit).toBe(true);
      expect(app.realtimeHub.memberCount(diagram.id)).toBe(1);

      await database.pool.query(
        `CREATE OR REPLACE FUNCTION parley_test_block_workspace_cascade() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'blocked cascade'; END; $$ LANGUAGE plpgsql`,
      );
      await database.pool.query(
        "CREATE TRIGGER parley_test_block_workspace_cascade BEFORE DELETE ON diagrams FOR EACH ROW EXECUTE FUNCTION parley_test_block_workspace_cascade()",
      );

      const failed = await deleteWorkspace(owner.cookie, workspace.id);
      expect(failed.statusCode).toBe(500);
      expect(failed.json()).toEqual({
        error: { code: "INTERNAL_ERROR", message: "Unexpected server error." },
      });
      expect(await workspaceCounts(workspace.id)).toEqual({
        workspaces: 1,
        memberships: 2,
        diagrams: 1,
        threads: 1,
        replies: 1,
        revisions: 1,
        decisions: 1,
        receipts: 1,
      });
      expect(app.realtimeHub.memberCount(diagram.id)).toBe(1);
      expect(editor.getSnapshot().clientStatus).toBe("ready");
      expect(editor.getSnapshot().canEdit).toBe(true);

      const node = start.document.nodes[0]!;
      expect(
        editor.enqueue(
          nodePropertyIntent(node, { field: "label", value: "Still live" })!,
        ),
      ).toBe(true);
      const saved = await waitFor(() => {
        const snapshot = editor.getSnapshot();
        return snapshot.saved && snapshot.confirmedVersion === 3
          ? snapshot
          : null;
      });
      expect(saved.confirmed?.document.nodes[0]?.label).toBe("Still live");
    } finally {
      editor.stop();
      await database.pool.query(
        "DROP TRIGGER IF EXISTS parley_test_block_workspace_cascade ON diagrams",
      );
      await database.pool.query(
        "DROP FUNCTION IF EXISTS parley_test_block_workspace_cascade()",
      );
    }
  });

  test("evicts active clients across every affected room while another workspace room stays active", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const workspace = await createWorkspace(owner.cookie, "Core Network");
    await addMember(owner.cookie, workspace.id, member.user.email);
    const first = await createDiagram(owner.cookie, workspace.id, "First");
    const second = await createDiagram(owner.cookie, workspace.id, "Second");
    const other = await createWorkspace(owner.cookie, "Other Network");
    const preserved = await createDiagram(owner.cookie, other.id, "Preserved");
    await saveDocument(owner.cookie, workspace.id, first.id, savedDocument(1));
    const secondStart = await saveDocument(
      owner.cookie,
      workspace.id,
      second.id,
      savedDocument(1),
    );
    await saveDocument(owner.cookie, other.id, preserved.id, savedDocument(1));

    const rawMessages: RealtimeServerMessage[] = [];
    let rawClose: { code: number; reason: string } | null = null;
    const protocolSocket = new WebSocket(wsUrl, {
      headers: {
        origin: TEST_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${member.cookie}`,
      },
    });
    protocolSocket.on("message", (data, isBinary) => {
      if (!isBinary) {
        rawMessages.push(
          JSON.parse(
            Buffer.isBuffer(data) ? data.toString("utf8") : String(data),
          ) as RealtimeServerMessage,
        );
      }
    });
    protocolSocket.on("close", (code, reason) => {
      rawClose = { code, reason: reason.toString() };
    });
    await new Promise<void>((resolve, reject) => {
      protocolSocket.once("open", () => resolve());
      protocolSocket.once("error", reject);
    });
    protocolSocket.send(
      JSON.stringify({
        type: "join",
        workspaceId: workspace.id,
        diagramId: first.id,
      }),
    );

    let firstTransports = 0;
    let secondTransports = 0;
    const firstEditor = createEditor(
      owner.user.id,
      owner.cookie,
      workspace.id,
      first.id,
      () => {
        firstTransports += 1;
      },
    );
    const secondEditor = createEditor(
      member.user.id,
      member.cookie,
      workspace.id,
      second.id,
      () => {
        secondTransports += 1;
      },
    );
    const preservedEditor = createEditor(
      owner.user.id,
      owner.cookie,
      other.id,
      preserved.id,
    );
    firstEditor.start();
    secondEditor.start();
    preservedEditor.start();
    try {
      await waitForEditorReady(firstEditor, 2);
      await waitForEditorReady(secondEditor, 2);
      await waitForEditorReady(preservedEditor, 2);
      await waitFor(() =>
        rawMessages.some((message) => message.type === "snapshot"),
      );
      expect(app.realtimeHub.memberCount(first.id)).toBe(2);
      expect(app.realtimeHub.memberCount(second.id)).toBe(1);
      expect(app.realtimeHub.memberCount(preserved.id)).toBe(1);

      // An edit is in flight on one affected diagram.
      const node = secondStart.document.nodes[0]!;
      secondEditor.enqueue(
        nodePropertyIntent(node, { field: "label", value: "Racing edit" })!,
      );

      const response = await deleteWorkspace(owner.cookie, workspace.id);
      expect(response.statusCode).toBe(204);

      const firstFinal = await waitFor(() => {
        const snapshot = firstEditor.getSnapshot();
        return snapshot.clientStatus === "unavailable" &&
          snapshot.unavailableReason === "diagram-deleted"
          ? snapshot
          : null;
      });
      const secondFinal = await waitFor(() => {
        const snapshot = secondEditor.getSnapshot();
        return snapshot.clientStatus === "unavailable" &&
          snapshot.unavailableReason === "diagram-deleted"
          ? snapshot
          : null;
      });
      for (const snapshot of [firstFinal, secondFinal]) {
        expect(snapshot.canEdit).toBe(false);
        expect(snapshot.saved).toBe(false);
        expect(snapshot.document).toBeNull();
        expect(snapshot.canReconnect).toBe(false);
        expect(snapshot.unavailableMessage).toBe(
          "Workspace no longer available.",
        );
        expect(snapshot.error).toMatchObject({
          kind: "deleted",
          code: "DELETED",
        });
      }
      await waitFor(() => rawClose !== null);
      expect(rawMessages).toContainEqual({
        type: "error",
        opId: null,
        error: {
          code: "DELETED",
          message: "Workspace no longer available.",
        },
      });
      expect(rawClose).toEqual({ code: 4404, reason: "Diagram deleted" });
      expect(app.realtimeHub.memberCount(first.id)).toBe(0);
      expect(app.realtimeHub.memberCount(second.id)).toBe(0);

      // The room in the other workspace stays connected and editable.
      expect(app.realtimeHub.memberCount(preserved.id)).toBe(1);
      const preservedSnapshot = preservedEditor.getSnapshot();
      expect(preservedSnapshot.clientStatus).toBe("ready");
      expect(preservedSnapshot.canEdit).toBe(true);
      const preservedStart = await waitForEditorReady(preservedEditor, 2);
      const preservedDocument = preservedStart.confirmed?.document;
      expect(preservedDocument).toBeDefined();
      const preservedNode = preservedDocument!.nodes[0]!;
      expect(
        preservedEditor.enqueue(
          nodePropertyIntent(preservedNode, {
            field: "label",
            value: "Still active",
          })!,
        ),
      ).toBe(true);
      const preservedSaved = await waitFor(() => {
        const snapshot = preservedEditor.getSnapshot();
        return snapshot.saved && snapshot.confirmedVersion === 3
          ? snapshot
          : null;
      });
      expect(preservedSaved.confirmed?.document.nodes[0]?.label).toBe(
        "Still active",
      );

      // No automatic reconnect loop for the evicted editors.
      const firstAfter = firstTransports;
      const secondAfter = secondTransports;
      await delay(120);
      expect(firstTransports).toBe(firstAfter);
      expect(secondTransports).toBe(secondAfter);
      expect(
        firstEditor.enqueue(
          nodePropertyIntent(node, {
            field: "label",
            value: "After delete",
          })!,
        ),
      ).toBe(false);

      // Late edits and saves cannot recreate the deleted diagrams.
      await expect(
        applyDiagramOperation(
          database.db,
          {
            diagramId: first.id,
            workspaceId: workspace.id,
            actorId: owner.user.id,
          },
          {
            opId: "late-operation",
            kind: "node.move",
            payload: { id: "node-router", position: { x: 1, y: 2 } },
          },
        ),
      ).rejects.toMatchObject({ name: "DiagramNotFoundError" });
      const latePut = await app.inject({
        method: "PUT",
        url: `/api/workspaces/${workspace.id}/diagrams/${first.id}`,
        headers: unsafeHeaders(owner.cookie),
        payload: { document: savedDocument(3) },
      });
      expect(latePut.statusCode).toBe(404);
      expect(await workspaceCounts(workspace.id)).toEqual({
        workspaces: 0,
        memberships: 0,
        diagrams: 0,
        threads: 0,
        replies: 0,
        revisions: 0,
        decisions: 0,
        receipts: 0,
      });
    } finally {
      firstEditor.stop();
      secondEditor.stop();
      preservedEditor.stop();
      protocolSocket.close();
    }
  });

  test("a client joining a room during deletion is evicted after commit", async () => {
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

    // Hold the diagram row lock so the workspace delete transaction commits
    // only after the client has joined the still-existing diagram.
    const blocker = await database.pool.connect();
    const editor = createEditor(
      member.user.id,
      member.cookie,
      workspace.id,
      diagram.id,
    );
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM diagrams WHERE id = $1 FOR UPDATE", [
        diagram.id,
      ]);
      const deletePromise = deleteWorkspace(owner.cookie, workspace.id);
      await waitForWaitingLock(1);

      editor.start();
      const ready = await waitForEditorReady(editor, 2);
      expect(ready.canEdit).toBe(true);
      expect(app.realtimeHub.memberCount(diagram.id)).toBe(1);

      await blocker.query("COMMIT");
      const response = await deletePromise;
      expect(response.statusCode).toBe(204);

      const final = await waitFor(() => {
        const snapshot = editor.getSnapshot();
        return snapshot.clientStatus === "unavailable" &&
          snapshot.unavailableReason === "diagram-deleted"
          ? snapshot
          : null;
      });
      expect(final.canEdit).toBe(false);
      expect(final.saved).toBe(false);
      expect(final.unavailableMessage).toBe("Workspace no longer available.");
      expect(app.realtimeHub.memberCount(diagram.id)).toBe(0);
      expect(await workspaceCounts(workspace.id)).toEqual({
        workspaces: 0,
        memberships: 0,
        diagrams: 0,
        threads: 0,
        replies: 0,
        revisions: 0,
        decisions: 0,
        receipts: 0,
      });
    } finally {
      editor.stop();
      await blocker.query("ROLLBACK").catch(() => undefined);
      blocker.release();
    }
  });

  test("concurrent diagram creation either commits before deletion and is removed or fails cleanly without orphans", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const first = await createWorkspace(owner.cookie, "Create first");
    const second = await createWorkspace(owner.cookie, "Delete first");

    // Creation queued first: it commits, then deletion cascades it away.
    {
      const blocker = await database.pool.connect();
      try {
        await blocker.query("BEGIN");
        await blocker.query(
          "SELECT id FROM workspaces WHERE id = $1 FOR UPDATE",
          [first.id],
        );
        const createPromise = app.inject({
          method: "POST",
          url: `/api/workspaces/${first.id}/diagrams`,
          headers: unsafeHeaders(owner.cookie),
          payload: { name: "Racing diagram" },
        });
        await waitForWaitingLock(1);
        const deletePromise = deleteWorkspace(owner.cookie, first.id);
        await waitForWaitingLock(2);
        await blocker.query("COMMIT");
        const [created, deleted] = await Promise.all([
          createPromise,
          deletePromise,
        ]);
        expect(created.statusCode).toBe(201);
        expect(deleted.statusCode).toBe(204);
        expect(await workspaceCounts(first.id)).toEqual({
          workspaces: 0,
          memberships: 0,
          diagrams: 0,
          threads: 0,
          replies: 0,
          revisions: 0,
          decisions: 0,
          receipts: 0,
        });
      } finally {
        await blocker.query("ROLLBACK").catch(() => undefined);
        blocker.release();
      }
    }

    // Deletion queued first: creation wakes to a missing workspace and returns
    // the same non-disclosing 404 without inserting a diagram.
    {
      const blocker = await database.pool.connect();
      try {
        await blocker.query("BEGIN");
        await blocker.query(
          "SELECT id FROM workspaces WHERE id = $1 FOR UPDATE",
          [second.id],
        );
        const deletePromise = deleteWorkspace(owner.cookie, second.id);
        await waitForWaitingLock(1);
        const createPromise = app.inject({
          method: "POST",
          url: `/api/workspaces/${second.id}/diagrams`,
          headers: unsafeHeaders(owner.cookie),
          payload: { name: "Too late diagram" },
        });
        await waitForWaitingLock(2);
        await blocker.query("COMMIT");
        const [deleted, created] = await Promise.all([
          deletePromise,
          createPromise,
        ]);
        expect(deleted.statusCode).toBe(204);
        expect(created.statusCode).toBe(404);
        expect(created.json()).toEqual({
          error: { code: "NOT_FOUND", message: "Workspace not found." },
        });
        expect(await workspaceCounts(second.id)).toEqual({
          workspaces: 0,
          memberships: 0,
          diagrams: 0,
          threads: 0,
          replies: 0,
          revisions: 0,
          decisions: 0,
          receipts: 0,
        });
      } finally {
        await blocker.query("ROLLBACK").catch(() => undefined);
        blocker.release();
      }
    }
  });

  test("a concurrent edit either commits before deletion and is removed or fails without orphan data", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const first = await createWorkspace(owner.cookie, "Edit first");
    const firstDiagram = await createDiagram(
      owner.cookie,
      first.id,
      "Topology",
    );
    await saveDocument(
      owner.cookie,
      first.id,
      firstDiagram.id,
      savedDocument(1),
    );
    const second = await createWorkspace(owner.cookie, "Delete first");
    const secondDiagram = await createDiagram(
      owner.cookie,
      second.id,
      "Topology",
    );
    await saveDocument(
      owner.cookie,
      second.id,
      secondDiagram.id,
      savedDocument(1),
    );

    // Edit queued first on the locked diagram row: it commits, then the
    // workspace delete cascades the edited diagram away.
    {
      const blocker = await database.pool.connect();
      try {
        await blocker.query("BEGIN");
        await blocker.query(
          "SELECT id FROM diagrams WHERE id = $1 FOR UPDATE",
          [firstDiagram.id],
        );
        const editPromise = app.inject({
          method: "PUT",
          url: `/api/workspaces/${first.id}/diagrams/${firstDiagram.id}`,
          headers: unsafeHeaders(owner.cookie),
          payload: { document: savedDocument(2) },
        });
        await waitForWaitingLock(1);
        const deletePromise = deleteWorkspace(owner.cookie, first.id);
        await waitForWaitingLock(2);
        await blocker.query("COMMIT");
        const [edited, deleted] = await Promise.all([
          editPromise,
          deletePromise,
        ]);
        expect(edited.statusCode).toBe(200);
        expect(deleted.statusCode).toBe(204);
        expect(await workspaceCounts(first.id)).toEqual({
          workspaces: 0,
          memberships: 0,
          diagrams: 0,
          threads: 0,
          replies: 0,
          revisions: 0,
          decisions: 0,
          receipts: 0,
        });
        expect(await diagramChildCounts(firstDiagram.id)).toEqual(EMPTY_COUNTS);
      } finally {
        await blocker.query("ROLLBACK").catch(() => undefined);
        blocker.release();
      }
    }

    // Deletion queued first on the locked diagram row: the edit wakes to a
    // missing diagram and fails without writing anything.
    {
      const blocker = await database.pool.connect();
      try {
        await blocker.query("BEGIN");
        await blocker.query(
          "SELECT id FROM diagrams WHERE id = $1 FOR UPDATE",
          [secondDiagram.id],
        );
        const deletePromise = deleteWorkspace(owner.cookie, second.id);
        await waitForWaitingLock(1);
        const editPromise = app.inject({
          method: "PUT",
          url: `/api/workspaces/${second.id}/diagrams/${secondDiagram.id}`,
          headers: unsafeHeaders(owner.cookie),
          payload: { document: savedDocument(2) },
        });
        await waitForWaitingLock(2);
        await blocker.query("COMMIT");
        const [deleted, edited] = await Promise.all([
          deletePromise,
          editPromise,
        ]);
        expect(deleted.statusCode).toBe(204);
        expect(edited.statusCode).toBe(404);
        expect(edited.json()).toEqual({
          error: { code: "NOT_FOUND", message: "Diagram not found." },
        });
        expect(await workspaceCounts(second.id)).toEqual({
          workspaces: 0,
          memberships: 0,
          diagrams: 0,
          threads: 0,
          replies: 0,
          revisions: 0,
          decisions: 0,
          receipts: 0,
        });
        expect(await diagramChildCounts(secondDiagram.id)).toEqual(
          EMPTY_COUNTS,
        );
      } finally {
        await blocker.query("ROLLBACK").catch(() => undefined);
        blocker.release();
      }
    }
  });
});
