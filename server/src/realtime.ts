import { randomBytes } from "node:crypto";
import type { IncomingMessage, Server as HttpServer } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { getUserByToken } from "./auth.js";
import { query, queryOne } from "./db.js";
import {
  channelServerId,
  conversationParticipantIds,
  isConversationParticipant,
  isServerMember,
  serverMemberIds,
} from "./state.js";

interface Client extends WebSocket {
  userId?: string;
  sessionId: string;
  room?: string;
  alive?: boolean;
  identifyTimer?: NodeJS.Timeout;
}

interface PeerInfo {
  sessionId: string;
  userId: string;
}

interface CallStatePayload {
  cameraOn: boolean;
  screenOn: boolean;
  muted: boolean;
}

interface SignalPayload {
  description?: { type: "offer" | "answer"; sdp: string };
  candidate?: {
    candidate: string;
    sdpMid?: string | null;
    sdpMLineIndex?: number | null;
    usernameFragment?: string | null;
  };
}

type RoomKind = "channel" | "conversation" | "meeting";

interface ParsedRoom {
  kind: RoomKind;
  id: string;
}

const connections = new Map<string, Set<Client>>();
/** room key -> sessionId -> socket */
const callRooms = new Map<string, Map<string, Client>>();

let wss: WebSocketServer | null = null;

const parseRoom = (raw: unknown): ParsedRoom | null => {
  if (typeof raw !== "string" || raw.length > 120) {
    return null;
  }
  const index = raw.indexOf(":");
  if (index < 0) {
    return null;
  }
  const kind = raw.slice(0, index);
  const id = raw.slice(index + 1);
  if (kind !== "channel" && kind !== "conversation" && kind !== "meeting") {
    return null;
  }
  if (!/^[a-z]+_[A-Za-z0-9]{4,80}$/.test(id)) {
    return null;
  }
  return { kind, id };
};

const roomAudience = (room: ParsedRoom): string[] | null => {
  if (room.kind === "channel") {
    const serverId = channelServerId(room.id);
    return serverId ? serverMemberIds(serverId) : null;
  }
  if (room.kind === "conversation") {
    const exists = queryOne<{ id: string }>("SELECT id FROM conversations WHERE id = ?", [room.id]);
    return exists ? conversationParticipantIds(room.id) : null;
  }
  const meeting = queryOne<{ id: string; host_id: string }>(
    "SELECT id, host_id FROM meetings WHERE id = ?",
    [room.id],
  );
  if (!meeting) {
    return null;
  }
  const ids = query<{ user_id: string }>(
    "SELECT user_id FROM meeting_participants WHERE meeting_id = ?",
    [room.id],
  ).map((row) => row.user_id);
  return ids.includes(meeting.host_id) ? ids : [meeting.host_id, ...ids];
};

const canUseRoom = (userId: string, room: ParsedRoom): boolean => {
  if (room.kind === "channel") {
    const serverId = channelServerId(room.id);
    return Boolean(serverId && isServerMember(serverId, userId));
  }
  if (room.kind === "conversation") {
    return isConversationParticipant(room.id, userId);
  }
  const audience = roomAudience(room);
  return Boolean(audience?.includes(userId));
};

const send = (ws: Client, event: unknown): void => {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(event));
  }
};

const broadcastCallPresence = (roomKey: string): void => {
  const parsed = parseRoom(roomKey);
  if (!parsed) {
    return;
  }
  const audience = roomAudience(parsed);
  if (!audience) {
    return;
  }
  const members = callRooms.get(roomKey);
  const userIds = members ? [...new Set([...members.values()].map((ws) => ws.userId).filter(Boolean))] : [];
  notifyUsers(audience, {
    type: "call:presence",
    room: roomKey,
    userIds: userIds as string[],
  });
};

const leaveCallRoom = (ws: Client): void => {
  const roomKey = ws.room;
  if (!roomKey) {
    return;
  }
  ws.room = undefined;
  const members = callRooms.get(roomKey);
  if (!members) {
    return;
  }
  members.delete(ws.sessionId);
  if (members.size === 0) {
    callRooms.delete(roomKey);
  } else {
    for (const peer of members.values()) {
      send(peer, {
        type: "call:peer-left",
        room: roomKey,
        sessionId: ws.sessionId,
        userId: ws.userId,
      });
    }
  }
  broadcastCallPresence(roomKey);
};

const sanitizeSignal = (data: unknown): SignalPayload | null => {
  if (typeof data !== "object" || data === null) {
    return null;
  }
  const raw = data as { description?: unknown; candidate?: unknown };
  const out: SignalPayload = {};
  if (typeof raw.description === "object" && raw.description !== null) {
    const description = raw.description as { type?: unknown; sdp?: unknown };
    if (
      (description.type === "offer" || description.type === "answer") &&
      typeof description.sdp === "string" &&
      description.sdp.length > 0 &&
      description.sdp.length <= 20_000
    ) {
      out.description = { type: description.type, sdp: description.sdp };
    }
  }
  if (typeof raw.candidate === "object" && raw.candidate !== null) {
    const candidate = raw.candidate as {
      candidate?: unknown;
      sdpMid?: unknown;
      sdpMLineIndex?: unknown;
      usernameFragment?: unknown;
    };
    if (typeof candidate.candidate === "string" && candidate.candidate.length <= 2_000) {
      out.candidate = {
        candidate: candidate.candidate,
        sdpMid: typeof candidate.sdpMid === "string" ? candidate.sdpMid : null,
        sdpMLineIndex: typeof candidate.sdpMLineIndex === "number" ? candidate.sdpMLineIndex : null,
        usernameFragment: typeof candidate.usernameFragment === "string" ? candidate.usernameFragment : null,
      };
    }
  }
  return out.description || out.candidate ? out : null;
};

