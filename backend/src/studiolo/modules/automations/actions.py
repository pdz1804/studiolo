"""Automation actions: list, save, switch on/off, delete to trash, restore, run now, history.

Owner surfaces only (UI and CLI; `run_now` is UI only because it needs the running app). Agents
never create or change automations: a schedule is a standing grant of attention and stays the
owner's decision.
"""

from datetime import datetime

from sqlalchemy import text

from studiolo.agents import skills, specs
from studiolo.contracts.automations import (
    EVENT_TOPICS,
    AutomationIdInput,
    AutomationRecord,
    AutomationRunNowOutput,
    AutomationRunsInput,
    AutomationRunsOutput,
    AutomationSaveInput,
    AutomationSetEnabledInput,
    AutomationsListInput,
    AutomationsListOutput,
)
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, ActionRegistry
from studiolo.modules.automations import filewatch, store
from studiolo.modules.automations.scheduler import next_cron_run

HUMAN = frozenset({Surface.UI, Surface.CLI})


def _next_run(auto: AutomationSaveInput | AutomationRecord, now: datetime) -> str | None:
    if auto.kind != "cron" or auto.cron is None:
        return None
    return store.stamp(next_cron_run(auto.cron, now))


def _validate(
    ctx: ActionContext, data: AutomationSaveInput
) -> tuple[str | None, str | None, str | None]:
    """Check the trigger and the agent/skill; return the (cron, topic, watch_path) to store."""
    record = specs.find(ctx.kernel.home, data.agent_id)
    if record.spec is None:
        raise AppError(ErrorCode.INVALID_INPUT, f"the agent '{data.agent_id}' has a broken file")
    if data.skill:
        skills.usable(ctx.kernel.home, data.skill)
    if data.kind == "cron":
        expression = " ".join((data.cron or "").split())
        next_cron_run(expression, ctx.kernel.clock())  # parses; raises a plain sentence
        return expression, None, None
    if data.kind == "event":
        if data.topic not in EVENT_TOPICS:
            raise AppError(ErrorCode.INVALID_INPUT, "choose one of the app events in the list")
        return None, data.topic, None
    return None, None, filewatch.check_watch_path(data.watch_path or "")


