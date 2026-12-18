import { describe, expect, it } from "vitest";
import type { DiagramDocument, DiagramEdge, DiagramNode } from "@parley/shared";
import {
  compareRevisionDocuments,
  type RevisionComparison,
  type RevisionElementDifference,
  type RevisionFieldDifference,
} from "./revisionComparison.ts";

function document(
  nodes: DiagramNode[],
  edges: DiagramEdge[],
  version = 4,
): DiagramDocument {
  return { schemaVersion: 1, version, nodes, edges };
}

const emptyDocument = document([], []);

function ids(
  comparison: RevisionComparison,
  category: keyof Omit<RevisionComparison, "counts" | "identical">,
): string[] {
  return comparison[category].map((difference) => difference.id);
}

describe("compareRevisionDocuments", () => {
  it("reports identical for equal documents", () => {
    const before = document(
      [
        { id: "n1", type: "router", position: { x: 0, y: 0 }, label: "Core" },
        {
          id: "n2",
          type: "shape",
          shape: "ellipse",
          position: { x: 4, y: 8 },
          label: "",
          colorToken: "accent",
        },
      ],
      [
        { id: "e1", source: "n1", target: "n2", label: "link" },
        { id: "e2", source: "n2", target: "n1", colorToken: "danger" },
      ],
    );
    const comparison = compareRevisionDocuments(before, before);
    expect(comparison.identical).toBe(true);
    expect(comparison.counts).toEqual({ added: 0, removed: 0, changed: 0 });
    expect(comparison).toEqual({
      added: [],
      removed: [],
      changed: [],
      counts: { added: 0, removed: 0, changed: 0 },
      identical: true,
    });
  });

  it("ignores document version differences", () => {
    const before = document(
      [{ id: "n1", type: "text", position: { x: 1, y: 2 }, label: "A" }],
      [],
      3,
    );
    const after = document(
      [{ id: "n1", type: "text", position: { x: 1, y: 2 }, label: "A" }],
      [],
      9,
    );
    expect(compareRevisionDocuments(before, after).identical).toBe(true);
  });

  it("ignores node and edge array reordering", () => {
    const nodes: DiagramNode[] = [
      { id: "n1", type: "router", position: { x: 0, y: 0 }, label: "One" },
      { id: "n2", type: "text", position: { x: 5, y: 5 }, label: "Two" },
      {
        id: "n3",
        type: "shape",
        shape: "ellipse",
        position: { x: 9, y: 9 },
        label: "Three",
      },
    ];
    const edges: DiagramEdge[] = [
      { id: "e1", source: "n1", target: "n2", label: "first" },
      { id: "e2", source: "n2", target: "n3" },
    ];
    const before = document(nodes, edges);
    const after = document(
      [nodes[2]!, nodes[0]!, nodes[1]!],
      [edges[1]!, edges[0]!],
    );
    const comparison = compareRevisionDocuments(before, after);
    expect(comparison.identical).toBe(true);
    expect(comparison.counts).toEqual({ added: 0, removed: 0, changed: 0 });
  });

  it("reports an added node with no field differences", () => {
    const after = document(
      [
        {
          id: "new-node",
          type: "server",
          position: { x: 0, y: 0 },
          label: "Added",
        },
      ],
      [],
    );
    const comparison = compareRevisionDocuments(emptyDocument, after);
    expect(comparison.identical).toBe(false);
    expect(comparison.added).toEqual([
      {
        kind: "node",
        id: "new-node",
        change: "added",
        name: "Added",
        fields: [],
      },
    ]);
    expect(comparison.removed).toEqual([]);
    expect(comparison.changed).toEqual([]);
    expect(comparison.counts).toEqual({ added: 1, removed: 0, changed: 0 });
  });

  it("reports a removed node named from the before document", () => {
    const before = document(
      [
        {
          id: "gone",
          type: "database",
          position: { x: 2, y: 3 },
          label: "Removed",
        },
      ],
      [],
    );
    const comparison = compareRevisionDocuments(before, emptyDocument);
    expect(comparison.removed).toEqual([
      {
        kind: "node",
        id: "gone",
        change: "removed",
        name: "Removed",
        fields: [],
      },
    ]);
    expect(comparison.added).toEqual([]);
    expect(comparison.counts).toEqual({ added: 0, removed: 1, changed: 0 });
  });

  it("reports a label-only node change in before -> after direction", () => {
    const before = document(
      [
        {
          id: "n1",
          type: "router",
          position: { x: 0, y: 0 },
          label: "Old name",
        },
      ],
      [],
    );
    const after = document(
      [
        {
          id: "n1",
          type: "router",
          position: { x: 0, y: 0 },
          label: "New name",
        },
      ],
      [],
    );
    const comparison = compareRevisionDocuments(before, after);
    expect(comparison.counts).toEqual({ added: 0, removed: 0, changed: 1 });
    expect(comparison.changed).toEqual([
      {
        kind: "node",
        id: "n1",
        change: "changed",
        name: "New name",
        fields: [
          {
            field: "label",
            label: "Label",
            before: "Old name",
            after: "New name",
          },
        ],
      },
    ]);
  });

  it("shows an emptied label as (empty)", () => {
    const before = document(
      [{ id: "n1", type: "text", position: { x: 0, y: 0 }, label: "Web" }],
      [],
    );
    const after = document(
      [{ id: "n1", type: "text", position: { x: 0, y: 0 }, label: "" }],
      [],
    );
    const comparison = compareRevisionDocuments(before, after);
    expect(comparison.changed[0]?.fields).toEqual([
      { field: "label", label: "Label", before: "Web", after: "(empty)" },
    ]);
    expect(comparison.changed[0]?.name).toBe("Unlabeled text");
  });

  it("reports a position change as coordinate strings only when x or y differs", () => {
    const base: DiagramNode = {
      id: "n1",
      type: "router",
      position: { x: 10, y: 20 },
      label: "Move",
    };
    const moved = document([{ ...base, position: { x: 10, y: -5 } }], []);
    const before = document([base], []);
    const comparison = compareRevisionDocuments(before, moved);
    expect(comparison.changed[0]?.fields).toEqual([
      {
        field: "position",
        label: "Position",
        before: "(10, 20)",
        after: "(10, -5)",
      },
    ]);

    // A label change with an identical position emits no Position field.
    const relabeled = document(
      [{ ...base, position: { x: 10, y: 20 }, label: "Renamed" }],
      [],
    );
    const second = compareRevisionDocuments(before, relabeled);
    expect(second.changed[0]?.fields.map((field) => field.field)).toEqual([
      "label",
    ]);
  });

  it("reports a type change with human-readable type names", () => {
    const before = document(
      [{ id: "n1", type: "router", position: { x: 0, y: 0 }, label: "N" }],
      [],
    );
    const after = document(
      [{ id: "n1", type: "switch", position: { x: 0, y: 0 }, label: "N" }],
      [],
    );
    const comparison = compareRevisionDocuments(before, after);
    expect(comparison.changed[0]?.fields).toEqual([
      { field: "type", label: "Type", before: "Router", after: "Switch" },
    ]);
    expect(comparison.changed[0]?.name).toBe("N");
  });

  it("emits Type plus Shape when shape -> router drops the variant", () => {
    // Documented behavior: a shape node without a variant normalizes to
    // rectangle, so shape -> router (no variant) reports both fields.
    const before = document(
      [
        {
          id: "n1",
          type: "shape",
          shape: "ellipse",
          position: { x: 0, y: 0 },
          label: "S",
        },
      ],
      [],
    );
    const after = document(
      [{ id: "n1", type: "router", position: { x: 0, y: 0 }, label: "S" }],
      [],
    );
    const comparison = compareRevisionDocuments(before, after);
    expect(comparison.changed[0]?.fields.map((field) => field.field)).toEqual([
      "type",
      "shape",
    ]);
    expect(comparison.changed[0]?.fields[1]).toEqual({
      field: "shape",
      label: "Shape",
      before: "Ellipse",
      after: "None",
    });
  });

  it("treats a shape node without a variant as rectangle", () => {
    const before = document(
      [
        {
          id: "n1",
          type: "shape",
          position: { x: 0, y: 0 },
          label: "S",
        },
      ],
      [],
    );
    const after = document(
      [
        {
          id: "n1",
          type: "shape",
          shape: "rectangle",
          position: { x: 0, y: 0 },
          label: "S",
        },
      ],
      [],
    );
    // Normalized both ways to rectangle: no Shape difference.
    expect(compareRevisionDocuments(before, after).identical).toBe(true);
  });

  it("reports shape changes with display names", () => {
    const before = document(
      [
        {
          id: "n1",
          type: "shape",
          shape: "ellipse",
          position: { x: 0, y: 0 },
          label: "S",
        },
      ],
      [],
    );
    const after = document(
      [
        {
          id: "n1",
          type: "shape",
          shape: "rectangle",
          position: { x: 0, y: 0 },
          label: "S",
        },
      ],
      [],
    );
    const comparison = compareRevisionDocuments(before, after);
    expect(comparison.changed[0]?.fields).toEqual([
      {
        field: "shape",
        label: "Shape",
        before: "Ellipse",
        after: "Rectangle",
      },
    ]);
  });

  it("maps known color tokens and shows unknown tokens verbatim", () => {
    const node = (colorToken?: string): DiagramNode => ({
      id: "n1",
      type: "router",
      position: { x: 0, y: 0 },
      label: "C",
      ...(colorToken === undefined ? {} : { colorToken }),
    });
    const cases: Array<
      [string | undefined, string | undefined, string, string]
    > = [
      [undefined, "accent", "Default", "Blue"],
      ["success", undefined, "Green", "Default"],
      ["warning", "danger", "Amber", "Red"],
      ["text-secondary", "success", "Slate", "Green"],
      ["legacy-blue", "legacy-green", "legacy-blue", "legacy-green"],
    ];
    for (const [beforeToken, afterToken, beforeLabel, afterLabel] of cases) {
      const comparison = compareRevisionDocuments(
        document([node(beforeToken)], []),
        document([node(afterToken)], []),
      );
      expect(
        comparison.changed[0]?.fields,
        `${beforeToken} -> ${afterToken}`,
      ).toEqual([
        {
          field: "color",
          label: "Color",
          before: beforeLabel,
          after: afterLabel,
        },
      ]);
    }

    // The same unknown token on both sides produces no difference.
    const same = compareRevisionDocuments(
      document([node("legacy-blue")], []),
      document([node("legacy-blue")], []),
    );
    expect(same.identical).toBe(true);
  });

  it("emits changed node fields in the fixed type/label/position/shape/color order", () => {
    const before = document(
      [
        {
          id: "n1",
          type: "shape",
          shape: "ellipse",
          position: { x: 0, y: 0 },
          label: "A",
          colorToken: "accent",
        },
      ],
      [],
    );
    const after = document(
      [
        {
          id: "n1",
          type: "server",
          position: { x: 3, y: 4 },
          label: "B",
          colorToken: "danger",
        },
      ],
      [],
    );
    const comparison = compareRevisionDocuments(before, after);
    expect(comparison.changed[0]?.fields.map((field) => field.field)).toEqual([
      "type",
      "label",
      "position",
      "shape",
      "color",
    ]);
  });

  it("reports endpoint changes with human-readable node labels from each side", () => {
    const before = document(
      [
        {
          id: "router-a",
          type: "router",
          position: { x: 0, y: 0 },
          label: "Core router",
        },
        { id: "switch-b", type: "switch", position: { x: 1, y: 1 }, label: "" },
      ],
      [{ id: "e1", source: "router-a", target: "switch-b" }],
    );
    const after = document(
      [
        {
          id: "router-a",
          type: "router",
          position: { x: 0, y: 0 },
          label: "Core router",
        },
        { id: "switch-b", type: "switch", position: { x: 1, y: 1 }, label: "" },
        {
          id: "server-c",
          type: "server",
          position: { x: 2, y: 2 },
          label: "C",
        },
      ],
      [{ id: "e1", source: "server-c", target: "switch-b" }],
    );
    const comparison = compareRevisionDocuments(before, after);
    expect(comparison.changed[0]?.fields).toEqual([
      {
        field: "source",
        label: "Source",
        before: "Core router (router-a)",
        after: "C (server-c)",
      },
    ]);
    expect(comparison.changed[0]?.name).toBe("Unlabeled connection");
  });

  it("shows Unlabeled (id) for an empty endpoint label and the bare id when the node is missing", () => {
    const before = document(
      [
        { id: "a", type: "text", position: { x: 0, y: 0 }, label: "" },
        { id: "b", type: "text", position: { x: 1, y: 1 }, label: "B" },
      ],
      [{ id: "e1", source: "a", target: "b" }],
    );
    // Target renamed to a node id that does not exist in this revision: the
    // display falls back to the raw id (documents normally forbid this).
    const after = document(
      [
        { id: "a", type: "text", position: { x: 0, y: 0 }, label: "" },
        { id: "b", type: "text", position: { x: 1, y: 1 }, label: "B" },
      ],
      [{ id: "e1", source: "a", target: "ghost" }],
    );
    const comparison = compareRevisionDocuments(before, after);
    expect(comparison.changed[0]?.fields).toEqual([
      {
        field: "target",
        label: "Target",
        before: "B (b)",
        after: "ghost",
      },
    ]);

    const emptyLabel = compareRevisionDocuments(
      document(
        [{ id: "a", type: "text", position: { x: 0, y: 0 }, label: "" }],
        [{ id: "e1", source: "ghost", target: "a" }],
      ),
      document(
        [{ id: "a", type: "text", position: { x: 0, y: 0 }, label: "" }],
        [{ id: "e1", source: "a", target: "a" }],
      ),
    );
    expect(emptyLabel.changed[0]?.fields).toEqual([
      {
        field: "source",
        label: "Source",
        before: "ghost",
        after: "(empty) (a)",
      },
    ]);
  });

  it('reports a label-only edge change and treats undefined and "" as equal', () => {
    const nodes: DiagramNode[] = [
      { id: "a", type: "text", position: { x: 0, y: 0 }, label: "A" },
      { id: "b", type: "text", position: { x: 1, y: 1 }, label: "B" },
    ];
    const before = document(nodes, [{ id: "e1", source: "a", target: "b" }]);
    const emptyString = document(nodes, [
      { id: "e1", source: "a", target: "b", label: "" },
    ]);
    const labelled = document(nodes, [
      { id: "e1", source: "a", target: "b", label: "uplink" },
    ]);

    expect(compareRevisionDocuments(before, emptyString).identical).toBe(true);
    expect(compareRevisionDocuments(emptyString, before).identical).toBe(true);

    const comparison = compareRevisionDocuments(emptyString, labelled);
    expect(comparison.changed).toEqual([
      {
        kind: "edge",
        id: "e1",
        change: "changed",
        name: "uplink",
        fields: [
          {
            field: "label",
            label: "Label",
            before: "(empty)",
            after: "uplink",
          },
        ],
      },
    ]);
  });

  it("reports edge color changes like node color changes", () => {
    const nodes: DiagramNode[] = [
      { id: "a", type: "text", position: { x: 0, y: 0 }, label: "A" },
      { id: "b", type: "text", position: { x: 1, y: 1 }, label: "B" },
    ];
    const before = document(nodes, [
      { id: "e1", source: "a", target: "b", colorToken: "text-secondary" },
    ]);
    const after = document(nodes, [
      { id: "e1", source: "a", target: "b", colorToken: "warning" },
    ]);
    const comparison = compareRevisionDocuments(before, after);
    expect(comparison.changed[0]?.fields).toEqual([
      {
        field: "color",
        label: "Color",
        before: "Slate",
        after: "Amber",
      },
    ]);
  });

  it("emits changed edge fields in the fixed source/target/label/color order", () => {
    const nodes: DiagramNode[] = [
      { id: "a", type: "text", position: { x: 0, y: 0 }, label: "A" },
      { id: "b", type: "text", position: { x: 1, y: 1 }, label: "B" },
      { id: "c", type: "text", position: { x: 2, y: 2 }, label: "C" },
    ];
    const before = document(nodes, [
      { id: "e1", source: "a", target: "b", label: "x", colorToken: "accent" },
    ]);
    const after = document(nodes, [
      { id: "e1", source: "b", target: "c", label: "y" },
    ]);
    const comparison = compareRevisionDocuments(before, after);
    expect(comparison.changed[0]?.fields.map((field) => field.field)).toEqual([
      "source",
      "target",
      "label",
      "color",
    ]);
  });

  it("reports added and removed edges with no field differences", () => {
    const before = document(
      [
        { id: "a", type: "text", position: { x: 0, y: 0 }, label: "A" },
        { id: "b", type: "text", position: { x: 1, y: 1 }, label: "" },
      ],
      [{ id: "gone", source: "a", target: "b", label: "old link" }],
    );
    const after = document(
      [
        { id: "a", type: "text", position: { x: 0, y: 0 }, label: "A" },
        { id: "b", type: "text", position: { x: 1, y: 1 }, label: "" },
      ],
      [{ id: "fresh", source: "a", target: "b" }],
    );
    const comparison = compareRevisionDocuments(before, after);
    expect(comparison.removed).toEqual([
      {
        kind: "edge",
        id: "gone",
        change: "removed",
        name: "old link",
        fields: [],
      },
    ]);
    expect(comparison.added).toEqual([
      {
        kind: "edge",
        id: "fresh",
        change: "added",
        name: "Unlabeled connection",
        fields: [],
      },
    ]);
    expect(comparison.counts).toEqual({ added: 1, removed: 1, changed: 0 });
    expect(comparison.identical).toBe(false);
  });

  it("swaps added/removed and before/after values when direction reverses", () => {
    const before = document(
      [
        { id: "keep", type: "text", position: { x: 0, y: 0 }, label: "Same" },
        {
          id: "vanish",
          type: "text",
          position: { x: 0, y: 0 },
          label: "Vanish",
        },
        {
          id: "rename",
          type: "text",
          position: { x: 0, y: 0 },
          label: "Before",
        },
      ],
      [],
    );
    const after = document(
      [
        { id: "keep", type: "text", position: { x: 0, y: 0 }, label: "Same" },
        {
          id: "appear",
          type: "text",
          position: { x: 0, y: 0 },
          label: "Appear",
        },
        {
          id: "rename",
          type: "text",
          position: { x: 0, y: 0 },
          label: "After",
        },
      ],
      [],
    );

    const forward = compareRevisionDocuments(before, after);
    const reversed = compareRevisionDocuments(after, before);

    expect(ids(forward, "added")).toEqual(["appear"]);
    expect(ids(forward, "removed")).toEqual(["vanish"]);
    expect(ids(reversed, "added")).toEqual(["vanish"]);
    expect(ids(reversed, "removed")).toEqual(["appear"]);

    const forwardRename = forward.changed.find(
      (difference) => difference.id === "rename",
    );
    const reversedRename = reversed.changed.find(
      (difference) => difference.id === "rename",
    );
    expect(forwardRename?.fields[0]).toEqual({
      field: "label",
      label: "Label",
      before: "Before",
      after: "After",
    });
    expect(reversedRename?.fields[0]).toEqual({
      field: "label",
      label: "Label",
      before: "After",
      after: "Before",
    });
    // A changed element keeps the same identity in both directions.
    expect(reversedRename?.name).toBe("Before");
  });

  it("orders every list nodes-first then ascending id by code unit, regardless of input order", () => {
    // Code-unit order puts "n1" < "n10" < "n2" and "e10" < "e2".
    const before = document(
      [
        { id: "n2", type: "text", position: { x: 0, y: 0 }, label: "N2" },
        { id: "n1", type: "text", position: { x: 0, y: 0 }, label: "N1" },
        { id: "n10", type: "text", position: { x: 0, y: 0 }, label: "N10" },
        { id: "n-del-2", type: "text", position: { x: 0, y: 0 }, label: "D2" },
        { id: "n-del-1", type: "text", position: { x: 0, y: 0 }, label: "D1" },
        { id: "n-chg-b", type: "text", position: { x: 0, y: 0 }, label: "CB" },
        { id: "n-chg-a", type: "text", position: { x: 0, y: 0 }, label: "CA" },
      ],
      [
        { id: "e2", source: "n1", target: "n2" },
        { id: "e10", source: "n1", target: "n2" },
        { id: "e-del-b", source: "n1", target: "n2" },
        { id: "e-del-a", source: "n1", target: "n2" },
        { id: "e-chg-b", source: "n1", target: "n2" },
        { id: "e-chg-a", source: "n1", target: "n2" },
      ],
    );
    const after = document(
      [
        { id: "n10", type: "text", position: { x: 0, y: 0 }, label: "N10" },
        { id: "n2", type: "text", position: { x: 0, y: 0 }, label: "N2" },
        { id: "n-chg-a", type: "text", position: { x: 0, y: 0 }, label: "CA2" },
        { id: "n-chg-b", type: "text", position: { x: 0, y: 0 }, label: "CB2" },
        { id: "n1", type: "text", position: { x: 0, y: 0 }, label: "N1" },
        { id: "n-add-2", type: "text", position: { x: 0, y: 0 }, label: "A2" },
        { id: "n-add-1", type: "text", position: { x: 0, y: 0 }, label: "A1" },
      ],
      [
        { id: "e10", source: "n1", target: "n2", label: "moved" },
        { id: "e2", source: "n1", target: "n2", colorToken: "accent" },
        { id: "e-chg-a", source: "n1", target: "n2", colorToken: "accent" },
        { id: "e-chg-b", source: "n1", target: "n2", colorToken: "accent" },
        { id: "e-add-2", source: "n1", target: "n2" },
        { id: "e-add-1", source: "n1", target: "n2" },
      ],
    );

    const comparison = compareRevisionDocuments(before, after);
    expect(ids(comparison, "added")).toEqual([
      "n-add-1",
      "n-add-2",
      "e-add-1",
      "e-add-2",
    ]);
    expect(ids(comparison, "removed")).toEqual([
      "n-del-1",
      "n-del-2",
      "e-del-a",
      "e-del-b",
    ]);
    // Code-unit order: "e-chg-a" < "e-chg-b" < "e10" < "e2" because "-"
    // (0x2D) sorts before digits.
    expect(ids(comparison, "changed")).toEqual([
      "n-chg-a",
      "n-chg-b",
      "e-chg-a",
      "e-chg-b",
      "e10",
      "e2",
    ]);
  });

  it("names unlabeled rows consistently", () => {
    const before = document(
      [
        { id: "r", type: "router", position: { x: 0, y: 0 }, label: "" },
        {
          id: "s",
          type: "shape",
          shape: "ellipse",
          position: { x: 0, y: 0 },
          label: "",
        },
        { id: "api", type: "api-service", position: { x: 0, y: 0 }, label: "" },
        { id: "weird", type: "firewall", position: { x: 0, y: 0 }, label: "" },
      ],
      [{ id: "e1", source: "r", target: "s", label: "" }],
    );
    const comparison = compareRevisionDocuments(before, emptyDocument);
    const names = comparison.removed.map((difference) => difference.name);
    expect(names).toContain("Unlabeled router");
    expect(names).toContain("Unlabeled shape");
    expect(names).toContain("Unlabeled api service");
    expect(names).toContain("Unlabeled firewall");
    expect(names).toContain("Unlabeled connection");
    // The removed edge row is the only edge entry.
    const edgeRow = comparison.removed.find(
      (difference) => difference.kind === "edge",
    );
    expect(edgeRow?.name).toBe("Unlabeled connection");
  });

  it("reports added Client and Load balancer nodes with their real type names", () => {
    const after = document(
      [
        { id: "c", type: "client", position: { x: 0, y: 0 }, label: "" },
        {
          id: "lb",
          type: "load-balancer",
          position: { x: 1, y: 1 },
          label: "",
        },
        {
          id: "named",
          type: "load-balancer",
          position: { x: 2, y: 2 },
          label: "Primary balancer",
        },
      ],
      [],
    );
    const comparison = compareRevisionDocuments(emptyDocument, after);
    expect(comparison.added.map((difference) => difference.name)).toEqual([
      "Unlabeled client",
      "Unlabeled load balancer",
      "Primary balancer",
    ]);
    expect(
      comparison.added.every(
        (difference) => !difference.name.includes("Unknown"),
      ),
    ).toBe(true);

    const server = document(
      [{ id: "n", type: "server", position: { x: 0, y: 0 }, label: "LB" }],
      [],
    );
    const balancer = document(
      [
        {
          id: "n",
          type: "load-balancer",
          position: { x: 0, y: 0 },
          label: "LB",
        },
      ],
      [],
    );
    const client = document(
      [{ id: "n", type: "client", position: { x: 0, y: 0 }, label: "LB" }],
      [],
    );
    expect(
      compareRevisionDocuments(server, balancer).changed[0]?.fields,
    ).toEqual([
      {
        field: "type",
        label: "Type",
        before: "Server",
        after: "Load balancer",
      },
    ]);
    expect(
      compareRevisionDocuments(balancer, client).changed[0]?.fields,
    ).toEqual([
      {
        field: "type",
        label: "Type",
        before: "Load balancer",
        after: "Client",
      },
    ]);
  });

  it("reports an added and a changed Component with its real type name", () => {
    const after = document(
      [
        { id: "c", type: "component", position: { x: 0, y: 0 }, label: "" },
        {
          id: "named",
          type: "component",
          position: { x: 2, y: 2 },
          label: "Checkout service",
        },
      ],
      [],
    );
    const comparison = compareRevisionDocuments(emptyDocument, after);
    expect(comparison.added.map((difference) => difference.name)).toEqual([
      "Unlabeled component",
      "Checkout service",
    ]);
    expect(
      comparison.added.every(
        (difference) => !difference.name.includes("Unknown"),
      ),
    ).toBe(true);

    // A renamed/resized Component is a changed Component, never an Unknown node.
    const before = document(
      [
        {
          id: "c",
          type: "component",
          position: { x: 0, y: 0 },
          label: "Component",
          size: { width: 176, height: 72 },
        },
      ],
      [],
    );
    const renamed = document(
      [
        {
          id: "c",
          type: "component",
          position: { x: 0, y: 0 },
          label: "Checkout UI",
          size: { width: 240, height: 96 },
        },
      ],
      [],
    );
    const changed = compareRevisionDocuments(before, renamed);
    expect(changed.changed[0]?.name).toBe("Checkout UI");
    expect(changed.changed[0]?.fields).toEqual([
      {
        field: "label",
        label: "Label",
        before: "Component",
        after: "Checkout UI",
      },
      {
        field: "size",
        label: "Size",
        before: "176 × 72",
        after: "240 × 96",
      },
    ]);

    const server = document(
      [{ id: "n", type: "server", position: { x: 0, y: 0 }, label: "S" }],
      [],
    );
    const component = document(
      [{ id: "n", type: "component", position: { x: 0, y: 0 }, label: "S" }],
      [],
    );
    expect(
      compareRevisionDocuments(server, component).changed[0]?.fields,
    ).toEqual([
      {
        field: "type",
        label: "Type",
        before: "Server",
        after: "Component",
      },
    ]);
    expect(
      compareRevisionDocuments(component, server).changed[0]?.fields,
    ).toEqual([
      {
        field: "type",
        label: "Type",
        before: "Component",
        after: "Server",
      },
    ]);
  });

  it("reports added and changed Queue and Worker nodes with their real type names", () => {
    const after = document(
      [
        { id: "q", type: "queue", position: { x: 0, y: 0 }, label: "" },
        {
          id: "w",
          type: "worker",
          position: { x: 1, y: 1 },
          label: "",
        },
        {
          id: "named",
          type: "worker",
          position: { x: 2, y: 2 },
          label: "Order processor",
        },
      ],
      [],
    );
    const comparison = compareRevisionDocuments(emptyDocument, after);
    expect(comparison.added.map((difference) => difference.name)).toEqual([
      "Order processor",
      "Unlabeled queue",
      "Unlabeled worker",
    ]);
    expect(
      comparison.added.every(
        (difference) => !difference.name.includes("Unknown"),
      ),
    ).toBe(true);

    const server = document(
      [{ id: "n", type: "server", position: { x: 0, y: 0 }, label: "Jobs" }],
      [],
    );
    const queue = document(
      [{ id: "n", type: "queue", position: { x: 0, y: 0 }, label: "Jobs" }],
      [],
    );
    const worker = document(
      [{ id: "n", type: "worker", position: { x: 0, y: 0 }, label: "Jobs" }],
      [],
    );
    expect(compareRevisionDocuments(server, queue).changed[0]?.fields).toEqual([
      {
        field: "type",
        label: "Type",
        before: "Server",
        after: "Queue",
      },
    ]);
    expect(compareRevisionDocuments(queue, worker).changed[0]?.fields).toEqual([
      {
        field: "type",
        label: "Type",
        before: "Queue",
        after: "Worker",
      },
    ]);
  });

  it("falls back to the raw type value for an unsupported node type", () => {
    // Only reachable through a hand-crafted document; validation rejects it.
    const weird = {
      id: "w",
      type: "hologram",
      position: { x: 0, y: 0 },
      label: "",
    } as unknown as DiagramNode;
    const comparison = compareRevisionDocuments(
      document([weird], []),
      emptyDocument,
    );
    expect(comparison.removed[0]?.name).toBe("Unlabeled hologram");
  });

  it("ignores extra UI-only properties on nodes and edges", () => {
    // React Flow UI state that never belongs in a persisted document; the
    // intersection types model it without an unsafe cast.
    type UiNode = DiagramNode & {
      selected?: boolean;
      dimensions?: { width: number; height: number };
      dragging?: boolean;
    };
    type UiEdge = DiagramEdge & {
      labelShowBg?: boolean;
      selected?: boolean;
      style?: { stroke: string };
    };
    const beforeNodes: UiNode[] = [
      {
        id: "n1",
        type: "router",
        position: { x: 0, y: 0 },
        label: "UI",
        selected: true,
        dimensions: { width: 160, height: 56 },
      },
    ];
    const beforeEdges: UiEdge[] = [
      {
        id: "e1",
        source: "n1",
        target: "n1",
        label: "x",
        labelShowBg: true,
        style: { stroke: "red" },
      },
    ];
    const before = document(beforeNodes, beforeEdges, 2);
    const afterNodes: UiNode[] = [
      {
        ...beforeNodes[0]!,
        dimensions: { width: 320, height: 112 },
        dragging: false,
      },
    ];
    const afterEdges: UiEdge[] = [
      {
        ...beforeEdges[0]!,
        labelShowBg: false,
        selected: false,
      },
    ];
    const after = document(afterNodes, afterEdges, 7);
    expect(compareRevisionDocuments(before, after).identical).toBe(true);
  });

  it("never mutates its inputs", () => {
    const before = document(
      [
        { id: "n1", type: "router", position: { x: 0, y: 0 }, label: "One" },
        { id: "n2", type: "text", position: { x: 1, y: 1 }, label: "" },
      ],
      [{ id: "e1", source: "n1", target: "n2" }],
    );
    const after = document(
      [
        {
          id: "n1",
          type: "shape",
          shape: "ellipse",
          position: { x: 5, y: 5 },
          label: "Two",
        },
      ],
      [
        {
          id: "e1",
          source: "n2",
          target: "n1",
          label: "new",
          colorToken: "danger",
        },
      ],
    );
    const beforeCopy = structuredClone(before);
    const afterCopy = structuredClone(after);

    compareRevisionDocuments(before, after);

    expect(before).toEqual(beforeCopy);
    expect(after).toEqual(afterCopy);
  });
  it("reports node size changes and treats an absent legacy size as the default box", () => {
    const legacy = document(
      [{ id: "n1", type: "router", position: { x: 0, y: 0 }, label: "N" }],
      [],
    );
    const explicitDefault = document(
      [
        {
          id: "n1",
          type: "router",
          position: { x: 0, y: 0 },
          label: "N",
          size: { width: 160, height: 56 },
        },
      ],
      [],
    );
    expect(compareRevisionDocuments(legacy, explicitDefault).identical).toBe(
      true,
    );

    const resized = document(
      [
        {
          id: "n1",
          type: "router",
          position: { x: 0, y: 0 },
          label: "N",
          size: { width: 220, height: 90 },
        },
      ],
      [],
    );
    expect(
      compareRevisionDocuments(legacy, resized).changed[0]?.fields,
    ).toEqual([
      {
        field: "size",
        label: "Size",
        before: "160 × 56",
        after: "220 × 90",
      },
    ]);

    const before = document(
      [
        {
          id: "n1",
          type: "shape",
          shape: "ellipse",
          position: { x: 0, y: 0 },
          label: "A",
          colorToken: "accent",
        },
      ],
      [],
    );
    const after = document(
      [
        {
          id: "n1",
          type: "server",
          position: { x: 3, y: 4 },
          label: "B",
          colorToken: "danger",
          size: { width: 200, height: 80 },
        },
      ],
      [],
    );
    expect(
      compareRevisionDocuments(before, after).changed[0]?.fields.map(
        (field) => field.field,
      ),
    ).toEqual(["type", "label", "position", "size", "shape", "color"]);
  });
});

