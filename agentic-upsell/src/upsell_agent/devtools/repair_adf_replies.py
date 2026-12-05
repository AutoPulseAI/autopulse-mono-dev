import argparse
import asyncio
from datetime import timedelta

from bson import ObjectId

from upsell_agent import clock
from upsell_agent.agent import lifecycle
from upsell_agent.config import get_settings
from upsell_agent.integrations.mongodb import (
    AI_LEAD_STATE_COLLECTION,
    AI_MESSAGES_COLLECTION,
    PLATFORM_LEADS_COLLECTION,
    close_mongo,
    dealer_scoped_db,
    get_db,
    init_mongo,
)

AI_SET = {"Contacted - No Next Action", "Contacted - Specific Follow-up"}


def _oid(value):
    return ObjectId(str(value)) if ObjectId.is_valid(str(value)) else value


async def _run(dealer: str | None, apply: bool, days: int) -> int:
    await init_mongo(get_settings())
    try:
        since = clock.now() - timedelta(days=days)
        query = {"stage": {"$regex": "^contact_made"},
                 "stage_history": {"$elemMatch": {"at": {"$gte": since}, "reason": {"$regex": "customer replied", "$options": "i"}}},
                 **({"dealer_id": dealer} if dealer else {})}
        rows = await get_db()[AI_LEAD_STATE_COLLECTION].find(query).to_list(None)
        found = fixed = kept = 0
        for row in rows:
            db = dealer_scoped_db(row["dealer_id"])
            inbound = await db.collection(AI_MESSAGES_COLLECTION).find(
                {"lead_id": row["lead_id"], "direction": "inbound"}, projection={"text": 1}).to_list(None)
            if not inbound or not all(lifecycle.is_lead_document(m.get("text")) for m in inbound):
                continue
            found += 1
            lead = await db.collection(PLATFORM_LEADS_COLLECTION).find_one({"_id": _oid(row["lead_id"])})
            status = (lead or {}).get("fe_lead_status") or (lead or {}).get("status")
            line = f"{(lead or {}).get('name') or row['lead_id']} | lead {row['lead_id']} | dealer {row['dealer_id']} | CRM {status} | AI {row.get('status')}"
            if status not in AI_SET or (lead or {}).get("status_source") not in (None, "ai"):
                kept += 1
                print(f"KEEP (staff changed it)  {line}")
                continue
            if not apply:
                print(f"WOULD FIX  {line}")
                continue
            moved = await lifecycle.apply(db, row["lead_id"], [lifecycle.Event(
                "staff_not_contacted", source="adf_reply_fix",
                reason="Corrected: a website lead file was read as the customer's reply; the customer has not replied")],
                lead=lead)
            touch = None
            if (await db.collection(AI_LEAD_STATE_COLLECTION).find_one({"lead_id": row["lead_id"]}) or {}).get("status") == "active":
                from upsell_agent.agent.customer_key import lead_customer_id
                from upsell_agent.scheduler.followups import plan_cadence_touch
                customer_id = lead_customer_id(lead, row["dealer_id"]) if lead else None
                if customer_id:
                    touch = await plan_cadence_touch(db, lead_id=row["lead_id"], customer_id=customer_id,
                                                     channel=((lead or {}).get("data") or {}).get("channel") or "sms",
                                                     turn_id=f"adf-reply-fix-{row['lead_id']}", lead=lead,
                                                     first_contact_done=True)
            fixed += 1
            print(f"FIXED  {line} -> {(moved or {}).get('stage')} | next: {(touch or {}).get('reason', 'AI paused: no follow-up planned')}")
        print(f"{found} lead(s) marked contacted by a lead file; {'fixed ' + str(fixed) if apply else 'would fix ' + str(found - kept)}; kept {kept}")
        return 0
    finally:
        await close_mongo()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dealer")
    parser.add_argument("--days", type=int, default=30)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    raise SystemExit(asyncio.run(_run(args.dealer, args.apply, args.days)))


if __name__ == "__main__":
    main()
