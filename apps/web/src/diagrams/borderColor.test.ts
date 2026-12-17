import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { DiagramDocument } from "@parley/shared";
import {
  HEX_INPUT_ERROR,
  RGB_INPUT_ERROR,
  borderColorDraftValue,
  changeBorderColorChannel,
  changeBorderColorHex,
  createBorderColorDraft,
  hexToRgb,
  isCanonicalHexColor,
  parseHexInput,
  parseRgbChannel,
  rgbToHex,
  setBorderColorFromNative,
} from "./borderColor.ts";
import {
  colorForNodeToken,
  colorForToken,
  documentValidationMessage,
  toDocument,
  toFlow,
} from "./document.ts";
import { nodePropertyIntent } from "./intents.ts";
import {
  editDiagramProperty,
  isNodeBorderColorValue,
  propertyColors,
  type PropertyTarget,
} from "./properties.ts";
import { compareRevisionDocuments } from "./revisionComparison.ts";

const customDocument: DiagramDocument = {
  schemaVersion: 1,
  version: 5,
  nodes: [
    {
      id: "node-custom",
      type: "router",
      position: { x: 80, y: 40 },
      label: "Core router",
      colorToken: "#12A4D9",
      size: { width: 240, height: 96 },
    },
    {
      id: "node-preset",
      type: "shape",
      shape: "rectangle",
      position: { x: 10, y: 20 },
      label: "Preset",
      colorToken: "success",
    },
  ],
  edges: [
    {
      id: "edge-preset",
      source: "node-custom",
      target: "node-preset",
      colorToken: "accent",
    },
  ],
};

function selectNode(document: DiagramDocument, id: string) {
  const draft = toFlow(document);
  for (const node of draft.nodes) {
    node.selected = node.id === id;
  }
  return draft;
}

describe("custom border color conversion", () => {
  it("accepts six HEX digits with or without # and returns canonical uppercase", () => {
    expect(parseHexInput("#12a4d9")).toEqual({ ok: true, hex: "#12A4D9" });
    expect(parseHexInput("12A4D9")).toEqual({ ok: true, hex: "#12A4D9" });
    expect(parseHexInput("  12a4d9  ")).toEqual({
      ok: true,
      hex: "#12A4D9",
    });
    expect(parseHexInput("#000000")).toEqual({ ok: true, hex: "#000000" });
    expect(parseHexInput("ffffff")).toEqual({ ok: true, hex: "#FFFFFF" });
  });

  it("converts HEX to RGB and RGB back to canonical HEX", () => {
    expect(hexToRgb("#12A4D9")).toEqual({ r: 18, g: 164, b: 217 });
    expect(rgbToHex({ r: 18, g: 164, b: 217 })).toBe("#12A4D9");
    expect(hexToRgb("#000000")).toEqual({ r: 0, g: 0, b: 0 });
    expect(hexToRgb("#FFFFFF")).toEqual({ r: 255, g: 255, b: 255 });
    expect(rgbToHex({ r: 0, g: 0, b: 0 })).toBe("#000000");
    expect(rgbToHex({ r: 255, g: 255, b: 255 })).toBe("#FFFFFF");
    expect(hexToRgb("#12a4d9")).toBeNull();
    expect(hexToRgb("12A4D9")).toBeNull();
    expect(hexToRgb("#12A4D")).toBeNull();
    expect(rgbToHex({ r: -1, g: 0, b: 0 })).toBeNull();
    expect(rgbToHex({ r: 256, g: 0, b: 0 })).toBeNull();
    expect(rgbToHex({ r: 1.5, g: 0, b: 0 })).toBeNull();
  });

  it("rejects incomplete, opaque-only breaches and malformed HEX input", () => {
    for (const value of [
      "",
      "#",
      "#12A4D",
      "#12A4D9F",
      "#12A4D9FF",
      "12A4D9F",
      "GGHHII",
      "12 4D9",
      "red",
    ]) {
      expect(parseHexInput(value), value).toEqual({
        ok: false,
        error: HEX_INPUT_ERROR,
      });
    }
    expect(isCanonicalHexColor("#12A4D9")).toBe(true);
    expect(isCanonicalHexColor("#12a4d9")).toBe(false);
    expect(isCanonicalHexColor("#12A4D9FF")).toBe(false);
  });

  it("accepts RGB integers from 0 to 255 and rejects other values", () => {
    expect(parseRgbChannel("0")).toEqual({ ok: true, value: 0 });
    expect(parseRgbChannel("255")).toEqual({ ok: true, value: 255 });
    expect(parseRgbChannel("  18  ")).toEqual({ ok: true, value: 18 });
    for (const value of ["", "-1", "256", "999", "1.5", "abc", "1e2", "1000"]) {
      expect(parseRgbChannel(value), value).toEqual({
        ok: false,
        error: RGB_INPUT_ERROR,
      });
    }
  });
});

