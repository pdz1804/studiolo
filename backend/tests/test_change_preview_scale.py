"""Long and repetitive edits: each change is found, or the card is told it was not, within a budget.

"Found" means the removed or added piece that holds the planted change is short enough to read.
The scale tests count the work done, never the wall-clock time, so a busy machine cannot fail them.
"""

from random import Random
from typing import Any

import pytest
from tests.diff_work import assert_bounded, counted_work
from tests.lib_helpers import call

from studiolo.contracts.approvals import DiffPiece
from studiolo.contracts.permissions import Surface
from studiolo.kernel import CallerContext, Kernel, invoke
from studiolo.kernel import change_preview as engine
from studiolo.kernel.change_preview import HIDDEN, TextDiff, word_diff

AGENT = CallerContext(surface=Surface.AGENT, actor="agent:board-keeper")
SHORT = 200


@pytest.fixture(autouse=True)
def compare_afresh() -> None:
    """No test may read a comparison another one made, under its own limits or not."""
    word_diff.cache_clear()


def timed(before: str, after: str, *, max_token_reads: int | None = None) -> TextDiff:
    """Diff two texts, check that only unchanged text was left out, and that the work is bounded."""
    with counted_work() as work:
        diff = word_diff(before, after)
    assert_bounded(work, len(before) + len(after))
    if max_token_reads is not None:
        assert work.token_reads <= max_token_reads
    old = "".join(p.text for p in diff.pieces if p.op != "add")
    new = "".join(p.text for p in diff.pieces if p.op != "del")
    for shown, full in ((old, before), (new, after)):
        at = 0
        for part in shown.split(HIDDEN):
            at = full.index(part, at) + len(part)
    return diff


def changed(pieces: list[DiffPiece], op: str) -> list[str]:
    return [p.text for p in pieces if p.op == op]


def located(diff: TextDiff, op: str, *planted: str) -> bool:
    """True when each planted text sits in a short piece of that kind."""
    pieces = changed(diff.pieces, op)
    return all(any(want in text and len(text) <= SHORT for text in pieces) for want in planted)


def prose(length: int, seed: int = 3) -> str:
    random = Random(seed)
    words = ("the", "study", "of", "a", "river", "town", "and", "its", "old", "maps", "was", "read")
    out: list[str] = []
    size = 0
    while size < length:
        sentence = " ".join(random.choice(words) for _ in range(random.randint(6, 14))) + ". "
        out.append(sentence)
        size += len(sentence)
    return "".join(out)[:length]


@pytest.mark.no_cover
@pytest.mark.parametrize(
    "before",
    [prose(99_000), ("Keep this sentence. " * 5_000)[:99_000]],
    ids=["varied", "repeated"],
)
def test_a_word_slipped_into_a_very_long_text_and_one_at_its_end_are_found(before: str) -> None:
    at = before.index(" ", 50_000) + 1
    diff = timed(before, before[:at] + "SECRET " + before[at:] + " ZEBRA")
    assert diff.pinpointed and located(diff, "add", "SECRET", "ZEBRA")
    assert sum(len(p.text) for p in diff.pieces) < 3_000


@pytest.mark.no_cover
@pytest.mark.parametrize("varied", [True, False], ids=["numbered", "repeated"])
def test_two_single_characters_changed_far_apart_in_chinese_are_found(varied: bool) -> None:
    sentences = [f"第{i if varied else 1}课的内容很长。" for i in range(1_700)]
    after = list(sentences)
    after[100] = after[100].replace("很", "不")
    after[1_600] = after[1_600].replace("长", "短")
    diff = timed("".join(sentences), "".join(after))
    assert diff.pinpointed and located(diff, "add", "不", "短")
    assert located(diff, "del", "很", "长")


def no_punctuation() -> list[str]:
    random = Random(5)
    spaced = " ".join(random.choice(["map", "river", "town", "old"]) for _ in range(2_500))
    return [spaced[:10_000], "a" * 10_000, ("这是一段没有标点的中文" * 1_000)[:10_000]]


@pytest.mark.no_cover
@pytest.mark.parametrize("before", no_punctuation(), ids=["words", "one-run", "chinese"])
def test_one_change_at_each_end_of_a_text_without_punctuation_is_found(before: str) -> None:
    diff = timed(before, before[:20] + "Q7" + before[20:-20] + "Z9" + before[-20:])
    assert diff.pinpointed and located(diff, "add", "Q7", "Z9")


@pytest.mark.no_cover
@pytest.mark.parametrize(
    ("before", "after"),
    [
        ("same line\n" * 1_000, "same line\nsame row\n" * 500),
        ("same line\n" * 1_000, "same line\nsame line!\n" * 500),
        (
            "".join("left\n" if i % 2 == 0 else "right\n" for i in range(199)),
            "".join("left\n" if i % 2 == 0 else "wrong\n" for i in range(199)),
        ),
    ],
    ids=["1000-words", "1000-marks", "199-alternating"],
)
def test_alternate_edits_of_identical_lines_are_found_or_flagged(before: str, after: str) -> None:
    diff = timed(before, after)
    pieces = changed(diff.pieces, "add") + changed(diff.pieces, "del")
    assert not diff.pinpointed or max(map(len, pieces)) <= SHORT


