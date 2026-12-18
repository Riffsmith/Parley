import { useEffect, useRef, useState, type Ref, type RefObject } from "react";
import {
  diagramLimits,
  isShapeFill,
  type DiagramDocument,
} from "@parley/shared";
import {
  CUSTOM_COLOR_SELECT_VALUE,
  borderColorDraftValue,
  changeBorderColorChannel,
  changeBorderColorHex,
  createBorderColorDraft,
  isCanonicalHexColor,
  setBorderColorFromNative,
  type BorderColorDraft,
  type RgbChannel,
} from "./borderColor.ts";
import {
  diagramSelection,
  keepDeletionInInspector,
  propertyColors,
  type PropertyEdit,
  type PropertyTarget,
} from "./properties.ts";
import {
  changePropertyText,
  commitPropertyTextOnBlur,
  createPropertyTextState,
  propertyLabelKey,
  syncPropertyText,
  type PropertyTextState,
} from "./propertyEditor.ts";
import { stencils } from "./stencils.ts";
import {
  edgeArrowheadNames,
  edgeArrowheadValues,
  isEdgeArrowhead,
} from "./edgeArrowheads.ts";
import {
  cornerRoundingForNode,
  isShapeVariant,
  shapeVariantNames,
  shapeVariants,
  supportsCornerRounding,
} from "./shapeGeometry.ts";
import {
  beginRoundingPointer,
  cancelRoundingPointer,
  changeRoundingValue,
  createRoundingControlState,
  endRoundingPointer,
  syncRoundingValue,
  type RoundingControlState,
} from "./roundingControl.ts";

export function DiagramProperties({
  selection,
  confirmedDocument,
  locked,
  headingRef,
  labelRef,
  suspendBlurCommitRef,
  onEdit,
  onRoundingPreview,
  onReturn,
  onDraftChange,
}: {
  selection: ReturnType<typeof diagramSelection>;
  confirmedDocument: DiagramDocument | null;
  locked: boolean;
  headingRef: Ref<HTMLHeadingElement>;
  labelRef: Ref<HTMLTextAreaElement>;
  suspendBlurCommitRef: RefObject<boolean>;
  onEdit: (target: PropertyTarget, edit: PropertyEdit) => boolean;
  onRoundingPreview: (target: PropertyTarget, value: number | null) => void;
  onReturn: () => void;
  onDraftChange: (dirty: boolean) => void;
}) {
  const confirmedLabel = (() => {
    if (!confirmedDocument) {
      return null;
    }
    if (selection.kind === "node") {
      return (
        confirmedDocument.nodes.find((node) => node.id === selection.element.id)
          ?.label ?? null
      );
    }
    if (selection.kind === "edge") {
      const edge = confirmedDocument.edges.find(
        (item) => item.id === selection.element.id,
      );
      return edge ? (edge.label ?? "") : null;
    }
    return null;
  })();
  return (
    <aside
      aria-labelledby="diagram-properties-heading"
      className="min-w-0"
      onKeyDown={keepDeletionInInspector}
    >
      <h2
        id="diagram-properties-heading"
        ref={headingRef}
        tabIndex={-1}
        className="text-body font-semibold focus-visible:outline-2 focus-visible:outline-accent"
      >
        Properties
      </h2>
      {selection.kind === "none" || selection.kind === "multiple" ? (
        <p className="mt-2 text-helper text-text-secondary">
          {selection.kind === "none"
            ? "Select a node or connection to edit its properties."
            : "Edit properties one element at a time."}
        </p>
      ) : (
        <PropertyFields
          key={`${selection.kind}:${selection.element.id}`}
          selection={selection}
          confirmedLabel={confirmedLabel}
          locked={locked}
          labelRef={labelRef}
          suspendBlurCommitRef={suspendBlurCommitRef}
          onEdit={onEdit}
          onRoundingPreview={onRoundingPreview}
          onDraftChange={onDraftChange}
        />
      )}
      <button
        type="button"
        onClick={onReturn}
        className="parley-link mt-3 text-helper"
      >
        Back to canvas
      </button>
    </aside>
  );
}

