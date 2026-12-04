# Timetable Studio

A weekly timetable system for the School of Computer Science (BCA 1st, 3rd and
5th semester) at a college. It builds every class's and every
teacher's week in one pass, lets the registrar adjust and publish it, and runs
the day around it: teacher attendance by QR card or face, leave requests,
substitutions for classes whose teacher is away, class attendance by student QR
code, a student portal, notices, notifications and a library desk.

Other schools are out of scope for this prototype.

> **A real project in progress, built with Claude.** The data in this repository is a
> pseudonymised sample: every teacher name is fictional and no institution is named.

![The whole week, every section](docs/screenshots/03-editor-wall.png)

| One section's week | Rule manager (weights 0–100) |
|---|---|
| ![Section week](docs/screenshots/04-editor-section-week.png) | ![Rule manager](docs/screenshots/02-rule-manager.png) |

Teachers get their own app: a Today deck that follows the clock, their week,
class attendance, homework, study material, doubts and messages to the office.

| Today | My week |
|---|---|
| <img src="docs/screenshots/10-teacher-today.png" width="260"> | <img src="docs/screenshots/11-teacher-week.png" width="260"> |

(Screenshots are from an earlier version; the look has moved on.)

## What it does

- **Timetable:** generator (Python, OR-Tools CP-SAT), editor, rule manager, versions and publishing.
- **The office:** teacher attendance (card scan, typed code, face at the desk), leave, cover with a fair choice of substitute, office messages, notices with an audience, a notifications switchboard, users and roles, a system log.
- **Teachers:** Today, week, class attendance by scanning each student's QR code, homework, study material, doubts.
- **Students:** their own website (Today, Timetable, Attendance, Homework, Material, Notice board) and a one-page profile in the office (attendance, library, details, clubs, classes).
- **Library:** students scan in and out at the desk; each student's library hours per month.
- **Live updates:** every signed-in screen hears about a change at once (WebSocket).

## Start it

Double-click **Launch Timetable Studio.command** (needs Node.js; macOS). It builds
the app and starts app + API on one https address, `https://localhost:8443`. Or by hand,
with live reload:

```sh
cd backend && npm install && npm run dev:local   # API, data kept in backend/.pgdata
cd app && npm install && npm run dev             # app on :5180
```

Copy `app/.env.example` to `app/.env.local` on a new machine. Sign in with
`dev/dev123`, `registrar/registrar123` or a teacher such as `sara/sara123`.
These are demo passwords: change them before anyone else can reach the server.

Face sign-in needs its models (about 260 MB, from public model hubs), fetched once:
`cd kiosk/face-lab && npm install && npm run models`, then `cd app && npm run models`.

## What is where

| Folder | What it holds |
|---|---|
| `app/` | The web app (Vite, React 19, TypeScript): office, teacher and student sides |
| `backend/` | The API (Express 5, Prisma 7, embedded Postgres): accounts, QR cards, attendance, leave, cover, students, notices, library |
| `shared/timetable-core/` | Types, the week grid, rule checking and the CS school data, shared by app and backend |
| `shared/face-engine/` | Face matching rules shared by app and server |
| `kiosk/face-lab/` | Test bench for the face models, and where they are downloaded |
| `solver/` | The timetable generator (Python, OR-Tools CP-SAT) |
| `docs/` | UI rules and how attendance and substitution work |

`PRODUCT.md` and `DESIGN.md` describe who the product is for and how it looks.
`CLAUDE.md` is the short orientation for coding agents, including the test commands.