const sanitizeState = (raw: unknown): CallStatePayload | null => {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const state = raw as { cameraOn?: unknown; screenOn?: unknown; muted?: unknown };
  return {
    cameraOn: Boolean(state.cameraOn),
    screenOn: Boolean(state.screenOn),
    muted: Boolean(state.muted),
  };
};

const handleCallOp = (ws: Client, message: Record<string, unknown>): boolean => {
  if (typeof message.op !== "string" || !message.op.startsWith("call:")) {
    return false;
  }
  if (!ws.userId) {
    return true;
  }
  switch (message.op) {
    case "call:join": {
      const parsed = parseRoom(message.room);
      if (!parsed) {
        send(ws, { type: "call:error", error: "Invalid call room." });
        return true;
      }
      const roomKey = `${parsed.kind}:${parsed.id}`;
      if (!canUseRoom(ws.userId, parsed)) {
        send(ws, { type: "call:error", error: "You do not have access to that call." });
        return true;
      }
      if (ws.room) {
        leaveCallRoom(ws);
      }
      const members = callRooms.get(roomKey) ?? new Map<string, Client>();
      const existing: PeerInfo[] = [...members.values()]
        .map((peer) => ({ sessionId: peer.sessionId, userId: peer.userId ?? "" }))
        .filter((peer) => peer.userId);
      ws.room = roomKey;
      members.set(ws.sessionId, ws);
      callRooms.set(roomKey, members);
      send(ws, { type: "call:peers", room: roomKey, self: ws.sessionId, peers: existing });
      for (const peer of members.values()) {
        if (peer !== ws) {
          send(peer, {
            type: "call:peer-joined",
            room: roomKey,
            peer: { sessionId: ws.sessionId, userId: ws.userId },
          });
        }
      }
      broadcastCallPresence(roomKey);
      return true;
    }
    case "call:leave": {
      leaveCallRoom(ws);
      return true;
    }
    case "call:signal": {
      if (!ws.room) {
        return true;
      }
      const to = typeof message.to === "string" ? message.to : "";
      const target = callRooms.get(ws.room)?.get(to);
      if (!target) {
        return true;
      }
      const data = sanitizeSignal(message.data);
      if (!data) {
        return true;
      }
      send(target, {
        type: "call:signal",
        room: ws.room,
        from: ws.sessionId,
        userId: ws.userId,
        data,
      });
      return true;
    }
    case "call:state": {
      if (!ws.room) {
        return true;
      }
      const state = sanitizeState(message.state);
      const members = callRooms.get(ws.room);
      if (!state || !members) {
        return true;
      }
      for (const peer of members.values()) {
        if (peer !== ws) {
          send(peer, {
            type: "call:state",
            room: ws.room,
            from: ws.sessionId,
            userId: ws.userId,
            state,
          });
        }
      }
      return true;
    }
    default:
      return true;
  }
};

export const attachRealtime = (server: HttpServer): void => {
  wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    let pathname = "";
    try {
      pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== "/ws" || !wss) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss?.emit("connection", ws, request);
    });
  });

  wss.on("connection", (raw) => {
    const ws = raw as Client;
    ws.sessionId = randomBytes(12).toString("hex");
    ws.alive = true;
    ws.on("pong", () => {
      ws.alive = true;
    });

    // The client must identify within 10 seconds. Tokens are sent in a message, never in the URL.
    ws.identifyTimer = setTimeout(() => {
      if (!ws.userId) {
        ws.close(4004, "Not identified");
      }
    }, 10_000);

    ws.on("message", (data) => {
      let payload: unknown;
      try {
        payload = JSON.parse(String(data));
      } catch {
        return;
      }
      if (typeof payload !== "object" || payload === null) {
        return;
      }
      const message = payload as Record<string, unknown>;
      if (!ws.userId) {
        if (message.op === "identify" && typeof message.token === "string") {
          const user = getUserByToken(message.token);
          if (!user) {
            ws.close(4004, "Invalid session");
            return;
          }
          ws.userId = user.id;
          if (ws.identifyTimer) {
            clearTimeout(ws.identifyTimer);
          }
          const set = connections.get(user.id) ?? new Set<Client>();
          set.add(ws);
          connections.set(user.id, set);
          ws.send(JSON.stringify({ type: "ready" }));
        }
        return;
      }
      handleCallOp(ws, message);
    });

    ws.on("close", () => {
      if (ws.identifyTimer) {
        clearTimeout(ws.identifyTimer);
      }
      leaveCallRoom(ws);
      if (ws.userId) {
        const set = connections.get(ws.userId);
        set?.delete(ws);
        if (set && set.size === 0) {
          connections.delete(ws.userId);
        }
      }
    });
  });

  const heartbeat = setInterval(() => {
    for (const set of connections.values()) {
      for (const ws of set) {
        if (!ws.alive) {
          ws.terminate();
          continue;
        }
        ws.alive = false;
        ws.ping();
      }
    }
  }, 30_000);
  heartbeat.unref();
};

/** Sends the current call presence to everyone who can now see the room (for example after a call invite). */
export const refreshCallPresence = (roomKey: string): void => {
  broadcastCallPresence(roomKey);
};

export const notifyUsers = (userIds: Iterable<string>, event: unknown): void => {
  for (const userId of new Set(userIds)) {
    const set = connections.get(userId);
    if (!set) {
      continue;
    }
    for (const ws of set) {
      send(ws, event);
    }
  }
};

export const notifyAll = (event: unknown): void => {
  for (const set of connections.values()) {
    for (const ws of set) {
      send(ws, event);
    }
  }
};
