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
  DiagramDecision,
  DiagramDetail,
  DiagramDocument,
  DiagramRevisionDetail,
  WorkspaceMember,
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

beforeAll(async () => {
  database = await createTestDatabase();
});

afterAll(async () => {
  await database.close();
});

beforeEach(async () => {
  await clearTestData(database);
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

function patchWorkspace(
  cookie: string | undefined,
  workspaceId: string,
  payload: unknown,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "PATCH",
    url: `/api/workspaces/${workspaceId}`,
    headers: cookie ? unsafeHeaders(cookie) : unsafeHeaders(),
    payload: payload as Record<string, unknown>,
  });
}

function patchDiagram(
  cookie: string,
  workspaceId: string,
  diagramId: string,
  payload: unknown,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "PATCH",
    url: `/api/workspaces/${workspaceId}/diagrams/${diagramId}`,
    headers: unsafeHeaders(cookie),
    payload: payload as Record<string, unknown>,
  });
}

const SAVED_DOCUMENT: DiagramDocument = {
  schemaVersion: 1,
  version: 1,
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

async function waitTick(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 5));
}

describe("workspace renaming", () => {
  test("owner renames in place, preserves identity and membership, and the trimmed name persists", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const workspace = await createWorkspace(owner.cookie, "Old name");
    expect(
      (await addMember(owner.cookie, workspace.id, member.user.email))
        .statusCode,
    ).toBe(201);
    await waitTick();

    const response = await patchWorkspace(owner.cookie, workspace.id, {
      name: "  Renamed Network  ",
    });
    expect(response.statusCode).toBe(200);
    const renamed = (response.json() as { workspace: WorkspaceSummary })
      .workspace;
    expect(renamed).toMatchObject({
      id: workspace.id,
      name: "Renamed Network",
      ownerId: owner.user.id,
      role: "owner",
      createdAt: workspace.createdAt,
    });
    expect(new Date(renamed.updatedAt).getTime()).toBeGreaterThanOrEqual(
      new Date(workspace.updatedAt).getTime(),
    );

    const fetched = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}`,
      headers: cookieHeader(member.cookie),
    });
    expect(fetched.statusCode).toBe(200);
    const memberView = (fetched.json() as { workspace: WorkspaceSummary })
      .workspace;
    expect(memberView).toMatchObject({
      id: workspace.id,
      name: "Renamed Network",
      role: "member",
    });

    const list = await app.inject({
      method: "GET",
      url: "/api/workspaces",
      headers: cookieHeader(owner.cookie),
    });
    expect(
      (list.json() as { workspaces: WorkspaceSummary[] }).workspaces[0],
    ).toMatchObject({ id: workspace.id, name: "Renamed Network" });

    const members = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/members`,
      headers: cookieHeader(owner.cookie),
    });
    const memberRows = (
      members.json() as { members: WorkspaceMember[] }
    ).members.map((entry) => entry.userId);
    expect(memberRows.sort()).toEqual([owner.user.id, member.user.id].sort());
  });

  test("treats the same normalized name as a no-op", async () => {
    const owner = await registerUser("owner@example.com");
    const workspace = await createWorkspace(owner.cookie, "Stable name");
    await waitTick();

    const response = await patchWorkspace(owner.cookie, workspace.id, {
      name: "  Stable name  ",
    });
    expect(response.statusCode).toBe(200);
    const unchanged = (response.json() as { workspace: WorkspaceSummary })
      .workspace;
    expect(unchanged.name).toBe("Stable name");
    expect(unchanged.updatedAt).toBe(workspace.updatedAt);
  });

  test("rejects invalid names without changing the workspace", async () => {
    const owner = await registerUser("owner@example.com");
    const workspace = await createWorkspace(owner.cookie, "Keep me");

    for (const payload of [
      {},
      { name: "" },
      { name: "   " },
      { name: 12 },
      { name: "x".repeat(121) },
    ]) {
      const response = await patchWorkspace(
        owner.cookie,
        workspace.id,
        payload,
      );
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: {
          code: "VALIDATION_ERROR",
          fieldErrors: { name: expect.any(String) },
        },
      });
    }

    const badId = await patchWorkspace(owner.cookie, "not-a-uuid", {
      name: "Nope",
    });
    expect(badId.statusCode).toBe(400);

    const fetched = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(
      (fetched.json() as { workspace: WorkspaceSummary }).workspace.name,
    ).toBe("Keep me");
  });

  test("rejects members, hides from outsiders and requires authentication", async () => {
    const owner = await registerUser("owner@example.com");
    const member = await registerUser("member@example.com");
    const outsider = await registerUser("outsider@example.com");
    const workspace = await createWorkspace(owner.cookie, "Protected");
    expect(
      (await addMember(owner.cookie, workspace.id, member.user.email))
        .statusCode,
    ).toBe(201);

    const memberAttempt = await patchWorkspace(member.cookie, workspace.id, {
      name: "Member rename",
    });
    expect(memberAttempt.statusCode).toBe(403);
    expect(memberAttempt.json()).toEqual({
      error: {
        code: "FORBIDDEN",
        message: "Only the workspace owner can perform this action.",
      },
    });

    const outsiderAttempt = await patchWorkspace(
      outsider.cookie,
      workspace.id,
      {
        name: "Outsider rename",
      },
    );
    const missingAttempt = await patchWorkspace(outsider.cookie, UNKNOWN_UUID, {
      name: "Outsider rename",
    });
    expect(outsiderAttempt.statusCode).toBe(404);
    expect(outsiderAttempt.json()).toEqual(missingAttempt.json());
    expect(outsiderAttempt.json()).toEqual({
      error: { code: "NOT_FOUND", message: "Workspace not found." },
    });

    const unauthenticated = await app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspace.id}`,
      headers: {
        origin: TEST_ORIGIN,
        "content-type": "application/json",
      },
      payload: { name: "Anonymous rename" },
    });
    expect(unauthenticated.statusCode).toBe(401);
    expect(unauthenticated.json()).toEqual({
      error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
    });

    const fetched = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(
      (fetched.json() as { workspace: WorkspaceSummary }).workspace.name,
    ).toBe("Protected");
  });
});

describe("diagram renaming", () => {
  test("owner renames metadata in place and keeps graph, version, comments, revisions and decisions unchanged", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const workspace = await createWorkspace(owner.cookie, "Core Network");
    expect(
      (await addMember(owner.cookie, workspace.id, member.user.email))
        .statusCode,
    ).toBe(201);
    const diagram = await createDiagram(
      owner.cookie,
      workspace.id,
      "Old diagram",
    );

    const savedResponse = await app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`,
      headers: unsafeHeaders(owner.cookie),
      payload: { document: SAVED_DOCUMENT },
    });
    expect(savedResponse.statusCode).toBe(200);
    const saved = savedResponse.json<{ diagram: DiagramDetail }>().diagram;
    expect(saved.version).toBe(2);

    const revisionResponse = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}/revisions`,
      headers: unsafeHeaders(owner.cookie),
      payload: { name: "Before rename" },
    });
    expect(revisionResponse.statusCode).toBe(201);
    const revision = revisionResponse.json<{
      revision: DiagramRevisionDetail;
    }>().revision;

    const threadResponse = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}/threads`,
      headers: unsafeHeaders(member.cookie),
      payload: {
        anchorKind: "node",
        anchorId: "node-router",
        body: "Keep this discussion",
      },
    });
    expect(threadResponse.statusCode).toBe(201);
    const thread = threadResponse.json<{ thread: CommentThread }>().thread;

    const decisionResponse = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}/decisions`,
      headers: unsafeHeaders(owner.cookie),
      payload: {
        title: "Retain router",
        explanation: "The router stays in the topology.",
        revisionId: revision.id,
      },
    });
    expect(decisionResponse.statusCode).toBe(201);
    const decision = decisionResponse.json<{ decision: DiagramDecision }>()
      .decision;
    await waitTick();

    const response = await patchDiagram(
      owner.cookie,
      workspace.id,
      diagram.id,
      {
        name: "  Renamed topology  ",
      },
    );
    expect(response.statusCode).toBe(200);
    const renamed = response.json<{ diagram: DiagramDetail }>().diagram;
    expect(renamed).toMatchObject({
      id: diagram.id,
      workspaceId: workspace.id,
      name: "Renamed topology",
      createdBy: owner.user.id,
      version: 2,
      createdAt: diagram.createdAt,
    });
    expect(renamed.document).toEqual({ ...SAVED_DOCUMENT, version: 2 });
    expect(new Date(renamed.updatedAt).getTime()).toBeGreaterThanOrEqual(
      new Date(saved.updatedAt).getTime(),
    );

    const fetched = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`,
      headers: cookieHeader(member.cookie),
    });
    expect(fetched.statusCode).toBe(200);
    const detail = fetched.json<{ diagram: DiagramDetail }>().diagram;
    expect(detail.name).toBe("Renamed topology");
    expect(detail.version).toBe(2);
    expect(detail.document).toEqual({ ...SAVED_DOCUMENT, version: 2 });

    const revisions = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}/revisions`,
      headers: cookieHeader(owner.cookie),
    });
    const revisionList = (
      revisions.json() as { revisions: Array<{ id: string; name: string }> }
    ).revisions;
    expect(revisionList).toHaveLength(1);
    expect(revisionList[0]).toMatchObject({
      id: revision.id,
      name: "Before rename",
    });

    const threads = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}/threads`,
      headers: cookieHeader(owner.cookie),
    });
    const threadList = (threads.json() as { threads: CommentThread[] }).threads;
    expect(threadList).toHaveLength(1);
    expect(threadList[0]).toMatchObject({
      id: thread.id,
      body: "Keep this discussion",
      anchor: { kind: "node", id: "node-router" },
    });

    const decisions = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}/decisions`,
      headers: cookieHeader(owner.cookie),
    });
    const decisionList = (decisions.json() as { decisions: DiagramDecision[] })
      .decisions;
    expect(decisionList).toHaveLength(1);
    expect(decisionList[0]).toMatchObject({
      id: decision.id,
      title: "Retain router",
      revision: {
        id: revision.id,
        name: "Before rename",
        sourceVersion: 2,
      },
    });

    const row = await database.pool.query<{
      version: number;
      document: DiagramDocument;
      name: string;
    }>("SELECT version, document, name FROM diagrams WHERE id = $1", [
      diagram.id,
    ]);
    expect(row.rows[0]).toMatchObject({
      name: "Renamed topology",
      version: 2,
      document: { ...SAVED_DOCUMENT, version: 2 },
    });
  });

  test("treats the same normalized name as a no-op without changing updatedAt or version", async () => {
    const owner = await registerUser("owner@example.com");
    const workspace = await createWorkspace(owner.cookie);
    const diagram = await createDiagram(
      owner.cookie,
      workspace.id,
      "Stable diagram",
    );
    await waitTick();

    const response = await patchDiagram(
      owner.cookie,
      workspace.id,
      diagram.id,
      {
        name: "  Stable diagram  ",
      },
    );
    expect(response.statusCode).toBe(200);
    const unchanged = response.json<{ diagram: DiagramDetail }>().diagram;
    expect(unchanged.name).toBe("Stable diagram");
    expect(unchanged.updatedAt).toBe(diagram.updatedAt);
    expect(unchanged.version).toBe(diagram.version);
    expect(unchanged.document).toEqual(diagram.document);
  });

  test("validates names and nested identifiers without changing the diagram", async () => {
    const owner = await registerUser("owner@example.com");
    const workspace = await createWorkspace(owner.cookie);
    const diagram = await createDiagram(owner.cookie, workspace.id, "Original");

    for (const payload of [
      {},
      { name: "" },
      { name: "   " },
      { name: 7 },
      { name: "x".repeat(121) },
    ]) {
      const response = await patchDiagram(
        owner.cookie,
        workspace.id,
        diagram.id,
        payload,
      );
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: {
          code: "VALIDATION_ERROR",
          fieldErrors: { name: expect.any(String) },
        },
      });
    }

    const badIds = await patchDiagram(owner.cookie, "bad", "worse", {
      name: "Nope",
    });
    expect(badIds.statusCode).toBe(400);
    expect(badIds.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: {
          workspaceId: expect.any(String),
          diagramId: expect.any(String),
        },
      },
    });

    const fetched = await app.inject({
      method: "GET",
      url: `/api/diagrams/${diagram.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect((fetched.json() as { diagram: DiagramDetail }).diagram.name).toBe(
      "Original",
    );
  });

  test("rejects members, hides from outsiders and mismatched workspace pairs", async () => {
    const owner = await registerUser("owner@example.com");
    const member = await registerUser("member@example.com");
    const outsider = await registerUser("outsider@example.com");
    const workspace = await createWorkspace(owner.cookie, "Home");
    const other = await createWorkspace(owner.cookie, "Other");
    expect(
      (await addMember(owner.cookie, workspace.id, member.user.email))
        .statusCode,
    ).toBe(201);
    const diagram = await createDiagram(owner.cookie, workspace.id, "Locked");

    const memberAttempt = await patchDiagram(
      member.cookie,
      workspace.id,
      diagram.id,
      { name: "Member rename" },
    );
    expect(memberAttempt.statusCode).toBe(403);
    expect(memberAttempt.json()).toEqual({
      error: {
        code: "FORBIDDEN",
        message: "Only the workspace owner can perform this action.",
      },
    });

    const outsiderAttempt = await patchDiagram(
      outsider.cookie,
      workspace.id,
      diagram.id,
      { name: "Outsider rename" },
    );
    const missingAttempt = await patchDiagram(
      outsider.cookie,
      workspace.id,
      UNKNOWN_UUID,
      { name: "Outsider rename" },
    );
    const mismatchAttempt = await patchDiagram(
      owner.cookie,
      other.id,
      diagram.id,
      { name: "Wrong workspace" },
    );
    const expected = {
      error: { code: "NOT_FOUND", message: "Diagram not found." },
    };
    expect(outsiderAttempt.statusCode).toBe(404);
    expect(outsiderAttempt.json()).toEqual(missingAttempt.json());
    expect(outsiderAttempt.json()).toEqual(expected);
    expect(mismatchAttempt.statusCode).toBe(404);
    expect(mismatchAttempt.json()).toEqual(expected);

    const unauthenticated = await app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`,
      headers: {
        origin: TEST_ORIGIN,
        "content-type": "application/json",
      },
      payload: { name: "Anonymous rename" },
    });
    expect(unauthenticated.statusCode).toBe(401);
    expect(unauthenticated.json()).toEqual({
      error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
    });

    const fetched = await app.inject({
      method: "GET",
      url: `/api/diagrams/${diagram.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect((fetched.json() as { diagram: DiagramDetail }).diagram.name).toBe(
      "Locked",
    );
  });
});
