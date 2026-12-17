"""Owner memory and the one agent write that can remember without waiting."""

from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from mcp import Client
from sqlalchemy import text
from tests.test_chat_files import action, added
from tests.test_chat_files_taint import Script, held, new_chat, read, say, tainted
from tests.test_chat_files_taint import chat as chat
from tests.test_chat_files_taint import script as script
from tests.test_mcp import run_with_client

from studiolo.agents import run_store
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Surface
from studiolo.kernel import CallerContext, Kernel, invoke

FACT = "I practise cello every Saturday."


def automatic(client: TestClient) -> None:
    assert action(client, "memory.settings.set", {"ask_before_remembering": False}) == {
        "ask_before_remembering": False
    }


def test_tainted_chat_waits_even_in_automatic_mode(chat: TestClient, script: Script) -> None:
    thread = new_chat(chat)
    file_id = added(chat, thread, "outside.txt", b"Outside content")
    script.calls = [read(file_id)]
    say(chat, thread)
    action(chat, "chat.files.remove", {"thread_id": thread, "id": file_id})
    assert tainted(chat, thread)

    automatic(chat)
    script.calls = [("memory_propose", {"text": FACT})]
    say(chat, thread)

    [request] = held(chat)
    assert request["action"] == "memory.propose"
    assert request["tainted"] is True
    assert action(chat, "memory.list", {})["facts"] == []


def test_even_an_unread_file_makes_automatic_memory_wait(chat: TestClient, script: Script) -> None:
    automatic(chat)
    thread = new_chat(chat)
    added(chat, thread)
    script.calls = [("memory_propose", {"text": FACT})]
    say(chat, thread)

    [request] = held(chat)
    assert request["action"] == "memory.propose"
    assert request["tainted"] is False
    assert action(chat, "memory.list", {})["facts"] == []


def test_automatic_memory_saves_in_a_clean_chat_without_files(
    chat: TestClient, script: Script
) -> None:
    automatic(chat)
    thread = new_chat(chat)
    script.calls = [("memory_propose", {"text": FACT})]
    say(chat, thread)

    assert held(chat) == []
    [fact] = action(chat, "memory.list", {})["facts"]
    assert (fact["text"], fact["origin"], fact["thread_id"]) == (FACT, "chat", thread)


def test_default_proposal_waits_and_can_be_approved(chat: TestClient, script: Script) -> None:
    assert action(chat, "memory.settings.get", {}) == {"ask_before_remembering": True}
    thread = new_chat(chat)
    script.calls = [("memory_propose", {"text": FACT})]
    say(chat, thread)

    [request] = held(chat)
    assert action(chat, "memory.list", {})["facts"] == []
    result = action(chat, "approvals.decide", {"approval_id": request["id"], "decision": "approve"})
    [fact] = action(chat, "memory.list", {})["facts"]
    assert result["status"] == "approved"
    assert result["result"]["id"] == fact["id"]
    assert (fact["text"], fact["thread_id"]) == (FACT, thread)


def test_even_an_automation_with_a_chat_subject_waits(kernel: Kernel, client: TestClient) -> None:
    automatic(client)
    thread = new_chat(client)
    run_id = run_store.start_run(
        kernel, trigger="automation", agent_id="studiolo", subject=thread, model_profile="fast"
    )
    result = invoke(
        kernel, "memory.propose", {"text": FACT},
        CallerContext(Surface.AGENT, actor="agent:studiolo", run_id=run_id),
    )  # fmt: skip
    assert result.approval is not None
    assert result.output is None
    assert held(client)[0]["id"] == str(result.approval.approval_id)
    assert action(client, "memory.list", {})["facts"] == []


def test_mcp_cannot_list_or_invoke_memory_propose(kernel: Kernel, client: TestClient) -> None:
    automatic(client)
    thread = new_chat(client)
    run_id = run_store.start_run(
        kernel, trigger="chat", agent_id="studiolo", subject=thread, model_profile="fast"
    )

    async def scenario(mcp: Client) -> None:
        assert "memory.propose" not in {tool.name for tool in (await mcp.list_tools()).tools}

    run_with_client(kernel, scenario)
    with pytest.raises(AppError) as error:
        invoke(kernel, "memory.propose", {"text": FACT}, CallerContext(Surface.MCP, run_id=run_id))
    assert error.value.code is ErrorCode.SURFACE_NOT_EXPOSED
    assert action(client, "memory.list", {})["facts"] == []


