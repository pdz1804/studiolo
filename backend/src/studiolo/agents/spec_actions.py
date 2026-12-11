"""Agent catalogue actions: list, save, duplicate, delete to trash, restore, on/off (ui + cli)."""

from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.orm import Session

from studiolo.agents import profile_store, specs
from studiolo.agents.tools import granted_actions
from studiolo.contracts.agents import (
    AgentDeletedOutput,
    AgentIdInput,
    AgentRecord,
    AgentSaveInput,
    AgentSetEnabledInput,
    AgentSetEnabledOutput,
    AgentsListInput,
    AgentsListOutput,
    AgentSpec,
    GrantableAction,
)
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Permission, Surface
from studiolo.contracts.profiles import DEFAULT_PROFILES
from studiolo.kernel import ActionContext, ActionRegistry

HUMAN = frozenset({Surface.UI, Surface.CLI})


def agent_enabled(session: Session, agent_id: str) -> bool:
    """Whether an agent is switched on (agents are on unless the owner turned them off)."""
    row = session.execute(
        text("SELECT enabled FROM agent_state WHERE agent_id = :a"), {"a": agent_id}
    ).first()
    return True if row is None else bool(row[0])


def agent_surface_names(registry: ActionRegistry) -> set[str]:
    """Names of every action an agent could ever be granted."""
    return {s.name for s in registry.for_surface(Surface.AGENT)}


def _enabled_map(ctx: ActionContext) -> dict[str, bool]:
    rows = ctx.session.execute(text("SELECT agent_id, enabled FROM agent_state")).all()
    return {str(r[0]): bool(r[1]) for r in rows}


def _decorate(ctx: ActionContext, records: list[AgentRecord]) -> list[AgentRecord]:
    enabled = _enabled_map(ctx)
    available = agent_surface_names(ctx.kernel.registry)
    out: list[AgentRecord] = []
    for record in records:
        spec = record.spec
        if spec is not None:  # the catalogue spells `*` out, so the owner sees what it covers
            grants = granted_actions(ctx.kernel.registry, spec)
            spec = spec.model_copy(update={"allowed_actions": grants})
        missing = [a for a in spec.allowed_actions if a not in available] if spec else []
        out.append(
            record.model_copy(
                update={
                    "spec": spec,
                    "enabled": enabled.get(record.id, True),
                    "unavailable_actions": missing,
                }
            )
        )
    return out


def _check_grants(ctx: ActionContext, grants: list[str]) -> None:
    unknown = sorted(set(grants) - agent_surface_names(ctx.kernel.registry))
    if unknown:
        raise AppError(
            ErrorCode.INVALID_INPUT,
            f"agents cannot be given these actions: {', '.join(unknown)}",
        )


def _check_profile(ctx: ActionContext, profile: str) -> None:
    known = {*DEFAULT_PROFILES, *profile_store.db_profiles(ctx.session)}
    if profile not in known:
        choices = ", ".join(sorted(known))
        raise AppError(
            ErrorCode.INVALID_INPUT,
            f"there is no model profile named '{profile}' (choose one of: {choices})",
        )


def _build_spec(agent_id: str, data: AgentSaveInput) -> AgentSpec:
    try:
        return AgentSpec(
            id=agent_id, name=data.name, description=data.description.strip(),
            profile=data.profile, instructions=data.instructions,
            allowed_actions=data.allowed_actions, skills=data.skills,
        )  # fmt: skip
    except ValidationError as exc:  # a shape the input model let through: say so, never a 500
        first = exc.errors()[0]
        where = ".".join(str(p) for p in first["loc"])
        reason = first["msg"]
        raise AppError(ErrorCode.INVALID_INPUT, f"{where}: {reason}") from exc


