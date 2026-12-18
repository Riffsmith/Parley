import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import {
  createPaletteOpenState,
  paletteGroupSectionLabel,
  paletteGroupStencils,
  paletteGroups,
  togglePaletteGroup,
} from "./palette.ts";
import type { Stencil } from "./stencils.ts";

/**
 * The "Add element" palette. Disclosure state is local UI state only: toggling
 * a group never closes another group and never touches the graph.
 */
export function StencilPalette({
  addDisabled,
  onAdd,
}: {
  addDisabled: boolean;
  onAdd: (stencil: Stencil) => void;
}) {
  const [openGroups, setOpenGroups] = useState(createPaletteOpenState);

  return (
    <div
      role="group"
      aria-labelledby="stencil-palette-label"
      className="min-w-0"
    >
      <p
        id="stencil-palette-label"
        className="text-helper font-medium text-text-secondary"
      >
        Add element
      </p>
      <div className="mt-1.5 flex min-w-0 max-w-full flex-wrap items-start gap-x-4 gap-y-2">
        {paletteGroups.map((group) => {
          const open = openGroups[group.id];
          const panelId = `stencil-group-${group.id}`;
          const sectionLabel = paletteGroupSectionLabel(group);
          const Chevron = open ? ChevronDown : ChevronRight;
          return (
            <div key={group.id} className="min-w-0 max-w-full">
              <button
                type="button"
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() =>
                  setOpenGroups((current) =>
                    togglePaletteGroup(current, group.id),
                  )
                }
                className="inline-flex min-h-8 items-center gap-1 rounded-control px-1.5 text-helper font-semibold text-text-primary hover:bg-surface-muted"
              >
                <Chevron
                  className="h-4 w-4 shrink-0 text-text-secondary"
                  aria-hidden="true"
                />
                <span className="whitespace-nowrap">{group.name}</span>
              </button>
              <div
                id={panelId}
                role="group"
                aria-label={`${group.name} elements`}
                hidden={!open}
                className={
                  open
                    ? "mt-1 flex max-w-full flex-wrap items-center gap-1.5"
                    : undefined
                }
              >
                {sectionLabel ? (
                  <p className="w-full whitespace-nowrap text-helper text-text-secondary">
                    {sectionLabel}
                  </p>
                ) : null}
                {paletteGroupStencils(group).map((stencil) => (
                  <button
                    key={stencil.name}
                    type="button"
                    aria-label={`Add ${stencil.name}`}
                    onClick={() => onAdd(stencil)}
                    disabled={addDisabled}
                    className="inline-flex min-h-8 items-center gap-1.5 whitespace-nowrap rounded-control border border-border-subtle bg-surface-panel px-2 text-helper font-medium text-text-primary enabled:hover:border-border-control enabled:hover:bg-surface-muted disabled:opacity-50"
                  >
                    <stencil.icon
                      className="h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                    {stencil.name}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
