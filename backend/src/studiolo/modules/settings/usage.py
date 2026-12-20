"""Usage & storage: totals, CSV export, disk sizes and the database backup."""

from sqlalchemy import text

from studiolo.agents import run_store
from studiolo.contracts.library import Empty
from studiolo.contracts.permissions import Permission, Surface
from studiolo.contracts.usage import (
    StorageBackupOutput,
    StorageUsageOutput,
    UsageExportInput,
    UsageExportOutput,
    UsageGetInput,
    UsageReport,
)
from studiolo.kernel import ActionContext, ActionRegistry
from studiolo.storage.migrate import backup_database
from studiolo.storage.reindex import iter_note_files

HUMAN = frozenset({Surface.UI, Surface.CLI})
MANUAL_BACKUP_LABEL = "manual"


def _storage_usage(ctx: ActionContext) -> StorageUsageOutput:
    """Measure notes, attachments and the database without changing anything."""
    home = ctx.kernel.home
    notes = iter_note_files(home.vault_dir) if home.vault_dir.is_dir() else []
    attachments = (
        [
            path
            for path in home.attachments_dir.iterdir()
            if path.is_file() and not path.name.startswith(".")
        ]
        if home.attachments_dir.is_dir()
        else []
    )
    attachment_chats = int(
        ctx.session.execute(text("SELECT COUNT(DISTINCT thread_id) FROM chat_files")).scalar_one()
    )
    db = home.db_path
    database_bytes = sum(
        path.stat().st_size
        for path in (db, db.with_name(db.name + "-wal"), db.with_name(db.name + "-shm"))
        if path.is_file()
    )
    return StorageUsageOutput(
        vault_notes=len(notes),
        vault_bytes=sum(path.stat().st_size for path in notes),
        attachments_files=len(attachments),
        attachment_chats=attachment_chats,
        attachments_bytes=sum(path.stat().st_size for path in attachments),
        database_bytes=database_bytes,
    )


def register_usage_actions(registry: ActionRegistry) -> None:
    """Register reading usage, exporting its CSV, reading sizes and backing up the database."""

    @registry.action(
        name="settings.usage.get", input=UsageGetInput, output=UsageReport,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def get_usage(ctx: ActionContext, data: UsageGetInput) -> UsageReport:
        """Total tokens and estimated cost for a local day, week, month or year."""
        return run_store.usage_report(ctx.kernel, data.period)

    @registry.action(
        name="settings.usage.export", input=UsageExportInput, output=UsageExportOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def export_usage(ctx: ActionContext, data: UsageExportInput) -> UsageExportOutput:
        """Export finished runs as CSV: time, kind, model, tokens, cost."""
        return run_store.usage_csv(ctx.kernel, data.period)

    @registry.action(
        name="settings.storage.get", input=Empty, output=StorageUsageOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def get_storage(ctx: ActionContext, _: Empty) -> StorageUsageOutput:
        """Report the size and count of notes, attachments and the database."""
        return _storage_usage(ctx)

    @registry.action(
        name="settings.storage.backup", input=Empty, output=StorageBackupOutput,
        permission=Permission.WRITE, surfaces=HUMAN,
    )  # fmt: skip
    def backup_storage(ctx: ActionContext, _: Empty) -> StorageBackupOutput:
        """Copy the database into the backups folder, keeping the newest ten."""
        path = backup_database(
            ctx.kernel.home.db_path, ctx.kernel.home.backups_dir, MANUAL_BACKUP_LABEL
        )
        return StorageBackupOutput(
            path=str(path), filename=path.name, size_bytes=path.stat().st_size
        )