def register_spec_actions(registry: ActionRegistry) -> None:
    """Register the agent catalogue actions."""

    @registry.action(
        name="agents.list", input=AgentsListInput, output=AgentsListOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def agents_list(ctx: ActionContext, _: AgentsListInput) -> AgentsListOutput:
        """List agents (Yours first, then System), deleted ones and the grantable actions."""
        home = ctx.kernel.home
        grantable = [
            GrantableAction.model_validate(
                {"name": s.name, "permission": s.permission.value, "description": s.description}
            )
            for s in ctx.kernel.registry.for_surface(Surface.AGENT)
        ]
        return AgentsListOutput(
            agents=_decorate(ctx, [*specs.your_agents(home), *specs.system_agents()]),
            trashed=_decorate(ctx, specs.trashed_agents(home)),
            grantable=grantable,
        )

    @registry.action(
        name="agents.save", input=AgentSaveInput, output=AgentRecord,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def agents_save(ctx: ActionContext, data: AgentSaveInput) -> AgentRecord:
        """Create a new agent of Yours, or update one (System agents cannot be edited)."""
        home = ctx.kernel.home
        _check_grants(ctx, data.allowed_actions)
        _check_profile(ctx, data.profile)
        if data.id is None:
            agent_id = specs.free_id(home, specs.slugify(data.name))
        else:
            current = specs.find(home, data.id)
            if current.tier == "system":
                raise AppError(
                    ErrorCode.CONFLICT, "System agents are read-only: duplicate it to edit"
                )
            agent_id = data.id
        spec = _build_spec(agent_id, data)
        specs.write_yours(home, spec)
        ctx.emit("agent.saved", {"agent_id": agent_id})
        return _decorate(ctx, [specs.find(home, agent_id)])[0]

    @registry.action(
        name="agents.duplicate", input=AgentIdInput, output=AgentRecord,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def agents_duplicate(ctx: ActionContext, data: AgentIdInput) -> AgentRecord:
        """Copy any agent into Yours so it can be edited."""
        home = ctx.kernel.home
        source = specs.find(home, data.id)
        if source.spec is None:
            raise AppError(ErrorCode.CONFLICT, "this agent file is broken and cannot be copied")
        name = f"{source.spec.name} copy"
        new_id = specs.free_id(home, specs.slugify(name))
        grants = granted_actions(ctx.kernel.registry, source.spec)
        copy = source.spec.model_copy(
            update={"id": new_id, "name": name, "chat": True, "allowed_actions": grants}
        )
        specs.write_yours(home, copy)
        ctx.emit("agent.saved", {"agent_id": new_id})
        return _decorate(ctx, [specs.find(home, new_id)])[0]

    @registry.action(
        name="agents.delete", input=AgentIdInput, output=AgentDeletedOutput,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def agents_delete(ctx: ActionContext, data: AgentIdInput) -> AgentDeletedOutput:
        """Move one of Yours to the trash. System agents cannot be deleted."""
        home = ctx.kernel.home
        if specs.find(home, data.id).tier == "system":
            raise AppError(ErrorCode.CONFLICT, "System agents cannot be deleted; turn them off")
        specs.move_to_trash(home, data.id)
        ctx.emit("agent.deleted", {"agent_id": data.id})
        return AgentDeletedOutput(id=data.id)

    @registry.action(
        name="agents.restore", input=AgentIdInput, output=AgentRecord,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def agents_restore(ctx: ActionContext, data: AgentIdInput) -> AgentRecord:
        """Bring a deleted agent of Yours back."""
        home = ctx.kernel.home
        specs.restore_from_trash(home, data.id)
        ctx.emit("agent.saved", {"agent_id": data.id})
        return _decorate(ctx, [specs.find(home, data.id)])[0]

    @registry.action(
        name="agents.set_enabled", input=AgentSetEnabledInput, output=AgentSetEnabledOutput,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def agents_set_enabled(ctx: ActionContext, data: AgentSetEnabledInput) -> AgentSetEnabledOutput:
        """Turn an agent on or off. A switched-off agent cannot be chosen in Chat."""
        specs.find(ctx.kernel.home, data.id)
        ctx.session.execute(
            text(
                "INSERT INTO agent_state (agent_id, enabled) VALUES (:a, :e) "
                "ON CONFLICT(agent_id) DO UPDATE SET enabled = :e"
            ),
            {"a": data.id, "e": int(data.enabled)},
        )
        ctx.emit("agent.saved", {"agent_id": data.id})
        return AgentSetEnabledOutput(id=data.id, enabled=data.enabled)
