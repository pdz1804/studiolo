"""Skills: the SKILL.md loader, hot reload, the catalogue actions, and how skills reach agents."""

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart
from pydantic_ai.models import Model
from pydantic_ai.models.function import AgentInfo
from tests.lib_helpers import call, streaming_model
from tests.test_chat_runtime import action, body_for, new_thread

from studiolo.agents import skills
from studiolo.agents.ask import ASK_TOOL
from studiolo.agents.runtime import compose
from studiolo.api import create_app
from studiolo.contracts.agents import AgentSpec
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Surface
from studiolo.kernel import ActionRegistry, CallerContext, Kernel, invoke
from studiolo.storage.paths import StudioloHome

SKILL_MD = """---
name: {name}
description: {description}
allowed_actions:
{grants}
---

{body}
"""


def write_skill(
    home: StudioloHome, name: str, *, grants: list[str], body: str = "Do the thing."
) -> Path:
    folder = skills.yours_dir(home) / name
    folder.mkdir(parents=True, exist_ok=True)
    listed = "\n".join(f"  - {g}" for g in grants) or "  []"
    (folder / "SKILL.md").write_text(
        SKILL_MD.format(name=name, description="A test skill.", grants=listed, body=body),
        encoding="utf-8",
    )
    return folder


def test_system_skills_ship_and_grant_only_agent_actions(kernel: Kernel) -> None:
    listing = call(kernel, "skills.list")
    by_id = {s.id: s for s in listing.skills}
    assert {"weekly-digest", "spaced-review"} <= set(by_id)
    for skill in (by_id["weekly-digest"], by_id["spaced-review"]):
        assert skill.tier == "system" and skill.manifest is not None
        assert skill.unavailable_actions == []  # every grant exists on the agent surface
        assert skill.body and skill.skill_md.startswith("---")
    assert "library.draft" in by_id["weekly-digest"].manifest.allowed_actions  # type: ignore[union-attr]


def test_a_new_skill_folder_appears_without_a_restart(
    client: TestClient, isolated_home: Path
) -> None:
    before = action(client, "skills.list")
    assert "my-flow" not in {s["id"] for s in before["skills"]}
    write_skill(
        StudioloHome(isolated_home), "my-flow", grants=["search.query"]
    )  # dropped in by hand
    after = action(client, "skills.list")
    mine = next(s for s in after["skills"] if s["id"] == "my-flow")
    assert mine["tier"] == "yours" and mine["manifest"]["allowed_actions"] == ["search.query"]
    # ...and it is usable in chat the same instant (see the /skill test below).
    assert after["skills"][0]["id"] == "my-flow"  # Yours first


def test_broken_and_unknown_grants_are_reported_not_fatal(kernel: Kernel) -> None:
    home = kernel.home
    write_skill(home, "ghost", grants=["nothing.here", "search.query"])
    bad = skills.yours_dir(home) / "broken"
    bad.mkdir(parents=True)
    (bad / "SKILL.md").write_text("no frontmatter at all", encoding="utf-8")
    mismatch = skills.yours_dir(home) / "other-name"
    mismatch.mkdir()
    (mismatch / "SKILL.md").write_text(
        SKILL_MD.format(name="different", description="x", grants="  []", body="b"),
        encoding="utf-8",
    )
    by_id = {s.id: s for s in call(kernel, "skills.list").skills}
    assert by_id["ghost"].unavailable_actions == ["nothing.here"]
    assert by_id["ghost"].manifest is not None
    assert by_id["broken"].manifest is None and "frontmatter" in (by_id["broken"].error or "")
    assert "must match the folder name" in (by_id["other-name"].error or "")
    assert "weekly-digest" in by_id  # one bad folder never hides the rest


