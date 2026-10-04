# Project status

The running record of this project: what is built, what is open, and what was
decided. Update it at the end of every piece of work — newest entry first in the
log. Older, detailed reports are in `docs/history/ (not in the public copy) `.

## Built

- **Timetable** — CS school data, generator (stops once no better week turns up
  for 20 s), editor, rule manager (weights 0–100, 100 = never broken), per-class
  subjects, saved timetables, publishing, "Try a different arrangement".
- **People** — every teacher on the timetable has a login and can have a QR card;
  a named stand-in can be made a real teacher (checked for double-booking, load
  and cover). "View as teacher" shows their week.
- **The day** — teacher attendance (card scanning, typed card codes, live
  register, classes needing cover), leave requests with notifications, and
  substitutions (ranked suggestions from teachers marked in, assign, automatic
  hand-back on arrival, weights in Settings). Design: `docs/attendance-and-substitution.md`.
- **Teacher side** (`app/src/features/teacherApp/`) — any teacher account opens
  its own app: Today deck (follows the clock, tick + vibration per period,
  cover cards arrive live), Timetable (my week / all classes, with a
  "Classes you are covering" list for the next two weeks and cover periods
  marked in the grid), Messages (a chat with the office — the teacher's lines
  on the right, the office's on the left; every notice arrives in it, and a
  cover's buttons "I'll take it" / "Can't take it" (reason required) / Reply /
  See in My week sit under the office's note that gave it; no separate
  Notices list), Ask for days off (reuses the office leave form), Settings (look,
  scroll feel, password, sign-in card). Add `?at=HH:MM` to pin the clock.
- **Office Messages** — one conversation per teacher, shared by the whole
  office; a declined cover is answered there ("Let them off" / "They keep it")
  and flagged on its Substitutions card. The system also writes a short note
  into the teacher's conversation (message kind `notice`) whenever something
  happens to them: leave asked, given, approved, declined or cancelled; a cover
  given or taken back (`backend/src/services/notifications.ts` → `noteInThread`).
- **Live updates** — every signed-in screen hears about a change the moment
  it is saved (WebSocket at `/api/live`), so several people on different
  accounts see the same thing. Pages use `useLive([...topics], reload)`
  (`app/src/data/api/live.ts`); see the log entry of 2026-09-24 (evening).
- **Accounts** — Users & roles › Add account makes a dev, registrar or teacher
  sign-in (first password `<username>123`).
- **Sounds** — a soft click on press and a two-note ping for a new notice
  (`app/src/ui/sound.ts`); switch in Settings, kept per device.
- **System log** — JSON lines in `backend/logs/`, see `backend/LOGGING.md`.

## Open

Nothing open. Ideas for later: a proper card layout for the timetable grids on
phones (they scroll sideways today, which works but is not ideal).

## Decisions to keep

- School of Computer Science only; don't restore the archived schools unless asked.
- Plain college words in the UI. A lab is a normal class held in a lab room.
- One folder, one `master` branch. Worktrees only as three reusable lanes
  (`ui`, `backend`, `connect`) under `.claude/worktrees/`; each is removed once
  merged, and every hand-back lists worktrees closed and still open. Merged
  branches may stay, but no more than 10 besides `master`; past that the oldest
  merged ones are deleted.
- UI changes are checked in light and dark themes and in a real browser.

## Test baseline (2026-09-24)

Core 31 · Solver 31 · Backend 177 (+2 skipped) · App 20 (`npm test`, ~1 s) · both typechecks clean · app build clean.

## Log

- **2026-09-24 (late night, 2)** — A cover teacher who goes on leave loses the cover.
  - Before: covers were only handed back when the absent teacher came in. A teacher given a
    cover and then put on leave kept it (seen with Ms. Anaya).
  - Now: after any attendance mark, and after leave is approved, added or cancelled, covers not
    yet begun are checked again. A cover whose teacher is on leave for that period (marked on
    leave, or approved leave for that half of the day) is dropped: the class needs cover again on
    Substitutions ("Cover teacher on leave") and the teacher is told in the chat.
    Not having scanned in yet does not count as away. A class already under way keeps its cover.
  - `cover.ts` `reconcile` / `reconcileRange`; leave routes call it. Backend 177 passed.

