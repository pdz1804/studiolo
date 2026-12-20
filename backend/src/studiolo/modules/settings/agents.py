"""The Agents & tools section: every agent tool and built-in skill, with the saved check score."""

from studiolo.agents import tool_index
from studiolo.agents.tool_guides import load_guides
from studiolo.contracts.library import Empty
from studiolo.contracts.permissions import Permission, Surface
from studiolo.contracts.settings import AgentsSettingsOutput, ToolInfo, ToolPermission
from studiolo.kernel import ActionContext, ActionRegistry

HUMAN = frozenset({Surface.UI, Surface.CLI})


def register_agents_actions(registry: ActionRegistry) -> None:
    """Register reading the tool list and the saved tool check score."""

    @registry.action(
        name="settings.agents.get", input=Empty, output=AgentsSettingsOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def get_agents(ctx: ActionContext, _: Empty) -> AgentsSettingsOutput:
        """List every tool and skill the assistant can use, with the saved check score."""
        saved = tool_index.load_score()
        guides = load_guides()
        specs = {a.name: a for a in ctx.kernel.registry.for_surface(Surface.AGENT)}
        tools: list[ToolInfo] = []
        for tool_id in sorted(guides.keys() | specs.keys()):
            spec = specs.get(tool_id)
            guide = guides.get(tool_id)
            permission: ToolPermission | None = None if spec is None else spec.permission.value
            tools.append(
                ToolInfo(
                    id=tool_id,
                    description=guide.what if guide else (spec.description if spec else ""),
                    permission=permission,
                    score=None if saved is None else saved.tools.get(tool_id),
                )
            )
        return AgentsSettingsOutput(score=saved, tools=tools)
