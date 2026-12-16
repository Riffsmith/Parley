import type { FastifyInstance, LightMyRequestResponse } from "fastify";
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
  DiagramDetail,
  DiagramDocument,
  ThreadReply,
  WorkspaceSummary,
} from "@parley/shared";
import { createApp } from "../src/app.ts";
import { applyDiagramOperation } from "../src/diagrams/service.ts";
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

beforeAll(async () => {
  database = await createTestDatabase();
});

afterAll(async () => {
  await database.close();
});

beforeEach(async () => {
  await clearTestData(database);
  // A fresh app per test resets the in-process auth rate limiter.
  app = createApp({ config: testConfig(database.url), database: database.db });
  await app.ready();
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
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/members`,
    headers: unsafeHeaders(ownerCookie),
    payload: { email },
  });
}

function savedDocument(version: number): DiagramDocument {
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
    edges: [
      { id: "link-1", source: "node-core", target: "node-edge", label: "peer" },
    ],
  };
}

function threadsUrl(workspaceId: string, diagramId: string): string {
  return `/api/workspaces/${workspaceId}/diagrams/${diagramId}/threads`;
}

function replyUrl(
  workspaceId: string,
  diagramId: string,
  threadId: string,
): string {
  return `${threadsUrl(workspaceId, diagramId)}/${threadId}/replies`;
}

function resolveUrl(
  workspaceId: string,
  diagramId: string,
  threadId: string,
): string {
  return `${threadsUrl(workspaceId, diagramId)}/${threadId}/resolve`;
}

function getThreads(
  cookie: string,
  workspaceId: string,
  diagramId: string,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "GET",
    url: threadsUrl(workspaceId, diagramId),
    headers: cookieHeader(cookie),
  });
}

function startThread(
  cookie: string,
  workspaceId: string,
  diagramId: string,
  payload: unknown,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "POST",
    url: threadsUrl(workspaceId, diagramId),
    headers: unsafeHeaders(cookie),
    payload,
  });
}

function postReply(
  cookie: string,
  workspaceId: string,
  diagramId: string,
  threadId: string,
  payload: unknown,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "POST",
    url: replyUrl(workspaceId, diagramId, threadId),
    headers: unsafeHeaders(cookie),
    payload,
  });
}

function resolveThread(
  cookie: string,
  workspaceId: string,
  diagramId: string,
  threadId: string,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "POST",
    url: resolveUrl(workspaceId, diagramId, threadId),
    headers: unsafeHeaders(cookie),
    payload: {},
  });
}

function expectIsoTimestamp(value: string): void {
  expect(typeof value).toBe("string");
  expect(new Date(value).toISOString()).toBe(value);
}

async function readDiagramRow(diagramId: string): Promise<{
  document: DiagramDocument;
  version: number;
  updated_at: Date;
}> {
  const rows = await database.pool.query<{
    document: DiagramDocument;
    version: number;
    updated_at: Date;
  }>("SELECT document, version, updated_at FROM diagrams WHERE id = $1", [
    diagramId,
  ]);
  expect(rows.rowCount).toBe(1);
  return rows.rows[0]!;
}

async function receiptCount(): Promise<number> {
  const rows = await database.pool.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM diagram_operation_receipts",
  );
  return rows.rows[0]!.count;
}

/** Owner and member share a workspace whose diagram holds two nodes and one edge. */
async function collaboratorFixture() {
  const owner = await registerUser("owner@example.com", "Owner");
  const member = await registerUser("member@example.com", "Member");
  const workspace = await createWorkspace(owner.cookie, "Core Network");
  expect(
    (await addMember(owner.cookie, workspace.id, member.user.email)).statusCode,
  ).toBe(201);
  const diagram = await createDiagram(owner.cookie, workspace.id, "Topology");
  const save = await app.inject({
    method: "PUT",
    url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`,
    headers: unsafeHeaders(owner.cookie),
    payload: { document: savedDocument(1) },
  });
  expect(save.statusCode).toBe(200);
  const saved = (save.json() as { diagram: DiagramDetail }).diagram;
  return { owner, member, workspace, diagram, saved };
}