describe("custom border color picker drafts", () => {
  it("keeps valid HEX, RGB and swatch color in sync", () => {
    let draft = createBorderColorDraft("#12A4D9");
    expect(draft).toMatchObject({
      hexInput: "#12A4D9",
      redInput: "18",
      greenInput: "164",
      blueInput: "217",
      hexError: null,
      rgbError: null,
      color: "#12A4D9",
    });
    expect(borderColorDraftValue(draft)).toBe("#12A4D9");

    draft = changeBorderColorHex(draft, "0a0B0c");
    expect(draft).toMatchObject({
      hexInput: "0a0B0c",
      redInput: "10",
      greenInput: "11",
      blueInput: "12",
      color: "#0A0B0C",
    });
    expect(borderColorDraftValue(draft)).toBe("#0A0B0C");

    draft = changeBorderColorChannel(draft, "green", "200");
    expect(draft).toMatchObject({
      redInput: "10",
      greenInput: "200",
      blueInput: "12",
      hexInput: "#0AC80C",
      color: "#0AC80C",
    });
    expect(borderColorDraftValue(draft)).toBe("#0AC80C");

    draft = setBorderColorFromNative(draft, "#ff0000");
    expect(draft).toMatchObject({
      hexInput: "#FF0000",
      redInput: "255",
      greenInput: "0",
      blueInput: "0",
      color: "#FF0000",
    });
  });

  it("shows inline errors and refuses incomplete or out-of-range values", () => {
    const initial = createBorderColorDraft("#12A4D9");
    const invalidHex = changeBorderColorHex(initial, "#12A4");
    expect(invalidHex.hexError).toBe(HEX_INPUT_ERROR);
    expect(invalidHex.color).toBe("#12A4D9");
    expect(invalidHex.redInput).toBe("18");
    expect(borderColorDraftValue(invalidHex)).toBeNull();

    const fixedRgb = changeBorderColorChannel(invalidHex, "red", "20");
    expect(fixedRgb).toMatchObject({
      hexInput: "#14A4D9",
      hexError: null,
      rgbError: null,
      color: "#14A4D9",
    });

    const outOfRange = changeBorderColorChannel(fixedRgb, "green", "256");
    expect(outOfRange.rgbError).toBe(RGB_INPUT_ERROR);
    expect(outOfRange.color).toBe("#14A4D9");
    expect(outOfRange.hexInput).toBe("#14A4D9");
    expect(borderColorDraftValue(outOfRange)).toBeNull();

    const recovered = changeBorderColorChannel(outOfRange, "green", "0");
    expect(recovered.rgbError).toBeNull();
    expect(recovered.hexInput).toBe("#1400D9");
    expect(borderColorDraftValue(recovered)).toBe("#1400D9");
  });

  it("rejects a mismatched or invalid value at commit time", () => {
    const draft = createBorderColorDraft("#12A4D9");
    expect(
      borderColorDraftValue({
        ...draft,
        hexInput: "#12A4D9",
        redInput: "18",
        greenInput: "164",
        blueInput: "216",
      }),
    ).toBeNull();
    expect(
      borderColorDraftValue({
        ...draft,
        hexInput: "not-a-color",
      }),
    ).toBeNull();
  });
});

