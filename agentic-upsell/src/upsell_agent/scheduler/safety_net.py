"""Every hour: an active lead in a working stage always has a next step.

The user, 26 Oct 2026: about 100 leads since live sending were left with nothing planned - a handoff released without a
new touch, touches cancelled while the AI was switched off and not restarted, a quiet-hours hold cancelled instead of
moved. Nothing showed it: a message that never goes raises nothing. Betsy's 20 Oct rule (a lead leaves a staff change
with a touch planned) is applied everywhere: a lead with nothing pending gets its next cadence touch, planned through the
same path and send check as every other message the system starts.

The user, 29 Oct 2026: every open lead from the last 90 days (OPPORTUNITY_DAYS), whatever day it came in - 552 leads
from 20 Sept to mid-October had had nothing since 7-8 Oct (the 26 Oct start date left them out) - and leads the AI
passed to the team with what it has (partly qualified / qualified) too: their cadence goes on. At most MAX_PER_RUN leads
an hour, so a backlog is spread out instead of sent at once.
"""

import logging
import re
from datetime import UTC, datetime, timedelta
from typing import Any

from upsell_agent import clock
from upsell_agent.integrations.mongodb import (
    AI_LEAD_STATE_COLLECTION,
    AI_MESSAGES_COLLECTION,
    SCHEDULED_FOLLOWUPS_COLLECTION,
    dealer_scoped_db,
    get_db,
)

logger = logging.getLogger(__name__)

ENABLED = True  # AI Studio > Compliance > Safeguards
OPPORTUNITY_DAYS = 90
MAX_PER_RUN = 40  # AI Studio > Compliance > Safeguards
FOLLOWED_UP_STATUSES = ("active", "partly_qualified", "qualified")
WORKING_STAGES = ("new_lead", "no_contact_made", "contact_made_no_next_action")
OPEN = ("pending", "standby", "claimed")
SETTLE = timedelta(minutes=30)
RETRY_AFTER = timedelta(hours=24)
UNREACHABLE_RECHECK = timedelta(days=7)
LASTING = re.compile(r"no text consent|no (?:sms|email) contact on file|opted out|no valid|wrong number|invalid", re.IGNORECASE)
# Another of the customer's leads already has a workflow talking to them.
BUSY_STAGES = ("appointment_set", "appointment_no_show", "sales_visit", "sold_pending", "sold_delivered")  # a first reply or a status change may still be planning its own step


def _aware(value: Any) -> datetime | None:
    if not isinstance(value, datetime):
        return None
    return value if value.tzinfo else value.replace(tzinfo=UTC)


async def check_dealer(dealer_id: str) -> dict[str, Any]:
    """Plans the next touch for each of the dealer's leads that has none. Never raises for one lead."""
    from upsell_agent.agent.duplicates import workflow_lead_id
    from upsell_agent.agent.turn import find_lead
    from upsell_agent.scheduler.followups import plan_cadence_touch

    db = dealer_scoped_db(dealer_id)
    states, followups = db.collection(AI_LEAD_STATE_COLLECTION), db.collection(SCHEDULED_FOLLOWUPS_COLLECTION)
    now = clock.now()
    planned: list[str] = []
    rows = await states.find({"status": {"$in": list(FOLLOWED_UP_STATUSES)},
                              "stage": {"$in": list(WORKING_STAGES)}}).to_list(None)
    rows.sort(key=lambda r: _aware((r.get("safety_net") or {}).get("at")) or datetime.min.replace(tzinfo=UTC))
    for st in rows:
        if len(planned) >= MAX_PER_RUN:
            break  # the rest next hour
        lead_id = st["lead_id"]
        created = _aware(st.get("opportunity_created_at")) or _aware(st["_id"].generation_time)
        if not created or now - created > timedelta(days=OPPORTUNITY_DAYS) or now - created < SETTLE:
            continue
        if (changed := _aware(st.get("status_at"))) and now - changed < SETTLE:
            continue
        tried = st.get("safety_net") or {}
        if tried.get("created") is False and (at := _aware(tried.get("at"))) and now - at < RETRY_AFTER:
            continue
        if (gone := _aware((st.get("ai_unreachable") or {}).get("at"))) and now - gone < UNREACHABLE_RECHECK:
            continue
        if await workflow_lead_id(db, lead_id) != lead_id:
            continue  # a linked duplicate: the customer's open lead has the conversation
        if st.get("customer_id") and await states.find_one(
                {"customer_id": st["customer_id"], "lead_id": {"$ne": lead_id}, "stage": {"$in": list(BUSY_STAGES)}},
                projection={"_id": 1}):
            # Christine Pache, 26 Oct 2026: her appointment ran on her other lead (now in the no-show workflow); a sales
            # touch on this one would go out alongside it. That workflow is her next step.
            continue
        if await followups.find_one({"lead_id": lead_id, "status": {"$in": list(OPEN)},
                                     "kind": {"$ne": "daily_call_task"}}, projection={"_id": 1}):
            continue
        try:
            lead = await find_lead(db, lead_id)
            if not lead or not lead.get("customer_id"):
                continue
            first_done = bool(st.get("last_outbound_at"))
            if not first_done:
                blocked = await unreachable_reason(db, lead_id)
                if blocked:
                    await states.update_one({"lead_id": lead_id}, {"$set": {
                        "ai_unreachable": {"at": now, "reason": blocked},
                        "safety_net": {"at": now, "created": False, "result": f"AI can't message: {blocked}"}}})
                    continue
            result = await plan_cadence_touch(db, lead_id=lead_id, customer_id=str(lead["customer_id"]),
                                              channel=st.get("channel") or "sms", lead=lead, lead_state=st,
                                              turn_id=f"safety-net-{lead_id}-{now:%Y%m%d%H}",
                                              first_contact_done=True)
        except Exception:
            logger.exception("safety net: could not plan a touch for lead %s", lead_id)
            continue
        created_now = bool(result.get("created"))
        await states.update_one({"lead_id": lead_id}, {"$set": {"safety_net": {"at": now, "created": created_now, "result": str(
            result.get("reason") or result.get("status") or result)[:200]}}, "$unset": {"ai_unreachable": ""}})
        if not created_now:
            continue
        planned.append(lead_id)
        await get_db()["ai_repairs"].insert_one({"dealer_id": dealer_id, "lead_id": lead_id, "kind": "cadence_touch",
                                                "at": now, "result": str(result.get("reason") or "")[:200]})
        logger.warning("safety net: lead %s had no next step - %s", lead_id, result.get("reason") or result)
    calls = await ensure_call_tasks(db, dealer_id, now)
    return {"dealer_id": dealer_id, "planned": planned, "calls": calls}


