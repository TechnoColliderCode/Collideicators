# Collideicator
A Mashup Of All Chatting Apps (Discord, TeamTalk, Imessage, Whatsapp, google meet and Microsoft Teams)

This is a normal Vite, React, and TypeScript chat app with a Node, Express, SQLite and WebSocket backend. Accounts, servers, conversations, messages, friends and meetings are stored on the server, and live updates are pushed over a WebSocket gateway.

## Local Setup

```bash
npm install --package-lock=false
npm run dev
```

`npm run dev` starts two processes:

- The web app on `http://127.0.0.1:5173`.
- The backend API and WebSocket gateway on `http://127.0.0.1:8787`.

The Vite dev server proxies `/api` and `/ws` to the backend, so the browser only talks to one address. See [docs/BACKEND.md](docs/BACKEND.md) for the API, the event protocol, security controls and the plan for calls and uploads.

### Run only one part

```bash
npm run dev:web      # web app only
npm run dev:server   # backend only, restarts on file changes
```

### Single server for production

```bash
npm run build
npm start            # serves the API, WebSocket gateway and the built web app on port 8787
```

Backend settings are listed in `.env.example` (`PORT`, `HOST`, `DB_PATH`, `CLIENT_ORIGINS`, `STATIC_DIR`). The SQLite database is created at `server/data/collideicator.db` and is not committed.

## Checks

```bash
npm run typecheck   # web app and backend
npm run lint
npm run build
```

## Features

Borrowed from the apps this project mashes together:

### Discord
- Discord styled authentication: a "Welcome back!" login screen and a "Create an account" register screen, local sessions, and log out from the account menu in the user bar.
- Server invites: the "Invite" button in the server sidebar opens a copyable invite link and code (with reset), and the "+" button in the server bar offers "Join server" to redeem one, joining adds you to the server just like Discord.
- Servers with a server member list toggle in the chat header.
- Unread and @mention badges on conversations and channels, cleared when you open the chat.
- Message hover menu: reply, react, pin, copy, edit, and unsend your own messages.
- Pinned messages panel with a pin count in the chat header.
- @mention autocomplete in the composer (`@` then arrow keys and Enter).

### TeamTalk
- Every channel is a voice calling channel, TeamTalk5 style: there are no text only channels, clicking a channel joins its voice room.
- A "Voice connected" panel in the sidebar with mute, deafen, and disconnect controls, plus a live microphone level meter.
- Joining a voice room requests real microphone access; mute and deafen turn the live mic track off.

### Google Meet
- Server voice rooms use a Google Meet style stage: participants in a tile grid, working mic/camera/screen-share/hand-raise controls, call timer, and a copyable meeting code. Person tiles match ColliderTalk: a 80px round avatar with a state ring (teal when speaking, red when muted, dark grey otherwise), the name in teal with "(you)" for yourself, a Speaking/Muted/Online line, the activity as an italic status message, a yellow status mode, and a mute icon.
- The controls drive real browser media: your camera stream shows in your tile, a shared screen streams live into the presenting tile, and your tile gets a green speaking ring while the mic hears you.
- Server pages use a ColliderTalk style three panel layout: channels on the left (with the people in each channel under it), the Google Meet stage in the middle (or a Join call lobby when you are not in the room), and a tabbed panel on the right with Chat, Files, Logs and Active people. Files lists the files shared in the open channel. Logs keeps a session event log with Clear and Save log. Active people shows online members, their status or activity, and who is in voice. The calendar and notifications rail shows only outside servers.

### Skype
- Private and group chat calls use a Skype style call view with a main stage, self view corner, quality bars, round controls, and screen sharing.
- The self view corner renders your real camera feed, and the round controls toggle the live mic, camera, and screen share.

### Microsoft Teams
- Calendar panel to schedule meetings and join them from the right hand utility rail.
- Notification panel fed by friend requests and mentions of you.

### WhatsApp + iMessage
- Reply to a message with a quoted preview that scrolls back to the original.
- Tapback style reactions (👍 ❤️ 😂 😮 😢 😡) with one-tap quick reactions on hover.
- Delivery and read ticks (✓ sent, ✓✓ delivered, ✓✓ blue read) on your direct messages.
- Typing indicator UI in conversations and voice rooms.
- Emoji picker in the composer.

### Presence
- Change your own status (online, idle, do not disturb, invisible) from the account menu.

### Google+
- Circles: friends lists (like "School" or "Work") in the Friends view, with a pick-a-circle shortcut in the New conversation dialog.
- Explore hub (compass button in the server bar): a feed of posts with text, image links and links, sorted into Collections (topics).
- +1 and comments on posts, and Reshare to share a post again with your own note (the original stays quoted inside it).
- Communities: anyone can start one, anyone can join, and posts inside a community are visible to its members only. Discover lists all communities.
- Photos tab: a grid of every image post (photo albums by collection).
- Events: Yes / No / Maybe RSVP on meetings, RSVP counts, and a "Meeting starts soon" notification in the last 30 minutes before a meeting.
- Hangouts: the "Add people" button in a chat or meeting call adds more people (up to 30) and invites them to the call.
- Mute: bell button in a chat header, mute on a conversation in the sidebar, or mute a collection in Explore. Muted chats show no unread badge and muted collections are hidden from the feed and photos.

## Calls and media

- Voice channels: add more voice rooms to a server with the plus button in the server sidebar (name and max people, 2 to 50).

