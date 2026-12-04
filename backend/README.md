# backend/

Node/TypeScript layer for the college timetable generator. Owns the Postgres
schema (via Prisma), the constraint-catalog + period-grid seed, and eventually
the REST + WebSocket API and admin UI. The CP-SAT solver itself is a
separate Python process (not in this folder), called by this backend when a
new timetable is generated.

## First-time setup

Three one-time steps before anything else works. In order:

### 1. Install Docker Desktop

Download from **https://www.docker.com/products/docker-desktop/** (pick the
Apple Silicon build — your Mac is arm64). Standard `.dmg` installer,
drag to Applications, launch once, wait for the whale icon in the menu bar
to settle. Nothing else Docker-related needs configuring.

### 2. Start the local Postgres

From this folder:

```bash
docker compose up -d
```

Runs Postgres 16 in a container, bound to `127.0.0.1:5432` only (never
your LAN). Data persists in a named volume across restarts. Stop it with
`docker compose down`; `docker compose down -v` also wipes the data volume.

### 3. Install Node deps and run the initial migration

```bash
npm install
cp .env.example .env       # only if .env doesn't already exist
npx prisma migrate deploy
npx prisma db seed
```

The first applies every migration under `prisma/migrations/`; the second
fills the ConstraintRule catalog and the PeriodSlot grid (Mon–Fri × 5
periods, Sat × 4 periods). Since Prisma 7 the settings (database address,
migrations, seed) are in `prisma.config.ts`, and migrate no longer seeds by
itself. For everyday work `npm run dev:local` does all of this.

Verify it worked:

```bash
npx prisma studio
```

Opens a browser tab at localhost:5555 with a table browser. Should show
19 rows in ConstraintRule and 29 rows in PeriodSlot.

## What's actually here

- `prisma/schema.prisma` — the full data model. Every design decision (why
  subjects are per-(stream, year), why labs are pinned, why teacher fair-load
  is soft not hard, etc.) is written up in `docs/schema-design.md`.