async def ensure_call_tasks(db: Any, dealer_id: str, now: datetime) -> int:
    from upsell_agent.agent import cadence, lifecycle
    from upsell_agent.integrations.mongodb import PLATFORM_LEADS_COLLECTION, as_object_id
    from upsell_agent.scheduler import daily_call_tasks
    from upsell_agent.scheduler.followups import replied_since

    states = db.collection(AI_LEAD_STATE_COLLECTION)
    planned = 0
    for st in await states.find({"stage": {"$in": list(WORKING_STAGES)}, "cadence.started_at": {"$ne": None}}).to_list(None):
        lead_id = st["lead_id"]
        if not lifecycle.kind_allowed(daily_call_tasks.KIND, st.get("stage")):
            continue
        if await db.collection(SCHEDULED_FOLLOWUPS_COLLECTION).find_one(
                {"lead_id": lead_id, "kind": daily_call_tasks.KIND, "status": {"$in": list(OPEN)}}, projection={"_id": 1}):
            continue
        started = _aware(cadence.CadenceState.load(st).started_at)
        if not started or now - started > timedelta(days=OPPORTUNITY_DAYS):
            continue
        since = max([d for d in (_aware((st.get("cadence") or {}).get("started_at")), _aware(st.get("resumed_at"))) if d],
                    default=None)
        if await replied_since(db, lead_id, since):
            continue
        lead = await db.collection(PLATFORM_LEADS_COLLECTION).find_one(
            {"_id": as_object_id(lead_id)}, projection={"customer_id": 1, "merged_into": 1, "fe_lead_status": 1, "phone": 1})
        if not lead or lead.get("merged_into") or not lead.get("phone") or not lead.get("customer_id"):
            continue
        if re.search(r"closed|delivered|dnd|opted out|duplicate", str(lead.get("fe_lead_status") or ""), re.IGNORECASE):
            continue
        try:
            out = await daily_call_tasks.plan(db, lead_id=lead_id, customer_id=str(lead["customer_id"]), lead_state=st)
        except Exception:
            logger.exception("safety net: could not plan a call task for lead %s", lead_id)
            continue
        if out.get("created"):
            planned += 1
            await get_db()["ai_repairs"].insert_one({"dealer_id": dealer_id, "lead_id": lead_id, "kind": "call_task",
                                                    "at": now, "result": f"Day {out.get('day')} call planned"})
    return planned


async def unreachable_reason(db: Any, lead_id: str) -> str | None:
    rows = await db.collection(AI_MESSAGES_COLLECTION).find(
        {"lead_id": lead_id, "direction": {"$ne": "inbound"}}, projection={"status": 1, "reason": 1, "channel": 1}
    ).sort("created_at", -1).to_list(6)
    if not rows or any(r.get("status") in ("sent", "delivered", "duplicate") for r in rows):
        return None
    lasting = [r for r in rows if r.get("status") == "suppressed" and LASTING.search(str(r.get("reason") or ""))]
    if not lasting or len({r.get("channel") for r in lasting}) < len({r.get("channel") for r in rows}):
        return None
    return "; ".join(sorted({f"{r.get('channel')}: {str(r.get('reason'))[:80]}" for r in lasting}))


async def run() -> dict[str, Any]:
    from upsell_agent.scheduler.reconcile import live_dealers

    if not ENABLED:
        return {"planned": 0, "reason": "AI Studio: the safety net is off"}
    out = [await check_dealer(d) for d in await live_dealers()]
    return {"planned": sum(len(r["planned"]) for r in out), "calls": sum(r.get("calls", 0) for r in out), "dealers": out}
