import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type {
  DiagramRevisionDetail,
  DiagramRevisionSummary,
} from "@parley/shared";
import type { ApiError } from "../api/client.ts";
import {
  formatRevisionTimestamp,
  revisionCompareErrorMessage,
  revisionCreateErrorMessage,
  revisionDetailErrorMessage,
  revisionHistoryListErrorMessage,
  revisionOptionLabel,
  revisionPreviewMeta,
  revisionReadOnlyNote,
  revisionSummaryMeta,
  revisionVersionLabel,
} from "./revisionPresentation.ts";

const AUTHOR = {
  id: "11111111-1111-4111-8111-111111111111",
  displayName: "Ada Owner",
};
const DIAGRAM_ID = "33333333-3333-4333-8333-333333333333";
const CREATED_AT = "2026-12-17T10:00:00.000Z";

function makeSummary(overrides: Partial<DiagramRevisionSummary> = {}) {
  return {
    id: "44444444-4444-4444-8444-444444444444",
    diagramId: DIAGRAM_ID,
    name: "Before the firewall pass",
    sourceVersion: 7,
    author: AUTHOR,
    createdAt: CREATED_AT,
    ...overrides,
  } satisfies DiagramRevisionSummary;
}

function makeDetail(overrides: Partial<DiagramRevisionDetail> = {}) {
  return {
    ...makeSummary(),
    document: { schemaVersion: 1 as const, version: 7, nodes: [], edges: [] },
    ...overrides,
  } satisfies DiagramRevisionDetail;
}

function makeError(overrides: Partial<ApiError> = {}): ApiError {
  return {
    status: 500,
    code: "internal_error",
    message: "Something went wrong. Please try again.",
    ...overrides,
  };
}

describe("formatRevisionTimestamp", () => {
  it("formats valid timestamps as compact UTC text", () => {
    expect(formatRevisionTimestamp(CREATED_AT)).toBe("17 Dec 2026, 10:00 UTC");
  });

  it("returns an empty string for invalid timestamps", () => {
    expect(formatRevisionTimestamp("not-a-date")).toBe("");
    expect(formatRevisionTimestamp("")).toBe("");
  });
});

describe("labels and metadata lines", () => {
  it("renders the version label", () => {
    expect(revisionVersionLabel(7)).toBe("Version 7");
    expect(revisionVersionLabel(1)).toBe("Version 1");
  });

  it("renders the summary metadata", () => {
    expect(revisionSummaryMeta(makeSummary())).toBe(
      "Version 7 · Ada Owner · 17 Dec 2026, 10:00 UTC",
    );
  });

  it("renders the option label with the revision name", () => {
    expect(revisionOptionLabel(makeSummary())).toBe(
      "Before the firewall pass · Version 7 · 17 Dec 2026, 10:00 UTC",
    );
  });

  it("renders the preview metadata with the saved-version prefix", () => {
    expect(revisionPreviewMeta(makeDetail())).toBe(
      "Saved at version 7 · Ada Owner · 17 Dec 2026, 10:00 UTC",
    );
  });

  it("keeps an empty timestamp slot for invalid dates", () => {
    expect(revisionSummaryMeta(makeSummary({ createdAt: "not-a-date" }))).toBe(
      "Version 7 · Ada Owner · ",
    );
  });
});

describe("revisionHistoryListErrorMessage", () => {
  it("maps 404 to the unavailable message", () => {
    expect(revisionHistoryListErrorMessage(makeError({ status: 404 }))).toBe(
      "Saved revisions are unavailable for this diagram.",
    );
  });

  it("maps 400 to the invalid link message", () => {
    expect(revisionHistoryListErrorMessage(makeError({ status: 400 }))).toBe(
      "This diagram link is invalid.",
    );
  });

  it("passes other statuses through the sanitized message", () => {
    expect(revisionHistoryListErrorMessage(makeError({ status: 403 }))).toBe(
      "Something went wrong. Please try again.",
    );
  });
});

