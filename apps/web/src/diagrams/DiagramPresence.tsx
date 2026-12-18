import { useViewport } from "@xyflow/react";
import type { PointerEventHandler } from "react";
import { EditorDisclosure } from "../components/EditorDisclosure.tsx";
import type { Participant } from "@parley/shared";

const presenceColors = ["#1d5fa7", "#963b72", "#206b53", "#925018", "#6444a5"];

export function presenceColor(userId: string): string {
  const hash = [...userId].reduce(
    (value, character) => (value * 31 + character.charCodeAt(0)) >>> 0,
    0,
  );
  return presenceColors[hash % presenceColors.length]!;
}

export function ParticipantList({
  participants,
  userId,
  onPointerDown,
}: {
  participants: readonly Participant[];
  userId: string;
  onPointerDown: PointerEventHandler<HTMLElement>;
}) {
  const accounts = new Map(
    participants.map((participant) => [participant.userId, participant]),
  );
  return (
    <EditorDisclosure
      label={`People (${accounts.size})`}
      onPointerDown={onPointerDown}
    >
      {accounts.size === 0 ? (
        <p>No connected participants.</p>
      ) : (
        <ul
          aria-label="Connected participants"
          className="flex max-h-16 max-w-full flex-wrap items-center gap-x-3 gap-y-1 overflow-auto text-helper text-text-secondary"
        >
          {[...accounts.values()].map((participant) => (
            <li
              key={participant.userId}
              className="flex min-w-0 items-center gap-1.5"
            >
              <span
                aria-hidden="true"
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: presenceColor(participant.userId) }}
              />
              <bdi className="break-all">{participant.displayName}</bdi>
              {participant.userId === userId ? <span>(you)</span> : null}
            </li>
          ))}
        </ul>
      )}
    </EditorDisclosure>
  );
}

export function PresenceCursors({
  participants,
}: {
  participants: readonly Participant[];
}) {
  const viewport = useViewport();
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[3] overflow-hidden"
    >
      {participants.map(({ connectionId, userId, displayName, cursor }) => {
        if (!cursor) {
          return null;
        }
        const color = presenceColor(userId);
        return (
          <div
            key={connectionId}
            className="absolute left-0 top-0"
            style={{
              transform: `translate(${cursor.x * viewport.zoom + viewport.x}px, ${cursor.y * viewport.zoom + viewport.y}px)`,
            }}
          >
            <span
              className="block h-3 w-3"
              style={{
                backgroundColor: color,
                clipPath: "polygon(0 0, 100% 65%, 45% 67%, 26% 100%)",
              }}
            />
            <bdi
              className="ml-2 block max-w-40 truncate rounded-control px-1.5 py-0.5 text-helper text-white"
              style={{ backgroundColor: color }}
            >
              {displayName}
            </bdi>
          </div>
        );
      })}
    </div>
  );
}
