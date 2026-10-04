# solver/

The CP-SAT timetable solver. A **stateless Python process** that reads a
`SolverInput` or `SolverInputV2` JSON on stdin and writes a `SolverOutput` or `SolverOutputV2` JSON on stdout.
The Node/TypeScript `backend/` layer fetches all needed data from Postgres,
hands it to this process as JSON, and writes the result back — the solver
never touches the database.

Design principle: **constraints as data.** Nothing in this code hardcodes
"the teacher of section X can teach Y" or "period 1 is at 9am". All such facts arrive through `SolverInput`.

## Setup

```bash
cd solver
python3 -m venv .venv
source .venv/bin/activate   # or `.venv\Scripts\activate` on Windows
pip install -r requirements.txt
```

Note: If `ortools` has no wheel for default python (e.g. Python 3.14), use Homebrew python@3.12:
`/opt/homebrew/bin/python3.12 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt`

## Try it (v2 solver)

```bash
python -m solver.v2 < tests/v2/fixtures/cs_school.json | jq .outcome
# → "OPTIMAL" (or "FEASIBLE")
```

## Run tests

```bash
pytest tests/ -v
```

## Solver V2 Features & Rule Engine

Solver V2 (`solver/v2/`) builds a CP-SAT model using OR-Tools:
- **Greedy Hints:** Before invoking CP-SAT search, `add_greedy_hints` provides initial placement hints for class slots, breaking search symmetry and accelerating solve time.
- **Hard Constraints (weight 100):** `teacher-clash`, `room-clash`, `teacher-unavailable`, `subject-once-a-day`, `teacher-daily-load`.
- **Soft Rules & Penalties:**
  - `teacher-breaks` (weight 35): sliding-window consecutive period cap per teacher-day.
  - `no-first-period-free`, `no-double-free`, `free-period-placement`, `preferred-periods`, `teacher-day-balance`.
- **Fixed/Input-Determined Rules:** `teacher-weekly-load`, `teacher-load-fairness`, `free-period-fairness` are evaluated post-solve and reported in `breakdown` with diagnostic explanations.
- **Unknown Rules Handling:** Unknown rule IDs add a diagnostic line without failing silently.

## Contract with the backend

The backend calls this process as a subprocess (`spawn`, not `exec` in a
shell — no argument-parsing needed since we use stdin/stdout). Payloads
are JSON, one-shot per invocation.

## Exit codes

- **0** — ran to completion. `outcome` in the output may be `OPTIMAL`, `FEASIBLE`, `INFEASIBLE`, or `UNKNOWN`.
- **2** — input was not valid JSON, or did not match schema.
- **3** — unexpected internal error. Traceback goes to stderr.

