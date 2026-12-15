"""Read-only actions over the run log: `runs.list` and `runs.get` (ui + cli)."""

from studiolo.agents import run_store
from studiolo.contracts.permissions import Permission, Surface
from studiolo.contracts.runs import RunDetail, RunsGetInput, RunsListInput, RunsListOutput
from studiolo.kernel import ActionContext, ActionRegistry

HUMAN = frozenset({Surface.UI, Surface.CLI})


def register_agent_actions(registry: ActionRegistry) -> None:
    """Register the run-log actions."""

    @registry.action(
        name="runs.list", input=RunsListInput, output=RunsListOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def runs_list(ctx: ActionContext, data: RunsListInput) -> RunsListOutput:
        """List recent agent runs, newest first."""
        return RunsListOutput(runs=run_store.list_runs(ctx.kernel, data.limit))

    @registry.action(
        name="runs.get", input=RunsGetInput, output=RunDetail,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def runs_get(ctx: ActionContext, data: RunsGetInput) -> RunDetail:
        """Open one run with every step it took."""
        return run_store.get_run(ctx.kernel, data.id, data.full_step)
