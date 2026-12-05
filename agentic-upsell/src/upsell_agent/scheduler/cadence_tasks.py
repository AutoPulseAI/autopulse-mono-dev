import logging
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

from upsell_agent import clock
from upsell_agent.agent import call_tasks, lifecycle
from upsell_agent.channels import consent
from upsell_agent.integrations.dealer_profile import DealerProfile, dealer_profile
from upsell_agent.integrations.mongodb import (
    AI_LEAD_STATE_COLLECTION,
    AI_MESSAGES_COLLECTION,
    PLATFORM_CUSTOMERS_COLLECTION,
    PLATFORM_LEADS_COLLECTION,
    SCHEDULED_FOLLOWUPS_COLLECTION,
    DealerScopedDatabase,
    as_object_id,
    get_db,
)

logger = logging.getLogger(__name__)

KIND = "cadence_task"

TASKS: dict[str, tuple[str, str]] = {
    "sp_set_status": ("Sold Pending: set the vehicle status",
                      "Set Vehicle status (Available or In-Transit) on the lead so the right follow-up runs."),
    "sp_fi_reminder": ("Sold Pending: verify documentation and delivery requirements",
                       "Verify all documentation and delivery requirements for this deal."),
    "sp_call": ("Sold Pending: obtain outstanding documents and coordinate delivery readiness",
                "Hi {name}, checking in on your {vehicle} purchase. Is there anything you still need from us, and "
                "can we help get everything ready for delivery?"),
    "courtesy": ("Courtesy / satisfaction", "Thank you for your purchase! How is everything going? We would love a "
                 "review and can help schedule your first service."),
    "referral": ("Referral", "Do you know anyone considering a vehicle? We would love to take care of them, too."),
    "equity": ("Equity", "Would you like a complimentary equity assessment on your {vehicle}?"),
    "confirm_tomorrow": ("Confirm tomorrow", "Confirming your appointment tomorrow at {time}. Does that still work?"),
    "confirm_today": ("Confirm today", "We look forward to seeing you today at {time}. Are you all set?"),
    "missed_appointment": ("Missed appointment", "We missed you today! Would today or tomorrow work better?"),
}
CALL_TASKS = {"sp_call", "courtesy", "referral", "equity", "confirm_tomorrow", "confirm_today", "missed_appointment"}


def _aware(value: Any) -> datetime | None:
    if not isinstance(value, datetime):
        return None
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def business_day(profile: DealerProfile, day: date, *, move: bool = True) -> tuple[datetime, datetime] | None:
    for _ in range(14 if move else 1):
        hours = profile.hours.get(day.weekday())
        if hours and hours[0] < hours[1]:
            return (datetime.combine(day, hours[0], tzinfo=profile.tz), datetime.combine(day, hours[1], tzinfo=profile.tz))
        day += timedelta(days=1)
    return None


def after_business_hours(profile: DealerProfile, start: datetime, hours: float) -> datetime:
    left = timedelta(hours=hours)
    at = start.astimezone(profile.tz)
    for _ in range(30):
        window = business_day(profile, at.date(), move=False)
        if window and at < window[1]:
            begin = max(at, window[0])
            if begin + left <= window[1]:
                return begin + left
            left -= window[1] - begin
        at = datetime.combine(at.date() + timedelta(days=1), time(0), tzinfo=profile.tz)
    return start + timedelta(hours=hours)