function PropertyFields({
  selection,
  confirmedLabel,
  locked,
  labelRef,
  suspendBlurCommitRef,
  onEdit,
  onRoundingPreview,
  onDraftChange,
}: {
  selection: Extract<ReturnType<typeof diagramSelection>, { element: object }>;
  confirmedLabel: string | null;
  locked: boolean;
  labelRef: Ref<HTMLTextAreaElement>;
  suspendBlurCommitRef: RefObject<boolean>;
  onEdit: (target: PropertyTarget, edit: PropertyEdit) => boolean;
  onRoundingPreview: (target: PropertyTarget, value: number | null) => void;
  onDraftChange: (dirty: boolean) => void;
}) {
  const nodeData = selection.kind === "node" ? selection.element.data : null;
  const nodeType = nodeData?.nodeType;
  const typeName =
    nodeType === undefined
      ? "Connection"
      : nodeType === "shape"
        ? "Shape"
        : stencils[nodeType].name;
  const externalLabel =
    confirmedLabel ??
    (selection.kind === "node"
      ? selection.element.data.label
      : typeof selection.element.label === "string"
        ? selection.element.label
        : "");
  const color = selection.element.data?.colorToken ?? "";
  const startArrowhead =
    selection.kind === "edge"
      ? (selection.element.data?.startArrowhead ?? "none")
      : "none";
  const endArrowhead =
    selection.kind === "edge"
      ? (selection.element.data?.endArrowhead ?? "none")
      : "none";
  const bendPoints =
    selection.kind === "edge" &&
    Array.isArray(selection.element.data?.bendPoints)
      ? selection.element.data.bendPoints
      : [];
  const bendPointCount = bendPoints.length;
  const isNode = selection.kind === "node";
  const isCustomColor = isNode && isCanonicalHexColor(color);
  const isKnownColor = Object.hasOwn(propertyColors, color);
  const update = (edit: PropertyEdit) =>
    onEdit({ kind: selection.kind, id: selection.element.id }, edit);
  const roundingTarget: PropertyTarget = {
    kind: selection.kind,
    id: selection.element.id,
  };
  const shapeVariant = nodeData?.shape ?? "rectangle";
  const supportsRounding =
    nodeData?.nodeType === "shape" && supportsCornerRounding(shapeVariant);
  const externalRounding = supportsRounding
    ? cornerRoundingForNode(shapeVariant, nodeData?.cornerRounding)
    : 0;
  const [roundingState, setRoundingState] = useState<RoundingControlState>(() =>
    createRoundingControlState(externalRounding),
  );
  const roundingStateRef = useRef(roundingState);
  roundingStateRef.current = roundingState;
  const [pointerActive, setPointerActive] = useState(false);

  const [labelState, setLabelState] = useState<PropertyTextState>(() =>
    createPropertyTextState(externalLabel),
  );
  const selectRef = useRef<HTMLSelectElement>(null);
  const fillSelectRef = useRef<HTMLSelectElement>(null);
  const fill = nodeData?.fill;
  const fillColor = fill === "none" ? "" : (fill ?? "");
  const hexInputRef = useRef<HTMLInputElement>(null);
  const [customTarget, setCustomTarget] = useState<"border" | "fill" | null>(
    null,
  );
  const customOpen = customTarget !== null;
  const [customDraft, setCustomDraft] = useState<BorderColorDraft>(() =>
    createBorderColorDraft(isCustomColor ? color : undefined),
  );

  useEffect(() => {
    setLabelState((current) => syncPropertyText(current, externalLabel));
  }, [externalLabel]);

  useEffect(() => {
    setRoundingState((current) => {
      const next = syncRoundingValue(current, externalRounding);
      roundingStateRef.current = next;
      return next;
    });
  }, [externalRounding]);

  useEffect(() => {
    return () => {
      if (selection.kind === "node") {
        onRoundingPreview({ kind: "node", id: selection.element.id }, null);
      }
    };
  }, [onRoundingPreview, selection.kind, selection.element.id]);

  function updateRoundingState(next: RoundingControlState): void {
    roundingStateRef.current = next;
    setRoundingState(next);
  }

  function discardRoundingPreview(): void {
    updateRoundingState(createRoundingControlState(externalRounding));
    onRoundingPreview(roundingTarget, null);
  }

  function commitRounding(value: number): void {
    if (locked) {
      discardRoundingPreview();
      return;
    }
    if (update({ field: "cornerRounding", value })) {
      return;
    }
    if (value === externalRounding) {
      onRoundingPreview(roundingTarget, null);
      return;
    }
    discardRoundingPreview();
  }

  function handleRoundingChange(value: number): void {
    const result = changeRoundingValue(roundingStateRef.current, value);
    if (result.state === roundingStateRef.current) {
      return;
    }
    updateRoundingState(result.state);
    onRoundingPreview(roundingTarget, result.state.value);
    if (result.commit !== null) {
      commitRounding(result.commit);
    }
  }

  function finishRoundingPointer(commit: boolean): void {
    if (!roundingStateRef.current.pointerActive) {
      return;
    }
    setPointerActive(false);
    if (!commit) {
      const next = cancelRoundingPointer(roundingStateRef.current);
      updateRoundingState(next);
      onRoundingPreview(roundingTarget, null);
      return;
    }
    const result = endRoundingPointer(roundingStateRef.current);
    updateRoundingState(result.state);
    if (result.commit === null) {
      onRoundingPreview(roundingTarget, null);
      return;
    }
    onRoundingPreview(roundingTarget, result.state.value);
    commitRounding(result.commit);
  }
  const finishRoundingPointerRef = useRef(finishRoundingPointer);
  finishRoundingPointerRef.current = finishRoundingPointer;

  useEffect(() => {
    if (!pointerActive) {
      return;
    }
    const onPointerUp = () => finishRoundingPointerRef.current(true);
    const onPointerCancel = () => finishRoundingPointerRef.current(false);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    return () => {
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
    };
  }, [pointerActive]);

  const labelDirty = labelState.value !== labelState.base;
  useEffect(() => {
    onDraftChange(labelDirty || customOpen);
  }, [labelDirty, customOpen, onDraftChange]);

  useEffect(() => {
    return () => onDraftChange(false);
  }, [onDraftChange]);

  useEffect(() => {
    if (customOpen) {
      hexInputRef.current?.focus();
    }
  }, [customTarget, customOpen]);

  useEffect(() => {
    if (fill === "none" && customTarget === "fill") setCustomTarget(null);
  }, [fill, customTarget]);

  function commitLabel(suspended = false): void {
    if (locked) {
      return;
    }
    const result = commitPropertyTextOnBlur(labelState, suspended);
    if (
      result.commit !== null &&
      update({ field: "label", value: result.commit })
    ) {
      setLabelState(result.state);
    }
  }

  function openCustomPicker(target: "border" | "fill"): void {
    const current = target === "fill" ? fillColor : color;
    setCustomDraft(
      createBorderColorDraft(
        isCanonicalHexColor(current) ? current : undefined,
      ),
    );
    setCustomTarget(target);
  }

  function closeCustomPicker(returnFocus: boolean): void {
    setCustomTarget(null);
    if (returnFocus) {
      if (customTarget === "fill") fillSelectRef.current?.focus();
      else selectRef.current?.focus();
    }
  }

  function applyCustomColor(): void {
    if (locked || customTarget === null) {
      return;
    }
    const value = borderColorDraftValue(customDraft);
    if (value === null) {
      return;
    }
    const applied =
      customTarget === "fill"
        ? isShapeFill(value) &&
          (value === fillColor || update({ field: "fill", value }))
        : value === color || update({ field: "color", value });
    if (applied) closeCustomPicker(true);
  }

  function handleColorSelectChange(
    target: "border" | "fill",
    value: string,
  ): void {
    if (value === CUSTOM_COLOR_SELECT_VALUE) {
      openCustomPicker(target);
      return;
    }
    closeCustomPicker(false);
    if (target === "border") update({ field: "color", value });
    else if (value === "" || isShapeFill(value)) {
      update({ field: "fill", value: value === "" ? null : value });
    }
  }

  const draftValue = borderColorDraftValue(customDraft);
  const rgbFields: readonly {
    channel: RgbChannel;
    label: string;
    name: string;
    value: string;
  }[] = [
    {
      channel: "red",
      label: "R",
      name: "Red",
      value: customDraft.redInput,
    },
    {
      channel: "green",
      label: "G",
      name: "Green",
      value: customDraft.greenInput,
    },
    {
      channel: "blue",
      label: "B",
      name: "Blue",
      value: customDraft.blueInput,
    },
  ];

  const customPicker = customOpen ? (
    <form
      role="group"
      aria-label={
        customTarget === "fill" ? "Custom fill color" : "Custom border color"
      }
      noValidate
      className="mt-2 grid gap-2 rounded-control border border-border-subtle bg-surface-panel p-2"
      onKeyDown={(event) => {
        keepDeletionInInspector(event);
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          closeCustomPicker(true);
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        applyCustomColor();
      }}
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className="h-7 w-7 shrink-0 rounded-control border border-border-control"
          style={{ backgroundColor: customDraft.color }}
        />
        <label className="flex min-w-0 flex-1 items-center gap-2 text-helper text-text-secondary">
          <span>Picker</span>
          <input
            type="color"
            aria-label="Choose color"
            value={customDraft.color.toLowerCase()}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setCustomDraft((current) =>
                setBorderColorFromNative(current, value),
              );
            }}
            className="parley-input h-8 w-12 shrink-0 p-0.5"
          />
        </label>
      </div>
      <div>
        <label htmlFor="diagram-property-border-hex" className="parley-label">
          HEX
        </label>
        <input
          id="diagram-property-border-hex"
          ref={hexInputRef}
          type="text"
          className="parley-input mt-1 font-mono"
          value={customDraft.hexInput}
          autoComplete="off"
          spellCheck={false}
          placeholder="#12A4D9"
          aria-invalid={customDraft.hexError !== null}
          aria-describedby={
            customDraft.hexError !== null
              ? "diagram-property-border-hex-error"
              : undefined
          }
          onChange={(event) => {
            const value = event.currentTarget.value;
            setCustomDraft((current) => changeBorderColorHex(current, value));
          }}
        />
        {customDraft.hexError !== null ? (
          <p
            id="diagram-property-border-hex-error"
            role="alert"
            className="mt-1 text-helper text-danger"
          >
            {customDraft.hexError}
          </p>
        ) : null}
      </div>
      <div role="group" aria-labelledby="diagram-property-border-rgb-label">
        <p id="diagram-property-border-rgb-label" className="parley-label">
          RGB
        </p>
        <div className="mt-1 grid grid-cols-3 gap-2">
          {rgbFields.map((field) => (
            <div key={field.channel} className="min-w-0">
              <label
                htmlFor={`diagram-property-border-${field.channel}`}
                className="block text-helper text-text-secondary"
              >
                {field.label}
              </label>
              <input
                id={`diagram-property-border-${field.channel}`}
                type="text"
                inputMode="numeric"
                aria-label={field.name}
                className="parley-input px-2"
                value={field.value}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={customDraft.rgbError !== null}
                aria-describedby={
                  customDraft.rgbError !== null
                    ? "diagram-property-border-rgb-error"
                    : undefined
                }
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setCustomDraft((current) =>
                    changeBorderColorChannel(current, field.channel, value),
                  );
                }}
              />
            </div>
          ))}
        </div>
        {customDraft.rgbError !== null ? (
          <p
            id="diagram-property-border-rgb-error"
            role="alert"
            className="mt-1 text-helper text-danger"
          >
            {customDraft.rgbError}
          </p>
        ) : null}
      </div>
      <div className="flex gap-2">
        <button
          type="submit"
          className="parley-button parley-button--primary parley-button--auto h-8"
          disabled={locked || draftValue === null}
        >
          Apply
        </button>
        <button
          type="button"
          onClick={() => closeCustomPicker(true)}
          className="parley-button parley-button--secondary parley-button--auto h-8"
        >
          Cancel
        </button>
      </div>
    </form>
  ) : null;

  return (
    <fieldset disabled={locked} className="mt-2 grid min-w-0 gap-3">
      <p className="text-helper text-text-secondary">{typeName}</p>
      <div>
        <label htmlFor="diagram-property-label" className="parley-label">
          {nodeType === "text" ? "Text" : "Label"}
        </label>
        <textarea
          id="diagram-property-label"
          ref={labelRef}
          className="parley-input mt-1 h-auto min-h-14 resize-y py-1.5"
          maxLength={diagramLimits.labelMaxLength}
          aria-describedby="diagram-label-limit"
          rows={2}
          value={labelState.value}
          onChange={(event) => {
            const value = event.currentTarget.value;
            setLabelState((current) => changePropertyText(current, value));
          }}
          onBlur={() => commitLabel(suspendBlurCommitRef.current)}
          onKeyDown={(event) => {
            if (propertyLabelKey(event.key, event.shiftKey) === "commit") {
              event.preventDefault();
              commitLabel();
            }
          }}
        />
        <p
          id="diagram-label-limit"
          className="mt-1 text-helper text-text-secondary"
        >
          {labelState.value.length} / {diagramLimits.labelMaxLength}
        </p>
      </div>
      {selection.kind === "edge" ? (
        <div className="grid gap-2">
          <div>
            <label
              htmlFor="diagram-property-start-arrowhead"
              className="parley-label"
            >
              Start
            </label>
            <select
              id="diagram-property-start-arrowhead"
              className="parley-input mt-1"
              value={startArrowhead}
              aria-describedby="diagram-property-arrowhead-help"
              onChange={(event) => {
                const value = event.currentTarget.value;
                if (isEdgeArrowhead(value)) {
                  update({ field: "startArrowhead", value });
                }
              }}
            >
              {edgeArrowheadValues.map((value) => (
                <option key={value} value={value}>
                  {edgeArrowheadNames[value]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor="diagram-property-end-arrowhead"
              className="parley-label"
            >
              End
            </label>
            <select
              id="diagram-property-end-arrowhead"
              className="parley-input mt-1"
              value={endArrowhead}
              aria-describedby="diagram-property-arrowhead-help"
              onChange={(event) => {
                const value = event.currentTarget.value;
                if (isEdgeArrowhead(value)) {
                  update({ field: "endArrowhead", value });
                }
              }}
            >
              {edgeArrowheadValues.map((value) => (
                <option key={value} value={value}>
                  {edgeArrowheadNames[value]}
                </option>
              ))}
            </select>
          </div>
          <p
            id="diagram-property-arrowhead-help"
            className="text-helper text-text-secondary"
          >
            Start is the source; End is the target.
          </p>
        </div>
      ) : null}
      {selection.kind === "edge" ? (
        <div className="grid gap-1.5 rounded-control border border-border-subtle bg-surface-muted p-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="parley-label">Bend points</span>
            <span className="text-helper text-text-secondary">
              {bendPointCount === 0
                ? "None"
                : `${bendPointCount} ${bendPointCount === 1 ? "point" : "points"}`}
            </span>
          </div>
          <button
            type="button"
            disabled={locked || bendPointCount === 0}
            onClick={() => update({ field: "bendPoints", value: null })}
            className="parley-button parley-button--secondary parley-button--auto h-8 justify-self-start"
          >
            Clear bend points
          </button>
          <p className="text-helper text-text-secondary">
            Select the connection to add, drag or remove bend points on the
            canvas. Clearing restores the automatic curve.
          </p>
        </div>
      ) : null}
      {nodeType === "shape" ? (
        <label className="parley-label">
          Shape
          <select
            className="parley-input mt-1"
            value={nodeData?.shape ?? "rectangle"}
            onChange={(event) => {
              const value = event.currentTarget.value;
              if (isShapeVariant(value)) {
                update({ field: "shape", value });
              }
            }}
          >
            {shapeVariants.map((variant) => (
              <option key={variant} value={variant}>
                {shapeVariantNames[variant]}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {supportsRounding ? (
        <div>
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="diagram-property-rounding" className="parley-label">
              Corner rounding
            </label>
            <output
              htmlFor="diagram-property-rounding"
              className="text-helper font-medium text-text-secondary"
            >
              {roundingState.value} / {diagramLimits.cornerRoundingMax}
            </output>
          </div>
          <input
            id="diagram-property-rounding"
            type="range"
            min={diagramLimits.cornerRoundingMin}
            max={diagramLimits.cornerRoundingMax}
            step={1}
            value={roundingState.value}
            disabled={locked}
            aria-valuetext={
              roundingState.value === 0
                ? "0, sharp corners"
                : `${roundingState.value} of ${diagramLimits.cornerRoundingMax}`
            }
            className="parley-range mt-1"
            onPointerDown={() => {
              const next = beginRoundingPointer(roundingStateRef.current);
              updateRoundingState(next);
              setPointerActive(true);
            }}
            onChange={(event) =>
              handleRoundingChange(Number(event.currentTarget.value))
            }
          />
          <p className="mt-1 text-helper text-text-secondary">
            0 is sharp; {diagramLimits.cornerRoundingMax} is fully rounded.
          </p>
        </div>
      ) : null}
      {nodeType === "shape" ? (
        <div className="grid gap-2">
          <label className="parley-label">
            Fill
            <select
              className="parley-input mt-1"
              value={fill === "none" ? "none" : "solid"}
              onChange={(event) => {
                closeCustomPicker(false);
                update({
                  field: "fill",
                  value: event.currentTarget.value === "none" ? "none" : null,
                });
              }}
            >
              <option value="none">None</option>
              <option value="solid">Solid</option>
            </select>
          </label>
          {fill !== "none" ? (
            <div>
              <label
                htmlFor="diagram-property-fill-color"
                className="parley-label"
              >
                Fill color
              </label>
              <select
                id="diagram-property-fill-color"
                ref={fillSelectRef}
                className="parley-input mt-1"
                value={
                  customTarget === "fill"
                    ? CUSTOM_COLOR_SELECT_VALUE
                    : fillColor
                }
                onChange={(event) =>
                  handleColorSelectChange("fill", event.currentTarget.value)
                }
              >
                {Object.entries(propertyColors).map(([token, name]) => (
                  <option key={token} value={token}>
                    {name}
                  </option>
                ))}
                {isCanonicalHexColor(fillColor) ? (
                  <option
                    value={fillColor}
                  >{`Custom color (${fillColor})`}</option>
                ) : null}
                <option value={CUSTOM_COLOR_SELECT_VALUE}>Custom color…</option>
              </select>
              {customTarget === "fill" ? customPicker : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {nodeType !== "text" ? (
        <div>
          <label htmlFor="diagram-property-color" className="parley-label">
            {selection.kind === "edge" ? "Line color" : "Border color"}
          </label>
          <select
            id="diagram-property-color"
            ref={selectRef}
            className="parley-input mt-1"
            value={
              customTarget === "border" ? CUSTOM_COLOR_SELECT_VALUE : color
            }
            onChange={(event) =>
              handleColorSelectChange("border", event.currentTarget.value)
            }
          >
            {Object.entries(propertyColors).map(([token, name]) => (
              <option key={token} value={token}>
                {name}
              </option>
            ))}
            {isCustomColor ? (
              <option value={color}>{`Custom color (${color})`}</option>
            ) : !isKnownColor && color !== "" ? (
              <option value={color} disabled>
                Existing color
              </option>
            ) : null}
            {isNode ? (
              <option value={CUSTOM_COLOR_SELECT_VALUE}>Custom color…</option>
            ) : null}
          </select>
          {customTarget === "border" ? customPicker : null}
        </div>
      ) : null}
    </fieldset>
  );
}
