"""The assistant asks the owner a question mid-turn and waits: ask, survive a restart, resume."""

import threading
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic_ai.messages import (
    ModelMessage,
    ModelRequest,
    ModelResponse,
    TextPart,
    ToolCallPart,
    ToolReturnPart,
    UserPromptPart,
)
from pydantic_ai.models.function import AgentInfo
from tests import test_chat_runtime as chat_tests
from tests.lib_helpers import streaming_model
from tests.test_chat_runtime import Script, action, body_for, frames, new_thread
from tests.test_chat_runtime import ask as say
from tests.test_tool_finder import WordModel, spy, use, words  # noqa: F401  (words: a fixture)

from studiolo.agents import specs
from studiolo.agents.runtime import compose
from studiolo.agents.tool_guides import load_guides
from studiolo.api import create_app
from studiolo.kernel import ActionRegistry, Kernel

# The chat tests' fixtures, shared by name.
chat = chat_tests.chat
script = chat_tests.script

COLOURS = ["Red", "Blue", "Green"]
PICK_ONE = {"question": "Which colour?", "style": "buttons", "options": COLOURS}


def asking_model(args: dict[str, Any], seen: list[list[ModelMessage]] | None = None) -> Any:
    """Asks `args` once, then answers with whatever the owner's answer said."""

    def respond(messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
        if seen is not None:
            seen.append(list(messages))
        for message in messages:
            for part in message.parts:
                if isinstance(part, ToolReturnPart) and part.tool_name == "ask_user":
                    return ModelResponse(parts=[TextPart(f"Noted. {part.content}")])
        return ModelResponse(parts=[ToolCallPart("ask_user", args)])

    return streaming_model(respond)


def answer_body(question_id: str, **answer: Any) -> dict[str, Any]:
    """A turn that answers a question: the browser still sends its (hidden) message."""
    return {
        **body_for("(answer)"),
        "messages": [],
        "answer": {"question_id": question_id, **answer},
    }


def said(res: Any) -> str:
    """The words the assistant streamed back, joined."""
    return "".join(
        f["delta"] for f in frames(res.text) if isinstance(f, dict) and f["type"] == "text-delta"
    )


def detail(client: TestClient, thread_id: str) -> dict[str, Any]:
    return action(client, "chat.threads.get", {"id": thread_id})


def test_the_assistant_asks_and_the_run_ends_waiting(chat: TestClient, script: Script) -> None:
    script.model = asking_model(PICK_ONE)
    thread = new_thread(chat)
    out = say(chat, thread, "Paint something for me")
    assert out[-1] == "[DONE]"
    opened = detail(chat, thread)
    [asked] = opened["questions"]
    assert asked["question"] == "Which colour?" and asked["style"] == "buttons"
    assert asked["options"] == COLOURS and asked["answer"] is None
    # What the screen keeps: the owner's message and an assistant message that carries the run.
    assert [m["role"] for m in opened["messages"]] == ["user", "assistant"]
    assert opened["messages"][1]["run_id"] == asked["run_id"]


def test_the_answer_resumes_the_run_and_reaches_the_model(chat: TestClient, script: Script) -> None:
    seen: list[list[ModelMessage]] = []
    script.model = asking_model(PICK_ONE, seen)
    thread = new_thread(chat)
    say(chat, thread, "Paint something for me")
    [asked] = detail(chat, thread)["questions"]

    res = chat.post(f"/api/chat/{thread}/stream", json=answer_body(asked["id"], choices=["Blue"]))
    assert res.status_code == 200, res.text
    assert "Blue" in said(res)
    # The resumed answer is a new message on screen: it must not carry the old call's result.
    sent = [f for f in frames(res.text) if isinstance(f, dict)]
    assert asked["call_id"] not in {f.get("toolCallId") for f in sent}

    last = seen[-1]
    returns = [p for m in last for p in m.parts if isinstance(p, ToolReturnPart)]
    assert [r.tool_name for r in returns] == ["ask_user"] and "Blue" in str(returns[0].content)
    # Nothing was appended after the unanswered call: the answer is the call's own result.
    assert not isinstance(last[-1], ModelRequest) or not any(
        isinstance(p, UserPromptPart) and p.content == "(answer)" for p in last[-1].parts
    )
    after = detail(chat, thread)
    assert after["questions"][0]["answer"]["choices"] == ["Blue"]
    assert after["questions"][0]["answered_at"] is not None
    assert [m["role"] for m in after["messages"]] == ["user", "assistant", "assistant"]
    assert "Blue" in after["messages"][2]["text"]
    assert after["messages"][2]["run_id"] != after["messages"][1]["run_id"]


def test_a_waiting_question_survives_a_restart(
    registry: ActionRegistry, isolated_home: Path, script: Script
) -> None:
    script.model = asking_model(PICK_ONE)
    first = create_app(registry=registry, model_resolver=script.resolve)
    with TestClient(first, base_url="http://localhost") as one:
        one.headers["Authorization"] = f"Bearer {first.state.token}"
        thread = new_thread(one)
        say(one, thread, "Paint something for me")

    second = create_app(registry=registry, model_resolver=script.resolve)
    with TestClient(second, base_url="http://localhost") as two:
        two.headers["Authorization"] = f"Bearer {second.state.token}"
        [asked] = detail(two, thread)["questions"]
        assert asked["answer"] is None and asked["question"] == "Which colour?"
        res = two.post(
            f"/api/chat/{thread}/stream",
            json=answer_body(asked["id"], text="Purple, please"),
        )
        assert res.status_code == 200, res.text
        assert "Purple, please" in said(res)
        assert detail(two, thread)["questions"][0]["answer"]["text"] == "Purple, please"


def test_a_message_is_refused_while_a_question_waits(chat: TestClient, script: Script) -> None:
    script.model = asking_model(PICK_ONE)
    thread = new_thread(chat)
    say(chat, thread, "Paint something for me")
    res = chat.post(f"/api/chat/{thread}/stream", json=body_for("never mind"))
    assert res.status_code == 409 and "answer the question" in res.text
    # Nothing was added: the question is still the only thing waiting.
    assert [m["role"] for m in detail(chat, thread)["messages"]] == ["user", "assistant"]


def test_a_wrong_answer_is_refused_and_the_question_stays_open(
    chat: TestClient, script: Script
) -> None:
    script.model = asking_model(PICK_ONE)
    thread = new_thread(chat)
    say(chat, thread, "Paint something for me")
    [asked] = detail(chat, thread)["questions"]
    for bad in ({"choices": ["Pink"]}, {"choices": ["Red", "Blue"]}, {}):
        res = chat.post(f"/api/chat/{thread}/stream", json=answer_body(asked["id"], **bad))
        assert res.status_code == 422, (bad, res.text)
    stranger = "00000000-0000-4000-8000-000000000000"
    res = chat.post(f"/api/chat/{thread}/stream", json=answer_body(stranger, choices=["Red"]))
    assert res.status_code == 409
    assert detail(chat, thread)["questions"][0]["answer"] is None


def test_a_question_with_nothing_asked_cannot_be_answered(chat: TestClient, script: Script) -> None:
    thread = new_thread(chat)
    res = chat.post(
        f"/api/chat/{thread}/stream",
        json=answer_body("00000000-0000-4000-8000-000000000000", text="hi"),
    )
    assert res.status_code == 409


@pytest.mark.parametrize(
    ("style", "options"),
    [("checkboxes", ["Only one"]), ("buttons", []), ("buttons", ["Same", "Same"])],
)
def test_a_choice_question_needs_two_different_options(
    chat: TestClient, script: Script, style: str, options: list[str]
) -> None:
    bad = {"question": "Which?", "style": style, "options": options}
    tries: list[str] = []

    def respond(messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
        refused = [
            p for m in messages for p in m.parts
            if isinstance(p, ToolReturnPart) and p.tool_name == "ask_user"
        ]  # fmt: skip
        if refused:
            tries.append(str(refused[0].content))
            return ModelResponse(parts=[TextPart("fine, no question")])
        return ModelResponse(parts=[ToolCallPart("ask_user", bad)])

    script.model = streaming_model(respond)
    thread = new_thread(chat)
    say(chat, thread, "Paint something")
    assert tries and "at least 2 different options" in tries[0]
    assert detail(chat, thread)["questions"] == []


def test_a_second_question_in_the_same_step_is_refused(chat: TestClient, script: Script) -> None:
    results: list[str] = []

    def respond(messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
        returns = [
            str(p.content) for m in messages for p in m.parts
            if isinstance(p, ToolReturnPart) and p.tool_name == "ask_user"
        ]  # fmt: skip
        if returns:
            results.extend(returns)
            return ModelResponse(parts=[TextPart("Thanks.")])
        second = {**PICK_ONE, "question": "And which size?"}
        return ModelResponse(
            parts=[ToolCallPart("ask_user", PICK_ONE), ToolCallPart("ask_user", second)]
        )

    script.model = streaming_model(respond)
    thread = new_thread(chat)
    say(chat, thread, "Paint something")
    [asked] = detail(chat, thread)["questions"]
    assert asked["question"] == "Which colour?"
    chat.post(f"/api/chat/{thread}/stream", json=answer_body(asked["id"], choices=["Red"]))
    assert any("one question at a time" in r for r in results)
    assert len(detail(chat, thread)["questions"]) == 1


def test_free_text_and_you_decide_are_answers(chat: TestClient, script: Script) -> None:
    script.model = asking_model({"question": "What name?", "style": "text"})
    thread = new_thread(chat)
    say(chat, thread, "Name my plan")
    [asked] = detail(chat, thread)["questions"]
    assert asked["style"] == "text" and asked["options"] == []
    res = chat.post(f"/api/chat/{thread}/stream", json=answer_body(asked["id"], you_decide=True))
    assert res.status_code == 200 and "you decide" in said(res)
    assert detail(chat, thread)["questions"][0]["answer"]["you_decide"] is True


def test_a_stopped_resume_leaves_the_question_open(chat: TestClient, script: Script) -> None:
    thread = new_thread(chat)
    script.model = asking_model(PICK_ONE)
    say(chat, thread, "Paint something for me")
    [asked] = detail(chat, thread)["questions"]

    def broken(_messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
        raise RuntimeError("the provider fell over")

    script.model = streaming_model(broken)
    chat.post(f"/api/chat/{thread}/stream", json=answer_body(asked["id"], choices=["Red"]))
    assert detail(chat, thread)["questions"][0]["answer"] is None

    script.model = asking_model(PICK_ONE)
    res = chat.post(f"/api/chat/{thread}/stream", json=answer_body(asked["id"], choices=["Red"]))
    assert res.status_code == 200 and "Red" in said(res)
    assert detail(chat, thread)["questions"][0]["answer"]["choices"] == ["Red"]


def test_the_frames_tell_the_browser_which_call_asked(chat: TestClient, script: Script) -> None:
    script.model = asking_model(PICK_ONE)
    thread = new_thread(chat)
    out = say(chat, thread, "Paint something for me")
    available = [f for f in out if isinstance(f, dict) and f.get("type") == "tool-input-available"]
    assert [f["toolName"] for f in available] == ["ask_user"]
    assert available[0]["input"]["question"] == "Which colour?"
    [asked] = detail(chat, thread)["questions"]
    assert available[0]["toolCallId"] == asked["call_id"]


def test_asking_back_stays_available_when_the_finder_hides_other_tools(
    chat: TestClient,
    script: Script,
    words: WordModel,  # noqa: F811
) -> None:
    use(chat, words)
    seen: list[set[str]] = []
    script.model = spy(seen)
    say(chat, new_thread(chat, "studiolo"), "plan my revision session")
    everything = {t.replace(".", "_") for t in load_guides() if not t.startswith("skill:")}
    assert everything - seen[0], "the finder did hide other tools"
    assert "ask_user" in seen[0]


def test_automations_never_get_the_question_tool(kernel: Kernel) -> None:
    spec = specs.find(kernel.home, "studiolo").spec
    assert spec is not None
    assert "ask_user" not in {t.name for t in compose(kernel, spec).tools}


def test_an_agent_with_no_tools_still_sends_none(chat: TestClient, script: Script) -> None:
    # Some local models refuse a request that lists any tool: they must never be offered one.
    listed: list[list[str]] = []

    def respond(_messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        listed.append([t.name for t in info.function_tools])
        return ModelResponse(parts=[TextPart("hi")])

    script.model = streaming_model(respond)
    bare = str(
        action(
            chat, "agents.save",
            {"name": "Bare", "instructions": "Talk only.", "allowed_actions": []},
        )["id"]
    )  # fmt: skip
    say(chat, new_thread(chat, bare), "hello")
    assert listed == [[]]


def test_two_answers_at_once_run_the_model_only_once(chat: TestClient, script: Script) -> None:
    thread = new_thread(chat)
    script.model = asking_model(PICK_ONE)
    say(chat, thread, "Paint something for me")
    [asked] = detail(chat, thread)["questions"]
    calls: list[int] = []

    def slow(messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
        calls.append(1)
        return ModelResponse(parts=[TextPart("Noted.")])

    script.model = streaming_model(slow, delay=0.3)
    codes: list[int] = []

    def answer(choice: str) -> None:
        res = chat.post(
            f"/api/chat/{thread}/stream", json=answer_body(asked["id"], choices=[choice])
        )
        codes.append(res.status_code)

    racers = [threading.Thread(target=answer, args=(c,)) for c in ("Red", "Blue")]
    for racer in racers:
        racer.start()
    for racer in racers:
        racer.join()
    assert sorted(codes) == [200, 409] and len(calls) == 1
    # A late second answer, after the first has settled, is refused as well.
    late = chat.post(f"/api/chat/{thread}/stream", json=answer_body(asked["id"], choices=["Red"]))
    assert late.status_code == 409 and len(calls) == 1


def test_a_waiting_question_survives_an_agent_turned_off(chat: TestClient, script: Script) -> None:
    script.model = asking_model(PICK_ONE)
    thread = new_thread(chat)
    say(chat, thread, "Paint something for me")
    [asked] = detail(chat, thread)["questions"]
    agent = detail(chat, thread)["thread"]["agent_id"]

    action(chat, "agents.set_enabled", {"id": agent, "enabled": False})
    for body in (answer_body(asked["id"], choices=["Red"]), body_for("never mind")):
        res = chat.post(f"/api/chat/{thread}/stream", json=body)
        assert res.status_code == 409 and "turned off" in res.text
    assert detail(chat, thread)["questions"][0]["answer"] is None

    action(chat, "agents.set_enabled", {"id": agent, "enabled": True})
    res = chat.post(f"/api/chat/{thread}/stream", json=answer_body(asked["id"], choices=["Red"]))
    assert res.status_code == 200 and "Red" in said(res)
    assert detail(chat, thread)["questions"][0]["answer"]["choices"] == ["Red"]


def test_a_waiting_question_survives_a_removed_model(
    registry: ActionRegistry, isolated_home: Path, script: Script
) -> None:
    from studiolo.contracts.errors import AppError, ErrorCode

    present = {"model": True}

    def resolve(name: str) -> Any:
        if not present["model"]:
            raise AppError(ErrorCode.MODEL_UNAVAILABLE, f"the '{name}' profile is not set up")
        return script.resolve(name)

    script.model = asking_model(PICK_ONE)
    app = create_app(registry=registry, model_resolver=resolve)
    with TestClient(app, base_url="http://localhost") as client:
        client.headers["Authorization"] = f"Bearer {app.state.token}"
        thread = new_thread(client)
        say(client, thread, "Paint something for me")
        [asked] = detail(client, thread)["questions"]
        present["model"] = False
        res = client.post(
            f"/api/chat/{thread}/stream", json=answer_body(asked["id"], choices=["Red"])
        )
        assert res.status_code >= 400 and "not set up" in res.text
        assert detail(client, thread)["questions"][0]["answer"] is None
        present["model"] = True
        res = client.post(
            f"/api/chat/{thread}/stream", json=answer_body(asked["id"], choices=["Red"])
        )
        assert res.status_code == 200 and "Red" in said(res)
