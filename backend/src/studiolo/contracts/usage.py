"""Shapes for Usage & storage: totals, CSV export, disk sizes and the database backup."""

from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

UsagePeriod = Literal["day", "week", "month", "year"]
WorkKind = Literal["chat", "automation", "capture", "summary", "other"]
NoteWriter = Literal["owner", "app_agent", "outside_agent", "import", "unknown"]
MAX_USAGE_RANGE_DAYS = 366


class UsageTotals(BaseModel):
    """Tokens and estimated cost of a set of finished runs, with cost coverage."""

    runs: int = Field(ge=0)
    input_tokens: int = Field(ge=0)
    output_tokens: int = Field(ge=0)
    tokens: int = Field(ge=0, description="Input plus output tokens.")
    cost_usd: float | None = Field(
        default=None,
        description=(
            "Estimated cost of priced runs in US dollars; empty when no run has a price, "
            "never 0 for unknown costs."
        ),
    )
    priced_runs: int = Field(ge=0, description="Runs with a stored cost included in cost_usd.")
    left_out_runs: int = Field(
        ge=0,
        description=(
            "Finished runs left out of cost_usd because the price is unknown or the run is "
            "before cost tracking. Local runs are not counted as left out."
        ),
    )
    price_unknown_runs: int = Field(ge=0)
    before_cost_tracking_runs: int = Field(ge=0)
    local_runs: int = Field(
        ge=0,
        description="Local, no charge runs: counted in tokens, never counted as left out.",
    )


class UsageKindSplit(UsageTotals):
    """Usage for one kind of work (chat, automation, capture or summary)."""

    kind: WorkKind


class UsageModelSplit(UsageTotals):
    """Usage for one provider and model id, with the profiles that ran it."""

    provider: str | None
    model: str | None
    profiles: list[str] = Field(default_factory=list[str])


class DearestChat(UsageTotals):
    """One chat's usage, its summaries included."""

    thread_id: str
    title: str | None


class NewNotesByWriter(BaseModel):
    """New notes created in the period by one kind of writer."""

    writer: NoteWriter
    notes: int = Field(ge=0)


class UsageKindTokens(BaseModel):
    """Tokens for one kind of work on one local day."""

    kind: WorkKind
    tokens: int = Field(ge=0)


class UsageDay(UsageTotals):
    """Totals for one local calendar day; days with no activity are included with zero runs."""

    date: date
    by_kind: list[UsageKindTokens]
    new_notes: int = Field(default=0, ge=0, description="New live notes created that local day.")


class UsageRangeInput(BaseModel):
    """Optional inclusive local date range shared by the usage report and CSV export."""

    model_config = ConfigDict(populate_by_name=True)

    from_date: date | None = Field(
        default=None,
        alias="from",
        description=(
            "First local date included, ISO 8601. When only one of from and to is given, "
            "the range is that single day. Ranges over 366 days or with to before from are "
            "rejected as invalid input."
        ),
    )
    to_date: date | None = Field(
        default=None,
        alias="to",
        description=(
            "Last local date included, ISO 8601. When only one of from and to is given, "
            "the range is that single day. Ranges over 366 days or with to before from are "
            "rejected as invalid input."
        ),
    )


class UsageGetInput(UsageRangeInput):
    """Which local calendar period or date range to total."""

    period: UsagePeriod = Field(
        default="month",
        description="Current local day, week (Monday first), month or year; ignored with a range.",
    )


class UsageReport(BaseModel):
    """Usage totals for the selected local period or range, split by kind, model and chat."""

    period: UsagePeriod | None = Field(
        default=None,
        description="Preset period, or empty when the report covers a chosen date range.",
    )
    start: str = Field(description="Start of the local period, ISO 8601 with offset.")
    end: str = Field(description="End of the local period, ISO 8601 with offset.")
    previous_start: str = Field(
        description=(
            "Start of the comparison window, ISO 8601 with offset: the previous local day, "
            "week, month or year for a preset, or the preceding span of the same number of "
            "days for a chosen range."
        )
    )
    previous_end: str = Field(
        description=(
            "End of the comparison window, ISO 8601 with offset: the previous local day, "
            "week, month or year for a preset, or the preceding span of the same number of "
            "days for a chosen range."
        )
    )
    totals: UsageTotals
    previous_totals: UsageTotals
    daily: list[UsageDay] = Field(
        description="One entry per local day in the period, including days with no activity."
    )
    by_kind: list[UsageKindSplit]
    by_model: list[UsageModelSplit]
    dearest_chats: list[DearestChat]
    notes_by_writer: list[NewNotesByWriter] = Field(
        description=(
            "New live notes created in the period, split by who wrote them. Notes without a "
            "recorded writer are counted as unknown instead of being guessed."
        ),
    )
    previous_new_notes: int = Field(
        default=0,
        ge=0,
        description=(
            "New live notes created in the comparison window: the previous local day, week, "
            "month or year for a preset, or the preceding span of the same number of days "
            "for a chosen range."
        ),
    )


class UsageExportInput(UsageRangeInput):
    """What range of runs the CSV holds; empty exports every finished run."""

    period: UsagePeriod | None = Field(
        default=None,
        description=(
            "Restrict the export to the current local period; empty exports all runs unless "
            "from or to is given."
        ),
    )


class UsageExportOutput(BaseModel):
    """A CSV of runs with time, kind, model, tokens and cost."""

    filename: str
    content_type: str = "text/csv; charset=utf-8"
    content: str
    runs: int = Field(ge=0)


class StorageUsageOutput(BaseModel):
    """Disk space used by notes, attachments and the database, with their counts."""

    vault_notes: int = Field(ge=0)
    vault_bytes: int = Field(ge=0)
    attachments_files: int = Field(ge=0)
    attachment_chats: int = Field(ge=0)
    attachments_bytes: int = Field(ge=0)
    database_bytes: int = Field(ge=0)


class StorageBackupOutput(BaseModel):
    """The database backup just written."""

    path: str
    filename: str
    size_bytes: int = Field(ge=0)
