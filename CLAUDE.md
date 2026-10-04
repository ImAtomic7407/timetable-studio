# Timetable Studio — orientation

School of Computer Science (BCA) timetable prototype. Other schools are out of scope.

## Layout
- `app/` — Vite + React 19 + TS (port 5180). State in `src/store/store.tsx`; server timetables in `src/store/serverTimetables.ts`; ports in `src/data/domains/*`. `VITE_BACKEND_DOMAINS` in `app/.env.local` picks which domains use the server. Teacher accounts get their own app in `src/features/teacherApp/` (evergreen look, `teacherApp.css`); everyone else gets the office shell in `src/shell/`.
- `backend/` — Express 5 + Prisma 6 + embedded Postgres (API on :4000). Services in `src/services/`, routes in `src/http/routes/`. Service errors are `ServiceError` subclasses → 404/409/422.
- `shared/timetable-core/` — imported as `@core`: types, grid, `evaluate()`, solver input/output, CS data (`data/cs-school-2026-27.json`).
- `solver/` — Python OR-Tools CP-SAT, v2 in `solver/solver/v2`, venv in `solver/.venv`.
- **Status, open work and decisions: `docs/STATUS.md` — read it first.** Product context: `PRODUCT.md`; look: `DESIGN.md`; UI rules that are easy to break: `docs/PROJECT-UI-AND-FUNCTION.md`.
- Live updates: WebSocket at `/api/live` announces which area changed after every successful write; pages call `useLive([...topics], reload)` (`app/src/data/api/live.ts`). A new page that shows shared data should subscribe instead of polling. New route → check `topicsFor` in `backend/src/services/live.ts`.
- System log: `backend/logs/YYYY-MM-DD.jsonl` (JSON lines, request ids tie each request's steps together). Start with `cd backend && npm run logs -- --problems`, then `--req <id>`. Reference: `backend/LOGGING.md`.

## Run
- `cd backend && npm run dev:local` (migrates, seeds, imports CS school) · `cd app && npm run dev`
- Dev is https (`app/scripts/dev-cert.mjs`, certs in `app/.certs/`). Phone: `https://<Mac>.local:5180`. The app calls `/api` on its own address; Vite forwards it. All address settings are in `app/.env.local` (`DEV_HOSTS`, `API_PROXY_TARGET`, `DEV_HTTP`), see `app/.env.example`. Never hardcode a host or port in app code.
- Accounts: dev/dev123, registrar/registrar123, sara/sara123

## Test (pipe through `tail` — only the summary lines matter)
- Core: `cd shared/timetable-core && npx vitest run 2>&1 | tail -5`
- Solver: `cd solver && .venv/bin/python -m pytest tests -q 2>&1 | tail -3`
- Backend: `cd backend && npx tsc --noEmit -p . | tail -5 && node scripts/with-embedded-pg.mjs npx vitest run 2>&1 | tail -6`
- App: `cd app && npx tsc -b --noEmit && npm run build 2>&1 | tail -4`
- App checks (no server, no browser, ~1 s): `cd app && npm test 2>&1 | tail -5`. Put screen rules in plain modules (e.g. `teacherApp/chat.ts`) and check rendered HTML with `renderToStaticMarkup`. Prefer these and the backend tests (own throwaway database) over clicking through the UI; never add test data to the dev database. A browser check is fine for the part just changed (not the whole app); fake data there by intercepting API replies in the test browser.
- After a Prisma schema change or import: `cd backend && npx prisma generate`.

## Rules
- Plain college words in the UI (no "pool", "wall", "solver"). A lab is a normal class held in a lab room.
- Rule weights 0–100; 100 means never broken.
- Check UI changes in both light and dark themes, and at phone (390), tablet (768) and desktop widths. No fixed page widths: use `clamp()`/`min()`, wrapping rows and container queries.
- Don't reuse the shell's class names (`side`, `top`, `statusbar`, `inspect`) inside pages — the shell's phone and print rules will hit them.

## Keeping the project tidy (this folder may be handed to other people)
- At the end of every piece of work, add a dated entry to the log in `docs/STATUS.md`, move finished items out of **Open**, and update the test baseline if counts changed. Keep this file accurate when layout or commands change.
- One folder, one `master`. No duplicate copies. Worktrees are allowed only as three reusable lanes under `.claude/worktrees/`: `ui` (app/UI), `backend` (server, database, solver) and `connect` (wiring the app to the server). Check `git worktree list` and reuse the matching lane (update it from `master` first); never create extra ones. Once a lane's work is merged into `master`, remove the worktree folder and say in the hand-back which worktrees were closed and which are still open. Merged branches may stay, but keep the count small: at most 10 branches besides `master` (locally and on GitHub); past that, delete the oldest fully merged ones. Small edits can go straight onto `master`.
- Nothing loose at the root: notes go in `docs/`, scratch files are deleted before committing. Local-only files (`.env.local`, logs, `.pgdata`, build output) stay git-ignored.