describe("revisionComparison result shape", () => {
  it("exposes counts that match the list lengths and an identical flag", () => {
    const before = document(
      [{ id: "n1", type: "text", position: { x: 0, y: 0 }, label: "A" }],
      [],
    );
    const after = document(
      [
        { id: "n1", type: "text", position: { x: 0, y: 0 }, label: "B" },
        { id: "n2", type: "text", position: { x: 0, y: 0 }, label: "C" },
      ],
      [],
    );
    const comparison: RevisionComparison = compareRevisionDocuments(
      before,
      after,
    );
    expect(comparison.counts).toEqual({
      added: comparison.added.length,
      removed: comparison.removed.length,
      changed: comparison.changed.length,
    });
    expect(comparison.counts).toEqual({ added: 1, removed: 0, changed: 1 });
    expect(comparison.identical).toBe(false);

    const differences: RevisionElementDifference[] = [
      ...comparison.added,
      ...comparison.removed,
      ...comparison.changed,
    ];
    for (const difference of differences) {
      expect(["node", "edge"]).toContain(difference.kind);
      expect(difference.change).toMatch(/^(added|removed|changed)$/);
      if (difference.change === "changed") {
        expect(difference.fields.length).toBeGreaterThan(0);
      } else {
        expect(difference.fields).toEqual([]);
      }
      for (const field of difference.fields satisfies RevisionFieldDifference[]) {
        expect(typeof field.field).toBe("string");
        expect(typeof field.label).toBe("string");
        expect(typeof field.before).toBe("string");
        expect(typeof field.after).toBe("string");
      }
    }
  });
});