describe("custom border color properties and persistence", () => {
  it("keeps the existing presets unchanged and adds canonical custom values", () => {
    expect(propertyColors).toEqual({
      "": "Default",
      accent: "Blue",
      success: "Green",
      warning: "Amber",
      danger: "Red",
      "text-secondary": "Slate",
    });
    expect(isNodeBorderColorValue("accent")).toBe(true);
    expect(isNodeBorderColorValue("")).toBe(true);
    expect(isNodeBorderColorValue("#12A4D9")).toBe(true);
    expect(isNodeBorderColorValue("#12a4d9")).toBe(false);
    expect(isNodeBorderColorValue("constructor")).toBe(false);
    expect(isNodeBorderColorValue("red")).toBe(false);
  });

  it("updates only the selected node border and preserves geometry and labels", () => {
    const target: PropertyTarget = { kind: "node", id: "node-custom" };
    const draft = selectNode(customDocument, target.id);
    const custom = editDiagramProperty(draft, target, {
      field: "color",
      value: "#E0A030",
    });
    const saved = toDocument(
      custom.nodes,
      custom.edges,
      customDocument.version,
    );
    expect(saved.nodes[0]).toEqual({
      ...customDocument.nodes[0],
      colorToken: "#E0A030",
    });
    expect(saved.edges).toEqual(customDocument.edges);

    const preset = editDiagramProperty(custom, target, {
      field: "color",
      value: "accent",
    });
    const presetSaved = toDocument(
      preset.nodes,
      preset.edges,
      customDocument.version,
    );
    expect(presetSaved.nodes[0]).toEqual({
      ...customDocument.nodes[0],
      colorToken: "accent",
    });
    expect(presetSaved.nodes[0]).not.toHaveProperty("customColor");
    expect(presetSaved.nodes[0]?.size).toEqual({ width: 240, height: 96 });

    const reset = editDiagramProperty(preset, target, {
      field: "color",
      value: "",
    });
    expect(
      toDocument(reset.nodes, reset.edges, customDocument.version).nodes[0],
    ).not.toHaveProperty("colorToken");

    // Invalid or lowercase custom values are rejected without touching the draft.
    const invalid = editDiagramProperty(preset, target, {
      field: "color",
      value: "#12a4d9",
    });
    expect(invalid).toBe(preset);
    const stale = editDiagramProperty(
      preset,
      { kind: "node", id: "node-preset" },
      { field: "color", value: "#12A4D9" },
    );
    expect(stale).toBe(preset);
  });

  it("keeps edge colors preset-only while node patches send one color change", () => {
    const edgeTarget: PropertyTarget = { kind: "edge", id: "edge-preset" };
    const edgeDraft = toFlow(customDocument);
    edgeDraft.edges[0]!.selected = true;
    expect(
      editDiagramProperty(edgeDraft, edgeTarget, {
        field: "color",
        value: "#12A4D9",
      }),
    ).toBe(edgeDraft);
    const edgePreset = editDiagramProperty(edgeDraft, edgeTarget, {
      field: "color",
      value: "danger",
    });
    expect(edgePreset.edges[0]?.data?.colorToken).toBe("danger");

    const node = customDocument.nodes[0]!;
    expect(
      nodePropertyIntent(node, { field: "color", value: "#12A4D9" }),
    ).toBeNull();
    expect(
      nodePropertyIntent(node, { field: "color", value: "#E0A030" }),
    ).toEqual({
      kind: "node.patch",
      payload: { id: node.id, changes: { colorToken: "#E0A030" } },
    });
    expect(
      nodePropertyIntent(node, { field: "color", value: "accent" }),
    ).toEqual({
      kind: "node.patch",
      payload: { id: node.id, changes: { colorToken: "accent" } },
    });
    expect(nodePropertyIntent(node, { field: "color", value: "" })).toEqual({
      kind: "node.patch",
      payload: { id: node.id, changes: { colorToken: null } },
    });
    expect(
      nodePropertyIntent(node, { field: "color", value: "#12a4d9" }),
    ).toBeNull();
  });

  it("never renders arbitrary stored input as CSS", () => {
    expect(colorForToken("accent")).toBe("var(--color-accent)");
    expect(colorForNodeToken("accent")).toBe("var(--color-accent)");
    expect(colorForNodeToken("#12A4D9")).toBe("#12A4D9");
    for (const unsafe of [
      "#12a4d9",
      "12A4D9",
      "red",
      "url(javascript:alert(1))",
      "expression(alert(1))",
      "#12A4D9; background:red",
      undefined,
    ]) {
      expect(colorForNodeToken(unsafe), String(unsafe)).toBeUndefined();
    }
    expect(colorForToken("#12A4D9")).toBeUndefined();
  });

  it("round-trips custom borders through save/reload and snapshot validation", () => {
    expect(documentValidationMessage(customDocument)).toBeNull();
    const flow = toFlow(customDocument);
    expect(flow.nodes[0]?.data.colorToken).toBe("#12A4D9");
    expect(flow.nodes[0]?.width).toBe(240);
    expect(flow.nodes[0]?.height).toBe(96);
    const reloaded = toDocument(flow.nodes, flow.edges, customDocument.version);
    expect(reloaded).toEqual(customDocument);

    const invalidNodeColors = ["#12a4d9", "#12A4D", "#12A4D9FF", "Red", "123"];
    for (const colorToken of invalidNodeColors) {
      const invalid: DiagramDocument = {
        ...customDocument,
        nodes: [{ ...customDocument.nodes[0]!, colorToken }],
        edges: [],
      };
      expect(documentValidationMessage(invalid), colorToken).toBe(
        "A node color is invalid.",
      );
    }
    const edgeHex: DiagramDocument = {
      ...customDocument,
      nodes: [{ ...customDocument.nodes[0]!, colorToken: "accent" }],
      edges: [
        {
          id: "edge-preset",
          source: "node-custom",
          target: "node-custom",
          colorToken: "#12A4D9",
        },
      ],
    };
    expect(documentValidationMessage(edgeHex)).toBe(
      "A color token is invalid.",
    );

    const comparison = compareRevisionDocuments(
      {
        ...customDocument,
        version: 4,
        nodes: [
          { ...customDocument.nodes[0]!, colorToken: "accent" },
          customDocument.nodes[1]!,
        ],
      },
      customDocument,
    );
    expect(comparison.changed[0]?.fields).toEqual([
      { field: "color", label: "Color", before: "Blue", after: "#12A4D9" },
    ]);
  });

  it("keeps picker state scoped to the selected node and cancels without editing", () => {
    const source = readFileSync(
      fileURLToPath(new URL("./DiagramProperties.tsx", import.meta.url)),
      "utf8",
    );
    // The field component remounts for each element, so a draft can never
    // survive a selection change and apply to another node.
    expect(source).toContain(
      "key={`${selection.kind}:${selection.element.id}`}",
    );
    expect(source).toContain("function closeCustomPicker");
    expect(source).toContain("selectRef.current?.focus()");
    expect(source).toContain("closeCustomPicker(true)");
    expect(source).toContain('event.key === "Escape"');
    expect(source).toContain("borderColorDraftValue(customDraft)");
    expect(source).toContain("disabled={locked || draftValue === null}");
    expect(source).toContain("keepDeletionInInspector(event)");
    expect(source).toContain("onKeyDown={keepDeletionInInspector}");
    expect(source).toContain("backgroundColor: customDraft.color");
    expect(source).toContain("onDraftChange(labelDirty || customOpen)");
    expect(source).not.toContain("dangerouslySetInnerHTML");
    // Only node border selects offer the custom option; edges stay presets.
    expect(source).toContain('aria-label="Custom border color"');
    expect(source).toContain("{isNode ? (");
    // Cancel path only closes and resets the draft; it never calls update.
    const closeStart = source.indexOf("function closeCustomPicker");
    const closeEnd = source.indexOf("function applyCustomColor");
    expect(source.slice(closeStart, closeEnd)).not.toContain("onEdit(");
  });
});
