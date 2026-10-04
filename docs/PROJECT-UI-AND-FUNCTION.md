# Timetable Studio — the rules of the house

Read this before changing anything in `app/`. It records the decisions that are
easy to break by accident and expensive to un-break: who sees what, how colour
works, and which stage of a timetable allows which edit. Everything here is
already true of the code — if you change one of these, change it here too.

---

## 1. Three roles, and only three

`dev`, `registrar`, `teacher`. Defined in `src/domain/types.ts`.

| | dev | registrar | teacher |
|---|---|---|---|
| Every page and every function | yes | — | — |
| Reads every setup page | yes | **yes** | — |
| Builds, generates, finalizes, publishes | yes | — | — |
| Changes teachers, subjects, rooms, rules | yes | — | — |
| Users, audit, reset, impersonation | yes | — | — |
| Timetables visible | all | all | **published only** |
| Own week | — | — | yes |
| Every class timetable | yes | yes | yes |

**The registrar is the client.** He sees everything and changes nothing. His
screen is not the dev's console with the buttons greyed out — pages that offer
him nothing to do must not show him dead controls. Hide an action he cannot take;
do not disable it. (`TeachersPage` is the pattern: `{canEdit && <button…>}`.)

**Passwords.** Every account, seeded or reset, is `<username>123`. One rule, no
exceptions. `defaultPasswordFor` in `src/domain/auth.ts` is the only place that
decides this, and `seedPasswordFor` is an alias of it. Hashes are SHA-256 and are
never reversible; a reset is the only recovery path.

### Where access is actually enforced

Two separate mechanisms. Do not confuse them.

1. **Permissions** — `DEFAULT_PERMISSIONS` in `src/domain/auth.ts`, checked with
   `permitted("…")`. Only `dev` holds any. This gates *writes*.
2. **Route scope** — `ROLE_ROUTES` in `src/shell/nav.ts`. This gates *visibility*,
   and it is the only thing separating the registrar from the teacher, since
   neither holds a permission.

The store clamps `route` against `ROLE_ROUTES` on every render, so a stale route
left over from another account lands on `ROLE_HOME` instead of rendering a page
that role was never meant to reach. Adding a page means adding it to the `Route`
union in `src/store/store.tsx`, to `NAV` and `ROUTE_TITLES` in `nav.ts`, to the
`page` map in `Shell.tsx`, **and** to `ROLE_ROUTES` for every role that gets it.
Miss the last one and the page is unreachable for everybody.

`ROLE_LABELS` and `ROLE_GROUPS` rename sidebar entries per role — the registrar
sees "Timetable", "Classes" and "Versions" where the dev sees "Editor",
"Sections" and "Saved timetables". Same page, reader's vocabulary.

**Substitutions is deliberately unfinished.** The page exists and is visible to
the registrar because he is the one who will assign cover, by hand, when a
teacher is absent. The system will not choose cover automatically. Leave the
logic alone until that workflow is designed; the page carries a note saying so.

---

## 2. Light and dark

Both are first-class. Light is the default and the one most people will use — it
reads as ordinary office software. Dark is the studio look and is what the `dev`
account opens on. The choice lives on the **account** (`User.theme`), not in
localStorage, so signing in anywhere gives the same person the same room.

The store stamps `document.documentElement.dataset.theme` and `color-scheme`.
Nothing else touches the theme.

### The one rule

**Never hard-code a colour.** Every colour is a token, declared twice in
`src/styles/app.css`:

- `:root { … }` — the complete light palette.
- `:root[data-theme="dark"] { … }` — the same names, dark values.

A literal `#3c4657` or `rgba(212,169,79,.2)` anywhere else is a bug: it will be
correct in one theme and wrong in the other. When a rule needs a tint of a token,
use `color-mix(in srgb, var(--token) N%, transparent)` — that follows the theme;
a baked rgba does not.

Tokens that exist specifically because a literal would break:

| Token | Why |
|---|---|
| `--on-gold` | text on a gold fill: near-black in dark, near-white in light |
| `--line-3` | the hover border, which is not the same grey in both |
| `--scrim`, `--shadow`, `--shadow-lg` | shadows read as black in dark and as warm grey in light |
| `--crest-a` / `--crest-b` | the crest gradient |
| `--dim-filter` | highlight dimming *darkens* in dark and *fades* in light |

Effects follow the same rule. Grid overlays (labs, conflicts, free periods, room
names, locked), the highlight glow, the sign-in radial and every panel shadow are
all mixed from tokens. If you add an effect, check it in **both** themes before
calling it done — a glow tuned on the dark grid usually disappears on the light one.

Print always forces the light palette (`@media print` redefines the tokens for
`:root` *and* `:root[data-theme="dark"]`), so a dark account still prints black on
white.

---

## 3. The timetable ladder

Four stages, defined in `src/domain/types.ts` (`STAGE`, `gridEditable`,
`configEditable`):

| Stage | Setup | Grid |
|---|---|---|
| `draft` | open | open |
| `finalized` | **sealed** | open (corrections only) |
| `published` | sealed | sealed |
| `archived` | sealed | sealed |

Publishing only ever happens from `finalized`. A published timetable archives the
one it replaces.

