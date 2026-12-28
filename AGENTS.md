# AGENTS.md

## Project Context

This is a normal Vite, React, and TypeScript chat application. Treat it as user-owned application code, keep changes focused on the user's request, and preserve existing project conventions.

Start with `README.md` for local setup and development commands.

## Key Files

- `src/`: web application source.
- `src/App.tsx`: main chat shell and UI composition.
- `src/data/localStore.ts`: browser data layer. Same method names as before, now backed by the REST API and WebSocket events.
- `src/types.ts`: shared TypeScript model types.
- `server/src/`: Node backend (Express API, WebSocket gateway, SQLite, auth, rate limits). See `docs/BACKEND.md`.
- `.env.example`: backend settings. `.env.local`: local-only values; never commit secrets.

## Working Notes

- Use `npm run dev` to start the web app and backend together. Use `npm run dev:web` or `npm run dev:server` to run one part.
- Run the relevant checks from `package.json` (`typecheck`, `lint`, `build`) before finishing code changes.
- The backend is real now: data lives in SQLite at `server/data/collideicator.db` (not committed). Do not add password hashes or other secrets to API responses.
- Preserve accessibility basics: semantic landmarks, labelled icon buttons, visible focus, and live announcements for dynamic chat updates.