describe("revisionCreateErrorMessage", () => {
  it("prefers the name field error", () => {
    expect(
      revisionCreateErrorMessage(
        makeError({
          status: 400,
          message: "Request failed.",
          fieldErrors: { name: "Name is required.", form: "Fix the name." },
        }),
      ),
    ).toBe("Name is required.");
  });

  it("falls back to the form field error", () => {
    expect(
      revisionCreateErrorMessage(
        makeError({
          status: 400,
          fieldErrors: { form: "Fix the form first." },
        }),
      ),
    ).toBe("Fix the form first.");
  });

  it("maps 404 without field errors to the reload message", () => {
    expect(revisionCreateErrorMessage(makeError({ status: 404 }))).toBe(
      "This diagram is no longer available. Reload to check access.",
    );
  });

  it("passes other statuses through the sanitized message", () => {
    expect(revisionCreateErrorMessage(makeError({ status: 500 }))).toBe(
      "Something went wrong. Please try again.",
    );
  });
});

describe("revisionDetailErrorMessage", () => {
  it("maps 404 to the deleted-revision message", () => {
    expect(revisionDetailErrorMessage(makeError({ status: 404 }))).toBe(
      "This saved revision is no longer available. Refresh the history list and try again.",
    );
  });

  it("maps 400 to the invalid link message", () => {
    expect(revisionDetailErrorMessage(makeError({ status: 400 }))).toBe(
      "This revision link is invalid.",
    );
  });

  it("passes other statuses through the sanitized message", () => {
    expect(revisionDetailErrorMessage(makeError({ status: 403 }))).toBe(
      "Something went wrong. Please try again.",
    );
  });
});

describe("revisionCompareErrorMessage", () => {
  it("maps 404 to the comparison message", () => {
    expect(revisionCompareErrorMessage(makeError({ status: 404 }))).toBe(
      "One of the selected revisions is no longer available. Refresh the history list and try again.",
    );
  });

  it("maps 400 to the invalid link message", () => {
    expect(revisionCompareErrorMessage(makeError({ status: 400 }))).toBe(
      "This comparison link is invalid.",
    );
  });

  it("passes other statuses through the sanitized message", () => {
    expect(revisionCompareErrorMessage(makeError({ status: 502 }))).toBe(
      "Something went wrong. Please try again.",
    );
  });
});

describe("revisionReadOnlyNote", () => {
  it("explains that the live diagram is unchanged", () => {
    expect(revisionReadOnlyNote).toBe(
      "Previewing a saved revision. The live diagram is unchanged and editing is unavailable here.",
    );
  });
});

describe("DiagramRevisionPreview source contract", () => {
  // The component is not imported here (it pulls in React Flow), so the
  // read-only wiring is verified as a static source contract.
  const source = readFileSync(
    new URL("./DiagramRevisionPreview.tsx", import.meta.url),
    "utf8",
  );

  it("renders the stored document through the shared canvas node", () => {
    expect(source).toMatch(/ParleyCanvasNode/);
    expect(source).toMatch(/toFlow\(/);
    expect(source).toMatch(/nodeTypes/);
  });

  it("disables every mutation and selection path", () => {
    expect(source).toMatch(/nodesDraggable=\{false\}/);
    expect(source).toMatch(/nodesConnectable=\{false\}/);
    expect(source).toMatch(/edgesReconnectable=\{false\}/);
    expect(source).toMatch(/elementsSelectable=\{false\}/);
    expect(source).toMatch(/nodesFocusable=\{false\}/);
    expect(source).toMatch(/edgesFocusable=\{false\}/);
    expect(source).toMatch(/deleteKeyCode=\{null\}/);
  });

  it("wires no editing, presence or persistence callbacks", () => {
    for (const forbidden of [
      "onNodesChange",
      "onEdgesChange",
      "onConnect",
      "onSelectionChange",
      "onNodeDragStop",
      "onBeforeDelete",
      "onInit",
      "PresenceCursors",
      "fetch",
      "LiveDiagramEditor",
      "enqueue",
      "saveDiagram",
    ]) {
      expect(source, `unexpected reference: ${forbidden}`).not.toContain(
        forbidden,
      );
    }
  });

  it("labels the preview read only with a working close and global Escape", () => {
    expect(source).toMatch(/Close preview/);
    expect(source).toMatch(/Escape/);
    expect(source).toMatch(
      /window\.addEventListener\("keydown", handleKeyDown, true\)/,
    );
    expect(source).toMatch(
      /window\.removeEventListener\("keydown", handleKeyDown, true\)/,
    );
    expect(source).toMatch(/Read only/);
    expect(source).toMatch(/revisionReadOnlyNote/);
    expect(source).toMatch(/tabIndex=\{-1\}/);
    expect(source).toMatch(/min-h-\[480px\]/);
    expect(source).toMatch(/aria-label="Saved revision canvas"/);
  });
});
