# Teacher attendance, leave and substitution — design

Status: **draft for approval** (2026-09-19). Used by the registrar and the dev.
Built on the live published timetable; nothing here edits the timetable itself —
a substitution is a change for *one date*, laid over the published week.

## 1. The day, as the registrar sees it

1. The registrar opens **Teacher attendance** on the laptop at the entrance. The
   camera stays off. The page shows today's list: everyone *Not in yet*,
   anyone on approved leave already shown as *On leave*.
2. They click **Mark**. The button becomes **Marking…**, the camera turns on.
   Clicking it again (or leaving the tab) stops the camera.
3. A teacher holds up their QR card (the same card as sign-in; the typed card
   code works too). One soft, low ping, and a card flashes:
   *Ms. Sara — on time, 08:52* or *Mr. Rohan — late, 23 min*.
   A second scan of the same card: no ping, just *Already marked at 08:52*.
4. The list beside the camera updates live.

There is no closing time. **A teacher is absent until they scan.** Late is not
a separate absence — it is simply when they arrived.

### Marks

| Mark | When |
|---|---|
| Not in yet | no scan today (counts as absent everywhere) |
| On time | scanned at or before **On time until** |
| Late (n min) | scanned after **On time until**, before **Half day after** |
| Half day | scanned after **Half day after**, or approved half-day leave |
| On leave | approved leave covering today |
| Absent | end of day, never scanned (what the record keeps) |

**On time until** (default 09:00) and **Half day after** (default 11:40, start
of lunch) are set by the registrar — as a standing default, and changeable for
just today from the attendance screen. Every change is in the audit log.

The registrar can also mark someone by hand (forgot card) and correct a mark;
both are logged with who did it.

### What the attendance screen shows while marking

- Counts: On time · Late · Not in yet · On leave
- **Classes needing cover today**: periods still to come whose teacher is not
  in — split into *covered* and *not covered*, with a link to Substitution.
- The list of teachers, not-in-yet first, each with arrival time and their
  first class today (so a missing teacher with a class at 09:00 stands out).

## 2. Leave

- **Registrar/dev** add leave from the teacher's profile: dates, full day or
  first/second half, reason. It is approved at once.
- **A teacher** requests leave from their own account. The registrar gets a
  notification and approves or declines; the teacher is notified of the answer.
- Approved leave puts that teacher's periods into *needs cover* in advance, so
  the registrar can arrange cover the day before.

## 3. Substitution

### The page

An editor-style week view for **a chosen date** (default today):

- The absent teacher's periods are highlighted in the grid — *not covered*
  strongly, *covered* softly with the substitute's name, *released* greyed.
- A **Needs cover** queue on the left: every uncovered period today, in time
  order, grouped by teacher. Clicking one selects that slot in the grid.
- Selecting a slot opens the **suggestions panel**: the ranked list of teachers
  free in that period. Each row is a compact card:
  name · why (*teaches this class* / *same subject* / *same stream*) ·
  periods today · free periods today · week load vs cap.
  A card opens for detail (their whole day as a strip, consecutive periods,
  covers already done this week) and can be pinned to compare two or three
  side by side. **Assign** puts them on the slot.
- A toggle shows *every* free teacher, not just the top suggestions, for when
  the registrar wants to choose by hand.

### Who gets suggested

Never suggested: anyone teaching that period, anyone not in yet / on leave /
half day that half, anyone already covering that period.

Ranking (confirmed 2026-09-19):

| Part | Weight |
|---|---|
| Already teaches **this class** (section) | 50% |
| **Workload** today | 25% |
| Teaches **this subject** | 15% |
| Teaches in **the same stream** | 10% |

- **Workload** — how much they are already doing *today*, counting covers
  already given. Up to 2 periods: full marks. From **3 periods a day** the score
  drops steeply (3, 4, 5+…). Also counted against them: a cover that would give
  them 3 periods in a row, and being near their weekly cap.
- The answer said "same class 15%" for the third part; since "this class" is
  already the 50% part, it is read as **same subject**. Change here if meant
  otherwise.

The scoring lives in `shared/timetable-core` with its own tests, so the backend
and the page use one rule.

### When the absent teacher arrives

When a teacher scans in:

- Every cover on their periods that **hasn't started yet** is released
  automatically — the class goes back to its own teacher.
- A period already under way stays with the substitute.
- **Only the people whose day changed are notified**: each released substitute
  (*"You're no longer needed for BCA 1st sem · A, period 3 — Ms. Sara has
  arrived"*). The substitution page updates by itself.

### What teachers see

- **My week** shows today's changes on top of the published week: periods they
  are covering (marked as cover, with whose class), and their own periods that
  someone else is covering while they are away.
- A notification bell: cover assigned, cover released, leave approved/declined.

## 4. Backend

New tables (Prisma):

- `AttendanceSettings` — standing *On time until* / *Half day after*.
- `AttendanceDay` — per date: that day's times if changed, who opened marking.
- `AttendanceMark` — date, teacher, mark, time scanned, minutes late, how
  (scan / typed code / by hand), by whom. One per teacher per date.
- `LeaveRequest` — teacher, dates, full/first half/second half, reason, status
  (pending / approved / declined / cancelled), requested by, decided by.
- `Substitution` — date, class, period, absent teacher, substitute, status
  (needed / covered / released / cancelled), assigned by, released at.
  Replaces the local-only substitution list.
- `Notification` — user, kind, text, link, read at.

New permissions: `attendance.mark`, `leave.approve`, `substitution.manage`
(registrar + dev), `leave.request` (teacher).

Live updates: the attendance and substitution pages refresh every few seconds
while open; notifications are checked in the background.

## 5. Build order

1. Attendance: tables, API, the Teacher attendance tab with camera, ping, live
   list and adjustable times.
2. Leave requests and notifications.
3. Substitution: scoring (with tests), the page, auto-release on arrival.
4. Teacher side: today's changes in My week, notification bell.

Each step ships with backend tests and a real browser check.

## Settled points (2026-09-19)

- Everyone on the published timetable is on the attendance list; only teachers
  with classes that day create *needs cover*. School of Computer Science only.
- The list can be filtered: everyone / not in yet / in / on leave, by stream,
  "has classes today", and by name or code.
- *Half day after* defaults to the start of lunch (11:40) — confirmed.

## Progress

- Step 1 (attendance) — built: tables and API (`/api/attendance`), the Teacher
  attendance page (camera starts on **Mark**, soft ping on a new mark, typed
  card codes, live figures, filters, marking by hand, adjustable times, classes
  needing cover). Needs the `auth` backend domain.
- Step 2 (leave and notifications) — built: `/api/leave` and `/api/notifications`.
  Teachers ask on **My leave**; the request lands in the registrar's bell and on
  **Leave**, where it is approved or declined with a note, and the teacher is told.
  The registrar can add leave (approved at once) from Leave or a Teachers row.
  Morning and afternoon are their own kinds of leave; attendance shows approved
  leave and lists only the classes in the half that is off as needing cover.
- Step 3 (substitution) — built: `/api/cover`. The Substitutions page ranks free
  teachers (only those marked in), shows the best six with everyone else a click
  away, and assigns; the cover is handed back automatically when the absent
  teacher is marked in before the class starts. Weights live in a Settings panel.
- Step 4 (teacher side) — partly built: teachers get *cover assigned* and
  *cover released* in the bell. Still to do: today's changes shown in **My week**.
