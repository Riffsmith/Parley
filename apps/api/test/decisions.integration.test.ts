import type {
  FastifyInstance,
  InjectOptions,
  LightMyRequestResponse,
} from "fastify";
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
  DiagramDecision,
  DiagramDetail,
  DiagramDocument,
  DiagramRevisionDetail,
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
// snapshot, ack, broadcast and error — can indicate a decision broadcast.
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

// Minimal programmatic socket client (same shape as the revisions suite's) so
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

function decisionsUrl(workspaceId: string, diagramId: string): string {
  return `/api/workspaces/${workspaceId}/diagrams/${diagramId}/decisions`;
}

function revisionsUrl(workspaceId: string, diagramId: string): string {
  return `/api/workspaces/${workspaceId}/diagrams/${diagramId}/revisions`;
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
    // The helper stays permissive so invalid-body tests can pass raw
    // strings; inject only needs a concrete payload shape here.
    payload: payload as NonNullable<InjectOptions["payload"]>,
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
    url: `${revisionsUrl(workspaceId, diagramId)}/${revisionId}`,
    headers: cookieHeader(cookie),
  });
}

function createDecision(
  cookie: string,
  workspaceId: string,
  diagramId: string,
  payload: unknown,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "POST",
    url: decisionsUrl(workspaceId, diagramId),
    headers: unsafeHeaders(cookie),
    // See captureRevision: invalid-body tests pass raw strings through unknown.
    payload: payload as NonNullable<InjectOptions["payload"]>,
  });
}

function listDecisions(
  cookie: string,
  workspaceId: string,
  diagramId: string,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "GET",
    url: decisionsUrl(workspaceId, diagramId),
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

type RevisionRow = {
  id: string;
  diagram_id: string;
  created_by: string;
  name: string;
  version: number;
  document: DiagramDocument;
  created_at: Date;
};

/** Reads the full stored revision row for byte-identity comparisons. */
async function readRevisionRow(
  diagramId: string,
  revisionId: string,
): Promise<RevisionRow | null> {
  const rows = await database.pool.query<RevisionRow>(
    `SELECT id, diagram_id, created_by, name, version, document, created_at
     FROM diagram_revisions WHERE id = $1 AND diagram_id = $2`,
    [revisionId, diagramId],
  );
  return rows.rows[0] ?? null;
}

async function receiptCount(): Promise<number> {
  const rows = await database.pool.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM diagram_operation_receipts",
  );
  return rows.rows[0]!.count;
}

async function countDecisions(diagramId: string): Promise<number> {
  const rows = await database.pool.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM diagram_decisions WHERE diagram_id = $1",
    [diagramId],
  );
  return rows.rows[0]!.count;
}

