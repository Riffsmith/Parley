import { useEffect, useRef, useState, type Ref, type RefObject } from "react";
import { diagramLimits, type DiagramDocument } from "@parley/shared";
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

export function DiagramProperties({
  selection,
  confirmedDocument,
  locked,
  headingRef,
  labelRef,
  suspendBlurCommitRef,
  onEdit,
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
  onDraftChange,
}: {
  selection: Extract<ReturnType<typeof diagramSelection>, { element: object }>;
  confirmedLabel: string | null;
  locked: boolean;
  labelRef: Ref<HTMLTextAreaElement>;
  suspendBlurCommitRef: RefObject<boolean>;
  onEdit: (target: PropertyTarget, edit: PropertyEdit) => boolean;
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
  const isNode = selection.kind === "node";
  const isCustomColor = isNode && isCanonicalHexColor(color);
  const isKnownColor = Object.hasOwn(propertyColors, color);
  const update = (edit: PropertyEdit) =>
    onEdit({ kind: selection.kind, id: selection.element.id }, edit);

  const [labelState, setLabelState] = useState<PropertyTextState>(() =>
    createPropertyTextState(externalLabel),
  );
  const selectRef = useRef<HTMLSelectElement>(null);
  const hexInputRef = useRef<HTMLInputElement>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [customDraft, setCustomDraft] = useState<BorderColorDraft>(() =>
    createBorderColorDraft(isCustomColor ? color : undefined),
  );

  useEffect(() => {
    setLabelState((current) => syncPropertyText(current, externalLabel));
  }, [externalLabel]);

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
  }, [customOpen]);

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

  function resetCustomDraft(): void {
    setCustomDraft(createBorderColorDraft(isCustomColor ? color : undefined));
  }

  function openCustomPicker(): void {
    resetCustomDraft();
    setCustomOpen(true);
  }

  function closeCustomPicker(returnFocus: boolean): void {
    setCustomOpen(false);
    resetCustomDraft();
    if (returnFocus) {
      selectRef.current?.focus();
    }
  }

  function applyCustomColor(): void {
    if (locked) {
      return;
    }
    const value = borderColorDraftValue(customDraft);
    if (value === null) {
      return;
    }
    if (value === color || update({ field: "color", value })) {
      closeCustomPicker(true);
    }
  }

  function handleColorSelectChange(value: string): void {
    if (value === CUSTOM_COLOR_SELECT_VALUE) {
      openCustomPicker();
      return;
    }
    setCustomOpen(false);
    resetCustomDraft();
    update({ field: "color", value });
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
      {nodeType === "shape" ? (
        <label className="parley-label">
          Shape
          <select
            className="parley-input mt-1"
            value={nodeData?.shape ?? "rectangle"}
            onChange={(event) => {
              const value = event.currentTarget.value;
              if (value === "rectangle" || value === "ellipse") {
                update({ field: "shape", value });
              }
            }}
          >
            <option value="rectangle">Rectangle</option>
            <option value="ellipse">Ellipse</option>
          </select>
        </label>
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
            value={customOpen ? CUSTOM_COLOR_SELECT_VALUE : color}
            onChange={(event) =>
              handleColorSelectChange(event.currentTarget.value)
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
          {customOpen && isNode ? (
            <form
              role="group"
              aria-label="Custom border color"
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
                    onChange={(event) =>
                      setCustomDraft((current) =>
                        setBorderColorFromNative(
                          current,
                          event.currentTarget.value,
                        ),
                      )
                    }
                    className="parley-input h-8 w-12 shrink-0 p-0.5"
                  />
                </label>
              </div>
              <div>
                <label
                  htmlFor="diagram-property-border-hex"
                  className="parley-label"
                >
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
                    setCustomDraft((current) =>
                      changeBorderColorHex(current, value),
                    );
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
              <div
                role="group"
                aria-labelledby="diagram-property-border-rgb-label"
              >
                <p
                  id="diagram-property-border-rgb-label"
                  className="parley-label"
                >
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
                            changeBorderColorChannel(
                              current,
                              field.channel,
                              value,
                            ),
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
          ) : null}
        </div>
      ) : null}
    </fieldset>
  );
}
