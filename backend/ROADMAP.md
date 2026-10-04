# Backend — Goal vs. Reality

The living record of what the backend **is**, what it is **meant to become**, and
what was deliberately **left for later**. Keep this current: when a deferred item
gets built, move it up and tick it; when a new "we'll do this later" decision is
made, write it down here the same day. This file is the source of truth for
"what's left" — not chat history.

_Last updated: 2026-09-10_

---

## The goal (what the finished backend is for)

A real server + database that the college timetable app talks to, that can:

- hold all the setup data (streams, sections/batches, rooms, subjects, teachers),
- generate a valid timetable from that data and the constraint rules,
- save, version, finalize and publish timetables,
- let the registrar assign substitutions by hand,
- authenticate the three roles (dev, registrar, teacher) and enforce who can do what.

It must stay correct even as Year 1 / Year 2 / Year 3 data is added — the setup
domain was built with that in mind and should not need reshaping for it.

---

## Reality (what exists today)

### ✅ Done, tested, working

- **Database structure** — real Prisma schema, migrated and applied (not just a
  design doc). Migrations `20260903143959_init`, `20260903185213_add_auth_rbac`.
- **Authentication, roles & access control (RBAC)** — the whole first deferred
  item, built and tested (added 2026-09-04):
  - **Login / sessions**: `POST /api/auth/login`, `/logout`, `GET /me`. DB-backed
    opaque bearer tokens (only a SHA-256 hash of the token is stored; revocable).
  - **Passwords**: bcrypt (salted, slow) on the backend. Default and reset both
    `<username>123`; a reset is the only recovery path and also kills the target's
    live sessions.
  - **Dynamic roles**: a code-owned `Permission` catalog (~10 keys) that dynamic
    roles point at. The dev can create/rename/delete roles and set each role's
    permissions at runtime — `dev`/`registrar`/`teacher` are just seeded defaults.
  - **Enforcement**: one `authenticate` gate in front of every route except
    `/health` and login; per-route `requirePermission`. Services stay
    permission-agnostic (still callable from tests/scripts).
  - **Management endpoints**: `/api/users` (create/update/deactivate/reset),
    `/api/roles` (+ `PUT /:id/permissions`), `/api/permissions`, `/api/audit`.
  - **Guard rails**: the `dev` system role can't be deleted or stripped; no change
    may leave zero active users able to manage access (transaction-checked); an
    audit log records logins, resets, impersonation and every role/user change.
  - **Impersonation**: `POST /api/auth/impersonate/:userId` (dev only), auditable,
    with `stop-impersonation`.
- **Setup / data-management CRUD**, all unit-tested (typecheck clean):
  - Streams
  - Sections (batches)
  - Rooms
  - Subjects (with THEORY/LAB/COMBINED coherence checks)
  - Teachers, plus:
    - subject specializations (primary/secondary)
    - availability blocks
    - teacher ↔ stream links
  - Constraint catalog + period grid (read-only)
- **Baseline security**: Prisma (SQL-injection-safe), zod (input validation),
  helmet (secure headers), cors (origin allowlist).
- **Standalone REST API** (Express) + test harness on real embedded Postgres
  (no Docker required).
- **QR sign-in**: one live `QrCredential` per user (only `SHA-256(secret)` stored,
  single indexed lookup), public rate-limited `POST /api/auth/qr-login`, and
  issue/status/revoke under `users.manage`. `npm run users:provision` gives every
  teacher an account; `npm run qr:cards` issues everyone a card and writes
  printable SVGs to `qr-cards/<role>/`. Verified end to end: a written card
  decodes with the same reader the app's camera uses and opens a session in the
  right role, and re-issuing refuses the old card.
  - The camera reader is **ZXing-C++ via WebAssembly** (`app/src/features/auth/qrDecoder.ts`),
    with the browser's own `BarcodeDetector` first where it really supports QR.
    It replaced jsQR, which gave up on a card held off the camera axis: measured
    against synthetic camera frames, jsQR failed from ~45° of yaw while ZXing
    reads past 55°, at roughly half the time per frame. The `.wasm` is bundled
    from `node_modules`, never a CDN, so sign-in works with no network.
  - **Run the backend with `npm run dev:local`.** `dev:embedded` builds its
    database in a temp folder and deletes it on exit, which silently voids every
    printed card; the launcher at the repo root now starts `dev:local` itself and
    waits for `/health` before opening the app.
- **The backend is the authority on access**: its permission catalog now covers
  the timetable domain too (`grid.edit`, `grid.lock`, `timetable.manage`,
  `timetable.publish`, `rules.manage`), so a role means one thing across the
  system. The app takes the permission list from the session and no longer
  decides for itself; `app/src/data/api/apiClient.ts` no longer falls back to
  logging in as the dev, which had made every role secretly the dev.
- **A session survives a reload** (token kept, `/api/auth/me` re-checks it) and
  ends on sign-out (`/api/auth/logout`).

