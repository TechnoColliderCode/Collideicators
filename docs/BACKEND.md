# Collideicator backend

The backend is a small Node server that stores accounts, servers, conversations, messages, friends, meetings and voice presence in SQLite, and pushes live updates to browsers over WebSocket.

```
browser (React)  ── HTTP /api/*  ──▶  Express app (server/src/app.ts)  ──▶  SQLite (node:sqlite)
       │                                   │
       └───── WebSocket /ws ◀──────────────┴── live events (server/src/realtime.ts)
```

## Run it

```bash
npm install --package-lock=false
npm run dev            # web (5173) + API (8787) together
npm run dev:server     # backend only
npm run build && npm start   # one server: API + WebSocket + built web app
```

Requirements: Node 22.5 or newer (Node 24 recommended). The database uses Node's built-in `node:sqlite`, so there is no native module to compile.

Settings (see `.env.example`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Address the server listens on. Use `0.0.0.0` behind a reverse proxy or in Docker. |
| `PORT` | `8787` | Port for the API, WebSocket and (if built) the web app. |
| `DB_PATH` | `server/data/collideicator.db` | SQLite file. `:memory:` runs a throwaway database. |
| `CLIENT_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Browser origins allowed to call the API across origins. |
| `STATIC_DIR` | `dist` | Built web app folder served by the backend. |
| `DISABLE_RATE_LIMITS` | `0` | Test-only switch. Never set it in production. |

The Vite dev server proxies `/api` and `/ws` to `http://127.0.0.1:8787`, so the browser uses same-origin URLs and the production CSP (`connect-src 'self'`) keeps working.

## Source layout

| File | Role |
| --- | --- |
| `server/src/index.ts` | Starts the HTTP server and attaches the WebSocket gateway. |
| `server/src/app.ts` | Express app: security headers, CORS, JSON limit, all `/api` routes, error handling, static web app. |
| `server/src/auth.ts` | scrypt password hashing, session tokens, `requireAuth` middleware. |
| `server/src/db.ts` | SQLite connection, schema, small query helpers. |
| `server/src/state.ts` | Builds the per-user state snapshot and shared authorization helpers. |
| `server/src/realtime.ts` | WebSocket gateway: identify, per-user connections, event delivery. |
| `server/src/rateLimit.ts` | Request rate limits and login failure lockout. |
| `server/src/validation.ts` | Shared limits, input checks and HTTP error helpers. |

The browser data layer is `src/data/localStore.ts`. It keeps the old method names used by the UI, but every method now calls the API. It caches the latest state, applies WebSocket events, and reconnects the socket with backoff.

## REST API

All bodies are JSON. Errors return `{ "error": "message" }` with a correct status code. Protected routes need `Authorization: Bearer <token>`.

### Auth

| Method | Path | Body | Notes |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | `{ username, email, password }` | Returns `{ ok, userId, token }`. Username and email are unique (case-insensitive). |
| POST | `/api/auth/login` | `{ identifier, password }` | `identifier` is email or username. Returns `{ ok, userId, token }`. Same error for unknown account and wrong password. 5 failures lock the name for 60 seconds. |
| POST | `/api/auth/logout` | – | Deletes the session behind the bearer token. |
| GET | `/api/state` | – | Full state snapshot for the signed-in user. |

### State snapshot

`GET /api/state` returns:

```json
{
  "currentUserId": "user_...",
  "users": [{ "id", "fullName", "email", "status" }],
  "servers": [{ "id", "name", "color", "ownerId", "memberIds", "inviteCode" }],
  "channels": [{ "id", "serverId", "name", "type", "participantCount", "maxParticipants" }],
  "conversations": [{ "id", "name", "type", "participantIds", "participantNames", "lastMessage", "lastMessageTime" }],
  "messages": [{ "id", "content", "senderId", "senderName", "type", "fileUrl", "channelId" | "conversationId", "createdAt", "reactions", "pinned", "replyTo", "editedAt", "unsent", "mentions" }],
  "friends": [{ "id", "requesterId", "requesterName", "targetId", "targetName", "status" }],
  "lastRead": { "channel:<id>": "2026-01-01T00:00:00.000Z" },
  "voice": { "channelId", "participantIds", "muted", "deafened" },
  "meetings": [{ "id", "title", "startsAt", "hostId", "participantIds" }],
  "typing": {}
}
```

Only data the user is allowed to see is included: servers they are a member of, their channels, conversations they take part in, and messages in those places. Other users' email addresses are blanked out (you only see your own). Password hashes are never sent.

### Servers, conversations, messages

| Method | Path | Body | Notes |
| --- | --- | --- | --- |
| POST | `/api/servers` | `{ name }` | Creates a server with `general` and `lounge` voice channels. |
| POST | `/api/servers/join` | `{ invite }` | Accepts a code or a full invite link. Returns `{ ok, serverId }` or `{ ok: false, error }`. |
| POST | `/api/servers/:id/invite/reset` | – | Owner only. Returns the new code. |
| POST | `/api/conversations` | `{ participantIds, name }` | Group when 2+ other people are selected. Max 30 members including you. |
| POST | `/api/conversations/direct` | `{ userId }` | Returns the existing direct chat or creates one. |
| POST | `/api/messages` | `{ target: { kind, id }, content, type?, fileUrl?, replyToMessageId? }` | `kind` is `channel` or `conversation`; `id` is that channel/conversation id. |
| PATCH | `/api/messages/:id` | `{ content }` | Sender only. |
| DELETE | `/api/messages/:id` | – | Sender only. Marks the message unsent and clears reactions. |
| POST | `/api/messages/:id/reactions` | `{ emoji }` | Toggles your reaction. One reaction per user per message. |
| POST | `/api/messages/:id/pin` | – | Toggles the pin. |
| POST | `/api/read` | `{ key }` | Key is `channel:<id>` or `conversation:<id>`. |

### Users, friends, meetings, voice

| Method | Path | Body |
| --- | --- | --- |
| PATCH | `/api/users/me` | `{ status }` – `online`, `idle`, `dnd` or `offline` |
| POST | `/api/friends/requests` | `{ targetUserId }` |
| PATCH | `/api/friends/:id` | `{ status }` – `accepted`, `declined` or `pending` |
| DELETE | `/api/friends/:id` | – |
| POST | `/api/meetings` | `{ title, startsAt, participantIds }` |
| DELETE | `/api/meetings/:id` | Host only |
| POST | `/api/voice/join` | `{ channelId }` – must be a member of the server |
| POST | `/api/voice/leave` | – |
| PATCH | `/api/voice` | `{ muted?, deafened? }` |

## WebSocket gateway

Connect to `/ws` (same host as the web app). The socket is silent until the client sends an identify message within 10 seconds:

```json
{ "op": "identify", "token": "col_..." }
```

Tokens are sent in a message, never in the URL, so they do not land in access logs. The server replies `{ "type": "ready" }`, or closes with code `4004` when the token is invalid. The server sends a ping every 30 seconds and drops dead sockets.

Server events:

| Event | Sent when | Payload |
| --- | --- | --- |
| `ready` | Identify accepted | – |
| `message` | Message created, edited, reacted, pinned or unsent | `{ type, message, conversation? }` |
| `channel` | Channel presence changed | `{ type, channel }` |
| `presence` | A user changed their status | `{ type, userId, status }` |
| `voice` | Someone joined, left, muted or deafened | `{ type, sessions: [{ userId, channelId, muted, deafened }] }` |
| `refresh` | Servers, conversations, friends or meetings changed | `{ type }` – client re-fetches `/api/state` |

The browser reconnects with backoff and re-fetches state after every reconnect, so missed events are repaired.

## Security controls in place

- **Passwords**: scrypt (N=16384, r=8, p=1, 64-byte key, random 16-byte salt). Verified with constant-time compare. Unknown accounts still run a dummy hash so timing does not reveal which emails exist.
- **Sessions**: random 256-bit bearer tokens prefixed `col_`. Only the SHA-256 hash is stored in the database. 30-day expiry. Revoked on logout. Unknown, expired and revoked tokens all return the same `401`.
- **Authorization**: every read and write checks membership. Non-members cannot read or post in channels or DMs; only the sender can edit or unsend; only the owner can reset an invite or delete a meeting; voice join requires server membership.
- **Rate limits**: per-IP limits on register and login, per-user write limits on messages (60 per 10 seconds) and other writes, plus a 5-failure / 60-second lockout per login name. Over the limit returns `429` with `Retry-After`.
- **Input validation**: shared length limits, type checks and id format checks on every route, and a 100 kB JSON body cap.
- **Headers**: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Cache-Control: no-store` on API responses. The web app build adds a strict Content Security Policy.
- **CORS**: only origins in `CLIENT_ORIGINS` can call the API cross-origin.
- **Privacy in snapshots**: other users' emails are removed; password hashes never leave the server.

## Roadmap

The parts below are planned next. The current design leaves room for each one.

### Real calls (WebRTC)

The WebSocket gateway is the signaling channel. Add binary-safe ops on the identified socket:

- `{ op: "call:join", channelId }` → server replies with the current participant list and their `sessionId`s.
- `{ op: "call:offer", to, sdp }` / `{ op: "call:answer", to, sdp }` / `{ op: "call:ice", to, candidate }` → forwarded to the target user's sockets that are in the same voice channel. The server checks that both users are members of that channel's server.
- `{ op: "call:leave" }` → removes the peer and tells the room.

Media flows peer-to-peer (DTLS-SRTP). For users behind strict NATs, add a TURN server (for example coturn) and put its credentials in the ICE server list from a new endpoint `GET /api/voice/ice`. Mesh works for small rooms; for larger rooms add an SFU later.

### Real file uploads

Replace the temporary `blob:` links:

- `POST /api/uploads` (multipart, authenticated, per-user rate limit, max size, type allowlist) → stores the file (local disk folder or object storage), scans it, strips image metadata, returns `{ id, url }`.
- `GET /api/files/:id` serves the file only to users who can see the message that references it.
- The `messages.fileUrl` field can then hold `/api/files/<id>`. Keep the `blob:`/`http(s)` validation until the switch is done.

### Account security

- Session list: add `GET /api/auth/sessions` and `DELETE /api/auth/sessions/:id`, plus "sign out other devices". The `sessions` table already supports this.
- Two-factor login: TOTP secret, backup codes, and a short-lived "sudo mode" proof for sensitive actions such as changing a password or email.
- Password reset by email needs a mail provider.
- Change password should revoke all other sessions.

### Production hardening

- Run behind HTTPS (reverse proxy such as Caddy or nginx). Set `HOST=0.0.0.0` only inside a private network. Mark cookies/secure headers at the proxy.
- Move rate limit and login-lock state to Redis when running more than one server process.
- Back up the SQLite file (or move to PostgreSQL when the app grows).
- Add audit logging for admin and moderation actions, plus a trust and safety report flow.
- Serve the frontend with the CSP already included by the build, and add `Strict-Transport-Security` at the proxy.
