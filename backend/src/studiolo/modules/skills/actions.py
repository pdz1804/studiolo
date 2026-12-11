"""Skill catalogue actions: list, save, duplicate, delete to trash, restore (ui + cli)."""

from studiolo.agents import skills, specs
from studiolo.agents.spec_actions import agent_surface_names
from studiolo.contracts.agents import GrantableAction
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Permission, Surface
from studiolo.contracts.skills import (
    SkillDeletedOutput,
    SkillIdInput,
    SkillManifest,
    SkillOpenOutput,
    SkillRecord,
    SkillSaveInput,
    SkillsListInput,
    SkillsListOutput,
)
from studiolo.kernel import ActionContext, ActionRegistry

HUMAN = frozenset({Surface.UI, Surface.CLI})


def _decorate(ctx: ActionContext, records: list[SkillRecord]) -> list[SkillRecord]:
    """Add unknown grants (reported, not fatal) and which agents attach each skill."""
    available = agent_surface_names(ctx.kernel.registry)
    attached: dict[str, list[str]] = {}
    for agent in [*specs.your_agents(ctx.kernel.home), *specs.system_agents()]:
        for skill_id in agent.spec.skills if agent.spec else []:
            attached.setdefault(skill_id, []).append(agent.id)
    out: list[SkillRecord] = []
    for record in records:
        missing = (
            [a for a in record.manifest.allowed_actions if a not in available]
            if record.manifest
            else []
        )
        out.append(
            record.model_copy(
                update={"unavailable_actions": missing, "used_by": attached.get(record.id, [])}
            )
        )
    return out


def _check_grants(ctx: ActionContext, grants: list[str]) -> None:
    unknown = sorted(set(grants) - agent_surface_names(ctx.kernel.registry))
    if unknown:
        raise AppError(
            ErrorCode.INVALID_INPUT,
            f"skills cannot be given these actions: {', '.join(unknown)}",
        )


def register(registry: ActionRegistry) -> None:
    """Register the skill catalogue actions."""

    @registry.action(
        name="skills.list", input=SkillsListInput, output=SkillsListOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def skills_list(ctx: ActionContext, _: SkillsListInput) -> SkillsListOutput:
        """List skills (Yours first, then System), deleted ones and the grantable actions."""
        home = ctx.kernel.home
        grantable = [
            GrantableAction.model_validate(
                {"name": s.name, "permission": s.permission.value, "description": s.description}
            )
            for s in ctx.kernel.registry.for_surface(Surface.AGENT)
        ]
        return SkillsListOutput(
            skills=_decorate(ctx, skills.all_skills(home)),
            trashed=_decorate(ctx, skills.trashed_skills(home)),
            grantable=grantable,
        )

    @registry.action(
        name="skills.open", input=SkillIdInput, output=SkillOpenOutput,
        permission=Permission.READ, surfaces=frozenset({Surface.AGENT}),
    )  # fmt: skip
    def skills_open(ctx: ActionContext, data: SkillIdInput) -> SkillOpenOutput:
        """Read one skill's instructions, to follow them in this run.

        Any usable skill may be read, not only the ones that were offered: skills are written by the
        owner or shipped with the app, never by outside content, and reading one grants no tool.
        """
        record = skills.usable(ctx.kernel.home, data.id)
        return SkillOpenOutput(id=record.id, instructions=record.body)

    @registry.action(
        name="skills.save", input=SkillSaveInput, output=SkillRecord,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def skills_save(ctx: ActionContext, data: SkillSaveInput) -> SkillRecord:
        """Create a new skill of Yours, or update one (System skills cannot be edited)."""
        home = ctx.kernel.home
        _check_grants(ctx, data.allowed_actions)
        if data.id is None:
            skill_id = skills.free_id(home, skills.slug(data.name))
        else:
            if skills.find(home, data.id).tier == "system":
                raise AppError(
                    ErrorCode.CONFLICT, "System skills are read-only: duplicate it to edit"
                )
            skill_id = data.id
        try:
            manifest = SkillManifest(
                name=skill_id, description=data.description, allowed_actions=data.allowed_actions
            )
        except ValueError as exc:
            raise AppError(ErrorCode.INVALID_INPUT, str(exc)) from exc
        skills.write_yours(home, manifest, data.body)
        ctx.emit("skill.saved", {"skill_id": skill_id})
        return _decorate(ctx, [skills.find(home, skill_id)])[0]

    @registry.action(
        name="skills.duplicate", input=SkillIdInput, output=SkillRecord,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def skills_duplicate(ctx: ActionContext, data: SkillIdInput) -> SkillRecord:
        """Copy any skill (resources included) into Yours so it can be edited."""
        home = ctx.kernel.home
        source = skills.find(home, data.id)
        if source.manifest is None:
            raise AppError(ErrorCode.CONFLICT, "this skill file is broken and cannot be copied")
        new_id = skills.free_id(home, f"{source.id}-copy"[:48].rstrip("-"))
        skills.copy_folder(skills.folder_of(home, source), skills.yours_dir(home) / new_id)
        manifest = source.manifest.model_copy(update={"name": new_id})
        skills.write_yours(home, manifest, source.body)
        ctx.emit("skill.saved", {"skill_id": new_id})
        return _decorate(ctx, [skills.find(home, new_id)])[0]

    @registry.action(
        name="skills.delete", input=SkillIdInput, output=SkillDeletedOutput,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def skills_delete(ctx: ActionContext, data: SkillIdInput) -> SkillDeletedOutput:
        """Move one of Yours to the trash. System skills cannot be deleted."""
        home = ctx.kernel.home
        if skills.find(home, data.id).tier == "system":
            raise AppError(ErrorCode.CONFLICT, "System skills cannot be deleted")
        skills.move_to_trash(home, data.id)
        ctx.emit("skill.deleted", {"skill_id": data.id})
        return SkillDeletedOutput(id=data.id)

    @registry.action(
        name="skills.restore", input=SkillIdInput, output=SkillRecord,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def skills_restore(ctx: ActionContext, data: SkillIdInput) -> SkillRecord:
        """Bring a deleted skill of Yours back."""
        home = ctx.kernel.home
        skills.restore_from_trash(home, data.id)
        ctx.emit("skill.saved", {"skill_id": data.id})
        return _decorate(ctx, [skills.find(home, data.id)])[0]
