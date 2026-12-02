import random
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import text
from tests.lib_helpers import call

from studiolo.kernel import Kernel
from studiolo.modules.board import order_key


def test_between_open_ends_and_neighbours() -> None:
    first = order_key.between(None, None)
    after = order_key.between(first, None)
    before = order_key.between(None, first)
    middle = order_key.between(first, after)
    assert before < first < middle < after
    assert all(order_key.is_valid(k) for k in (first, after, before, middle))


def test_between_rejects_equal_or_reversed_neighbours() -> None:
    with pytest.raises(ValueError, match="no key fits"):
        order_key.between("a", "a")
    with pytest.raises(ValueError, match="no key fits"):
        order_key.between("b", "a")


def test_adjacent_alphabet_characters_still_leave_room() -> None:
    key = order_key.between("a", "b")
    assert "a" < key < "b"
    key = order_key.between("az", "b")
    assert "az" < key < "b"
    key = order_key.between("a", "a1")
    assert "a" < key < "a1"


def test_many_inserts_between_two_keys_stay_ordered() -> None:
    lo, hi = "a", "b"
    keys = [lo, hi]
    # Always insert right after the lowest key: the worst case for key growth.
    for _ in range(300):
        keys.insert(1, order_key.between(keys[0], keys[1]))
    assert keys == sorted(keys) and len(set(keys)) == len(keys)
    assert all(order_key.is_valid(k) for k in keys)


def test_random_inserts_keep_a_strict_order() -> None:
    rng = random.Random(7)
    keys: list[str] = []
    for _ in range(500):
        at = rng.randint(0, len(keys))
        lo = keys[at - 1] if at > 0 else None
        hi = keys[at] if at < len(keys) else None
        keys.insert(at, order_key.between(lo, hi))
    assert keys == sorted(keys) and len(set(keys)) == len(keys)


@pytest.mark.parametrize("count", [1, 2, 7, 61, 62, 63, 500])
def test_spread_is_increasing_short_and_has_room(count: int) -> None:
    keys = order_key.spread(count)
    assert len(keys) == count
    assert keys == sorted(keys) and len(set(keys)) == count
    assert all(order_key.is_valid(k) and len(k) <= 4 for k in keys)
    # Room remains at both ends and between neighbours.
    assert order_key.between(None, keys[0]) < keys[0]
    assert order_key.between(keys[-1], None) > keys[-1]
    if count > 1:
        assert keys[0] < order_key.between(keys[0], keys[1]) < keys[1]


def _titles(kernel: Kernel, column: str) -> list[str]:
    out = call(kernel, "board.tasks.list", {"column": column})
    return [t.title for t in out.tasks]


def _set_key(kernel: Kernel, task_id: UUID, key: str) -> None:
    with kernel.uow() as uow:
        uow.session.execute(
            text("UPDATE tasks SET order_key = :k WHERE id = :i"), {"k": key, "i": str(task_id)}
        )


def test_repeated_moves_to_one_spot_stay_ordered_and_short(kernel: Kernel) -> None:
    ids = {
        call(kernel, "board.tasks.create", {"title": f"c{n}", "column": "todo"}).id
        for n in range(6)
    }
    rng = random.Random(3)
    after: list[Any] = []
    # Drop a card before the second card over and over: every drop splits the same gap.
    for _ in range(120):
        order = call(kernel, "board.tasks.list", {"column": "todo"}).tasks
        mover = order[rng.randrange(2, len(order))]
        moved = call(
            kernel, "board.tasks.move",
            {"id": mover.id, "column": "todo", "before_id": order[1].id},
        )  # fmt: skip
        after = call(kernel, "board.tasks.list", {"column": "todo"}).tasks
        assert [t.id for t in after][1] == moved.id
    keys = [t.order_key for t in after]
    assert keys == sorted(keys) and len(set(keys)) == 6
    assert max(len(k) for k in keys) <= order_key.MAX_KEY_LENGTH
    assert {t.id for t in after} == ids


def test_a_column_with_long_keys_is_rebalanced_in_the_same_transaction(kernel: Kernel) -> None:
    a = call(kernel, "board.tasks.create", {"title": "a", "column": "doing"})
    b = call(kernel, "board.tasks.create", {"title": "b", "column": "doing"})
    _set_key(kernel, a.id, "m" + "z" * 15)  # 16 characters: a split would need 18
    _set_key(kernel, b.id, "n")
    c = call(kernel, "board.tasks.create", {"title": "c", "column": "inbox"})
    call(kernel, "board.tasks.move", {"id": c.id, "column": "doing", "before_id": b.id})
    tasks = call(kernel, "board.tasks.list", {"column": "doing"}).tasks
    assert [t.title for t in tasks] == ["a", "c", "b"]
    assert max(len(t.order_key) for t in tasks) <= 4  # the column was re-spread to short keys


def test_equal_keys_are_repaired_by_a_rebalance(kernel: Kernel) -> None:
    for title in ("a", "b"):
        call(kernel, "board.tasks.create", {"title": title, "column": "review"})
    first, second = call(kernel, "board.tasks.list", {"column": "review"}).tasks
    _set_key(kernel, second.id, first.order_key)
    tasks = call(kernel, "board.tasks.list", {"column": "review"}).tasks
    first, second = tasks  # same key: the id breaks the tie
    c = call(kernel, "board.tasks.create", {"title": "c", "column": "inbox"})
    call(kernel, "board.tasks.move", {"id": c.id, "column": "review", "before_id": second.id})
    after = call(kernel, "board.tasks.list", {"column": "review"}).tasks
    assert [t.id for t in after] == [first.id, c.id, second.id]
    assert len({t.order_key for t in after}) == 3
