# Timetable Studio

A weekly timetable system for the School of Computer Science (BCA 1st, 3rd and
5th semester) at a college. It builds every class's and every
teacher's week in one pass, lets the registrar adjust and publish it, and runs
the day around it: teacher attendance by QR card, leave requests, and
substitutions for classes whose teacher is away.

Other schools are out of scope for this prototype.

> **A real project in progress, built with Claude.** The data in this repository is a
> pseudonymised sample: every teacher name is fictional and no institution is named.

![The whole week, every section](docs/screenshots/03-editor-wall.png)

| One section's week | Rule manager (weights 0–100) |
|---|---|
| ![Section week](docs/screenshots/04-editor-section-week.png) | ![Rule manager](docs/screenshots/02-rule-manager.png) |

Teachers get their own phone portal: a Today deck that follows the clock, and their week.

| Today | My week |
|---|---|
| <img src="docs/screenshots/10-teacher-today.png" width="260"> | <img src="docs/screenshots/11-teacher-week.png" width="260"> |

## Start it

Double-click **Launch Timetable Studio.command** (needs Node.js), or by hand:

```sh
cd backend && npm install && npm run dev:local   # API on :4000, data kept in backend/.pgdata
cd app && npm install && npm run dev             # app on :5180
```

Copy `app/.env.example` to `app/.env.local` on a new machine. Sign in with
`dev/dev123`, `registrar/registrar123` or a teacher such as `sara/sara123`.

## What is where

| Folder | What it holds |
|---|---|
| `app/` | The web app (Vite, React 19, TypeScript) |
| `backend/` | The API (Express 5, Prisma 6, embedded Postgres), accounts, QR cards, attendance, leave, cover |
| `shared/timetable-core/` | Types, the week grid, rule checking and the CS school data, shared by app and backend |
| `solver/` | The timetable generator (Python, OR-Tools CP-SAT) |
| `docs/` | Status, UI rules and design notes — start with `docs/STATUS.md` |

`PRODUCT.md` and `DESIGN.md` describe who the product is for and how it looks.
`CLAUDE.md` is the short orientation for coding agents, including the test commands.