### Discord style settings
- Open settings with the gear button next to your name. Settings has My Account, Profiles, Privacy & Safety, Appearance, Notifications, Voice & Video, Keybinds and Advanced.
- My Account: see your name and email, change your status, set or clear your activity, and log out.
- Privacy & Safety: hide your Playing activity from servers, and hide message previews in desktop notifications.
- Appearance: Dark or Midnight theme, Cozy or Compact message display, chat font scaling (85 to 130 percent) and reduced motion.
- Notifications: desktop notifications (asks browser permission first), message sounds with a test button, and unread badges.
- Voice & Video: choose microphone and camera devices, turn echo cancellation, noise suppression and automatic gain control on or off, and test your microphone level. Device and processing choices apply the next time the microphone or camera starts.
- Keybinds lists the keyboard shortcuts. Advanced shows account and app info, resets settings, or clears local data.
- Settings are saved in this browser (`localStorage`) and apply to the whole app.
- Voice messages (WhatsApp style): when the message box is empty, the send button becomes a mic button. Tap it to record a voice message; the bar shows a red dot and a timer, with a Cancel button and a Send button. Recordings are uploaded to the server and play for everyone in the chat. Max 2 MB per recording.
- Attach menu: the plus button next to the paperclip opens more options: "Photo from device" (file picker) and "Image from link" (send a photo from a URL).
- Account status: the line under your name in the user bar no longer shows your email. It shows your status (Online, Idle, Do not disturb, Invisible) or your activity (for example "Playing Minecraft"), which you can set or clear from the account menu.
- Teams style calendar: the Calendar panel shows the days of the month. Move between months, click a day to pick it, and see its meetings. Days with meetings show green dots, today has a yellow ring, and the selected day is filled. The meeting form uses the clicked day as the start time.
- Microphone, camera, and screen capture use real browser APIs (`getUserMedia` / `getDisplayMedia`), so permission prompts appear when you join a voice room, start a call, or turn the camera on.
- If access is blocked or no device exists, the call panel shows a warning banner instead of pretending to be connected.
- Mute, camera, and screen-share buttons toggle the actual media tracks, and the self view and present tiles render the live streams.
- All tracks (mic, camera, screen) are stopped when you leave a call, leave voice, log out, or reset local data, so the camera light goes off.
- Voice room presence (who is in which room, mute and deafen state) is shared between users through the backend.
- Calls are real between two or more devices: audio and video flow peer-to-peer with WebRTC, and the backend WebSocket carries the call signaling. This covers server voice rooms, private and group chat calls, and scheduled meetings.
- Remote video shows when a peer turns the camera on or shares their screen; remote audio plays when their video is off. Mute, camera and screen share state is shown on each participant.
- In a chat or meeting, other people see an incoming call banner with Join and Dismiss.
- For calls between users behind strict NATs or firewalls, add a TURN relay. Set `TURN_URLS` and `TURN_SECRET` on the server (see `.env.example` and `docs/BACKEND.md`). The server makes a short-lived TURN password for each user, so the secret never reaches the browser. A ready coturn config and a Docker Compose file are in `deploy/coturn/`.

## Authentication

- There are no demo accounts. Register a new account on the "Create an account" screen and log in with it.
- Both email and username must be unique. The app starts empty: no seeded people, servers, channels, or messages.
- Passwords are stored on the server as salted scrypt hashes. The browser never stores your password.
- After login the server issues a random session token. The browser keeps it in `localStorage` under `collideicator_session_v1` and sends it as `Authorization: Bearer <token>`. Sessions expire after 30 days and are deleted on logout.
- Repeated failed logins for the same email or username lock that name for 60 seconds after 5 failures. Request rate limits also apply per IP and per account.
- Invites are redeemed by any other account, on any device.

## Notes

- Messages sent through the UI are saved on the server and appear for other users in real time. Reloading the page keeps your session and your chats.
- Image attachments still use temporary browser links (`blob:`), so they only work in the browser that picked the file until real uploads are added.
- The "Sign out" button in the app footer and "Clear saved login" on the login screen end the local session on this browser.
- There are no simulated replies or fake participants: you only see accounts that exist on the server, and messages only come from people using them.
- No hosted app SDK, generated entity schemas, or platform-specific Vite plugins are used.

## Blood desktop app (native)

The `native/` folder holds a native Windows desktop app written in Blood. It is a separate app from the web build: same Discord style look, but it runs as a `.exe` window without a browser or server.

What the first native build has:

- Server rail, channel list (`general`, `lounge`, `gaming-vc`), chat area and member list.
- A working message box: type a message and press Send. Messages stay in memory for the current run.
- A Discord style settings window (Settings button or Escape to close) with My Account, Profiles, Privacy & Safety, Appearance, Notifications, Voice & Video, Keybinds and Advanced. The Midnight theme and the switches change the window right away. Accounts, voice, network chat and saving to disk come in later builds.

Build it on Windows:

1. Install LLVM (Clang 16 or newer) and Visual Studio Build Tools with the C++ desktop workload and Windows SDK.
2. `cd native` then `blood pkg lock` once, to fetch the `ui` packages.
3. `blood build . -o collideicator.exe` (set `BLOOD_CC` to the full path of `clang.exe` if it is not on `PATH`).
4. Run `collideicator.exe`.

`prototypes/blood/` keeps the small JSON check program that proves the Blood toolchain works.

### Code shared with the web app

Blood cannot run TypeScript, so the shared values live in one JSON file: `shared/collideicator.json`. The web app reads it through `src/data/shared.ts`, and the Blood app reads the same file at start (`load_config` in `native/main.blood`). It holds:

- the default settings (theme, density, reduced motion, sounds, badges, privacy and audio switches);
- the maximum message length (4000);
- the channel list and topics;
- the keyboard shortcut list.

Change the JSON once and both apps follow it. If the file is missing, the Blood app uses built-in copies of the same values.
