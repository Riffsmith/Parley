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
  DiagramDetail,
  DiagramSummary,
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

describe("workspaces", () => {
  test("creates a workspace and its owner membership atomically", async () => {
    const owner = await registerUser("owner@example.com", "Owner");

    const response = await app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: unsafeHeaders(owner.cookie),
      payload: { name: "  Network Review  " },
    });
    expect(response.statusCode).toBe(201);
    const workspace = (response.json() as { workspace: WorkspaceSummary })
      .workspace;
    expect(workspace).toMatchObject({
      name: "Network Review",
      ownerId: owner.user.id,
      role: "owner",
    });
    expect(workspace.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(typeof workspace.createdAt).toBe("string");
    expect(typeof workspace.updatedAt).toBe("string");

    const rows = await database.pool.query<{
      workspace_id: string;
      owner_id: string;
      user_id: string;
    }>(
      `SELECT w.id AS workspace_id, w.owner_id, m.user_id
       FROM workspaces w
       JOIN workspace_memberships m ON m.workspace_id = w.id`,
    );
    expect(rows.rowCount).toBe(1);
    expect(rows.rows[0]).toMatchObject({
      workspace_id: workspace.id,
      owner_id: owner.user.id,
      user_id: owner.user.id,
    });

    await expect(
      database.pool.query(
        "INSERT INTO workspace_memberships (workspace_id, user_id) VALUES ($1, $2)",
        [workspace.id, owner.user.id],
      ),
    ).rejects.toMatchObject({ code: "23505" });
  });

  test("validates workspace creation input and creates nothing on failure", async () => {
    const owner = await registerUser("owner@example.com");

    for (const payload of [
      {},
      { name: "   " },
      { name: 12 },
      { name: "x".repeat(121) },
    ]) {
      const response = await app.inject({
        method: "POST",
        url: "/api/workspaces",
        headers: unsafeHeaders(owner.cookie),
        payload,
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: {
          code: "VALIDATION_ERROR",
          fieldErrors: { name: expect.any(String) },
        },
      });
    }

    const rows = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM workspaces",
    );
    expect(rows.rows[0]?.count).toBe("0");
  });

  test("lists only accessible workspaces with ownership and membership metadata", async () => {
    const alice = await registerUser("alice@example.com", "Alice");
    const bob = await registerUser("bob@example.com", "Bob");
    const carol = await registerUser("carol@example.com", "Carol");

    const aliceWorkspace = await createWorkspace(alice.cookie, "Alice Net");
    expect(
      (await addMember(alice.cookie, aliceWorkspace.id, bob.user.email))
        .statusCode,
    ).toBe(201);
    const bobWorkspace = await createWorkspace(bob.cookie, "Bob Arch");

    const aliceList = await app.inject({
      method: "GET",
      url: "/api/workspaces",
      headers: cookieHeader(alice.cookie),
    });
    expect(aliceList.statusCode).toBe(200);
    const aliceWorkspaces = (
      aliceList.json() as { workspaces: WorkspaceSummary[] }
    ).workspaces;
    expect(aliceWorkspaces).toHaveLength(1);
    expect(aliceWorkspaces[0]).toMatchObject({
      id: aliceWorkspace.id,
      role: "owner",
      ownerId: alice.user.id,
    });

    const bobList = await app.inject({
      method: "GET",
      url: "/api/workspaces",
      headers: cookieHeader(bob.cookie),
    });
    const bobWorkspaces = (bobList.json() as { workspaces: WorkspaceSummary[] })
      .workspaces;
    expect(bobWorkspaces).toHaveLength(2);
    expect(
      bobWorkspaces.find((workspace) => workspace.id === aliceWorkspace.id),
    ).toMatchObject({ role: "member", ownerId: alice.user.id });
    expect(
      bobWorkspaces.find((workspace) => workspace.id === bobWorkspace.id),
    ).toMatchObject({ role: "owner", ownerId: bob.user.id });

    const carolList = await app.inject({
      method: "GET",
      url: "/api/workspaces",
      headers: cookieHeader(carol.cookie),
    });
    expect(carolList.statusCode).toBe(200);
    expect(
      (carolList.json() as { workspaces: WorkspaceSummary[] }).workspaces,
    ).toEqual([]);
  });

  test("allows owners and members to retrieve a workspace and its members, hiding it from outsiders", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const outsider = await registerUser("outsider@example.com", "Outsider");
    const workspace = await createWorkspace(owner.cookie, "Private Network");
    expect(
      (await addMember(owner.cookie, workspace.id, member.user.email))
        .statusCode,
    ).toBe(201);

    const ownerGet = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(ownerGet.statusCode).toBe(200);
    expect(
      (ownerGet.json() as { workspace: WorkspaceSummary }).workspace,
    ).toMatchObject({ id: workspace.id, role: "owner" });

    const memberGet = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}`,
      headers: cookieHeader(member.cookie),
    });
    expect(memberGet.statusCode).toBe(200);
    expect(
      (memberGet.json() as { workspace: WorkspaceSummary }).workspace,
    ).toMatchObject({ id: workspace.id, role: "member" });

    const outsiderGet = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}`,
      headers: cookieHeader(outsider.cookie),
    });
    const missingGet = await app.inject({
      method: "GET",
      url: `/api/workspaces/${UNKNOWN_UUID}`,
      headers: cookieHeader(outsider.cookie),
    });
    expect(outsiderGet.statusCode).toBe(404);
    expect(missingGet.statusCode).toBe(404);
    expect(outsiderGet.json()).toEqual(missingGet.json());
    expect(outsiderGet.json()).toEqual({
      error: { code: "NOT_FOUND", message: "Workspace not found." },
    });

    const members = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/members`,
      headers: cookieHeader(member.cookie),
    });
    expect(members.statusCode).toBe(200);
    const memberList = (members.json() as { members: WorkspaceMember[] })
      .members;
    expect(memberList).toHaveLength(2);
    expect(
      memberList.find((entry) => entry.userId === owner.user.id),
    ).toMatchObject({
      email: owner.user.email,
      displayName: "Owner",
      role: "owner",
    });
    expect(
      memberList.find((entry) => entry.userId === member.user.id),
    ).toMatchObject({
      email: member.user.email,
      displayName: "Member",
      role: "member",
      joinedAt: expect.any(String),
    });

    const outsiderMembers = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/members`,
      headers: cookieHeader(outsider.cookie),
    });
    expect(outsiderMembers.statusCode).toBe(404);

    const invalidId = await app.inject({
      method: "GET",
      url: "/api/workspaces/not-a-uuid",
      headers: cookieHeader(owner.cookie),
    });
    expect(invalidId.statusCode).toBe(400);
    expect(invalidId.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: { id: expect.any(String) },
      },
    });
  });

  test("rejects unauthenticated requests on workspace, membership and diagram routes", async () => {
    const routes: Array<{
      method: "GET" | "POST";
      url: string;
      payload?: Record<string, unknown>;
    }> = [
      { method: "GET", url: "/api/workspaces" },
      { method: "POST", url: "/api/workspaces", payload: { name: "Nope" } },
      { method: "GET", url: `/api/workspaces/${UNKNOWN_UUID}` },
      { method: "GET", url: `/api/workspaces/${UNKNOWN_UUID}/members` },
      {
        method: "POST",
        url: `/api/workspaces/${UNKNOWN_UUID}/members`,
        payload: { email: "nobody@example.com" },
      },
      { method: "GET", url: `/api/workspaces/${UNKNOWN_UUID}/diagrams` },
      {
        method: "POST",
        url: `/api/workspaces/${UNKNOWN_UUID}/diagrams`,
        payload: { name: "Nope" },
      },
      { method: "GET", url: `/api/diagrams/${UNKNOWN_UUID}` },
      {
        method: "GET",
        url: `/api/workspaces/${UNKNOWN_UUID}/diagrams/${UNKNOWN_UUID}`,
      },
    ];

    for (const route of routes) {
      const response = await app.inject({
        method: route.method,
        url: route.url,
        headers: route.method === "POST" ? unsafeHeaders() : {},
        ...(route.payload ? { payload: route.payload } : {}),
      });
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({
        error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
      });
    }
  });

  test("applies global origin and JSON guards to new unsafe routes", async () => {
    const owner = await registerUser("owner@example.com");
    const workspace = await createWorkspace(owner.cookie);

    const missingOrigin = await app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: {
        "content-type": "application/json",
        ...cookieHeader(owner.cookie),
      },
      payload: { name: "Blocked" },
    });
    expect(missingOrigin.statusCode).toBe(403);
    expect(missingOrigin.json()).toMatchObject({
      error: { code: "FORBIDDEN_ORIGIN" },
    });

    const plainText = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/diagrams`,
      headers: {
        origin: TEST_ORIGIN,
        "content-type": "text/plain",
        ...cookieHeader(owner.cookie),
      },
      payload: "name=x",
    });
    expect(plainText.statusCode).toBe(400);
    expect(plainText.json()).toMatchObject({
      error: { code: "INVALID_CONTENT_TYPE" },
    });

    const malformed = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/members`,
      headers: unsafeHeaders(owner.cookie),
      payload: "{not-json",
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toMatchObject({
      error: { code: "INVALID_REQUEST" },
    });
  });
});

