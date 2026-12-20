"""The monthly budget: read its state, set it and allow the rest of the local month."""

from studiolo.agents import budget, run_store
from studiolo.contracts.budget import BudgetAllowInput, BudgetSettings, BudgetStatus
from studiolo.contracts.library import Empty
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, ActionRegistry

HUMAN = frozenset({Surface.UI, Surface.CLI})


def register_budget_actions(registry: ActionRegistry) -> None:
    """Register the monthly budget actions."""

    def _status(ctx: ActionContext) -> BudgetStatus:
        return budget.status(ctx.session, run_store.local_now(ctx.kernel))

    @registry.action(
        name="settings.budget.get", input=Empty, output=BudgetStatus,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def get_budget(ctx: ActionContext, _: Empty) -> BudgetStatus:
        """Read this local month's use against the budget, and whether the rest of it is allowed."""
        return _status(ctx)

    @registry.action(
        name="settings.budget.set", input=BudgetSettings, output=BudgetStatus,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def set_budget(ctx: ActionContext, data: BudgetSettings) -> BudgetStatus:
        """Set the monthly budget in money or tokens; a limit of 0 turns it off."""
        budget.save(ctx.session, data)
        state = _status(ctx)
        ctx.emit(budget.BUDGET_EVENT, {"allowed": state.allowed, "level": state.level})
        return state

    @registry.action(
        name="settings.budget.allow", input=BudgetAllowInput, output=BudgetStatus,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def allow_budget(ctx: ActionContext, data: BudgetAllowInput) -> BudgetStatus:
        """Allow the rest of this local month, or turn the allowance off; it resets next month."""
        now = run_store.local_now(ctx.kernel)
        budget.set_allowance(ctx.session, now, data.allowed)
        state = _status(ctx)
        ctx.emit(budget.BUDGET_EVENT, {"allowed": state.allowed, "level": state.level})
        return state
