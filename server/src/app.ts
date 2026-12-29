import { createHmac, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import {
  currentUser,
  createSession,
  deleteSession,
  dummyPasswordCheck,
  extractBearer,
  hashPassword,
  requireAuth,
  verifyPassword,
} from "./auth.js";
import type { UserRow } from "./auth.js";
import { createId, now, query, queryOne, run } from "./db.js";
import {
  clearLoginFailures,
  loginLockRemaining,
  rateLimit,
  recordLoginFailure,
} from "./rateLimit.js";
import { notifyAll, notifyUsers, refreshCallPresence } from "./realtime.js";
import {
  ALLOWED_STATUSES,
  buildState,
  canSeeCommunityPost,
  channelServerId,
  communityMemberIds,
  conversationParticipantIds,
  isConversationParticipant,
  isServerMember,
  listVoiceSessions,
  loadMessage,
  loadPost,
  postVisibleTo,
  serverMemberIds,
} from "./state.js";
import type { MessageDTO } from "./state.js";
import {
  HttpError,
  LIMITS,
  badRequest,
  forbidden,
  isId,
  isRecord,
  notFound,
  optionalString,
  requireString,
} from "./validation.js";

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<void>;

const wrap =
  (handler: AsyncHandler) =>
  (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res, next).catch(next);
  };

const DISABLE_RATE_LIMITS = process.env.DISABLE_RATE_LIMITS === "1";

const limit =
  (name: string, max: number, windowMs: number, keyOf?: (req: Request, res: Response) => string) =>
  (req: Request, res: Response, next: NextFunction): void => {
    if (DISABLE_RATE_LIMITS) {
      next();
      return;
    }
    rateLimit(name, max, windowMs, keyOf)(req, res, next);
  };

const COMMON_PASSWORDS = new Set([
  "password",
  "password1",
  "password123",
  "12345678",
  "123456789",
  "1234567890",
  "qwertyui",
  "qwerty123",
  "abc12345",
  "letmein1",
  "iloveyou",
  "welcome1",
  "admin123",
  "football",
  "monkey12",
  "dragon12",
  "sunshine",
  "princess",
  "trustno1",
  "changeme",
]);

const createInviteCode = (): string =>
  `${randomBytes(3).toString("base64url").slice(0, 4)}${Date.now().toString(36).slice(-4)}`;

const extractInviteCode = (input: string): string => {
  const cleaned = input.trim().split(/[?#]/)[0].replace(/\/+$/, "");
  const marker = cleaned.toLowerCase().indexOf("/invite/");
  const tail = marker >= 0 ? cleaned.slice(marker + "/invite/".length) : cleaned;
  return (tail.split("/").pop() ?? "").trim();
};

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const extractMentions = (content: string): string[] =>
  query<{ id: string; full_name: string }>("SELECT id, full_name FROM users")
    .filter((user) => {
      const firstName = user.full_name.split(" ")[0];
      return new RegExp(`@${escapeRegExp(firstName)}\\b`, "i").test(content);
    })
    .map((user) => user.id);

const findUser = (userId: string): UserRow | null =>
  queryOne<UserRow>("SELECT * FROM users WHERE id = ?", [userId]) ?? null;

const sanitizeUser = (user: UserRow) => ({
  id: user.id,
  fullName: user.full_name,
  email: user.email,
  status: user.status,
  activity: user.activity ?? "",
});

const requirePassword = (password: unknown): string => {
  if (typeof password !== "string") {
    throw badRequest("Password is required.");
  }
  if (password.length < LIMITS.minPassword) {
    throw badRequest(`Password must be at least ${LIMITS.minPassword} characters.`);
  }
  if (password.length > LIMITS.maxPassword) {
    throw badRequest(`Password must be ${LIMITS.maxPassword} characters or fewer.`);
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    throw badRequest("That password is too common. Pick a stronger one.");
  }
  return password;
};

interface TargetRef {
  kind: "channel" | "conversation";
  id: string;
}

const parseTarget = (raw: unknown): TargetRef => {
  if (!isRecord(raw)) {
    throw badRequest("A chat target is required.");
  }
  const kind = raw.kind;
  const id = raw.id;
  if ((kind !== "channel" && kind !== "conversation") || !isId(id)) {
    throw badRequest("Invalid chat target.");
  }
  return { kind, id };
};

const targetAudience = (userId: string, target: TargetRef): string[] => {
  if (target.kind === "channel") {
    const serverId = channelServerId(target.id);
    if (!serverId || !isServerMember(serverId, userId)) {
      throw notFound("Could not find that chat.");
    }
    return serverMemberIds(serverId);
  }
  if (!isConversationParticipant(target.id, userId)) {
    throw notFound("Could not find that chat.");
  }
  return conversationParticipantIds(target.id);
};

const messageAudience = (userId: string, message: MessageDTO): string[] =>
  targetAudience(userId, {
    kind: message.channelId ? "channel" : "conversation",
    id: message.channelId ?? message.conversationId ?? "",
  });

const loadMessageForUser = (userId: string, messageId: unknown): { message: MessageDTO; audience: string[] } => {
  if (!isId(messageId)) {
    throw notFound("Could not find that message.");
  }
  const message = loadMessage(messageId);
  if (!message) {
    throw notFound("Could not find that message.");
  }
  return { message, audience: messageAudience(userId, message) };
};

const mapFriend = (friendId: string) => {
  const row = queryOne<{
    id: string;
    requester_id: string;
    requester_name: string;
    target_id: string;
    target_name: string;
    status: string;
  }>(
    `SELECT f.id, f.requester_id, ru.full_name AS requester_name, f.target_id, tu.full_name AS target_name, f.status
     FROM friends f JOIN users ru ON ru.id = f.requester_id JOIN users tu ON tu.id = f.target_id
     WHERE f.id = ?`,
    [friendId],
  );
  return row
    ? {
        id: row.id,
        requesterId: row.requester_id,
        requesterName: row.requester_name,
        targetId: row.target_id,
        targetName: row.target_name,
        status: row.status,
      }
    : null;
};

const mapConversation = (conversationId: string) => {
  const row = queryOne<{
    id: string;
    name: string;
    type: string;
    last_message: string;
    last_message_time: string | null;
  }>("SELECT id, name, type, last_message, last_message_time FROM conversations WHERE id = ?", [
    conversationId,
  ]);
  if (!row) {
    return null;
  }
  const participants = query<{ user_id: string; full_name: string }>(
    `SELECT cp.user_id, u.full_name FROM conversation_participants cp
     JOIN users u ON u.id = cp.user_id WHERE cp.conversation_id = ?`,
    [conversationId],
  );
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    participantIds: participants.map((item) => item.user_id),
    participantNames: participants.map((item) => item.full_name),
    lastMessage: row.last_message,
    lastMessageTime: row.last_message_time,
  };
};

const mapServer = (serverId: string) => {
  const row = queryOne<{
    id: string;
    name: string;
    color: string;
    owner_id: string;
    invite_code: string;
  }>("SELECT id, name, color, owner_id, invite_code FROM servers WHERE id = ?", [serverId]);
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    ownerId: row.owner_id,
    memberIds: serverMemberIds(row.id),
    inviteCode: row.invite_code,
  };
};