describe("workspace membership", () => {
  test("owner adds an existing registered user by normalized email and the member gains access", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const workspace = await createWorkspace(owner.cookie, "Shared Net");

    const added = await addMember(
      owner.cookie,
      workspace.id,
      "  Member@Example.com ",
    );
    expect(added.statusCode).toBe(201);
    const memberBody = (added.json() as { member: WorkspaceMember }).member;
    expect(memberBody).toMatchObject({
      userId: member.user.id,
      email: "member@example.com",
      displayName: "Member",
      role: "member",
    });
    expect(typeof memberBody.joinedAt).toBe("string");

    const workspaceRows = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM workspace_memberships WHERE workspace_id = $1",
      [workspace.id],
    );
    expect(workspaceRows.rows[0]?.count).toBe("2");

    const memberWorkspace = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}`,
      headers: cookieHeader(member.cookie),
    });
    expect(memberWorkspace.statusCode).toBe(200);
    expect(
      (memberWorkspace.json() as { workspace: WorkspaceSummary }).workspace
        .role,
    ).toBe("member");

    const memberList = await app.inject({
      method: "GET",
      url: "/api/workspaces",
      headers: cookieHeader(member.cookie),
    });
    expect(
      (memberList.json() as { workspaces: WorkspaceSummary[] }).workspaces,
    ).toHaveLength(1);

    const memberDiagram = await createDiagram(
      member.cookie,
      workspace.id,
      "Member Diagram",
    );
    expect(memberDiagram.createdBy).toBe(member.user.id);
    const ownerRetrieval = await app.inject({
      method: "GET",
      url: `/api/diagrams/${memberDiagram.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(ownerRetrieval.statusCode).toBe(200);
  });

  test("rejects unknown accounts, duplicate memberships and adding the owner again", async () => {
    const owner = await registerUser("owner@example.com");
    const member = await registerUser("member@example.com");
    const workspace = await createWorkspace(owner.cookie);

    const unknown = await addMember(
      owner.cookie,
      workspace.id,
      "nobody@example.com",
    );
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({
      error: {
        code: "USER_NOT_FOUND",
        message: "No registered account found for this email.",
      },
    });

    expect(
      (await addMember(owner.cookie, workspace.id, member.user.email))
        .statusCode,
    ).toBe(201);
    const duplicate = await addMember(
      owner.cookie,
      workspace.id,
      "MEMBER@example.com",
    );
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toMatchObject({
      error: { code: "ALREADY_MEMBER" },
    });

    const ownerAgain = await addMember(
      owner.cookie,
      workspace.id,
      owner.user.email,
    );
    expect(ownerAgain.statusCode).toBe(409);
    expect(ownerAgain.json()).toMatchObject({
      error: { code: "ALREADY_MEMBER" },
    });

    const invalid = await addMember(owner.cookie, workspace.id, "not-an-email");
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: { email: expect.any(String) },
      },
    });

    const rows = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM workspace_memberships WHERE workspace_id = $1",
      [workspace.id],
    );
    expect(rows.rows[0]?.count).toBe("2");
  });

  test("handles concurrent duplicate membership requests safely", async () => {
    const owner = await registerUser("owner@example.com");
    const member = await registerUser("member@example.com");
    const workspace = await createWorkspace(owner.cookie);

    const responses = await Promise.all([
      addMember(owner.cookie, workspace.id, "member@example.com"),
      addMember(owner.cookie, workspace.id, " MEMBER@example.com "),
    ]);
    expect(responses.map((response) => response.statusCode).sort()).toEqual([
      201, 409,
    ]);

    const rows = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM workspace_memberships WHERE workspace_id = $1 AND user_id = $2",
      [workspace.id, member.user.id],
    );
    expect(rows.rows[0]?.count).toBe("1");
  });

  test("rejects membership modifications by ordinary members and outsiders", async () => {
    const owner = await registerUser("owner@example.com");
    const member = await registerUser("member@example.com");
    const target = await registerUser("target@example.com");
    const outsider = await registerUser("outsider@example.com");
    const workspace = await createWorkspace(owner.cookie);
    expect(
      (await addMember(owner.cookie, workspace.id, member.user.email))
        .statusCode,
    ).toBe(201);

    const memberAttempt = await addMember(
      member.cookie,
      workspace.id,
      target.user.email,
    );
    expect(memberAttempt.statusCode).toBe(403);
    expect(memberAttempt.json()).toEqual({
      error: {
        code: "FORBIDDEN",
        message: "Only the workspace owner can perform this action.",
      },
    });

    const outsiderAttempt = await addMember(
      outsider.cookie,
      workspace.id,
      target.user.email,
    );
    const missingAttempt = await addMember(
      outsider.cookie,
      UNKNOWN_UUID,
      target.user.email,
    );
    expect(outsiderAttempt.statusCode).toBe(404);
    expect(outsiderAttempt.json()).toEqual(missingAttempt.json());
    expect(outsiderAttempt.json()).toEqual({
      error: { code: "NOT_FOUND", message: "Workspace not found." },
    });

    const rows = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM workspace_memberships WHERE workspace_id = $1",
      [workspace.id],
    );
    expect(rows.rows[0]?.count).toBe("2");
  });
});

