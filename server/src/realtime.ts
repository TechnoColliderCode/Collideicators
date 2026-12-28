import type { IncomingMessage, Server as HttpServer } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { getUserByToken } from "./auth.js";

interface Client extends WebSocket {
  userId?: string;
  alive?: boolean;
  identifyTimer?: NodeJS.Timeout;
}

const connections = new Map<string, Set<Client>>();

let wss: WebSocketServer | null = null;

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
      const message = payload as { op?: unknown; token?: unknown };
      if (!ws.userId && message.op === "identify" && typeof message.token === "string") {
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
        return;
      }
      // Calls and other live features will send ops here later. Unknown ops are ignored.
    });

    ws.on("close", () => {
      if (ws.identifyTimer) {
        clearTimeout(ws.identifyTimer);
      }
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

const send = (ws: Client, event: unknown): void => {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(event));
  }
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