def test_save_duplicate_delete_restore_and_read_only_system(kernel: Kernel) -> None:
    saved = call(
        kernel, "skills.save",
        {"name": "Ôn tập nhanh", "description": "Quick recap", "body": "Recap it.",
         "allowed_actions": ["search.query"]},
    )  # fmt: skip
    assert saved.id == "on-tap-nhanh" and saved.tier == "yours"
    skill_dir = skills.yours_dir(kernel.home) / saved.id
    (skill_dir / "notes.txt").write_text("resource", encoding="utf-8")
    assert call(kernel, "skills.list").skills[0].resources == ["notes.txt"]

    dup = call(kernel, "skills.duplicate", {"id": saved.id})
    assert dup.id == "on-tap-nhanh-copy" and dup.resources == ["notes.txt"]
    sys_dup = call(kernel, "skills.duplicate", {"id": "weekly-digest"})
    assert sys_dup.tier == "yours" and sys_dup.manifest is not None
    assert sys_dup.manifest.name == "weekly-digest-copy"

    with pytest.raises(AppError) as exc:
        call(
            kernel,
            "skills.save",
            {"id": "weekly-digest", "name": "x", "description": "y", "body": "z"},
        )
    assert exc.value.code is ErrorCode.CONFLICT
    with pytest.raises(AppError):
        call(kernel, "skills.delete", {"id": "weekly-digest"})
    with pytest.raises(AppError) as exc2:
        call(kernel, "skills.save", {"name": "x", "description": "y", "body": "z",
                                     "allowed_actions": ["nothing.here"]})  # fmt: skip
    assert exc2.value.code is ErrorCode.INVALID_INPUT

    call(kernel, "skills.delete", {"id": saved.id})
    listing = call(kernel, "skills.list")
    assert saved.id not in {s.id for s in listing.skills}
    assert saved.id in {s.id for s in listing.trashed}
    again = call(kernel, "skills.save", {"name": "Ôn tập nhanh", "description": "d", "body": "b"})
    assert again.id == "on-tap-nhanh-2"  # a trashed name is still taken, so Undo never collides
    with pytest.raises(AppError):
        call(kernel, "skills.restore", {"id": "weekly-digest"})
    restored = call(kernel, "skills.restore", {"id": saved.id})
    assert restored.id == saved.id and restored.resources == ["notes.txt"]


def test_ids_can_never_be_paths(kernel: Kernel) -> None:
    for bad in ("../x", "a/b", "..", "A", ""):
        with pytest.raises(AppError):
            call(kernel, "skills.delete", {"id": bad})


def test_skill_and_automation_actions_are_owner_only(kernel: Kernel) -> None:
    owner_only = [
        "skills.save", "skills.delete", "skills.duplicate", "skills.restore", "skills.list",
        "automations.save", "automations.delete", "automations.set_enabled",
        "automations.run_now", "automations.restore", "automations.list", "automations.runs",
        "library.recall.grade",
    ]  # fmt: skip
    for name in owner_only:
        spec = kernel.registry.get(name)
        assert not spec.surfaces & {Surface.AGENT, Surface.MCP}, name
        with pytest.raises(AppError) as exc:
            invoke(kernel, name, {}, CallerContext(surface=Surface.AGENT, actor="agent:x"))
        assert exc.value.code is ErrorCode.SURFACE_NOT_EXPOSED


def _spec(grants: list[str], skill_list: list[str] | None = None) -> AgentSpec:
    return AgentSpec(
        id="tester", name="Tester", instructions="Base.", allowed_actions=grants,
        skills=skill_list or [],
    )  # fmt: skip


def test_an_invoked_skill_can_only_narrow_the_agents_grants(kernel: Kernel) -> None:
    write_skill(kernel.home, "wide", grants=["search.query", "library.draft", "board.tasks.create"])
    spec = _spec(["search.query", "library.notes.get"])
    composed = compose(kernel, spec, "wide")
    names = {t.name for t in composed.tools}
    assert names == {
        "search_query"
    }  # never library_draft / board_tasks_create: the agent lacks them
    assert sorted(composed.withheld_actions) == ["board.tasks.create", "library.draft"]
    assert "Do the thing." in composed.instructions and "Base." in composed.instructions
    # Not invoked: the agent keeps all of its own tools.
    assert {t.name for t in compose(kernel, spec).tools} == {"search_query", "library_notes_get"}


def test_a_name_starting_with_a_digit_still_becomes_a_valid_skill_name(kernel: Kernel) -> None:
    saved = call(kernel, "skills.save", {"name": "2026 recap", "description": "d", "body": "b"})
    assert saved.id == "skill-2026-recap" and saved.manifest is not None


def test_an_attached_skill_that_is_also_invoked_is_given_once(kernel: Kernel) -> None:
    spec = _spec(["search.query"], ["weekly-digest"])
    composed = compose(kernel, spec, "weekly-digest")
    assert composed.instructions.count("Write the owner's weekly digest") == 1