describe("diagrams", () => {
  test("creates a diagram with a valid empty document persisted in PostgreSQL", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const workspace = await createWorkspace(owner.cookie, "Core Network");

    const response = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/diagrams`,
      headers: unsafeHeaders(owner.cookie),
      payload: { name: "  Core topology  " },
    });
    expect(response.statusCode).toBe(201);
    const diagram = (response.json() as { diagram: DiagramDetail }).diagram;
    expect(diagram).toMatchObject({
      workspaceId: workspace.id,
      name: "Core topology",
      createdBy: owner.user.id,
      version: 1,
    });
    expect(diagram.document).toEqual({
      schemaVersion: 1,
      version: 1,
      nodes: [],
      edges: [],
    });
    expect(typeof diagram.createdAt).toBe("string");
    expect(typeof diagram.updatedAt).toBe("string");

    const rows = await database.pool.query<{
      document: {
        schemaVersion: number;
        version: number;
        nodes: unknown[];
        edges: unknown[];
      };
      version: number;
      workspace_id: string;
      created_by: string;
    }>(
      "SELECT document, version, workspace_id, created_by FROM diagrams WHERE id = $1",
      [diagram.id],
    );
    expect(rows.rowCount).toBe(1);
    expect(rows.rows[0]?.version).toBe(1);
    expect(rows.rows[0]?.workspace_id).toBe(workspace.id);
    expect(rows.rows[0]?.created_by).toBe(owner.user.id);
    expect(rows.rows[0]?.document).toEqual({
      schemaVersion: 1,
      version: 1,
      nodes: [],
      edges: [],
    });
  });

  test("validates diagram creation input and route identifiers", async () => {
    const owner = await registerUser("owner@example.com");
    const workspace = await createWorkspace(owner.cookie);

    for (const payload of [
      {},
      { name: "   " },
      { name: 5 },
      { name: "x".repeat(121) },
    ]) {
      const response = await app.inject({
        method: "POST",
        url: `/api/workspaces/${workspace.id}/diagrams`,
        headers: unsafeHeaders(owner.cookie),
        payload,
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: {
          code: "VALIDATION_ERROR",
          fieldErrors: { name: expect.any(String) },
        },
      });
    }

    const invalidDiagramId = await app.inject({
      method: "GET",
      url: "/api/diagrams/not-a-uuid",
      headers: cookieHeader(owner.cookie),
    });
    expect(invalidDiagramId.statusCode).toBe(400);
    expect(invalidDiagramId.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: { id: expect.any(String) },
      },
    });

    const invalidWorkspaceId = await app.inject({
      method: "GET",
      url: "/api/workspaces/not-a-uuid/diagrams",
      headers: cookieHeader(owner.cookie),
    });
    expect(invalidWorkspaceId.statusCode).toBe(400);
    expect(invalidWorkspaceId.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: { id: expect.any(String) },
      },
    });

    const rows = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM diagrams",
    );
    expect(rows.rows[0]?.count).toBe("0");
  });

  test("lists and retrieves diagrams only for members of the owning workspace", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const outsider = await registerUser("outsider@example.com", "Outsider");
    const workspace = await createWorkspace(owner.cookie, "Primary");
    const otherWorkspace = await createWorkspace(owner.cookie, "Other");
    expect(
      (await addMember(owner.cookie, workspace.id, member.user.email))
        .statusCode,
    ).toBe(201);

    const first = await createDiagram(owner.cookie, workspace.id, "First");
    const second = await createDiagram(member.cookie, workspace.id, "Second");
    const elsewhere = await createDiagram(
      owner.cookie,
      otherWorkspace.id,
      "Elsewhere",
    );

    const list = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams`,
      headers: cookieHeader(member.cookie),
    });
    expect(list.statusCode).toBe(200);
    const diagrams = (list.json() as { diagrams: DiagramSummary[] }).diagrams;
    expect(diagrams).toHaveLength(2);
    expect(diagrams.map((diagram) => diagram.id).sort()).toEqual(
      [first.id, second.id].sort(),
    );
    expect(diagrams[0]).not.toHaveProperty("document");
    expect(diagrams.some((diagram) => diagram.id === elsewhere.id)).toBe(false);

    const outsiderList = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams`,
      headers: cookieHeader(outsider.cookie),
    });
    expect(outsiderList.statusCode).toBe(404);

    const directMember = await app.inject({
      method: "GET",
      url: `/api/diagrams/${first.id}`,
      headers: cookieHeader(member.cookie),
    });
    expect(directMember.statusCode).toBe(200);
    expect(
      (directMember.json() as { diagram: DiagramDetail }).diagram.document,
    ).toEqual({ schemaVersion: 1, version: 1, nodes: [], edges: [] });

    const directOwnerOther = await app.inject({
      method: "GET",
      url: `/api/diagrams/${elsewhere.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(directOwnerOther.statusCode).toBe(200);

    const outsiderDirect = await app.inject({
      method: "GET",
      url: `/api/diagrams/${first.id}`,
      headers: cookieHeader(outsider.cookie),
    });
    const missingDirect = await app.inject({
      method: "GET",
      url: `/api/diagrams/${UNKNOWN_UUID}`,
      headers: cookieHeader(outsider.cookie),
    });
    expect(outsiderDirect.statusCode).toBe(404);
    expect(outsiderDirect.json()).toEqual(missingDirect.json());
    expect(outsiderDirect.json()).toEqual({
      error: { code: "NOT_FOUND", message: "Diagram not found." },
    });

    const outsiderCreate = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/diagrams`,
      headers: unsafeHeaders(outsider.cookie),
      payload: { name: "Intrusion" },
    });
    expect(outsiderCreate.statusCode).toBe(404);
    expect(outsiderCreate.json()).toEqual({
      error: { code: "NOT_FOUND", message: "Workspace not found." },
    });
    const count = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM diagrams",
    );
    expect(count.rows[0]?.count).toBe("3");
  });

  test("rejects mismatched workspace and diagram identifiers on nested retrieval", async () => {
    const owner = await registerUser("owner@example.com");
    const outsider = await registerUser("outsider@example.com");
    const firstWorkspace = await createWorkspace(owner.cookie, "First");
    const secondWorkspace = await createWorkspace(owner.cookie, "Second");
    const diagram = await createDiagram(
      owner.cookie,
      firstWorkspace.id,
      "Belongs to first",
    );

    const matching = await app.inject({
      method: "GET",
      url: `/api/workspaces/${firstWorkspace.id}/diagrams/${diagram.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(matching.statusCode).toBe(200);
    expect((matching.json() as { diagram: DiagramDetail }).diagram.id).toBe(
      diagram.id,
    );

    const mismatched = await app.inject({
      method: "GET",
      url: `/api/workspaces/${secondWorkspace.id}/diagrams/${diagram.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(mismatched.statusCode).toBe(404);
    expect(mismatched.json()).toEqual({
      error: { code: "NOT_FOUND", message: "Diagram not found." },
    });

    const outsiderNested = await app.inject({
      method: "GET",
      url: `/api/workspaces/${firstWorkspace.id}/diagrams/${diagram.id}`,
      headers: cookieHeader(outsider.cookie),
    });
    expect(outsiderNested.statusCode).toBe(404);

    const invalidNested = await app.inject({
      method: "GET",
      url: "/api/workspaces/bad/diagrams/worse",
      headers: cookieHeader(owner.cookie),
    });
    expect(invalidNested.statusCode).toBe(400);
    const body = invalidNested.json() as {
      error: { fieldErrors: Record<string, string> };
    };
    expect(body.error.fieldErrors).toMatchObject({
      workspaceId: expect.any(String),
      diagramId: expect.any(String),
    });
  });

  test("enforces database constraints for workspace names and diagram versions", async () => {
    const owner = await registerUser("owner@example.com");
    const workspace = await createWorkspace(owner.cookie);

    await expect(
      database.pool.query(
        "INSERT INTO workspaces (name, owner_id) VALUES ($1, $2)",
        ["   ", owner.user.id],
      ),
    ).rejects.toMatchObject({ code: "23514" });

    await expect(
      database.pool.query(
        `INSERT INTO diagrams (workspace_id, name, created_by, document, version)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          workspace.id,
          "Invalid version",
          owner.user.id,
          { schemaVersion: 1, version: 0, nodes: [], edges: [] },
          0,
        ],
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });
});
