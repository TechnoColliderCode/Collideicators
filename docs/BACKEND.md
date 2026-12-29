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
| `ICE_SERVERS` | `[{"urls":"stun:stun.l.google.com:19302"}]` | JSON list of STUN/TURN servers given to browsers for WebRTC calls. |
| `TURN_URLS` | (empty) | Comma-separated TURN relay URLs, for example `turn:turn.example.com:3478?transport=udp,turn:turn.example.com:3478?transport=tcp`. Turns on TURN when `TURN_SECRET` is also set. |
| `TURN_SECRET` | (empty) | Shared secret for time-limited TURN credentials. Must match `static-auth-secret` in coturn. |
| `TURN_TTL` | `3600` | Lifetime of TURN credentials in seconds (60 to 86400). |

The Vite dev server proxies `/api` and `/ws` to `http://127.0.0.1:8787`, so the browser uses same-origin URLs and the production CSP (`connect-src 'self'`) keeps working.

## Source layout

| File | Role |
| --- | --- |
| `server/src/index.ts` | Starts the HTTP server and attaches the WebSocket gateway. |
| `server/src/app.ts` | Express app: security headers, CORS, JSON limit, all `/api` routes, error handling, static web app. |
| `server/src/auth.ts` | scrypt password hashing, session tokens, `requireAuth` middleware. |
| `server/src/db.ts` | SQLite connection, schema, small query helpers. |
| `server/src/state.ts` | Builds the per-user state snapshot and shared authorization helpers. |
| `server/src/realtime.ts` | WebSocket gateway: identify, per-user connections, event delivery, call rooms and call signaling. |
| `server/src/rateLimit.ts` | Request rate limits and login failure lockout. |
| `server/src/validation.ts` | Shared limits, input checks and HTTP error helpers. |

The browser data layer is `src/data/localStore.ts`. It keeps the old method names used by the UI, but every method now calls the API. It caches the latest state, applies WebSocket events, and reconnects the socket with backoff. `src/data/rtc.ts` is the WebRTC manager: it opens peer connections, swaps tracks for mute/camera/screen share, and listens to the signaling events.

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
  "meetings": [{ "id", "title", "startsAt", "hostId", "participantIds", "rsvps": [{ "userId", "response" }] }],
  "circles": [{ "id", "name", "memberIds" }],
  "communities": [{ "id", "name", "description", "ownerId", "memberIds" }],
  "posts": [{ "id", "authorId", "authorName", "communityId", "communityName", "collection", "content", "imageUrl", "linkUrl", "reshareOf", "likes", "comments", "createdAt" }],
  "mutes": ["collection:Updates"],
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
| POST | `/api/messages` | `{ target: { kind, id }, content, type?, fileUrl?, replyToMessageId? }` | `kind` is `channel` or `conversation`; `id` is that channel/conversation id. `type` is `text`, `image`, `file` or `voice`; voice messages need a `fileUrl` from `/api/uploads/audio` (`/api/files/<id>`). |
| PATCH | `/api/messages/:id` | `{ content }` | Sender only. |
| DELETE | `/api/messages/:id` | – | Sender only. Marks the message unsent and clears reactions. |
| POST | `/api/messages/:id/reactions` | `{ emoji }` | Toggles your reaction. One reaction per user per message. |
| POST | `/api/messages/:id/pin` | – | Toggles the pin. |
| POST | `/api/read` | `{ key }` | Key is `channel:<id>` or `conversation:<id>`. |

### Users, friends, meetings, voice

| Method | Path | Body |
| --- | --- | --- |
| PATCH | `/api/users/me` | `{ status?, activity? }` – `status` is `online`, `idle`, `dnd` or `offline`; `activity` is free text up to 60 characters (shown as "Playing ...") |
| POST | `/api/friends/requests` | `{ targetUserId }` |
| PATCH | `/api/friends/:id` | `{ status }` – `accepted`, `declined` or `pending` |
| DELETE | `/api/friends/:id` | – |
| POST | `/api/meetings` | `{ title, startsAt, participantIds }` |
| DELETE | `/api/meetings/:id` | Host only |
| POST | `/api/channels` | `{ serverId, name, maxParticipants? }` – adds a voice channel to a server you are in. `maxParticipants` is 2 to 50 (default 25). |
| POST | `/api/uploads/audio` | Raw audio body (`Content-Type: audio/webm`, `audio/ogg`, `audio/mp4`, `audio/mpeg`, `audio/wav` and similar, max 2 MB). Returns `{ fileUrl, size, mime }`. |
| GET | `/api/files/:fileId` | Returns the stored file. Only the owner, or a user who can see a message that uses the file, may read it. |
| POST | `/api/voice/join` | `{ channelId }` – must be a member of the server |
| POST | `/api/voice/leave` | – |
| PATCH | `/api/voice` | `{ muted?, deafened? }` |
| GET | `/api/voice/ice` | – (returns `{ iceServers }` for WebRTC from `ICE_SERVERS` plus time-limited TURN credentials when TURN is set) |

### Circles, communities, posts, mutes, RSVP, call invites

