import type {
  DiagramDocument,
  Participant,
  PresenceState,
  RealtimeServerMessage,
} from "@parley/shared";
import { REALTIME_DIAGRAM_DELETED_CLOSE_CODE } from "./protocol.ts";

export type RoomMember = {
  send(message: RealtimeServerMessage): void;
  close(code: number, reason: string): void;
};

type RoomState = {
  members: Set<RoomMember>;
  participants: Map<RoomMember, Participant>;
  tail: Promise<void>;
  pending: number;
};

/**
 * In-memory diagram rooms. Each diagram has one serial queue: joins read the
 * authoritative snapshot, operations commit and broadcast, and leaves run in
 * that order. Serializing per diagram keeps broadcasts in commit order and
 * makes the snapshot-to-live transition atomic for socket clients.
 *
 * HTTP PUT does not pass through this queue and is not broadcast, so a save
 * can create a version gap. The wire contract exposes the gap through the
 * broadcast version; clients resync by rejoining.
 */
export class DiagramRoomHub {
  private rooms = new Map<string, RoomState>();

  private getRoom(diagramId: string): RoomState {
    let room = this.rooms.get(diagramId);
    if (!room) {
      room = {
        members: new Set(),
        participants: new Map(),
        tail: Promise.resolve(),
        pending: 0,
      };
      this.rooms.set(diagramId, room);
    }
    return room;
  }

  /**
   * Runs one task exclusively for a diagram. A failed task never blocks later
   * tasks because the queue tail is released in a finally block.
   */
  async run<Result>(
    diagramId: string,
    task: (room: RoomState) => Promise<Result>,
  ): Promise<Result> {
    const room = this.getRoom(diagramId);
    room.pending += 1;
    const previous = room.tail;
    let release!: () => void;
    room.tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous.catch(() => undefined);
    try {
      return await task(room);
    } finally {
      room.pending -= 1;
      release();
      this.cleanupIfEmpty(diagramId, room);
    }
  }

  join(diagramId: string, member: RoomMember): void {
    this.getRoom(diagramId).members.add(member);
  }

  joinPresence(
    diagramId: string,
    member: RoomMember,
    participant: Participant,
  ): void {
    const room = this.rooms.get(diagramId);
    if (!room?.members.has(member)) {
      return;
    }
    room.participants.set(member, participant);
    member.send({
      type: "participants",
      diagramId,
      selfConnectionId: participant.connectionId,
      participants: [...room.participants.values()],
    });
    for (const peer of room.members) {
      if (peer !== member) {
        peer.send({ type: "participant", diagramId, participant });
      }
    }
  }

  updatePresence(
    diagramId: string,
    member: RoomMember,
    presence: PresenceState,
  ): void {
    const room = this.rooms.get(diagramId);
    const current = room?.participants.get(member);
    if (!room || !current) {
      return;
    }
    const participant = { ...current, ...presence };
    room.participants.set(member, participant);
    this.broadcast(diagramId, { type: "participant", diagramId, participant });
  }

  prunePresence(diagramId: string, document: DiagramDocument): void {
    const room = this.rooms.get(diagramId);
    if (!room?.participants.size) {
      return;
    }
    const nodes = new Set(document.nodes.map((node) => node.id));
    const edges = new Set(document.edges.map((edge) => edge.id));
    for (const [member, participant] of room.participants) {
      const nodeIds = participant.nodeIds.filter((id) => nodes.has(id));
      const edgeIds = participant.edgeIds.filter((id) => edges.has(id));
      if (
        nodeIds.length !== participant.nodeIds.length ||
        edgeIds.length !== participant.edgeIds.length
      ) {
        this.updatePresence(diagramId, member, {
          cursor: participant.cursor,
          nodeIds,
          edgeIds,
        });
      }
    }
  }

  leave(diagramId: string, member: RoomMember): void {
    const room = this.rooms.get(diagramId);
    if (!room) {
      return;
    }
    room.members.delete(member);
    const participant = room.participants.get(member);
    if (participant) {
      room.participants.delete(member);
      this.broadcast(diagramId, {
        type: "participant-left",
        diagramId,
        connectionId: participant.connectionId,
      });
    }
    this.cleanupIfEmpty(diagramId, room);
  }

  broadcast(diagramId: string, message: RealtimeServerMessage): void {
    const room = this.rooms.get(diagramId);
    if (!room) {
      return;
    }
    // Copy the set so a send failure or close during iteration cannot skip a
    // remaining member.
    for (const member of [...room.members]) {
      member.send(message);
    }
  }

  /**
   * Ends one diagram's live room after a committed deletion. Every member
   * receives a terminal DELETED error and the room is removed from the hub so
   * later joins and queued operations cannot revive it. A failed deletion
   * never calls this method, so existing clients stay connected.
   */
  evictDiagram(
    diagramId: string,
    message = "Diagram no longer available.",
  ): void {
    const room = this.rooms.get(diagramId);
    if (!room) {
      return;
    }
    this.rooms.delete(diagramId);
    const members = [...room.members];
    room.members.clear();
    room.participants.clear();
    for (const member of members) {
      member.send({
        type: "error",
        opId: null,
        error: { code: "DELETED", message },
      });
      member.close(REALTIME_DIAGRAM_DELETED_CLOSE_CODE, "Diagram deleted");
    }
  }

  private cleanupIfEmpty(diagramId: string, room: RoomState): void {
    if (
      room.members.size === 0 &&
      room.pending === 0 &&
      this.rooms.get(diagramId) === room
    ) {
      this.rooms.delete(diagramId);
    }
  }

  roomCount(): number {
    return this.rooms.size;
  }

  memberCount(diagramId: string): number {
    return this.rooms.get(diagramId)?.members.size ?? 0;
  }

  closeAll(): void {
    const rooms = [...this.rooms.values()];
    this.rooms.clear();
    for (const room of rooms) {
      for (const member of [...room.members]) {
        member.close(1001, "Server shutting down");
      }
    }
  }
}
