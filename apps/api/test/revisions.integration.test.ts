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
  DiagramRevisionDetail,
  DiagramRevisionSummary,
  RealtimeServerMessage,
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
let wsUrl: string;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Presence frames (S7B) are expected room traffic; only diagram frames —
// snapshot, ack, broadcast and error — can indicate a revision broadcast.
function isPresenceFrame(message: RealtimeServerMessage): boolean {
  return (
    message.type === "participants" ||
    message.type === "participant" ||
    message.type === "participant-left"
  );
}

function isDiagramFrame(message: RealtimeServerMessage): boolean {
  return !isPresenceFrame(message);
}

// Minimal programmatic socket client (same shape as the realtime suite's) so
// the no-broadcast guarantee can be observed against a real joined room.
type Waiter = {
  predicate: (message: RealtimeServerMessage) => boolean;
  resolve: (message: RealtimeServerMessage) => void;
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
  return String(data);
}

class TestClient {
  readonly socket: WebSocket;
  private messages: RealtimeServerMessage[] = [];
  private waiters: Waiter[] = [];

  constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on("message", (data, isBinary) => {
      if (isBinary) {
        return;
      }
      try {
        this.messages.push(
          JSON.parse(rawDataToString(data)) as RealtimeServerMessage,
        );
      } catch {
        return;
      }
      this.flushWaiters();
    });
  }

  private flushWaiters(): void {
    for (let index = this.waiters.length - 1; index >= 0; index -= 1) {
      const waiter = this.waiters[index]!;
      const messageIndex = this.messages.findIndex(waiter.predicate);
      if (messageIndex >= 0) {
        const [message] = this.messages.splice(messageIndex, 1);
        clearTimeout(waiter.timer);
        this.waiters.splice(index, 1);
        waiter.resolve(message!);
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
    const messageIndex = this.messages.findIndex(predicate);
    if (messageIndex >= 0) {
      return Promise.resolve(this.messages.splice(messageIndex, 1)[0]!);
    }
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        predicate,
        resolve,
        timer: setTimeout(() => {
          this.waiters = this.waiters.filter((entry) => entry !== waiter);
          reject(new Error("Timed out waiting for message"));
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  async expectNoMessage(
    predicate: (message: RealtimeServerMessage) => boolean,
    waitMs = 300,
  ): Promise<void> {
    await delay(waitMs);
    const found = this.messages.find(predicate);
    if (found) {
      throw new Error(`Unexpected message: ${JSON.stringify(found)}`);
    }
  }

  close(): void {
    if (
      this.socket.readyState === WebSocket.OPEN ||
      this.socket.readyState === WebSocket.CONNECTING
    ) {
      this.socket.close();
    }
  }
}

async function connect(cookie: string): Promise<TestClient> {
  const socket = new WebSocket(wsUrl, {
    headers: {
      cookie: `${SESSION_COOKIE_NAME}=${cookie}`,
      origin: TEST_ORIGIN,
    },
  });
  const client = new TestClient(socket);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Timed out connecting")),
      3000,
    );
    socket.once("open", () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
  return client;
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

function revisionsUrl(workspaceId: string, diagramId: string): string {
  return `/api/workspaces/${workspaceId}/diagrams/${diagramId}/revisions`;
}

function revisionDetailUrl(
  workspaceId: string,
  diagramId: string,
  revisionId: string,
): string {
  return `${revisionsUrl(workspaceId, diagramId)}/${revisionId}`;
}

function captureRevision(
  cookie: string,
  workspaceId: string,
  diagramId: string,
  payload: unknown,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "POST",
    url: revisionsUrl(workspaceId, diagramId),
    headers: unsafeHeaders(cookie),
    payload,
  });
}

function listRevisions(
  cookie: string,
  workspaceId: string,
  diagramId: string,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "GET",
    url: revisionsUrl(workspaceId, diagramId),
    headers: cookieHeader(cookie),
  });
}

function getRevision(
  cookie: string,
  workspaceId: string,
  diagramId: string,
  revisionId: string,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "GET",
    url: revisionDetailUrl(workspaceId, diagramId, revisionId),
    headers: cookieHeader(cookie),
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

/** Owner and member share a workspace whose diagram holds two nodes and one edge at version 2. */
async function collaboratorFixture() {
  const owner = await registerUser("owner@example.com", "Owner");
  const member = await registerUser("member@example.com", "Member");
  const workspace = await createWorkspace(owner.cookie, "Core Network");
  expect(
    (await addMember(owner.cookie, workspace.id, member.user.email)).statusCode,
  ).toBe(201);
  const diagram = await createDiagram(owner.cookie, workspace.id, "Topology");
  const save = await saveDiagram(
    owner.cookie,
    workspace.id,
    diagram.id,
    savedDocument(1),
  );
  expect(save.statusCode).toBe(200);
  const saved = (save.json() as { diagram: DiagramDetail }).diagram;
  return { owner, member, workspace, diagram, saved };
}

beforeAll(async () => {
  database = await createTestDatabase();
});

afterAll(async () => {
  await database.close();
});

beforeEach(async () => {
  await clearTestData(database);
  // A fresh app per test resets the in-process auth rate limiter. The app
  // also listens so the programmatic WebSocket client can join a real room.
  app = createApp({ config: testConfig(database.url), database: database.db });
  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  wsUrl = `${address.replace(/^http/, "ws")}/ws`;
});

afterEach(async () => {
  await app.close();
});

describe("named diagram revisions (S9A)", () => {
  test("an authorized participant captures the committed document, and list is metadata-only while detail returns the exact snapshot", async () => {
    const { owner, member, workspace, diagram, saved } =
      await collaboratorFixture();

    const captured = await captureRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { name: "  Before rework  " },
    );
    expect(captured.statusCode).toBe(201);
    const { revision } = captured.json() as {
      revision: DiagramRevisionDetail;
    };
    expect(revision).toEqual({
      id: expect.any(String),
      diagramId: diagram.id,
      name: "Before rework",
      sourceVersion: saved.version,
      author: { id: owner.user.id, displayName: "Owner" },
      createdAt: expect.any(String),
      document: saved.document,
    });
    expectIsoTimestamp(revision.createdAt);
    expect(revision.document.version).toBe(revision.sourceVersion);

    // The member lists: metadata only — the JSONB snapshot is never selected.
    const listed = await listRevisions(member.cookie, workspace.id, diagram.id);
    expect(listed.statusCode).toBe(200);
    const { revisions } = listed.json() as {
      revisions: DiagramRevisionSummary[];
    };
    expect(revisions).toHaveLength(1);
    expect(revisions[0]).toEqual({
      id: revision.id,
      diagramId: diagram.id,
      name: "Before rework",
      sourceVersion: saved.version,
      author: { id: owner.user.id, displayName: "Owner" },
      createdAt: revision.createdAt,
    });
    expect("document" in revisions[0]!).toBe(false);

    // Detail returns the exact saved snapshot.
    const detail = await getRevision(
      member.cookie,
      workspace.id,
      diagram.id,
      revision.id,
    );
    expect(detail.statusCode).toBe(200);
    expect(
      (detail.json() as { revision: DiagramRevisionDetail }).revision,
    ).toEqual(revision);
  });

  test("revisions capture different committed versions, each stored document matches its recorded source version, and later edits never mutate a snapshot", async () => {
    const { owner, member, workspace, diagram } = await collaboratorFixture();

    // Revision A captures version 2.
    const beforeResponse = await captureRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { name: "Before rework" },
    );
    expect(beforeResponse.statusCode).toBe(201);
    const revisionA = (
      beforeResponse.json() as { revision: DiagramRevisionDetail }
    ).revision;

    // A real graph edit through the committed operation service moves the
    // diagram to version 3.
    const edit = await applyDiagramOperation(
      database.db,
      {
        diagramId: diagram.id,
        actorId: member.user.id,
        workspaceId: workspace.id,
      },
      {
        opId: "rename-core",
        kind: "node.patch",
        payload: { id: "node-core", changes: { label: "Backbone" } },
      },
    );
    expect(edit.replayed).toBe(false);
    expect(edit.receipt.version).toBe(3);

    // Revision B captures version 3 with the edited graph.
    const afterResponse = await captureRevision(
      member.cookie,
      workspace.id,
      diagram.id,
      { name: "After rework" },
    );
    expect(afterResponse.statusCode).toBe(201);
    const revisionB = (
      afterResponse.json() as { revision: DiagramRevisionDetail }
    ).revision;

    expect(revisionA.sourceVersion).toBe(2);
    expect(revisionA.document.version).toBe(2);
    expect(revisionB.sourceVersion).toBe(3);
    expect(revisionB.document.version).toBe(3);
    expect(revisionA.id).not.toBe(revisionB.id);
    const labelOf = (revision: DiagramRevisionDetail) =>
      revision.document.nodes.find((node) => node.id === "node-core")?.label;
    expect(labelOf(revisionA)).toBe("Core router");
    expect(labelOf(revisionB)).toBe("Backbone");

    // A further edit moves the live diagram on; both stored snapshots are
    // byte-for-byte unchanged when read back.
    const furtherSave = await saveDiagram(
      owner.cookie,
      workspace.id,
      diagram.id,
      {
        ...savedDocument(3),
        nodes: savedDocument(3).nodes.map((node) =>
          node.id === "node-core" ? { ...node, label: "Backbone v4" } : node,
        ),
      },
    );
    expect(furtherSave.statusCode).toBe(200);

    const detailA = await getRevision(
      member.cookie,
      workspace.id,
      diagram.id,
      revisionA.id,
    );
    expect(detailA.statusCode).toBe(200);
    expect(
      (detailA.json() as { revision: DiagramRevisionDetail }).revision,
    ).toEqual(revisionA);
    const detailB = await getRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      revisionB.id,
    );
    expect(detailB.statusCode).toBe(200);
    expect(
      (detailB.json() as { revision: DiagramRevisionDetail }).revision,
    ).toEqual(revisionB);

    // The list stays oldest-first with metadata only, still matching the
    // captured pairs.
    const listed = await listRevisions(owner.cookie, workspace.id, diagram.id);
    expect(listed.statusCode).toBe(200);
    const { revisions } = listed.json() as {
      revisions: DiagramRevisionSummary[];
    };
    expect(revisions.map((entry) => entry.id)).toEqual([
      revisionA.id,
      revisionB.id,
    ]);
    expect(revisions.map((entry) => entry.sourceVersion)).toEqual([2, 3]);
    for (const entry of revisions) {
      expect("document" in entry).toBe(false);
    }

    const row = await readDiagramRow(diagram.id);
    expect(row.version).toBe(4);
  });

  test("creating a revision leaves the live document, version, updated timestamp and operation receipts untouched", async () => {
    const { owner, workspace, diagram, saved } = await collaboratorFixture();
    const before = await readDiagramRow(diagram.id);
    const receiptsBefore = await receiptCount();

    const captured = await captureRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { name: "Checkpoint" },
    );
    expect(captured.statusCode).toBe(201);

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

  test("a revision creation is never broadcast to a joined live diagram room", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();
    const client = await connect(owner.cookie);
    client.send({
      type: "join",
      workspaceId: workspace.id,
      diagramId: diagram.id,
    });
    const snapshot = await client.next(
      (message) => message.type === "snapshot",
    );
    expect(snapshot).toMatchObject({ type: "snapshot", version: 2 });

    const captured = await captureRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { name: "Quiet capture" },
    );
    expect(captured.statusCode).toBe(201);

    // No ack, broadcast or other diagram frame follows a revision creation.
    await client.expectNoMessage(isDiagramFrame);

    // Control: a real operation is acknowledged and broadcast as usual.
    client.send({
      type: "operation",
      operation: {
        opId: "control-op",
        kind: "node.patch",
        payload: { id: "node-edge", changes: { label: "Edge router" } },
      },
    });
    const broadcast = await client.next(
      (message) => message.type === "broadcast",
    );
    expect(broadcast).toMatchObject({ opId: "control-op", version: 3 });
  });

  test("a snapshot request overlapping an in-flight graph write waits for the lock and captures exactly one committed pair", async () => {
    const { owner, workspace, diagram, saved } = await collaboratorFixture();
    const preEditUpdatedAt = (await readDiagramRow(diagram.id)).updated_at;

    // Hold the diagram row lock the way an in-flight write transaction does.
    const holder = await database.pool.connect();
    let capturedResponse: LightMyRequestResponse;
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT id FROM diagrams WHERE id = $1 FOR UPDATE", [
        diagram.id,
      ]);
      const pending = captureRevision(owner.cookie, workspace.id, diagram.id, {
        name: "Overlapping",
      });
      // Give the revision request time to reach its locked read.
      await delay(150);
      // Release without an edit: the revision then captures the pre-edit pair.
      await holder.query("ROLLBACK");
      capturedResponse = await pending;
    } finally {
      holder.release();
    }
    expect(capturedResponse.statusCode).toBe(201);
    const { revision } = capturedResponse.json() as {
      revision: DiagramRevisionDetail;
    };
    expect(revision.sourceVersion).toBe(saved.version);
    expect(revision.document).toEqual(saved.document);
    expect(revision.document.version).toBe(revision.sourceVersion);

    // A live edit after the capture advances the diagram but not the snapshot.
    const edit = await applyDiagramOperation(
      database.db,
      {
        diagramId: diagram.id,
        actorId: owner.user.id,
        workspaceId: workspace.id,
      },
      {
        opId: "move-edge",
        kind: "node.move",
        payload: { id: "node-edge", position: { x: 40, y: 40 } },
      },
    );
    expect(edit.replayed).toBe(false);
    expect(edit.receipt.version).toBe(3);

    const detail = await getRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      revision.id,
    );
    expect(
      (detail.json() as { revision: DiagramRevisionDetail }).revision,
    ).toEqual(revision);
    const row = await readDiagramRow(diagram.id);
    expect(row.version).toBe(3);
    expect(row.updated_at.toISOString()).not.toBe(
      preEditUpdatedAt.toISOString(),
    );
  });

  test("rejects invalid names with field errors and creates nothing", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();
    const invalidPayloads: unknown[] = [
      {},
      { name: "" },
      { name: "   " },
      { name: 7 },
      { name: "x".repeat(121) },
      { name: "Before", document: { nodes: [] } },
      { name: "Before", version: 2 },
      { name: "Before", createdBy: owner.user.id },
      '"snapshot"',
      "null",
    ];
    for (const payload of invalidPayloads) {
      const response = await captureRevision(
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
    const revisions = (
      (await listRevisions(owner.cookie, workspace.id, diagram.id)).json() as {
        revisions: DiagramRevisionSummary[];
      }
    ).revisions;
    expect(revisions).toEqual([]);
  });

  test("applies the per-diagram revision bound and serializes racing creates on the diagram lock", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();

    // Seed the cap directly in SQL (bounded test cost); the service must
    // still enforce the documented limit on the next create.
    await database.pool.query(
      `INSERT INTO diagram_revisions (diagram_id, created_by, name, version, document)
       SELECT $1, $2, 'Seeded revision ' || g, 2, $3
       FROM generate_series(1, 200) AS g`,
      [diagram.id, owner.user.id, JSON.stringify(savedDocument(2))],
    );
    const capped = await captureRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { name: "One revision too many" },
    );
    expect(capped.statusCode).toBe(400);
    expect(capped.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: {
          form: "This diagram has reached the maximum of 200 revisions.",
        },
      },
    });

    // Two creates racing at 199 revisions serialize on the diagram write
    // lock, so exactly one commits and the other observes the exhausted cap.
    const nearCap = await createDiagram(owner.cookie, workspace.id, "Near cap");
    const nearCapSave = await saveDiagram(
      owner.cookie,
      workspace.id,
      nearCap.id,
      savedDocument(1),
    );
    expect(nearCapSave.statusCode).toBe(200);
    await database.pool.query(
      `INSERT INTO diagram_revisions (diagram_id, created_by, name, version, document)
       SELECT $1, $2, 'Seeded revision ' || g, 2, $3
       FROM generate_series(1, 199) AS g`,
      [nearCap.id, owner.user.id, JSON.stringify(savedDocument(2))],
    );
    const racing = await Promise.all([
      captureRevision(owner.cookie, workspace.id, nearCap.id, {
        name: "Racing revision one",
      }),
      captureRevision(owner.cookie, workspace.id, nearCap.id, {
        name: "Racing revision two",
      }),
    ]);
    expect(racing.map((response) => response.statusCode).sort()).toEqual([
      201, 400,
    ]);
    const nearCapCount = await database.pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM diagram_revisions WHERE diagram_id = $1",
      [nearCap.id],
    );
    expect(nearCapCount.rows[0]!.count).toBe(200);
  });

  test("returns identical 404s for outsiders, missing diagrams and mismatched pairs, and never leaks another diagram's revision", async () => {
    const { owner, member, workspace, diagram } = await collaboratorFixture();
    const outsider = await registerUser("outsider@example.com", "Outsider");
    const other = await createWorkspace(owner.cookie, "Other");

    const captured = await captureRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { name: "Real revision" },
    );
    expect(captured.statusCode).toBe(201);
    const { revision } = captured.json() as {
      revision: DiagramRevisionDetail;
    };

    const expectedDiagram = {
      error: { code: "NOT_FOUND", message: "Diagram not found." },
    };
    const outsiderList = await listRevisions(
      outsider.cookie,
      workspace.id,
      diagram.id,
    );
    const missingList = await listRevisions(
      owner.cookie,
      workspace.id,
      UNKNOWN_UUID,
    );
    // The owner belongs to both workspaces, so only the mismatched pair
    // separates the diagram from its parent workspace identifier.
    const mismatchList = await listRevisions(
      owner.cookie,
      other.id,
      diagram.id,
    );
    for (const response of [outsiderList, missingList, mismatchList]) {
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual(expectedDiagram);
    }

    const outsiderCreate = await captureRevision(
      outsider.cookie,
      workspace.id,
      diagram.id,
      { name: "Denied" },
    );
    const mismatchCreate = await captureRevision(
      owner.cookie,
      other.id,
      diagram.id,
      { name: "Denied" },
    );
    for (const response of [outsiderCreate, mismatchCreate]) {
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual(expectedDiagram);
    }

    const expectedRevision = {
      error: { code: "NOT_FOUND", message: "Revision not found." },
    };
    // An outsider fails diagram access first, so the identical diagram 404
    // applies; only a caller with diagram access can reach the revision-level
    // miss (unknown id or a revision from another diagram).
    const outsiderDetail = await getRevision(
      outsider.cookie,
      workspace.id,
      diagram.id,
      revision.id,
    );
    expect(outsiderDetail.statusCode).toBe(404);
    expect(outsiderDetail.json()).toEqual(expectedDiagram);
    const unknownDetail = await getRevision(
      member.cookie,
      workspace.id,
      diagram.id,
      UNKNOWN_UUID,
    );
    expect(unknownDetail.statusCode).toBe(404);
    expect(unknownDetail.json()).toEqual(expectedRevision);

    // Another diagram in the same workspace never serves the first
    // diagram's revision: the lookup is scoped to the route's diagram.
    const secondDiagram = await createDiagram(
      owner.cookie,
      workspace.id,
      "Second",
    );
    const foreignDetail = await getRevision(
      owner.cookie,
      workspace.id,
      secondDiagram.id,
      revision.id,
    );
    expect(foreignDetail.statusCode).toBe(404);
    expect(foreignDetail.json()).toEqual(expectedRevision);
    const secondList = await listRevisions(
      owner.cookie,
      workspace.id,
      secondDiagram.id,
    );
    expect(
      (secondList.json() as { revisions: DiagramRevisionSummary[] }).revisions,
    ).toEqual([]);
    const firstList = await listRevisions(
      member.cookie,
      workspace.id,
      diagram.id,
    );
    expect(
      (firstList.json() as { revisions: DiagramRevisionSummary[] }).revisions,
    ).toHaveLength(1);
  });

  test("offers no rename, delete or restore route", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();
    const captured = await captureRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { name: "Immutable" },
    );
    expect(captured.statusCode).toBe(201);
    const { revision } = captured.json() as {
      revision: DiagramRevisionDetail;
    };
    // Mutations are not part of the approved contract: revisions are
    // immutable captures, so no mutation route exists to reach them.
    for (const attempt of [
      {
        method: "DELETE" as const,
        url: revisionDetailUrl(workspace.id, diagram.id, revision.id),
      },
      {
        method: "POST" as const,
        url: `${revisionDetailUrl(workspace.id, diagram.id, revision.id)}/rename`,
      },
      {
        method: "POST" as const,
        url: `${revisionDetailUrl(workspace.id, diagram.id, revision.id)}/restore`,
      },
    ]) {
      const response = await app.inject({
        method: attempt.method,
        url: attempt.url,
        headers: unsafeHeaders(owner.cookie),
        payload: { name: "Renamed" },
      });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({
        error: { code: "NOT_FOUND", message: "Resource not found." },
      });
    }
    // The snapshot is untouched by every denied attempt.
    const detail = await getRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      revision.id,
    );
    expect(
      (detail.json() as { revision: DiagramRevisionDetail }).revision,
    ).toEqual(revision);
  });

  test("rejects malformed route identifiers with per-field validation errors", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();
    const malformed = "not-a-uuid";

    const list = await app.inject({
      method: "GET",
      url: `/api/workspaces/${malformed}/diagrams/${diagram.id}/revisions`,
      headers: cookieHeader(owner.cookie),
    });
    expect(list.statusCode).toBe(400);
    expect(list.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: { workspaceId: "Enter a valid identifier." },
      },
    });

    const create = await captureRevision(
      owner.cookie,
      workspace.id,
      malformed,
      { name: "Before" },
    );
    expect(create.statusCode).toBe(400);
    expect(create.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: { diagramId: "Enter a valid identifier." },
      },
    });

    const detail = await getRevision(
      owner.cookie,
      malformed,
      diagram.id,
      malformed,
    );
    expect(detail.statusCode).toBe(400);
    expect(
      (detail.json() as { error: { fieldErrors: Record<string, string> } })
        .error.fieldErrors,
    ).toEqual({
      workspaceId: "Enter a valid identifier.",
      revisionId: "Enter a valid identifier.",
    });
  });

  test("requires authentication, the exact origin, a JSON content type and valid JSON", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();

    const anonymousList = await app.inject({
      method: "GET",
      url: revisionsUrl(workspace.id, diagram.id),
    });
    expect(anonymousList.statusCode).toBe(401);
    expect(anonymousList.json()).toEqual({
      error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
    });
    const anonymousCreate = await app.inject({
      method: "POST",
      url: revisionsUrl(workspace.id, diagram.id),
      headers: { origin: TEST_ORIGIN, "content-type": "application/json" },
      payload: { name: "Before" },
    });
    expect(anonymousCreate.statusCode).toBe(401);

    const noOrigin = await app.inject({
      method: "POST",
      url: revisionsUrl(workspace.id, diagram.id),
      headers: {
        "content-type": "application/json",
        cookie: `${SESSION_COOKIE_NAME}=${owner.cookie}`,
      },
      payload: { name: "Before" },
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
      url: revisionsUrl(workspace.id, diagram.id),
      headers: {
        origin: TEST_ORIGIN,
        "content-type": "text/plain",
        cookie: `${SESSION_COOKIE_NAME}=${owner.cookie}`,
      },
      payload: JSON.stringify({ name: "Before" }),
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
      url: revisionsUrl(workspace.id, diagram.id),
      headers: unsafeHeaders(owner.cookie),
      payload: '{"name": ',
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toEqual({
      error: {
        code: "INVALID_REQUEST",
        message: "Request body must be valid JSON.",
      },
    });
  });

  test("survives a full truncation-restart cycle with the snapshot intact", async () => {
    const { owner, workspace, diagram, saved } = await collaboratorFixture();
    const captured = await captureRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { name: "Durable snapshot" },
    );
    expect(captured.statusCode).toBe(201);
    const { revision } = captured.json() as {
      revision: DiagramRevisionDetail;
    };
    expect(revision.document).toEqual(saved.document);

    await app.close();
    app = createApp({
      config: testConfig(database.url),
      database: database.db,
    });
    await app.ready();

    const listed = await listRevisions(owner.cookie, workspace.id, diagram.id);
    expect(listed.statusCode).toBe(200);
    const { revisions } = listed.json() as {
      revisions: DiagramRevisionSummary[];
    };
    expect(revisions.map((entry) => entry.id)).toEqual([revision.id]);
    expect(revisions[0]!.name).toBe("Durable snapshot");
    const detail = await getRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      revision.id,
    );
    expect(
      (detail.json() as { revision: DiagramRevisionDetail }).revision,
    ).toEqual(revision);
  });

  test("saved revision snapshots keep Client and Load balancer identities across later edits", async () => {
    const { owner, member, workspace, diagram } = await collaboratorFixture();
    const documentWithNewTypes: DiagramDocument = {
      schemaVersion: 1,
      version: 2,
      nodes: [
        {
          id: "node-client",
          type: "client",
          position: { x: 0, y: 0 },
          label: "Client",
        },
        {
          id: "node-balancer",
          type: "load-balancer",
          position: { x: 200, y: 0 },
          label: "Load balancer",
        },
        {
          id: "node-old",
          type: "server",
          position: { x: 400, y: 0 },
          label: "Old checkout",
        },
      ],
      edges: [
        {
          id: "edge-client-balancer",
          source: "node-client",
          target: "node-balancer",
        },
        {
          id: "edge-balancer-old",
          source: "node-balancer",
          target: "node-old",
        },
      ],
    };
    const savedResponse = await saveDiagram(
      owner.cookie,
      workspace.id,
      diagram.id,
      documentWithNewTypes,
    );
    expect(savedResponse.statusCode).toBe(200);
    const saved = (savedResponse.json() as { diagram: DiagramDetail }).diagram;
    expect(saved.version).toBe(3);
    expect(saved.document.nodes.map((node) => node.type)).toEqual([
      "client",
      "load-balancer",
      "server",
    ]);

    const beforeResponse = await captureRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { name: "Before" },
    );
    expect(beforeResponse.statusCode).toBe(201);
    const before = (
      beforeResponse.json() as { revision: DiagramRevisionDetail }
    ).revision;
    expect(before.sourceVersion).toBe(3);
    expect(before.document).toEqual(saved.document);

    const apply = (input: unknown) =>
      applyDiagramOperation(
        database.db,
        {
          diagramId: diagram.id,
          actorId: member.user.id,
          workspaceId: workspace.id,
        },
        input,
      );
    await apply({
      opId: "rename-client",
      kind: "node.patch",
      payload: { id: "node-client", changes: { label: "Returning buyer" } },
    });
    await apply({
      opId: "rename-balancer",
      kind: "node.patch",
      payload: {
        id: "node-balancer",
        changes: { label: "Primary balancer" },
      },
    });

    const afterResponse = await captureRevision(
      member.cookie,
      workspace.id,
      diagram.id,
      { name: "After" },
    );
    expect(afterResponse.statusCode).toBe(201);
    const after = (afterResponse.json() as { revision: DiagramRevisionDetail })
      .revision;
    expect(after.sourceVersion).toBe(5);
    expect(after.document.nodes.map((node) => node.type)).toEqual([
      "client",
      "load-balancer",
      "server",
    ]);
    expect(after.document.nodes[0]).toMatchObject({
      id: "node-client",
      type: "client",
      label: "Returning buyer",
    });
    expect(after.document.nodes[1]).toMatchObject({
      id: "node-balancer",
      type: "load-balancer",
      label: "Primary balancer",
    });
    expect(after.document.edges).toEqual(documentWithNewTypes.edges);

    // A later edit moves the live diagram on; both snapshots stay unchanged.
    await apply({
      opId: "move-client",
      kind: "node.move",
      payload: { id: "node-client", position: { x: 20, y: 60 } },
    });
    const beforeDetail = await getRevision(
      member.cookie,
      workspace.id,
      diagram.id,
      before.id,
    );
    expect(beforeDetail.statusCode).toBe(200);
    expect(
      (beforeDetail.json() as { revision: DiagramRevisionDetail }).revision,
    ).toEqual(before);
    expect(
      (beforeDetail.json() as { revision: DiagramRevisionDetail }).revision
        .document.nodes[0],
    ).toMatchObject({ id: "node-client", type: "client", label: "Client" });
    const afterDetail = await getRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      after.id,
    );
    expect(
      (afterDetail.json() as { revision: DiagramRevisionDetail }).revision,
    ).toEqual(after);
  });

  test("saved revision snapshots keep a Component identity, label and size across later edits", async () => {
    const { owner, member, workspace, diagram } = await collaboratorFixture();
    const documentWithComponent: DiagramDocument = {
      schemaVersion: 1,
      version: 2,
      nodes: [
        {
          id: "node-component",
          type: "component",
          position: { x: 0, y: 0 },
          label: "Component",
          size: { width: 176, height: 72 },
        },
        {
          id: "node-database",
          type: "database",
          position: { x: 200, y: 0 },
          label: "PostgreSQL",
        },
      ],
      edges: [
        {
          id: "edge-component-db",
          source: "node-component",
          target: "node-database",
          label: "SQL",
        },
      ],
    };
    const savedResponse = await saveDiagram(
      owner.cookie,
      workspace.id,
      diagram.id,
      documentWithComponent,
    );
    expect(savedResponse.statusCode).toBe(200);
    const saved = (savedResponse.json() as { diagram: DiagramDetail }).diagram;
    expect(saved.document.nodes.map((node) => node.type)).toEqual([
      "component",
      "database",
    ]);

    const beforeResponse = await captureRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { name: "Before" },
    );
    expect(beforeResponse.statusCode).toBe(201);
    const before = (
      beforeResponse.json() as { revision: DiagramRevisionDetail }
    ).revision;
    expect(before.document).toEqual(saved.document);

    const apply = (input: unknown) =>
      applyDiagramOperation(
        database.db,
        {
          diagramId: diagram.id,
          actorId: member.user.id,
          workspaceId: workspace.id,
        },
        input,
      );
    await apply({
      opId: "rename-component",
      kind: "node.patch",
      payload: { id: "node-component", changes: { label: "Checkout service" } },
    });
    await apply({
      opId: "resize-component",
      kind: "node.patch",
      payload: {
        id: "node-component",
        changes: { size: { width: 240, height: 96 } },
      },
    });

    const afterResponse = await captureRevision(
      member.cookie,
      workspace.id,
      diagram.id,
      { name: "After" },
    );
    expect(afterResponse.statusCode).toBe(201);
    const after = (afterResponse.json() as { revision: DiagramRevisionDetail })
      .revision;
    expect(after.sourceVersion).toBe(5);
    expect(after.document.nodes[0]).toMatchObject({
      id: "node-component",
      type: "component",
      label: "Checkout service",
      size: { width: 240, height: 96 },
    });
    expect(after.document.edges).toEqual(documentWithComponent.edges);

    // A later edit moves the live diagram on; both snapshots stay unchanged.
    await apply({
      opId: "move-component",
      kind: "node.move",
      payload: { id: "node-component", position: { x: 20, y: 60 } },
    });
    const beforeDetail = await getRevision(
      member.cookie,
      workspace.id,
      diagram.id,
      before.id,
    );
    expect(beforeDetail.statusCode).toBe(200);
    const beforeAfterwards = (
      beforeDetail.json() as { revision: DiagramRevisionDetail }
    ).revision;
    expect(beforeAfterwards).toEqual(before);
    expect(beforeAfterwards.document.nodes[0]).toMatchObject({
      id: "node-component",
      type: "component",
      label: "Component",
      size: { width: 176, height: 72 },
    });
    const afterDetail = await getRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      after.id,
    );
    expect(
      (afterDetail.json() as { revision: DiagramRevisionDetail }).revision,
    ).toEqual(after);
  });

  test("saved revision snapshots keep Queue and Worker identities across later edits", async () => {
    const { owner, member, workspace, diagram } = await collaboratorFixture();
    const documentWithAsyncNodes: DiagramDocument = {
      schemaVersion: 1,
      version: 2,
      nodes: [
        {
          id: "node-queue",
          type: "queue",
          position: { x: 0, y: 0 },
          label: "Order jobs",
          size: { width: 176, height: 72 },
        },
        {
          id: "node-worker",
          type: "worker",
          position: { x: 200, y: 0 },
          label: "Order processor",
        },
        {
          id: "node-database",
          type: "database",
          position: { x: 400, y: 0 },
          label: "Orders DB",
        },
      ],
      edges: [
        {
          id: "edge-queue-worker",
          source: "node-queue",
          target: "node-worker",
          label: "Deliver job",
          endArrowhead: "arrow",
        },
        {
          id: "edge-worker-db",
          source: "node-worker",
          target: "node-database",
          label: "Write order record",
          endArrowhead: "arrow",
        },
      ],
    };
    const savedResponse = await saveDiagram(
      owner.cookie,
      workspace.id,
      diagram.id,
      documentWithAsyncNodes,
    );
    expect(savedResponse.statusCode).toBe(200);
    const saved = (savedResponse.json() as { diagram: DiagramDetail }).diagram;
    expect(saved.document.nodes.map((node) => node.type)).toEqual([
      "queue",
      "worker",
      "database",
    ]);

    const beforeResponse = await captureRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { name: "Before" },
    );
    expect(beforeResponse.statusCode).toBe(201);
    const before = (
      beforeResponse.json() as { revision: DiagramRevisionDetail }
    ).revision;
    expect(before.document).toEqual(saved.document);

    const apply = (input: unknown) =>
      applyDiagramOperation(
        database.db,
        {
          diagramId: diagram.id,
          actorId: member.user.id,
          workspaceId: workspace.id,
        },
        input,
      );
    await apply({
      opId: "rename-queue",
      kind: "node.patch",
      payload: { id: "node-queue", changes: { label: "Pending jobs" } },
    });
    await apply({
      opId: "resize-worker",
      kind: "node.patch",
      payload: {
        id: "node-worker",
        changes: { size: { width: 240, height: 96 } },
      },
    });

    const afterResponse = await captureRevision(
      member.cookie,
      workspace.id,
      diagram.id,
      { name: "After" },
    );
    expect(afterResponse.statusCode).toBe(201);
    const after = (afterResponse.json() as { revision: DiagramRevisionDetail })
      .revision;
    expect(after.sourceVersion).toBe(5);
    expect(after.document.nodes.map((node) => node.type)).toEqual([
      "queue",
      "worker",
      "database",
    ]);
    expect(after.document.nodes[0]).toMatchObject({
      id: "node-queue",
      type: "queue",
      label: "Pending jobs",
      size: { width: 176, height: 72 },
    });
    expect(after.document.nodes[1]).toMatchObject({
      id: "node-worker",
      type: "worker",
      label: "Order processor",
      size: { width: 240, height: 96 },
    });
    expect(after.document.edges).toEqual(documentWithAsyncNodes.edges);

    // A later edit moves the live diagram on; both snapshots stay unchanged.
    await apply({
      opId: "move-worker",
      kind: "node.move",
      payload: { id: "node-worker", position: { x: 20, y: 60 } },
    });
    const beforeDetail = await getRevision(
      member.cookie,
      workspace.id,
      diagram.id,
      before.id,
    );
    expect(beforeDetail.statusCode).toBe(200);
    const beforeAfterwards = (
      beforeDetail.json() as { revision: DiagramRevisionDetail }
    ).revision;
    expect(beforeAfterwards).toEqual(before);
    expect(beforeAfterwards.document.nodes[0]).toMatchObject({
      id: "node-queue",
      type: "queue",
      label: "Order jobs",
      size: { width: 176, height: 72 },
    });
    expect(beforeAfterwards.document.nodes[1]).toMatchObject({
      id: "node-worker",
      type: "worker",
      label: "Order processor",
    });
    const afterDetail = await getRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      after.id,
    );
    expect(
      (afterDetail.json() as { revision: DiagramRevisionDetail }).revision,
    ).toEqual(after);
  });

  test("saved revision snapshots keep Diamond, Parallelogram and rounding while older snapshots stay unchanged", async () => {
    const { owner, member, workspace, diagram } = await collaboratorFixture();
    const beforeResponse = await captureRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { name: "Before corners" },
    );
    expect(beforeResponse.statusCode).toBe(201);
    const before = (
      beforeResponse.json() as { revision: DiagramRevisionDetail }
    ).revision;
    expect(before.document.nodes[0]).toMatchObject({ shape: "rectangle" });
    expect("cornerRounding" in before.document.nodes[0]!).toBe(false);

    const apply = (input: unknown) =>
      applyDiagramOperation(
        database.db,
        {
          diagramId: diagram.id,
          actorId: member.user.id,
          workspaceId: workspace.id,
        },
        input,
      );
    await apply({
      opId: "diamond-corners",
      kind: "node.patch",
      payload: {
        id: "node-core",
        changes: { shape: "diamond", cornerRounding: 50 },
      },
    });
    await apply({
      opId: "parallelogram-input",
      kind: "node.create",
      payload: {
        node: {
          id: "node-input",
          type: "shape",
          shape: "parallelogram",
          position: { x: 320, y: 0 },
          label: "Input",
          cornerRounding: 25,
        },
      },
    });

    const afterResponse = await captureRevision(
      member.cookie,
      workspace.id,
      diagram.id,
      { name: "After corners" },
    );
    expect(afterResponse.statusCode).toBe(201);
    const after = (afterResponse.json() as { revision: DiagramRevisionDetail })
      .revision;
    expect(after.sourceVersion).toBe(4);
    expect(
      after.document.nodes.find((node) => node.id === "node-core"),
    ).toMatchObject({
      shape: "diamond",
      cornerRounding: 50,
    });
    expect(
      after.document.nodes.find((node) => node.id === "node-input"),
    ).toMatchObject({
      shape: "parallelogram",
      cornerRounding: 25,
    });

    // A later rounding edit leaves both saved snapshots unchanged; the older
    // revision still renders the original rectangle without rounding.
    await apply({
      opId: "round-more",
      kind: "node.patch",
      payload: { id: "node-core", changes: { cornerRounding: 90 } },
    });
    const beforeDetail = await getRevision(
      member.cookie,
      workspace.id,
      diagram.id,
      before.id,
    );
    expect(beforeDetail.statusCode).toBe(200);
    const beforeAfterwards = (
      beforeDetail.json() as { revision: DiagramRevisionDetail }
    ).revision;
    expect(beforeAfterwards).toEqual(before);
    expect(beforeAfterwards.document.nodes[0]).toMatchObject({
      shape: "rectangle",
    });
    expect("cornerRounding" in beforeAfterwards.document.nodes[0]!).toBe(false);
    const afterDetail = await getRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      after.id,
    );
    expect(
      (afterDetail.json() as { revision: DiagramRevisionDetail }).revision,
    ).toEqual(after);
  });

  test("saved revision snapshots keep connection arrowheads while older snapshots stay unchanged", async () => {
    const { owner, member, workspace, diagram } = await collaboratorFixture();
    const beforeResponse = await captureRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { name: "Before arrows" },
    );
    expect(beforeResponse.statusCode).toBe(201);
    const before = (
      beforeResponse.json() as { revision: DiagramRevisionDetail }
    ).revision;
    const originalEdge = before.document.edges[0]!;
    expect("startArrowhead" in originalEdge).toBe(false);
    expect("endArrowhead" in originalEdge).toBe(false);

    const apply = (input: unknown) =>
      applyDiagramOperation(
        database.db,
        {
          diagramId: diagram.id,
          actorId: member.user.id,
          workspaceId: workspace.id,
        },
        input,
      );
    await apply({
      opId: "start-arrow",
      kind: "edge.patch",
      payload: {
        id: originalEdge.id,
        changes: { startArrowhead: "arrow" },
      },
    });
    await apply({
      opId: "end-arrow",
      kind: "edge.patch",
      payload: {
        id: originalEdge.id,
        changes: { endArrowhead: "arrow" },
      },
    });

    const afterResponse = await captureRevision(
      member.cookie,
      workspace.id,
      diagram.id,
      { name: "After arrows" },
    );
    expect(afterResponse.statusCode).toBe(201);
    const after = (afterResponse.json() as { revision: DiagramRevisionDetail })
      .revision;
    expect(after.sourceVersion).toBe(4);
    expect(after.document.edges[0]).toEqual({
      ...originalEdge,
      startArrowhead: "arrow",
      endArrowhead: "arrow",
    });

    await apply({
      opId: "recolor-and-clear-start",
      kind: "edge.patch",
      payload: {
        id: originalEdge.id,
        changes: { colorToken: "accent", startArrowhead: null },
      },
    });
    const live = await readDiagramRow(diagram.id);
    expect(live.version).toBe(5);
    expect(live.document.edges[0]).toEqual({
      ...originalEdge,
      colorToken: "accent",
      endArrowhead: "arrow",
    });
    const beforeDetail = await getRevision(
      member.cookie,
      workspace.id,
      diagram.id,
      before.id,
    );
    expect(beforeDetail.statusCode).toBe(200);
    const beforeAfterwards = (
      beforeDetail.json() as { revision: DiagramRevisionDetail }
    ).revision;
    expect(beforeAfterwards).toEqual(before);
    expect("startArrowhead" in beforeAfterwards.document.edges[0]!).toBe(false);
    expect("endArrowhead" in beforeAfterwards.document.edges[0]!).toBe(false);
    const afterDetail = await getRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      after.id,
    );
    expect(
      (afterDetail.json() as { revision: DiagramRevisionDetail }).revision,
    ).toEqual(after);
  });

  test("revisions capture endpoint sides and keep a cleared shape label in its own snapshot", async () => {
    const { owner, member, workspace, diagram } = await collaboratorFixture();
    const capture = async (name: string) => {
      const response = await captureRevision(
        owner.cookie,
        workspace.id,
        diagram.id,
        { name },
      );
      expect(response.statusCode).toBe(201);
      return response.json<{ revision: DiagramRevisionDetail }>().revision;
    };
    const before = await capture("Before endpoint choices");
    const original = before.document;
    const edges = original.edges.map((edge) => ({
      ...edge,
      sourceSide: "left" as const,
      targetSide: "left" as const,
      endArrowhead: "arrow" as const,
    }));
    const nodes = original.nodes.map((node) =>
      node.type === "shape" ? { ...node, label: "" } : node,
    );
    const response = await saveDiagram(
      member.cookie,
      workspace.id,
      diagram.id,
      { ...original, edges, nodes },
    );
    expect(response.statusCode).toBe(200);
    const after = await capture("After endpoint choices");
    expect(after.document).toEqual({
      ...original,
      version: original.version + 1,
      nodes,
      edges,
    });

    for (const revision of [before, after]) {
      const detail = await getRevision(
        member.cookie,
        workspace.id,
        diagram.id,
        revision.id,
      );
      expect(detail.statusCode).toBe(200);
      expect(
        detail.json<{ revision: DiagramRevisionDetail }>().revision,
      ).toEqual(revision);
    }
  });

  test("revisions capture routes, keep legacy curves unmodified and retain cleared routes", async () => {
    const { owner, member, workspace, diagram } = await collaboratorFixture();
    const capture = async (name: string) => {
      const response = await captureRevision(
        owner.cookie,
        workspace.id,
        diagram.id,
        { name },
      );
      expect(response.statusCode).toBe(201);
      return response.json<{ revision: DiagramRevisionDetail }>().revision;
    };
    const before = await capture("Before bends");
    expect("bendPoints" in before.document.edges[0]!).toBe(false);
    const original = before.document;
    const baseEdge = original.edges[0]!;
    const patch = (bendPoints: unknown, opId: string) =>
      applyDiagramOperation(
        database.db,
        {
          diagramId: diagram.id,
          actorId: member.user.id,
          workspaceId: workspace.id,
        },
        {
          opId,
          kind: "edge.patch",
          payload: { id: baseEdge.id, changes: { bendPoints } },
        },
      );
    const bends = [
      { x: 40, y: 60 },
      { x: 220, y: 180 },
    ];
    await patch(bends, "bend-route");
    const after = await capture("After bends");
    expect(after.document).toEqual({
      ...original,
      version: original.version + 1,
      edges: [{ ...baseEdge, bendPoints: bends }],
    });
    await patch(null, "clear-route");
    const cleared = await capture("After clear");
    expect(cleared.document.edges[0]).toEqual(baseEdge);
    expect("bendPoints" in cleared.document.edges[0]!).toBe(false);

    for (const snapshot of [before, after, cleared]) {
      const detail = await getRevision(
        member.cookie,
        workspace.id,
        diagram.id,
        snapshot.id,
      );
      expect(detail.statusCode).toBe(200);
      expect(
        detail.json<{ revision: DiagramRevisionDetail }>().revision,
      ).toEqual(snapshot);
    }
    expect("bendPoints" in before.document.edges[0]!).toBe(false);
    expect(after.document.edges[0]?.bendPoints).toEqual(bends);
    expect("bendPoints" in cleared.document.edges[0]!).toBe(false);
  });

  test("saved revisions retain legacy and captured fill after a later edit", async () => {
    const { owner, member, workspace, diagram } = await collaboratorFixture();
    const capture = async (name: string) => {
      const response = await captureRevision(
        owner.cookie,
        workspace.id,
        diagram.id,
        { name },
      );
      expect(response.statusCode).toBe(201);
      return response.json<{ revision: DiagramRevisionDetail }>().revision;
    };
    const before = await capture("Before fill");
    const node = before.document.nodes.find((entry) => entry.type === "shape")!;
    expect(node.fill).toBeUndefined();
    const patch = (fill: string, opId: string) =>
      applyDiagramOperation(
        database.db,
        {
          diagramId: diagram.id,
          actorId: member.user.id,
          workspaceId: workspace.id,
        },
        {
          opId,
          kind: "node.patch",
          payload: { id: node.id, changes: { fill } },
        },
      );
    await patch("#12A4D9", "solid-fill");
    const after = await capture("After fill");
    await patch("none", "no-fill");
    for (const [snapshot, fill] of [
      [before, undefined],
      [after, "#12A4D9"],
    ] as const) {
      const response = await getRevision(
        member.cookie,
        workspace.id,
        diagram.id,
        snapshot.id,
      );
      expect(response.statusCode).toBe(200);
      const { revision } = response.json<{ revision: DiagramRevisionDetail }>();
      expect(
        revision.document.nodes.find((entry) => entry.id === node.id)?.fill,
      ).toBe(fill);
      expect(revision).toEqual(snapshot);
    }
  });
});
