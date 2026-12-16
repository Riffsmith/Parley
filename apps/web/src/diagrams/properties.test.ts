import { describe, expect, it, vi } from "vitest";
import { diagramLimits, type DiagramDocument } from "@parley/shared";
import {
  documentValidationMessage,
  documentsEqual,
  removeElements,
  toDocument,
  toFlow,
} from "./document.ts";
import {
  diagramSelection,
  editDiagramProperty,
  keepDeletionInInspector,
  type PropertyTarget,
} from "./properties.ts";

const document: DiagramDocument = {
  schemaVersion: 1,
  version: 3,
  nodes: [
    {
      id: "device",
      type: "router",
      position: { x: 24, y: 48 },
      label: "Router",
      colorToken: "legacy-blue",
    },
    { id: "text", type: "text", position: { x: 10, y: 5 }, label: "Text" },
    {
      id: "shape",
      type: "shape",
      shape: "ellipse",
      position: { x: 40, y: 10 },
      label: "Area",
    },
  ],
  edges: [
    {
      id: "link",
      source: "device",
      target: "shape",
      label: "Original",
      colorToken: "legacy-green",
    },
    { id: "blank", source: "shape", target: "text", label: "" },
  ],
};

function select(id: string) {
  const draft = toFlow(document);
  for (const element of [...draft.nodes, ...draft.edges]) {
    element.selected = element.id === id;
  }
  return draft;
}

const device: PropertyTarget = { kind: "node", id: "device" };
const text: PropertyTarget = { kind: "node", id: "text" };
const shape: PropertyTarget = { kind: "node", id: "shape" };
const link: PropertyTarget = { kind: "edge", id: "link" };

