import type { DiagramEdgeArrowhead } from "@parley/shared";

/** Bounded endpoint arrowhead settings shared by Properties and comparison. */
export const edgeArrowheadValues: readonly DiagramEdgeArrowhead[] = [
  "none",
  "arrow",
];

export const edgeArrowheadNames: Readonly<
  Record<DiagramEdgeArrowhead, string>
> = {
  none: "None",
  arrow: "Arrow",
};

export function isEdgeArrowhead(value: unknown): value is DiagramEdgeArrowhead {
  return value === "none" || value === "arrow";
}

export function edgeArrowheadLabel(
  value: DiagramEdgeArrowhead | undefined,
): string {
  return edgeArrowheadNames[value ?? "none"];
}