def test_forgetting_removes_fact_from_next_turn_in_same_and_other_chats(
    chat: TestClient, script: Script
) -> None:
    fact = action(chat, "memory.add", {"text": FACT})
    thread, other = new_chat(chat), new_chat(chat)
    for thread_id in (thread, other):
        say(chat, thread_id)
        assert FACT in (script.info[-1].instructions or "")
        assert action(chat, "memory.list", {"thread_id": thread_id})["facts"] == [fact]

    action(chat, "memory.forget", {"id": fact["id"]})
    for thread_id in (thread, other):
        say(chat, thread_id)
        assert FACT not in (script.info[-1].instructions or "")
        assert FACT not in repr(script.seen[-1])
        assert action(chat, "memory.list", {"thread_id": thread_id})["facts"] == []


@pytest.mark.parametrize(
    "secret",
    [
        "My card is 4111 1111 1111 1111.",
        "My card is 4111 1111 1111 1111 12 29.",
        "4111111111111111122029",
        *[
            separator.join(["4111", "1111", "1111", "1111"])
            for separator in ["  ", " - ", ".", "\n", "\u200b", "\u2060", "\u200e"]
        ],
        "1234567890123",
        "1234567890123456789",
        "Key: sk-example-test",
        "Key: s\u200bk-example-test",
        "-----begin private key-----",
        "-----BEGIN PKCS8 PRIVATE KEY-----",
        "_sk-example-test",
        "prefix-sk-example-test",
        "Key: sk_live_example",
        "Key: sk_test_example",
    ],
)
def test_secrets_are_refused_before_they_can_be_saved_or_queued(
    kernel: Kernel, client: TestClient, secret: str
) -> None:
    thread = new_chat(client)
    fact = action(client, "memory.add", {"text": FACT})
    run_id = run_store.start_run(
        kernel, trigger="chat", agent_id="studiolo", subject=thread, model_profile="fast"
    )
    caller = CallerContext(Surface.AGENT, actor="agent:studiolo", run_id=run_id)
    with pytest.raises(AppError) as error:
        invoke(kernel, "memory.propose", {"text": secret}, caller)
    assert error.value.code is ErrorCode.INVALID_INPUT
    assert secret not in str(error.value)
    for name, extra in [("memory.add", {}), ("memory.edit", {"id": fact["id"]})]:
        problem = action(client, name, {"text": secret, **extra}, status=422)
        assert problem["code"] == "invalid_input"
        assert secret not in problem["detail"]
    assert action(client, "memory.list", {})["facts"] == [fact]
    assert held(client) == []


@pytest.mark.parametrize(
    "value",
    [
        "My birthday is 1990-12-24.",
        "I studied in 2018, 2019 and 2020.",
        "Call me at +1 (415) 555-0123.",
        "My phone is 0901 234 567.",
        "I moved on 2024-01-02 and called 0901234567.",
        "I use a task-manager for work.",
    ],
)
def test_ordinary_numeric_facts_are_accepted(client: TestClient, value: str) -> None:
    assert action(client, "memory.add", {"text": value})["text"] == value


def test_memory_search_folds_vietnamese_accents(client: TestClient) -> None:
    fact = action(client, "memory.add", {"text": "Tôi học toán ở Đà Nẵng."})
    for query in ("TOAN", "da nang", "ĐÀ NẴNG", "tôi"):
        assert action(client, "memory.search", {"query": query})["facts"] == [fact]


@pytest.mark.parametrize("earlier_turn", [False, True])
def test_removed_unread_file_still_requires_memory_approval(
    chat: TestClient, script: Script, earlier_turn: bool
) -> None:
    automatic(chat)
    thread = new_chat(chat)
    file_id = added(chat, thread, "untrusted-name.txt", b"outside")
    if earlier_turn:
        say(chat, thread)
    kernel: Kernel = chat.app.state.kernel  # type: ignore[attr-defined]
    run_id = run_store.start_run(
        kernel, trigger="chat", agent_id="studiolo", subject=thread, model_profile="fast"
    )
    action(chat, "chat.files.remove", {"thread_id": thread, "id": file_id})
    assert not tainted(chat, thread)
    result = invoke(
        kernel, "memory.propose", {"text": FACT}, CallerContext(Surface.AGENT, run_id=run_id)
    )
    assert result.approval is not None
    assert action(chat, "memory.list", {})["facts"] == []


