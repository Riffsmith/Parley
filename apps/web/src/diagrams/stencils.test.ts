import { describe, expect, test } from "vitest";
import { diagramLimits } from "@parley/shared";
import { documentValidationMessage, toDocument, toFlow } from "./document.ts";
import {
  appendStencil,
  stencilLimitReached,
  stencilNodeMinHeight,
  stencilNodeWidth,
  stencilPlacement,
  stencils,
} from "./stencils.ts";

const position = { x: -215.5, y: 184 };

describe("stencil creation", () => {
  test.each([
    ["router", "router", "Router", undefined],
    ["switch", "switch", "Switch", undefined],
    ["firewall", "firewall", "Firewall", undefined],
    ["client", "client", "Client", undefined],
    ["load-balancer", "load-balancer", "Load balancer", undefined],
    ["server", "server", "Server", undefined],
    ["database", "database", "Database", undefined],
    ["api-service", "api-service", "API service", undefined],
    ["queue", "queue", "Queue", undefined],
    ["worker", "worker", "Worker", undefined],
    ["component", "component", "Component", undefined],
    ["rectangle", "shape", "", "rectangle"],
    ["ellipse", "shape", "", "ellipse"],
    ["diamond", "shape", "", "diamond"],
    ["parallelogram", "shape", "", "parallelogram"],
    ["text", "text", "Text", undefined],
  ] as const)(
    "persists and reloads %s with its defaults",
    (key, type, label, shape) => {
      const old = toFlow({
        schemaVersion: 1,
        version: 7,
        nodes: [
          {
            id: "old",
            type: "router",
            position: { x: 12, y: -60 },
            label: "Core",
            colorToken: "accent",
          },
        ],
        edges: [
          {
            id: "loop",
            source: "old",
            target: "old",
            label: "Loopback",
            colorToken: "warning",
          },
        ],
      });
      const selected = [{ ...old.nodes[0]!, selected: true }];
      const nodes = appendStencil(selected, stencils[key], position, "new");
      expect(nodes[0]).toBe(selected[0]);
      expect(nodes[1]?.selected).toBeUndefined();
      expect(nodes[1]).toEqual(
        appendStencil(old.nodes, stencils[key], position, "new")[1],
      );

      const original = toDocument(old.nodes, old.edges, 7);
      const draft = toDocument(nodes, old.edges, 7);
      expect(draft).toEqual({
        ...original,
        nodes: [
          ...original.nodes,
          { id: "new", type, position, label, ...(shape ? { shape } : {}) },
        ],
      });
      expect(documentValidationMessage(draft)).toBeNull();
      const reloaded = toFlow(draft);
      expect(toDocument(reloaded.nodes, reloaded.edges, 7)).toEqual(draft);
    },
  );

  test("gives every stencil its own glyph and exact visible label", () => {
    const icons = Object.values(stencils).map((stencil) => stencil.icon);
    expect(new Set(icons).size).toBe(icons.length);
    expect(stencils.client.name).toBe("Client");
    expect(stencils["load-balancer"].name).toBe("Load balancer");
    expect(stencils.component.name).toBe("Component");
    expect(stencils.queue.name).toBe("Queue");
    expect(stencils.worker.name).toBe("Worker");
    expect(stencils.client.type).toBe("client");
    expect(stencils["load-balancer"].type).toBe("load-balancer");
    expect(stencils.component.type).toBe("component");
    expect(stencils.queue.type).toBe("queue");
    expect(stencils.worker.type).toBe("worker");
    // The UML Component badge must not reuse the Server glyph.
    expect(stencils.component.icon).not.toBe(stencils.server.icon);
    expect(stencils.queue.icon).not.toBe(stencils["api-service"].icon);
    expect(stencils.worker.icon).not.toBe(stencils.server.icon);
  });

  test("allows the final slot and refuses further additions", () => {
    const nearlyFull = Array.from(
      { length: diagramLimits.maxNodes - 1 },
      (_, index) =>
        appendStencil([], stencils.router, position, `old-${index}`)[0]!,
    );
    expect(stencilLimitReached(nearlyFull.length)).toBe(false);
    const full = appendStencil(nearlyFull, stencils.text, position, "last");
    expect(full).toHaveLength(diagramLimits.maxNodes);
    expect(stencilLimitReached(full.length)).toBe(true);
    expect(appendStencil(full, stencils.router, position, "extra")).toBe(full);
  });
});

describe("stencil placement", () => {
  const pane = { left: 260, top: 180, width: 360, height: 480 };

  test.each([0.2, 1, 2])(
    "places the default footprint inside the panned pane at zoom %s",
    (zoom) => {
      const pan = { x: -700, y: 325 };
      const convert = ({ x, y }: typeof position) => ({
        x: (x - pane.left - pan.x) / zoom,
        y: (y - pane.top - pan.y) / zoom,
      });
      const points = Array.from({ length: 9 }, (_, index) =>
        stencilPlacement(pane, zoom, index, convert)!,
      );
      expect(new Set(points.map(({ x, y }) => `${x},${y}`)).size).toBe(9);
      for (const point of points) {
        const x = point.x * zoom + pan.x;
        const y = point.y * zoom + pan.y;
        expect(x).toBeGreaterThanOrEqual(0);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(x + stencilNodeWidth * zoom).toBeLessThanOrEqual(pane.width);
        expect(y + stencilNodeMinHeight * zoom).toBeLessThanOrEqual(
          pane.height,
        );
      }
    },
  );

  test("rejects an unmeasured pane and positions outside the document bounds", () => {
    expect(
      stencilPlacement({ ...pane, width: 0 }, 1, 0, () => position),
    ).toBeNull();
    expect(
      stencilPlacement(pane, 1, 0, () => ({
        x: diagramLimits.coordinateLimit + 1,
        y: 0,
      })),
    ).toBeNull();
  });
});
