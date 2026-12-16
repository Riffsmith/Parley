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
  DiagramDocument,
  DiagramEdge,
  DiagramNode,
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

function saveDiagram(
  cookie: string,
  workspaceId: string,
  diagramId: string,
  document: DiagramDocument,
  headers: Record<string, string> = unsafeHeaders(cookie),
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "PUT",
    url: `/api/workspaces/${workspaceId}/diagrams/${diagramId}`,
    headers,
    payload: { document },
  });
}

function savedDocument(
  version: number,
  overrides: Partial<Omit<DiagramDocument, "version">> = {},
): DiagramDocument {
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
  return {
    schemaVersion: 1,
    version,
    nodes,
    edges,
    ...overrides,
  };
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

function expectIsoTimestamp(value: string): void {
  expect(typeof value).toBe("string");
  expect(new Date(value).toISOString()).toBe(value);
}

describe("diagram document save", () => {
  test("persists a full document, advances the version and reads back through GET and the row", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const workspace = await createWorkspace(owner.cookie, "Core Network");
    const diagram = await createDiagram(owner.cookie, workspace.id, "Topology");
    expect(diagram.version).toBe(1);
    expect(diagram.document).toEqual({
      schemaVersion: 1,
      version: 1,
      nodes: [],
      edges: [],
    });
    expectIsoTimestamp(diagram.updatedAt);

    const submitted = savedDocument(1);
    const beforeSave = Date.now();
    const response = await saveDiagram(
      owner.cookie,
      workspace.id,
      diagram.id,
      submitted,
    );
    expect(response.statusCode).toBe(200);
    const saved = (response.json() as { diagram: DiagramDetail }).diagram;
    // The committed row version and the document version both advance by one
    // from the expected version; the submitted nodes/edges persist verbatim.
    expect(saved).toMatchObject({ id: diagram.id, version: 2 });
    expect(saved.document).toEqual({ ...submitted, version: 2 });
    expectIsoTimestamp(saved.updatedAt);
    // updatedAt reflects this save, not an earlier timestamp: it parses to a
    // time at or after the moment the save began.
    expect(new Date(saved.updatedAt).getTime()).toBeGreaterThanOrEqual(
      beforeSave,
    );

    // The existing nested GET returns the same committed document.
    const fetched = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(fetched.statusCode).toBe(200);
    const detail = (fetched.json() as { diagram: DiagramDetail }).diagram;
    expect(detail.version).toBe(2);
    expect(detail.document).toEqual({ ...submitted, version: 2 });

    // The direct row agrees: version column equals document.version.
    const row = await readDiagramRow(diagram.id);
    expect(row.version).toBe(2);
    expect(row.document).toEqual({ ...submitted, version: 2 });
    expectIsoTimestamp(row.updated_at.toISOString());
  });

  test("lets ordinary members save documents", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const member = await registerUser("member@example.com", "Member");
    const workspace = await createWorkspace(owner.cookie);
    expect(
      (await addMember(owner.cookie, workspace.id, member.user.email))
        .statusCode,
    ).toBe(201);
    const diagram = await createDiagram(owner.cookie, workspace.id);

    const response = await saveDiagram(
      member.cookie,
      workspace.id,
      diagram.id,
      savedDocument(1),
    );
    expect(response.statusCode).toBe(200);
    const saved = (response.json() as { diagram: DiagramDetail }).diagram;
    expect(saved.version).toBe(2);
    expect(saved.document.version).toBe(2);
  });

  test("returns an identical 404 for outsiders, missing diagrams and mismatched pairs without changing data", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const outsider = await registerUser("outsider@example.com", "Outsider");
    const workspace = await createWorkspace(owner.cookie, "Home");
    const other = await createWorkspace(owner.cookie, "Other");
    const diagram = await createDiagram(owner.cookie, workspace.id);
    const submitted = savedDocument(1);

    const outsiderResponse = await saveDiagram(
      outsider.cookie,
      workspace.id,
      diagram.id,
      submitted,
    );
    const missingResponse = await saveDiagram(
      owner.cookie,
      workspace.id,
      UNKNOWN_UUID,
      submitted,
    );
    // The owner belongs to both workspaces, so only the mismatched pair
    // separates the diagram from its parent workspace identifier.
    const mismatchResponse = await saveDiagram(
      owner.cookie,
      other.id,
      diagram.id,
      submitted,
    );

    const expected = {
      error: { code: "NOT_FOUND", message: "Diagram not found." },
    };
    expect(outsiderResponse.statusCode).toBe(404);
    expect(outsiderResponse.json()).toEqual(expected);
    expect(missingResponse.statusCode).toBe(404);
    expect(missingResponse.json()).toEqual(expected);
    expect(mismatchResponse.statusCode).toBe(404);
    expect(mismatchResponse.json()).toEqual(expected);

    // No save changed anything.
    const row = await readDiagramRow(diagram.id);
    expect(row.version).toBe(1);
    expect(row.document).toEqual({
      schemaVersion: 1,
      version: 1,
      nodes: [],
      edges: [],
    });
  });

  test("rejects malformed payloads with 400 and leaves the diagram unchanged", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const workspace = await createWorkspace(owner.cookie);
    const diagram = await createDiagram(owner.cookie, workspace.id);

    const malformedDocuments: unknown[] = [
      // Wrong schema version.
      { ...savedDocument(1), schemaVersion: 2 },
      // Stale-style version above the allowed range.
      { ...savedDocument(1), version: 0 },
      // Dangling edge reference.
      {
        ...savedDocument(1),
        edges: [{ id: "link", source: "node-core", target: "ghost" }],
      },
      // UI metadata that must never persist.
      {
        ...savedDocument(1),
        nodes: [
          {
            ...savedDocument(1).nodes[0],
            data: { selected: true },
            width: 120,
          },
        ],
      },
    ];
    for (const document of malformedDocuments) {
      const response = await app.inject({
        method: "PUT",
        url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`,
        headers: unsafeHeaders(owner.cookie),
        payload: { document },
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: {
          code: "VALIDATION_ERROR",
          fieldErrors: expect.any(Object),
        },
      });
    }

    // A root-level workspaceId is not part of the save contract either.
    const rootKeyResponse = await app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`,
      headers: unsafeHeaders(owner.cookie),
      payload: { workspaceId: workspace.id, document: savedDocument(1) },
    });
    expect(rootKeyResponse.statusCode).toBe(400);
    expect(rootKeyResponse.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: { workspaceId: expect.any(String) },
      },
    });

    const row = await readDiagramRow(diagram.id);
    expect(row.version).toBe(1);
    expect(row.document).toEqual({
      schemaVersion: 1,
      version: 1,
      nodes: [],
      edges: [],
    });
  });

  test("rejects a stale expected version with 409 and keeps the newer document", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const workspace = await createWorkspace(owner.cookie);
    const diagram = await createDiagram(owner.cookie, workspace.id);

    const newer = await saveDiagram(
      owner.cookie,
      workspace.id,
      diagram.id,
      savedDocument(1),
    );
    expect(newer.statusCode).toBe(200);

    // A client still holding version 1 tries to save; the row is already 2.
    const stale = await saveDiagram(
      owner.cookie,
      workspace.id,
      diagram.id,
      savedDocument(1, {
        nodes: savedDocument(1).nodes.slice(0, 1),
        edges: [],
      }),
    );
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toEqual({
      error: {
        code: "VERSION_CONFLICT",
        message:
          "This diagram changed since you loaded it. Reload and try again.",
      },
    });

    const row = await readDiagramRow(diagram.id);
    expect(row.version).toBe(2);
    expect(row.document).toEqual(savedDocument(2));
  });

  test("allows only one of two concurrent saves with the same expected version", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const workspace = await createWorkspace(owner.cookie);
    const diagram = await createDiagram(owner.cookie, workspace.id);

    // Two different documents racing on the same expected version. The row
    // lock serializes them, so exactly one commits and the other conflicts.
    const first = savedDocument(1, { edges: [] });
    const second = savedDocument(1, {
      edges: [{ id: "link-1", source: "node-core", target: "node-edge" }],
    });
    const responses = await Promise.all([
      saveDiagram(owner.cookie, workspace.id, diagram.id, first),
      saveDiagram(owner.cookie, workspace.id, diagram.id, second),
    ]);
    expect(responses.map((response) => response.statusCode).sort()).toEqual([
      200, 409,
    ]);

    const winnerIndex = responses.findIndex(
      (response) => response.statusCode === 200,
    );
    const loser = responses[1 - winnerIndex]!;
    expect(loser.json()).toMatchObject({
      error: { code: "VERSION_CONFLICT" },
    });
    const winner = (
      responses[winnerIndex]!.json() as { diagram: DiagramDetail }
    ).diagram;
    expect(winner.version).toBe(2);

    // The committed row matches the winner exactly.
    const row = await readDiagramRow(diagram.id);
    expect(row.version).toBe(2);
    expect(row.document).toEqual({
      ...(winnerIndex === 0 ? first : second),
      version: 2,
    });
  });

  test("rejects unauthenticated saves with 401", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const workspace = await createWorkspace(owner.cookie);
    const diagram = await createDiagram(owner.cookie, workspace.id);

    const response = await app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`,
      headers: { origin: TEST_ORIGIN, "content-type": "application/json" },
      payload: { document: savedDocument(1) },
    });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
    });
  });

  test("requires the permitted origin and a JSON content type", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const workspace = await createWorkspace(owner.cookie);
    const diagram = await createDiagram(owner.cookie, workspace.id);
    const url = `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`;

    // Missing origin on an unsafe method.
    const noOrigin = await app.inject({
      method: "PUT",
      url,
      headers: {
        "content-type": "application/json",
        cookie: `${SESSION_COOKIE_NAME}=${owner.cookie}`,
      },
      payload: { document: savedDocument(1) },
    });
    expect(noOrigin.statusCode).toBe(403);
    expect(noOrigin.json()).toEqual({
      error: {
        code: "FORBIDDEN_ORIGIN",
        message: "Request origin is not permitted.",
      },
    });

    // Wrong content type on an unsafe method.
    const textPlain = await app.inject({
      method: "PUT",
      url,
      headers: {
        origin: TEST_ORIGIN,
        "content-type": "text/plain",
        cookie: `${SESSION_COOKIE_NAME}=${owner.cookie}`,
      },
      payload: JSON.stringify({ document: savedDocument(1) }),
    });
    expect(textPlain.statusCode).toBe(400);
    expect(textPlain.json()).toEqual({
      error: {
        code: "INVALID_CONTENT_TYPE",
        message: "Requests must use application/json.",
      },
    });

    // Malformed JSON with a JSON content type.
    const malformed = await app.inject({
      method: "PUT",
      url,
      headers: unsafeHeaders(owner.cookie),
      payload: '{"document": ',
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toEqual({
      error: {
        code: "INVALID_REQUEST",
        message: "Request body must be valid JSON.",
      },
    });
  });

  test("rejects a body above the 4 MiB route limit with 413 PAYLOAD_TOO_LARGE", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const workspace = await createWorkspace(owner.cookie);
    const diagram = await createDiagram(owner.cookie, workspace.id);

    // A body far above the save route's 4 MiB transport limit. Fastify rejects
    // it during body parsing, before validation, so the logical document bounds
    // are irrelevant here; this exercises the transport rejection and its 413
    // mapping rather than validation.
    const oversizedBody = JSON.stringify({
      document: {
        schemaVersion: 1,
        version: 1,
        nodes: [],
        edges: [],
        padding: "x".repeat(4_500_000),
      },
    });
    expect(Buffer.byteLength(oversizedBody, "utf8")).toBeGreaterThan(
      4 * 1024 * 1024,
    );

    const response = await app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`,
      headers: unsafeHeaders(owner.cookie),
      payload: oversizedBody,
    });
    expect(response.statusCode).toBe(413);
    expect(response.json()).toEqual({
      error: {
        code: "PAYLOAD_TOO_LARGE",
        message: "Request body is too large.",
      },
    });
  });

  test("saves a valid document above the previous 1 MiB default limit", async () => {
    const owner = await registerUser("owner@example.com", "Owner");
    const workspace = await createWorkspace(owner.cookie);
    const diagram = await createDiagram(owner.cookie, workspace.id);

    // A maximal valid document: 500 text nodes and 1000 edges, each with an
    // emoji label at the 200-code-unit limit and unique 128-character ASCII
    // ids. Serialized it exceeds the previous 1 MiB Fastify default, so a 200
    // response proves the raised 4 MiB route limit rather than only the 413
    // rejection path.
    // One fire emoji is a single code point but two UTF-16 code units, so 100
    // of them sit exactly at the 200-code-unit label limit.
    const emojiLabel = "\u{1F525}".repeat(100);
    const nodes: DiagramNode[] = Array.from({ length: 500 }, (_, index) => ({
      id: `node-${String(index).padStart(123, "0")}`,
      type: "text",
      position: { x: index, y: -index },
      label: emojiLabel,
    }));
    const nodeIds = nodes.map((node) => node.id);
    const edges: DiagramEdge[] = Array.from({ length: 1000 }, (_, index) => ({
      id: `edge-${String(index).padStart(123, "0")}`,
      source: nodeIds[index % nodeIds.length]!,
      target: nodeIds[(index + 1) % nodeIds.length]!,
      label: emojiLabel,
    }));
    const document: DiagramDocument = {
      schemaVersion: 1,
      version: 1,
      nodes,
      edges,
    };
    expect(
      Buffer.byteLength(JSON.stringify({ document }), "utf8"),
    ).toBeGreaterThan(1024 * 1024);

    const response = await saveDiagram(
      owner.cookie,
      workspace.id,
      diagram.id,
      document,
    );
    expect(response.statusCode).toBe(200);
    const saved = (response.json() as { diagram: DiagramDetail }).diagram;
    expect(saved.version).toBe(2);
    expect(saved.document.version).toBe(2);
  });
});