describe("contextual comment threads (S8A)", () => {
  test("a member starts a node thread, the other participant replies, a member resolves it, and a fresh read returns the whole discussion", async () => {
    const { owner, member, workspace, diagram } = await collaboratorFixture();

    // Owner starts a thread anchored to the Core router node.
    const created = await startThread(owner.cookie, workspace.id, diagram.id, {
      anchorKind: "node",
      anchorId: "node-core",
      body: "Should the core be a router device?",
    });
    expect(created.statusCode).toBe(201);
    const thread = (created.json() as { thread: CommentThread }).thread;
    expect(thread.diagramId).toBe(diagram.id);
    expect(thread.anchor).toEqual({
      kind: "node",
      id: "node-core",
      label: "Core router",
    });
    expect(thread.anchorAvailable).toBe(true);
    expect(thread.author).toEqual({
      id: owner.user.id,
      displayName: "Owner",
    });
    expect(thread.body).toBe("Should the core be a router device?");
    expect(thread.resolvedAt).toBeNull();
    expect(thread.resolvedBy).toBeNull();
    expect(thread.replies).toEqual([]);
    expectIsoTimestamp(thread.createdAt);

    // The member replies; replies list the original thread author too.
    const replied = await postReply(
      member.cookie,
      workspace.id,
      diagram.id,
      thread.id,
      { body: "It should be a router, yes." },
    );
    expect(replied.statusCode).toBe(201);
    const reply = (replied.json() as { reply: ThreadReply }).reply;
    expect(reply).toEqual({
      id: expect.any(String),
      threadId: thread.id,
      author: { id: member.user.id, displayName: "Member" },
      body: "It should be a router, yes.",
      createdAt: expect.any(String),
    });
    expectIsoTimestamp(reply.createdAt);

    // The member (any workspace participant) resolves the owner's thread.
    const resolved = await resolveThread(
      member.cookie,
      workspace.id,
      diagram.id,
      thread.id,
    );
    expect(resolved.statusCode).toBe(200);
    const resolvedThread = (resolved.json() as { thread: CommentThread })
      .thread;
    expect(resolvedThread.resolvedAt).toEqual(expect.any(String));
    expectIsoTimestamp(resolvedThread.resolvedAt as string);
    expect(resolvedThread.resolvedBy).toBe(member.user.id);

    // A fresh read (as the other participant) returns the full discussion.
    const listed = await getThreads(member.cookie, workspace.id, diagram.id);
    expect(listed.statusCode).toBe(200);
    const { threads } = listed.json() as { threads: CommentThread[] };
    expect(threads).toHaveLength(1);
    expect(threads[0]).toEqual({
      id: thread.id,
      diagramId: diagram.id,
      anchor: { kind: "node", id: "node-core", label: "Core router" },
      anchorAvailable: true,
      author: { id: owner.user.id, displayName: "Owner" },
      body: "Should the core be a router device?",
      resolvedAt: resolvedThread.resolvedAt,
      resolvedBy: member.user.id,
      createdAt: thread.createdAt,
      replies: [reply],
    });
  });

  test("orders threads oldest first and replies oldest first", async () => {
    const { owner, member, workspace, diagram } = await collaboratorFixture();
    const first = await startThread(owner.cookie, workspace.id, diagram.id, {
      anchorKind: "node",
      anchorId: "node-core",
      body: "First question",
    });
    const second = await startThread(member.cookie, workspace.id, diagram.id, {
      anchorKind: "edge",
      anchorId: "link-1",
      body: "Second question",
    });
    expect([first.statusCode, second.statusCode]).toEqual([201, 201]);
    const firstThread = (first.json() as { thread: CommentThread }).thread;
    const secondThread = (second.json() as { thread: CommentThread }).thread;

    const ownerReply = await postReply(
      owner.cookie,
      workspace.id,
      diagram.id,
      firstThread.id,
      { body: "Owner note" },
    );
    const memberReply = await postReply(
      member.cookie,
      workspace.id,
      diagram.id,
      firstThread.id,
      { body: "Member note" },
    );
    expect([ownerReply.statusCode, memberReply.statusCode]).toEqual([201, 201]);

    const listed = await getThreads(member.cookie, workspace.id, diagram.id);
    const threads = (listed.json() as { threads: CommentThread[] }).threads;
    expect(threads.map((thread) => thread.id)).toEqual([
      firstThread.id,
      secondThread.id,
    ]);
    expect(threads.map((thread) => thread.createdAt)).toEqual(
      [...threads.map((thread) => thread.createdAt)].sort(),
    );
    expect(threads[0]!.replies.map((reply) => reply.body)).toEqual([
      "Owner note",
      "Member note",
    ]);
    expect(threads[1]!.replies).toEqual([]);
  });

  test("creating, replying and resolving never change the graph, its version or operation receipts", async () => {
    const { owner, workspace, diagram, saved } = await collaboratorFixture();
    const before = await readDiagramRow(diagram.id);
    const receiptsBefore = await receiptCount();

    const threadResponse = await startThread(
      owner.cookie,
      workspace.id,
      diagram.id,
      { anchorKind: "node", anchorId: "node-core", body: "Question" },
    );
    expect(threadResponse.statusCode).toBe(201);
    const thread = (threadResponse.json() as { thread: CommentThread }).thread;
    expect(
      (
        await postReply(owner.cookie, workspace.id, diagram.id, thread.id, {
          body: "Reply",
        })
      ).statusCode,
    ).toBe(201);
    expect(
      (await resolveThread(owner.cookie, workspace.id, diagram.id, thread.id))
        .statusCode,
    ).toBe(200);

    const after = await readDiagramRow(diagram.id);
    expect(after.version).toBe(before.version);
    expect(after.version).toBe(saved.version);
    expect(after.document).toEqual(saved.document);
    expect(after.updated_at.toISOString()).toBe(
      before.updated_at.toISOString(),
    );
    expect(await receiptCount()).toBe(receiptsBefore);

    // The diagram detail endpoint agrees with the row.
    const detail = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(detail.statusCode).toBe(200);
    const diagramDetail = (detail.json() as { diagram: DiagramDetail }).diagram;
    expect(diagramDetail.version).toBe(saved.version);
    expect(diagramDetail.document).toEqual(saved.document);
  });

  test("deleting the anchored node through the real operation path reports both node and incident-edge anchors unavailable while discussions, replies and resolution survive", async () => {
    const { owner, member, workspace, diagram } = await collaboratorFixture();

    const nodeThreadResponse = await startThread(
      owner.cookie,
      workspace.id,
      diagram.id,
      { anchorKind: "node", anchorId: "node-core", body: "Core question" },
    );
    const edgeThreadResponse = await startThread(
      member.cookie,
      workspace.id,
      diagram.id,
      { anchorKind: "edge", anchorId: "link-1", body: "Link question" },
    );
    expect([
      nodeThreadResponse.statusCode,
      edgeThreadResponse.statusCode,
    ]).toEqual([201, 201]);
    const nodeThread = (nodeThreadResponse.json() as { thread: CommentThread })
      .thread;
    const edgeThread = (edgeThreadResponse.json() as { thread: CommentThread })
      .thread;
    const memberReply = (
      (
        await postReply(
          member.cookie,
          workspace.id,
          diagram.id,
          nodeThread.id,
          { body: "Reply before deletion" },
        )
      ).json() as { reply: ThreadReply }
    ).reply;
    const resolved = await resolveThread(
      member.cookie,
      workspace.id,
      diagram.id,
      nodeThread.id,
    );
    expect(resolved.statusCode).toBe(200);
    const resolvedAt = (resolved.json() as { thread: CommentThread }).thread
      .resolvedAt;

    // Delete the anchored node through the committed S5A operation service —
    // the same locked write path the socket transport uses. The removal also
    // drops the incident edge link-1.
    const removal = await applyDiagramOperation(
      database.db,
      {
        diagramId: diagram.id,
        actorId: owner.user.id,
        workspaceId: workspace.id,
      },
      {
        opId: "remove-core",
        kind: "node.delete",
        payload: { id: "node-core" },
      },
    );
    expect(removal.replayed).toBe(false);

    const listed = await getThreads(member.cookie, workspace.id, diagram.id);
    expect(listed.statusCode).toBe(200);
    const threads = (listed.json() as { threads: CommentThread[] }).threads;
    expect(threads).toHaveLength(2);
    const removedNodeThread = threads.find(
      (thread) => thread.id === nodeThread.id,
    );
    const removedEdgeThread = threads.find(
      (thread) => thread.id === edgeThread.id,
    );
    expect(removedNodeThread).toEqual({
      id: nodeThread.id,
      diagramId: diagram.id,
      anchor: { kind: "node", id: "node-core", label: "Core router" },
      anchorAvailable: false,
      author: { id: owner.user.id, displayName: "Owner" },
      body: "Core question",
      resolvedAt,
      resolvedBy: member.user.id,
      createdAt: nodeThread.createdAt,
      replies: [memberReply],
    });
    expect(removedEdgeThread).toMatchObject({
      id: edgeThread.id,
      anchor: { kind: "edge", id: "link-1", label: "peer" },
      anchorAvailable: false,
      resolvedAt: null,
      replies: [],
    });

    // Threads anchored to deleted elements remain replyable.
    const lateReply = await postReply(
      owner.cookie,
      workspace.id,
      diagram.id,
      edgeThread.id,
      { body: "Still readable after deletion" },
    );
    expect(lateReply.statusCode).toBe(201);

    // The graph moved to version 3 exactly once, and comment rows survived.
    const row = await readDiagramRow(diagram.id);
    expect(row.version).toBe(3);
    expect(row.document.nodes.map((node) => node.id)).toEqual(["node-edge"]);
    expect(row.document.edges).toEqual([]);
  });

  test("deleting only the anchored edge leaves the thread readable and unavailable without touching node threads", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();
    const edgeThreadResponse = await startThread(
      owner.cookie,
      workspace.id,
      diagram.id,
      { anchorKind: "edge", anchorId: "link-1", body: "Why peer?" },
    );
    expect(edgeThreadResponse.statusCode).toBe(201);
    const edgeThread = (edgeThreadResponse.json() as { thread: CommentThread })
      .thread;
    const nodeThreadResponse = await startThread(
      owner.cookie,
      workspace.id,
      diagram.id,
      {
        anchorKind: "node",
        anchorId: "node-edge",
        body: "Edge device question",
      },
    );
    expect(nodeThreadResponse.statusCode).toBe(201);

    const removal = await applyDiagramOperation(
      database.db,
      {
        diagramId: diagram.id,
        actorId: owner.user.id,
        workspaceId: workspace.id,
      },
      { opId: "remove-link", kind: "edge.delete", payload: { id: "link-1" } },
    );
    expect(removal.replayed).toBe(false);

    const threads = (
      (await getThreads(owner.cookie, workspace.id, diagram.id)).json() as {
        threads: CommentThread[];
      }
    ).threads;
    expect(threads).toHaveLength(2);
    expect(threads.find((thread) => thread.id === edgeThread.id)).toMatchObject(
      {
        anchorAvailable: false,
        body: "Why peer?",
      },
    );
    expect(threads.find((thread) => thread.id !== edgeThread.id)).toMatchObject(
      {
        anchorAvailable: true,
        anchor: { kind: "node", id: "node-edge" },
      },
    );
  });

  test("rejects anchors that are absent, of the wrong kind, or described with an invalid body", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();

    // Unknown element id.
    const missing = await startThread(owner.cookie, workspace.id, diagram.id, {
      anchorKind: "node",
      anchorId: "ghost",
      body: "Question",
    });
    expect(missing.statusCode).toBe(400);
    expect(missing.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: {
          anchorId: "Anchor the thread to an element in this diagram.",
        },
      },
    });

    // The id exists but as the other anchor kind.
    const wrongKind = await startThread(
      owner.cookie,
      workspace.id,
      diagram.id,
      {
        anchorKind: "edge",
        anchorId: "node-core",
        body: "Question",
      },
    );
    expect(wrongKind.statusCode).toBe(400);
    expect(wrongKind.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: { anchorId: expect.any(String) },
      },
    });
    const nodeAsEdge = await startThread(
      owner.cookie,
      workspace.id,
      diagram.id,
      {
        anchorKind: "node",
        anchorId: "link-1",
        body: "Question",
      },
    );
    expect(nodeAsEdge.statusCode).toBe(400);

    // Deleted first, then anchored against: the anchor check is evaluated
    // against the current committed graph, not the creation-time graph.
    await applyDiagramOperation(
      database.db,
      {
        diagramId: diagram.id,
        actorId: owner.user.id,
        workspaceId: workspace.id,
      },
      { opId: "remove-edge", kind: "edge.delete", payload: { id: "link-1" } },
    );
    const afterDelete = await startThread(
      owner.cookie,
      workspace.id,
      diagram.id,
      { anchorKind: "edge", anchorId: "link-1", body: "Question" },
    );
    expect(afterDelete.statusCode).toBe(400);

    // No thread was created by any failed attempt.
    const threads = (
      (await getThreads(owner.cookie, workspace.id, diagram.id)).json() as {
        threads: CommentThread[];
      }
    ).threads;
    expect(threads).toEqual([]);
  });

  test("applies the per-diagram thread and per-thread reply bounds", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();

    // Seed the thread cap directly in SQL (bounded test cost); the service
    // must still enforce the documented limit on the next create.
    await database.pool.query(
      `INSERT INTO diagram_threads (diagram_id, created_by, anchor_kind, anchor_id, anchor_label, body)
       SELECT $1, $2, 'node', 'node-core', 'Core router', 'Seeded thread ' || g
       FROM generate_series(1, 200) AS g`,
      [diagram.id, owner.user.id],
    );
    const capped = await startThread(owner.cookie, workspace.id, diagram.id, {
      anchorKind: "node",
      anchorId: "node-core",
      body: "One thread too many",
    });
    expect(capped.statusCode).toBe(400);
    expect(capped.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: {
          form: "This diagram has reached the maximum of 200 threads.",
        },
      },
    });

    // The cap holds under concurrency: two creates racing at 199 threads
    // serialize on the diagram write lock, so exactly one commits and the
    // other observes the exhausted cap.
    const nearCap = await createDiagram(owner.cookie, workspace.id, "Near cap");
    const nearCapSave = await app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/diagrams/${nearCap.id}`,
      headers: unsafeHeaders(owner.cookie),
      payload: { document: savedDocument(1) },
    });
    expect(nearCapSave.statusCode).toBe(200);
    await database.pool.query(
      `INSERT INTO diagram_threads (diagram_id, created_by, anchor_kind, anchor_id, anchor_label, body)
       SELECT $1, $2, 'node', 'node-core', 'Core router', 'Seeded thread ' || g
       FROM generate_series(1, 199) AS g`,
      [nearCap.id, owner.user.id],
    );
    const racing = await Promise.all([
      startThread(owner.cookie, workspace.id, nearCap.id, {
        anchorKind: "node",
        anchorId: "node-core",
        body: "Racing thread one",
      }),
      startThread(owner.cookie, workspace.id, nearCap.id, {
        anchorKind: "node",
        anchorId: "node-core",
        body: "Racing thread two",
      }),
    ]);
    expect(racing.map((response) => response.statusCode).sort()).toEqual([
      201, 400,
    ]);
    const nearCapCount = await database.pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM diagram_threads WHERE diagram_id = $1",
      [nearCap.id],
    );
    expect(nearCapCount.rows[0]!.count).toBe(200);

    // Reply cap: a second diagram with a saved graph, one thread and 200 replies.
    const diagramResponse = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/diagrams`,
      headers: unsafeHeaders(owner.cookie),
      payload: { name: "Second diagram" },
    });
    const secondDiagram = (diagramResponse.json() as { diagram: DiagramDetail })
      .diagram;
    const secondSave = await app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/diagrams/${secondDiagram.id}`,
      headers: unsafeHeaders(owner.cookie),
      payload: { document: savedDocument(1) },
    });
    expect(secondSave.statusCode).toBe(200);
    const seed = await startThread(
      owner.cookie,
      workspace.id,
      secondDiagram.id,
      { anchorKind: "node", anchorId: "node-core", body: "Cap thread" },
    );
    expect(seed.statusCode).toBe(201);
    const seededThread = (seed.json() as { thread: CommentThread }).thread;
    await database.pool.query(
      `INSERT INTO diagram_thread_replies (thread_id, created_by, body)
       SELECT $1, $2, 'Seeded reply ' || g FROM generate_series(1, 200) AS g`,
      [seededThread.id, owner.user.id],
    );
    const cappedReply = await postReply(
      owner.cookie,
      workspace.id,
      secondDiagram.id,
      seededThread.id,
      { body: "One reply too many" },
    );
    expect(cappedReply.statusCode).toBe(400);
    expect(cappedReply.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: {
          form: "This thread has reached the maximum of 200 replies.",
        },
      },
    });
  });

  test("resolution is idempotent and keeps the original resolver and timestamp", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();
    const threadResponse = await startThread(
      owner.cookie,
      workspace.id,
      diagram.id,
      { anchorKind: "node", anchorId: "node-core", body: "Question" },
    );
    const thread = (threadResponse.json() as { thread: CommentThread }).thread;
    const first = await resolveThread(
      owner.cookie,
      workspace.id,
      diagram.id,
      thread.id,
    );
    expect(first.statusCode).toBe(200);
    const firstThread = (first.json() as { thread: CommentThread }).thread;
    const second = await resolveThread(
      owner.cookie,
      workspace.id,
      diagram.id,
      thread.id,
    );
    expect(second.statusCode).toBe(200);
    const secondThread = (second.json() as { thread: CommentThread }).thread;
    expect(secondThread.resolvedAt).toBe(firstThread.resolvedAt);
    expect(secondThread.resolvedBy).toBe(firstThread.resolvedBy);
    expect(firstThread.resolvedBy).toBe(owner.user.id);
  });

  test("offers no reopen route", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();
    const threadResponse = await startThread(
      owner.cookie,
      workspace.id,
      diagram.id,
      { anchorKind: "node", anchorId: "node-core", body: "Question" },
    );
    const thread = (threadResponse.json() as { thread: CommentThread }).thread;
    const reopen = await app.inject({
      method: "POST",
      url: `${threadsUrl(workspace.id, diagram.id)}/${thread.id}/reopen`,
      headers: unsafeHeaders(owner.cookie),
      payload: {},
    });
    expect(reopen.statusCode).toBe(404);
    expect(reopen.json()).toEqual({
      error: { code: "NOT_FOUND", message: "Resource not found." },
    });
  });

  test("returns identical 404s for outsiders, missing diagrams and mismatched workspace/diagram pairs on every comment route", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();
    const outsider = await registerUser("outsider@example.com", "Outsider");
    const other = await createWorkspace(owner.cookie, "Other");

    const outsiderList = await getThreads(
      outsider.cookie,
      workspace.id,
      diagram.id,
    );
    const missingList = await getThreads(
      owner.cookie,
      workspace.id,
      UNKNOWN_UUID,
    );
    // The owner belongs to both workspaces, so only the mismatched pair
    // separates the diagram from its parent workspace identifier.
    const mismatchList = await getThreads(owner.cookie, other.id, diagram.id);
    const expected = {
      error: { code: "NOT_FOUND", message: "Diagram not found." },
    };
    for (const response of [outsiderList, missingList, mismatchList]) {
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual(expected);
    }

    const outsiderCreate = await startThread(
      outsider.cookie,
      workspace.id,
      diagram.id,
      { anchorKind: "node", anchorId: "node-core", body: "Question" },
    );
    const mismatchCreate = await startThread(
      owner.cookie,
      other.id,
      diagram.id,
      {
        anchorKind: "node",
        anchorId: "node-core",
        body: "Question",
      },
    );
    for (const response of [outsiderCreate, mismatchCreate]) {
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual(expected);
    }

    // Reply and resolve against a fake thread id stay non-disclosing too.
    const outsiderReply = await postReply(
      outsider.cookie,
      workspace.id,
      diagram.id,
      UNKNOWN_UUID,
      { body: "Reply" },
    );
    const mismatchReply = await postReply(
      owner.cookie,
      other.id,
      diagram.id,
      UNKNOWN_UUID,
      { body: "Reply" },
    );
    const outsiderResolve = await resolveThread(
      outsider.cookie,
      workspace.id,
      diagram.id,
      UNKNOWN_UUID,
    );
    for (const response of [outsiderReply, mismatchReply, outsiderResolve]) {
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual(expected);
    }

    // Nothing was created by any denied request.
    const threads = (
      (await getThreads(owner.cookie, workspace.id, diagram.id)).json() as {
        threads: CommentThread[];
      }
    ).threads;
    expect(threads).toEqual([]);
  });

  test("never leaks another diagram's thread through a mismatched route", async () => {
    const { owner, member, workspace } = await collaboratorFixture();
    const first = await createDiagram(owner.cookie, workspace.id, "First");
    const second = await createDiagram(owner.cookie, workspace.id, "Second");
    const saveOne = await app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/diagrams/${first.id}`,
      headers: unsafeHeaders(owner.cookie),
      payload: { document: savedDocument(1) },
    });
    expect(saveOne.statusCode).toBe(200);

    const threadResponse = await startThread(
      owner.cookie,
      workspace.id,
      first.id,
      {
        anchorKind: "node",
        anchorId: "node-core",
        body: "First diagram thread",
      },
    );
    expect(threadResponse.statusCode).toBe(201);
    const thread = (threadResponse.json() as { thread: CommentThread }).thread;

    // Addressing the real thread through the second diagram's route is the
    // same non-disclosing miss as an unknown id.
    const mismatchReply = await postReply(
      owner.cookie,
      workspace.id,
      second.id,
      thread.id,
      { body: "Reply" },
    );
    const mismatchResolve = await resolveThread(
      member.cookie,
      workspace.id,
      second.id,
      thread.id,
    );
    const expected = {
      error: { code: "NOT_FOUND", message: "Thread not found." },
    };
    expect(mismatchReply.statusCode).toBe(404);
    expect(mismatchReply.json()).toEqual(expected);
    expect(mismatchResolve.statusCode).toBe(404);
    expect(mismatchResolve.json()).toEqual(expected);

    // The second diagram's list never contains the first diagram's thread,
    // and the first diagram still returns it unchanged.
    const secondList = await getThreads(owner.cookie, workspace.id, second.id);
    expect((secondList.json() as { threads: CommentThread[] }).threads).toEqual(
      [],
    );
    const firstList = await getThreads(member.cookie, workspace.id, first.id);
    const firstThreads = (firstList.json() as { threads: CommentThread[] })
      .threads;
    expect(firstThreads.map((entry) => entry.id)).toEqual([thread.id]);
    expect(firstThreads[0]!.replies).toEqual([]);
  });

  test("rejects malformed route identifiers with per-field validation errors", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();
    const malformed = "not-a-uuid";

    const list = await app.inject({
      method: "GET",
      url: `/api/workspaces/${malformed}/diagrams/${diagram.id}/threads`,
      headers: cookieHeader(owner.cookie),
    });
    expect(list.statusCode).toBe(400);
    expect(list.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: { workspaceId: "Enter a valid identifier." },
      },
    });

    const create = await startThread(owner.cookie, workspace.id, malformed, {
      anchorKind: "node",
      anchorId: "node-core",
      body: "Question",
    });
    expect(create.statusCode).toBe(400);
    expect(create.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: { diagramId: "Enter a valid identifier." },
      },
    });

    const reply = await postReply(
      owner.cookie,
      workspace.id,
      diagram.id,
      malformed,
      { body: "Reply" },
    );
    expect(reply.statusCode).toBe(400);
    expect(reply.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: { threadId: "Enter a valid identifier." },
      },
    });

    const resolveResponse = await resolveThread(
      owner.cookie,
      malformed,
      diagram.id,
      malformed,
    );
    expect(resolveResponse.statusCode).toBe(400);
    expect(
      (
        resolveResponse.json() as {
          error: { fieldErrors: Record<string, string> };
        }
      ).error.fieldErrors,
    ).toEqual({
      workspaceId: "Enter a valid identifier.",
      threadId: "Enter a valid identifier.",
    });
  });

  test("rejects invalid comment bodies with field errors", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();
    const invalidPayloads: unknown[] = [
      { anchorId: "node-core", body: "Question" },
      { anchorKind: "node", body: "Question" },
      { anchorKind: "node", anchorId: "", body: "Question" },
      { anchorKind: "node", anchorId: "node-core" },
      { anchorKind: "node", anchorId: "node-core", body: "" },
      { anchorKind: "node", anchorId: "node-core", body: "   " },
      { anchorKind: "node", anchorId: "node-core", body: 7 },
      {
        anchorKind: "node",
        anchorId: "node-core",
        body: "x".repeat(2001),
      },
      {
        anchorKind: "node",
        anchorId: "node-core",
        body: "Question",
        sticky: true,
      },
      // A raw JSON string body parses to a string, which the validator rejects.
      '"question"',
      // Raw JSON null parses to a null body, which the validator rejects.
      "null",
    ];
    for (const payload of invalidPayloads) {
      const response = await startThread(
        owner.cookie,
        workspace.id,
        diagram.id,
        payload,
      );
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: { code: "VALIDATION_ERROR", fieldErrors: expect.any(Object) },
      });
    }

    const threadResponse = await startThread(
      owner.cookie,
      workspace.id,
      diagram.id,
      { anchorKind: "node", anchorId: "node-core", body: "Question" },
    );
    const thread = (threadResponse.json() as { thread: CommentThread }).thread;
    for (const payload of [
      {},
      { body: "" },
      { body: "x".repeat(2001) },
      { text: "hi" },
      "null",
    ]) {
      const response = await postReply(
        owner.cookie,
        workspace.id,
        diagram.id,
        thread.id,
        payload,
      );
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: { code: "VALIDATION_ERROR", fieldErrors: expect.any(Object) },
      });
    }
    const threads = (
      (await getThreads(owner.cookie, workspace.id, diagram.id)).json() as {
        threads: CommentThread[];
      }
    ).threads;
    expect(threads).toHaveLength(1);
    expect(threads[0]!.replies).toEqual([]);
  });

  test("requires authentication, the exact origin, a JSON content type and valid JSON", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();

    const anonymousList = await app.inject({
      method: "GET",
      url: threadsUrl(workspace.id, diagram.id),
    });
    expect(anonymousList.statusCode).toBe(401);
    expect(anonymousList.json()).toEqual({
      error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
    });
    const anonymousCreate = await app.inject({
      method: "POST",
      url: threadsUrl(workspace.id, diagram.id),
      headers: { origin: TEST_ORIGIN, "content-type": "application/json" },
      payload: { anchorKind: "node", anchorId: "node-core", body: "Q" },
    });
    expect(anonymousCreate.statusCode).toBe(401);

    const noOrigin = await app.inject({
      method: "POST",
      url: threadsUrl(workspace.id, diagram.id),
      headers: {
        "content-type": "application/json",
        cookie: `${SESSION_COOKIE_NAME}=${owner.cookie}`,
      },
      payload: { anchorKind: "node", anchorId: "node-core", body: "Q" },
    });
    expect(noOrigin.statusCode).toBe(403);
    expect(noOrigin.json()).toEqual({
      error: {
        code: "FORBIDDEN_ORIGIN",
        message: "Request origin is not permitted.",
      },
    });

    const textPlain = await app.inject({
      method: "POST",
      url: threadsUrl(workspace.id, diagram.id),
      headers: {
        origin: TEST_ORIGIN,
        "content-type": "text/plain",
        cookie: `${SESSION_COOKIE_NAME}=${owner.cookie}`,
      },
      payload: JSON.stringify({
        anchorKind: "node",
        anchorId: "node-core",
        body: "Q",
      }),
    });
    expect(textPlain.statusCode).toBe(400);
    expect(textPlain.json()).toEqual({
      error: {
        code: "INVALID_CONTENT_TYPE",
        message: "Requests must use application/json.",
      },
    });

    const malformed = await app.inject({
      method: "POST",
      url: threadsUrl(workspace.id, diagram.id),
      headers: unsafeHeaders(owner.cookie),
      payload: '{"anchorKind": ',
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toEqual({
      error: {
        code: "INVALID_REQUEST",
        message: "Request body must be valid JSON.",
      },
    });
  });

  test("survives a full truncation-restart cycle with the discussion intact", async () => {
    // The suite truncates and rebuilds the app between tests; the previous
    // tests already prove persistence across fresh reads. This case asserts
    // the rows are read back through a brand-new app instance against the
    // same database, without any in-memory state.
    const { owner, workspace, diagram } = await collaboratorFixture();
    const threadResponse = await startThread(
      owner.cookie,
      workspace.id,
      diagram.id,
      { anchorKind: "node", anchorId: "node-core", body: "Durable question" },
    );
    expect(threadResponse.statusCode).toBe(201);
    const thread = (threadResponse.json() as { thread: CommentThread }).thread;

    await app.close();
    app = createApp({
      config: testConfig(database.url),
      database: database.db,
    });
    await app.ready();

    const listed = await getThreads(owner.cookie, workspace.id, diagram.id);
    expect(listed.statusCode).toBe(200);
    const threads = (listed.json() as { threads: CommentThread[] }).threads;
    expect(threads.map((entry) => entry.id)).toEqual([thread.id]);
    expect(threads[0]!.body).toBe("Durable question");
  });
});
