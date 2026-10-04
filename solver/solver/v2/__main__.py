import sys
import json
from .models import SolverInputV2
from .solve import solve_v2

def main():
    try:
        raw_input = sys.stdin.read()
        if not raw_input.strip():
            sys.stderr.write("Empty input on stdin\n")
            sys.exit(3)

        data_dict = json.loads(raw_input)
        input_data = SolverInputV2.model_validate(data_dict)
        output_data = solve_v2(input_data)

        sys.stdout.write(output_data.model_dump_json())
        sys.stdout.flush()

        if output_data.outcome in ("OPTIMAL", "FEASIBLE"):
            sys.exit(0)
        elif output_data.outcome == "INFEASIBLE":
            sys.exit(2)
        else:
            sys.exit(3)

    except Exception as e:
        err_out = {
            "outcome": "ERROR",
            "placements": [],
            "score": None,
            "breakdown": [],
            "hardRulesBroken": 1,
            "diagnostics": [str(e)],
            "seconds": 0.0,
        }
        sys.stdout.write(json.dumps(err_out))
        sys.stdout.flush()
        sys.exit(3)

if __name__ == "__main__":
    main()
