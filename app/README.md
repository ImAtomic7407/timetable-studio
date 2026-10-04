# Timetable Studio

The front end for the college timetable system. Dark, gold, spacious; sidebar-led;
opens straight on the editor.

```bash
npm install
npm run dev        # http://localhost:5180
npm run build
npm run typecheck
```

Or just double-click **Launch Timetable Studio.command** in the folder above this
one: it installs what is missing, starts the server and opens the browser. Closing
that Terminal window stops it.

## Signing in

Three kinds of account, and **every password is the username with `123` after it**
(`dev` / `dev123`).

| Username        | Role      | Sees |
|-----------------|-----------|------|
| `dev`           | Developer | everything: builds, generates, publishes, manages accounts |
| `registrar`     | Registrar | every page, read-only — nothing he touches changes anything |
| one per teacher | Teacher   | their own week and every class timetable, from what is published |

A teacher's username is the local part of their college email — `Dr. Ravi` signs
in as `ravi` / `ravi123`. There are 43 of them.

The registrar and the teacher hold **no permissions at all**. What separates them is
what they are shown, and that lives in `ROLE_ROUTES` in `src/shell/nav.ts`, not in
the permission matrix.

Passwords are stored as SHA-256 hashes — no one can read one back. A reset from
Users & roles puts the account back on `<username>123` and forces a change at next
sign-in. The dev can also **View as** any user from Users & roles; the system then
looks exactly as it does to them, and every action is logged against the real
account.

## Light and dark

Each account carries its own theme, chosen in Settings and saved to the account
rather than the browser. Light is the default — it reads as ordinary office
software, which is what the registrar and the teachers want. The dev account
starts on dark.

Every colour in `src/styles/app.css` is a token defined twice: once on `:root`
(light) and once on `:root[data-theme="dark"]`. **Nothing anywhere may hard-code a
colour** — see `docs/PROJECT-UI-AND-FUNCTION.md`.

## What is where

```
src/
  domain/          types, the rule engine, password + permission helpers — no React
    types.ts       Section, Teacher, Subject, Room, Timetable, BatchSubject, Rule…
    rules.ts       twelve rules, each independent; evaluate() returns violations
    auth.ts        SHA-256 hashing, default passwords, the permission matrix
  data/
    seed.generated.ts   the real semester (16 sections, 43 teachers, 480 sessions)
    adapter/            MockAdapter (localStorage + cross-tab sync) | HttpAdapter
  store/store.tsx  one provider: session, selection, history, every mutation
  shell/           sidebar, top bar, route table
  features/        one folder per area, one file per page
  styles/app.css   design tokens, then components — no framework
```

Swap the data layer by editing one line in `data/adapter/index.ts`. Nothing above it
knows where the data lives.

## Named timetables and the three stages

Every timetable is a complete, independent copy — not just of the week, but of the
**setup** it was built from: streams, sections, teachers, rooms, subjects, batch
adjustments and rules all travel inside it. Two timetables can disagree about any
of that, and a published one keeps forever exactly what it was generated against.

Each copy climbs three stages, and each stage gives up freedom for trustworthiness:

| Stage | Setup | Grid |
| --- | --- | --- |
| **Draft** | editable | editable |
| **Finalized** | sealed | still correctable |
| **Published** | sealed | sealed |

- **Draft** — the workbench. Change any setup, rebuild the week, throw it away, repeat.
- **Finalized** — a finished timetable you are keeping but not putting live. Its setup
  is sealed so the product cannot drift. *Reopen as draft* unseals it again.
- **Published** — live for everyone. The previous live one is archived. Publishing is
  only possible from a finalized timetable, and is blocked while hard conflicts remain.

**Importing a setup.** A new draft picks two things independently: whose *grid* it
starts from, and whose *setup* it is built against. An existing draft can also pull a
whole setup in at any time — *Saved timetables → Import setup into…* — which replaces
teachers, rooms, subjects, batch adjustments and rules while leaving the grid alone.
Changing them afterwards never touches the timetable they came from.

Also on that page:

- **Real data — as generated** — a draft holding the semester exactly as the
  generator produced it. It is there to copy from; leave it untouched.
- **Finalize as…** in the top bar — keeps the current state as a named finalized copy.
- Open, rename, duplicate or delete any copy; a published one cannot be deleted.
- Setup pages stay readable at every stage. When the open timetable is not a draft, a
  banner says so and edits are refused rather than silently applied.

## The editor

- **Wall** — 16 sections down, six days × five periods across, zoomable and scrollable.
- **Section** — periods down, days across, for one batch.
- **Teacher** — the same shape, for one teacher's week.
- Every control lives in the right-hand dock, which is a permanent icon rail with a
  panel that slides out of it: **View** (layout, focus, and the overlays that paint the
  grid), **Slot**, **Find**, **Rules**. Clicking the open tab's icon collapses the panel
  back to the rail.
- Overlays tint the grid (conflicts, labs, free periods, rooms, locks); **Find** dims
  everything that does not match and lifts what does; neither ever moves a cell.
- Shift-click builds a selection; the Slot panel edits one slot or applies to all of them.
- ⌘Z / ⇧⌘Z undo and redo — also in the status bar, which shows the current view, the
  conflict counts, fill, selection and zoom.
- The sidebar has one control per axis: the chevron in its header (or `[`) switches
  between wide and the icon rail; the button in the top bar (or `\`) hides and shows it,
  restoring whichever width it had. `]` toggles the right panel, `F` jumps to Find.

## Rules

Twelve rules live in `domain/rules.ts` and are configured as data — severity, on/off
and limits are editable in Rule manager and take effect immediately. The seeded
semester passes all of them.

## Not built yet

- QR sign-in is the UI only; nothing polls for approval.
- The CP-SAT generator (`../solver`) is not wired in — no **Generate** action in the grid.
- Publishing is direct; there is no submit-for-approval step.
- Live editing across devices is cross-tab (BroadcastChannel), not networked.
- Sessions cannot yet be dragged between slots; edits go through the inspector.