- `prisma/seed.ts` — run with `tsx` (see `package.json#prisma.seed`); seeds the two tables the codebase owns: the
  `ConstraintRule` catalog (constraint TYPES the solver knows how to apply)
  and the `PeriodSlot` grid (day/period timing). Everything else — streams,
  sections, teachers, subjects, `ConstraintConfig` overrides — is entered
  via the admin UI (which doesn't exist yet).
- `docker-compose.yml` — the local Postgres. Bound to localhost only, dev
  credentials in plaintext, deliberately not production.
- `src/` — the TypeScript service layer and a standalone Express + zod REST API
  over the **stable** domain: streams, sections (batches), rooms, subjects,
  teachers (+ subject specializations, availability blocks, stream links), and
  read-only access to the seeded constraint-rule catalog and period grid.
  Security via `helmet` (headers) and `cors` (allowlist). Prisma parameterizes
  every query, so the layer is SQL-injection-safe by construction.
- `test/` — a `vitest` suite that runs against a real, throwaway Postgres booted
  by `scripts/with-embedded-pg.mjs` (no Docker needed) and exercises the service
  functions, the validations Prisma can't express, and the HTTP routes.
- `docs/schema-design.md` — schema rationale, three-layer
  constraints-as-data design, open questions (theory-room scheduling scope,
  `ConstraintConfig.scopeId` polymorphism, single-published-run enforcement),
  and full revision history.

## Run it, right now

Two ways to get a running database:

```bash
# A) The one to use. Embedded Postgres kept in backend/.pgdata, so accounts and
#    issued cards are still there tomorrow. No Docker needed.
npm run dev:local             # -> http://127.0.0.1:4000/health

# A2) Same, but throwaway: the database is deleted when you stop it.
npm run dev:embedded

# B) Docker Postgres (persistent) — the canonical dev database.
docker compose up -d
cp .env.example .env
npx prisma migrate deploy && npx prisma db seed
npm start                     # -> http://127.0.0.1:4000/health
```

The API is at `/api/streams`, `/api/sections`, `/api/rooms`, `/api/subjects`,
`/api/teachers`, `/api/users`, `/api/roles`, `/api/auth`,
`/api/catalog/{constraint-rules,period-slots}`.

The React app connects to it one domain at a time — nothing is wired by default.
`npm run dev:embedded` allows the app's dev origin (`http://localhost:5180`)
automatically; in the app, `npm run dev:backend` points sign-in and accounts here
(see `app/.env.example` for the full list of domains you can move over).

## Running it live

One Node process serves both the app and the API on one address, so there is no
CORS and the sign-in token only ever goes back to the server that issued it.

```bash
cd app && npm run models && npm run build      # app/dist
cd ../backend && npx prisma migrate deploy
APP_DIR=../app/dist TLS_CERT=/path/fullchain.pem TLS_KEY=/path/privkey.pem \
  PORT=443 HTTP_REDIRECT_PORT=80 npx tsx src/index.ts
```

- Headers (helmet, `src/http/web.ts`): strict Content-Security-Policy (only this
  server's scripts plus the hash of the theme line in `index.html`, worked out at
  start), COOP/COEP for the face reader, HSTS, no-referrer. Built files under
  `assets/` are cached a year; every other address gets `index.html`, except
  `/api/*` and `/health`, which never answer with the page.
- https (`src/http/listen.ts`): `TLS_CERT` + `TLS_KEY` (both or neither),
  TLS 1.2 or newer; `HTTP_REDIRECT_PORT` sends plain http to https.
- Behind a proxy that does https instead: leave the TLS settings out, set
  `TRUST_PROXY` to the number of proxies, keep `APP_DIR`.
- `/drive.html` (the Google Drive tab) gets its own headers instead: its own CSP
  (Google's sign-in and Picker hosts), COOP `same-origin-allow-popups`, no COEP,
  `strict-origin`. The server refuses to start if that page has an inline script.
  Turn the Drive button on with `GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_API_KEY`
  and `GOOGLE_DRIVE_APP_ID` (never the client secret); see
  `docs/LAUNCH-CHECKLIST.md` › Google Drive.
- Do not seed the live database with `prisma db seed` (demo accounts); see
  `docs/LAUNCH-CHECKLIST.md`.

## Sign-in cards (QR)

Everyone with an account can sign in by showing a QR card instead of typing a
password. Cards are issued from the database and written to disk by category:

```bash
# from the repo root, once: put the app's 43 teachers into the database
node scripts/import-app-teachers.mjs

npm run users:provision   # one account per teacher, plus registrar (idempotent)
npm run qr:cards          # a card for everyone without a working one -> qr-cards/<role>/<username>.svg + sheets
npm run qr:cards -- --user sara --replace   # replace one lost card (the old one stops working)
npm run qr:cards -- --replace          # re-cut everyone — every card in use stops working
npm run qr:cards -- --out ~/Desktop/cards
```

Both scripts talk to the database directly, so point `DATABASE_URL` at it first
(with `npm run dev:embedded` running, that is
`postgresql://timetable:timetable@127.0.0.1:55432/college_timetable?schema=public`).

Everyone can also see and replace their own card from **My account** in the app
(`GET`/`POST /api/auth/me/qr`) — a lost card should not need an admin.

`qr-cards/` holds live credentials — anyone with a card can sign in as that
person — so it is git-ignored and should be handed out in person. Every run
issues a **new** credential and revokes the previous one, which is also how a
lost card is replaced. The stored side is only `SHA-256(secret)`, the plaintext
exists nowhere but the SVG, and `manifest.json` deliberately records who and when
but never the payload. The admin can do the same thing for one person at a time
from the app's Users & roles page.

## Tests

```bash
npm test          # boots a throwaway real Postgres, migrates, seeds, runs vitest
npm run typecheck # tsc --noEmit
```

No Docker required for either. The test run applies the committed migration and
the seed to a fresh embedded Postgres so the tests exercise the true schema
(enums, Json, the two double-book unique indexes), then tears it down.

## What's NOT here yet

- No WebSocket / live-push layer, no admin UI.
- No CP-SAT solver, and no write path for `TimetableRun` / `ScheduleSlot` — the
  generation pipeline is deliberately left for later, since it will change most.
- No auth/users model, and no wiring into the React app.

## Prisma version pinning

`prisma` and `@prisma/client` are pinned to **6.19.3**, not `latest`. Prisma's
`latest` npm tag currently points at `8.0.0-rc.12`, a preview of a
restructured "Prisma Developer Platform" CLI tied to their hosted product —
a different tool from the self-hosted `schema.prisma` + `migrate` + `generate`
workflow we use. Don't blindly bump without deciding what `latest` means at
that time.

## Common commands

```bash
docker compose up -d              # start Postgres
docker compose down               # stop Postgres (data preserved)
docker compose logs -f db         # tail DB logs

npx prisma migrate dev --name X   # create + apply a new migration
npx prisma db seed                # re-seed catalog/period tables (idempotent)
npx prisma studio                 # browse the DB in a web UI
npx prisma migrate reset          # nuke DB, re-apply all migrations, re-seed
```