async def plan(db: DealerScopedDatabase, *, lead_id: str, customer_id: str, task: str, window_start: datetime,
               window_end: datetime, stages: list[str], assign: str, dedupe_key: str,
               no_reply_since: datetime | None = None, vehicle_status: str | None = None,
               fill: dict[str, str] | None = None) -> dict[str, Any]:
    now = clock.now()
    if window_end <= now:
        return {"created": False, "reason": f"{task}: its window is over"}
    followups = db.collection(SCHEDULED_FOLLOWUPS_COLLECTION)
    if await followups.find_one({"lead_id": lead_id, "kind": KIND, "dedupe_key": dedupe_key,
                                 "status": {"$in": ["pending", "claimed", "activated"]}}):
        return {"created": False, "reason": f"{task}: already planned"}
    doc = {"kind": KIND, "lead_id": lead_id, "customer_id": customer_id, "source_turn_id": f"{KIND}-{task}",
           "from_channel": "voice", "to_channel": "voice", "status": "pending", "claim_count": 0, "created_at": now,
           "due_at": max(window_start, now).astimezone(UTC), "window_start": window_start.astimezone(UTC),
           "window_end": window_end.astimezone(UTC), "task": task, "stages": stages, "assign": assign,
           "dedupe_key": dedupe_key, "no_reply_since": no_reply_since, "vehicle_status": vehicle_status,
           "fill": fill or {}, "reason": TASKS[task][0]}
    inserted = await followups.insert_one(doc)
    return {"created": True, "followup_id": str(inserted.inserted_id), "due_at": doc["due_at"].isoformat()}


async def cancel(db: DealerScopedDatabase, lead_id: str, *, reason: str, prefix: str | None = None) -> int:
    flt: dict[str, Any] = {"lead_id": lead_id, "kind": KIND, "status": "pending"}
    if prefix:
        flt["dedupe_key"] = {"$regex": f"^{prefix}"}
    result = await db.collection(SCHEDULED_FOLLOWUPS_COLLECTION).update_many(
        flt, {"$set": {"status": "cancelled", "reason": reason, "closed_at": clock.now()}})
    return result.modified_count


async def visit_salesperson(lead_id: str) -> str | None:
    row = await get_db()["desklogentries"].find_one(
        {"lead_id": as_object_id(lead_id), "salesperson_id": {"$ne": None}, "is_deleted": {"$ne": True}},
        sort=[("checked_in_at", -1)], projection={"salesperson_id": 1})
    return str(row["salesperson_id"]) if row and row.get("salesperson_id") else None


async def assignee(assign: str, lead: dict | None, lead_id: str) -> str | None:
    owner = str(lead["assigned_to"]) if lead and lead.get("assigned_to") else None
    if assign == "fi":
        fi = (lead or {}).get("fi_manager")
        return str(fi) if fi else owner
    if assign == "salesperson":
        return await visit_salesperson(lead_id) or owner
    return owner


def vehicle_text(lead: dict | None) -> str:
    return " ".join(str(x) for x in ((lead or {}).get("vehicle_year"), (lead or {}).get("vehicle_make"),
                                    (lead or {}).get("vehicle_model")) if x) or "vehicle"


