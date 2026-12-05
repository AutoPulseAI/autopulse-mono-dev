"""Staff call tasks for the platform (MASTER_PLAN_3 C2; agent/call_tasks.py).

  GET  /v1/call-tasks?dealer_id=...&status=open    the tasks staff should call (newest first)
  POST /v1/call-tasks/{id}/complete                staff called: {dealer_id, outcome, note?, by?, lead_outcome?,
                                                   follow_up?, opt_out_scope?} - the lead outcome reaches the AI
                                                   (agent/call_outcomes.py, PLAN_4 stream H)
  POST /v1/call-tasks/{id}/dismiss                 staff will not call: {dealer_id, note?, by?}
  POST /v1/call-tasks/{id}/reopen                  undo a dismiss: {dealer_id, by?} - 409 if not dismissed or the
                                                   lead has another open task

Shared-secret auth like the other /v1 routes. The platform's own screen for these (a task list with
click-to-call) is a platform change this service does not make; until then the same data shows in the
Debug UI and as the lead's staff notice.
"""

from datetime import UTC, datetime
from typing import Any, Literal

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from upsell_agent.agent import call_outcomes, call_tasks
from upsell_agent.api.auth import require_internal_auth
from upsell_agent.compliance.call_check import call_window, can_call
from upsell_agent.integrations.mongodb import AI_CALL_TASKS_COLLECTION, dealer_scoped_db

router = APIRouter(prefix="/v1/call-tasks", tags=["call-tasks"], dependencies=[Depends(require_internal_auth)])


def _iso(value: Any) -> Any:
    if not isinstance(value, datetime):
        return value
    return (value if value.tzinfo else value.replace(tzinfo=UTC)).isoformat()


def view(task: dict[str, Any]) -> dict[str, Any]:
    out = {k: v for k, v in task.items() if k != "_id"}
    out["id"] = str(task["_id"])
    return {k: _iso(v) for k, v in out.items()}


class Resolution(BaseModel):
    dealer_id: str
    outcome: Literal["connected", "no_answer", "voicemail", "wrong_number", "other"] | None = None
    note: str | None = None
    by: str | None = None
    by_id: str | None = None
    # PLAN_4 stream H: what the call means for the lead (agent/call_outcomes.py).
    lead_outcome: call_outcomes.LeadOutcome | None = None
    follow_up: call_outcomes.FollowUp | None = None
    opt_out_scope: Literal["all", "voice"] = "all"


@router.get("")
async def list_tasks(dealer_id: str = Query(...), status: str | None = Query("open"),
                     lead_id: str | None = None) -> list[dict[str, Any]]:
    flt: dict[str, Any] = {**({"status": status} if status else {}), **({"lead_id": lead_id} if lead_id else {})}
    rows = await dealer_scoped_db(dealer_id).collection(AI_CALL_TASKS_COLLECTION).find(flt).sort(
        "opened_at", -1).to_list(200)
    out = []
    for row in rows:
        if row.get("status") == call_tasks.OPEN:
            # PLAN_4 stream X1 item 7: re-checked now, as staff are about to dial (not only when it opened).
            row = {**row, "call_window": await call_window(dealer_id=dealer_id, customer_id=row.get("customer_id"),
                                                           lead_id=row["lead_id"])}
        out.append(view(row))
    return out


@router.get("/{task_id}/check")
async def check_before_dialling(task_id: str, dealer_id: str = Query(...)) -> dict[str, Any]:
    """PLAN_4 stream X1 item 7: the call check at the moment of dialling (logged), with "do not call before /
    after". The platform's click-to-call asks this first."""
    if not ObjectId.is_valid(task_id):
        raise HTTPException(status_code=404, detail="no call task with that id")
    db = dealer_scoped_db(dealer_id)
    task = await db.collection(AI_CALL_TASKS_COLLECTION).find_one({"_id": ObjectId(task_id)})
    if task is None:
        raise HTTPException(status_code=404, detail="no call task with that id")
    decision = await can_call(dealer_id=dealer_id, customer_id=task.get("customer_id"), lead_id=task["lead_id"],
                              request_id=f"dial:{task_id}")
    window = await call_window(dealer_id=dealer_id, customer_id=task.get("customer_id"), lead_id=task["lead_id"])
    return {k: _iso(v) for k, v in {**window, "log_id": decision.log_id}.items()}


def default_lead_outcome(outcome: str | None, lead_outcome: str | None) -> str | None:
    if lead_outcome:
        return lead_outcome
    return {"connected": "contact_no_action", "wrong_number": "wrong_number"}.get(outcome or "", "no_contact")


