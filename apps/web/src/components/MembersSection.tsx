import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { WorkspaceMember, WorkspaceRole } from "@parley/shared";
import { useAuth } from "../auth/AuthContext.tsx";
import type { ApiError, ApiResult } from "../api/client.ts";
import { useWorkspaces } from "../workspaces/WorkspaceContext.tsx";
import {
  canAddMembers,
  canRemoveWorkspaceMember,
  formatWorkspaceUpdatedAt,
  isRetryableError,
  memberListErrorMessage,
  memberRoleLabel,
} from "../workspaces/presentation.ts";
import { AddMemberDialog } from "./AddMemberDialog.tsx";
import { FormAlert } from "./FormAlert.tsx";
import { RemoveMemberDialog } from "./RemoveMemberDialog.tsx";

export type MembersState =
  | { status: "loading" }
  | { status: "ready"; members: WorkspaceMember[] }
  | { status: "error"; error: ApiError };

export function MembersDisclosure({
  workspaceId,
  workspaceName,
  role,
  state,
  currentUserId,
  onAdded,
  onRemoved,
  onRemove,
  onRetry,
  fallbackFocusRef,
}: {
  workspaceId: string;
  workspaceName: string;
  role: WorkspaceRole;
  state: MembersState;
  currentUserId: string | undefined;
  onAdded: (member: WorkspaceMember) => void;
  onRemoved: (userId: string) => void;
  onRemove: (userId: string) => Promise<ApiResult<void>>;
  onRetry: () => void;
  fallbackFocusRef?: { readonly current: HTMLElement | null } | undefined;
}) {
  return (
    <section aria-label="Members">
      <details className="group">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-control text-section text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
          <ChevronRight
            className="h-4 w-4 shrink-0 text-text-secondary group-open:rotate-90"
            aria-hidden="true"
          />
          <span>Members</span>
        </summary>

        <div className="mt-4">
          {state.status === "ready" && canAddMembers(role) ? (
            <div className="mb-4 flex justify-end">
              <AddMemberDialog
                workspaceId={workspaceId}
                onAdded={onAdded}
                fallbackFocusRef={fallbackFocusRef}
              />
            </div>
          ) : null}

          {state.status === "loading" ? (
            <div
              className="rounded-control border border-border-subtle bg-surface-panel px-5 py-5"
              role="status"
              aria-live="polite"
              aria-busy="true"
            >
              <p className="text-body text-text-secondary">Loading members…</p>
              <div className="mt-4 space-y-3" aria-hidden="true">
                {[0, 1].map((row) => (
                  <div
                    key={row}
                    className="h-5 rounded-control bg-surface-muted"
                  />
                ))}
              </div>
            </div>
          ) : null}

          {state.status === "error" ? (
            <div>
              <FormAlert
                message={memberListErrorMessage(state.error)}
                {...(isRetryableError(state.error)
                  ? { retryAction: onRetry }
                  : {})}
              />
            </div>
          ) : null}

          {state.status === "ready" && state.members.length === 0 ? (
            <div className="rounded-control border border-border-subtle bg-surface-panel px-5 py-8">
              <h3 className="text-section text-text-primary">No members yet</h3>
              <p className="mt-2 max-w-[560px] text-body text-text-secondary">
                Members of this workspace will appear here.
              </p>
            </div>
          ) : null}

          {state.status === "ready" && state.members.length > 0 ? (
            <ul className="rounded-control border border-border-subtle bg-surface-panel">
              {state.members.map((member) => {
                const isSelf = member.userId === currentUserId;
                return (
                  <li
                    key={member.userId}
                    className="border-t border-border-subtle first:border-t-0"
                  >
                    <div className="grid grid-cols-1 gap-2 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_8rem_10rem_auto] sm:items-baseline sm:gap-4">
                      <div className="min-w-0">
                        <p className="break-words text-body font-semibold text-text-primary">
                          <span className="sr-only">Member </span>
                          {member.displayName}
                          {isSelf ? " (you)" : ""}
                        </p>
                        <p className="break-words text-body text-text-secondary">
                          {member.email}
                        </p>
                      </div>
                      <p className="text-body text-text-secondary">
                        <span className="sr-only">Role </span>
                        {memberRoleLabel(member.role)}
                      </p>
                      <p className="whitespace-nowrap text-body text-text-secondary">
                        <span className="not-sr-only sm:sr-only">Joined </span>
                        <time dateTime={member.joinedAt}>
                          {formatWorkspaceUpdatedAt(member.joinedAt)}
                        </time>
                      </p>
                      {canRemoveWorkspaceMember(role, member.role) ? (
                        <div className="flex items-center sm:justify-self-end">
                          <RemoveMemberDialog
                            workspaceName={workspaceName}
                            memberName={member.displayName}
                            memberEmail={member.email}
                            onRemove={() => onRemove(member.userId)}
                            onRemoved={() => onRemoved(member.userId)}
                            fallbackFocusRef={fallbackFocusRef}
                          />
                        </div>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      </details>
    </section>
  );
}

/**
 * Independent member register for one workspace. Owner-only controls appear
 * only once the section is ready; ordinary members see the list without any
 * management action or explanation.
 */
export function MembersSection({
  workspaceId,
  workspaceName,
  role,
  fallbackFocusRef,
}: {
  workspaceId: string;
  workspaceName: string;
  role: WorkspaceRole;
  fallbackFocusRef?: { readonly current: HTMLElement | null } | undefined;
}) {
  const { listMembers, removeMember } = useWorkspaces();
  const auth = useAuth();
  const [state, setState] = useState<MembersState>({ status: "loading" });
  const [reloadGeneration, setReloadGeneration] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setState({ status: "loading" });

    void listMembers(workspaceId, controller.signal).then((result) => {
      if (!active) {
        return;
      }
      if (!result.ok) {
        // A 401 is routed to the shared expiry path; never flash protected or
        // error content for a session that is ending.
        if (result.error.status === 401) {
          return;
        }
        setState({ status: "error", error: result.error });
        return;
      }
      setState({ status: "ready", members: result.data });
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [listMembers, reloadGeneration, workspaceId]);

  function handleAdded(member: WorkspaceMember) {
    // Update the list in place from the server-returned member; no reload and
    // no refetch.
    setState((current) =>
      current.status !== "ready"
        ? current
        : {
            status: "ready",
            members: [
              ...current.members.filter(
                (existing) => existing.userId !== member.userId,
              ),
              member,
            ],
          },
    );
  }

  function handleRemoved(userId: string) {
    // Remove the row only after the server confirms removal; failures keep the
    // member listed. Move focus to the workspace heading because the row and
    // its opener are gone.
    setState((current) =>
      current.status !== "ready"
        ? current
        : {
            status: "ready",
            members: current.members.filter(
              (member) => member.userId !== userId,
            ),
          },
    );
    window.requestAnimationFrame(() => {
      fallbackFocusRef?.current?.focus();
    });
  }

  return (
    <MembersDisclosure
      workspaceId={workspaceId}
      workspaceName={workspaceName}
      role={role}
      state={state}
      currentUserId={auth.user?.id}
      onAdded={handleAdded}
      onRemoved={handleRemoved}
      onRemove={(userId) => removeMember(workspaceId, userId)}
      onRetry={() => setReloadGeneration((value) => value + 1)}
      fallbackFocusRef={fallbackFocusRef}
    />
  );
}