def register(registry: ActionRegistry) -> None:
    """Register the automation actions."""

    @registry.action(
        name="automations.list", input=AutomationsListInput, output=AutomationsListOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def automations_list(ctx: ActionContext, _: AutomationsListInput) -> AutomationsListOutput:
        """List automations with their next run, last run and last error."""
        return AutomationsListOutput(
            automations=store.list_automations(ctx.session, deleted=False),
            trashed=store.list_automations(ctx.session, deleted=True),
            topics=list(EVENT_TOPICS),
            scheduler_running=ctx.kernel.scheduler is not None,
        )

    @registry.action(
        name="automations.save", input=AutomationSaveInput, output=AutomationRecord,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def automations_save(ctx: ActionContext, data: AutomationSaveInput) -> AutomationRecord:
        """Create an automation, or update one."""
        cron, topic, watch_path = _validate(ctx, data)
        now = ctx.kernel.clock()
        params = {
            "n": data.name, "k": data.kind, "c": cron, "t": topic, "w": watch_path,
            "a": data.agent_id, "s": data.skill or None, "p": data.prompt.strip(),
            "u": store.stamp(now),
        }  # fmt: skip
        if data.id is None:
            if (
                data.skill == "weekly-digest"
                and store.find_live_by_skill(ctx.session, data.skill) is not None
            ):
                raise AppError(ErrorCode.CONFLICT, "the weekly digest is already turned on")
            auto_id = store.new_automation_id()
            ctx.session.execute(
                text(
                    "INSERT INTO automations (id, name, enabled, kind, cron, topic, watch_path, "
                    "agent_id, skill, prompt, created, updated, next_run_at) VALUES (:i, :n, 1, "
                    ":k, :c, :t, :w, :a, :s, :p, :u, :u, :x)"
                ),
                {**params, "i": str(auto_id), "x": _next_run(data, now)},
            )
        else:
            current = store.get_live(ctx.session, data.id)
            auto_id = data.id
            ctx.session.execute(
                text(
                    "UPDATE automations SET name = :n, kind = :k, cron = :c, topic = :t, "
                    "watch_path = :w, agent_id = :a, skill = :s, prompt = :p, updated = :u, "
                    "next_run_at = :x WHERE id = :i"
                ),
                {
                    **params,
                    "i": str(auto_id),
                    "x": _next_run(data, now) if current.enabled else None,
                },
            )
        ctx.emit("automation.saved", {"automation_id": str(auto_id)})
        return store.get_automation(ctx.session, auto_id)

    @registry.action(
        name="automations.set_enabled", input=AutomationSetEnabledInput,
        output=AutomationRecord, permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def automations_set_enabled(
        ctx: ActionContext, data: AutomationSetEnabledInput
    ) -> AutomationRecord:
        """Turn an automation on or off. Turning it on never replays slots missed while off."""
        auto = store.get_live(ctx.session, data.id)
        now = ctx.kernel.clock()
        next_run = _next_run(auto, now) if data.enabled else None
        ctx.session.execute(
            text(
                "UPDATE automations SET enabled = :e, next_run_at = :x, updated = :u WHERE id = :i"
            ),
            {"e": int(data.enabled), "x": next_run, "u": store.stamp(now), "i": str(data.id)},
        )
        ctx.emit("automation.saved", {"automation_id": str(data.id)})
        return store.get_automation(ctx.session, data.id)

    @registry.action(
        name="automations.delete", input=AutomationIdInput, output=AutomationRecord,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def automations_delete(ctx: ActionContext, data: AutomationIdInput) -> AutomationRecord:
        """Move an automation to the trash (restore brings it back, switched off)."""
        store.get_live(ctx.session, data.id)
        now = store.stamp(ctx.kernel.clock())
        ctx.session.execute(
            text(
                "UPDATE automations SET deleted_at = :d, enabled = 0, next_run_at = NULL "
                "WHERE id = :i"
            ),
            {"d": now, "i": str(data.id)},
        )
        ctx.emit("automation.saved", {"automation_id": str(data.id)})
        return store.get_automation(ctx.session, data.id)

    @registry.action(
        name="automations.restore", input=AutomationIdInput, output=AutomationRecord,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def automations_restore(ctx: ActionContext, data: AutomationIdInput) -> AutomationRecord:
        """Bring a deleted automation back, switched off so nothing fires by surprise."""
        if store.get_automation(ctx.session, data.id).deleted_at is None:
            raise AppError(ErrorCode.CONFLICT, "this automation is not in the Trash")
        ctx.session.execute(
            text("UPDATE automations SET deleted_at = NULL WHERE id = :i"), {"i": str(data.id)}
        )
        ctx.emit("automation.saved", {"automation_id": str(data.id)})
        return store.get_automation(ctx.session, data.id)

    @registry.action(
        name="automations.runs", input=AutomationRunsInput, output=AutomationRunsOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def automations_runs(ctx: ActionContext, data: AutomationRunsInput) -> AutomationRunsOutput:
        """Show the attempts of one automation, newest first."""
        store.get_automation(ctx.session, data.id)
        return AutomationRunsOutput(runs=store.list_runs(ctx.session, data.id, data.limit))

    @registry.action(
        name="automations.run_now", input=AutomationIdInput, output=AutomationRunNowOutput,
        permission=Permission.WRITE, surfaces=frozenset({Surface.UI}),
    )  # fmt: skip
    def automations_run_now(ctx: ActionContext, data: AutomationIdInput) -> AutomationRunNowOutput:
        """Start an automation now; it runs in the background and shows in its history."""
        if ctx.kernel.scheduler is None:
            raise AppError(ErrorCode.CONFLICT, "Automations only run while Studiolo is open.")
        auto = store.get_live(ctx.session, data.id)
        if store.has_live_run(ctx.session, auto.id):
            raise AppError(ErrorCode.CONFLICT, "this automation is already running")
        run_id = store.create_run(ctx.session, auto.id, "run now", ctx.kernel.clock())
        # The scheduler hears this after the commit and starts the attempt in the background.
        ctx.emit("automation.run_queued", {"automation_id": str(auto.id), "run_id": str(run_id)})
        return AutomationRunNowOutput(run=store.get_run(ctx.session, run_id))