const mapChannel = (channelId: string) => {
  const row = queryOne<{
    id: string;
    server_id: string;
    name: string;
    type: string;
    description: string | null;
    max_participants: number;
  }>("SELECT id, server_id, name, type, description, max_participants FROM channels WHERE id = ?", [
    channelId,
  ]);
  if (!row) {
    return null;
  }
  const count = queryOne<{ count: number }>(
    "SELECT COUNT(*) AS count FROM voice_sessions WHERE channel_id = ?",
    [row.id],
  );
  return {
    id: row.id,
    serverId: row.server_id,
    name: row.name,
    type: row.type,
    ...(row.description ? { description: row.description } : {}),
    participantCount: Number(count?.count ?? 0),
    maxParticipants: row.max_participants,
  };
};

const mapMeeting = (meetingId: string) => {
  const row = queryOne<{ id: string; title: string; starts_at: string; host_id: string }>(
    "SELECT id, title, starts_at, host_id FROM meetings WHERE id = ?",
    [meetingId],
  );
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    title: row.title,
    startsAt: row.starts_at,
    hostId: row.host_id,
    participantIds: query<{ user_id: string }>(
      "SELECT user_id FROM meeting_participants WHERE meeting_id = ?",
      [row.id],
    ).map((item) => item.user_id),
    rsvps: query<{ user_id: string; response: string }>(
      "SELECT user_id, response FROM meeting_rsvps WHERE meeting_id = ? ORDER BY updated_at ASC",
      [row.id],
    ).map((item) => ({ userId: item.user_id, response: item.response })),
  };
};

const broadcastVoice = (): void => {
  notifyAll({ type: "voice", sessions: listVoiceSessions() });
};

const refreshUsers = (userIds: Iterable<string>): void => {
  notifyUsers(userIds, { type: "refresh" });
};

const parseIceServers = (): unknown[] => {
  const raw = process.env.ICE_SERVERS;
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    } catch {
      console.warn("ICE_SERVERS is not valid JSON. Falling back to the default STUN server.");
    }
  }
  return [{ urls: "stun:stun.l.google.com:19302" }];
};

const ICE_SERVERS = parseIceServers();

// TURN relay with time-limited credentials (coturn REST API, RFC draft-uberti-behave-turn-rest-00).
// Set TURN_URLS and TURN_SECRET to turn it on. The secret must match static-auth-secret in coturn.
const TURN_URLS = (process.env.TURN_URLS ?? "")
  .split(",")
  .map((url) => url.trim())
  .filter(Boolean);
const TURN_SECRET = process.env.TURN_SECRET ?? "";
const parsedTurnTtl = Number(process.env.TURN_TTL ?? 3600);
const TURN_TTL_SECONDS = Number.isFinite(parsedTurnTtl)
  ? Math.min(86400, Math.max(60, Math.floor(parsedTurnTtl)))
  : 3600;
const TURN_ENABLED = TURN_URLS.length > 0 && TURN_SECRET.length > 0;

if (TURN_URLS.length > 0 && !TURN_SECRET) {
  console.warn("TURN_URLS is set but TURN_SECRET is missing. TURN relay is off.");
}

const turnIceServers = (userId: string): unknown[] => {
  if (!TURN_ENABLED) {
    return [];
  }
  const expiresAt = Math.floor(Date.now() / 1000) + TURN_TTL_SECONDS;
  const username = `${expiresAt}:${userId}`;
  const credential = createHmac("sha1", TURN_SECRET).update(username).digest("base64");
  return [
    {
      urls: TURN_URLS.length === 1 ? TURN_URLS[0] : TURN_URLS,
      username,
      credential,
    },
  ];
};

