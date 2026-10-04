from ortools.sat.python import cp_model
from .build import ModelBuildContext

def build_objective(ctx: ModelBuildContext):
    model = ctx.model
    if not ctx.objective_terms:
        return

    linear_terms = []
    for expr, weight, rule_id, scale in ctx.objective_terms:
        if weight <= 0 or weight >= 100:
            continue
        # Scale term to prevent high volume rules from overwhelming single-fire rules
        scale_val = max(float(scale), 1.0)
        coef = int(round(1000.0 * float(weight) / scale_val))
        if coef > 0:
            linear_terms.append(coef * expr)

    if linear_terms:
        model.Minimize(sum(linear_terms))