async def fire(db: DealerScopedDatabase, doc: dict, deps: Any) -> str:
    from upsell_agent.scheduler.followups import _close, _log
    from upsell_agent.observability.trace import TurnTracer

    lead_id, task = doc["lead_id"], doc.get("task")
    now = clock.now()
    tracer = TurnTracer(sink=deps.sink, dealer_id=db.dealer_id, lead_id=lead_id, customer_id=doc["customer_id"],
                        trigger=KIND, channel="voice", store_prompts=deps.store_prompts,
                        turn_id=f"{KIND}-{doc['_id']}-fire{int(doc.get('claim_count') or 1)}")
    await tracer.start({"followup_id": str(doc["_id"]), "task": task})
    state = await db.collection(AI_LEAD_STATE_COLLECTION).find_one({"lead_id": lead_id}) or {}
    lead = await db.collection(PLATFORM_LEADS_COLLECTION).find_one({"_id": as_object_id(lead_id)})
    window_end = _aware(doc.get("window_end"))
    checks: list[tuple[str, bool, str]] = [
        ("stage", state.get("stage") in (doc.get("stages") or []), f"lead is {lifecycle.label(state.get('stage'))}"),
        ("in_window", window_end is None or now < window_end, "the task's window is over"),
        ("not_opted_out", state.get("status") != "opted_out", "the customer opted out")]
    if doc.get("vehicle_status"):
        current = str((lead or {}).get("vehicle_status") or "")
        checks.append(("vehicle_status", current == doc["vehicle_status"], f"vehicle status is {current or 'not set'}"))
    if task == "sp_set_status":
        checks.append(("status_missing", not (lead or {}).get("vehicle_status"), "the vehicle status is set now"))
    since = _aware(doc.get("no_reply_since"))
    if since is not None:
        replies = await db.collection(AI_MESSAGES_COLLECTION).find(
            {"lead_id": lead_id, "direction": "inbound", "created_at": {"$gte": since}}, projection={"text": 1}).to_list(50)
        replied = any(lifecycle.is_meaningful_reply(r.get("text"))[0] for r in replies)
        checks.append(("no_reply", not replied, "the customer replied"))
    failed = [c for c in checks if not c[1]]
    async with tracer.node(KIND, {"task": task}) as span:
        span.output = {"checks": [{"check": c, "passed": ok, "detail": d} for c, ok, d in checks]}
    if failed:
        await _close(db, doc, "cancelled", reason=failed[0][2])
        await _log(db, tracer, f"{KIND}_cancelled", {"task": task, "reason": failed[0][2]})
        if task == "sp_set_status" and failed[0][0] == "status_missing":
            from upsell_agent.scheduler import sold_lifecycles
            await sold_lifecycles.plan_sold_pending_touch(db, lead_id=lead_id, customer_id=doc["customer_id"], lead=lead)
        return "cancelled"
    customer = await db.collection(PLATFORM_CUSTOMERS_COLLECTION).find_one({"_id": as_object_id(doc["customer_id"])})
    name = (customer or {}).get("name") or (lead or {}).get("name")
    phone = await consent.usable_recipient(db, lead, customer, "sms") or ""
    if task in CALL_TASKS and not phone:
        await _close(db, doc, "cancelled", reason="no phone number to call")
        await _log(db, tracer, f"{KIND}_cancelled", {"task": task, "reason": "no phone number to call"})
        return "cancelled"
    label, track = TASKS[task]
    values = {"name": (name or "").split(" ")[0] or "there", "vehicle": vehicle_text(lead), **(doc.get("fill") or {})}
    for k, v in values.items():
        track = track.replace("{" + k + "}", str(v))
    opened = await call_tasks.open_task(
        db, lead_id=lead_id, customer_id=doc["customer_id"], phone=phone, customer_name=name, reason=label,
        source_turn_id=None, followup_id=str(doc["_id"]), created_at=doc["created_at"],
        notice=f"{label}: {name or 'the customer'}{' at ' + phone if phone and task in CALL_TASKS else ''}.",
        assignee=await assignee(doc.get("assign") or "owner", lead, lead_id),
        extra={"source": "cadence", "task_key": doc.get("dedupe_key"), "task_type": task, "stages": doc.get("stages") or [],
               "task_kind": "call" if task in CALL_TASKS else "reminder", "task_reason": label, "word_track": track,
               "window_start": _aware(doc.get("window_start")), "due_by": window_end})
    await _close(db, doc, "activated", reason="task opened for staff", task_id=str(opened["_id"]), fired_at=now)
    await _log(db, tracer, f"{KIND}_opened", {"task": task, "task_id": str(opened["_id"])})
    if task == "sp_set_status":
        profile = await dealer_profile(db.dealer_id)
        nxt = business_day(profile, now.astimezone(profile.tz).date() + timedelta(days=1))
        if nxt:
            await plan(db, lead_id=lead_id, customer_id=doc["customer_id"], task="sp_set_status", window_start=nxt[0],
                       window_end=nxt[1], stages=doc.get("stages") or [], assign="salesperson",
                       dedupe_key=f"sp_set_status:{nxt[0].date().isoformat()}")
    return "activated"
