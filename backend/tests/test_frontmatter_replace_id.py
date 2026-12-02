"""`replace_id` rewrites only the id value: quotes, CRLF, BOM, comments and the body survive."""

import pytest

from studiolo.storage.frontmatter import replace_id

OLD = "11111111-1111-4111-8111-111111111111"
NEW = "22222222-2222-4222-8222-222222222222"


@pytest.mark.parametrize(
    "raw",
    [
        f"---\nid: {OLD}\ntitle: T\n---\nbody\n",
        f'---\nid: "{OLD}"\ntitle: T\n---\nbody\n',
        f"---\r\nid: '{OLD}'  # keep me\r\ntitle: T\r\n---\r\nbody\r\n",
        f"﻿---\nid:   {OLD}\n---\nid: {OLD}\n",  # the body line must not be touched
    ],
)
def test_only_the_id_value_changes(raw: str) -> None:
    out = replace_id(raw.encode(), OLD, NEW)
    assert out is not None
    head, _, tail = raw.partition("\n---")
    assert out.decode() == head.replace(OLD, NEW) + "\n---" + tail


@pytest.mark.parametrize(
    "raw",
    [
        f"---\n{{id: {OLD}}}\n---\nx",
        f"no frontmatter id: {OLD}",
        f"---\ntitle: T\n---\nid: {OLD}\n",
    ],
)
def test_unrewritable_files_return_none(raw: str) -> None:
    assert replace_id(raw.encode(), OLD, NEW) is None