/** Seeds decision rows directly in SQL (bounded test cost for the cap test). */
async function seedDecisions(
  diagramId: string,
  authorId: string,
  count: number,
): Promise<void> {
  await database.pool.query(
    `INSERT INTO diagram_decisions (diagram_id, created_by, title, explanation)
     SELECT $1, $2, 'Seeded decision ' || g, 'Seeded explanation'
     FROM generate_series(1, $3) AS g`,
    [diagramId, authorId, count],
  );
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
  // clearTestData truncates diagram_decisions along with the rest of the
  // schema; tests run sequentially on the isolated test database.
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

describe("diagram decision notes (S10A)", () => {
  test("an authorized participant records a decision, and the list returns the server-derived record", async () => {
    const { owner, member, workspace, diagram } = await collaboratorFixture();

    const created = await createDecision(
      owner.cookie,
      workspace.id,
      diagram.id,
      {
        title: "  Adopt the edge router  ",
        explanation:
          "  Redundancy first; the peer link must survive a core loss.  ",
      },
    );
    expect(created.statusCode).toBe(201);
    const { decision } = created.json() as { decision: DiagramDecision };
    expect(decision).toEqual({
      id: expect.any(String),
      diagramId: diagram.id,
      title: "Adopt the edge router",
      explanation: "Redundancy first; the peer link must survive a core loss.",
      author: { id: owner.user.id, displayName: "Owner" },
      revision: null,
      createdAt: expect.any(String),
    });
    expectIsoTimestamp(decision.createdAt);
    // The author carries exactly the display identity: no email, no extra keys.
    expect(Object.keys(decision.author).sort()).toEqual(["displayName", "id"]);
    expect(created.body).not.toContain(owner.user.email);
    // No snapshot document is ever embedded in a decision response.
    expect("document" in decision).toBe(false);

    const listed = await listDecisions(member.cookie, workspace.id, diagram.id);
    expect(listed.statusCode).toBe(200);
    const { decisions } = listed.json() as { decisions: DiagramDecision[] };
    expect(decisions).toEqual([decision]);
  });

  test("a member records a decision with their own server-derived author", async () => {
    const { owner, member, workspace, diagram } = await collaboratorFixture();

    const memberCreated = await createDecision(
      member.cookie,
      workspace.id,
      diagram.id,
      { title: "Keep the peer link", explanation: "Agreed with the owner." },
    );
    expect(memberCreated.statusCode).toBe(201);
    const memberDecision = (
      memberCreated.json() as { decision: DiagramDecision }
    ).decision;
    expect(memberDecision.author).toEqual({
      id: member.user.id,
      displayName: "Member",
    });
    expect(memberCreated.body).not.toContain(member.user.email);

    const ownerCreated = await createDecision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { title: "Second note", explanation: "Owner follow-up." },
    );
    expect(ownerCreated.statusCode).toBe(201);

    const listed = await listDecisions(member.cookie, workspace.id, diagram.id);
    expect(listed.statusCode).toBe(200);
    const { decisions } = listed.json() as { decisions: DiagramDecision[] };
    expect(decisions.map((entry) => entry.author.id).sort()).toEqual(
      [member.user.id, owner.user.id].sort(),
    );
    for (const entry of decisions) {
      expect(entry.revision).toBeNull();
    }
  });

  test("a decision links an immutable revision, and later diagram edits never change the reference or the snapshot", async () => {
    const { owner, workspace, diagram, saved } = await collaboratorFixture();

    const captured = await captureRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { name: "Before rework" },
    );
    expect(captured.statusCode).toBe(201);
    const revisionA = (captured.json() as { revision: DiagramRevisionDetail })
      .revision;
    const revisionRowBefore = await readRevisionRow(diagram.id, revisionA.id);

    const linked = await createDecision(
      owner.cookie,
      workspace.id,
      diagram.id,
      {
        title: "Adopt the redesign",
        explanation: "The reworked topology is the way forward.",
        revisionId: revisionA.id,
      },
    );
    expect(linked.statusCode).toBe(201);
    const linkedDecision = (linked.json() as { decision: DiagramDecision })
      .decision;
    // The reference is reduced metadata matching the linked revision; the
    // snapshot document is never embedded.
    expect(linkedDecision.revision).toEqual({
      id: revisionA.id,
      name: "Before rework",
      sourceVersion: saved.version,
    });
    expect("document" in linkedDecision).toBe(false);

    // An unlinked note stays valid alongside the linked one.
    const unlinked = await createDecision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { title: "No snapshot needed", explanation: "A general note." },
    );
    expect(unlinked.statusCode).toBe(201);
    expect(
      (unlinked.json() as { decision: DiagramDecision }).decision.revision,
    ).toBeNull();

    // A real graph edit through the committed operation service moves the
    // diagram past the captured version.
    const edit = await applyDiagramOperation(
      database.db,
      {
        diagramId: diagram.id,
        actorId: owner.user.id,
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

    // The decision reference still names the original revision at its
    // original source version: it never follows the live diagram on.
    const listed = await listDecisions(owner.cookie, workspace.id, diagram.id);
    expect(listed.statusCode).toBe(200);
    const { decisions } = listed.json() as { decisions: DiagramDecision[] };
    const listedLinked = decisions.find(
      (entry) => entry.id === linkedDecision.id,
    )!;
    expect(listedLinked.revision).toEqual({
      id: revisionA.id,
      name: "Before rework",
      sourceVersion: saved.version,
    });

    // The revision itself is unchanged by both the note and the later edit:
    // the detail endpoint returns the same snapshot and the stored row is
    // byte-identical.
    const detail = await getRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      revisionA.id,
    );
    expect(detail.statusCode).toBe(200);
    expect(
      (detail.json() as { revision: DiagramRevisionDetail }).revision,
    ).toEqual(revisionA);
    expect(await readRevisionRow(diagram.id, revisionA.id)).toEqual(
      revisionRowBefore,
    );
  });

  test("rejects a cross-diagram revision link identically to an unknown or malformed revision id", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();
    const otherDiagram = await createDiagram(
      owner.cookie,
      workspace.id,
      "Other topology",
    );
    const foreignCaptured = await captureRevision(
      owner.cookie,
      workspace.id,
      otherDiagram.id,
      { name: "Foreign snapshot" },
    );
    expect(foreignCaptured.statusCode).toBe(201);
    const foreignRevision = (
      foreignCaptured.json() as { revision: DiagramRevisionDetail }
    ).revision;

    const expected = {
      error: {
        code: "VALIDATION_ERROR",
        message: "Check the highlighted fields.",
        fieldErrors: { revisionId: "Select a revision from this diagram." },
      },
    };
    // A real revision of another diagram, an unknown id and a malformed id are
    // one indistinguishable rejection: existence is never disclosed.
    const foreign = await createDecision(
      owner.cookie,
      workspace.id,
      diagram.id,
      {
        title: "Wrong diagram",
        explanation: "Links a revision that belongs elsewhere.",
        revisionId: foreignRevision.id,
      },
    );
    expect(foreign.statusCode).toBe(400);
    expect(foreign.json()).toEqual(expected);
    const unknown = await createDecision(
      owner.cookie,
      workspace.id,
      diagram.id,
      {
        title: "Unknown revision",
        explanation: "Links an id that does not exist.",
        revisionId: UNKNOWN_UUID,
      },
    );
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json()).toEqual(expected);
    const malformed = await createDecision(
      owner.cookie,
      workspace.id,
      diagram.id,
      {
        title: "Malformed revision",
        explanation: "Links a non-UUID string.",
        revisionId: "not-a-uuid",
      },
    );
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toEqual(expected);

    // The rejected attempts created nothing; an unlinked note on the same
    // diagram remains valid.
    const valid = await createDecision(owner.cookie, workspace.id, diagram.id, {
      title: "Standalone note",
      explanation: "No revision link.",
    });
    expect(valid.statusCode).toBe(201);
    expect(
      (valid.json() as { decision: DiagramDecision }).decision.revision,
    ).toBeNull();
    expect(await countDecisions(diagram.id)).toBe(1);
  });

  test("returns identical 404s for outsiders, missing diagrams and mismatched pairs on both routes", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();
    const outsider = await registerUser("outsider@example.com", "Outsider");
    const other = await createWorkspace(owner.cookie, "Other");

    // A real decision and a real revision exist on the addressed diagram.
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
    const created = await createDecision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { title: "Real decision", explanation: "Visible to participants only." },
    );
    expect(created.statusCode).toBe(201);

    const expectedDiagram = {
      error: { code: "NOT_FOUND", message: "Diagram not found." },
    };
    const outsiderList = await listDecisions(
      outsider.cookie,
      workspace.id,
      diagram.id,
    );
    const missingList = await listDecisions(
      owner.cookie,
      workspace.id,
      UNKNOWN_UUID,
    );
    // The owner belongs to both workspaces, so only the mismatched pair
    // separates the diagram from its parent workspace identifier.
    const mismatchList = await listDecisions(
      owner.cookie,
      other.id,
      diagram.id,
    );
    for (const response of [outsiderList, missingList, mismatchList]) {
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual(expectedDiagram);
    }

    // An outsider naming a real revision id still fails diagram access first:
    // the identical diagram 404 applies, never a revision-level 400.
    const outsiderCreate = await createDecision(
      outsider.cookie,
      workspace.id,
      diagram.id,
      {
        title: "Denied",
        explanation: "Names a real revision id.",
        revisionId: revision.id,
      },
    );
    const mismatchCreate = await createDecision(
      owner.cookie,
      other.id,
      diagram.id,
      { title: "Denied", explanation: "Mismatched workspace." },
    );
    const missingCreate = await createDecision(
      owner.cookie,
      workspace.id,
      UNKNOWN_UUID,
      { title: "Denied", explanation: "Missing diagram." },
    );
    for (const response of [outsiderCreate, mismatchCreate, missingCreate]) {
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual(expectedDiagram);
    }
  });

  test("lists newest first and breaks same-instant ties by decision id descending", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();

    const first = await createDecision(owner.cookie, workspace.id, diagram.id, {
      title: "First note",
      explanation: "Recorded first.",
    });
    expect(first.statusCode).toBe(201);
    const second = await createDecision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { title: "Second note", explanation: "Recorded second." },
    );
    expect(second.statusCode).toBe(201);
    const firstId = (first.json() as { decision: DiagramDecision }).decision.id;
    const secondId = (second.json() as { decision: DiagramDecision }).decision
      .id;

    // Force a same-instant tie in the isolated database: with equal
    // created_at, the list must order by decision id descending.
    await database.pool.query(
      "UPDATE diagram_decisions SET created_at = '2026-01-01T00:00:00.000Z' WHERE diagram_id = $1",
      [diagram.id],
    );
    const tied = await listDecisions(owner.cookie, workspace.id, diagram.id);
    expect(tied.statusCode).toBe(200);
    const { decisions: tiedDecisions } = tied.json() as {
      decisions: DiagramDecision[];
    };
    // Canonical lowercase UUIDs sort identically as bytes (PostgreSQL) and as
    // strings (JavaScript), so the expected order is the ids sorted descending.
    expect(tiedDecisions.map((entry) => entry.id)).toEqual(
      [firstId, secondId].sort().reverse(),
    );

    // Moving one note to a later instant puts it first regardless of ids.
    await database.pool.query(
      "UPDATE diagram_decisions SET created_at = '2026-01-02T00:00:00.000Z' WHERE id = $1",
      [firstId],
    );
    const moved = await listDecisions(owner.cookie, workspace.id, diagram.id);
    expect(moved.statusCode).toBe(200);
    const { decisions: movedDecisions } = moved.json() as {
      decisions: DiagramDecision[];
    };
    expect(movedDecisions.map((entry) => entry.id)).toEqual([
      firstId,
      secondId,
    ]);
    expect(movedDecisions[0]!.createdAt).toBe("2026-01-02T00:00:00.000Z");
  });

  test("applies the per-diagram decision bound", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();

    // Seed the cap directly in SQL (bounded test cost); the service must
    // still enforce the documented limit on the next create.
    await seedDecisions(diagram.id, owner.user.id, 200);
    const capped = await createDecision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { title: "One decision too many", explanation: "Exceeds the bound." },
    );
    expect(capped.statusCode).toBe(400);
    expect(capped.json()).toEqual({
      error: {
        code: "VALIDATION_ERROR",
        message: "Check the highlighted fields.",
        fieldErrors: {
          form: "This diagram has reached the maximum of 200 decisions.",
        },
      },
    });
    // The rejected create inserted nothing and the list stays one response.
    expect(await countDecisions(diagram.id)).toBe(200);
    const listed = await listDecisions(owner.cookie, workspace.id, diagram.id);
    expect(listed.statusCode).toBe(200);
    const { decisions } = listed.json() as { decisions: DiagramDecision[] };
    expect(decisions).toHaveLength(200);
  });

  test("creating a decision leaves the live document, version, updated timestamp, receipts and the linked revision untouched", async () => {
    const { owner, workspace, diagram, saved } = await collaboratorFixture();
    const captured = await captureRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { name: "Checkpoint" },
    );
    expect(captured.statusCode).toBe(201);
    const { revision } = captured.json() as {
      revision: DiagramRevisionDetail;
    };

    const before = await readDiagramRow(diagram.id);
    const revisionBefore = await readRevisionRow(diagram.id, revision.id);
    const receiptsBefore = await receiptCount();

    const created = await createDecision(
      owner.cookie,
      workspace.id,
      diagram.id,
      {
        title: "Recorded decision",
        explanation: "Linked to the checkpoint above.",
        revisionId: revision.id,
      },
    );
    expect(created.statusCode).toBe(201);

    const after = await readDiagramRow(diagram.id);
    expect(after.version).toBe(before.version);
    expect(after.version).toBe(saved.version);
    expect(after.document).toEqual(saved.document);
    expect(after.updated_at.toISOString()).toBe(
      before.updated_at.toISOString(),
    );
    expect(await receiptCount()).toBe(receiptsBefore);
    // The linked revision row is byte-identical: name, version, document and
    // creation timestamp all unchanged by the note.
    expect(await readRevisionRow(diagram.id, revision.id)).toEqual(
      revisionBefore,
    );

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

  test("a decision creation is never broadcast to a joined live diagram room", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();
    const captured = await captureRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { name: "Quiet checkpoint" },
    );
    expect(captured.statusCode).toBe(201);
    const { revision } = captured.json() as {
      revision: DiagramRevisionDetail;
    };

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

    const created = await createDecision(
      owner.cookie,
      workspace.id,
      diagram.id,
      {
        title: "Quiet decision",
        explanation: "Recorded while a participant watches the canvas.",
        revisionId: revision.id,
      },
    );
    expect(created.statusCode).toBe(201);

    // No ack, broadcast or other diagram frame follows a decision creation.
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
    client.close();
  });

  test("offers no detail, update or delete route", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();
    const created = await createDecision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { title: "Immutable record", explanation: "Notes are create-and-read." },
    );
    expect(created.statusCode).toBe(201);
    const { decision } = created.json() as { decision: DiagramDecision };

    // Mutations are not part of the approved contract: no detail, edit,
    // delete, resolve, assign, approve or vote route exists.
    for (const attempt of [
      { method: "PUT" as const, url: decisionsUrl(workspace.id, diagram.id) },
      {
        method: "DELETE" as const,
        url: decisionsUrl(workspace.id, diagram.id),
      },
      {
        method: "PUT" as const,
        url: `${decisionsUrl(workspace.id, diagram.id)}/${decision.id}`,
      },
      {
        method: "DELETE" as const,
        url: `${decisionsUrl(workspace.id, diagram.id)}/${decision.id}`,
      },
      {
        method: "POST" as const,
        url: `${decisionsUrl(workspace.id, diagram.id)}/${decision.id}/resolve`,
      },
    ]) {
      const response = await app.inject({
        method: attempt.method,
        url: attempt.url,
        headers: unsafeHeaders(owner.cookie),
        payload: { title: "Edited", explanation: "Should never apply." },
      });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({
        error: { code: "NOT_FOUND", message: "Resource not found." },
      });
    }
    // The stored note is untouched by every denied attempt.
    const listed = await listDecisions(owner.cookie, workspace.id, diagram.id);
    const { decisions } = listed.json() as { decisions: DiagramDecision[] };
    expect(decisions).toEqual([decision]);
  });

  test("rejects malformed route identifiers with per-field validation errors", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();
    const malformed = "not-a-uuid";

    const listBadWorkspace = await app.inject({
      method: "GET",
      url: `/api/workspaces/${malformed}/diagrams/${diagram.id}/decisions`,
      headers: cookieHeader(owner.cookie),
    });
    expect(listBadWorkspace.statusCode).toBe(400);
    expect(listBadWorkspace.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: { workspaceId: "Enter a valid identifier." },
      },
    });

    const listBadDiagram = await app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/diagrams/${malformed}/decisions`,
      headers: cookieHeader(owner.cookie),
    });
    expect(listBadDiagram.statusCode).toBe(400);
    expect(listBadDiagram.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: { diagramId: "Enter a valid identifier." },
      },
    });

    const createBadWorkspace = await createDecision(
      owner.cookie,
      malformed,
      diagram.id,
      { title: "Before", explanation: "Before" },
    );
    expect(createBadWorkspace.statusCode).toBe(400);
    expect(createBadWorkspace.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        fieldErrors: { workspaceId: "Enter a valid identifier." },
      },
    });

    const createBadBoth = await createDecision(
      owner.cookie,
      malformed,
      malformed,
      { title: "Before", explanation: "Before" },
    );
    expect(createBadBoth.statusCode).toBe(400);
    expect(
      (
        createBadBoth.json() as {
          error: { fieldErrors: Record<string, string> };
        }
      ).error.fieldErrors,
    ).toEqual({
      workspaceId: "Enter a valid identifier.",
      diagramId: "Enter a valid identifier.",
    });
  });

  test("requires authentication, the exact origin, a JSON content type and valid JSON", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();

    const anonymousList = await app.inject({
      method: "GET",
      url: decisionsUrl(workspace.id, diagram.id),
    });
    expect(anonymousList.statusCode).toBe(401);
    expect(anonymousList.json()).toEqual({
      error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
    });
    const anonymousCreate = await app.inject({
      method: "POST",
      url: decisionsUrl(workspace.id, diagram.id),
      headers: { origin: TEST_ORIGIN, "content-type": "application/json" },
      payload: { title: "Before", explanation: "Before" },
    });
    expect(anonymousCreate.statusCode).toBe(401);

    const noOrigin = await app.inject({
      method: "POST",
      url: decisionsUrl(workspace.id, diagram.id),
      headers: {
        "content-type": "application/json",
        cookie: `${SESSION_COOKIE_NAME}=${owner.cookie}`,
      },
      payload: { title: "Before", explanation: "Before" },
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
      url: decisionsUrl(workspace.id, diagram.id),
      headers: {
        origin: TEST_ORIGIN,
        "content-type": "text/plain",
        cookie: `${SESSION_COOKIE_NAME}=${owner.cookie}`,
      },
      payload: JSON.stringify({ title: "Before", explanation: "Before" }),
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
      url: decisionsUrl(workspace.id, diagram.id),
      headers: unsafeHeaders(owner.cookie),
      payload: '{"title": ',
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toEqual({
      error: {
        code: "INVALID_REQUEST",
        message: "Request body must be valid JSON.",
      },
    });
  });

  test("rejects invalid payloads with field errors and creates nothing", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();
    const valid = { title: "Valid title", explanation: "Valid explanation" };
    const invalidPayloads: unknown[] = [
      {},
      { title: "" },
      { title: "   " },
      { title: 7 },
      { title: "x".repeat(121) },
      { explanation: "" },
      { explanation: "   " },
      { explanation: 5 },
      { explanation: "x".repeat(2001) },
      { ...valid, revisionId: "" },
      { ...valid, revisionId: "not-a-uuid" },
      { ...valid, revisionId: 7 },
      // Client-supplied authorship and timestamps are never accepted.
      { ...valid, author: { id: owner.user.id, displayName: "Impostor" } },
      { ...valid, createdBy: owner.user.id },
      { ...valid, createdAt: "2020-01-01T00:00:00.000Z" },
      { ...valid, document: { nodes: [] } },
      '"snapshot"',
      "null",
    ];
    for (const payload of invalidPayloads) {
      const response = await createDecision(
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

    // One exact multi-field assertion for the combined case.
    const combined = await createDecision(
      owner.cookie,
      workspace.id,
      diagram.id,
      {
        title: "",
        explanation: "",
        revisionId: "nope",
        createdBy: owner.user.id,
      },
    );
    expect(combined.statusCode).toBe(400);
    expect(combined.json()).toEqual({
      error: {
        code: "VALIDATION_ERROR",
        message: "Check the highlighted fields.",
        fieldErrors: {
          title: "Enter a decision title.",
          explanation: "Enter an explanation.",
          revisionId: "Select a revision from this diagram.",
          createdBy: "This field is not supported.",
        },
      },
    });

    const listed = await listDecisions(owner.cookie, workspace.id, diagram.id);
    const { decisions } = listed.json() as { decisions: DiagramDecision[] };
    expect(decisions).toEqual([]);
  });

  test("survives a full app restart with the decisions intact", async () => {
    const { owner, workspace, diagram } = await collaboratorFixture();
    const captured = await captureRevision(
      owner.cookie,
      workspace.id,
      diagram.id,
      { name: "Durable checkpoint" },
    );
    expect(captured.statusCode).toBe(201);
    const { revision } = captured.json() as {
      revision: DiagramRevisionDetail;
    };
    const created = await createDecision(
      owner.cookie,
      workspace.id,
      diagram.id,
      {
        title: "Durable decision",
        explanation: "Survives the restart.",
        revisionId: revision.id,
      },
    );
    expect(created.statusCode).toBe(201);
    const { decision } = created.json() as { decision: DiagramDecision };

    await app.close();
    app = createApp({
      config: testConfig(database.url),
      database: database.db,
    });
    await app.ready();

    const listed = await listDecisions(owner.cookie, workspace.id, diagram.id);
    expect(listed.statusCode).toBe(200);
    const { decisions } = listed.json() as { decisions: DiagramDecision[] };
    expect(decisions).toEqual([decision]);
    expect(decisions[0]!.revision).toEqual({
      id: revision.id,
      name: "Durable checkpoint",
      sourceVersion: revision.sourceVersion,
    });
  });
});
