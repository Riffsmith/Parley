import type {
  DiagramRevisionDetail,
  DiagramRevisionSummary,
} from "@parley/shared";
import type { ApiError } from "../api/client.ts";
import { formatCommentTimestamp } from "./comments.ts";

/**
 * Pure presentation and error-message helpers for the diagram revisions UI
 * (S9B). No React imports, so every mapping is unit-testable in Node. The
 * read-only note lives here because the History panel and the revision
 * preview must present the same wording.
 */

/** Compact UTC text matching the Comments panel, e.g. "17 Dec 2026, 10:00 UTC". */
export function formatRevisionTimestamp(value: string): string {
  return formatCommentTimestamp(value);
}

export function revisionVersionLabel(sourceVersion: number): string {
  return `Version ${sourceVersion}`;
}

/** One-line metadata for a history-list row. */
export function revisionSummaryMeta(revision: DiagramRevisionSummary): string {
  return `Version ${revision.sourceVersion} · ${revision.author.displayName} · ${formatRevisionTimestamp(revision.createdAt)}`;
}

/** Label for a revision option, e.g. in the comparison pickers. */
export function revisionOptionLabel(revision: DiagramRevisionSummary): string {
  return `${revision.name} · Version ${revision.sourceVersion} · ${formatRevisionTimestamp(revision.createdAt)}`;
}

/** Metadata line for the read-only preview header. */
export function revisionPreviewMeta(revision: DiagramRevisionDetail): string {
  return `Saved at version ${revision.sourceVersion} · ${revision.author.displayName} · ${formatRevisionTimestamp(revision.createdAt)}`;
}

/** List failures keep the sanitized envelope; 404 means no revisions here. */
export function revisionHistoryListErrorMessage(error: ApiError): string {
  if (error.status === 404) {
    return "Saved revisions are unavailable for this diagram.";
  }
  if (error.status === 400) {
    return "This diagram link is invalid.";
  }
  return error.message;
}

/**
 * Create failures surface the server field message when there is one. A 404
 * means the diagram itself is gone or access changed, so a plain reload is
 * the honest next step.
 */
export function revisionCreateErrorMessage(error: ApiError): string {
  const fields = error.fieldErrors ?? {};
  if (fields.name) {
    return fields.name;
  }
  if (fields.form) {
    return fields.form;
  }
  if (error.status === 404) {
    return "This diagram is no longer available. Reload to check access.";
  }
  return error.message;
}

/** Detail failures distinguish a deleted revision from a bad link. */
export function revisionDetailErrorMessage(error: ApiError): string {
  if (error.status === 404) {
    return "This saved revision is no longer available. Refresh the history list and try again.";
  }
  if (error.status === 400) {
    return "This revision link is invalid.";
  }
  return error.message;
}

/** Comparison failures name both selected revisions in the 404 message. */
export function revisionCompareErrorMessage(error: ApiError): string {
  if (error.status === 404) {
    return "One of the selected revisions is no longer available. Refresh the history list and try again.";
  }
  if (error.status === 400) {
    return "This comparison link is invalid.";
  }
  return error.message;
}

/** Shared copy for every read-only revision view. */
export const revisionReadOnlyNote =
  "Previewing a saved revision. The live diagram is unchanged and editing is unavailable here.";
