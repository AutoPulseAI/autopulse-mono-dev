import argparse
import asyncio
from collections import Counter

from bson import ObjectId

from upsell_agent import clock
from upsell_agent.agent import cadence, lifecycle
from upsell_agent.config import get_settings
from upsell_agent.integrations.dealer_profile import dealer_profile
from upsell_agent.integrations.mongodb import (
    AI_LEAD_STATE_COLLECTION,
    PLATFORM_LEADS_COLLECTION,
    SCHEDULED_FOLLOWUPS_COLLECTION,
    close_mongo,
    dealer_scoped_db,
    get_db,
    init_mongo,
)
from upsell_agent.scheduler import daily_call_tasks
from upsell_agent.scheduler.followups import replied_since

CLOSED = ("closed", "delivered", "dnd", "opted out")


def _oid(value):
    return ObjectId(str(value)) if ObjectId.is_valid(str(value)) else value


async def _run(dealer: str, apply: bool) -> int:
    await init_mongo(get_settings())
    try:
        db = dealer_scoped_db(dealer)
        profile = await dealer_profile(dealer)
        now = clock.now()
        states = await get_db()[AI_LEAD_STATE_COLLECTION].find({"dealer_id": dealer}).to_list(None)
        reasons: Counter = Counter()
        owners: Counter = Counter()
        samples: dict[str, list[str]] = {}
        no_stage_keys: Counter = Counter()

        def note(reason: str, text: str) -> None:
            reasons[reason] += 1
            samples.setdefault(reason, [])
            if len(samples[reason]) < 5:
                samples[reason].append(text)

        for state in states:
            lead_id = state["lead_id"]
            lead = await get_db()[PLATFORM_LEADS_COLLECTION].find_one({"_id": _oid(lead_id)})
            if not lead or lead.get("merged_into") or str(lead.get("department") or "") in ("service", "parts"):
                continue
            if any(word in str(lead.get("fe_lead_status") or "").lower() for word in CLOSED):
                continue
            label = f"{lead.get('name') or 'no name'} ({lead_id})"
            stage = state.get("stage")
            if not stage:
                no_stage_keys.update(k for k in state if k not in ("_id", "lead_id", "dealer_id"))
                note("no AI stage on this lead", label)
                continue
            if not lifecycle.kind_allowed(daily_call_tasks.KIND, stage):
                continue
            started = daily_call_tasks._aware(cadence.CadenceState.load(state).started_at)
            if started is None:
                note("cadence never started", label)
                continue
            if await db.collection(SCHEDULED_FOLLOWUPS_COLLECTION).find_one(
                    {"lead_id": lead_id, "kind": daily_call_tasks.KIND, "status": {"$in": ["pending", "claimed"]}}):
                continue
            since = max([d for d in (state.get("cadence", {}).get("started_at"), state.get("resumed_at")) if d],
                        key=lambda d: d.replace(tzinfo=None), default=None)
            if await replied_since(db, lead_id, since):
                note("customer replied: no scheduled calls (by design)", label)
                continue
            if not lead.get("phone"):
                note("no phone", label)
                continue
            used = {d.get("slot_key") for d in await db.collection(SCHEDULED_FOLLOWUPS_COLLECTION).find(
                {"lead_id": lead_id, "kind": daily_call_tasks.KIND}, projection={"slot_key": 1}).to_list(None)}
            nxt = next((s for s in daily_call_tasks.planned_slots(profile, state, started)
                        if s.end > now and s.key not in used), None)
            if nxt is None:
                note("cadence call days finished", label)
                continue
            customer_id = str(lead.get("customer_id") or state.get("customer_id") or "")
            if apply:
                out = await daily_call_tasks.plan(db, lead_id=lead_id, customer_id=customer_id, lead_state=state)
                if not out.get("created"):
                    note(f"not planned: {out.get('reason')}", label)
                    continue
            owners[str(lead.get("assigned_to") or "nobody")] += 1
            note(f"call task {'planned' if apply else 'would be planned'}", f"{label} Day {nxt.day} on {nxt.start.strftime('%b %d')}")
        names = {str(u["_id"]): u.get("name") for u in await get_db()["users"].find(
            {"_id": {"$in": [_oid(k) for k in owners if k != "nobody"]}}, projection={"name": 1}).to_list(None)}
        print(f"{'APPLY' if apply else 'DRY RUN'} dealer {dealer}")
        for reason, n in reasons.most_common():
            print(f"{n:5d}  {reason}")
            for text in samples.get(reason, []):
                print(f"         {text}")
        if owners:
            print("call tasks by owner: " + ", ".join(f"{names.get(k, k)} {n}" for k, n in owners.most_common()))
        if no_stage_keys:
            print("fields on the leads with no AI stage: " + ", ".join(f"{k} {n}" for k, n in no_stage_keys.most_common(12)))
        return 0
    finally:
        await close_mongo()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dealer", required=True)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    raise SystemExit(asyncio.run(_run(args.dealer, args.apply)))


if __name__ == "__main__":
    main()
