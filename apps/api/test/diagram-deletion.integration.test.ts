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

function deleteDiagram(
  cookie: string | undefined,
  workspaceId: string,
  diagramId: string,
  headers: Record<string, string> = unsafeHeaders(cookie),
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "DELETE",
    url: `/api/workspaces/${workspaceId}/diagrams/${diagramId}`,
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
  expect(saved.version).toBe(2);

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

async function childCounts(diagramId: string) {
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

describe("diagram deletion", () => {
  test("owner permanently deletes one populated diagram and preserves workspace, members and a sibling diagram", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const workspace = await createWorkspace(owner.cookie, "Core Network");
    await addMember(owner.cookie, workspace.id, member.user.email);
    const target = await createDiagram(owner.cookie, workspace.id, "Delete me");
    const sibling = await createDiagram(owner.cookie, workspace.id, "Keep me");
    const targetData = await populateDiagram(
      owner.cookie,
      member.cookie,
      workspace.id,
      target.id,
      owner.user.id,
    );
    const siblingData = await populateDiagram(
      owner.cookie,
      member.cookie,
      workspace.id,
      sibling.id,
      owner.user.id,
    );

    expect(await childCounts(target.id)).toEqual({
      diagrams: 1,
      threads: 1,
      replies: 1,
      revisions: 1,
      decisions: 1,
      receipts: 1,
    });

    const response = await deleteDiagram(owner.cookie, workspace.id, target.id);
    expect(response.statusCode).toBe(204);
    expect(response.body).toBe("");

    expect(await childCounts(target.id)).toEqual({
      diagrams: 0,
      threads: 0,
      replies: 0,
      revisions: 0,
      decisions: 0,
      receipts: 0,
    });
    // The sibling retains every dependent record, including its reply and
    // decision linked to its own revision.
    expect(await childCounts(sibling.id)).toEqual({
      diagrams: 1,
      threads: 1,
      replies: 1,
      revisions: 1,
      decisions: 1,
      receipts: 1,
    });

    const siblingGet = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${sibling.id}`,
      headers: cookieHeader(member.cookie),
    });
    expect(siblingGet.statusCode).toBe(200);
    expect(siblingGet.json<{ diagram: DiagramDetail }>().diagram.name).toBe(
      "Keep me",
    );
    const siblingDecisions = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${sibling.id}/decisions`,
      headers: cookieHeader(owner.cookie),
    });
    expect(
      siblingDecisions.json<{ decisions: DiagramDecision[] }>().decisions[0],
    ).toMatchObject({
      id: siblingData.decision.id,
      revision: { id: siblingData.revision.id, name: "Before delete" },
    });
    const siblingThreads = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${sibling.id}/threads`,
      headers: cookieHeader(owner.cookie),
    });
    expect(
      siblingThreads.json<{ threads: CommentThread[] }>().threads[0],
    ).toMatchObject({
      id: siblingData.thread.id,
      replies: [{ id: siblingData.reply.id, body: "A reply on the thread" }],
    });

    const workspaceGet = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(workspaceGet.statusCode).toBe(200);
    const members = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/members`,
      headers: cookieHeader(owner.cookie),
    });
    expect(
      (members.json() as { members: Array<{ userId: string }> }).members,
    ).toHaveLength(2);
    const list = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams`,
      headers: cookieHeader(owner.cookie),
    });
    expect(
      (list.json() as { diagrams: Array<{ id: string }> }).diagrams.map(
        (diagram) => diagram.id,
      ),
    ).toEqual([sibling.id]);

    const missing = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${target.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({
      error: { code: "NOT_FOUND", message: "Diagram not found." },
    });
    const repeat = await deleteDiagram(owner.cookie, workspace.id, target.id);
    expect(repeat.statusCode).toBe(404);
    expect(repeat.json()).toEqual(missing.json());
    expect(targetData.decision.id).toBeTruthy();
  });

  test("rejects members and hides missing, outsider and mismatched pairs without deleting data", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const outsider = await registerUser("outsider@example.com", "Outsider");
    const workspace = await createWorkspace(owner.cookie, "Home");
    const other = await createWorkspace(owner.cookie, "Other");
    await addMember(owner.cookie, workspace.id, member.user.email);
    const diagram = await createDiagram(owner.cookie, workspace.id, "Locked");
    const populated = await populateDiagram(
      owner.cookie,
      member.cookie,
      workspace.id,
      diagram.id,
      owner.user.id,
    );

    const memberAttempt = await deleteDiagram(
      member.cookie,
      workspace.id,
      diagram.id,
    );
    expect(memberAttempt.statusCode).toBe(403);
    expect(memberAttempt.json()).toEqual({
      error: {
        code: "FORBIDDEN",
        message: "Only the workspace owner can perform this action.",
      },
    });

    const notFound = {
      error: { code: "NOT_FOUND", message: "Diagram not found." },
    };
    const outsiderAttempt = await deleteDiagram(
      outsider.cookie,
      workspace.id,
      diagram.id,
    );
    const missingAttempt = await deleteDiagram(
      owner.cookie,
      workspace.id,
      UNKNOWN_UUID,
    );
    const mismatchAttempt = await deleteDiagram(
      owner.cookie,
      other.id,
      diagram.id,
    );
    for (const attempt of [outsiderAttempt, missingAttempt, mismatchAttempt]) {
      expect(attempt.statusCode).toBe(404);
      expect(attempt.json()).toEqual(notFound);
    }

    const unauthenticated = await deleteDiagram(
      undefined,
      workspace.id,
      diagram.id,
      { origin: TEST_ORIGIN, "content-type": "application/json" },
    );
    expect(unauthenticated.statusCode).toBe(401);
    expect(unauthenticated.json()).toEqual({
      error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
    });

    const badOrigin = await deleteDiagram(
      owner.cookie,
      workspace.id,
      diagram.id,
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

    const invalidIds = await deleteDiagram(owner.cookie, "bad", "worse");
    expect(invalidIds.statusCode).toBe(400);
    expect(invalidIds.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: {
          workspaceId: expect.any(String),
          diagramId: expect.any(String),
        },
      },
    });

    // Every rejected attempt leaves the diagram and all dependent rows intact.
    expect(await childCounts(diagram.id)).toEqual({
      diagrams: 1,
      threads: 1,
      replies: 1,
      revisions: 1,
      decisions: 1,
      receipts: 1,
    });
    const fetched = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(fetched.statusCode).toBe(200);
    expect(fetched.json<{ diagram: DiagramDetail }>().diagram.name).toBe(
      "Locked",
    );
    expect(populated.decision.id).toBeTruthy();
  });

  test("evicts active realtime clients with a terminal DELETED error and close code, and never reconnects", async () => {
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

    // Capture the raw protocol frames and close code for one client.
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
        diagramId: diagram.id,
      }),
    );

    let ownerTransports = 0;
    let memberTransports = 0;
    const ownerEditor = createEditor(
      owner.user.id,
      owner.cookie,
      workspace.id,
      diagram.id,
      () => {
        ownerTransports += 1;
      },
    );
    const memberEditor = createEditor(
      member.user.id,
      member.cookie,
      workspace.id,
      diagram.id,
      () => {
        memberTransports += 1;
      },
    );
    ownerEditor.start();
    memberEditor.start();
    try {
      await waitForEditorReady(ownerEditor, 2);
      await waitForEditorReady(memberEditor, 2);
      await waitFor(() =>
        rawMessages.some((message) => message.type === "snapshot"),
      );
      expect(app.realtimeHub.memberCount(diagram.id)).toBe(3);

      // An edit is in flight while the owner deletes the diagram.
      const node = start.document.nodes[0]!;
      memberEditor.enqueue(
        nodePropertyIntent(node, { field: "label", value: "Racing edit" })!,
      );
      const response = await deleteDiagram(
        owner.cookie,
        workspace.id,
        diagram.id,
      );
      expect(response.statusCode).toBe(204);

      const ownerFinal = await waitFor(() => {
        const snapshot = ownerEditor.getSnapshot();
        return snapshot.clientStatus === "unavailable" &&
          snapshot.unavailableReason === "diagram-deleted"
          ? snapshot
          : null;
      });
      const memberFinal = await waitFor(() => {
        const snapshot = memberEditor.getSnapshot();
        return snapshot.clientStatus === "unavailable" &&
          snapshot.unavailableReason === "diagram-deleted"
          ? snapshot
          : null;
      });
      for (const snapshot of [ownerFinal, memberFinal]) {
        expect(snapshot.canEdit).toBe(false);
        expect(snapshot.saved).toBe(false);
        expect(snapshot.document).toBeNull();
        expect(snapshot.canReconnect).toBe(false);
        expect(snapshot.error).toMatchObject({
          kind: "deleted",
          code: "DELETED",
        });
      }
      await waitFor(() => rawClose !== null);
      expect(rawMessages).toContainEqual({
        type: "error",
        opId: null,
        error: { code: "DELETED", message: "Diagram no longer available." },
      });
      expect(rawClose).toEqual({ code: 4404, reason: "Diagram deleted" });
      expect(app.realtimeHub.memberCount(diagram.id)).toBe(0);
      await waitFor(() => app.realtimeHub.roomCount() === 0);

      // No automatic reconnect loop: the terminal close must not create a
      // new transport for these editors.
      const ownerAfter = ownerTransports;
      const memberAfter = memberTransports;
      await delay(120);
      expect(ownerTransports).toBe(ownerAfter);
      expect(memberTransports).toBe(memberAfter);
      expect(ownerEditor.getSnapshot().clientStatus).toBe("unavailable");
      expect(memberEditor.getSnapshot().clientStatus).toBe("unavailable");
      expect(
        ownerEditor.enqueue(
          nodePropertyIntent(node, {
            field: "label",
            value: "After delete",
          })!,
        ),
      ).toBe(false);
      expect(ownerEditor.getSnapshot().saved).toBe(false);

      // A late edit can never recreate the diagram.
      await expect(
        applyDiagramOperation(
          database.db,
          {
            diagramId: diagram.id,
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
        url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`,
        headers: unsafeHeaders(owner.cookie),
        payload: { document: savedDocument(3) },
      });
      expect(latePut.statusCode).toBe(404);
      expect(await childCounts(diagram.id)).toEqual({
        diagrams: 0,
        threads: 0,
        replies: 0,
        revisions: 0,
        decisions: 0,
        receipts: 0,
      });
    } finally {
      ownerEditor.stop();
      memberEditor.stop();
      protocolSocket.close();
    }
  });

  test("a failed delete transaction keeps the diagram, its records and the live room intact", async () => {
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
        `CREATE OR REPLACE FUNCTION parley_test_block_delete() RETURNS trigger AS $$ BEGIN IF OLD.id = '${diagram.id}'::uuid THEN RAISE EXCEPTION 'blocked delete'; END IF; RETURN OLD; END; $$ LANGUAGE plpgsql`,
      );
      await database.pool.query(
        `CREATE TRIGGER parley_test_block_delete BEFORE DELETE ON diagrams FOR EACH ROW EXECUTE FUNCTION parley_test_block_delete()`,
      );

      const failed = await deleteDiagram(
        owner.cookie,
        workspace.id,
        diagram.id,
      );
      expect(failed.statusCode).toBe(500);
      expect(failed.json()).toEqual({
        error: { code: "INTERNAL_ERROR", message: "Unexpected server error." },
      });
      expect(await childCounts(diagram.id)).toEqual({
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
      expect(editor.getSnapshot().confirmedVersion).toBe(2);

      // The live room still accepts committed edits after the failed delete.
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
        "DROP TRIGGER IF EXISTS parley_test_block_delete ON diagrams",
      );
      await database.pool.query(
        "DROP FUNCTION IF EXISTS parley_test_block_delete()",
      );
    }
  });
});
