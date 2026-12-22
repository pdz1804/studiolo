"""Tags and search: FTS5 keyword search, plus vector ranking when an embedder is configured."""

import logging

from sqlalchemy import text

from studiolo.contracts.library import (
    Empty,
    SearchHit,
    SearchQueryInput,
    SearchQueryOutput,
    TagCount,
    TagsListOutput,
)
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, ActionRegistry
from studiolo.modules.library import store
from studiolo.storage.embeddings import fuse, vector_rank
from studiolo.storage.search import search_notes

READERS = frozenset({Surface.UI, Surface.CLI, Surface.AGENT, Surface.MCP})
log = logging.getLogger(__name__)
# Each ranking is cut to this many candidates before fusion, so a hit is not lost to the limit.
CANDIDATES = 50


def register(registry: ActionRegistry) -> None:
    """Register `library.tags.list` and `search.query`."""

    @registry.action(
        name="library.tags.list", input=Empty, output=TagsListOutput,
        permission=Permission.READ, surfaces=READERS,
    )  # fmt: skip
    def tags_list(ctx: ActionContext, _: Empty) -> TagsListOutput:
        """List tags in use with how many live notes carry each."""
        rows = ctx.session.execute(
            text(
                "SELECT t.tag, COUNT(*) FROM note_tags t JOIN notes n ON n.id = t.note_id "
                "WHERE n.deleted_at IS NULL GROUP BY t.tag ORDER BY 2 DESC, 1"
            )
        ).all()
        return TagsListOutput(tags=[TagCount(tag=str(r[0]), count=int(r[1])) for r in rows])

    @registry.action(
        name="search.query", input=SearchQueryInput, output=SearchQueryOutput,
        permission=Permission.READ, surfaces=READERS,
    )  # fmt: skip
    def search_query(ctx: ActionContext, data: SearchQueryInput) -> SearchQueryOutput:
        """Search notes: keyword (diacritic-insensitive) and, when configured, semantic."""
        keyword = search_notes(ctx.session, data.q, CANDIDATES)
        vector: list[str] = []
        embedder = ctx.kernel.embedder
        if embedder is not None:
            try:
                vector = [i for i, _ in vector_rank(ctx.session, embedder, data.q, CANDIDATES)]
            except Exception:  # a failing model degrades to keyword search, and says so
                log.exception("vector search failed; answering with keyword search only")
                embedder = None
        ranked = fuse(keyword, vector, data.limit)
        found = store.summaries(ctx.session, [note_id for note_id, _, _ in ranked])
        hits = [
            SearchHit(
                note_id=found[nid].id, title=found[nid].title, path=found[nid].path,
                snippet=found[nid].snippet, score=score, origin=origin,
                tainted=found[nid].tainted, writer=found[nid].writer,
            )
            for nid, score, origin in ranked
            if nid in found
        ]  # fmt: skip
        return SearchQueryOutput(hits=hits, mode="keyword" if embedder is None else "hybrid")
