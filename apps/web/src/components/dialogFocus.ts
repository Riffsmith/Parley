export type DialogFocusTarget = {
  readonly isConnected: boolean;
  focus: () => void;
};

/**
 * Choose where focus goes after a dismissed dialog. Prefer the opener while it
 * is still in the document; otherwise use the supplied visible fallback so
 * focus never drops to the document body.
 */
export function dialogFocusTarget(
  opener: DialogFocusTarget | null,
  fallback: DialogFocusTarget | null,
): DialogFocusTarget | null {
  if (opener?.isConnected) {
    return opener;
  }
  if (fallback?.isConnected) {
    return fallback;
  }
  return null;
}