describe("diagram property edits", () => {
  it.each([
    { target: device, original: document.nodes[0] },
    { target: text, original: document.nodes[1] },
  ])(
    "updates the $target.id label without changing other fields",
    ({ target, original }) => {
      const before = select(target.id);
      const label = "  Rack A\nPrimary  ";
      const draft = editDiagramProperty(before, target, {
        field: "label",
        value: label,
      });
      const saved = toDocument(draft.nodes, draft.edges, document.version);
      expect(saved.nodes.find((node) => node.id === target.id)).toEqual({
        ...original,
        label,
      });
      expect(saved.edges).toEqual(document.edges);
      expect(
        before.nodes.find((node) => node.id === target.id)?.data.label,
      ).toBe(original?.label);
    },
  );

  it("accepts the shared limit and rejects longer node and edge labels", () => {
    for (const target of [device, link]) {
      const draft = select(target.id);
      const limit = "x".repeat(diagramLimits.labelMaxLength);
      const edited = editDiagramProperty(draft, target, {
        field: "label",
        value: limit,
      });
      expect(edited).not.toBe(draft);
      expect(
        documentValidationMessage(
          toDocument(edited.nodes, edited.edges, document.version),
        ),
      ).toBeNull();
      expect(
        editDiagramProperty(edited, target, {
          field: "label",
          value: limit + "x",
        }),
      ).toBe(edited);
    }
  });

  it("persists empty node labels and removes a cleared connection label", () => {
    const emptyNode = editDiagramProperty(select(device.id), device, {
      field: "label",
      value: "",
    });
    const cleared = editDiagramProperty(select(link.id), link, {
      field: "label",
      value: "",
    });
    expect(
      toDocument(emptyNode.nodes, emptyNode.edges, 3).nodes[0]?.label,
    ).toBe("");
    expect(toDocument(cleared.nodes, cleared.edges, 3).edges[0]).toEqual({
      id: "link",
      source: "device",
      target: "shape",
      colorToken: "legacy-green",
    });
    expect(cleared.edges[0]?.labelShowBg).toBe(false);
    expect(toDocument(cleared.nodes, cleared.edges, 3).edges[1]?.label).toBe(
      "",
    );
  });

  it("updates connection labels and colors while preserving endpoints and unrelated style", () => {
    const draft = select(link.id);
    const edge = draft.edges[0]!;
    edge.style = { strokeDasharray: "2 1" };
    const labeled = editDiagramProperty(draft, link, {
      field: "label",
      value: "  Uplink  ",
    });
    expect(labeled.edges[0]).toMatchObject({
      id: "link",
      source: "device",
      target: "shape",
      label: "  Uplink  ",
      labelShowBg: true,
      data: { colorToken: "legacy-green" },
      style: { strokeDasharray: "2 1" },
    });
    const tinted = editDiagramProperty(labeled, link, {
      field: "color",
      value: "accent",
    });
    expect(tinted.edges[0]?.style).toEqual({
      strokeDasharray: "2 1",
      stroke: "var(--color-accent)",
    });
    const reset = editDiagramProperty(tinted, link, {
      field: "color",
      value: "",
    });
    expect(reset.edges[0]?.style).toEqual({ strokeDasharray: "2 1" });
    expect(reset.edges[0]?.label).toBe("  Uplink  ");
    expect(toDocument(reset.nodes, reset.edges, 3).edges[0]).not.toHaveProperty(
      "colorToken",
    );
    const spaces = editDiagramProperty(reset, link, {
      field: "label",
      value: "  ",
    });
    expect(spaces.edges[0]?.labelShowBg).toBe(false);
    expect(toDocument(spaces.nodes, spaces.edges, 3).edges[0]?.label).toBe(
      "  ",
    );
  });

  it("changes only shape geometry and restricts unsupported fields", () => {
    const draft = select(shape.id);
    const edit = { field: "shape", value: "rectangle" } as const;
    const changed = editDiagramProperty(draft, shape, edit);
    const saved = toDocument(changed.nodes, changed.edges, 3);
    expect(saved.nodes[2]).toEqual({
      ...document.nodes[2],
      shape: "rectangle",
    });
    expect(saved.edges).toEqual(document.edges);
    for (const target of [device, text, link]) {
      const unsupported = select(target.id);
      expect(editDiagramProperty(unsupported, target, edit)).toBe(unsupported);
    }
    const textDraft = select(text.id);
    expect(
      editDiagramProperty(textDraft, text, { field: "color", value: "accent" }),
    ).toBe(textDraft);
    expect(
      editDiagramProperty(draft, shape, {
        field: "color",
        value: "constructor",
      }),
    ).toBe(draft);
  });

  it("round-trips edited fields and keeps selection out of dirty comparison", () => {
    const draft = select(device.id);
    expect(
      documentsEqual(toDocument(draft.nodes, draft.edges, 3), document),
    ).toBe(true);
    const border = editDiagramProperty(draft, device, {
      field: "color",
      value: "success",
    });
    expect(border.nodes[0]?.data.colorToken).toBe("success");
    const reset = editDiagramProperty(border, device, {
      field: "color",
      value: "",
    });
    expect(reset.nodes[0]?.data).not.toHaveProperty("colorToken");
    const withLabel = editDiagramProperty(border, device, {
      field: "label",
      value: "Gateway",
    });
    withLabel.nodes[0]!.selected = false;
    withLabel.edges[0]!.selected = true;
    const withEdge = editDiagramProperty(withLabel, link, {
      field: "label",
      value: "Transit",
    });
    const saved = toDocument(withEdge.nodes, withEdge.edges, 3);
    expect(documentsEqual(saved, document)).toBe(false);
    const reloaded = toFlow(saved);
    expect(toDocument(reloaded.nodes, reloaded.edges, 3)).toEqual(saved);
    expect(diagramSelection(reloaded)).toEqual({ kind: "none" });
  });

  it("ignores edits for stale, deleted, or ambiguous selections", () => {
    const draft = select(shape.id);
    const edit = { field: "label", value: "Stale" } as const;
    expect(diagramSelection(draft)).toMatchObject({
      kind: "node",
      element: { id: "shape" },
    });
    expect(editDiagramProperty(draft, device, edit)).toBe(draft);
    draft.edges[0]!.selected = true;
    expect(diagramSelection(draft)).toEqual({ kind: "multiple" });
    expect(editDiagramProperty(draft, shape, edit)).toBe(draft);
    expect(editDiagramProperty(draft, link, edit)).toBe(draft);
    const removed = removeElements(
      draft.nodes,
      draft.edges,
      new Set([shape.id]),
      new Set(),
    );
    expect(diagramSelection(removed)).toEqual({ kind: "none" });
    expect(editDiagramProperty(removed, shape, edit)).toBe(removed);
    expect(editDiagramProperty(removed, link, edit)).toBe(removed);
  });

  it.each(["Backspace", "Delete", "Tab", "Enter"])(
    "keeps graph deletion shortcuts out of inspector fields (%s)",
    (key) => {
      const event = { key, stopPropagation: vi.fn(), preventDefault: vi.fn() };
      keepDeletionInInspector(event);
      expect(event.stopPropagation).toHaveBeenCalledTimes(
        key === "Backspace" || key === "Delete" ? 1 : 0,
      );
      expect(event.preventDefault).not.toHaveBeenCalled();
    },
  );
});
