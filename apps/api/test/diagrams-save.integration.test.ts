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
import { applyDiagramOperation } from "../src/diagrams/service.ts";
import { DiagramNotFoundError } from "../src/access/errors.ts";
import { InvalidDiagramMutationError } from "../src/diagrams/errors.ts";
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

describe("committed diagram operations", () => {
  async function fixture() {
    const owner = await registerUser("operations-owner@example.com");
    const member = await registerUser("operations-member@example.com");
    const workspace = await createWorkspace(owner.cookie);
    const diagram = await createDiagram(owner.cookie, workspace.id);
    expect(
      (await addMember(owner.cookie, workspace.id, member.user.email))
        .statusCode,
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
    const apply = (
      input: unknown,
      actorId = owner.user.id,
      workspaceId = workspace.id,
      diagramId = diagram.id,
    ) =>
      applyDiagramOperation(
        database.db,
        { actorId, workspaceId, diagramId },
        input,
      );
    const read = async () => {
      const response = await app.inject({
        method: "GET",
        url: `/api/workspaces/${workspace.id}/diagrams/${diagram.id}`,
        headers: cookieHeader(member.cookie),
      });
      expect(response.statusCode).toBe(200);
      return response.json<{ diagram: DiagramDetail }>().diagram;
    };
    return { start, apply, read, owner, member, workspace };
  }

  const rename = {
    opId: "rename",
    kind: "node.patch",
    payload: { id: "node-core", changes: { label: "Renamed" } },
  };
  const move = {
    opId: "move",
    kind: "node.move",
    payload: { id: "node-edge", position: { x: -0, y: 43 } },
  };

  test.each(["sequential", "concurrent"])(
    "preserves independent edits with %s delivery",
    async (delivery) => {
      const { start, apply, member, read, owner, workspace } = await fixture();
      expect(await read()).toEqual(start);
      const results =
        delivery === "concurrent"
          ? await Promise.all([apply(rename), apply(move, member.user.id)])
          : [await apply(rename), await apply(move, member.user.id)];
      expect(results.map(({ receipt }) => receipt.version).sort()).toEqual([
        start.version + 1,
        start.version + 2,
      ]);
      const stale = await saveDiagram(
        owner.cookie,
        workspace.id,
        start.id,
        start.document,
      );
      expect(stale.statusCode).toBe(409);
      const current = await read();
      expect(current.version).toBe(start.version + 2);
      expect(current.document.version).toBe(current.version);
      expect(current.document.nodes).toEqual([
        { ...start.document.nodes[0], label: "Renamed" },
        { ...start.document.nodes[1], position: { x: 0, y: 43 } },
      ]);
      expect(current.document.edges).toEqual(start.document.edges);
    },
  );

  test("applies last accepted fields and removes incident edges atomically", async () => {
    const { start, apply, read, member } = await fixture();
    await apply({
      ...rename,
      payload: {
        ...rename.payload,
        changes: { label: "First", shape: "ellipse", colorToken: null },
      },
    });
    await apply(rename, member.user.id);
    const patched = await read();
    expect(patched.document.nodes[0]).toEqual({
      id: "node-core",
      type: "shape",
      position: { x: 120, y: -40 },
      label: "Renamed",
      shape: "ellipse",
    });
    const removal = {
      opId: "remove",
      kind: "node.delete",
      payload: { id: "node-core" },
    };
    await apply(removal);
    const removed = await read();
    expect(removed.version).toBe(start.version + 3);
    expect(removed.document.nodes).toEqual([start.document.nodes[1]]);
    expect(removed.document.edges).toEqual([]);
    await expect(apply({ ...rename, opId: "late" })).rejects.toMatchObject({
      reason: "missing-target",
    });
    await expect(
      apply({ ...removal, opId: "late-delete" }),
    ).rejects.toMatchObject({ reason: "missing-target" });
    await expect(
      apply({
        opId: "dangling",
        kind: "edge.create",
        payload: {
          edge: { id: "new-edge", source: "node-edge", target: "node-core" },
        },
      }),
    ).rejects.toMatchObject({ reason: "missing-endpoint" });
    expect(await apply(rename, member.user.id)).toMatchObject({
      replayed: true,
      receipt: { version: start.version + 2 },
    });
    expect(await read()).toEqual(removed);
  });

  test("deduplicates overlapping delivery and rejects altered or unauthorized replay", async () => {
    const { start, apply, read, owner } = await fixture();
    const results = await Promise.all([apply(move), apply(move)]);
    expect(results.map(({ replayed }) => replayed).sort()).toEqual([
      false,
      true,
    ]);
    expect(results[0]?.receipt).toEqual(results[1]?.receipt);
    expect(results[0]?.receipt.version).toBe(start.version + 1);
    await expect(
      apply({
        ...move,
        payload: { ...move.payload, position: { x: 1, y: 43 } },
      }),
    ).rejects.toMatchObject({ reason: "op-id-reused" });
    const outsider = await registerUser("operations-outsider@example.com");
    await expect(apply(move, outsider.user.id)).rejects.toBeInstanceOf(
      DiagramNotFoundError,
    );
    await expect(
      apply(move, owner.user.id, UNKNOWN_UUID),
    ).rejects.toBeInstanceOf(DiagramNotFoundError);
    await expect(
      apply(move, owner.user.id, start.workspaceId, UNKNOWN_UUID),
    ).rejects.toBeInstanceOf(DiagramNotFoundError);
    expect((await read()).version).toBe(start.version + 1);
    expect(
      (
        await database.pool.query(
          "SELECT count(*)::int AS count FROM diagram_operation_receipts",
        )
      ).rows,
    ).toEqual([{ count: 1 }]);
  });

  test("rejects invalid input and rolls back a document update when receipt insertion fails", async () => {
    const { start, apply, read } = await fixture();
    await expect(
      apply({ ...rename, actorId: UNKNOWN_UUID }),
    ).rejects.toBeInstanceOf(InvalidDiagramMutationError);
    await expect(
      apply({ ...rename, version: start.version }),
    ).rejects.toBeInstanceOf(InvalidDiagramMutationError);
    await expect(
      apply({
        ...move,
        payload: { ...move.payload, position: { x: Infinity, y: 0 } },
      }),
    ).rejects.toBeInstanceOf(InvalidDiagramMutationError);
    await expect(
      apply({
        ...rename,
        payload: { id: "node-edge", changes: { shape: "ellipse" } },
      }),
    ).rejects.toBeInstanceOf(InvalidDiagramMutationError);
    await database.pool.query(
      "ALTER TABLE diagram_operation_receipts ADD CONSTRAINT test_reject_receipt CHECK (false)",
    );
    try {
      await expect(apply(rename)).rejects.toThrow(
        /insert into "diagram_operation_receipts"/,
      );
      expect(await read()).toEqual(start);
      expect(
        (
          await database.pool.query(
            "SELECT count(*)::int AS count FROM diagram_operation_receipts",
          )
        ).rows,
      ).toEqual([{ count: 0 }]);
    } finally {
      await database.pool.query(
        "ALTER TABLE diagram_operation_receipts DROP CONSTRAINT test_reject_receipt",
      );
    }
    expect(await apply(rename)).toMatchObject({
      replayed: false,
      receipt: { version: start.version + 1 },
    });
  });

  test("creates nodes and edges and supports clearing edge fields and deleting edges", async () => {
    const { start, apply, read } = await fixture();
    const node = {
      id: "new-node",
      type: "router",
      label: "",
      position: { x: 0, y: 0 },
    };
    const edge = {
      id: "new-edge",
      source: node.id,
      target: "node-core",
      label: "Link",
      colorToken: "accent",
    };
    await apply({ opId: "new-node", kind: "node.create", payload: { node } });
    await apply({ opId: "new-edge", kind: "edge.create", payload: { edge } });
    await expect(
      apply({
        opId: "collision",
        kind: "edge.create",
        payload: { edge: { ...edge, id: node.id } },
      }),
    ).rejects.toMatchObject({ reason: "occupied-id" });
    await apply({
      opId: "edge-fields",
      kind: "edge.patch",
      payload: { id: edge.id, changes: { label: null, colorToken: null } },
    });
    const updated = await read();
    expect(updated.document.edges.at(-1)).toEqual({
      id: edge.id,
      source: edge.source,
      target: edge.target,
    });
    await apply({
      opId: "delete-edge",
      kind: "edge.delete",
      payload: { id: edge.id },
    });
    const current = await read();
    expect(current.version).toBe(start.version + 4);
    expect(current.document.nodes.at(-1)).toEqual(node);
    expect(current.document.edges).toEqual(start.document.edges);
  });

  test("applies one atomic geometry patch, keeps legacy nodes unsized and rejects bad sizes", async () => {
    const { start, apply, read } = await fixture();
    expect("size" in start.document.nodes[0]!).toBe(false);
    const resized = await apply({
      opId: "resize-corner",
      kind: "node.patch",
      payload: {
        id: "node-core",
        changes: {
          position: { x: 96, y: -24 },
          size: { width: 240, height: 96 },
        },
      },
    });
    expect(resized.receipt.version).toBe(start.version + 1);
    const current = await read();
    expect(current.document.nodes[0]).toEqual({
      ...start.document.nodes[0],
      position: { x: 96, y: -24 },
      size: { width: 240, height: 96 },
    });
    expect(current.document.nodes[0]?.label).toBe("Core router");
    expect(current.document.nodes[0]?.shape).toBe("rectangle");
    expect(current.document.nodes[0]?.colorToken).toBe("primary-2");
    expect("size" in current.document.nodes[1]!).toBe(false);

    await expect(
      apply({
        opId: "bad-size",
        kind: "node.patch",
        payload: {
          id: "node-core",
          changes: { size: { width: 10, height: 96 } },
        },
      }),
    ).rejects.toBeInstanceOf(InvalidDiagramMutationError);
    const unchanged = await read();
    expect(unchanged.version).toBe(current.version);
    expect(unchanged.document).toEqual(current.document);
  });

  test("saves and reloads a custom node border and updates it live without losing geometry", async () => {
    const { workspace, owner, start } = await fixture();
    const customNode: DiagramNode = {
      id: "node-custom",
      type: "router",
      position: { x: 80, y: 40 },
      label: "Core router",
      colorToken: "#12A4D9",
      size: { width: 240, height: 96 },
    };
    const submitted: DiagramDocument = {
      schemaVersion: 1,
      version: start.version,
      nodes: [customNode],
      edges: [],
    };
    const savedResponse = await saveDiagram(
      owner.cookie,
      workspace.id,
      start.id,
      submitted,
    );
    expect(savedResponse.statusCode).toBe(200);
    const saved = savedResponse.json<{ diagram: DiagramDetail }>().diagram;
    expect(saved.document).toEqual({
      ...submitted,
      version: start.version + 1,
    });

    const fetched = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${start.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(fetched.statusCode).toBe(200);
    expect(fetched.json<{ diagram: DiagramDetail }>().diagram.document).toEqual(
      saved.document,
    );

    const apply = (input: unknown) =>
      applyDiagramOperation(
        database.db,
        {
          actorId: owner.user.id,
          workspaceId: workspace.id,
          diagramId: start.id,
        },
        input,
      );
    await apply({
      opId: "custom-color",
      kind: "node.patch",
      payload: { id: customNode.id, changes: { colorToken: "#E0A030" } },
    });
    const recolored = await readDiagramRow(start.id);
    expect(recolored.document.nodes[0]).toEqual({
      ...customNode,
      colorToken: "#E0A030",
    });

    await apply({
      opId: "preset-color",
      kind: "node.patch",
      payload: { id: customNode.id, changes: { colorToken: "accent" } },
    });
    const preset = await readDiagramRow(start.id);
    expect(preset.document.nodes[0]).toEqual({
      ...customNode,
      colorToken: "accent",
    });

    await apply({
      opId: "clear-color",
      kind: "node.patch",
      payload: { id: customNode.id, changes: { colorToken: null } },
    });
    const cleared = await readDiagramRow(start.id);
    expect(cleared.document.nodes[0]).toEqual({
      id: customNode.id,
      type: customNode.type,
      position: customNode.position,
      label: customNode.label,
      size: customNode.size,
    });

    await expect(
      apply({
        opId: "bad-custom-color",
        kind: "node.patch",
        payload: { id: customNode.id, changes: { colorToken: "#12a4d9" } },
      }),
    ).rejects.toBeInstanceOf(InvalidDiagramMutationError);
    const unchanged = await readDiagramRow(start.id);
    expect(unchanged.version).toBe(cleared.version);
    expect(unchanged.document).toEqual(cleared.document);
  });

  test("sets, preserves and clears endpoint arrowheads on connections", async () => {
    const { workspace, owner, start, apply, read } = await fixture();
    const startEdge = start.document.edges[0]!;
    await apply({
      opId: "start-arrow",
      kind: "edge.patch",
      payload: { id: startEdge.id, changes: { startArrowhead: "arrow" } },
    });
    let current = await read();
    expect(current.document.edges[0]).toEqual({
      ...startEdge,
      startArrowhead: "arrow",
    });

    await apply({
      opId: "end-arrow",
      kind: "edge.patch",
      payload: { id: startEdge.id, changes: { endArrowhead: "arrow" } },
    });
    current = await read();
    expect(current.document.edges[0]).toEqual({
      ...startEdge,
      startArrowhead: "arrow",
      endArrowhead: "arrow",
    });

    await apply({
      opId: "edge-color",
      kind: "edge.patch",
      payload: { id: startEdge.id, changes: { colorToken: "accent" } },
    });
    await apply({
      opId: "clear-start-arrow",
      kind: "edge.patch",
      payload: { id: startEdge.id, changes: { startArrowhead: null } },
    });
    current = await read();
    expect(current.document.edges[0]).toEqual({
      ...startEdge,
      colorToken: "accent",
      endArrowhead: "arrow",
    });

    await expect(
      apply({
        opId: "bad-arrow",
        kind: "edge.patch",
        payload: { id: startEdge.id, changes: { endArrowhead: "triangle" } },
      }),
    ).rejects.toBeInstanceOf(InvalidDiagramMutationError);

    const arrowEdge = {
      ...startEdge,
      startArrowhead: "arrow" as const,
      endArrowhead: "arrow" as const,
    };
    const savedResponse = await saveDiagram(
      owner.cookie,
      workspace.id,
      start.id,
      {
        schemaVersion: 1,
        version: current.version,
        nodes: current.document.nodes,
        edges: [arrowEdge],
      },
    );
    expect(savedResponse.statusCode).toBe(200);
    const saved = savedResponse.json<{ diagram: DiagramDetail }>().diagram;
    expect(saved.document.edges).toEqual([arrowEdge]);
    const fetched = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${start.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(fetched.statusCode).toBe(200);
    expect(fetched.json<{ diagram: DiagramDetail }>().diagram.document).toEqual(
      saved.document,
    );

    const invalidSave = await saveDiagram(
      owner.cookie,
      workspace.id,
      start.id,
      {
        schemaVersion: 1,
        version: saved.version,
        nodes: saved.document.nodes,
        edges: [{ ...arrowEdge, endArrowhead: "triangle" as never }],
      },
    );
    expect(invalidSave.statusCode).toBe(400);
  });

  test("saves and reloads Diamond, Parallelogram and rounding and preserves concurrent fields", async () => {
    const { workspace, owner, member, start } = await fixture();
    const submitted: DiagramDocument = {
      schemaVersion: 1,
      version: start.version,
      nodes: [
        {
          id: "n-decision",
          type: "shape",
          shape: "diamond",
          position: { x: 0, y: 0 },
          label: "Timed out?",
          colorToken: "#12A4D9",
          size: { width: 200, height: 110 },
          cornerRounding: 50,
        },
        {
          id: "n-input",
          type: "shape",
          shape: "parallelogram",
          position: { x: 260, y: 0 },
          label: "Retry attempt",
          size: { width: 200, height: 80 },
          cornerRounding: 0,
        },
      ],
      edges: [
        {
          id: "e-yes",
          source: "n-decision",
          target: "n-input",
          label: "Yes",
        },
      ],
    };
    const savedResponse = await saveDiagram(
      owner.cookie,
      workspace.id,
      start.id,
      submitted,
    );
    expect(savedResponse.statusCode).toBe(200);
    const saved = savedResponse.json<{ diagram: DiagramDetail }>().diagram;
    expect(saved.document).toEqual({
      ...submitted,
      version: start.version + 1,
    });

    const fetched = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${start.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(fetched.statusCode).toBe(200);
    expect(fetched.json<{ diagram: DiagramDetail }>().diagram.document).toEqual(
      saved.document,
    );

    const apply = (input: unknown, actorId = owner.user.id) =>
      applyDiagramOperation(
        database.db,
        {
          actorId,
          workspaceId: workspace.id,
          diagramId: start.id,
        },
        input,
      );
    await apply({
      opId: "round-diamond",
      kind: "node.patch",
      payload: {
        id: "n-decision",
        changes: { cornerRounding: 80 },
      },
    });
    await apply(
      {
        opId: "rename-diamond",
        kind: "node.patch",
        payload: {
          id: "n-decision",
          changes: { label: "Timed out after retry?" },
        },
      },
      member.user.id,
    );
    const patched = await readDiagramRow(start.id);
    expect(patched.document.nodes[0]).toEqual({
      ...submitted.nodes[0],
      label: "Timed out after retry?",
      cornerRounding: 80,
    });
    expect(patched.document.nodes[1]).toEqual(submitted.nodes[1]);
    expect(patched.document.edges).toEqual(submitted.edges);

    await expect(
      apply({
        opId: "bad-rounding",
        kind: "node.patch",
        payload: { id: "n-decision", changes: { cornerRounding: 101 } },
      }),
    ).rejects.toBeInstanceOf(InvalidDiagramMutationError);
    await expect(
      apply({
        opId: "round-ellipse",
        kind: "node.patch",
        payload: {
          id: "n-input",
          changes: { shape: "ellipse", cornerRounding: 20 },
        },
      }),
    ).rejects.toBeInstanceOf(InvalidDiagramMutationError);

    await apply({
      opId: "switch-ellipse",
      kind: "node.patch",
      payload: {
        id: "n-decision",
        changes: { shape: "ellipse", cornerRounding: null },
      },
    });
    const switched = await readDiagramRow(start.id);
    expect(switched.document.nodes[0]).toEqual({
      id: "n-decision",
      type: "shape",
      shape: "ellipse",
      position: { x: 0, y: 0 },
      label: "Timed out after retry?",
      colorToken: "#12A4D9",
      size: { width: 200, height: 110 },
    });

    const invalidSave = await saveDiagram(
      owner.cookie,
      workspace.id,
      start.id,
      {
        schemaVersion: 1,
        version: switched.version,
        nodes: [
          {
            id: "n-bad",
            type: "shape",
            shape: "ellipse",
            position: { x: 0, y: 0 },
            label: "Bad",
            cornerRounding: 30,
          },
        ],
        edges: [],
      },
    );
    expect(invalidSave.statusCode).toBe(400);
  });

  test("saves and reloads Client and Load balancer identities with mixed legacy connections", async () => {
    const { workspace, owner, start } = await fixture();
    const submitted: DiagramDocument = {
      schemaVersion: 1,
      version: start.version,
      nodes: [
        {
          id: "n-client",
          type: "client",
          position: { x: 0, y: 0 },
          label: "Client",
        },
        {
          id: "n-lb",
          type: "load-balancer",
          position: { x: 200, y: 0 },
          label: "Load balancer",
        },
        {
          id: "n-server",
          type: "server",
          position: { x: 400, y: 0 },
          label: "Old checkout",
        },
      ],
      edges: [
        { id: "e-client-lb", source: "n-client", target: "n-lb" },
        { id: "e-lb-server", source: "n-lb", target: "n-server" },
      ],
    };
    const savedResponse = await saveDiagram(
      owner.cookie,
      workspace.id,
      start.id,
      submitted,
    );
    expect(savedResponse.statusCode).toBe(200);
    const saved = savedResponse.json<{ diagram: DiagramDetail }>().diagram;
    expect(saved.version).toBe(start.version + 1);
    expect(saved.document).toEqual({
      ...submitted,
      version: start.version + 1,
    });

    const fetched = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${start.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(fetched.statusCode).toBe(200);
    expect(fetched.json<{ diagram: DiagramDetail }>().diagram.document).toEqual(
      saved.document,
    );

    const apply = (input: unknown) =>
      applyDiagramOperation(
        database.db,
        {
          actorId: owner.user.id,
          workspaceId: workspace.id,
          diagramId: start.id,
        },
        input,
      );
    await apply({
      opId: "rename-client",
      kind: "node.patch",
      payload: { id: "n-client", changes: { label: "Returning buyer" } },
    });
    await apply({
      opId: "resize-balancer",
      kind: "node.patch",
      payload: { id: "n-lb", changes: { size: { width: 240, height: 96 } } },
    });
    await apply({
      opId: "color-balancer",
      kind: "node.patch",
      payload: { id: "n-lb", changes: { colorToken: "#12A4D9" } },
    });
    const row = await readDiagramRow(start.id);
    expect(row.document.nodes.map((node) => node.type)).toEqual([
      "client",
      "load-balancer",
      "server",
    ]);
    expect(row.document.nodes[0]).toMatchObject({
      id: "n-client",
      type: "client",
      label: "Returning buyer",
    });
    expect(row.document.nodes[1]).toMatchObject({
      id: "n-lb",
      type: "load-balancer",
      label: "Load balancer",
      size: { width: 240, height: 96 },
      colorToken: "#12A4D9",
    });
    expect(row.document.edges).toEqual(submitted.edges);

    const reloaded = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${start.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(reloaded.statusCode).toBe(200);
    expect(
      reloaded.json<{ diagram: DiagramDetail }>().diagram.document,
    ).toEqual(row.document);
  });

  test("saves and reloads a UML Component with mixed legacy connections and preserves it across edits", async () => {
    const { workspace, owner, start } = await fixture();
    const submitted: DiagramDocument = {
      schemaVersion: 1,
      version: start.version,
      nodes: [
        {
          id: "n-component",
          type: "component",
          position: { x: 0, y: 0 },
          label: "Component",
        },
        {
          id: "n-database",
          type: "database",
          position: { x: 200, y: 0 },
          label: "PostgreSQL",
        },
      ],
      edges: [
        {
          id: "e-component-db",
          source: "n-component",
          target: "n-database",
          label: "SQL",
        },
      ],
    };
    const savedResponse = await saveDiagram(
      owner.cookie,
      workspace.id,
      start.id,
      submitted,
    );
    expect(savedResponse.statusCode).toBe(200);
    const saved = savedResponse.json<{ diagram: DiagramDetail }>().diagram;
    expect(saved.version).toBe(start.version + 1);
    expect(saved.document).toEqual({
      ...submitted,
      version: start.version + 1,
    });

    const fetched = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${start.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(fetched.statusCode).toBe(200);
    expect(fetched.json<{ diagram: DiagramDetail }>().diagram.document).toEqual(
      saved.document,
    );

    const apply = (input: unknown) =>
      applyDiagramOperation(
        database.db,
        {
          actorId: owner.user.id,
          workspaceId: workspace.id,
          diagramId: start.id,
        },
        input,
      );
    // Renaming must keep the canonical component identity; the labeled
    // connection is an ordinary existing edge, not a UML relationship.
    await apply({
      opId: "rename-component",
      kind: "node.patch",
      payload: { id: "n-component", changes: { label: "Checkout service" } },
    });
    await apply({
      opId: "resize-component",
      kind: "node.patch",
      payload: {
        id: "n-component",
        changes: { size: { width: 240, height: 96 } },
      },
    });
    await apply({
      opId: "recolor-component",
      kind: "node.patch",
      payload: { id: "n-component", changes: { colorToken: "#12A4D9" } },
    });
    const row = await readDiagramRow(start.id);
    expect(row.document.nodes).toEqual([
      {
        id: "n-component",
        type: "component",
        position: { x: 0, y: 0 },
        label: "Checkout service",
        size: { width: 240, height: 96 },
        colorToken: "#12A4D9",
      },
      submitted.nodes[1],
    ]);
    expect(row.document.edges).toEqual(submitted.edges);

    const reloaded = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${start.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(reloaded.statusCode).toBe(200);
    expect(
      reloaded.json<{ diagram: DiagramDetail }>().diagram.document,
    ).toEqual(row.document);
  });

  test("saves and reloads Queue and Worker with labeled arrow connections and preserves them across edits", async () => {
    const { workspace, owner, start } = await fixture();
    const submitted: DiagramDocument = {
      schemaVersion: 1,
      version: start.version,
      nodes: [
        {
          id: "n-api",
          type: "api-service",
          position: { x: 0, y: 0 },
          label: "Orders API",
        },
        {
          id: "n-queue",
          type: "queue",
          position: { x: 200, y: 0 },
          label: "Order jobs",
        },
        {
          id: "n-worker",
          type: "worker",
          position: { x: 400, y: 0 },
          label: "Order processor",
        },
        {
          id: "n-database",
          type: "database",
          position: { x: 600, y: 0 },
          label: "Orders DB",
        },
      ],
      edges: [
        {
          id: "e-api-queue",
          source: "n-api",
          target: "n-queue",
          label: "Enqueue job",
          endArrowhead: "arrow",
        },
        {
          id: "e-queue-worker",
          source: "n-queue",
          target: "n-worker",
          label: "Deliver job",
          endArrowhead: "arrow",
        },
        {
          id: "e-worker-db",
          source: "n-worker",
          target: "n-database",
          label: "Write order record",
          endArrowhead: "arrow",
        },
      ],
    };
    const savedResponse = await saveDiagram(
      owner.cookie,
      workspace.id,
      start.id,
      submitted,
    );
    expect(savedResponse.statusCode).toBe(200);
    const saved = savedResponse.json<{ diagram: DiagramDetail }>().diagram;
    expect(saved.version).toBe(start.version + 1);
    expect(saved.document).toEqual({
      ...submitted,
      version: start.version + 1,
    });

    const fetched = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${start.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(fetched.statusCode).toBe(200);
    expect(fetched.json<{ diagram: DiagramDetail }>().diagram.document).toEqual(
      saved.document,
    );

    const apply = (input: unknown) =>
      applyDiagramOperation(
        database.db,
        {
          actorId: owner.user.id,
          workspaceId: workspace.id,
          diagramId: start.id,
        },
        input,
      );
    await apply({
      opId: "rename-queue",
      kind: "node.patch",
      payload: { id: "n-queue", changes: { label: "Pending jobs" } },
    });
    await apply({
      opId: "rename-worker",
      kind: "node.patch",
      payload: { id: "n-worker", changes: { label: "Background worker" } },
    });
    await apply({
      opId: "resize-worker",
      kind: "node.patch",
      payload: {
        id: "n-worker",
        changes: { size: { width: 240, height: 96 } },
      },
    });
    await apply({
      opId: "color-queue",
      kind: "node.patch",
      payload: { id: "n-queue", changes: { colorToken: "#12A4D9" } },
    });
    const row = await readDiagramRow(start.id);
    expect(row.document.nodes.map((node) => node.type)).toEqual([
      "api-service",
      "queue",
      "worker",
      "database",
    ]);
    expect(row.document.nodes[1]).toMatchObject({
      id: "n-queue",
      type: "queue",
      label: "Pending jobs",
      colorToken: "#12A4D9",
    });
    expect(row.document.nodes[2]).toMatchObject({
      id: "n-worker",
      type: "worker",
      label: "Background worker",
      size: { width: 240, height: 96 },
    });
    expect(row.document.edges).toEqual(submitted.edges);

    const reloaded = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${start.id}`,
      headers: cookieHeader(owner.cookie),
    });
    expect(reloaded.statusCode).toBe(200);
    expect(
      reloaded.json<{ diagram: DiagramDetail }>().diagram.document,
    ).toEqual(row.document);
  });

  test("saves endpoint choices and empty labels while preserving an explicit shape name", async () => {
    const { workspace, owner, start, apply, read } = await fixture();
    const shape: DiagramNode = {
      id: "shape",
      type: "shape",
      shape: "rectangle",
      position: { x: 10, y: 10 },
      label: "",
    };
    const legacy = start.document.edges[0]!;
    const left: DiagramEdge = {
      ...legacy,
      id: "left",
      sourceSide: "left",
      targetSide: "left",
      endArrowhead: "arrow",
    };
    const right: DiagramEdge = {
      ...legacy,
      id: "right",
      sourceSide: "right",
      targetSide: "right",
    };
    const document = {
      ...start.document,
      edges: [legacy, left, right],
      nodes: [
        ...start.document.nodes,
        shape,
        { ...shape, id: "named", label: "Rectangle" },
      ],
    };
    const response = await saveDiagram(
      owner.cookie,
      workspace.id,
      start.id,
      document,
    );
    expect(response.statusCode).toBe(200);
    const saved = (await read()).document;
    expect(saved).toEqual({ ...document, version: start.version + 1 });

    for (const field of ["sourceSide", "targetSide"] as const) {
      for (const invalid of ["top", "Left", null, 1]) {
        const edge = { ...left, [field]: invalid };
        const rejected = await saveDiagram(
          owner.cookie,
          workspace.id,
          start.id,
          { ...saved, edges: [edge] },
        );
        expect(rejected.statusCode).toBe(400);
        await expect(
          apply({
            opId: "invalid-side",
            kind: "edge.create",
            payload: { edge: { ...edge, id: "new" } },
          }),
        ).rejects.toBeInstanceOf(InvalidDiagramMutationError);
      }
    }
    expect((await read()).document).toEqual(saved);
  });

  test("round-trips bend points through save and live patches and clears with null", async () => {
    const { owner, workspace, start, apply, read } = await fixture();
    const originalEdge = start.document.edges[0]!;
    expect("bendPoints" in originalEdge).toBe(false);
    const bendPoints = [
      { x: 40, y: -20 },
      { x: 280, y: 160 },
    ];
    const routedEdge: DiagramEdge = {
      ...originalEdge,
      sourceSide: "left",
      targetSide: "left",
      colorToken: "accent",
      endArrowhead: "arrow",
      bendPoints,
    };
    const document: DiagramDocument = {
      ...start.document,
      edges: [routedEdge],
    };
    const savedResponse = await saveDiagram(
      owner.cookie,
      workspace.id,
      start.id,
      document,
    );
    expect(savedResponse.statusCode).toBe(200);
    const reloaded = await read();
    expect(reloaded.version).toBe(start.version + 1);
    expect(reloaded.document).toEqual({
      ...document,
      version: reloaded.version,
    });
    expect(reloaded.document.edges[0]?.bendPoints).toEqual(bendPoints);

    const moved = [
      { x: 100, y: 220 },
      { x: 300, y: 240 },
    ];
    const patch = await apply({
      opId: "move-route",
      kind: "edge.patch",
      payload: { id: originalEdge.id, changes: { bendPoints: moved } },
    });
    expect(patch.receipt.version).toBe(reloaded.version + 1);
    expect((await read()).document.edges[0]).toEqual({
      ...routedEdge,
      bendPoints: moved,
    });

    for (const invalid of [
      [],
      [{ x: Number.NaN, y: 0 }],
      [{ x: 1_000_001, y: 0 }],
      [{ x: 0, y: 0, z: 1 }],
      Array.from({ length: 33 }, (_, index) => ({ x: index, y: 0 })),
    ]) {
      await expect(
        apply({
          opId: "bad-route",
          kind: "edge.patch",
          payload: { id: originalEdge.id, changes: { bendPoints: invalid } },
        }),
      ).rejects.toBeInstanceOf(InvalidDiagramMutationError);
    }
    const rejectedSave = await saveDiagram(
      owner.cookie,
      workspace.id,
      start.id,
      {
        ...(await read()).document,
        edges: [{ ...routedEdge, bendPoints: [{ x: 0 }] }],
      },
    );
    expect(rejectedSave.statusCode).toBe(400);

    const cleared = await apply({
      opId: "clear-route",
      kind: "edge.patch",
      payload: { id: originalEdge.id, changes: { bendPoints: null } },
    });
    expect(cleared.receipt.version).toBe(patch.receipt.version + 1);
    const clearedDocument = await read();
    expect(clearedDocument.version).toBe(cleared.receipt.version);
    const clearedEdge = clearedDocument.document.edges[0]!;
    const expectedCleared: DiagramEdge = { ...routedEdge };
    delete expectedCleared.bendPoints;
    expect(clearedEdge).toEqual(expectedCleared);
    expect("bendPoints" in clearedEdge).toBe(false);
    expect(clearedEdge.label).toBe(originalEdge.label);
    expect(clearedEdge.colorToken).toBe("accent");
    expect(clearedEdge.endArrowhead).toBe("arrow");
    expect(clearedEdge.sourceSide).toBe("left");
    expect(clearedEdge.targetSide).toBe("left");
  });

  test("round-trips shape fill and rejects invalid or non-shape fill", async () => {
    const { workspace, owner, start, apply, read } = await fixture();
    const nodes: DiagramNode[] = [
      {
        id: "area",
        type: "shape",
        shape: "rectangle",
        position: { x: 1, y: 2 },
        label: "Area",
        colorToken: "danger",
        cornerRounding: 35,
        fill: "none",
      },
      {
        id: "inner",
        type: "shape",
        shape: "ellipse",
        position: { x: 20, y: 20 },
        label: "Inner",
        fill: "#12A4D9",
      },
      { id: "text", type: "text", position: { x: 0, y: 0 }, label: "Caption" },
    ];
    const response = await saveDiagram(owner.cookie, workspace.id, start.id, {
      schemaVersion: 1,
      version: start.version,
      nodes,
      edges: [],
    });
    expect(response.statusCode).toBe(200);
    const stored = await read();
    expect(stored.document.nodes).toEqual(nodes);
    for (const fill of [
      "none",
      "accent",
      "success",
      "warning",
      "danger",
      "text-secondary",
      "#A1B2C3",
    ]) {
      await apply({
        opId: `accept-${fill.replace("#", "")}`,
        kind: "node.patch",
        payload: { id: "area", changes: { fill } },
      });
    }
    for (const [id, fill] of [
      ["area", "#12345678"],
      ["area", "legacy-blue"],
      ["area", "#aabbcc"],
      ["text", "accent"],
    ]) {
      const invalidSave = await saveDiagram(
        owner.cookie,
        workspace.id,
        start.id,
        {
          ...(await read()).document,
          nodes: nodes.map((node) =>
            node.id === id ? { ...node, fill: fill as never } : node,
          ),
        },
      );
      expect(invalidSave.statusCode).toBe(400);
      await expect(
        apply({
          opId: "invalid-fill",
          kind: "node.patch",
          payload: { id, changes: { fill } },
        }),
      ).rejects.toBeInstanceOf(InvalidDiagramMutationError);
    }
    await apply({
      opId: "reset-fill",
      kind: "node.patch",
      payload: { id: "area", changes: { fill: null } },
    });
    const expected = { ...nodes[0] };
    delete expected.fill;
    expect((await read()).document.nodes[0]).toEqual(expected);
  });
});
