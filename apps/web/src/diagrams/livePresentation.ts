import type { RealtimeResyncReason } from "../realtime/index.ts";
import type { LiveEditorSnapshot } from "./liveEditor.ts";

export type LiveStatusKind =
  | "connecting"
  | "reconnecting"
  | "live"
  | "saving"
  | "saved"
  | "resync"
  | "unavailable"
  | "conflict"
  | "not-confirmed"
  | "session";

export type LiveStatusTone = "neutral" | "success" | "warning" | "danger";
export type LiveStatusAction = "resync" | "retry" | null;

export type LiveStatus = {
  kind: LiveStatusKind;
  text: string;
  tone: LiveStatusTone;
  detail: string | null;
  action: LiveStatusAction;
};

function resyncDetail(reason: RealtimeResyncReason | null): string {
  switch (reason) {
    case "version-gap":
      return "This diagram changed elsewhere. Resync to load the latest version before editing again.";
    case "stale-version":
      return "The live connection returned an older state. Resync to load the latest version.";
    case "malformed-message":
      return "The live connection sent an unexpected message. Resync to restore the diagram.";
    case "operation-apply-failed":
      return "A remote change could not be applied locally. Resync to load the latest diagram.";
    case "server-state":
    default:
      return "The live connection needs to resynchronize. Resync to continue.";
  }
}

export function describeLiveStatus(
  snapshot: LiveEditorSnapshot | null,
): LiveStatus {
  if (!snapshot) {
    return {
      kind: "connecting",
      text: "Connecting…",
      tone: "neutral",
      detail: "Connecting to live diagram updates.",
      action: null,
    };
  }
  if (snapshot.sessionExpired) {
    return {
      kind: "session",
      text: "Sign in to continue",
      tone: "danger",
      detail: "Your session ended. Sign in again to keep editing.",
      action: null,
    };
  }
  switch (snapshot.clientStatus) {
    case "idle":
    case "connecting":
      return {
        kind: "connecting",
        text: "Connecting…",
        tone: "neutral",
        detail: "Connecting to live diagram updates.",
        action: null,
      };
    case "reconnecting": {
      const attempt = snapshot.reconnectAttempt;
      const maximum = snapshot.reconnectMaxAttempts;
      const progress =
        attempt !== null && maximum !== null
          ? ` (attempt ${attempt} of ${maximum})`
          : "";
      return {
        kind: "reconnecting",
        text: "Reconnecting…",
        tone: "warning",
        detail: `Connection lost. Reconnecting${progress}. Editing is paused; the last confirmed diagram stays visible in read-only mode.`,
        action: null,
      };
    }
    case "unavailable": {
      if (snapshot.unavailableReason === "diagram-deleted") {
        return {
          kind: "unavailable",
          text: "Diagram no longer available",
          tone: "danger",
          detail:
            "This diagram is no longer available. Return to the workspace to continue.",
          action: null,
        };
      }
      if (snapshot.unavailableReason === "access-revoked") {
        return {
          kind: "unavailable",
          text: "Access removed",
          tone: "danger",
          detail:
            "You no longer have access to this workspace. Return to your workspaces to continue.",
          action: null,
        };
      }
      if (
        snapshot.unavailableReason === "join-failed" &&
        snapshot.unavailableCode === "NOT_FOUND"
      ) {
        return {
          kind: "unavailable",
          text: "Diagram unavailable",
          tone: "danger",
          detail: "Diagram not found or you do not have access.",
          action: null,
        };
      }
      if (snapshot.unavailableReason === "session-unavailable") {
        return {
          kind: "session",
          text: "Sign in to continue",
          tone: "danger",
          detail: "Your session ended. Sign in again to keep editing.",
          action: null,
        };
      }
      return {
        kind: "unavailable",
        text: "Offline — editing paused",
        tone: "danger",
        detail: snapshot.canReconnect
          ? "Reconnecting did not succeed. The last confirmed diagram stays visible in read-only mode. Retry to reconnect."
          : (snapshot.unavailableMessage ?? "Live updates are unavailable."),
        action: snapshot.canReconnect ? "retry" : null,
      };
    }
    case "resync-required":
      return {
        kind: "resync",
        text: "Out of sync — resync needed",
        tone: "warning",
        detail: resyncDetail(snapshot.resyncReason),
        action: snapshot.canResync ? "resync" : null,
      };
    case "ready": {
      if (snapshot.error) {
        const error = snapshot.error;
        if (error.kind === "conflict") {
          return {
            kind: "conflict",
            text: "Not saved — conflict",
            tone: "danger",
            detail: error.message,
            action: snapshot.canResync ? "resync" : null,
          };
        }
        if (error.kind === "invalid" || error.kind === "denied") {
          return {
            kind: "conflict",
            text: "Not saved",
            tone: "danger",
            detail: error.message,
            action: snapshot.canResync ? "resync" : null,
          };
        }
        if (error.kind === "session") {
          return {
            kind: "session",
            text: "Sign in to continue",
            tone: "danger",
            detail: error.message,
            action: null,
          };
        }
        return {
          kind: "not-confirmed",
          text: "Not confirmed",
          tone: "warning",
          detail: error.message,
          action: snapshot.canResync ? "resync" : null,
        };
      }
      if (snapshot.pendingCount > 0) {
        return {
          kind: "saving",
          text: "Saving…",
          tone: "warning",
          detail: null,
          action: null,
        };
      }
      if (snapshot.saved) {
        return {
          kind: "saved",
          text: "Saved",
          tone: "success",
          detail: null,
          action: null,
        };
      }
      return {
        kind: "live",
        text: "Live",
        tone: "success",
        detail: null,
        action: null,
      };
    }
  }
}