def test_attached_skills_add_instructions_and_missing_ones_are_skipped(kernel: Kernel) -> None:
    write_skill(kernel.home, "attached", grants=[], body="ATTACHED-MARKER")
    composed = compose(kernel, _spec(["search.query"], ["attached", "deleted-long-ago"]))
    assert "ATTACHED-MARKER" in composed.instructions
    assert {t.name for t in composed.tools} == {"search_query"}  # attaching never narrows
    with pytest.raises(AppError):
        compose(kernel, _spec([]), "no-such-skill")


def test_the_prompt_date_comes_from_the_injected_clock(kernel: Kernel) -> None:
    from datetime import datetime

    from tests.fake_clock import FakeClock

    kernel.clock = FakeClock(datetime(2026, 12, 6, 20, 0))
    assert "Today is 2026-12-06" in compose(kernel, _spec([])).instructions


# ---- /skill in chat ---------------------------------------------------------------------------


def send(client: TestClient, thread_id: str, message: str, skill: str | None = None) -> None:
    url = f"/api/chat/{thread_id}/stream" + (f"?skill={skill}" if skill else "")
    res = client.post(url, json=body_for(message))
    assert res.status_code == 200, res.text


@pytest.fixture
def seen() -> list[dict[str, Any]]:
    return []


@pytest.fixture
def chat(registry: ActionRegistry, seen: list[dict[str, Any]]) -> Iterator[TestClient]:
    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        seen.append(
            {
                "instructions": info.instructions or "",
                "tools": sorted(t.name for t in info.function_tools if t.name != ASK_TOOL),
            }
        )
        return ModelResponse(parts=[TextPart("ok")])

    model: Model = streaming_model(respond)
    app = create_app(registry=registry, model_resolver=lambda _name: model)
    with TestClient(app, base_url="http://localhost") as c:
        c.headers["Authorization"] = f"Bearer {app.state.token}"
        yield c


def test_slash_skill_reaches_the_model_and_narrows_its_tools(
    chat: TestClient, isolated_home: Path, seen: list[dict[str, Any]]
) -> None:
    write_skill(
        StudioloHome(isolated_home), "narrow", grants=["search.query"], body="SKILL-BODY-MARKER"
    )
    thread = new_thread(
        chat, "librarian"
    )  # librarian grants search + notes get/list + tags + collections
    send(chat, thread, "hello")
    assert "SKILL-BODY-MARKER" not in seen[-1]["instructions"]
    assert len(seen[-1]["tools"]) > 1

    send(chat, thread, "run it", skill="narrow")
    assert "SKILL-BODY-MARKER" in seen[-1]["instructions"]
    assert seen[-1]["tools"] == ["search_query"]


def test_slash_skill_with_an_unknown_name_is_a_plain_error(chat: TestClient) -> None:
    thread = new_thread(chat, "librarian")
    res = chat.post(
        f"/api/chat/{thread}/stream?skill=missing",
        json={"id": "c", "trigger": "submit-message",
              "messages": [
                  {"id": "u1", "role": "user", "parts": [{"type": "text", "text": "hi"}]}
              ]},
    )  # fmt: skip
    assert res.status_code == 404 and "no skill named" in res.json()["detail"]


def _link(link: Path, target: Path) -> None:
    try:
        link.symlink_to(target, target_is_directory=target.is_dir())
    except (OSError, NotImplementedError):
        pytest.skip("this machine cannot create symlinks")


def test_symlinked_skill_files_and_folders_are_not_followed(kernel: Kernel, tmp_path: Path) -> None:
    outside = tmp_path / "outside"
    outside.mkdir()
    real = write_skill(kernel.home, "real-one", grants=[])
    (outside / "SKILL.md").write_text((real / "SKILL.md").read_text("utf-8"), encoding="utf-8")
    (outside / "secret.txt").write_text("secret", encoding="utf-8")
    base = skills.yours_dir(kernel.home)
    _link(base / "linked-folder", outside)  # a whole skill folder that is a link
    file_link = base / "linked-file"
    file_link.mkdir()
    _link(file_link / "SKILL.md", outside / "SKILL.md")  # a SKILL.md that is a link
    _link(real / "leak.txt", outside / "secret.txt")  # a resource that is a link
    by_id = {r.id: r for r in skills.your_skills(kernel.home)}
    assert "linked-folder" not in by_id
    assert by_id["linked-file"].manifest is None and "link" in (by_id["linked-file"].error or "")
    assert by_id["real-one"].resources == []