### ❌ Not built yet (deferred on purpose)

Ordered roughly by what should come first. (Item 1, authentication &
authorization, is now ✅ built — see above. What remains of that theme is only
the app-side wiring in item 6.)

1. **Timetable generation (solver)** — the CP-SAT generator in `../solver` is not
   wired in. No "Generate" function.
2. **Saving a generated timetable** — the `TimetableRun` / `ScheduleSlot` write
   path.
3. **Constraint tuning** — `ConstraintConfig` editing on the backend. The
   catalog can be listed, not configured. _2026-09-10:_ the **app** side is
   built — the rule book moved to 0–100 weights and the Rule manager page was
   rebuilt around sliders (see the standing decision below). The backend still
   needs to store a weight, a per-rule note, and the four new rule ids.
4. **Publish / finalize lifecycle** — draft → finalized → published → archived
   stages exist in the app, not the backend.
5. **Substitutions** — intentionally manual: the registrar assigns cover by hand.
   The system will not choose cover automatically. Build only when that workflow
   is designed.
6. **App ↔ backend wiring** — the app runs on its mock adapter by default, with opt-in per-domain wiring:
   - _2026-09-04 update:_
     - The **Teachers** domain is wired via a per-domain **port + mapper + registry** pattern behind the `VITE_BACKEND_DOMAINS` flag, mock still the default.
     - The **Auth** domain is wired the same way, and includes **QR identity sign-in** (`QrCredential` model, `POST /api/auth/qr-login`, issue/revoke under `users.manage`).
     - The **Rooms**, **Streams**, **Subjects**, **Sections**, **Timetables**, and **Substitutions** domains are all fully wired via their respective port + mapper + registry modules behind `VITE_BACKEND_DOMAINS`.
     - Timetables & Substitutions ports satisfy the port contract and fall back gracefully to snapshot state while backend generation / manual workflows are deferred.


---

## Standing decisions & constraints (the "for later" notes)

These are choices already made that any later work must respect.

- **Dynamic roles** (revised 2026-09-04, supersedes the earlier "three roles
  only"): the backend has a code-owned permission catalog and DYNAMIC roles — the
  dev creates/renames/deletes roles and assigns permissions at runtime.
  `dev`/`registrar`/`teacher` are seeded defaults, not a fixed set. Only the `dev`
  role is `isSystem` (undeletable, always all permissions). The *app* still ships
  the three fixed roles until item 6 wires it to this backend; that's the app's
  concern, not the backend's.
- **Passwords**: on the **backend**, bcrypt (salted, slow) — the real security
  upgrade. Default and reset are both `<username>123`; a reset is the only recovery
  path (and revokes the target's sessions). The dev can reset and impersonate
  (impersonation is auditable). The *app's* client-side login still uses unsalted
  SHA-256 — a separate, weaker layer that item 6 will retire in favour of the
  backend's `/api/auth`.
- **Rules carry a weight, not a severity** (decided 2026-09-10, supersedes the
  hard/soft split). Every rule holds a number from 0 to 100. **100 is a wall** —
  refused outright, whatever the rest of the timetable would gain. 1–99 compete,
  and breaking a lighter rule to satisfy a heavier one is the correct answer, not
  a compromise. **0 is off**, so there is no separate enabled flag. Weights are
  meant to be compared as weight × how far the whole timetable sits from
  satisfying the rule — not one broken instance against another — so a rule
  checked five hundred times a week cannot outvote one checked once; the solver
  must honour that when item 1 is built. Each rule also carries a free-text
  `note` the registrar writes and the checker never reads.
- **Four rules were added and two rewritten** at the same time: `required-classes`
  (100), `teacher-weekly-load` (85), `teacher-load-fairness` (65) and
  `free-period-fairness` (60) are new; `free-at-end` became
  `free-period-placement` (a gap beside lunch is fine, a stranded one is not) and
  `teacher-consecutive` became `teacher-breaks` (a preference at 35, never a
  blocker). The combined-class test no longer compares rooms — two sections
  sitting together are recorded under two home-room numbers, which was flagging
  eleven legitimate classes as double-bookings.
- **Weights start above what the old timetable manages, on purpose.** Rules the
  real timetable holds perfectly are walls; rules it breaks constantly (load
  fairness above all) are evidence of a person balancing by hand in December, not
  of college policy. Enforcing them is the reason to have a machine.
- **Substitutions**: deliberately manual (see deferred item 6).
- **Frameworks**: use them for safety/security and to make things easy — but only
  where there's real benefit. Don't over-engineer.
- **Seed runner**: uses `tsx` (the old `ts-node --compiler-options` form was
  broken and was replaced).

---

## How to keep this file honest

- When you build a deferred item: move it from ❌ to ✅, note the migration/PR.
- When a new "later" decision is made: add it under the relevant section the same
  day, with the reason.
- Convert relative dates ("next week") to absolute dates before writing them.
- If reality and this file disagree, fix this file — it is meant to match the code.
