import { useEffect, useState } from "react";
import type { WorkspaceMember, WorkspaceRole } from "@parley/shared";
import { useAuth } from "../auth/AuthContext.tsx";
import type { ApiError } from "../api/client.ts";
import { useWorkspaces } from "../workspaces/WorkspaceContext.tsx";
import {
  canAddMembers,
  formatWorkspaceUpdatedAt,
  isRetryableError,
  memberListErrorMessage,
  memberRoleLabel,
} from "../workspaces/presentation.ts";
import { AddMemberDialog } from "./AddMemberDialog.tsx";
import { FormAlert } from "./FormAlert.tsx";

type MembersState =
  | { status: "loading" }
  | { status: "ready"; members: WorkspaceMember[] }
  | { status: "error"; error: ApiError };

/**
 * Independent member register for one workspace. The Add member control is
 * rendered only for the owner once the section is ready; ordinary members
 * see the list without any control or explanation.
 */
export function MembersSection({
  workspaceId,
  role,
}: {
  workspaceId: string;
  role: WorkspaceRole;
}) {
  const { listMembers } = useWorkspaces();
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

  return (
    <section aria-labelledby="members-heading">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 id="members-heading" className="text-section text-text-primary">
          Members
        </h2>
        {state.status === "ready" && canAddMembers(role) ? (
          <AddMemberDialog workspaceId={workspaceId} onAdded={handleAdded} />
        ) : null}
      </div>

      {state.status === "loading" ? (
        <div className="mt-4" role="status" aria-live="polite" aria-busy="true">
          <p className="text-body text-text-secondary">Loading members…</p>
          <div
            className="mt-3 border-y border-border-subtle"
            aria-hidden="true"
          >
            {[0, 1].map((row) => (
              <div
                key={row}
                className="h-[61px] border-b border-border-subtle bg-surface-muted/50 last:border-b-0"
              />
            ))}
          </div>
        </div>
      ) : null}

      {state.status === "error" ? (
        <div className="mt-4">
          <FormAlert
            message={memberListErrorMessage(state.error)}
            {...(isRetryableError(state.error)
              ? { retryAction: () => setReloadGeneration((value) => value + 1) }
              : {})}
          />
        </div>
      ) : null}

      {state.status === "ready" && state.members.length === 0 ? (
        <div className="mt-4 border-y border-border-subtle py-8">
          <h3 className="text-section text-text-primary">No members yet</h3>
          <p className="mt-2 max-w-[560px] text-body text-text-secondary">
            Members of this workspace will appear here.
          </p>
        </div>
      ) : null}

      {state.status === "ready" && state.members.length > 0 ? (
        <div className="mt-4">
          <div
            className="hidden grid-cols-[minmax(0,1fr)_8rem_10rem] gap-4 border-b border-border-subtle pb-2 text-helper font-medium text-text-secondary sm:grid"
            aria-hidden="true"
          >
            <span>Member</span>
            <span>Role</span>
            <span>Joined</span>
          </div>
          <ul className="border-b border-border-subtle">
            {state.members.map((member) => {
              const isSelf = member.userId === auth.user?.id;
              return (
                <li
                  key={member.userId}
                  className="grid gap-2 border-t border-border-subtle py-4 first:border-t-0 sm:grid-cols-[minmax(0,1fr)_8rem_10rem] sm:items-center sm:gap-4"
                >
                  <div className="min-w-0">
                    <p className="break-words text-body text-text-primary">
                      <span className="sr-only">Member </span>
                      {member.displayName}
                      {isSelf ? " (you)" : ""}
                    </p>
                    <p className="break-words text-helper text-text-secondary">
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
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