def test_a_copied_skill_never_follows_links(kernel: Kernel, tmp_path: Path) -> None:
    outside = tmp_path / "outside.txt"
    outside.write_text("secret", encoding="utf-8")
    folder = write_skill(kernel.home, "with-link", grants=[])
    _link(folder / "leak.txt", outside)
    copy = call(kernel, "skills.duplicate", {"id": "with-link"})
    copied = skills.yours_dir(kernel.home) / copy.id / "leak.txt"
    assert copied.is_symlink()  # copied as a link, never as the outside file's content


def test_deleting_a_skill_whose_name_is_already_in_the_trash_gets_a_free_name(
    kernel: Kernel,
) -> None:
    first = call(kernel, "skills.save", {"name": "Notes", "description": "d", "body": "one"})
    call(kernel, "skills.delete", {"id": first.id})
    again = call(kernel, "skills.save", {"name": "Notes", "description": "d", "body": "two"})
    assert again.id == "notes-2"  # the trashed name is taken
    # A hand-made folder that reuses a name already in the trash must not raise either.
    write_skill(kernel.home, "notes", grants=[], body="three")
    call(kernel, "skills.delete", {"id": "notes"})
    trashed = {r.id: r for r in call(kernel, "skills.list").trashed}
    assert len(trashed) == 2 and all(r.manifest is not None for r in trashed.values())


def test_hand_added_frontmatter_survives_an_edit_and_a_copy(kernel: Kernel) -> None:
    folder = skills.yours_dir(kernel.home) / "licensed"
    folder.mkdir(parents=True)
    (folder / "SKILL.md").write_text(
        "---\nname: licensed\ndescription: Old.\nlicense: MIT\nmetadata:\n  author: me\n"
        "allowed_actions: []\n---\n\nBody.\n",
        encoding="utf-8",
    )
    call(kernel, "skills.save", {"id": "licensed", "name": "licensed", "description": "New.",
                                 "body": "Body 2."})  # fmt: skip
    text = (folder / "SKILL.md").read_text("utf-8")
    assert "description: New." in text and "license: MIT" in text and "author: me" in text
    copy = call(kernel, "skills.duplicate", {"id": "licensed"})
    copied = (skills.yours_dir(kernel.home) / copy.id / "SKILL.md").read_text("utf-8")
    assert "license: MIT" in copied and f"name: {copy.id}" in copied


def test_link_checks_are_applied_even_where_symlinks_cannot_be_made(
    kernel: Kernel, monkeypatch: pytest.MonkeyPatch
) -> None:
    folder = write_skill(kernel.home, "pretend-link", grants=[])
    write_skill(kernel.home, "pretend-folder", grants=[])
    (folder / "extra.txt").write_text("x", encoding="utf-8")
    real = Path.is_symlink

    def fake(self: Path) -> bool:
        return self.name in {"pretend-folder", "extra.txt"} or (
            self.name == "SKILL.md" and self.parent.name == "pretend-link"
        )

    monkeypatch.setattr(Path, "is_symlink", fake)
    by_id = {r.id: r for r in skills.your_skills(kernel.home)}
    monkeypatch.setattr(Path, "is_symlink", real)
    assert "pretend-folder" not in by_id
    assert by_id["pretend-link"].manifest is None and "link" in (by_id["pretend-link"].error or "")


def test_copy_folder_is_told_not_to_follow_links(
    kernel: Kernel, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    seen: dict[str, Any] = {}

    def spy(src: Path, dst: Path, **kwargs: Any) -> None:
        seen.update(kwargs)

    monkeypatch.setattr("shutil.copytree", spy)
    skills.copy_folder(tmp_path, tmp_path / "copy")
    assert seen.get("symlinks") is True


def test_a_folder_move_briefly_held_by_a_scan_is_retried(
    kernel: Kernel, monkeypatch: pytest.MonkeyPatch
) -> None:
    import os

    write_skill(kernel.home, "held", grants=[])
    real = os.replace
    failures = {"left": 2}

    def flaky(src: Any, dst: Any) -> None:
        if failures["left"]:
            failures["left"] -= 1
            raise PermissionError("[WinError 5] Access is denied")
        real(src, dst)

    monkeypatch.setattr(os, "replace", flaky)
    call(kernel, "skills.delete", {"id": "held"})
    assert failures["left"] == 0 and [r.id for r in skills.trashed_skills(kernel.home)] == ["held"]
