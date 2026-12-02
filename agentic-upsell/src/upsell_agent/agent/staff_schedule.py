from datetime import datetime, time, timezone
from typing import Any

from upsell_agent.integrations.dealer_profile import WEEKDAYS, dealer_profile, parse_time
from upsell_agent.integrations.mongodb import (
    AI_CALL_TASKS_COLLECTION,
    PLATFORM_USERS_COLLECTION,
    DealerScopedDatabase,
    as_object_id,
    get_db,
)


def parse_schedule(weekly: Any) -> dict[int, tuple[time, time] | None] | None:
    if not isinstance(weekly, dict):
        return None
    days: dict[int, tuple[time, time] | None] = {}
    for index, day in enumerate(WEEKDAYS):
        info = weekly.get(day)
        if not isinstance(info, dict) or not info.get("active"):
            days[index] = None
            continue
        start, end = parse_time(info.get("start")), parse_time(info.get("end"))
        days[index] = (start, end) if start and end and start < end else None
    return days if any(day in weekly for day in WEEKDAYS) else None


def working(schedule: dict[int, tuple[time, time] | None], local: datetime) -> bool:
    hours = schedule.get(local.weekday())
    return bool(hours) and hours[0] <= local.time() < hours[1]


def _utc(value: Any) -> datetime | None:
    if not isinstance(value, datetime):
        return None
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def off_at(user: dict[str, Any] | None, at: datetime) -> bool:
    away = (user or {}).get("away")
    if isinstance(away, dict) and away.get("kind") and not away.get("time_off_id"):
        return True
    moment = _utc(at) or at
    for entry in (user or {}).get("time_off") or []:
        if not isinstance(entry, dict) or entry.get("cancelled_at") or entry.get("ended_at"):
            continue
        start, end = _utc(entry.get("from")), _utc(entry.get("to"))
        if start and start <= moment and (end is None or moment <= end):
            return True
    return False


async def on_duty(dealer_id: str, user: dict[str, Any] | None, at: datetime) -> bool:
    if off_at(user, at):
        return False
    profile = await dealer_profile(dealer_id)
    schedule = parse_schedule((user or {}).get("work_schedule"))
    if schedule is None:
        return profile.is_open(at)
    return working(schedule, at.astimezone(profile.tz))


async def _staff(dealer_id: str) -> list[dict[str, Any]]:
    rows = get_db()[PLATFORM_USERS_COLLECTION].find(
        {"parent_id": as_object_id(dealer_id), "type": "dealer"}, projection={"name": 1, "work_schedule": 1, "away": 1, "time_off": 1})
    return await rows.to_list(None)


async def agent_for(db: DealerScopedDatabase, assigned: str | None, at: datetime) -> tuple[str | None, str | None]:
    if not assigned:
        return db.dealer_id, "No salesperson is assigned to this lead, so it goes to the dealership"
    staff = await _staff(db.dealer_id)
    by_id = {str(s["_id"]): s for s in staff}
    if assigned not in by_id:
        return assigned, None
    if await on_duty(db.dealer_id, by_id[assigned], at):
        return assigned, None
    away = off_at(by_id[assigned], at)
    working_now = [s for s in staff if str(s["_id"]) != assigned and await on_duty(db.dealer_id, s, at)]
    if not working_now:
        return assigned, None
    rows = await db.collection(AI_CALL_TASKS_COLLECTION).find(
        {"status": "open"}, projection={"assigned_to": 1}).to_list(None)
    open_counts: dict[str, int] = {}
    for row in rows:
        key = str(row.get("assigned_to"))
        open_counts[key] = open_counts.get(key, 0) + 1
    pick = min(working_now, key=lambda s: (open_counts.get(str(s["_id"]), 0), str(s.get("name") or "")))
    why = (f"{by_id[assigned].get('name') or 'The assigned salesperson'} is {'away' if away else 'off now'}, "
           f"so {pick.get('name') or 'a colleague'} has it")
    return str(pick["_id"]), why
