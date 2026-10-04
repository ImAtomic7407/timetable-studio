# System log

Everything the backend does is written down, once, in one shape — for a person
reading it live and for a program (or Claude) going through it afterwards to find
what went missing or wrong.

## Where it goes

| Place | What | Notes |
|---|---|---|
| `backend/logs/YYYY-MM-DD.jsonl` | Every entry, one JSON object per line | UTC day. Kept 30 days (`LOG_KEEP_DAYS`). Folder: `LOG_DIR`. Git-ignored. Not written in tests unless `LOG_DIR` is set. |
| Memory | The newest 5000 entries | What the System log page and `GET /api/logs` read first. |
| Terminal | `info` and above, local time | `LOG_CONSOLE=debug\|info\|warn\|error\|off`. |
| System log page | Live stream | Developer account only (below). |

Entries are batched to disk every 150 ms and flushed synchronously on exit and on a crash, so the last lines before a crash are kept.

## How one request is tied together

- **`req`** — 12-hex id per HTTP request. Returned to the caller as the `X-Request-Id` header and as `error.requestId` in every error body, so a failure someone reports can be found directly.
- **`span`** — id of one step: a service function call, a database operation.
- **`parent`** — the span that started this step. Request → function → database call forms a tree.
- **`boot`** — id of this server run. `seq` restarts at 1 on every run, so `(boot, seq)` is unique.
- **`user` / `uid` / `role`** — who is signed in. **`actor`** — the real user id when a developer is acting as someone else.

This context is carried with AsyncLocalStorage (`src/log/logger.ts`), so nothing has to pass it by hand.

## Fields

`seq, t (ISO UTC), lvl, ev, msg, boot, req, span, parent, user, uid, role, actor, area, fn, model, op, ms, status, data, err{name,message,code,status,stack}` — absent fields are left out.

## Events

| `ev` | Level | Written by |
|---|---|---|
| `http.in` | debug | `src/log/http.ts` — method, path, query, body size |
| `http.out` | info; warn 4xx or caller left early; error 5xx; OPTIONS debug | same — status, ms |
| `fn.call` / `fn.ok` | debug | `src/log/trace.ts` — every exported service function the routes use: arguments in, result summary out |
| `fn.fail` | warn (a refusal, status < 500) / error | same |
| `db` | info for writes, debug for reads and the session "last seen" stamp | `src/db/client.ts` — table, operation, what was asked (`where`, `data`, …) and what came back (row count, first ids) |
| `db.fail` | error | same |
| `solver.start/spawned/end/timeout/spawn_failed/process_error` | info–error | `src/services/timetables/solverProcess.ts` — job size, pid, outcome, classes placed, score, hard rules broken, stderr tail |
| `app.start/stop/crash/unhandled_rejection/start_failed` | info–error | `src/log/process.ts`, used by `npm start` and `npm run dev:local` |
| `audit.write_failed`, `http.bad_body`, `http.unhandled`, `log.file_failed` | warn/error | where they happen |

To log something new: `log.info("area.thing", "Plain sentence", data)` from `src/log/logger.ts`. To trace a new service module: wrap it in the route file with `traced("area", module)`.

## Never in the log

Passwords, session tokens, QR card codes and payloads. Any key matching `pass|token|secret|hash|authorization|cookie|payload|cardcode` becomes `"[hidden]"`; `traced(..., { secretArgs, secretResults })` hides positional arguments and return values (sign-in, card sign-in, card code clean-up). `test/logs.test.ts` checks this. Large values are trimmed (strings 400 chars, 12 array items, 40 keys, depth 5).

## Who can see it

Permission `logs.read`, marked developer-only: the roles service refuses to give it to any other role, and the seed gives it to the developer role. The app shows it as **Admin → System log**. The page's own requests are only logged when something goes wrong, so watching the log doesn't fill it.

- `GET /api/logs?after=<seq>&limit=` — newest entries from memory
- `GET /api/logs?req=<id>` — one request in full (memory, then today's and yesterday's files)
- `GET /api/logs?day=YYYY-MM-DD` — one day's file
- `GET /api/logs/stream?after=<seq>` — server-sent events: `hello {boot}`, then the backlog, then live entries

## Reading it from the terminal

```
npm run logs                      # today, info and up
npm run logs -- --problems        # errors and warnings grouped, refused requests, slow requests, starts/stops
npm run logs -- --req <id>        # one request as a tree
npm run logs -- --user registrar --level debug --grep Timetable
npm run logs -- --day 2026-09-18 --json | jq ...
npm run logs -- --follow          # tail
```