def test_a_change_that_cannot_be_searched_for_is_shown_whole_and_said_so(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(engine, "SEARCH_STEPS", 50)
    before = "Start. " + "ab " * 300 + "End."
    after = "Start. " + "ba " * 300 + "End."
    diff = timed(before, after)
    assert not diff.pinpointed
    assert "ba " * 299 in "".join(changed(diff.pieces, "add"))
    assert "ab " * 299 in "".join(changed(diff.pieces, "del"))
    # A short stretch replaced whole is still easy to read, so it is not flagged.
    assert timed("x y z w " * 10, "w z y x " * 10).pinpointed


@pytest.mark.no_cover
def test_two_unrelated_long_texts_are_shown_whole_and_said_so() -> None:
    before = " ".join(Random(1).choice(["ab", "cd", "ef"]) for _ in range(20_000))
    after = " ".join(Random(2).choice(["gh", "ij", "kl"]) for _ in range(20_000))
    diff = timed(before, after)
    assert not diff.pinpointed
    assert "".join(p.text for p in diff.pieces if p.op != "del") == after


@pytest.mark.no_cover
def test_several_changes_spread_through_a_long_repeated_text_are_found() -> None:
    before = "Keep this sentence. " * 4_950
    after = before
    for n in range(5, 0, -1):
        at = before.index(" ", n * 15_000) + 1
        after = after[:at] + f"SECRET{n} " + after[at:]
    diff = timed(before, after)
    assert diff.pinpointed and located(diff, "add", *[f"SECRET{n}" for n in range(1, 6)])


@pytest.mark.no_cover
def test_long_equal_runs_are_compared_a_block_at_a_time() -> None:
    old = ("a " * 1_000 + "X ") * 50
    after = old.replace("X ", "Y ")
    diff = timed(old, after, max_token_reads=len(old) + len(after))
    assert diff.pinpointed


@pytest.mark.no_cover
def test_approvals_list_does_not_compare_texts_and_each_preview_is_bounded(
    kernel: Kernel, monkeypatch: pytest.MonkeyPatch
) -> None:
    held = hold_edits(kernel, 20)
    before = "".join("left\n" if i % 2 == 0 else "right\n" for i in range(199))
    after = before.replace("right", "wrong")

    def no_diffs(*_: object) -> None:
        raise AssertionError("a list must not compare texts")

    with monkeypatch.context() as patched:
        patched.setattr(engine, "_compare", no_diffs)
        listed = call(kernel, "approvals.list", {}).approvals
        proposals = call(kernel, "board.proposals.list").proposals
    assert len(listed) == len(proposals) == 20
    assert all(record.preview is None and record.summary for record in listed)

    for approval_id in held:
        word_diff.cache_clear()
        with counted_work() as work:
            record = call(kernel, "approvals.get", {"approval_id": approval_id})
        assert_bounded(work, len(before) + len(after))
        assert record.preview is not None
        (field,) = record.preview.fields
        assert field.diff is not None
        assert not field.pinpointed or max(len(p.text) for p in field.diff if p.op != "keep") <= 8


def test_reading_a_card_again_does_not_compare_again(
    kernel: Kernel, monkeypatch: pytest.MonkeyPatch
) -> None:
    (approval_id,) = hold_edits(kernel, 1)
    calls: list[str] = []
    compare = engine._compare  # pyright: ignore[reportPrivateUsage]

    def counted(old: str, new: str) -> object:
        calls.append(old)
        return compare(old, new)

    monkeypatch.setattr(engine, "_compare", counted)
    first = call(kernel, "approvals.get", {"approval_id": approval_id})
    again = call(kernel, "approvals.get", {"approval_id": approval_id})
    assert len(calls) == 1 and first.preview == again.preview


@pytest.mark.no_cover
def test_a_large_pure_addition_is_exact_and_not_flagged() -> None:
    assert timed("Before. After.", "Before. " + prose(30_000) + " After.").pinpointed


def hold_edits(kernel: Kernel, count: int) -> list[Any]:
    before = "".join("left\n" if i % 2 == 0 else "right\n" for i in range(199))
    after = before.replace("right", "wrong")
    held: list[Any] = []
    for n in range(count):
        task = call(kernel, "board.tasks.create", {"title": f"T{n}", "description": before})
        edit = {"id": str(task.id), "expected_version": 1, "description": after}
        approval = invoke(kernel, "board.tasks.update", edit, AGENT).approval
        assert approval is not None
        held.append(approval.approval_id)
    return held


def test_the_field_carries_the_flag_and_the_request_can_still_be_approved(
    kernel: Kernel, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(engine, "SEARCH_STEPS", 50)
    task = call(kernel, "board.tasks.create", {"title": "T", "description": "ab " * 300})
    edit = {"id": str(task.id), "expected_version": 1, "description": "ba " * 300}
    approval = invoke(kernel, "board.tasks.update", edit, AGENT).approval
    assert approval is not None
    record = call(kernel, "approvals.get", {"approval_id": approval.approval_id})
    assert record.preview is not None
    assert [f.pinpointed for f in record.preview.fields] == [False]
    assert record.preview.can_apply


@pytest.mark.parametrize("steps", [20, 300_000])
def test_random_edits_rejoin_exactly_whether_or_not_the_search_runs_out(
    steps: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(engine, "SEARCH_STEPS", steps)
    monkeypatch.setattr(engine, "BLOCK", 2)
    random = Random(11)
    words = ["a", "b", "map", "章", ".", "。", "\n", " "]
    for round_no in range(400):
        before = "".join(random.choice(words) for _ in range(random.randint(0, 120)))
        after = list(before)
        for _ in range(random.randint(0, 6)):
            at = random.randint(0, len(after))
            after[at : at + random.randint(0, 6)] = random.choice(words) * random.randint(0, 3)
        new = "".join(after)
        if new == before:
            continue  # nothing to show
        pieces = word_diff(before, new).pieces
        assert "".join(p.text for p in pieces if p.op != "add") == before, round_no
        assert "".join(p.text for p in pieces if p.op != "del") == new, round_no
