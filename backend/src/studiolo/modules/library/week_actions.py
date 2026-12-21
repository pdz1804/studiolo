"""This week's counts: notes accepted from the review inbox and reviews finished."""

from datetime import timedelta

from sqlalchemy import text

from studiolo.contracts.ids import iso_utc
from studiolo.contracts.library import Empty, WeekCountsOutput
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, ActionRegistry

HUMAN = frozenset({Surface.UI, Surface.CLI})
DAYS = 7


def register(registry: ActionRegistry) -> None:
    """Register the week-count action."""

    @registry.action(
        name="library.week.get", input=Empty, output=WeekCountsOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def week_get(ctx: ActionContext, _: Empty) -> WeekCountsOutput:
        """Count notes accepted and reviews graded in the last seven days."""
        now = ctx.kernel.clock()
        until = iso_utc(now)
        since = iso_utc(now - timedelta(days=DAYS))
        accepted = ctx.session.execute(
            text(
                "SELECT COUNT(*) FROM review_items WHERE status = 'accepted' "
                "AND decided_at >= :since AND decided_at <= :until"
            ),
            {"since": since, "until": until},
        ).scalar_one()
        finished = ctx.session.execute(
            text(
                "SELECT COUNT(*) FROM events WHERE topic = 'recall.graded' "
                "AND created_at >= :since AND created_at <= :until"
            ),
            {"since": since, "until": until},
        ).scalar_one()
        return WeekCountsOutput(notes_accepted=int(accepted), reviews_finished=int(finished))