- **2026-09-24 (late night)** — Turning down a cover is taps, not typing.
  - Teacher: "Can't take it" now sits next to "See in My week". It opens ready reasons
    (own class, exam duty, on leave, meeting or other duty); one tap sends it to the office.
    "Write my own" is still there. While the office decides, "I'll take it" withdraws the request.
  - Office: on the request, "Let them off" or "They keep it", then one tap on a ready reason
    (or write one) sends the answer. Let off frees the class on Substitutions, as before.
  - Reasons live in `teacherApp/chat.ts` (`DECLINE_REASONS`) and `ops/answerReasons.ts`. No server change.
  - Checked: `npm test` 20 passed; a browser check of just this flow (faked replies,
    desktop and phone): each tap sent one request with the reason, no sideways scroll.

- **2026-09-24 (night)** — Teacher chat could not be scrolled.
  - Cause: opening the chat marked it read (a write), every write makes the chat
    reload, and each reload marked read again — about 9 requests a second — and
    each reload jumped back to the newest line.
  - Fix: mark read only when an office line is unread (`needsRead`), and move the
    chat only when something new arrives, the teacher sent it, or a cover was
    asked for (`scrollPlan`, both in `teacherApp/chat.ts`, covered by `npm test`).
  - Checked in the browser on the chat only, with a 40-line chat faked in the
    test browser (nothing written to the server): scrolls and stays, desktop
    and phone; 5 requests instead of 45.

- **2026-09-24 (late)** — Teacher Messages is a chat; covers are answered in it.
  - Teacher's own lines on the right, the office's on the left (notes too, no
    longer centred). The Notices list/tab is gone: every notice already writes
    a line into the chat, and opening Messages marks notices read.
  - The office's note that gives a cover carries the cover's details and
    buttons: I'll take it (new: `acceptedAt` on CoverAssignment, migration
    `20260924200000_cover_accepted`, `POST /api/messages/mine/covers/:id/accept`,
    writes a `cover.accepted` line; taking it after asking to be let off
    withdraws the request), Can't take it (reason form), Reply (fills the
    composer), See in My week. `GET /api/messages/mine/covers/by-id?ids=` gives
    the covers the chat names. A cover pop-up's Open now goes to that note.
  - Checking without a browser: layout rules live in
    `app/src/features/teacherApp/chat.ts`; `cd app && npm test` renders the chat
    pieces to HTML and checks sides and buttons (vitest, no server, no data).
    Backend tests run on their own throwaway database.

- **2026-09-24 (night)** — Cover notices now show the cover.
  - A cover notice carries the cover's id (`subjectId` on notifications). Open
    (in Messages › Notices or on the pop-up) goes to Timetable › My week, picks
    that day and outlines the period and its row for 4 s.
  - My week lists "Classes you are covering" (this week plus the next 14
    teaching days) with day, period, times, class, room, whose class, and a
    "Yours" / "Waiting for the office" tag; cover periods are marked "Cover" in
    the grid and the day buttons get a dot. Route: `GET
    /api/messages/mine/covers?dates=a,b,…` (up to 14 dates).
  - Cover is the teacher's by default: the notice and the thread note end
    "It is yours unless you tell the office you can't take it." Declining still
    goes to the office, who lets them off or keeps it (unchanged).
  - If a teacher gets no notice: the cover must go to a teacher with a linked
    account, and the API must be restarted after pulling for live pop-ups.

