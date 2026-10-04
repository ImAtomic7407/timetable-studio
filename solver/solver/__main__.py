"""
CLI: read SolverInput as JSON on stdin, write SolverOutput as JSON on stdout.

Invoked by the Node backend as a subprocess. Deliberately zero-config —
no CLI args, no env vars — so the surface area between the two processes is
just "here's a JSON payload, give me one back".

Usage:
    python -m solver < input.json > output.json

Exit codes:
    0  ran to completion, output written (outcome may still be INFEASIBLE —
       that's a valid result, not an error)
    2  input was not valid JSON, or did not match the SolverInput schema
    3  unexpected internal error while building/solving the model
"""

from __future__ import annotations

import json
import sys
import traceback

from pydantic import ValidationError

from .engine import solve
from .models import SolverInput


def main() -> int:
    try:
        raw = sys.stdin.read()
    except Exception as e:  # pragma: no cover — stdin failure
        print(f"failed to read stdin: {e!r}", file=sys.stderr)
        return 2

    try:
        data = json.loads(raw)
    except json.JSONDecodeError as e:
        print(f"input is not valid JSON: {e}", file=sys.stderr)
        return 2

    try:
        inp = SolverInput.model_validate(data)
    except ValidationError as e:
        print(f"input did not match SolverInput schema:\n{e}", file=sys.stderr)
        return 2

    try:
        out = solve(inp)
    except Exception:
        traceback.print_exc(file=sys.stderr)
        return 3

    sys.stdout.write(out.model_dump_json(indent=2))
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
