# Timetable Studio — orientation

School of Computer Science (BCA) timetable prototype. Other schools are out of scope.

## Layout
- `app/` — Vite + React 19 + TS (port 5180). State in `src/store/store.tsx`; server timetables in `src/store/serverTimetables.ts`; ports in `src/data/domains/*`. `VITE_BACKEND_DOMAINS` in `app/.env.local` picks which domains use the server. Teacher accounts get their own app in `src/features/teacherApp/`, student accounts theirs in `src/features/studentApp/`; everyone else gets the office shell in `src/shell/`.
- Colours: every colour lives in `app/src/styles/tokens.css` (light and dark); other CSS only uses `var(--…)`. `hexCheck.test.ts` refuses a colour anywhere else, `tokens.test.ts` checks contrast. Rules in `DESIGN.md`.
- `backend/` — Express 5 + Prisma 7 + embedded Postgres. Services in `src/services/`, routes in `src/http/routes/`. Service errors are `ServiceError` subclasses → 404/409/422.
- `shared/timetable-core/` — imported as `@core`: types, grid, `evaluate()`, solver input/output, CS data (`data/cs-school-2026-27.json`). `shared/face-engine/` — face matching rules.
- `solver/` — Python OR-Tools CP-SAT, v2 in `solver/solver/v2`, venv in `solver/.venv`.
- Product context: `PRODUCT.md`; look: `DESIGN.md`; UI rules that are easy to break: `docs/PROJECT-UI-AND-FUNCTION.md`; the day's rules: `docs/attendance-and-substitution.md`.
- Live updates: WebSocket at `/api/live` announces which area changed after every successful write; pages call `useLive([...topics], reload)` (`app/src/data/api/live.ts`). A new page that shows shared data should subscribe instead of polling. New route → check `topicsFor` in `backend/src/services/live.ts`.
- System log: `backend/logs/YYYY-MM-DD.jsonl` (JSON lines, request ids tie each request's steps together). Start with `cd backend && npm run logs -- --problems`, then `--req <id>`. Reference: `backend/LOGGING.md`.

## Run
- `Launch Timetable Studio.command` builds `app/dist` and runs app + API on one https address, port 8443 (database in `backend/.pgdata`).
- With live reload: `cd backend && npm run dev:local` (migrates, seeds, imports CS school) · `cd app && npm run dev`
- Dev is https (`app/scripts/dev-cert.mjs`, certs in `app/.certs/`). The app calls `/api` on its own address. All address settings are in `app/.env.local` (`DEV_HOSTS`, `API_PROXY_TARGET`, `DEV_HTTP`), see `app/.env.example`. Never hardcode a host or port in app code.
- Accounts (demo only): dev/dev123, registrar/registrar123, sara/sara123. Five wrong passwords make the account wait 15 s, doubling to 5 min.
- Live: the backend serves the built app itself (`APP_DIR=../app/dist`, headers + CSP in `src/http/web.ts`). Steps in `backend/README.md`. A new outside source (script, image, API) must be added to the CSP in `web.ts` and its test.

## Test (pipe through `tail` — only the summary lines matter)
- Core: `cd shared/timetable-core && npx vitest run 2>&1 | tail -5`
- Solver: `cd solver && .venv/bin/python -m pytest tests -q 2>&1 | tail -3`
- Backend: `cd backend && npx tsc --noEmit -p . | tail -5 && node scripts/with-embedded-pg.mjs npx vitest run 2>&1 | tail -6`
- App: `cd app && npx tsc -b --noEmit && npm run build 2>&1 | tail -4`
- App checks (no server, no browser, ~1 s): `cd app && npm test 2>&1 | tail -5`. Put screen rules in plain modules and check rendered HTML with `renderToStaticMarkup`. Prefer these and the backend tests (own throwaway database) over clicking through the UI; never add test data to the dev database.
- After a Prisma schema change or import: `cd backend && npx prisma generate`.
- Test first: every change starts with a failing test that shows the need (a bug: one that reproduces it; a feature: one that it works and one that it refuses misuse).

## Rules
- Plain college words in the UI (no "pool", "wall", "solver"). A lab is a normal class held in a lab room.
- Rule weights 0–100; 100 means never broken.
- Check UI changes in both light and dark themes, and at phone (390), tablet (768) and desktop widths. No fixed page widths: use `clamp()`/`min()`, wrapping rows and container queries.
- Don't reuse the shell's class names (`side`, `top`, `statusbar`, `inspect`) inside pages — the shell's phone and print rules will hit them.
- Nothing loose at the root: notes go in `docs/`. Local-only files (`.env.local`, logs, `.pgdata`, build output) stay git-ignored.
