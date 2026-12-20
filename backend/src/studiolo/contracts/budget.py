"""Shapes for the monthly budget: its setting, its state and the rest-of-month allowance."""

from typing import Literal

from pydantic import BaseModel, Field

BudgetKind = Literal["money", "tokens"]
BudgetLevel = Literal["ok", "warning", "reached"]

BUDGET_QUESTION = "You reached this month's budget."
BUDGET_SEND_LABEL = "Send this one"
BUDGET_ALLOW_LABEL = "Allow until the end of the month"
BUDGET_OPTIONS = [BUDGET_SEND_LABEL, BUDGET_ALLOW_LABEL]


class BudgetSettings(BaseModel):
    """The owner's monthly budget: a dollar amount or a token count; zero turns it off."""

    kind: BudgetKind = "money"
    limit: float = Field(
        default=0,
        ge=0,
        description="Monthly limit in US dollars or tokens; 0 turns the budget off.",
    )


class BudgetAllowInput(BaseModel):
    """Turn the rest-of-the-month allowance on or off."""

    allowed: bool


class BudgetStatus(BaseModel):
    """This month's usage against the budget, and whether the rest of the month is allowed."""

    kind: BudgetKind
    limit: float
    level: BudgetLevel
    used_usd: float | None = Field(
        default=None, description="Estimated cost of priced runs this month; never 0 when unknown."
    )
    used_tokens: int = Field(ge=0)
    percent: float | None = Field(default=None, ge=0)
    priced_runs: int = Field(ge=0)
    left_out_runs: int = Field(ge=0)
    price_unknown_runs: int = Field(ge=0)
    before_cost_tracking_runs: int = Field(ge=0)
    local_runs: int = Field(ge=0)
    month: str = Field(description="The local calendar month, as YYYY-MM.")
    month_start: str
    month_end: str
    allowed: bool = Field(description="True when the rest of this local month is allowed.")
    note: str | None = None
