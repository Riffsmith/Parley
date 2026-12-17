/**
 * Pure conversion and draft rules for custom node border colors. Stored
 * values are always canonical uppercase #RRGGBB. Inputs are validated before
 * any value can reach a node or a CSS color: callers only render `draft.color`
 * and only commit `borderColorDraftValue(draft)`.
 */

export const CUSTOM_COLOR_SELECT_VALUE = "__custom__";
export const DEFAULT_CUSTOM_COLOR = "#000000";
export const HEX_INPUT_ERROR = "Enter 6 HEX digits, such as #12A4D9.";
export const RGB_INPUT_ERROR = "Enter whole numbers from 0 to 255.";

const CANONICAL_HEX_PATTERN = /^#[0-9A-F]{6}$/;
const HEX_INPUT_PATTERN = /^#?([0-9a-fA-F]{6})$/;
const CHANNEL_PATTERN = /^\d{1,3}$/;

export type RgbColor = { r: number; g: number; b: number };
export type RgbChannel = "red" | "green" | "blue";

export type HexParseResult =
  { ok: true; hex: string } | { ok: false; error: string };

export type ChannelParseResult =
  { ok: true; value: number } | { ok: false; error: string };

export type BorderColorDraft = {
  hexInput: string;
  redInput: string;
  greenInput: string;
  blueInput: string;
  hexError: string | null;
  rgbError: string | null;
  /** Last valid canonical color, safe to render as a swatch or native value. */
  color: string;
};

export function isCanonicalHexColor(value: string): boolean {
  return CANONICAL_HEX_PATTERN.test(value);
}

/** Accepts six HEX digits with an optional # and returns canonical #RRGGBB. */
export function parseHexInput(value: string): HexParseResult {
  const match = HEX_INPUT_PATTERN.exec(value.trim());
  const digits = match?.[1];
  if (!digits) {
    return { ok: false, error: HEX_INPUT_ERROR };
  }
  return { ok: true, hex: `#${digits.toUpperCase()}` };
}

/** Accepts a whole number from 0 to 255. */
export function parseRgbChannel(value: string): ChannelParseResult {
  const trimmed = value.trim();
  if (!CHANNEL_PATTERN.test(trimmed)) {
    return { ok: false, error: RGB_INPUT_ERROR };
  }
  const channel = Number(trimmed);
  if (!Number.isInteger(channel) || channel < 0 || channel > 255) {
    return { ok: false, error: RGB_INPUT_ERROR };
  }
  return { ok: true, value: channel };
}

export function hexToRgb(hex: string): RgbColor | null {
  if (!isCanonicalHexColor(hex)) {
    return null;
  }
  return {
    r: Number.parseInt(hex.slice(1, 3), 16),
    g: Number.parseInt(hex.slice(3, 5), 16),
    b: Number.parseInt(hex.slice(5, 7), 16),
  };
}

export function rgbToHex(color: RgbColor): string | null {
  const channels = [color.r, color.g, color.b];
  if (
    !channels.every(
      (channel) => Number.isInteger(channel) && channel >= 0 && channel <= 255,
    )
  ) {
    return null;
  }
  const hexChannel = (channel: number): string =>
    channel.toString(16).padStart(2, "0").toUpperCase();
  return `#${hexChannel(color.r)}${hexChannel(color.g)}${hexChannel(color.b)}`;
}

export function createBorderColorDraft(value?: string): BorderColorDraft {
  const initial =
    value !== undefined && isCanonicalHexColor(value)
      ? value
      : DEFAULT_CUSTOM_COLOR;
  const rgb = hexToRgb(initial) ?? { r: 0, g: 0, b: 0 };
  return {
    hexInput: initial,
    redInput: String(rgb.r),
    greenInput: String(rgb.g),
    blueInput: String(rgb.b),
    hexError: null,
    rgbError: null,
    color: initial,
  };
}

/**
 * Keeps valid edits in sync: a valid HEX value immediately updates the RGB
 * fields and swatch; invalid text stays visible with an inline error while the
 * last valid color remains unchanged and Apply stays disabled.
 */
export function changeBorderColorHex(
  draft: BorderColorDraft,
  value: string,
): BorderColorDraft {
  const parsed = parseHexInput(value);
  if (!parsed.ok) {
    return { ...draft, hexInput: value, hexError: parsed.error };
  }
  const rgb = hexToRgb(parsed.hex);
  if (!rgb) {
    return { ...draft, hexInput: value, hexError: HEX_INPUT_ERROR };
  }
  return {
    ...draft,
    hexInput: value,
    redInput: String(rgb.r),
    greenInput: String(rgb.g),
    blueInput: String(rgb.b),
    hexError: null,
    rgbError: null,
    color: parsed.hex,
  };
}

/**
 * Applies one RGB channel edit. When all three channels are valid integers
 * from 0 to 255 the HEX field and swatch follow; otherwise the error is shown
 * and the last valid color is kept.
 */
export function changeBorderColorChannel(
  draft: BorderColorDraft,
  channel: RgbChannel,
  value: string,
): BorderColorDraft {
  const next: BorderColorDraft =
    channel === "red"
      ? { ...draft, redInput: value }
      : channel === "green"
        ? { ...draft, greenInput: value }
        : { ...draft, blueInput: value };
  const red = parseRgbChannel(next.redInput);
  const green = parseRgbChannel(next.greenInput);
  const blue = parseRgbChannel(next.blueInput);
  if (!red.ok || !green.ok || !blue.ok) {
    return { ...next, rgbError: RGB_INPUT_ERROR };
  }
  const hex = rgbToHex({ r: red.value, g: green.value, b: blue.value });
  if (!hex) {
    return { ...next, rgbError: RGB_INPUT_ERROR };
  }
  return {
    ...next,
    hexInput: hex,
    hexError: null,
    rgbError: null,
    color: hex,
  };
}

/** Applies a native color picker choice through the same HEX validation. */
export function setBorderColorFromNative(
  draft: BorderColorDraft,
  value: string,
): BorderColorDraft {
  const parsed = parseHexInput(value);
  if (!parsed.ok) {
    return draft;
  }
  return createBorderColorDraft(parsed.hex);
}

/**
 * Returns the canonical color to commit only when the HEX text and all three
 * RGB values agree. Incomplete or invalid input returns null.
 */
export function borderColorDraftValue(draft: BorderColorDraft): string | null {
  if (draft.hexError !== null || draft.rgbError !== null) {
    return null;
  }
  const parsed = parseHexInput(draft.hexInput);
  if (!parsed.ok) {
    return null;
  }
  const red = parseRgbChannel(draft.redInput);
  const green = parseRgbChannel(draft.greenInput);
  const blue = parseRgbChannel(draft.blueInput);
  if (!red.ok || !green.ok || !blue.ok) {
    return null;
  }
  const converted = rgbToHex({
    r: red.value,
    g: green.value,
    b: blue.value,
  });
  if (converted !== parsed.hex) {
    return null;
  }
  return parsed.hex;
}