| Method | Path | Body | Notes |
| --- | --- | --- | --- |
| POST | `/api/circles` | `{ name, memberIds? }` | Private friends list. Owner is always a member. |
| PATCH | `/api/circles/:id` | `{ name?, memberIds? }` | Owner only. Replaces the member list when given. |
| DELETE | `/api/circles/:id` | – | Owner only. |
| POST | `/api/communities` | `{ name, description? }` | Creator becomes owner and first member. |
| POST | `/api/communities/:id/join` | – | Join a community. |
| POST | `/api/communities/:id/leave` | – | Leave a community. The owner cannot leave. |
| DELETE | `/api/communities/:id` | – | Owner only. Deletes its posts too. |
| POST | `/api/posts` | `{ content, collection?, communityId?, imageUrl?, linkUrl?, reshareOfId? }` | Image and link URLs must start with `http(s)://`. Community posts need membership. `collection` defaults to `General`. |
| PATCH | `/api/posts/:id` | `{ content }` | Author only. |
| DELETE | `/api/posts/:id` | – | Author only. Reshares of it stay and get a note when they have no text. |
| POST | `/api/posts/:id/like` | – | Toggles your +1. |
| POST | `/api/posts/:id/comments` | `{ content }` | Adds a comment. |
| DELETE | `/api/posts/:id/comments/:commentId` | – | Comment author or post author. |
| POST | `/api/mutes` | `{ key }` | Toggles a mute. Key is `conversation:<id>`, `channel:<id>`, `user:<id>` or `collection:<name>`. |
| PATCH | `/api/meetings/:id/rsvp` | `{ response }` | `yes`, `no` or `maybe`. Host and participants only. |
| POST | `/api/calls/invite` | `{ room, userIds }` | Adds people to a `conversation:<id>` call chat (any member) or a `meeting:<id>` call (host only). Up to 30 people. Newcomers get an invite banner through call presence. |

`GET /api/state` also returns `circles`, `communities`, `posts` (with `likes`, `comments` and `reshareOf`), `mutes`, `voiceSessions` (every voice session: `userId`, `channelId`, `muted`, `deafened`), and `rsvps` on each meeting. Posts in a community are only returned to its members, its owner and the post author.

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
| `call:presence` | Someone joined or left a call room the user can see | `{ type, room, userIds }` – `room` is `channel:<id>`, `conversation:<id>` or `meeting:<id>` |
| `call:peers` | Reply to `call:join` | `{ type, room, self, peers: [{ sessionId, userId }] }` |
| `call:peer-joined` | Another socket joined the same call room | `{ type, room, peer: { sessionId, userId } }` |
| `call:peer-left` | Another socket left the call room | `{ type, room, sessionId }` |
| `call:signal` | Forwarded offer, answer or ICE candidate | `{ type, room, from, userId, data }` |
| `call:state` | A peer changed mute, camera or screen share | `{ type, room, from, userId, state: { cameraOn, screenOn, muted } }` |
| `call:error` | Call request was rejected | `{ type, error }` |

The browser reconnects with backoff and re-fetches state after every reconnect, so missed events are repaired.

## Calls (WebRTC)

Calls use the WebSocket gateway for signaling and send media peer-to-peer (DTLS-SRTP). Each call is a room named `channel:<id>`, `conversation:<id>` or `meeting:<id>`. The server checks who can use the room: server members for channels, conversation members for chats, and meeting host or participants for meetings.

Client-to-server messages on the identified socket:

| Message | Purpose |
| --- | --- |
| `{ op: "call:join", room }` | Join the room. The server replies with `call:peers` and tells the other people in the room `call:peer-joined`. |
| `{ op: "call:signal", to, data }` | Send an offer or answer (`data.description`) or an ICE candidate (`data.candidate`) to one socket in the same room. |
| `{ op: "call:state", state }` | Share `{ cameraOn, screenOn, muted }` with the other peers in the room. |
| `{ op: "call:leave" }` | Leave the room. The other peers get `call:peer-left`. |

A socket belongs to one call room at a time. Each peer connection has one audio and one video transceiver; camera, screen share and mute use `replaceTrack`, so no renegotiation is needed after the first offer. The newcomer sends the offers to the peers already in the room. Before joining, the browser fetches `GET /api/voice/ice` for the STUN/TURN list.

For users behind strict NATs or firewalls, add a TURN relay. Set `TURN_URLS` and `TURN_SECRET` on the server. Then `GET /api/voice/ice` adds a TURN entry with a short-lived username (`<expiry>:<userId>`) and password (HMAC-SHA1 of the username with the secret, base64). This is the coturn REST API format, so the secret never goes to the browser. `TURN_TTL` sets the lifetime (default 3600 seconds). Browsers get fresh credentials each time they join a call. You can also use `ICE_SERVERS` with fixed TURN credentials instead.

To run your own relay, use the files in `deploy/coturn/`: `turnserver.conf` for a normal coturn install, or `docker-compose.yml` for Docker. Open port 3478 (TCP and UDP) and the relay port range 49160-49200 (UDP), and use the same secret in `TURN_SECRET` and in coturn. For a hosted TURN service, set `TURN_URLS` and `TURN_SECRET` (if the provider gives a shared secret) or put the provider's static credentials in `ICE_SERVERS`. Mesh works for small rooms; for larger rooms add an SFU later.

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