async def _close_other_open(db: Any, lead_id: str, keep_id: Any, *, outcome: str | None, by: str | None) -> int:
    from upsell_agent import clock
    result = await db.collection(AI_CALL_TASKS_COLLECTION).update_many(
        {"lead_id": lead_id, "status": call_tasks.OPEN, "_id": {"$ne": keep_id}},
        {"$set": {"status": call_tasks.COMPLETED, "outcome": outcome, "closed_reason": "the customer was called",
                  "closed_by": by, "closed_at": clock.now()}})
    return result.modified_count


async def _resolve(task_id: str, body: Resolution, status: str) -> dict[str, Any]:
    db = dealer_scoped_db(body.dealer_id)
    task = await call_tasks.resolve(db, task_id, status=status, outcome=body.outcome, note=body.note, by=body.by)
    if task is None:
        raise HTTPException(status_code=404, detail="no call task with that id")
    out = view(task)
    lead_outcome = default_lead_outcome(body.outcome, body.lead_outcome) if status == call_tasks.COMPLETED else None
    if status == call_tasks.COMPLETED:
        from upsell_agent.api.staff_view import handle_open_notices
        out["notices_handled"] = await handle_open_notices(db, task["lead_id"], body.by)
        out["other_tasks_closed"] = await _close_other_open(db, task["lead_id"], task["_id"], outcome=body.outcome,
                                                            by=body.by)
    if lead_outcome and not task.get("lead_outcome"):
        applied = await call_outcomes.apply(db, task, lead_outcome, follow_up=body.follow_up,
                                            opt_out_scope=body.opt_out_scope, by=body.by, by_id=body.by_id)
        await db.collection(AI_CALL_TASKS_COLLECTION).update_one(
            {"_id": task["_id"]}, {"$set": {"lead_outcome": lead_outcome}})
        out["lead_outcome"] = lead_outcome
        out["applied"] = _plain(applied)
    return out


class LoggedCall(Resolution):
    lead_id: str
    phone: str | None = None


@router.post("/log-call")
async def log_call(body: LoggedCall) -> dict[str, Any]:
    db = dealer_scoped_db(body.dealer_id)
    open_task = await db.collection(AI_CALL_TASKS_COLLECTION).find_one(
        {"lead_id": body.lead_id, "status": call_tasks.OPEN}, sort=[("opened_at", 1)])
    if open_task is not None:
        return {"task": True, **await _resolve(str(open_task["_id"]), body, call_tasks.COMPLETED)}
    from upsell_agent import clock
    state = await db.collection("ai_lead_state").find_one({"lead_id": body.lead_id}) or {}
    pseudo = {"_id": f"logged-{int(clock.now().timestamp())}", "lead_id": body.lead_id,
              "customer_id": state.get("customer_id"), "phone": body.phone}
    lead_outcome = default_lead_outcome(body.outcome, body.lead_outcome)
    from upsell_agent.api.staff_view import handle_open_notices
    await handle_open_notices(db, body.lead_id, body.by)
    applied = await call_outcomes.apply(db, pseudo, lead_outcome, follow_up=body.follow_up,
                                        opt_out_scope=body.opt_out_scope, by=body.by, by_id=body.by_id)
    return {"task": False, "lead_outcome": lead_outcome, "applied": _plain(applied)}


def _plain(value: Any) -> Any:
    """JSON-safe copy of what call_outcomes.apply returned (datetimes as ISO, ObjectIds as str)."""
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_plain(v) for v in value]
    if isinstance(value, datetime):
        return _iso(value)
    return value if isinstance(value, (str, int, float, bool, type(None))) else str(value)


@router.post("/{task_id}/complete")
async def complete(task_id: str, body: Resolution) -> dict[str, Any]:
    return await _resolve(task_id, body, call_tasks.COMPLETED)


@router.post("/{task_id}/dismiss")
async def dismiss(task_id: str, body: Resolution) -> dict[str, Any]:
    return await _resolve(task_id, body, call_tasks.DISMISSED)


class Reopen(BaseModel):
    dealer_id: str
    by: str | None = None


@router.post("/{task_id}/reopen")
async def reopen(task_id: str, body: Reopen) -> dict[str, Any]:
    """Undo a dismiss: the task is open again (agent/call_tasks.py reopen)."""
    task, why = await call_tasks.reopen(dealer_scoped_db(body.dealer_id), task_id, by=body.by)
    if task is None:
        raise HTTPException(status_code=404, detail=why or "no call task with that id")
    if why:
        raise HTTPException(status_code=409, detail=why)
    return view(task)
