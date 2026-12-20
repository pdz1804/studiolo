"""Chat actions: threads (to trash, back, or gone for good) and their files (ui + cli)."""

from studiolo.agents import specs
from studiolo.contracts.chat import (
    ChatFile,
    ChatFileInput,
    ChatUsage,
    FileReadInput,
    FileReadOutput,
    ThreadCreateInput,
    ThreadDetail,
    ThreadFilesInput,
    ThreadFilesOutput,
    ThreadIdInput,
    ThreadPurgedOutput,
    ThreadRecord,
    ThreadRenameInput,
    ThreadsListInput,
    ThreadsListOutput,
)
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.contracts.permissions import Permission, Surface
from studiolo.kernel import ActionContext, ActionRegistry
from studiolo.modules.chat import files, questions, reading, store, usage

HUMAN = frozenset({Surface.UI, Surface.CLI})


def register_chat_actions(registry: ActionRegistry) -> None:
    """Register the thread actions."""

    @registry.action(
        name="chat.threads.list", input=ThreadsListInput, output=ThreadsListOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def threads_list(ctx: ActionContext, _: ThreadsListInput) -> ThreadsListOutput:
        """List chat threads, newest first, plus deleted ones that can come back."""
        return ThreadsListOutput(
            threads=store.list_threads(ctx.session, deleted=False),
            trashed=store.list_threads(ctx.session, deleted=True),
        )

    @registry.action(
        name="chat.threads.create", input=ThreadCreateInput, output=ThreadRecord,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def threads_create(ctx: ActionContext, data: ThreadCreateInput) -> ThreadRecord:
        """Start a chat thread with an agent."""
        record = specs.find(ctx.kernel.home, data.agent_id)
        if record.spec is None or not record.spec.chat:
            raise AppError(ErrorCode.INVALID_INPUT, f"'{data.agent_id}' is not a chat agent")
        thread = store.create_thread(ctx.session, data.agent_id, data.title.strip())
        ctx.emit("chat.thread_changed", {"thread_id": str(thread.id)})
        return thread

    @registry.action(
        name="chat.threads.get", input=ThreadIdInput, output=ThreadDetail,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def threads_get(ctx: ActionContext, data: ThreadIdInput) -> ThreadDetail:
        """Open a thread with all its messages."""
        thread = store.get_thread(ctx.session, data.id)
        return ThreadDetail(
            thread=thread,
            messages=store.messages(ctx.session, data.id),
            questions=questions.for_thread(ctx.session, data.id),
        )

    @registry.action(
        name="chat.threads.usage", input=ThreadIdInput, output=ChatUsage,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def threads_usage(ctx: ActionContext, data: ThreadIdInput) -> ChatUsage:
        """Show how full the chat's context is, what it has cost, and its summary."""
        return usage.thread_usage(ctx.kernel, ctx.session, data.id)

    @registry.action(
        name="chat.threads.rename", input=ThreadRenameInput, output=ThreadRecord,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def threads_rename(ctx: ActionContext, data: ThreadRenameInput) -> ThreadRecord:
        """Rename a thread."""
        thread = store.rename_thread(ctx.session, data.id, data.title)
        ctx.emit("chat.thread_changed", {"thread_id": str(thread.id)})
        return thread

    @registry.action(
        name="chat.threads.delete", input=ThreadIdInput, output=ThreadRecord,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def threads_delete(ctx: ActionContext, data: ThreadIdInput) -> ThreadRecord:
        """Move a thread to the trash (restore brings it back)."""
        thread = store.set_deleted(ctx.session, data.id, deleted=True)
        ctx.emit("chat.thread_changed", {"thread_id": str(thread.id)})
        return thread

    @registry.action(
        name="chat.threads.restore", input=ThreadIdInput, output=ThreadRecord,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def threads_restore(ctx: ActionContext, data: ThreadIdInput) -> ThreadRecord:
        """Bring a deleted thread back."""
        thread = store.set_deleted(ctx.session, data.id, deleted=False)
        ctx.emit("chat.thread_changed", {"thread_id": str(thread.id)})
        return thread

    @registry.action(
        name="chat.threads.purge", input=ThreadIdInput, output=ThreadPurgedOutput,
        permission=Permission.DANGEROUS, surfaces=HUMAN,
    )  # fmt: skip
    def threads_purge(ctx: ActionContext, data: ThreadIdInput) -> ThreadPurgedOutput:
        """Delete a trashed chat forever: its messages, its files and its run log."""
        if store.get_thread(ctx.session, data.id).deleted_at is None:
            raise AppError(ErrorCode.NOT_FOUND, "that chat is not in the trash")
        store.purge_run_log(ctx.session, data.id, ctx.caller.actor)
        store.purge_thread(ctx.session, data.id)
        kernel = ctx.kernel
        ctx.uow.after_commit(lambda: files.sweep(kernel))
        ctx.emit("chat.thread_changed", {"thread_id": str(data.id)})
        return ThreadPurgedOutput(id=data.id)

    @registry.action(
        name="chat.files.list", input=ThreadFilesInput, output=ThreadFilesOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def files_list(ctx: ActionContext, data: ThreadFilesInput) -> ThreadFilesOutput:
        """List a chat's files, oldest first."""
        store.get_thread(ctx.session, data.thread_id)
        return ThreadFilesOutput(files=files.list_files(ctx.session, data.thread_id))

    @registry.action(
        name="chat.files.remove", input=ChatFileInput, output=ChatFile,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def files_remove(ctx: ActionContext, data: ChatFileInput) -> ChatFile:
        """Remove a file from a chat and delete it from disk."""
        store.get_thread(ctx.session, data.thread_id, live_only=True)
        file = files.get_file(ctx.session, data.thread_id, data.id)
        files.delete_row(ctx.session, data.thread_id, data.id)
        kernel = ctx.kernel
        ctx.uow.after_commit(lambda: files.sweep(kernel))
        ctx.emit("chat.thread_changed", {"thread_id": str(data.thread_id)})
        return file

    @registry.action(
        name="files.read", input=FileReadInput, output=FileReadOutput,
        permission=Permission.READ, surfaces=frozenset({Surface.AGENT}),
    )  # fmt: skip
    def files_read(ctx: ActionContext, data: FileReadInput) -> FileReadOutput:
        """Read pages of a document attached to this chat."""
        return reading.read(ctx, data)
