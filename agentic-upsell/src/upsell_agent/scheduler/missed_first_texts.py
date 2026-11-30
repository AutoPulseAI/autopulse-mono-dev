"""One-time repair (Betsy, 1 Dec 2026: "send them the text now"): ADF leads whose first text was never sent.

Until 1 Dec 2026 an ADF lead whose provider name wasn't on the inbound source list (Autopulse Motors' own website,
"AUTOPULSE.AI") was taken as dealer outreach (compliance/origin.py): the marketing-consent check stopped the text and
the first message went by email only. For each such lead of the last 30 days that has a phone and has never had a text
from us, the first text is planned the same way as a night lead's held text (events/handlers.py _hold_first_reply):
the full first message, sent when the customer's texting hours allow, and dropped if the customer has written since,
staff own the lead (handoff / paused), the lead is linked to another one, or the text check says no.

Runs once, in the worker's start-up; a row in ai_system_status marks it done.
"""
import logging
from datetime import timedelta
from typing import Any

from upsell_agent import clock
from upsell_agent.compliance.origin import origin_from_records
from upsell_agent.integrations.mongodb import AI_MESSAGES_COLLECTION, PLATFORM_LEADS_COLLECTION, dealer_scoped_db, get_db

logger = logging.getLogger(__name__)

STATUS_COLLECTION = "ai_system_status"
REPAIR_ID = "repair_missed_first_texts_2026_12_01"
LOOKBACK = timedelta(days=30)
# Planned a little after start-up, so the CRM's trade-in repair (scripts/repair-adf-trade-vehicles.js) can run first.
DELAY = timedelta(minutes=30)


def missed_by_old_rule(lead: dict[str, Any]) -> bool:
    """An ADF lead the old origin rule called outbound (source not on the list) and the new one calls inbound."""
    data = lead.get("data") or {}
    if not str(data.get("format") or "").lower().startswith("adf"):
        return False
    before = origin_from_records({**lead, "data": {k: v for k, v in data.items() if k != "format"}}, None,
                                 from_campaign=False)
    after = origin_from_records(lead, None, from_campaign=False)
    return before.origin == "outbound" and before.unmapped and after.origin == "inbound"


async def plan_missed_first_texts(*, apply: bool = True) -> dict[str, Any]:
    from upsell_agent.agent.turn import find_customer
    from upsell_agent.compliance.engine import can_contact
    from upsell_agent.events.handlers import SILENT_STATUSES, _hold_first_reply, first_reply_turn_id
    from upsell_agent.integrations.mongodb import AI_LEAD_STATE_COLLECTION

    raw = get_db()
    now = clock.now()
    out: dict[str, Any] = {"checked": 0, "planned": 0, "skipped": {}, "leads": []}

    def skip(reason: str) -> None:
        out["skipped"][reason] = out["skipped"].get(reason, 0) + 1

    cursor = raw[PLATFORM_LEADS_COLLECTION].find(
        {"data.format": {"$regex": "^adf", "$options": "i"}, "createdAt": {"$gte": now - LOOKBACK},
         "phone": {"$nin": [None, ""]}, "customer_id": {"$ne": None}})
    async for lead in cursor:
        if not missed_by_old_rule(lead):
            continue
        out["checked"] += 1
        lead_id, dealer_id, customer_id = str(lead["_id"]), str(lead.get("dealer_id") or ""), str(lead["customer_id"])
        db = dealer_scoped_db(dealer_id)
        messages = db.collection(AI_MESSAGES_COLLECTION)
        if await messages.find_one({"lead_id": lead_id, "direction": "outbound", "channel": "sms"}):
            skip("already texted")
            continue
        first = await messages.find_one({"turn_id": first_reply_turn_id(lead_id), "direction": "outbound"})
        if not first or first.get("channel") != "email":
            skip("no first email from the AI")
            continue
        state = await db.collection(AI_LEAD_STATE_COLLECTION).find_one({"lead_id": lead_id}) or {}
        if state.get("status") in SILENT_STATUSES or state.get("duplicate_of"):
            skip("staff own the lead / linked to another lead")
            continue
        customer = await find_customer(db, customer_id)
        check = await can_contact(dealer_id=dealer_id, customer_id=customer_id, lead_id=lead_id, channel="sms",
                                  purpose="lead_response", is_reply=False, lead=lead, customer=customer, record=False)
        if check.outcome not in ("ALLOW", "HOLD"):
            skip(f"text check: {check.outcome}")
            continue
        until = max(now + DELAY, check.until) if check.outcome == "HOLD" and check.until else now + DELAY
        out["leads"].append({"lead_id": lead_id, "dealer_id": dealer_id, "source": lead.get("source"),
                             "at": until.isoformat()})
        if apply:
            await _hold_first_reply(db, customer_id=customer_id, lead_id=lead_id, channel="sms", until=until,
                                    reason="first text missed (ADF lead taken as outreach until 1 Dec 2026)",
                                    followup=None, turn_id=f"{first_reply_turn_id(lead_id)}:text")
        out["planned"] += 1
    return out


async def repair_once() -> None:
    """Start-up: plan the missed first texts once (marked in ai_system_status)."""
    status = get_db()[STATUS_COLLECTION]
    try:
        claimed = await status.update_one({"_id": REPAIR_ID}, {"$setOnInsert": {"started_at": clock.now()}},
                                          upsert=True)
        if not claimed.upserted_id:
            return  # done before (or another worker is doing it)
        result = await plan_missed_first_texts()
        await status.update_one({"_id": REPAIR_ID}, {"$set": {"done_at": clock.now(), "result": result}})
        logger.info("missed first texts planned: %s", {k: v for k, v in result.items() if k != "leads"})
    except Exception:  # noqa: BLE001 - a repair never stops the worker
        logger.exception("missed first texts repair failed")