@pytest.mark.parametrize("forget_all", [False, True])
def test_forgetting_scrubs_approvals_and_idempotent_results(
    kernel: Kernel, client: TestClient, forget_all: bool
) -> None:
    original = "I used to practise violin."
    created = invoke(
        kernel,
        "memory.add",
        {"text": original},
        CallerContext(Surface.UI, idempotency_key="remember-owner"),
    )
    assert created.output is not None
    fact_id = str(created.output.model_dump()["id"])
    result = invoke(
        kernel,
        "memory.edit",
        {"id": fact_id, "text": FACT},
        CallerContext(Surface.UI, tainted=True),
    )
    assert result.approval is not None
    action(
        client,
        "approvals.decide",
        {
            "approval_id": str(result.approval.approval_id),
            "decision": "approve",
        },
    )
    if forget_all:
        action(client, "memory.forget_all", {})
    else:
        action(client, "memory.forget", {"id": fact_id})
    with kernel.uow(write=False) as uow:
        for table in ("approvals", "idempotency_keys"):
            stored = repr(uow.session.execute(text(f"SELECT * FROM {table}")).all())
            assert original not in stored
            assert FACT not in stored
    with pytest.raises(AppError) as error:
        invoke(
            kernel,
            "memory.add",
            {"text": original},
            CallerContext(Surface.UI, idempotency_key="remember-owner"),
        )
    assert error.value.code is ErrorCode.IDEMPOTENCY_CONFLICT


def test_forget_all_closes_and_scrubs_pending_proposals(chat: TestClient, script: Script) -> None:
    thread = new_chat(chat)
    script.calls = [("memory_propose", {"text": FACT})]
    say(chat, thread)
    [request] = held(chat)
    action(chat, "memory.forget_all", {})
    assert held(chat) == []
    record = action(chat, "approvals.get", {"approval_id": request["id"]})
    assert record["status"] == "denied"
    assert FACT not in repr(record)
    action(
        chat,
        "approvals.decide",
        {
            "approval_id": request["id"],
            "decision": "approve",
        },
        status=409,
    )
    assert action(chat, "memory.list", {})["facts"] == []


def test_forget_scrubs_an_approved_proposal_and_keeps_other_memory(
    kernel: Kernel, client: TestClient
) -> None:
    proposed = invoke(kernel, "memory.propose", {"text": FACT}, CallerContext(Surface.AGENT))
    assert proposed.approval is not None
    approved = action(
        client,
        "approvals.decide",
        {
            "approval_id": str(proposed.approval.approval_id),
            "decision": "approve",
        },
    )
    other = invoke(
        kernel,
        "memory.add",
        {"text": "I enjoy painting."},
        CallerContext(Surface.UI, idempotency_key="painting"),
    )
    assert other.output is not None
    action(client, "memory.forget", {"id": approved["result"]["id"]})
    record = action(
        client,
        "approvals.get",
        {
            "approval_id": str(proposed.approval.approval_id),
        },
    )
    assert record["status"] == "approved"
    assert record["input"] == {}
    assert record["result"] is None
    assert FACT not in repr(record)
    replayed = invoke(
        kernel,
        "memory.add",
        {"text": "I enjoy painting."},
        CallerContext(Surface.UI, idempotency_key="painting"),
    )
    assert replayed.replayed
    assert replayed.output == other.output


def test_owner_can_search_edit_and_forget_all(client: TestClient) -> None:
    fact = action(client, "memory.add", {"text": "  I study toán.  "})
    assert fact["text"] == "I study toán."
    assert fact["origin"] == "owner"
    assert UUID(fact["id"])
    assert action(client, "memory.search", {"query": "TOÁN"})["facts"] == [fact]
    edited = action(client, "memory.edit", {"id": fact["id"], "text": FACT})
    assert (edited["id"], edited["text"]) == (fact["id"], FACT)
    assert action(client, "memory.search", {"query": "toán"})["facts"] == []
    assert action(client, "memory.forget_all", {}) == {"count": 1}
    assert action(client, "memory.list", {})["facts"] == []
