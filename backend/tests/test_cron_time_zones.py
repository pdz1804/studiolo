"""Cron slots follow real time-zone rules: daylight saving gaps and repeats fire once."""

from datetime import UTC, datetime
from zoneinfo import ZoneInfo

import pytest

from studiolo.modules.automations.scheduler import next_cron_run

NEW_YORK = ZoneInfo("America/New_York")  # 2026: springs forward 8 Mar 02:00, falls back 1 Nov 02:00
BERLIN = ZoneInfo("Europe/Berlin")  # 2026: springs forward 29 Mar 02:00, falls back 25 Oct 03:00
SAIGON = ZoneInfo("Asia/Ho_Chi_Minh")


def _utc(moment: datetime) -> str:
    return moment.astimezone(UTC).strftime("%Y-%m-%d %H:%M")


@pytest.mark.parametrize(
    ("zone", "before", "slot", "expected_utc"),
    [
        # 02:30 does not exist: it fires once, at 03:00 (the first minute after the gap).
        (NEW_YORK, datetime(2026, 3, 7, 12, 0), "30 2 * * *", "2026-03-08 07:00"),
        (BERLIN, datetime(2026, 3, 28, 12, 0), "30 2 * * *", "2026-03-29 01:00"),
    ],
)
def test_a_time_skipped_by_spring_forward_fires_once_after_the_gap(
    zone: ZoneInfo, before: datetime, slot: str, expected_utc: str
) -> None:
    first = next_cron_run(slot, before.replace(tzinfo=zone))
    assert _utc(first) == expected_utc
    assert first.utcoffset() is not None
    after_gap = next_cron_run(slot, first)  # the next day, not the same instant again
    assert after_gap.date().day == first.date().day + 1
    assert (after_gap.hour, after_gap.minute) == (2, 30)


@pytest.mark.parametrize(
    ("zone", "day_before", "first_utc", "next_utc"),
    [
        # 01:30 happens twice in New York on 1 Nov. Only the first (EDT) pass fires.
        (NEW_YORK, datetime(2026, 10, 31, 12, 0), "2026-11-01 05:30", "2026-11-02 06:30"),
        # 02:30 happens twice in Berlin on 25 Oct. Only the first (CEST) pass fires.
        (BERLIN, datetime(2026, 10, 24, 12, 0), "2026-10-25 00:30", "2026-10-26 01:30"),
    ],
)
def test_a_time_repeated_by_fall_back_fires_once(
    zone: ZoneInfo, day_before: datetime, first_utc: str, next_utc: str
) -> None:
    slot = "30 1 * * *" if zone is NEW_YORK else "30 2 * * *"
    first = next_cron_run(slot, day_before.replace(tzinfo=zone))
    assert _utc(first) == first_utc
    # Asked again during the second pass of the repeated hour, the slot is not due again.
    repeat = datetime.fromisoformat(first_utc.replace(" ", "T") + "+00:00")
    repeat = repeat.replace(hour=repeat.hour + 1, minute=15).astimezone(zone)  # same wall, fold 1
    assert repeat.utcoffset() != first.utcoffset()
    assert _utc(next_cron_run(slot, repeat)) == next_utc
    assert _utc(next_cron_run(slot, first)) == next_utc


def test_slots_after_the_change_use_the_new_offset() -> None:
    # A daily 09:00 in New York is 14:00 UTC before the clocks change and 13:00 UTC after.
    winter = next_cron_run("0 9 * * *", datetime(2026, 3, 7, 10, 0, tzinfo=NEW_YORK))
    summer = next_cron_run("0 9 * * *", winter)
    assert (_utc(winter), _utc(summer)) == ("2026-03-08 13:00", "2026-03-09 13:00")
    before = next_cron_run("0 9 * * *", datetime(2026, 3, 6, 10, 0, tzinfo=NEW_YORK))
    assert _utc(before) == "2026-03-07 14:00"


def test_every_half_hour_across_the_gap_fires_once_at_the_gap_end() -> None:
    start = datetime(2026, 3, 8, 1, 45, tzinfo=NEW_YORK)  # 15 minutes before the gap
    first = next_cron_run("*/30 * * * *", start)
    assert _utc(first) == "2026-03-08 07:00"  # 02:00 does not exist; 03:00 EDT
    second = next_cron_run("*/30 * * * *", first)
    assert _utc(second) == "2026-03-08 07:30"


def test_saigon_has_no_daylight_saving_and_matches_the_fixed_offset() -> None:
    now = datetime(2026, 12, 1, 9, 0, tzinfo=SAIGON)
    slot = next_cron_run("0 20 * * 0", now)
    assert slot == datetime(2026, 12, 6, 20, 0, tzinfo=SAIGON)
    assert slot.utcoffset() == now.utcoffset()
    assert slot.isoformat() == "2026-12-06T20:00:00+07:00"
    assert next_cron_run("30 2 * * *", datetime(2026, 3, 8, 1, 0, tzinfo=SAIGON)) == datetime(
        2026, 3, 8, 2, 30, tzinfo=SAIGON
    )
