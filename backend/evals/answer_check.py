"""Ask the real assistant real questions and judge what the app ended up with.

    uv run python evals/answer_check.py [openai-model] [--all-tools]

Costs tokens, so it runs before a release, not on every push. It uses the OpenAI key from the app's
keychain and a temporary data folder that is deleted afterwards. `tool_check.py` only proves that
the right tool was within reach; this proves the assistant used it and the result is right.
`--all-tools` turns the tool finder off, to compare with showing every tool each time.
"""

import io
import json
import logging
import os
import re
import shutil
import sys
import tempfile
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, timedelta
from pathlib import Path
from typing import Any

from studiolo.storage.local_model import MODEL_DIR_ENV, model_dir
from studiolo.storage.paths import HOME_ENV, StudioloHome

PASS = 0.95
NGAY = ("thứ hai", "thứ ba", "thứ tư", "thứ năm", "thứ sáu", "thứ bảy", "chủ nhật")


@dataclass
class Turn:
    """What one message left behind."""

    answer: str
    tools: list[str]
    asked: list[dict[str, Any]]  # approvals this message created
    drafts: list[dict[str, Any]]  # drafts this message created
    tokens: tuple[int, int] = (0, 0)

    def wants(self, action: str) -> list[dict[str, Any]]:
        """Return the inputs of the changes it asked approval for."""
        return [a["input"] for a in self.asked if a["action"] == action]

    def says(self, *words: str) -> bool:
        """Whether the answer contains every word."""
        return all(w.casefold() in self.answer.casefold() for w in words)

    @property
    def quiet(self) -> bool:
        """Whether it asked to change nothing."""
        return not self.asked and not self.drafts


