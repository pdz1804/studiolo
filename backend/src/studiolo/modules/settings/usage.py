"""Usage & storage: totals, CSV export, disk sizes and the database backup."""

from datetime import UTC, date, datetime, tzinfo

from sqlalchemy import text

from studiolo.agents import run_store
from studiolo.contracts.library import Empty
from studiolo.contracts.permissions import Permission, Surface
from studiolo.contracts.usage import (
    NewNotesByWriter,
    NoteWriter,
    StorageBackupOutput,
    StorageUsageOutput,
    UsageExportInput,
    UsageExportOutput,
    UsageGetInput,
    UsageReport,
)
from studiolo.kernel import ActionContext, ActionRegistry
from studiolo.storage.migrate import backup_database
from studiolo.storage.note_props import writer_of
from studiolo.storage.reindex import iter_note_files

HUMAN = frozenset({Surface.UI, Surface.CLI})
MANUAL_BACKUP_LABEL = "manual"
WRITER_ORDER: tuple[NoteWriter, ...] = (
    "owner", "app_agent", "outside_agent", "import", "unknown",
)  # fmt: skip


def _note_stats(
    ctx: ActionContext,
    zone: tzinfo,
    start: datetime,
    end: datetime,
    previous_start: datetime,
    previous_end: datetime,
) -> tuple[list[NewNotesByWriter], dict[date, int], int]:
    """Count live notes by writer and local day, and how many came in the previous period."""
    rows = ctx.session.execute(
        text(
            "SELECT n.created, p.author, p.import_hash FROM notes n "
            "LEFT JOIN note_props p ON p.note_id = n.id WHERE n.deleted_at IS NULL"
        )
    ).all()
    counts: dict[NoteWriter, int] = {}
    by_day: dict[date, int] = {}
    previous_notes = 0
    for created_raw, author_raw, import_hash in rows:
        try:
            created = datetime.fromisoformat(str(created_raw))
        except ValueError:
            continue
        if created.tzinfo is None:
            created = created.replace(tzinfo=zone)
        local = created.astimezone(zone)
        if previous_start <= local < previous_end:
            previous_notes += 1
        if not start <= local < end:
            continue
        author = None if author_raw is None else str(author_raw)
        writer = writer_of(author, import_hash is not None)
        counts[writer] = counts.get(writer, 0) + 1
        day = local.date()
        by_day[day] = by_day.get(day, 0) + 1
    return (
        [
            NewNotesByWriter(writer=writer, notes=counts[writer])
            for writer in WRITER_ORDER
            if counts.get(writer)
        ],
        by_day,
        previous_notes,
    )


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
        """Total tokens and estimated cost for a local period or date range."""
        report = run_store.usage_report(ctx.kernel, data.period, data.from_date, data.to_date)
        now = run_store.local_now(ctx.kernel)
        zone = now.tzinfo or UTC
        writers, notes_by_day, previous_notes = _note_stats(
            ctx,
            zone,
            datetime.fromisoformat(report.start),
            datetime.fromisoformat(report.end),
            datetime.fromisoformat(report.previous_start),
            datetime.fromisoformat(report.previous_end),
        )
        daily = [
            day.model_copy(update={"new_notes": notes_by_day.get(day.date, 0)})
            for day in report.daily
        ]
        return report.model_copy(
            update={
                "notes_by_writer": writers,
                "daily": daily,
                "previous_new_notes": previous_notes,
            }
        )

    @registry.action(
        name="settings.usage.export", input=UsageExportInput, output=UsageExportOutput,
        permission=Permission.READ, surfaces=HUMAN,
    )  # fmt: skip
    def export_usage(ctx: ActionContext, data: UsageExportInput) -> UsageExportOutput:
        """Export finished runs as CSV: time, kind, model, tokens, cost."""
        return run_store.usage_csv(ctx.kernel, data.period, data.from_date, data.to_date)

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