const allowedOrigins = (process.env.CLIENT_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

export const createApp = () => {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", "loopback");

  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    if (req.path.startsWith("/api/")) {
      res.setHeader("Cache-Control", "no-store");
    }
    next();
  });

  app.use((req, res, next) => {
    const origin = req.header("origin");
    if (origin && allowedOrigins.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
      res.setHeader("Access-Control-Max-Age", "600");
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: "100kb" }));

  // ---------------------------------------------------------------- auth

  app.post(
    "/api/auth/register",
    limit("register", 20, 60 * 60 * 1000),
    wrap(async (req, res) => {
      const body = isRecord(req.body) ? req.body : {};
      const username = requireString(body.username, LIMITS.minUsername, LIMITS.maxUsername, "Username");
      if (!/^[A-Za-z0-9 _-]+$/.test(username)) {
        throw badRequest("Username can only use letters, numbers, spaces, _ and -.");
      }
      const email = requireString(body.email, 3, LIMITS.maxEmail, "Email").toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw badRequest("Enter a valid email address.");
      }
      const password = requirePassword(body.password);

      if (
        queryOne<{ ok: number }>("SELECT 1 AS ok FROM users WHERE email = ? COLLATE NOCASE", [email])
      ) {
        throw badRequest("That email is already registered.");
      }
      if (
        queryOne<{ ok: number }>("SELECT 1 AS ok FROM users WHERE full_name = ? COLLATE NOCASE", [
          username,
        ])
      ) {
        throw badRequest("That username is already taken.");
      }

      const userId = createId("user");
      const passwordHash = await hashPassword(password);
      run(
        "INSERT INTO users (id, full_name, email, status, password_hash, created_at) VALUES (?, ?, ?, 'online', ?, ?)",
        [userId, username, email, passwordHash, now()],
      );
      const token = createSession(userId);
      res.status(201).json({ ok: true, userId, token });
    }),
  );

  app.post(
    "/api/auth/login",
    limit("login", 60, 15 * 60 * 1000),
    wrap(async (req, res) => {
      const body = isRecord(req.body) ? req.body : {};
      const identifier = requireString(body.identifier, 1, LIMITS.maxEmail, "Email or username").toLowerCase();
      if (typeof body.password !== "string" || body.password.length === 0) {
        throw badRequest("Enter your email and password.");
      }
      const password = body.password;

      const remaining = loginLockRemaining(identifier);
      if (remaining > 0) {
        const seconds = Math.ceil(remaining / 1000);
        res.setHeader("Retry-After", String(seconds));
        throw new HttpError(
          429,
          `Too many failed attempts. Try again in ${seconds} second${seconds === 1 ? "" : "s"}.`,
        );
      }

      const user = queryOne<UserRow>(
        "SELECT * FROM users WHERE email = ? COLLATE NOCASE OR full_name = ? COLLATE NOCASE",
        [identifier, identifier],
      );

      if (!user) {
        await dummyPasswordCheck(password);
        recordLoginFailure(identifier);
        throw new HttpError(401, "Incorrect email or password.");
      }

      const valid = await verifyPassword(password, user.password_hash);
      if (!valid) {
        recordLoginFailure(identifier);
        throw new HttpError(401, "Incorrect email or password.");
      }

      clearLoginFailures(identifier);
      const token = createSession(user.id);
      res.json({ ok: true, userId: user.id, token });
    }),
  );

  app.post("/api/auth/logout", (req, res) => {
    const token = extractBearer(req);
    if (token) {
      deleteSession(token);
    }
    res.json({ ok: true });
  });

  app.get("/api/state", requireAuth, (_req, res) => {
    const user = currentUser(res);
    res.json(buildState(user.id));
  });

  // ---------------------------------------------------------------- users

  app.patch(
    "/api/users/me",
    requireAuth,
    limit("user-write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const body = isRecord(req.body) ? req.body : {};
        const user = currentUser(res);
        let status = user.status;
        let activity = user.activity ?? "";
        let changed = false;
        if (body.status !== undefined) {
          if (typeof body.status !== "string" || !(ALLOWED_STATUSES as readonly string[]).includes(body.status)) {
            throw badRequest("Invalid status.");
          }
          status = body.status;
          changed = true;
        }
        if (body.activity !== undefined) {
          activity = optionalString(body.activity, LIMITS.maxActivity, "Activity").trim();
          changed = true;
        }
        if (!changed) {
          throw badRequest("Nothing to update.");
        }
        run("UPDATE users SET status = ?, activity = ? WHERE id = ?", [status, activity, user.id]);
        notifyAll({ type: "presence", userId: user.id, status, activity });
        res.json({ user: sanitizeUser({ ...user, status, activity }) });
      } catch (error) {
        next(error);
      }
    },
  );

  // ---------------------------------------------------------------- servers

  app.post(
    "/api/servers",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const body = isRecord(req.body) ? req.body : {};
        const name = requireString(body.name, 1, LIMITS.maxServerName, "Server name");
        const serverId = createId("server");
        const timestamp = now();
        run(
          "INSERT INTO servers (id, name, color, owner_id, invite_code, created_at) VALUES (?, ?, ?, ?, ?, ?)",
          [serverId, name, "#6366f1", user.id, createInviteCode(), timestamp],
        );
        run("INSERT INTO server_members (server_id, user_id, joined_at) VALUES (?, ?, ?)", [
          serverId,
          user.id,
          timestamp,
        ]);
        const channelIds: string[] = [];
        for (const [channelName, maxParticipants] of [
          ["general", 25],
          ["lounge", 15],
        ] as const) {
          const channelId = createId("channel");
          run(
            "INSERT INTO channels (id, server_id, name, type, max_participants, created_at) VALUES (?, ?, ?, 'voice', ?, ?)",
            [channelId, serverId, channelName, maxParticipants, timestamp],
          );
          channelIds.push(channelId);
        }
        refreshUsers([user.id]);
        res.status(201).json({
          server: mapServer(serverId),
          channels: channelIds.map(mapChannel).filter(Boolean),
        });
      } catch (error) {
        next(error);
      }
    },
  );

  app.post("/api/servers/join", requireAuth, (req, res, next) => {
    try {
      const user = currentUser(res);
      const body = isRecord(req.body) ? req.body : {};
      if (typeof body.invite !== "string") {
        throw badRequest("Enter an invite link or code.");
      }
      const raw = optionalString(body.invite, LIMITS.maxInviteInput, "Invite");
      const code = extractInviteCode(raw);
      if (!code) {
        res.json({ ok: false, error: "Enter an invite link or code." });
        return;
      }
      const server = queryOne<{ id: string; invite_code: string }>(
        "SELECT id, invite_code FROM servers WHERE invite_code = ? COLLATE NOCASE",
        [code],
      );
      if (!server) {
        res.json({ ok: false, error: "That invite is invalid or has expired." });
        return;
      }
      if (isServerMember(server.id, user.id)) {
        res.json({ ok: false, error: "You are already in that server." });
        return;
      }
      run("INSERT INTO server_members (server_id, user_id, joined_at) VALUES (?, ?, ?)", [
        server.id,
        user.id,
        now(),
      ]);
      refreshUsers(serverMemberIds(server.id));
      res.json({ ok: true, serverId: server.id });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/servers/:serverId/invite/reset", requireAuth, (req, res, next) => {
    try {
      const user = currentUser(res);
      const serverId = req.params.serverId;
      const server = queryOne<{ id: string; owner_id: string }>(
        "SELECT id, owner_id FROM servers WHERE id = ?",
        [serverId],
      );
      if (!server) {
        throw notFound("Could not find that server.");
      }
      if (!isServerMember(server.id, user.id)) {
        throw forbidden();
      }
      if (server.owner_id !== user.id) {
        throw forbidden("Only the server owner can reset the invite code.");
      }
      const inviteCode = createInviteCode();
      run("UPDATE servers SET invite_code = ? WHERE id = ?", [inviteCode, server.id]);
      refreshUsers(serverMemberIds(server.id));
      res.json({ ok: true, inviteCode });
    } catch (error) {
      next(error);
    }
  });

  app.post(
    "/api/channels",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const body = isRecord(req.body) ? req.body : {};
        const serverId = body.serverId;
        if (!isId(serverId)) {
          throw badRequest("Choose a server.");
        }
        if (!isServerMember(serverId, user.id)) {
          throw notFound("Could not find that server.");
        }
        const name = requireString(body.name, 1, LIMITS.maxChannelName, "Channel name");
        const rawMax = body.maxParticipants;
        const maxParticipants =
          rawMax === undefined || rawMax === null || rawMax === "" ? 25 : Number(rawMax);
        if (!Number.isInteger(maxParticipants) || maxParticipants < 2 || maxParticipants > 50) {
          throw badRequest("A channel can hold between 2 and 50 people.");
        }
        const channelId = createId("channel");
        run(
          "INSERT INTO channels (id, server_id, name, type, max_participants, created_at) VALUES (?, ?, ?, 'voice', ?, ?)",
          [channelId, serverId, name, maxParticipants, now()],
        );
        refreshUsers(serverMemberIds(serverId));
        res.status(201).json({ channel: mapChannel(channelId) });
      } catch (error) {
        next(error);
      }
    },
  );

  // ---------------------------------------------------------------- conversations

  const assertUsersExist = (userIds: unknown): string[] => {
    if (!Array.isArray(userIds)) {
      throw badRequest("Select the people to add.");
    }
    const ids = userIds.filter((item): item is string => typeof item === "string");
    if (ids.length !== userIds.length) {
      throw badRequest("Invalid people list.");
    }
    for (const id of ids) {
      if (!isId(id) || !findUser(id)) {
        throw badRequest("Could not find one of those people.");
      }
    }
    return [...new Set(ids)];
  };

  app.post(
    "/api/conversations",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const body = isRecord(req.body) ? req.body : {};
        const selected = assertUsersExist(body.participantIds).filter((id) => id !== user.id);
        if (selected.length === 0) {
          throw badRequest("Select at least one person.");
        }
        const type = selected.length > 1 ? "group" : "direct";
        const total = selected.length + 1;
        if (type === "group" && total > LIMITS.maxGroupParticipants) {
          throw badRequest(`Group chats can have up to ${LIMITS.maxGroupParticipants} members.`);
        }
        const name =
          type === "group"
            ? optionalString(body.name, LIMITS.maxGroupName, "Group name").trim() ||
              selected
                .map((id) => findUser(id)?.full_name ?? "")
                .filter(Boolean)
                .join(", ")
            : "";
        const conversationId = createId("conversation");
        const timestamp = now();
        run(
          "INSERT INTO conversations (id, name, type, created_at) VALUES (?, ?, ?, ?)",
          [conversationId, name, type, timestamp],
        );
        for (const memberId of [user.id, ...selected]) {
          run(
            "INSERT INTO conversation_participants (conversation_id, user_id) VALUES (?, ?)",
            [conversationId, memberId],
          );
        }
        refreshUsers([user.id, ...selected]);
        res.status(201).json(mapConversation(conversationId));
      } catch (error) {
        next(error);
      }
    },
  );

  app.post("/api/conversations/direct", requireAuth, (req, res, next) => {
    try {
      const user = currentUser(res);
      const body = isRecord(req.body) ? req.body : {};
      const otherUserId = body.userId;
      if (!isId(otherUserId) || !findUser(otherUserId)) {
        throw badRequest("Could not find that user.");
      }
      if (otherUserId === user.id) {
        throw badRequest("You cannot start a direct chat with yourself.");
      }
      const existing = queryOne<{ id: string }>(
        `SELECT c.id FROM conversations c
         JOIN conversation_participants a ON a.conversation_id = c.id AND a.user_id = ?
         JOIN conversation_participants b ON b.conversation_id = c.id AND b.user_id = ?
         WHERE c.type = 'direct'
           AND (SELECT COUNT(*) FROM conversation_participants cp WHERE cp.conversation_id = c.id) = 2
         LIMIT 1`,
        [user.id, otherUserId],
      );
      if (existing) {
        res.json(mapConversation(existing.id));
        return;
      }
      const conversationId = createId("conversation");
      run("INSERT INTO conversations (id, name, type, created_at) VALUES (?, '', 'direct', ?)", [
        conversationId,
        now(),
      ]);
      run("INSERT INTO conversation_participants (conversation_id, user_id) VALUES (?, ?)", [
        conversationId,
        user.id,
      ]);
      run("INSERT INTO conversation_participants (conversation_id, user_id) VALUES (?, ?)", [
        conversationId,
        otherUserId,
      ]);
      refreshUsers([user.id, otherUserId]);
      res.status(201).json(mapConversation(conversationId));
    } catch (error) {
      next(error);
    }
  });

  // ---------------------------------------------------------------- messages

  app.post(
    "/api/messages",
    requireAuth,
    limit("messages", 60, 10 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const body = isRecord(req.body) ? req.body : {};
        const target = parseTarget(body.target);
        const audience = targetAudience(user.id, target);
        const content = requireString(body.content, 1, LIMITS.maxMessage, "Message");
        const type =
          body.type === "image" || body.type === "file" || body.type === "voice" ? body.type : "text";
        const fileUrl = optionalString(body.fileUrl, LIMITS.maxFileUrl, "Attachment");
        const isStoredFile = /^\/api\/files\/[a-z]+_[A-Za-z0-9]{4,80}$/.test(fileUrl);
        if (fileUrl && !/^(blob:|https?:\/\/)/i.test(fileUrl) && !isStoredFile) {
          throw badRequest("Invalid attachment link.");
        }
        if (type === "voice" && !isStoredFile) {
          throw badRequest("Voice messages need an audio file.");
        }
        let replyToMessageId: string | null = null;
        if (body.replyToMessageId !== undefined && body.replyToMessageId !== null) {
          if (!isId(body.replyToMessageId)) {
            throw badRequest("Invalid reply target.");
          }
          const original = loadMessage(body.replyToMessageId);
          if (!original) {
            throw badRequest("The message you replied to no longer exists.");
          }
          const sameTarget =
            target.kind === "channel"
              ? original.channelId === target.id
              : original.conversationId === target.id;
          if (!sameTarget) {
            throw badRequest("The message you replied to is in another chat.");
          }
          replyToMessageId = original.id;
        }

        const messageId = createId("message");
        const timestamp = now();
        const mentions = extractMentions(content);
        run(
          `INSERT INTO messages (id, channel_id, conversation_id, sender_id, sender_name, content, type, file_url,
             created_at, mentions, reply_to_message_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            messageId,
            target.kind === "channel" ? target.id : null,
            target.kind === "conversation" ? target.id : null,
            user.id,
            user.full_name,
            content,
            type,
            fileUrl,
            timestamp,
            JSON.stringify(mentions),
            replyToMessageId,
          ],
        );

        const message = loadMessage(messageId);
        let conversation = null;
        if (target.kind === "conversation") {
          run("UPDATE conversations SET last_message = ?, last_message_time = ? WHERE id = ?", [
            content,
            timestamp,
            target.id,
          ]);
          conversation = mapConversation(target.id);
        }
        notifyUsers(audience, { type: "message", message, ...(conversation ? { conversation } : {}) });
        const updatedChannels = target.kind === "channel" ? mapChannel(target.id) : null;
        if (updatedChannels) {
          notifyUsers(audience, { type: "channel", channel: updatedChannels });
        }
        res.status(201).json({ message, ...(conversation ? { conversation } : {}) });
      } catch (error) {
        next(error);
      }
    },
  );

  app.patch(
    "/api/messages/:messageId",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const { message, audience } = loadMessageForUser(user.id, req.params.messageId);
        if (message.senderId !== user.id) {
          throw forbidden("You can only edit your own messages.");
        }
        if (message.unsent) {
          throw badRequest("That message was unsent.");
        }
        const body = isRecord(req.body) ? req.body : {};
        const content = requireString(body.content, 1, LIMITS.maxMessage, "Message");
        run("UPDATE messages SET content = ?, edited_at = ?, mentions = ? WHERE id = ?", [
          content,
          now(),
          JSON.stringify(extractMentions(content)),
          message.id,
        ]);
        const updated = loadMessage(message.id);
        if (updated?.conversationId) {
          run("UPDATE conversations SET last_message = ? WHERE id = ? AND last_message_time = ?", [
            content,
            updated.conversationId,
            message.createdAt,
          ]);
        }
        const conversation = updated?.conversationId ? mapConversation(updated.conversationId) : null;
        notifyUsers(audience, {
          type: "message",
          message: updated,
          ...(conversation ? { conversation } : {}),
        });
        res.json({ message: updated });
      } catch (error) {
        next(error);
      }
    },
  );

  app.delete(
    "/api/messages/:messageId",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const { message, audience } = loadMessageForUser(user.id, req.params.messageId);
        if (message.senderId !== user.id) {
          throw forbidden("You can only unsend your own messages.");
        }
        run("UPDATE messages SET unsent = 1, edited_at = NULL WHERE id = ?", [message.id]);
        run("DELETE FROM message_reactions WHERE message_id = ?", [message.id]);
        const updated = loadMessage(message.id);
        notifyUsers(audience, { type: "message", message: updated });
        res.json({ message: updated });
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/api/messages/:messageId/reactions",
    requireAuth,
    limit("write", 240, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const { message, audience } = loadMessageForUser(user.id, req.params.messageId);
        const body = isRecord(req.body) ? req.body : {};
        const emoji = requireString(body.emoji, 1, LIMITS.maxEmojiLength, "Reaction");
        const existing = queryOne<{ emoji: string }>(
          "SELECT emoji FROM message_reactions WHERE message_id = ? AND user_id = ?",
          [message.id, user.id],
        );
        run("DELETE FROM message_reactions WHERE message_id = ? AND user_id = ?", [
          message.id,
          user.id,
        ]);
        if (!existing || existing.emoji !== emoji) {
          run(
            "INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)",
            [message.id, user.id, emoji, now()],
          );
        }
        const updated = loadMessage(message.id);
        notifyUsers(audience, { type: "message", message: updated });
        res.json({ message: updated });
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/api/messages/:messageId/pin",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const { message, audience } = loadMessageForUser(user.id, req.params.messageId);
        run("UPDATE messages SET pinned = ? WHERE id = ?", [message.pinned ? 0 : 1, message.id]);
        const updated = loadMessage(message.id);
        notifyUsers(audience, { type: "message", message: updated });
        res.json({ message: updated });
      } catch (error) {
        next(error);
      }
    },
  );

  app.post("/api/read", requireAuth, (req, res, next) => {
    try {
      const user = currentUser(res);
      const body = isRecord(req.body) ? req.body : {};
      const key = requireString(body.key, 1, LIMITS.maxReadKey, "Read key");
      const at = now();
      run(
        `INSERT INTO read_state (user_id, key, at) VALUES (?, ?, ?)
         ON CONFLICT(user_id, key) DO UPDATE SET at = excluded.at`,
        [user.id, key, at],
      );
      res.json({ ok: true, at });
    } catch (error) {
      next(error);
    }
  });

  // ---------------------------------------------------------------- friends

  app.post(
    "/api/friends/requests",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const body = isRecord(req.body) ? req.body : {};
        const targetUserId = body.targetUserId;
        if (!isId(targetUserId) || !findUser(targetUserId)) {
          throw badRequest("Could not find that user.");
        }
        if (targetUserId === user.id) {
          throw badRequest("You cannot add yourself as a friend.");
        }
        const existing = queryOne<{ id: string }>(
          `SELECT id FROM friends
           WHERE (requester_id = ? AND target_id = ?) OR (requester_id = ? AND target_id = ?)`,
          [user.id, targetUserId, targetUserId, user.id],
        );
        if (existing) {
          res.json({ friend: mapFriend(existing.id) });
          return;
        }
        const friendId = createId("friend");
        run(
          "INSERT INTO friends (id, requester_id, target_id, status, created_at) VALUES (?, ?, ?, 'pending', ?)",
          [friendId, user.id, targetUserId, now()],
        );
        refreshUsers([user.id, targetUserId]);
        res.status(201).json({ friend: mapFriend(friendId) });
      } catch (error) {
        next(error);
      }
    },
  );

  app.patch(
    "/api/friends/:friendId",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const friend = queryOne<{ id: string; requester_id: string; target_id: string }>(
          "SELECT id, requester_id, target_id FROM friends WHERE id = ?",
          [req.params.friendId],
        );
        if (!friend) {
          throw notFound("Could not find that friend request.");
        }
        if (friend.requester_id !== user.id && friend.target_id !== user.id) {
          throw forbidden();
        }
        const body = isRecord(req.body) ? req.body : {};
        const status = body.status;
        if (status !== "accepted" && status !== "declined" && status !== "pending") {
          throw badRequest("Invalid friend status.");
        }
        run("UPDATE friends SET status = ? WHERE id = ?", [status, friend.id]);
        refreshUsers([friend.requester_id, friend.target_id]);
        res.json({ friend: mapFriend(friend.id) });
      } catch (error) {
        next(error);
      }
    },
  );

  app.delete(
    "/api/friends/:friendId",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const friend = queryOne<{ id: string; requester_id: string; target_id: string }>(
          "SELECT id, requester_id, target_id FROM friends WHERE id = ?",
          [req.params.friendId],
        );
        if (!friend) {
          throw notFound("Could not find that friend request.");
        }
        if (friend.requester_id !== user.id && friend.target_id !== user.id) {
          throw forbidden();
        }
        run("DELETE FROM friends WHERE id = ?", [friend.id]);
        refreshUsers([friend.requester_id, friend.target_id]);
        res.json({ ok: true });
      } catch (error) {
        next(error);
      }
    },
  );

  // ---------------------------------------------------------------- meetings

  app.post(
    "/api/meetings",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const body = isRecord(req.body) ? req.body : {};
        const title = optionalString(body.title, LIMITS.maxMeetingTitle, "Meeting title").trim() || "Quick meeting";
        const startsAt = optionalString(body.startsAt, LIMITS.maxStartsAt, "Start time");
        const requested = assertUsersExist(body.participantIds ?? []);
        const participantIds = requested.includes(user.id) ? requested : [user.id, ...requested];
        const meetingId = createId("meeting");
        run("INSERT INTO meetings (id, title, starts_at, host_id, created_at) VALUES (?, ?, ?, ?, ?)", [
          meetingId,
          title,
          startsAt,
          user.id,
          now(),
        ]);
        for (const participantId of participantIds) {
          run("INSERT OR IGNORE INTO meeting_participants (meeting_id, user_id) VALUES (?, ?)", [
            meetingId,
            participantId,
          ]);
        }
        refreshUsers(participantIds);
        res.status(201).json({ meeting: mapMeeting(meetingId) });
      } catch (error) {
        next(error);
      }
    },
  );

  app.delete(
    "/api/meetings/:meetingId",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const meeting = mapMeeting(req.params.meetingId);
        if (!meeting) {
          throw notFound("Could not find that meeting.");
        }
        if (meeting.hostId !== user.id) {
          throw forbidden("Only the meeting host can delete it.");
        }
        run("DELETE FROM meetings WHERE id = ?", [meeting.id]);
        refreshUsers(meeting.participantIds);
        res.json({ ok: true });
      } catch (error) {
        next(error);
      }
    },
  );

  // ---------------------------------------------------------------- circles, communities, posts

  const parseUserList = (raw: unknown): string[] => {
    if (raw === undefined || raw === null) {
      return [];
    }
    return assertUsersExist(raw);
  };

  const mapCircle = (circleId: string) => {
    const row = queryOne<{ id: string; user_id: string; name: string }>(
      "SELECT id, user_id, name FROM circles WHERE id = ?",
      [circleId],
    );
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      name: row.name,
      memberIds: query<{ user_id: string }>("SELECT user_id FROM circle_members WHERE circle_id = ?", [
        row.id,
      ]).map((item) => item.user_id),
    };
  };

  const mapCommunity = (communityId: string) => {
    const row = queryOne<{ id: string; name: string; description: string; owner_id: string }>(
      "SELECT id, name, description, owner_id FROM communities WHERE id = ?",
      [communityId],
    );
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      ownerId: row.owner_id,
      memberIds: communityMemberIds(row.id),
    };
  };

  const optionalHttpUrl = (value: unknown, label: string): string => {
    const url = optionalString(value, LIMITS.maxPostUrl, label).trim();
    if (url && !/^https?:\/\//i.test(url)) {
      throw badRequest(`${label} must start with http:// or https://.`);
    }
    return url;
  };

  app.post(
    "/api/circles",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const body = isRecord(req.body) ? req.body : {};
        const name = requireString(body.name, 1, LIMITS.maxCircleName, "Circle name");
        const memberIds = parseUserList(body.memberIds);
        const circleId = createId("circle");
        run("INSERT INTO circles (id, user_id, name, created_at) VALUES (?, ?, ?, ?)", [
          circleId,
          user.id,
          name,
          now(),
        ]);
        run("INSERT OR IGNORE INTO circle_members (circle_id, user_id) VALUES (?, ?)", [circleId, user.id]);
        for (const memberId of memberIds) {
          run("INSERT OR IGNORE INTO circle_members (circle_id, user_id) VALUES (?, ?)", [
            circleId,
            memberId,
          ]);
        }
        notifyUsers([user.id], { type: "refresh" });
        res.status(201).json({ circle: mapCircle(circleId) });
      } catch (error) {
        next(error);
      }
    },
  );

  app.patch(
    "/api/circles/:circleId",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const circle = queryOne<{ id: string; user_id: string }>(
          "SELECT id, user_id FROM circles WHERE id = ?",
          [req.params.circleId],
        );
        if (!circle) {
          throw notFound("Could not find that circle.");
        }
        if (circle.user_id !== user.id) {
          throw forbidden();
        }
        const body = isRecord(req.body) ? req.body : {};
        if (body.name !== undefined) {
          const name = requireString(body.name, 1, LIMITS.maxCircleName, "Circle name");
          run("UPDATE circles SET name = ? WHERE id = ?", [name, circle.id]);
        }
        if (body.memberIds !== undefined) {
          const memberIds = parseUserList(body.memberIds);
          run("DELETE FROM circle_members WHERE circle_id = ?", [circle.id]);
          for (const memberId of [user.id, ...memberIds]) {
            run("INSERT OR IGNORE INTO circle_members (circle_id, user_id) VALUES (?, ?)", [
              circle.id,
              memberId,
            ]);
          }
        }
        notifyUsers([user.id], { type: "refresh" });
        res.json({ circle: mapCircle(circle.id) });
      } catch (error) {
        next(error);
      }
    },
  );

  app.delete(
    "/api/circles/:circleId",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const circle = queryOne<{ id: string; user_id: string }>(
          "SELECT id, user_id FROM circles WHERE id = ?",
          [req.params.circleId],
        );
        if (!circle) {
          throw notFound("Could not find that circle.");
        }
        if (circle.user_id !== user.id) {
          throw forbidden();
        }
        run("DELETE FROM circles WHERE id = ?", [circle.id]);
        notifyUsers([user.id], { type: "refresh" });
        res.json({ ok: true });
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/api/communities",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const body = isRecord(req.body) ? req.body : {};
        const name = requireString(body.name, 1, LIMITS.maxCommunityName, "Community name");
        const description = optionalString(
          body.description,
          LIMITS.maxCommunityDesc,
          "Description",
        ).trim();
        const communityId = createId("community");
        const timestamp = now();
        run(
          "INSERT INTO communities (id, name, description, owner_id, created_at) VALUES (?, ?, ?, ?, ?)",
          [communityId, name, description, user.id, timestamp],
        );
        run("INSERT INTO community_members (community_id, user_id, joined_at) VALUES (?, ?, ?)", [
          communityId,
          user.id,
          timestamp,
        ]);
        notifyAll({ type: "refresh" });
        res.status(201).json({ community: mapCommunity(communityId) });
      } catch (error) {
        next(error);
      }
    },
  );

  app.post("/api/communities/:communityId/join", requireAuth, (req, res, next) => {
    try {
      const user = currentUser(res);
      const community = mapCommunity(req.params.communityId);
      if (!community) {
        throw notFound("Could not find that community.");
      }
      if (!community.memberIds.includes(user.id)) {
        run("INSERT OR IGNORE INTO community_members (community_id, user_id, joined_at) VALUES (?, ?, ?)", [
          community.id,
          user.id,
          now(),
        ]);
        notifyAll({ type: "refresh" });
      }
      res.json({ community: mapCommunity(community.id) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/communities/:communityId/leave", requireAuth, (req, res, next) => {
    try {
      const user = currentUser(res);
      const community = mapCommunity(req.params.communityId);
      if (!community) {
        throw notFound("Could not find that community.");
      }
      if (community.ownerId === user.id) {
        throw badRequest("The owner must delete the community instead of leaving it.");
      }
      run("DELETE FROM community_members WHERE community_id = ? AND user_id = ?", [
        community.id,
        user.id,
      ]);
      notifyAll({ type: "refresh" });
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.delete(
    "/api/communities/:communityId",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const community = mapCommunity(req.params.communityId);
        if (!community) {
          throw notFound("Could not find that community.");
        }
        if (community.ownerId !== user.id) {
          throw forbidden("Only the community owner can delete it.");
        }
        run("DELETE FROM communities WHERE id = ?", [community.id]);
        notifyAll({ type: "refresh" });
        res.json({ ok: true });
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/api/posts",
    requireAuth,
    limit("messages", 60, 10 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const body = isRecord(req.body) ? req.body : {};
        const content = optionalString(body.content, LIMITS.maxPost, "Post").trim();
        const collectionRaw = optionalString(body.collection, LIMITS.maxCollection, "Collection").trim();
        const collection = collectionRaw || "General";
        const imageUrl = optionalHttpUrl(body.imageUrl, "Image link");
        const linkUrl = optionalHttpUrl(body.linkUrl, "Post link");
        let communityId: string | null = null;
        if (body.communityId !== undefined && body.communityId !== null && body.communityId !== "") {
          if (!isId(body.communityId)) {
            throw badRequest("Invalid community.");
          }
          if (!canSeeCommunityPost(body.communityId, user.id)) {
            throw forbidden("Join that community before you post in it.");
          }
          communityId = body.communityId;
        }
        let resharedFrom: string | null = null;
        if (body.reshareOfId !== undefined && body.reshareOfId !== null && body.reshareOfId !== "") {
          if (!isId(body.reshareOfId) || !postVisibleTo(body.reshareOfId, user.id)) {
            throw notFound("Could not find that post.");
          }
          resharedFrom = body.reshareOfId;
        }
        if (!content && !imageUrl && !linkUrl && !resharedFrom) {
          throw badRequest("Write something, add a link, or reshare a post.");
        }
        const postId = createId("post");
        run(
          `INSERT INTO posts (id, author_id, community_id, collection, content, image_url, link_url, reshared_from, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [postId, user.id, communityId, collection, content, imageUrl, linkUrl, resharedFrom, now()],
        );
        notifyAll({ type: "refresh" });
        res.status(201).json({ post: loadPost(postId, user.id) });
      } catch (error) {
        next(error);
      }
    },
  );

  app.patch(
    "/api/posts/:postId",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const post = postVisibleTo(req.params.postId, user.id) ? loadPost(req.params.postId, user.id) : null;
        if (!post) {
          throw notFound("Could not find that post.");
        }
        if (post.authorId !== user.id) {
          throw forbidden("You can only edit your own posts.");
        }
        const body = isRecord(req.body) ? req.body : {};
        const content = requireString(body.content, 1, LIMITS.maxPost, "Post");
        run("UPDATE posts SET content = ? WHERE id = ?", [content, post.id]);
        notifyAll({ type: "refresh" });
        res.json({ post: loadPost(post.id, user.id) });
      } catch (error) {
        next(error);
      }
    },
  );

  app.delete(
    "/api/posts/:postId",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const post = postVisibleTo(req.params.postId, user.id) ? loadPost(req.params.postId, user.id) : null;
        if (!post) {
          throw notFound("Could not find that post.");
        }
        if (post.authorId !== user.id) {
          throw forbidden("You can only delete your own posts.");
        }
        run(
          `UPDATE posts SET reshared_from = NULL,
             content = CASE WHEN content = '' THEN 'The reshared post was removed.' ELSE content END
           WHERE reshared_from = ?`,
          [post.id],
        );
        run("DELETE FROM posts WHERE id = ?", [post.id]);
        notifyAll({ type: "refresh" });
        res.json({ ok: true });
      } catch (error) {
        next(error);
      }
    },
  );

  const requireVisiblePost = (userId: string, postId: string) => {
    if (!isId(postId) || !postVisibleTo(postId, userId)) {
      throw notFound("Could not find that post.");
    }
    return postId;
  };

  app.post(
    "/api/posts/:postId/like",
    requireAuth,
    limit("write", 240, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const postId = requireVisiblePost(user.id, req.params.postId);
        const existing = queryOne<{ ok: number }>(
          "SELECT 1 AS ok FROM post_likes WHERE post_id = ? AND user_id = ?",
          [postId, user.id],
        );
        if (existing) {
          run("DELETE FROM post_likes WHERE post_id = ? AND user_id = ?", [postId, user.id]);
        } else {
          run("INSERT INTO post_likes (post_id, user_id, created_at) VALUES (?, ?, ?)", [
            postId,
            user.id,
            now(),
          ]);
        }
        notifyAll({ type: "refresh" });
        res.json({ post: loadPost(postId, user.id) });
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/api/posts/:postId/comments",
    requireAuth,
    limit("write", 240, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const postId = requireVisiblePost(user.id, req.params.postId);
        const body = isRecord(req.body) ? req.body : {};
        const content = requireString(body.content, 1, LIMITS.maxComment, "Comment");
        run(
          "INSERT INTO post_comments (id, post_id, author_id, content, created_at) VALUES (?, ?, ?, ?, ?)",
          [createId("comment"), postId, user.id, content, now()],
        );
        notifyAll({ type: "refresh" });
        res.status(201).json({ post: loadPost(postId, user.id) });
      } catch (error) {
        next(error);
      }
    },
  );

  app.delete(
    "/api/posts/:postId/comments/:commentId",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const postId = requireVisiblePost(user.id, req.params.postId);
        const post = loadPost(postId, user.id);
        const comment = post?.comments.find((item) => item.id === req.params.commentId);
        if (!post || !comment) {
          throw notFound("Could not find that comment.");
        }
        if (comment.authorId !== user.id && post.authorId !== user.id) {
          throw forbidden("You can only delete your own comments.");
        }
        run("DELETE FROM post_comments WHERE id = ? AND post_id = ?", [comment.id, postId]);
        notifyAll({ type: "refresh" });
        res.json({ post: loadPost(postId, user.id) });
      } catch (error) {
        next(error);
      }
    },
  );

  app.post("/api/mutes", requireAuth, (req, res, next) => {
    try {
      const user = currentUser(res);
      const body = isRecord(req.body) ? req.body : {};
      const key = requireString(body.key, 1, LIMITS.maxMuteKey, "Mute key");
      const hasControlChar = [...key].some((character) => character.charCodeAt(0) < 32);
      if (hasControlChar || !/^(conversation|channel|user|collection):./.test(key)) {
        throw badRequest("Invalid mute key.");
      }
      const existing = queryOne<{ ok: number }>(
        "SELECT 1 AS ok FROM mutes WHERE user_id = ? AND key = ?",
        [user.id, key],
      );
      if (existing) {
        run("DELETE FROM mutes WHERE user_id = ? AND key = ?", [user.id, key]);
      } else {
        run("INSERT INTO mutes (user_id, key, created_at) VALUES (?, ?, ?)", [user.id, key, now()]);
      }
      notifyUsers([user.id], { type: "refresh" });
      res.json({ muted: !existing });
    } catch (error) {
      next(error);
    }
  });

  app.patch(
    "/api/meetings/:meetingId/rsvp",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const meeting = mapMeeting(req.params.meetingId);
        if (!meeting) {
          throw notFound("Could not find that meeting.");
        }
        const audience = meeting.participantIds.includes(meeting.hostId)
          ? meeting.participantIds
          : [meeting.hostId, ...meeting.participantIds];
        if (!audience.includes(user.id)) {
          throw forbidden();
        }
        const body = isRecord(req.body) ? req.body : {};
        const response = body.response;
        if (response !== "yes" && response !== "no" && response !== "maybe") {
          throw badRequest("Choose yes, no, or maybe.");
        }
        run(
          `INSERT INTO meeting_rsvps (meeting_id, user_id, response, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(meeting_id, user_id) DO UPDATE SET response = excluded.response, updated_at = excluded.updated_at`,
          [meeting.id, user.id, response, now()],
        );
        refreshUsers(audience);
        res.json({ meeting: mapMeeting(meeting.id) });
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/api/calls/invite",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const body = isRecord(req.body) ? req.body : {};
        if (typeof body.room !== "string" || !/^(conversation|meeting):/.test(body.room)) {
          throw badRequest("Invalid call room.");
        }
        const separator = body.room.indexOf(":");
        const kind = body.room.slice(0, separator);
        const roomId = body.room.slice(separator + 1);
        if (!isId(roomId)) {
          throw badRequest("Invalid call room.");
        }
        const validateInvited = () => {
          const list = assertUsersExist(body.userIds);
          if (list.length === 0) {
            throw badRequest("Select at least one person.");
          }
          return list;
        };
        let audience: string[];
        if (kind === "conversation") {
          const isMember = isConversationParticipant(roomId, user.id);
          const conversation = isMember ? mapConversation(roomId) : null;
          if (!conversation) {
            throw notFound("Could not find that chat.");
          }
          const invited = validateInvited();
          const fresh = invited.filter((id) => !conversation.participantIds.includes(id));
          if (fresh.length === 0) {
            throw badRequest("Those people are already in this chat.");
          }
          if (conversation.participantIds.length + fresh.length > LIMITS.maxGroupParticipants) {
            throw badRequest(
              `Calls can have up to ${LIMITS.maxGroupParticipants} people.`,
            );
          }
          for (const memberId of fresh) {
            run("INSERT OR IGNORE INTO conversation_participants (conversation_id, user_id) VALUES (?, ?)", [
              roomId,
              memberId,
            ]);
          }
          if (conversation.type === "direct") {
            run("UPDATE conversations SET type = 'group' WHERE id = ? AND type = 'direct'", [roomId]);
          }
          audience = [...conversation.participantIds, ...fresh];
        } else {
          const meeting = mapMeeting(roomId);
          if (!meeting) {
            throw notFound("Could not find that meeting.");
          }
          if (meeting.hostId !== user.id) {
            throw forbidden("Only the meeting host can invite people.");
          }
          const invited = validateInvited();
          const existing = meeting.participantIds.includes(meeting.hostId)
            ? meeting.participantIds
            : [meeting.hostId, ...meeting.participantIds];
          const fresh = invited.filter((id) => !existing.includes(id));
          if (fresh.length === 0) {
            throw badRequest("Those people are already invited.");
          }
          if (existing.length + fresh.length > LIMITS.maxGroupParticipants) {
            throw badRequest(`Meetings can have up to ${LIMITS.maxGroupParticipants} people.`);
          }
          for (const memberId of fresh) {
            run("INSERT OR IGNORE INTO meeting_participants (meeting_id, user_id) VALUES (?, ?)", [
              roomId,
              memberId,
            ]);
          }
          audience = [...existing, ...fresh];
        }
        refreshUsers(audience);
        refreshCallPresence(body.room);
        res.json({ ok: true });
      } catch (error) {
        next(error);
      }
    },
  );

  // ---------------------------------------------------------------- voice presence

  app.get("/api/voice/ice", requireAuth, (_req, res) => {
    const user = currentUser(res);
    res.json({ iceServers: [...ICE_SERVERS, ...turnIceServers(user.id)] });
  });

  app.post(
    "/api/voice/join",
    requireAuth,
    limit("write", 120, 60 * 1000, (_req, res) => currentUser(res).id),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const body = isRecord(req.body) ? req.body : {};
        const channelId = body.channelId;
        if (!isId(channelId)) {
          throw badRequest("Choose a voice channel.");
        }
        const serverId = channelServerId(channelId);
        if (!serverId || !isServerMember(serverId, user.id)) {
          throw notFound("Could not find that voice channel.");
        }
        run(
          `INSERT INTO voice_sessions (user_id, channel_id, muted, deafened, updated_at)
           VALUES (?, ?, 0, 0, ?)
           ON CONFLICT(user_id) DO UPDATE SET channel_id = excluded.channel_id, updated_at = excluded.updated_at`,
          [user.id, channelId, now()],
        );
        broadcastVoice();
        res.json({ ok: true });
      } catch (error) {
        next(error);
      }
    },
  );

  app.post("/api/voice/leave", requireAuth, (req, res, next) => {
    try {
      const user = currentUser(res);
      run("DELETE FROM voice_sessions WHERE user_id = ?", [user.id]);
      broadcastVoice();
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/voice", requireAuth, (req, res, next) => {
    try {
      const user = currentUser(res);
      const body = isRecord(req.body) ? req.body : {};
      const row = queryOne<{ muted: number; deafened: number }>(
        "SELECT muted, deafened FROM voice_sessions WHERE user_id = ?",
        [user.id],
      );
      if (!row) {
        res.json({ ok: true });
        return;
      }
      const muted = typeof body.muted === "boolean" ? (body.muted ? 1 : 0) : row.muted;
      const deafened = typeof body.deafened === "boolean" ? (body.deafened ? 1 : 0) : row.deafened;
      run("UPDATE voice_sessions SET muted = ?, deafened = ?, updated_at = ? WHERE user_id = ?", [
        muted,
        deafened,
        now(),
        user.id,
      ]);
      broadcastVoice();
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  // ---------------------------------------------------------------- audio uploads

  const AUDIO_MIME = /^audio\/(webm|ogg|mp4|mpeg|wav|x-m4a|m4a|aac)(;|$)/i;

  app.post(
    "/api/uploads/audio",
    requireAuth,
    limit("uploads", 30, 60 * 1000, (_req, res) => currentUser(res).id),
    express.raw({ type: "audio/*", limit: "2mb" }),
    (req, res, next) => {
      try {
        const user = currentUser(res);
        const body: unknown = req.body;
        if (!Buffer.isBuffer(body) || body.length === 0) {
          throw badRequest("Send an audio recording.");
        }
        const mime = (req.header("content-type") ?? "").toLowerCase();
        if (!AUDIO_MIME.test(mime)) {
          throw badRequest("Only audio recordings can be uploaded here.");
        }
        const cleanMime = mime.split(";")[0].trim();
        const fileId = createId("file");
        run("INSERT INTO files (id, owner_id, mime, size, data, created_at) VALUES (?, ?, ?, ?, ?, ?)", [
          fileId,
          user.id,
          cleanMime,
          body.length,
          body,
          now(),
        ]);
        res.status(201).json({ fileUrl: `/api/files/${fileId}`, size: body.length, mime: cleanMime });
      } catch (error) {
        next(error);
      }
    },
  );

  app.get("/api/files/:fileId", requireAuth, (req, res, next) => {
    try {
      const user = currentUser(res);
      const fileId = req.params.fileId;
      if (!isId(fileId)) {
        throw notFound("Could not find that file.");
      }
      const row = queryOne<{ owner_id: string; mime: string; data: Uint8Array }>(
        "SELECT owner_id, mime, data FROM files WHERE id = ?",
        [fileId],
      );
      if (!row) {
        throw notFound("Could not find that file.");
      }
      if (row.owner_id !== user.id) {
        // Other users may read a file only when they can see a message that uses it.
        const linked = queryOne<{ ok: number }>(
          `SELECT 1 AS ok FROM messages m
           WHERE m.file_url = ?
             AND (
               m.channel_id IN (
                 SELECT c.id FROM channels c JOIN server_members sm ON sm.server_id = c.server_id WHERE sm.user_id = ?
               )
               OR m.conversation_id IN (SELECT conversation_id FROM conversation_participants WHERE user_id = ?)
             )
           LIMIT 1`,
          [`/api/files/${fileId}`, user.id, user.id],
        );
        if (!linked) {
          throw forbidden();
        }
      }
      res.setHeader("Content-Type", row.mime);
      res.setHeader("Content-Disposition", "inline");
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.send(Buffer.from(row.data));
    } catch (error) {
      next(error);
    }
  });

  // ---------------------------------------------------------------- fallbacks

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found." });
  });

  const distDir = resolve(process.env.STATIC_DIR ?? "dist");
  if (existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/|\/ws$).*/, (_req, res) => {
      res.sendFile(resolve(distDir, "index.html"));
    });
  }

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    const status = typeof (error as { status?: unknown })?.status === "number" ? (error as { status: number }).status : 500;
    if (status === 400) {
      res.status(400).json({ error: "Invalid request body." });
      return;
    }
    if (status === 413) {
      res.status(413).json({ error: "Request body is too large." });
      return;
    }
    console.error("Unhandled request error:", error);
    res.status(500).json({ error: "Something went wrong." });
  });

  return app;
};


