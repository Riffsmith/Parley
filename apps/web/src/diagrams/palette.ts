import { stencils, type Stencil } from "./stencils.ts";

export type StencilKey = keyof typeof stencils;

export type PaletteGroup = {
  id: string;
  name: string;
  stencilKeys: readonly StencilKey[];
  defaultOpen: boolean;
  /** Optional short label shown inside the open panel before its buttons. */
  sectionLabel?: string;
};

// Palette groups are UI metadata only. To add a later approved group, add its
// stencils to ./stencils.ts and append one entry here; do not add an empty or
// disabled group.
export const paletteGroups = [
  {
    id: "network",
    name: "Network",
    stencilKeys: ["router", "switch", "firewall", "client", "load-balancer"],
    defaultOpen: false,
  },
  {
    id: "services-data",
    name: "Services & data",
    stencilKeys: ["server", "api-service", "database"],
    defaultOpen: false,
  },
  {
    id: "shapes-text",
    name: "Shapes & text",
    stencilKeys: ["rectangle", "ellipse", "text"],
    defaultOpen: true,
  },
  {
    id: "uml",
    name: "UML",
    stencilKeys: ["component"],
    defaultOpen: false,
    sectionLabel: "Component diagrams",
  },
] as const satisfies readonly PaletteGroup[];

export type PaletteGroupId = (typeof paletteGroups)[number]["id"];
export type PaletteOpenState = Record<PaletteGroupId, boolean>;

export function createPaletteOpenState(): PaletteOpenState {
  return Object.fromEntries(
    paletteGroups.map((group) => [group.id, group.defaultOpen]),
  ) as PaletteOpenState;
}

export function togglePaletteGroup(
  state: PaletteOpenState,
  groupId: PaletteGroupId,
): PaletteOpenState {
  return { ...state, [groupId]: !state[groupId] };
}

export function paletteGroupStencils(group: PaletteGroup): Stencil[] {
  return group.stencilKeys.map((key) => stencils[key]);
}

export function paletteGroupSectionLabel(group: PaletteGroup): string | null {
  return group.sectionLabel ?? null;
}