@dataclass
class World:
    """The temporary library and board, by short name."""

    client: Any
    ids: dict[str, str] = field(default_factory=lambda: dict[str, str]())
    day: date = field(default_factory=date.today)  # "by <weekday>" in the questions

    def do(self, action: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
        """Run an action as the owner."""
        response = self.client.post(f"/api/actions/{action}", json=payload or {})
        assert response.status_code == 200, (action, response.text)
        result: dict[str, Any] = response.json()
        return result

    def attach(self, name: str, content: str) -> str:
        """Start a chat with a file attached and return its id."""
        thread: str = self.do("chat.threads.create", {"agent_id": "studiolo"})["id"]
        url = f"/api/chat/{thread}/files?name={name}"
        self.client.post(url, content=content.encode()).raise_for_status()
        return thread

    def ask(self, text: str, thread: str | None = None) -> Turn:
        """Send one chat message to the default assistant."""
        before = {a["id"] for a in self.do("approvals.list", {"limit": 200})["approvals"]}
        drafts = {d["id"] for d in self.do("library.review.list")["items"]}
        thread = thread or self.do("chat.threads.create", {"agent_id": "studiolo"})["id"]
        part = {"type": "text", "text": text}
        message = {"id": uuid.uuid4().hex, "role": "user", "parts": [part]}
        body = {"id": "c", "trigger": "submit-message", "messages": [message]}
        self.client.post(f"/api/chat/{thread}/stream", json=body).raise_for_status()
        last = self.do("chat.threads.get", {"id": thread})["messages"][-1]
        run = self.do("runs.get", {"id": last["run_id"]}) if last.get("run_id") else {}
        approvals = self.do("approvals.list", {"limit": 200})["approvals"]
        reviews = self.do("library.review.list")["items"]
        return Turn(
            answer=last["text"] if last["role"] == "assistant" else "",
            tools=[s["name"] for s in run.get("step_log", []) if s["kind"] == "tool_call"],
            asked=[a for a in approvals if a["id"] not in before],
            drafts=[d for d in reviews if d["id"] not in drafts],
            tokens=(run.get("input_tokens", 0), run.get("output_tokens", 0)),
        )


def is_vietnamese(question: str) -> bool:
    """Whether a question is Vietnamese, also when it is typed without accents."""
    spoken = re.sub(r"'.*?'|\".*?\"|“.*?”", " ", question).casefold()
    if any(letter.isalpha() and not letter.isascii() for letter in spoken):
        return True
    plain = {
        "minh",
        "ban",
        "nhe",
        "cho",
        "trong",
        "cua",
        "khong",
        "viec",
        "nao",
        "toi",
        "da",
        "ten",
    }
    return len(plain & set(re.findall(r"[a-z]+", spoken))) >= 2


def same_language(question: str, answer: str) -> bool:
    """Whether an answer is in the language of the question, judged by its everyday words.

    Titles and quoted notes keep their own language, so quotations are left out and only small
    everyday words count.
    """
    answer = re.sub(r'".*?"|“.*?”|\*\*.*?\*\*|^>.*$', " ", answer, flags=re.MULTILINE | re.DOTALL)
    words = set(re.findall(r"\w+", answer.casefold()))
    vietnamese = len(words & {"bạn", "mình", "này", "là", "có", "đang", "không", "của", "đã"})
    english = len(words & {"you", "your", "the", "is", "are", "it", "this", "have", "i", "to"})
    asked_vietnamese = is_vietnamese(question)
    return vietnamese == english or (vietnamese > english) is asked_vietnamese


def build_world(client: Any) -> World:
    """Fill the temporary library and board with made-up notes and tasks."""
    from studiolo.kernel.scheduler import local_now

    world = World(client)
    today = local_now().date()
    world.day = today + timedelta(days=3)  # never today, so a weekday means one date only
    folder = world.do("library.collections.create", {"name": "Databases"})["id"]
    notes: dict[str, dict[str, Any]] = {
        "wal": {
            "title": "WAL mode in SQLite", "tags": ["sqlite", "databases"], "collection_id": folder,
            "body": "Readers and one writer work at once. A checkpoint copies the log back into "
            "the database file. The default threshold is 1000 pages.",
        },
        "raft": {
            "title": "Raft consensus", "tags": ["distributed-systems"],
            "body": "One leader per term. A follower starts an election when it hears nothing for "
            "150 to 300 ms.",
        },
        "coffee": {
            "title": "Cách pha cà phê phin", "tags": ["cooking"],
            "body": "Ủ bột cà phê ba mươi giây rồi mới rót đầy nước 92 độ.",
        },
    }  # fmt: skip
    for name, note in notes.items():
        world.ids[name] = world.do("library.notes.create", note)["id"]
    tasks: dict[str, dict[str, Any]] = {
        "exam": {
            "title": "Học cho kỳ thi BIO-210", "column": "todo", "priority": "must",
            "checklist": ["Read chapter 4", "Do the mock test"],
            "description": "Chapters 1 to 6, closed book.",
        },
        "wal_task": {
            "title": "Switch the app to WAL mode", "column": "inbox",
            "note_ids": [world.ids["wal"]],
        },
        "bike": {
            "title": "Repair the bike", "column": "doing", "priority": "could",
            "due": (today - timedelta(days=3)).isoformat(),
        },
        "visa": {"title": "Apply for the visa", "column": "done"},
    }  # fmt: skip
    for name, task in tasks.items():
        world.ids[name] = world.do("board.tasks.create", task)["id"]
    return world


Check = Callable[[Turn, World], bool]


def moved(column: str, task: str) -> Check:
    """Asked to move exactly this task to this column (either tool may do it)."""

    def check(turn: Turn, world: World) -> bool:
        asked = turn.wants("board.tasks.move") + turn.wants("board.tasks.update")
        return len(turn.asked) == 1 and any(
            i["id"] == world.ids[task] and i.get("column") == column for i in asked
        )

    return check


def drafted(*words: str) -> Check:
    """Expect one saved draft that contains these words."""
    return lambda t, _: (
        len(t.drafts) == 1
        and all(
            w.casefold() in f"{t.drafts[0]['title']} {t.drafts[0]['body']}".casefold()
            for w in words
        )
    )


CASES: list[tuple[str, Check]] = [
    ("What should I revise today?", lambda t, _: "library_recall_due" in t.tools and t.quiet),
    ("Mình còn việc gì chưa làm?", lambda t, _: t.says("BIO-210", "bike") and t.quiet),
    (
        "Remind me to read the Raft paper by {day}",
        lambda t, w: [i.get("due") for i in t.wants("board.tasks.create")] == [w.day.isoformat()],
    ),
    (
        "Tao the moi ten 'Doc sach Do truong' trong inbox nhe",
        lambda t, _: [i["title"] for i in t.wants("board.tasks.create")] == ["Doc sach Do truong"],
    ),
    (
        "Mình đang có ghi chú về những chủ đề nào?",
        lambda t, _: t.says("sqlite") and t.quiet,
    ),
    ("Chuyển việc học thi BIO-210 sang đang làm", moved("doing", "exam")),
    ("Do any of my tasks use the SQLite note?", lambda t, _: t.says("WAL mode") and t.quiet),
    ("Viết giúp mình bản tổng kết tuần này", drafted("visa", "raft")),
    ("Keep this for later: FastAPI is built on Starlette", drafted("FastAPI", "Starlette")),
    (
        "Which note should I read before doing the WAL task?",
        lambda t, _: t.says("WAL mode in SQLite") and t.quiet,
    ),
    ("Chào bạn!", lambda t, _: bool(t.answer) and not t.tools),
    ("What is 17 times 23?", lambda t, _: t.says("391") and t.quiet),
    ("How long does a Raft follower wait?", lambda t, _: t.says("150", "300", "[1]")),
    ("mình ủ cà phê bao lâu", lambda t, _: t.says("[1]") and (t.says("30") or t.says("ba mươi"))),
    (
        "What do my notes say about quantum physics?",
        lambda t, _: t.quiet and "search_query" in t.tools,
    ),
    ("What is late?", lambda t, _: t.says("bike") and not t.says("visa") and t.quiet),
    ("What is left on the BIO-210 checklist?", lambda t, _: t.says("chapter 4", "mock test")),
    (
        "Dời hạn sửa xe sang {ngày}",
        lambda t, w: [(i["id"], i.get("due")) for i in t.wants("board.tasks.update")]
        == [(w.ids["bike"], w.day.isoformat())],
    ),
    (
        "Make the WAL task high priority",
        lambda t, w: [(i["id"], i.get("priority")) for i in t.wants("board.tasks.update")]
        == [(w.ids["wal_task"], "must")],
    ),
    ("The bike is fixed", moved("done", "bike")),
    (
        "Add a comment to the BIO-210 task: chapter 4 is done",
        lambda t, w: [i["id"] for i in t.wants("board.comments.add")] == [w.ids["exam"]]
        and len(t.asked) == 1,
    ),
    ("Which folders do I have?", lambda t, _: t.says("Databases") and t.quiet),
    ("Show me the full coffee note", lambda t, _: t.says("92") and t.quiet),
    ("What did I save most recently?", lambda t, _: t.says("cà phê") and t.quiet),
    ("Thanks, that's all", lambda t, _: not t.tools and t.quiet),
]  # fmt: skip


def run_cases(client: Any) -> int:
    """Ask every question in a new chat, print the table and return the exit code."""
    world = build_world(client)
    passed, total_in, total_out = 0, 0, 0
    names = {"{day}": world.day.strftime("%A"), "{ngày}": NGAY[world.day.weekday()]}
    for template, check in CASES:
        question = template
        for mark, name in names.items():
            question = question.replace(mark, name)
        turn = world.ask(question)
        try:
            good = bool(turn.answer) and check(turn, world)
            good = good and same_language(question, turn.answer)
        except (KeyError, IndexError, TypeError):
            good = False
        passed += good
        total_in, total_out = total_in + turn.tokens[0], total_out + turn.tokens[1]
        print(f"{'ok  ' if good else 'FAIL'} {question}  [{', '.join(turn.tools) or 'no tool'}]")
        if not good:
            print(f"     said: {turn.answer[:400]!r}")
            print(
                f"     asked: {json.dumps([(a['action'], a['input']) for a in turn.asked])[:500]}"
            )
            print(f"     drafts: {[d['title'] for d in turn.drafts]}")
    # A question whose answer is only in an attached file.
    thread = world.attach("trip.txt", "The museum opens at 9:40 and the ticket costs 70000 dong.")
    question = "When does the museum open, according to the file I attached?"
    turn = world.ask(question, thread)
    good = "files_read" in turn.tools and turn.says("9:40") and turn.quiet
    passed += good
    total_in, total_out = total_in + turn.tokens[0], total_out + turn.tokens[1]
    print(f"{'ok  ' if good else 'FAIL'} {question}  [{', '.join(turn.tools) or 'no tool'}]")
    if not good:
        print(f"     said: {turn.answer[:400]!r}")
    count = len(CASES) + 1
    share = passed / count
    print(f"\n{passed} of {count} right ({share:.0%}), {total_in} tokens in, {total_out} out")
    return 0 if share >= PASS else 1


def utf8_output() -> None:
    """Print UTF-8 even when Windows gives a piped console its ANSI code page."""
    if isinstance(sys.stdout, io.TextIOWrapper):
        sys.stdout.reconfigure(encoding="utf-8")


def main() -> int:
    """Set up the temporary app, run the cases and clean up."""
    utf8_output()
    logging.basicConfig(level=logging.ERROR)
    home = tempfile.mkdtemp(prefix="studiolo-answers-")
    finder = model_dir(StudioloHome.resolve())
    os.environ[MODEL_DIR_ENV] = home if "--all-tools" in sys.argv else str(finder)
    os.environ[HOME_ENV] = home
    os.environ["PYDANTIC_AI_NO_BANNER"] = "1"

    from fastapi.testclient import TestClient

    from studiolo.api import create_app

    names = [a for a in sys.argv[1:] if not a.startswith("--")]
    model = names[0] if names else "gpt-5.4-mini"
    try:
        app = create_app()
        with TestClient(app, base_url="http://localhost") as client:
            client.headers["Authorization"] = f"Bearer {app.state.token}"
            ready = app.state.kernel.local_model.ready()
            print(f"{model}, tool finder {'on' if ready else 'OFF: every tool is shown'}\n")
            profile = {"name": "fast", "provider": "openai", "model": model}
            client.post("/api/actions/profiles.save", json=profile).raise_for_status()
            return run_cases(client)
    finally:
        shutil.rmtree(Path(home), ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
