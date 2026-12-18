import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
  createPaletteOpenState,
  paletteGroupSectionLabel,
  paletteGroups,
  paletteGroupStencils,
  togglePaletteGroup,
} from "./palette.ts";
import { stencils } from "./stencils.ts";

const paletteSource = readFileSync(
  fileURLToPath(new URL("./palette.ts", import.meta.url)),
  "utf8",
);
const componentSource = readFileSync(
  fileURLToPath(new URL("./StencilPalette.tsx", import.meta.url)),
  "utf8",
);
const pageSource = readFileSync(
  fileURLToPath(new URL("../pages/DiagramEditorPage.tsx", import.meta.url)),
  "utf8",
);

describe("palette metadata", () => {
  test("places all twelve stencils exactly once in the required groups", () => {
    expect(
      paletteGroups.map((group) => ({
        name: group.name,
        keys: group.stencilKeys,
      })),
    ).toEqual([
      {
        name: "Network",
        keys: ["router", "switch", "firewall", "client", "load-balancer"],
      },
      {
        name: "Services & data",
        keys: ["server", "api-service", "database"],
      },
      { name: "Shapes & text", keys: ["rectangle", "ellipse", "text"] },
      { name: "UML", keys: ["component"] },
    ]);

    const listedKeys = paletteGroups.flatMap((group) => group.stencilKeys);
    expect(listedKeys).toHaveLength(12);
    expect(new Set(listedKeys).size).toBe(12);
    expect(new Set(listedKeys)).toEqual(new Set(Object.keys(stencils)));

    for (const group of paletteGroups) {
      expect(
        paletteGroupStencils(group).map((stencil) => stencil.name),
      ).toEqual(group.stencilKeys.map((key) => stencils[key].name));
      for (const key of group.stencilKeys) {
        expect(stencils[key].name).toBe(stencils[key].defaultLabel);
      }
    }
  });

  test("appends Client and Load balancer after the existing Network entries", () => {
    const network = paletteGroups.find((group) => group.id === "network");
    expect(network).toBeDefined();
    expect(
      paletteGroupStencils(network!).map((stencil) => stencil.name),
    ).toEqual(["Router", "Switch", "Firewall", "Client", "Load balancer"]);
    expect(
      paletteGroupStencils(network!).map((stencil) => stencil.type),
    ).toEqual(["router", "switch", "firewall", "client", "load-balancer"]);
  });

  test("adds a collapsed UML group after the existing groups with one Component stencil", () => {
    const uml = paletteGroups.find((group) => group.id === "uml");
    expect(uml).toBeDefined();
    expect(uml!.name).toBe("UML");
    expect(uml!.defaultOpen).toBe(false);
    // The UML group is last: after the existing palette groups.
    expect(paletteGroups[paletteGroups.length - 1]!.id).toBe("uml");
    // One genuine insertion button; no extra dropdown family, no empty Class
    // or Sequence entries, no placeholder diagram types.
    expect(uml!.stencilKeys).toEqual(["component"]);
    expect(paletteGroupStencils(uml!).map((stencil) => stencil.name)).toEqual([
      "Component",
    ]);
    expect(paletteGroupStencils(uml!).map((stencil) => stencil.type)).toEqual([
      "component",
    ]);
    expect(paletteGroupSectionLabel(uml!)).toBe("Component diagrams");
    // Groups without a section label render none.
    expect(paletteGroupSectionLabel(paletteGroups[0]!)).toBeNull();
    const allNames = paletteGroupStencils(uml!).map((stencil) => stencil.name);
    expect(allNames).not.toContain("Class");
    expect(allNames).not.toContain("Sequence");
  });

  test("opens only Shapes & text by default", () => {
    expect(createPaletteOpenState()).toEqual({
      network: false,
      "services-data": false,
      "shapes-text": true,
      uml: false,
    });
    expect(
      paletteGroups.filter((group) => group.defaultOpen).map((g) => g.id),
    ).toEqual(["shapes-text"]);
  });

  test("toggles one group without closing others or mutating prior state", () => {
    const initial = createPaletteOpenState();
    const networkOpen = togglePaletteGroup(initial, "network");
    expect(initial).toEqual({
      network: false,
      "services-data": false,
      "shapes-text": true,
      uml: false,
    });
    expect(networkOpen).toEqual({
      network: true,
      "services-data": false,
      "shapes-text": true,
      uml: false,
    });

    const servicesAlsoOpen = togglePaletteGroup(networkOpen, "services-data");
    expect(servicesAlsoOpen).toEqual({
      network: true,
      "services-data": true,
      "shapes-text": true,
      uml: false,
    });

    const shapesClosed = togglePaletteGroup(servicesAlsoOpen, "shapes-text");
    expect(shapesClosed).toEqual({
      network: true,
      "services-data": true,
      "shapes-text": false,
      uml: false,
    });
    expect(togglePaletteGroup(shapesClosed, "shapes-text")).toEqual(
      servicesAlsoOpen,
    );

    // Opening UML leaves every other group exactly as it was.
    const umlOpen = togglePaletteGroup(shapesClosed, "uml");
    expect(umlOpen).toEqual({
      network: true,
      "services-data": true,
      "shapes-text": false,
      uml: true,
    });
    expect(shapesClosed).toEqual({
      network: true,
      "services-data": true,
      "shapes-text": false,
      uml: false,
    });
    expect(togglePaletteGroup(umlOpen, "uml")).toEqual(shapesClosed);
  });
});

