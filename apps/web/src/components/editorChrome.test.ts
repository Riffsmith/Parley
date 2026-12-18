import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { ParticipantList } from "../diagrams/DiagramPresence.tsx";
import { EditorDisclosure } from "./EditorDisclosure.tsx";

const editor = readFileSync(
  new URL("../pages/DiagramEditorPage.tsx", import.meta.url),
  "utf8",
);
const disclosure = readFileSync(
  new URL("./EditorDisclosure.tsx", import.meta.url),
  "utf8",
);

describe("editor document bar and canvas tools", () => {
  test("keeps textual status and recovery outside the disclosures", () => {
    const status = editor.slice(
      editor.indexOf("data-editor-live-status"),
      editor.indexOf('label="Document details"'),
    );
    expect(status).toContain("basis-full flex-wrap");
    expect(status).toContain("{status.text}");
    expect(status).toContain("onClick={handleStatusAction}");
    expect(status).toContain('"Resync" : "Retry"');
    expect(status).not.toContain("Delete selected");
    const banner = editor.slice(
      editor.indexOf("{showBanner ?"),
      editor.indexOf("<StencilPalette"),
    );
    expect(banner).toContain("{status.detail}");
    expect(banner).toContain("unconfirmedPending > 0");
    expect(banner).toContain("{live.notice}");
    expect(banner).toContain("onClick={handleDismissRecovery}");
  });

  test("offers full metadata and uses the deduplicated participant count", () => {
    expect(editor).toMatch(
      /label="Document details"[\s\S]*?\{diagramName\}[\s\S]*?Confirmed version \{live\?\.confirmedVersion/,
    );
    expect(editor).toContain("<time dateTime={diagramUpdatedAt}>");
    const self = {
      userId: "self",
      displayName: "Current reader",
      connectionId: "first",
      cursor: null,
      nodeIds: [],
      edgeIds: [],
    };
    const markup = renderToStaticMarkup(
      createElement(ParticipantList, {
        userId: self.userId,
        participants: [self, { ...self, connectionId: "second" }],
        onPointerDown: () => {},
      }),
    );
    expect(markup).toContain("People (1)");
    expect(markup).toContain("Current reader");
    expect(markup).toContain("(you)");
  });

  test("keeps the account action in page scope and releases disclosures for preview", () => {
    expect(editor).toContain("const logout = useLogout(auth.logout)");
    expect(editor).toMatch(/<EditorAccount[\s\S]*?logout=\{logout\}/);
    expect(editor).toMatch(
      /querySelectorAll<HTMLDetailsElement>\("details\[open\]"\)[\s\S]*?disclosure.open = false[\s\S]*?setPreviewRevision\(revision\)/,
    );
    expect(editor).toContain("inert={previewRevision !== null}");
  });

  test("gates contextual Delete by preview, editability and any nonempty selection", () => {
    expect(editor).toMatch(
      /\{previewRevision === null \? \(\s*<div\s+data-canvas-tools[\s\S]*?\{canEdit && selection.kind !== "none" \? \([\s\S]*?onClick=\{handleDeleteSelected\}/,
    );
    expect(editor).toContain(
      'deleteKeyCode={canEdit ? ["Backspace", "Delete"] : null}',
    );
    expect(editor).toMatch(
      /enqueued > 0 && event.detail === 0[\s\S]*?canvasRef.current\?\.focus\(\{ preventScroll: true \}\)/,
    );
  });

  test("keeps a permanent canvas description and native help disclosure", () => {
    expect(editor).toContain('aria-describedby="diagram-canvas-help"');
    expect(editor).toContain('id="diagram-canvas-help" className="sr-only"');
    expect(editor).toMatch(
      /label="Canvas help"[\s\S]*?move[\s\S]*?resize[\s\S]*?connect[\s\S]*?Delete[\s\S]*?F2/,
    );
    expect(editor).toContain(
      '<Controls showInteractive={false} position="bottom-left" />',
    );
    const markup = renderToStaticMarkup(
      createElement(EditorDisclosure, {
        label: "Canvas help",
        children: "Editing gestures",
      }),
    );
    expect(markup).toContain("<details");
    expect(markup).not.toContain(" open");
    expect(markup).toMatch(/<summary[^>]*>Canvas help<\/summary>/);
    expect(disclosure).toContain('event.key !== "Escape"');
    expect(disclosure).toContain("event.stopPropagation()");
    expect(disclosure).toContain("disclosure.open = false");
    expect(disclosure).toContain(
      'querySelector("summary")?.focus({ preventScroll: true })',
    );
    expect(disclosure).not.toMatch(/history|fitView|setViewport|enqueue/);
  });
});