**Setup lives inside the timetable**, not at the snapshot root — `Timetable.config`
holds streams, sections, teachers, rooms, subjects, batch subjects and rules. The
store projects it: `snap = { ...rawSnap, ...activeTimetable.config }`, so all nine
setup pages keep reading `snap.teachers` and get the open timetable's version.
Writes go the other way through `savePatch`, which splits a patch on `CONFIG_KEYS`,
routes the setup half into the open timetable, and refuses it once that timetable
has left draft.

Consequences worth remembering:

- Two timetables may legitimately disagree about the rooms or the rules. That is
  the point — a published timetable keeps forever the setup it was generated from.
- A new draft picks its grid source and its setup source **independently**.
- Every copy duplicates the whole setup, so localStorage grows linearly with the
  number of copies. Fine at a dozen; not at a hundred. That is a problem for the
  real backend, not for the mock adapter.

---

## 4. Data layer

There is **no backend yet**. `MockAdapter` (`src/data/adapter/mockAdapter.ts`) is
localStorage under the key `timetable-studio.v1` plus a `BroadcastChannel` for
cross-tab sync. "Published for everyone" currently means everyone on this browser
profile. Sign-in is a client-side hash comparison and is not security.

`HttpAdapter` already satisfies the same `DataAdapter` contract, so one line in
`src/data/adapter/index.ts` moves the whole app onto an API when one exists.
Nothing above the adapter changes.

A standalone backend now exists under `../backend/` — a real Postgres schema
(Prisma), a service layer and an Express + zod REST API over the stable domain
(streams, sections, rooms, subjects, teachers), with a `vitest` suite. It is
**deliberately not wired to this app yet**: its data shape is the solver-oriented
relational model, not this app's `Snapshot`, so the `HttpAdapter` switch above is
still a later, separate job. The app continues to run entirely on `MockAdapter`.

### Migrations, not reseeds

Shape changes are handled by private migration methods on `MockAdapter`, called
from `load()`. Each one:

- **guards itself** — checks whether the snapshot is already in the new shape and
  returns immediately if so, so it is safe to run on every load;
- rewrites only what it must, and keeps anything a person actually changed (a
  chosen password is never overwritten — only a hash still matching the old seed
  default is moved);
- writes back to localStorage itself.

Never "fix" a shape problem by reseeding. That throws away the user's drafts.

The current chain is `migrateToThreeRoles` → `backfillPrimarySubjects` →
`ensureTimetableConfigs` → `ensureRealDataDraft`.

The CP-SAT generator in `../solver` is not wired to the app, so there is no
Generate action in the UI yet.

---

## 5. Writing the UI

- **The sidebar is the navigation.** It collapses to an icon rail (`[`) and hides
  entirely (`\`). The wordmark must *leave the layout* in rail mode, not merely
  fade — otherwise it pushes the collapse button out of reach and the sidebar can
  never be widened again. That bug has been fixed once; do not reintroduce it.
- **Right dock, not a top toolbar.** View, Slot, Find and Rules live in the
  inspector rail on the right. The Slot tab is hidden entirely for anyone without
  `grid.edit`.
- **Say what happens.** A control is named for its effect ("Finalize", "Publish"),
  and the toast afterwards confirms it in the same words. Errors say what to do
  next, not that something failed.
- **Space over density.** Panels breathe; tables are the exception and are allowed
  to be tight. Wide content scrolls inside `.table-wrap`, never the page body.
- **Fonts:** Fraunces for display, Public Sans for body, IBM Plex Mono for
  anything with digits that line up. Use `.mono` for those; it carries
  `tabular-nums`.
- **The status bar never wraps.** `.statusbar` sits over the grid column only, so
  with the dock open it is around 570px wide. Every child is `flex:none` and
  `white-space:nowrap`; the scope label is the single item allowed to ellipsize,
  and container queries drop the fill readout, then the scope, then the Zoom
  label, as it narrows. If you add an item, give it a `sb-opt-*` class and decide
  where it drops. Text wrapping in that bar is the bug that was fixed here — do
  not reintroduce it.
- **No wall of big numbers.** Headline figures (`.live-figs`, 27px display type)
  are for the two or three numbers a page actually exists to report. Everything
  else is a `.facts` strip (small, evenly-gridded counts) or a `.kv` list
  (label/value rows in a panel). A row of identical stat cards for every count on
  the page reads as filler.
- **Shared page furniture**, so pages look like each other rather than like
  whoever wrote them: `.page-head` (title left, its one or two controls right),
  `.page.narrow` (one reading column, every panel on the same 600px edge),
  `.page-note` (the closing muted line), `.facts`, `.kv`, `.live`, and
  `WeekTable` for any days-across/periods-down week. Reach for these before
  inventing a layout, and never set colour, width or size with an inline
  `style` — if a page needs a new shape, it needs a class in `app.css`.
- **Sidebar labels are left-aligned** (`.nav-text{text-align:left}`). A `button`
  centres its text by default, which made the whole rail look ragged.
- **Reduced motion is honoured globally** at the bottom of `app.css`. Do not add
  an animation that ignores it.

---

## 6. Before you say it works

1. `npx tsc --noEmit` and `npm run build` both clean.
2. Sign in as **all three** roles and look at the pages you touched. A change that
   only works for `dev` is half a change.
3. Look at it in **both themes**.
4. If you touched the adapter, load once with existing data in localStorage as
   well as from a clean profile — the migration path and the seed path are two
   different code paths and both have to work.
