from .all_rules import REGISTRY, apply_noop

def apply_rule(ctx, rule_id: str, weight: int, params: dict):
    if weight <= 0:
        return
    handler = REGISTRY.get(rule_id)
    if handler:
        handler(ctx, weight, params)
    else:
        ctx.diagnostics.append(f"Rule '{rule_id}' is unknown to solver registry; skipped.")