describe("palette disclosure wiring", () => {
  test("uses native buttons with aria-expanded and hidden collapsed panels", () => {
    expect(componentSource).toContain("aria-expanded={open}");
    expect(componentSource).toContain("aria-controls={panelId}");
    expect(componentSource).toContain("hidden={!open}");
    expect(componentSource).toContain('type="button"');
    expect(componentSource).toContain("togglePaletteGroup(current, group.id)");
    expect(componentSource).toContain("onClick={() => onAdd(stencil)}");
    expect(componentSource).toContain("aria-label={`Add ${stencil.name}`}");
    expect(componentSource).toContain("disabled={addDisabled}");
    // The disclosure button only toggles local UI state and never adds a node.
    const disclosureStart = componentSource.indexOf("aria-expanded={open}");
    expect(disclosureStart).toBeGreaterThan(-1);
    const disclosureEnd = componentSource.indexOf("</button>", disclosureStart);
    const disclosureButton = componentSource.slice(
      disclosureStart,
      disclosureEnd,
    );
    expect(disclosureButton).toContain("aria-controls={panelId}");
    expect(disclosureButton).toContain("setOpenGroups");
    expect(disclosureButton).not.toContain("onAdd");
    expect(componentSource).not.toMatch(/tabIndex/);
  });

  test("renders the UML section label without extra tab stops or graph access", () => {
    expect(componentSource).toContain("paletteGroupSectionLabel(group)");
    // The section label is a plain paragraph: no tab stop, no button, no
    // insertion call, and it cannot mutate the graph.
    const labelStart = componentSource.indexOf("paletteGroupSectionLabel");
    expect(labelStart).toBeGreaterThan(-1);
    expect(componentSource).not.toMatch(/tabIndex/);
    expect(componentSource).toContain(
      '<p className="w-full whitespace-nowrap text-helper text-text-secondary">',
    );
    // No placeholder diagram families are rendered anywhere in the palette.
    expect(componentSource).not.toContain("Class");
    expect(componentSource).not.toContain("Sequence");
  });

  test("keeps palette state and toggling outside the graph write path", () => {
    for (const source of [paletteSource, componentSource]) {
      expect(source).not.toContain("LiveDiagramEditor");
      expect(source).not.toContain("enqueue");
      expect(source).not.toContain("fetch(");
      expect(source).not.toContain("node.create");
      expect(source).not.toContain("controllerRef");
    }
    expect(componentSource).toContain(
      'import type { Stencil } from "./stencils.ts";',
    );
    expect(componentSource).toContain("./palette.ts");
  });

  test("keeps the existing insertion handler and permission/limit disable wiring", () => {
    expect(pageSource).toContain("<StencilPalette");
    expect(pageSource).toContain("onAdd={handleAddStencil}");
    expect(pageSource).toMatch(
      /addDisabled=\{\s*editingLocked \|\| !flow\?\.viewportInitialized \|\| atNodeLimit\s*\}/,
    );
    expect(pageSource).toContain("function handleAddStencil(stencil: Stencil)");
    expect(pageSource).toContain(
      "controllerRef.current.enqueue(nodeCreateIntent(node))",
    );
    expect(pageSource).toContain(
      "stencilLimitReached(liveDocument?.nodes.length ?? 0)",
    );
    expect(pageSource).toContain("stencilPlacement(");
    expect(pageSource).not.toContain("Object.values(stencils).map");
  });
});
