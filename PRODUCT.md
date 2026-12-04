# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

**The registrar** is the client and the reason the product exists. He owns the
college's timetable, reads every page and changes almost nothing. He is not a
builder: pages that offer him nothing to do must hide the control rather than
grey it out. He works from an office desktop, and also projects the system in
meetings where a room of people read it at a distance.

**The developer** (`dev`) owns and operates the system — setup, generation,
drafts, finalizing, publishing, user administration.

**Teachers** — fourteen in the School of Computer Science, one account each — see their own week and every
class's published timetable. Nothing else. They are the group most likely to
open the system on a phone.

Students are people with a sign-in, made by the developer or registrar from Users & roles (a QR card or a password). Their own app is not built yet; until then "view as" shows a placeholder. They are never shown staff screens.

## Product Purpose

Build, check and publish the weekly class timetable for a college — from the curriculum plan
rather than by hand.

The system replaces a manual process in which one person places every class in
a grid and then hand-copies the resulting teacher workloads onto a second
spreadsheet. That copying step is where the known errors live: reconciling the
college's real 2026–27 workbook against its own workload sheet found six
discrete defects, including one teacher's twenty periods missing entirely and
two spellings of the same person's name.

Success is a timetable the registrar can publish without a manual audit, in
which every subject receives the number of classes it is owed and no teacher's
load is a surprise.

## Positioning

Two mechanisms distinguish this from a generic scheduling tool:

1. **Load is derived, never recorded.** A teacher's weekly load is the sum of
   the subject allocations assigned to them, computed the instant an assignment
   is made. There is no workload sheet to keep in sync, so there is nothing to
   drift. Over-loading becomes a planning problem caught at assignment time
   rather than a scheduling problem discovered when the grid will not close.

2. **Rules carry a weight from 0 to 100, not a hard/soft label.** 100 is a wall:
   refused outright, whatever the rest of the week would gain. 1–99 compete, and
   breaking a lighter rule to satisfy a heavier one is the correct answer rather
   than a compromise. 0 is off. The registrar can see and move the entire
   priority order himself.

## Operating Context

- **The prototype covers only the School of Computer Science:** BCA 1st, 3rd
  and 5th semester, eleven sections. Every other school's data is archived in
  `archive/other-schools-2026-09-15/`, not deleted.
- **Up to six periods a day, six days a week** (Mon–Sat). Lunch falls between
  period 3 and period 4. 1st-semester classes end after period 5; 3rd and 5th
  semester run to period 6 on weekdays; Saturday ends after period 5 for
  everyone. The grid is stored inside each timetable.
- **Combined classes are normal.** Two small sections sit together for one
  subject with one teacher. The paperwork still records one line per section,
  each carrying that section's own home room, so a genuine combined class
  appears as two different room numbers at the same time.
- Some subjects are owned by another department or by a university pool and
  arrive without a named teacher.
- The curriculum plan is authored per section, not per semester, and credits are
  independent of weekly class count.
- Substitutions are assigned **by hand** by the registrar. The system will not
  choose cover automatically.

## Capabilities and Constraints

- Three roles — `dev`, `registrar`, `teacher` — in the app; the backend has a
  dynamic permission catalog and treats those three as seeded defaults.
- A timetable climbs four stages: `draft` → `finalized` → `published` →
  `archived`. Setup is sealed at `finalized`; the grid is sealed at `published`.
  The setup travels inside the timetable, so a published copy keeps forever what
  it was generated from.
- **Generation is built.** A draft's Generate action sends its setup and rules
  to the CP-SAT solver in `solver/`. A rule at 100 is never broken; a full CS
  week takes about twelve seconds. Each timetable carries its own rule weights,
  and the college's saved rule book is what a new draft starts from.
- Every password is `<username>123`; a reset is the only recovery path. Teachers
  can also sign in with a printed QR card.
- **Open constraint:** the app shell does not collapse below roughly 990px, so
  the phone experience teachers need is not yet real.
- **Undecided:** whether the registrar is shown raw 0–100 weights or plain-word
  bands. The Rule manager currently shows both.

## Brand Commitments

Named **Timetable Studio**. Voice is plain and direct: a control is named for
its effect ("Finalize", "Publish") and the confirmation repeats the same word;
an error says what to do next rather than that something failed. No jargon in
anything the registrar reads — he has explicitly asked for plain language.

## Evidence on Hand

- The college's real source sheets are not included in this public copy. The data in the repo is a pseudonymised sample: names are fictional.
- The CS plan for 2026–27 (Jul–Dec) — every section, subject, teacher and weekly
  count — lives in `shared/timetable-core/data/cs-school-2026-27.json`. Teacher
  availability is still to be requested from management, not invented.
- No pricing, licensing, customer or benchmark claims exist. Do not fabricate
  any.

## Product Principles

1. **The existing timetable is evidence, not authority.** It is the output of
   one person scheduling by hand under deadline. What it holds perfectly is a
   real constraint; what it breaks constantly is usually what a person cannot do
   by hand, and is exactly what the machine is for.
2. **One number, one place.** Anything derivable is derived. A figure a human
   must copy between two places is a defect waiting to happen.
3. **The registrar reads; the dev builds.** Never show him a control he cannot
   use.
4. **Never hard-code a colour, and check both themes before calling it done.**
5. **Migrate, never reseed.** A shape change must preserve the user's drafts and
   any password a person actually chose.

## Accessibility & Inclusion

No institutional requirement. **WCAG AA is the working target** as good
practice, not a mandate. Two known gaps, both currently unmet: `var(--mute)`,
the app's secondary-text token, measures 3.58:1 in light and 4.19:1 in dark
against the 4.5:1 small-text threshold; and the system is projected in meetings,
where type size and contrast matter more than density. Reduced motion is already
honoured globally.