- **2026-09-24 (evening)** — Real-time across the system, office-only cancel of
  approved leave, Add account, sounds, smoother teacher menu.
  - Live: the API keeps a WebSocket at `/api/live` (`backend/src/http/live.ts`).
    It only says *which area* changed (`leave`, `messages`, `notifications`,
    `cover`, `attendance`, `timetables`, `setup`, `users`); each screen then
    reloads through its normal, permission-checked route, so nobody is sent
    data they may not see. Any successful write announces its area on its own
    (middleware in `server.ts`, map in `services/live.ts` → `topicsFor`);
    notices go only to the people they are for. Sign-in on the socket is the
    first message (a token in the address would land in logs). The app
    reconnects by itself and reloads everything after a gap; timers only run
    while the connection is down. Vite forwards it (`ws: true`).
  - Measured in a browser with three accounts at once (dev, registrar, a
    teacher): a leave request, an approval, messages both ways and a new
    account showed on the other screens in 70–200 ms. Before, the bell waited
    up to 30 s and other pages 5–60 s.
  - Leave: a teacher can withdraw only a request that is still waiting. Once
    approved, only the office can cancel it (server refuses with 409; the
    teacher's row says "To change it, ask the office").
  - Users & roles › Add account: name, username (suggested from the name),
    role, and for a teacher which teacher they are. First password
    `<username>123`.
  - Sounds: click on press, ping for a new notice; switch in both Settings.
  - Teacher menu: no longer animates width/height (the page re-laid out every
    frame, which felt laggy) or overshoots; the panel keeps its size and is
    revealed with a clip, 0.46 s open / 0.3 s close, calm ease.
- **2026-09-24 (later)** — Phones on the same wifi, over https. The dev app
  now runs on `https://localhost:5180` and, from a phone,
  `https://<your-mac>.local:5180` (the wifi IP works too). Everything a
  browser keeps for secure pages now works on the phone: camera QR sign-in,
  sign-in, all pages. Checked at 390 wide over the wifi IP: secure page,
  camera available, sign-in works, no errors.
  - How: `app/scripts/dev-cert.mjs` makes a local certificate authority (once)
    and a certificate for localhost, the .local name and the current wifi IPs,
    remade on start when they change. The authority may only vouch for local
    names and private IPs. Files in `app/.certs/` (ignored by git; holds a key).
  - The page calls the API on its own address (`/api/...`); the dev server
    forwards it (`API_PROXY_TARGET`). No backend address in the browser, no
    CORS, no mixed content.
  - Changing address or domain: one line in `app/.env.local` —
    `DEV_HOSTS` (extra local names/IPs for the certificate),
    `API_PROXY_TARGET`, `DEV_HTTP=1` for plain http. See `app/.env.example`.
    A deployed app on a real domain gets its certificate from the host and
    serves the API on the same domain; `VITE_API_URL` only if it's elsewhere.
  - First time: the launcher asks this Mac to trust the certificate
    (password prompt). On a phone, open `https://<your-mac>.local:5180/dev-ca.crt`
    and install it — iPhone: Settings › General › VPN & Device Management ›
    install, then Settings › General › About › Certificate Trust Settings ›
    turn it on. Android: Settings › Security › Install a certificate › CA.
    Without it the phone shows a "not private" warning you can continue past.
  - Vibration on a lesson tick stays Android-only (iPhone has no web API).
- **2026-09-24** — Motion. Teacher menu drop now opens on a real spring
  (`--spring` in `teacherApp.css`, a `linear()` curve): height stretches up
  first, width spreads a beat later, overshoots ~8% and settles in ~0.5 s;
  entries rise in one after another from the bottom; the drop squashes a
  little when pressed and closes on a softer spring. Page changes are now
  clearly visible on both sides: the page rises 24 px out of a blur, its blocks
  arrive one after another (`:where()` so a page's own animation still wins,
  `backwards` so nothing is left behind), and the top line is thicker with a
  glow. All off under reduced motion.
- **2026-09-23 (later)** — Screens of any size. No fixed page widths: the top
  bar is a container query (button words drop away as it narrows), page
  headers, search boxes and tool rows wrap, pop-up dialogs render at page level.
  Checked every office page at 390 and 768 px wide: nothing runs off the side.
  Substitutions grid: the cover panel is hidden until a class is clicked or the
  "Cover" tab on the right is pulled; Esc or × closes it; on screens up to
  900 px it slides over the page. Editor: on screens up to 900 px the tool panel
  starts closed and floats over the grid. Teachers now get automatic notes in
  Messages for leave and cover changes (office sees them too). Page headings use
  the same words as the sidebar ("Per-class subjects" everywhere). Closed
  "periods 1–6 for every class": cover is built from the real published cells,
  so nothing to fix. Removed the 15-minute macOS auto-sync job
  (`~/Library/LaunchAgents/com.example.timetable-autosync.plist`); commits still
  push through the post-commit hook.
- **2026-09-23** — Teacher side built into the app from the approved prototype.
  Desktop Today fits one screen (checked: page height = window height at
  1440×860). Office Messages page added, with cover-decline answers and a note
  on Substitutions. Office light mode keeps its paper and gold but draws
  firmer: darker secondary text (mute #5e584d, ~6:1), stronger lines, slightly
  heavier text and labels; dark mode unchanged. Motion: a branded loader on
  refresh, a thin progress line and a short fade-up on every page change (both
  sides), all off under reduced motion. Office sidebar floats over the page on
  phones. The prototype's notice switches in Settings were dropped (nothing
  behind them yet).

- **2026-09-23** — Teacher side prototype, round 2. The user chose the vertical
  Deck (Orbit dropped: no room sideways on a phone). Fraunces is kept; only the
  colours changed: evergreen ink on a cool white, rust for cover, Public Sans for
  text, all text at least 4.5:1 in light and dark. Deck uses native scroll-snap
  with per-frame depth (tilt, scale, fade) and a tick sound + vibration per
  period, several ticks on a fast flick (vibration works on Android, not iPhone
  browsers). Menu opens in 0.34 s. Messages and Settings rebuilt: office thread
  with the cover card and decline form, notices list; appearance, notices,
  scroll feel, account and password, sign-in card, teaching day.
  Preview: https://claude.ai/artifact/A6idvubj5vdjYiDetQxYgz
- **2026-09-23** — Teacher side design started. Brief: phone-first but shown as a
  website first; landing screen shows current and next class without scrolling;
  bottom-right menu that grows like a drop; cover is accepted automatically but a
  teacher can decline with a written reason, answered by the office in a
  per-teacher message thread. Built a clickable prototype with three directions
  (Orbit, Day dial, Deck). The teacher side drops the gold and Fraunces look for a
  light-first ink/blue palette (Instrument Sans, Figtree) after customer feedback
  that the light mode was hard to read.
- **2026-09-23** — Clean-up for hand-over. Merged the teacher-accounts work into
  `master` (every teacher gets a login; stand-in → real teacher; substitutions
  only offer teachers marked in). Committed the Attendance/Leave scroll fixes and
  the `prisma generate` step in the dev start scripts. Fixed the cover HTTP test,
  which broke once its fixture Monday was in the past. Moved old reports and
  design references into `docs/history/ (not in the public copy) ` and `docs/design/`; rewrote the README;
  removed build leftovers, a stale knowledge graph and an old database copy.
- **2026-09-19 to 09-21** — Teacher attendance, leave and notifications,
  substitutions, teacher accounts.
- **2026-09-18 to 09-20** — QR card reliability, system log, consolidation to one
  folder (the Antigravity copy's history is in `archive/*.bundle`).
- **2026-09-15** — Scope cut to the School of Computer Science; review and
  rebuild of the Antigravity output (`docs/history/ (not in the public copy) WIRING-REPORT-06-finish-cs-school.md`).
