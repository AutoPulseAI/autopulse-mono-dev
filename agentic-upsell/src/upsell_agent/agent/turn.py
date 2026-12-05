"""Runs one turn end to end: graph → send → schedule → lead status → turn log.

The graph decides and drafts; this module owns everything with a side effect
on the customer (architecture §7 "The pipeline never sends"). Send is real
(channels/sender.py); Schedule saves the 24h channel switch
(scheduler/followups.py). Both are traced like every other step so the Debug
UI shows the full path.

Limits (architecture §7): the whole turn gets 8s for a new lead's first reply
and 20s otherwise. Running out of time sends the template - never nothing.

After-hours (MASTER_PLAN_3 B1, agent/after_hours.py): once the reply is out,
the choice Decide worked out is saved on the conversation state, and the
morning message (`resume_at_opening`) is scheduled or cancelled. The morning
message is itself a turn (trigger `resume_at_opening`, not a reply to the
customer): it also leaves the team a notice with the lead's details.
"""

import asyncio
import logging
import re
from dataclasses import dataclass, field
from datetime import datetime
from functools import lru_cache
from typing import Any
from zoneinfo import ZoneInfo

import httpx

from upsell_agent import ai_studio, clock
from upsell_agent.agent import cadence, customer_hold, human_contact, lead_bucket, lifecycle, provider_health, service_request
from upsell_agent.agent.after_hours import TRIGGER_RESUME
from upsell_agent.agent.context import TurnContext
from upsell_agent.agent.conversation import after_turn, load_conversation
from upsell_agent.agent.graph import build_graph
from upsell_agent.agent.nodes.decide import possible_opt_out
from upsell_agent.agent.nodes.template_reply import mid_conversation, template_draft
from upsell_agent.agent.qualification import LeadType
from upsell_agent.agent.reply_language import in_customer_language
from upsell_agent.agent.state import AgentState
from upsell_agent.agent.summary import UPDATE_SUMMARY_JOB
from upsell_agent.agent.templates import SOLD_VEHICLE_FALLBACK_SUBJECT, SOLD_VEHICLE_FALLBACK_TEXT
from upsell_agent.agent.media import drop_photo_claims
from upsell_agent.agent.vehicle_media import MediaPick, asks_for_photos, photo_for_draft
from upsell_agent.channels import consent
from upsell_agent.channels.fake import FakeChannelDriver
from upsell_agent.channels.sender import Sender, SendOutcome, SendRequest, needs_other_channel
from upsell_agent.compliance.engine import Decision, Purpose, can_contact
from upsell_agent.config import Settings, get_settings
from upsell_agent.integrations.mongodb import (
    AI_LEAD_STATE_COLLECTION,
    AI_TURN_LOG_COLLECTION,
    PLATFORM_CUSTOMERS_COLLECTION,
    PLATFORM_LEADS_COLLECTION,
    DealerScopedDatabase,
    as_object_id,
    dealer_scoped_db,
)
from upsell_agent.integrations.platform_client import PlatformClient, StubPlatformClient
from upsell_agent.learning import touches
from upsell_agent.observability.trace import NullTraceSink, TraceSink, TurnTracer
from upsell_agent.observability.tracing import turn_trace
from upsell_agent.scheduler.followups import (
    TRIGGER_CADENCE_TOUCH,
    TRIGGER_NEXT_ACTION,
    TRIGGER_VISIT_FOLLOWUP,
    cancel_cadence_touch,
    cancel_resume,
    cancel_visit_followup,
    plan_appointment_timers,
    plan_cadence_touch,
    plan_call_task,
    plan_followup,
    plan_handoff_check,
    plan_next_action,
    plan_resume,
    plan_visit_followup,
)
from upsell_agent.slots.requirements import lead_type_for
from upsell_agent.tools.inventory_tool import find_sold, get_inventory_source
from upsell_agent.worker.queue import Enqueue

logger = logging.getLogger(__name__)

# Kept for existing imports (events/handlers.py, devtools).
LEADS_COLLECTION = PLATFORM_LEADS_COLLECTION


def _default_sender() -> Sender:
    return Sender(FakeChannelDriver(), StubPlatformClient(), retry_base_s=0)


@dataclass
class TurnDeps:
    sink: TraceSink = field(default_factory=NullTraceSink)
    store_prompts: bool = False
    sender: Sender = field(default_factory=_default_sender)
    platform: PlatformClient = field(default_factory=StubPlatformClient)
    settings: Settings | None = None
    # Queues follow-up work after a turn (the rolling summary). None: not queued.
    enqueue: Enqueue | None = None

    @property
    def config(self) -> Settings:
        return self.settings or get_settings()


@lru_cache
def _graph():
    return build_graph()


def lead_type_from_lead(lead: dict | None) -> LeadType:
    """Kept for existing callers; the mapping lives in slots/requirements.py."""
    return lead_type_for(lead)


async def find_lead(db: DealerScopedDatabase, lead_id: str | None) -> dict | None:
    if not lead_id:
        return None
    return await db.collection(PLATFORM_LEADS_COLLECTION).find_one({"_id": as_object_id(lead_id)})


async def find_customer(db: DealerScopedDatabase, customer_id: str | None) -> dict | None:
    if not customer_id:
        return None
    return await db.collection(PLATFORM_CUSTOMERS_COLLECTION).find_one({"_id": as_object_id(customer_id)})


async def _in_customer_language(tracer: TurnTracer, decision: dict[str, Any], text: str | None, subject: str | None,
                                settings: Settings) -> tuple[str | None, str | None]:
    """Client, 20 Oct 2026 (Bibi): whatever wrote the reply, it goes out in the customer's language
    (agent/reply_language.py)."""
    language = decision.get("reply_language")
    text, note = await in_customer_language(text, language, settings.model_extract)
    subject, subject_note = await in_customer_language(subject, language, settings.model_extract)
    if note or subject_note:
        tracer.log.setdefault("translations", []).extend(n for n in (note, subject_note) if n)
    return text, subject


async def run_turn(
    *,
    dealer_id: str,
    customer_id: str,
    lead_id: str | None,
    trigger: str,
    channel: str,
    inbound_text: str,
    shadow: bool,
    deps: TurnDeps,
    event_received_at: datetime | None = None,
    source_message_id: str | None = None,
    turn_id: str | None = None,
    batch: list[dict[str, Any]] | None = None,
    is_reply: bool = True,
    purpose: Purpose | None = None,
) -> dict[str, Any]:
    """`is_reply`: False for a message the system starts (the after-hours
    morning message), which the send check treats as outbound.

    `purpose`: the send check's class for this turn's message; by default
    `reply` (is_reply) or `marketing`. The first message on a new lead is
    `lead_response` (PLAN_4 stream X1 item 1), never a reply.

    `turn_id`: the handlers derive it from what triggered the turn, so a
    re-run of the same job (a retry, or the queue re-delivering it) reuses the
    send's idempotency key and can never message the customer twice.

    `batch`: the stored customer messages this turn answers ({id, channel,
    text, at}), listed in the trace and in the context pack one by one."""
    await ai_studio.refresh()  # the settings published in AI Studio (upsell_agent/ai_studio.py)
    if not shadow and await provider_health.is_down():
        # Betsy, 23 Oct 2026: "AI off if no credits" - nothing starts, the worker holds this event.
        raise provider_health.ProviderDown("the AI is off: its model provider isn't answering")
    settings = deps.config
    purpose = purpose or ("reply" if is_reply else "marketing")
    if purpose != "reply":
        is_reply = False
    db = dealer_scoped_db(dealer_id)
    tracer = TurnTracer(
        sink=deps.sink, dealer_id=dealer_id, lead_id=lead_id, customer_id=customer_id,
        trigger=trigger, channel=channel, store_prompts=deps.store_prompts, turn_id=turn_id,
    )
    batch = batch or []
    await tracer.start({"text": inbound_text, "channel": channel, "shadow": shadow,
                        **({"batch": batch} if batch else {})})

    lead = await find_lead(db, lead_id)
    customer = await find_customer(db, customer_id)
    lead_state = await db.collection(AI_LEAD_STATE_COLLECTION).find_one({"lead_id": lead_id}) if lead_id else None
    # MASTER_PLAN_4 A1: the lead's sales bucket (blueprint §2) - set on its first turn, moved by a clear change
    # of intent in a reply, or picked by the demo keyword (which then isn't answered as a question).
    lead_state, inbound_text = await lead_bucket.apply_to_turn(
        db, lead_id=lead_id, customer_id=customer_id, lead=lead, lead_state=lead_state, trigger=trigger,
        inbound_text=inbound_text, demo_keywords=settings.demo_bucket_keywords, source_message_id=source_message_id)
    ctx = TurnContext(
        db=db, platform=deps.platform, settings=settings, tracer=tracer, lead=lead, customer=customer,
        lead_state=lead_state, source_message_id=source_message_id or f"lead:{lead_id}",
    )
    if lead_id and not is_reply and channel == "email" and trigger not in ("lead_created", TRIGGER_CADENCE_TOUCH):
        # The user, 28 Oct 2026: "when we have a customer's phone number we prioritise SMS, always - email is the last
        # option". A message the AI starts itself (a check-back, a visit follow-up, picking the lead back up) planned
        # on email goes by text when the customer has a phone and a text is allowed now. (Cadence and AI Studio
        # touches pick their channel before this, honouring a step set to email only.)
        sms_check = await can_contact(dealer_id=dealer_id, customer_id=customer_id, lead_id=lead_id, channel="sms",
                                      purpose=purpose, is_reply=False, lead=lead, customer=customer, record=False)
        if sms_check.outcome == "ALLOW":
            channel = "sms"
            tracer.log["channel_switched_to_sms"] = "a phone number and a text allowed now: text before email"
    if lead_id:
        # The reply's send check before drafting (not logged: the Sender logs
        # the real one), so a night-time reply in an outbound conversation is
        # written to ask nothing (architecture §15 decision 29).
        precheck = await can_contact(dealer_id=dealer_id, customer_id=customer_id, lead_id=lead_id, channel=channel,
                                     purpose=purpose, is_reply=is_reply, lead=lead,
                                     customer=customer,
                                     record=False)
        ctx.compliance = precheck.as_dict()
        await _save_origin(db, lead_id, precheck)
    state = AgentState(
        dealer_id=dealer_id, customer_id=customer_id, lead_id=lead_id, trigger=trigger,
        channel=channel, turn_id=tracer.turn_id, inbound_text=inbound_text, shadow=shadow,
        new_message_ids=[str(m["id"]) for m in batch],
        first_reply_via_template=(trigger == "lead_created" and settings.first_reply_mode == "template"),
        customer_name=await _customer_name(db, customer_id, lead_id, customer, lead),
    )
    deadline = (settings.first_reply_deadline_s if trigger == "lead_created"
                else settings.reply_deadline_s if trigger == "inbound_message" else settings.scheduled_deadline_s)

    async with turn_trace(tracer.turn_id, dealer_id=dealer_id, lead_id=lead_id, trigger=trigger) as trace_id:
        tracer.log["langfuse_trace_id"] = trace_id
        try:
            async with asyncio.timeout(deadline):
                result = await _graph().ainvoke(state, config={"configurable": {"ctx": ctx}})
        except TimeoutError:
            result = await _deadline_fallback(tracer, state, deadline)
        except httpx.HTTPError as exc:
            # Live, 23 Oct 2026: a customer picking "11am" got nothing - booking it, the CRM didn't answer in time
            # (ReadTimeout) and the turn failed three times. A slow or unreachable CRM is never silence: the safe
            # reply goes out (the booking, if the CRM made it, is picked up by the next turn).
            logger.warning("turn %s: CRM call failed (%r) - safe reply instead", tracer.turn_id, exc)
            result = await _deadline_fallback(tracer, state, deadline,
                                              reason=f"a call to the CRM failed ({type(exc).__name__})")
        except Exception as exc:
            log = await tracer.finish("error", {"error": repr(exc)})
            await db.collection(AI_TURN_LOG_COLLECTION).insert_one(log)
            raise

        failure = " ".join(str(x) for x in [result.get("fallback_reason"),
                                             *((result.get("guard_result") or {}).get("violations") or [])] if x)
        if not shadow and provider_health.is_provider_failure(failure):
            # Betsy, 23 Oct 2026: "No message is better than a garbage message" - the provider can't serve the AI
            # (no credit, a bad key): nothing is sent, not even the safe template; the AI switches off and AutoPulse
            # is emailed; the worker holds this event and replays it when the provider answers again.
            await provider_health.mark_down(failure, platform=deps.platform)
            log = await tracer.finish("held_ai_off", {"reason": failure[:500]})
            await db.collection(AI_TURN_LOG_COLLECTION).insert_one(log)
            raise provider_health.ProviderDown(failure[:300])
        draft = result.get("draft") or {}
        decision = result.get("decision") or {}
        action = decision.get("action")
        reply = draft.get("sms_text") if channel == "sms" else draft.get("email_body")
        sent: SendOutcome | None = None
        also_sent: SendOutcome | None = None

        if action == "stop" or not draft:
            await tracer.skipped("send", "Customer opted out: nothing is sent." if action == "stop" else "No draft.")
            await tracer.skipped("schedule", "Nothing was sent.")
        elif not lead_id:
            await tracer.skipped("send", "No lead to reply on.")
            await tracer.skipped("schedule", "No lead.")
        else:
            subject = None if channel == "sms" else draft.get("email_subject")
            reply, subject, freshness = await _fresh_send_text(ctx, dealer_id, draft, channel, reply, subject)
            reply, subject = await _in_customer_language(tracer, decision, reply, subject, settings)
            # MASTER_PLAN_4 F3: the named vehicle's own photo, checked, never a link in its place.
            photo = await _photo(ctx, draft, channel, decision, stock_free=bool(freshness and freshness["sold"]),
                                 customer_text=inbound_text,
                                 inventory=(result.get("context_pack") or {}).get("inventory"))
            reply = await _without_photo_claims(tracer, ctx, reply, photo, inbound_text, lead_id, customer_id)
            reply = without_ask_for_assistant(reply)
            if decision.get("touch1") and not re.search(r"\bmiles\b", str((decision.get("touch1") or {}).get(
                    "lead_answers") or "")):
                reply = without_mileage(reply)
            reply = await _short_links(tracer, db, reply, lead_id, settings)
            request = SendRequest(
                dealer_id=dealer_id, lead_id=lead_id, customer_id=customer_id, turn_id=tracer.turn_id,
                channel=channel, text=reply or "", subject=subject,
                shadow=shadow, event_received_at=event_received_at, is_reply=is_reply,
                purpose=purpose,  # decision 136; PLAN_4 stream X1 item 1
                media_urls=photo.urls,
                # PLAN_4 stream X1 item 8: which template, for the audit row (None: the AI wrote it).
                template_id=f"template:{trigger}" if result.get("used_template") else None,
                # The customer messages this reply answers (the last check before sending, channels/presend.py).
                answers_message_ids=list(state.new_message_ids),
            )
            async with tracer.node("send", {"channel": channel, "idempotency_key": request.idempotency_key,
                                            "text": request.text, "subject": request.subject,
                                            "media_urls": request.media_urls}) as span:
                sent = await deps.sender.send(request)
                span.output = {**sent.as_dict(), "freshness_recheck": freshness, "photo": photo.as_dict()}
                span.reasoning = [*photo.reasons, *sent.reasoning]
                if freshness and freshness["sold"]:
                    span.reasoning.insert(0, f"Re-checked stock right before sending: {', '.join(freshness['sold'])} "
                                             "sold in the meantime, so the stock-free version was sent instead.")
                span.metrics = {"attempts": sent.attempts, "event_to_send_ms": sent.latency_ms}
                span.edge_label = sent.status
            # One channel per message (channels/sender.py ONE_CHANNEL_ONLY): the other only when this one couldn't go.
            also_sent = await _send_other_channel(
                tracer, deps, draft=draft, trigger=trigger, dealer_id=dealer_id, lead_id=lead_id,
                customer_id=customer_id, channel=channel, shadow=shadow, event_received_at=event_received_at,
                ctx=ctx, decision=decision) if needs_other_channel(sent) else None
            async with tracer.node("schedule", {"sent_status": sent.status, "channel": channel}) as span:
                planned = await _plan_next_contact(
                    db, sent=sent, draft=draft, lead=lead, customer=customer, lead_id=lead_id,
                    customer_id=customer_id, turn_id=tracer.turn_id, channel=channel, action=action,
                    lead_state=lead_state, shadow=shadow, trigger=trigger,
                    hold_cadence=_hold_cadence(decision))
                span.output = planned
                if planned.get("cadence"):
                    span.reasoning = [planned["reason"]]
                    span.edge_label = (f"touch {(planned.get('plan') or {}).get('touch_number')}"
                                       if planned["created"] else "no next touch")
                elif planned["created"]:
                    when = "now (the send failed)" if planned["due_now"] else "in 24h if there's no reply"
                    if planned["held_to_contact_window"]:
                        when = (f"at {_dealer_time(planned['due_at'], planned['timezone'])} "
                                f"(held by the send check: {planned['held_reason']})")
                    span.reasoning = [f"Same message goes to {planned['to_channel']} ({planned['to']}) {when}."]
                    if planned["superseded"]:
                        span.reasoning.append("Replaced this lead's older pending follow-up.")
                    span.edge_label = f"→ {planned['to_channel']} {'now' if planned['due_now'] else 'later'}"
                else:
                    span.reasoning = [f"No follow-up: {planned['reason']}."]
                if _hands_off(result) and not shadow:
                    check = await plan_handoff_check(
                        db, lead_id=lead_id, customer_id=customer_id, channel=channel, handoff_id=tracer.turn_id,
                        handoff_reason=_handoff_reason(result))
                    span.output = {**planned, "handoff_check": check}
                    span.reasoning.append(
                        f"Staff check at {_dealer_time(check['due_at'], check['timezone'])}: "
                        f"{check['business_minutes']} business minutes ({check['timezone']}"
                        + ("" if check["hours_from_record"] else ", default hours") + "). If nobody has taken "
                        "the lead over by then, the customer gets one more holding reply and staff get an alert.")
                    span.edge_label = "staff check"
                    # PLAN_4 stream H: the customer chose a call or a text from a person - staff get the call
                    # task (now, or at the next calling time) or the "wants a text" notice.
                    person = await human_contact.act_after_send(
                        db, decision, lead_id=lead_id, customer_id=customer_id,
                        customer_name=(customer or {}).get("name") or (lead or {}).get("name"),
                        turn_id=tracer.turn_id)
                    if person:
                        span.output = {**(span.output or {}), "human_contact": person}
                        span.reasoning.append(f"Speak to a person ({person['mode']}): {person['reason']}.")
                after_hours = await _after_hours_followup(db, decision, sent, lead_id=lead_id, lead=lead,
                                                          customer=customer, customer_id=customer_id,
                                                          channel=channel, turn_id=tracer.turn_id, shadow=shadow)
                if after_hours:
                    span.output = {**(span.output or {}), "after_hours": after_hours}
                    span.reasoning.append(after_hours["reason"])
                    if after_hours.get("created"):
                        span.edge_label = "morning message"
                visit_followup = await _visit_followup_schedule(
                    db, decision, sent, lead_id=lead_id, lead=lead, customer=customer, customer_id=customer_id,
                    channel=channel, turn_id=tracer.turn_id, shadow=shadow)
                if visit_followup:
                    span.output = {**(span.output or {}), "visit_followup": visit_followup}
                    if visit_followup.get("reason"):
                        span.reasoning.append(visit_followup["reason"])
                    if visit_followup.get("created"):
                        span.edge_label = "visit follow-up"

        await _update_lead_state(db, lead_id, trigger, sent, result, lead_state=lead_state, channel=channel,
                                 shadow=shadow, turn_id=tracer.turn_id)
        # PLAN_4 stream L: new/used (current and original, agent/lead_bucket.py), then the touch this turn sent,
        # if it was one (learning/touches.py: the first reply, a cadence touch, a dated step...).
        lead_state = await lead_bucket.track_vehicle_type(db, lead_id=lead_id, lead=lead, lead_state=lead_state,
                                                          profile=result.get("profile"))
        if (kind := touches.touch_kind(trigger)) and not shadow:
            await touches.record_touch(
                db, touch_id=tracer.turn_id, lead_id=lead_id, customer_id=customer_id, kind=kind,
                outcomes=[sent, also_sent], lead=lead, lead_state=lead_state,
                touch=(lead_state or {}).get("pending_touch") if trigger == TRIGGER_CADENCE_TOUCH else None,
                theme_label="Touch 1" if kind == touches.KIND_FIRST_REPLY else None)
        stage_change = await _lifecycle_after_turn(db, lead_id, trigger, sent, result, inbound_text=inbound_text,
                                                   lead=lead, customer=customer, customer_id=customer_id,
                                                   channel=channel, turn_id=tracer.turn_id, shadow=shadow,
                                                   hold_cadence=_hold_cadence(decision))
        if not shadow and trigger == "inbound_message" and lead_id:
            # Salvatore Giangrande, 27 Oct 2026: "No longer interested", then an AI Studio touch 16 minutes later. What
            # the customer just said holds the AI's own timed messages (agent/customer_hold.py); a new message from
            # them replaces it.
            hold = customer_hold.hold_for(result.get("extraction"), inbound_text)
            await db.collection(AI_LEAD_STATE_COLLECTION).update_one(
                {"lead_id": lead_id}, {"$set": {"customer_hold": hold}} if hold else {"$unset": {"customer_hold": ""}})
        if not shadow and trigger in ("inbound_message", "resume_at_opening", "lead_created"):
            # Rocco, 26 Oct 2026: his name correction came in messages whose replies were (rightly) stopped as
            # superseded, and the name was lost with them. What the customer tells us is saved whether or not this
            # turn's reply went out.
            await _save_name(deps, dealer_id, lead_id, lead, result, inbound_text=inbound_text)
            await _save_contact(deps, dealer_id, lead_id, lead, inbound_text)
        if trigger == TRIGGER_RESUME and sent is not None and sent.status in ("sent", "duplicate") and not shadow:
            await _notify_team_at_opening(db, lead_id, result)
        if sent is not None and sent.status in ("sent", "duplicate") and not shadow:
            await _notify_team_of_booking(db, lead_id, decision)
            # MASTER_PLAN_4 F2: a service visit is requested, not booked - the team gets the request and notes.
            await service_request.notify_team(db, deps.platform, dealer_id=dealer_id, lead_id=lead_id,
                                              customer_id=customer_id, decision=decision, turn_id=tracer.turn_id)
            await _note_not_interested(db, deps.platform, lead_id, customer_id, decision, tracer.turn_id)  # stream R
            await _notify_team_of_promises(db, lead_id, result)
            await _escalate_cannot_supply(db, lead_id, result)
            await _escalate_needs_manager(db, deps.platform, lead_id, customer_id, inbound_text, tracer.turn_id, result)
            if trigger == "inbound_message":
                await _alert_arriving(db, deps.platform, lead_id, customer_id, inbound_text, tracer.turn_id)
                await _alert_price_offer(db, deps.platform, lead_id, customer_id, inbound_text, tracer.turn_id)
                await _alert_trade_value(db, deps.platform, lead_id, customer_id, inbound_text, tracer.turn_id)
                await _alert_unsure(db, deps.platform, lead_id, customer_id, inbound_text, tracer.turn_id, result)
            if trigger == "lead_created":
                await _escalate_form_request(db, lead_id, inbound_text)
            await _escalate_person_request(db, lead_id, result, customer_name=(customer or {}).get("name")
                                           or (lead or {}).get("name"))
            await _workflow_actions(db, lead_id, customer_id, result, turn_id=tracer.turn_id, lead=lead,
                                    customer=customer)
            await _show_booking(db, lead_id, decision)
            if (expert := decision.get("specialist") or {}).get("name"):
                # The user, 28 Oct 2026: AutoPulse admins see which agent handled the lead (aidmvcs-be-dev aiStage.js).
                await db.collection(AI_LEAD_STATE_COLLECTION).update_one({"lead_id": lead_id}, {"$set": {
                    "specialist": {"id": expert.get("id"), "name": expert["name"], "why": expert.get("why"),
                                   "at": clock.now()}}})
            asked = str(((result.get("draft") or {}).get("sms_text")) or "") + " " + str(
                (result.get("draft") or {}).get("email_body") or "")
            if decision.get("ask_name") and re.search(r"\bname\b", asked, re.IGNORECASE):
                # Only once the message really asked for it.
                await db.collection(AI_LEAD_STATE_COLLECTION).update_one(
                    {"lead_id": lead_id}, {"$set": {"name_asked": clock.now()}, "$inc": {"name_asks": 1}})
            if decision.get("ask_email") and re.search(r"\bemail\b", asked, re.IGNORECASE):
                await db.collection(AI_LEAD_STATE_COLLECTION).update_one(
                    {"lead_id": lead_id}, {"$set": {"email_asked": clock.now()}, "$inc": {"email_asks": 1}})
            if (check := decision.get("manager_check")) and sent is not None and sent.status in ("sent", "duplicate"):
                # D1, 28 Oct 2026 meeting: a condition question goes to a manager (Managerial Review + an alert on
                # Dealer Action Required); the AI keeps the conversation.
                from upsell_agent.agent import crm_status, escalation
                await crm_status.sync_status(db, lead_id, escalation.MANAGERIAL_REVIEW, reason=check["why"],
                                             event_kind="manager_escalation", hold=bool(check.get("hold")))
            if decision.get("ask_phone") and re.search(r"\b(?:number|mobile|phone|text)\b", asked, re.IGNORECASE):
                await db.collection(AI_LEAD_STATE_COLLECTION).update_one(
                    {"lead_id": lead_id}, {"$set": {"phone_asked": clock.now()}, "$inc": {"phone_asks": 1}})
            if "buyers_order" in decision:
                # The buyer's order sequence's next step (agent/buyers_order.py), kept once the reply went out.
                step = decision["buyers_order"]
                await db.collection(AI_LEAD_STATE_COLLECTION).update_one(
                    {"lead_id": lead_id}, {"$set": {"buyers_order": step}} if step.get("step")
                    else {"$unset": {"buyers_order": ""}})
            # Client, 10 Oct 2026: the language the customer writes in carries over to short replies and follow-ups.
            spoken = (result.get("decision") or {}).get("reply_language")
            await db.collection(AI_LEAD_STATE_COLLECTION).update_one(
                {"lead_id": lead_id}, {"$set": {"reply_language": spoken or None}})
        review = await _open_review_if_possible_opt_out(db, lead_id, customer_id, result, inbound_text, channel)
        if not review and trigger == "inbound_message":
            await _resolve_review_if_answered(db, lead_id, customer_id, result, inbound_text, channel)

        if result.get("used_template") and not result.get("used_fallback"):
            outcome = "template_reply"
        elif result.get("used_fallback"):
            outcome = "fallback"
        else:
            outcome = action or "unknown"
        summary_queued = await _queue_summary(deps, result, dealer_id, lead_id, tracer.turn_id)
        if trigger == "inbound_message" and sent and sent.status == "sent" and lead_id and deps.enqueue:
            # The understanding layer, in shadow (agent/understanding.py, 27 Oct 2026): records, changes nothing.
            try:
                from upsell_agent.agent.understanding import UNDERSTAND_JOB
                await deps.enqueue(UNDERSTAND_JOB, key=f"{UNDERSTAND_JOB}:{lead_id}:{tracer.turn_id}",
                                   dealer_id=dealer_id, lead_id=lead_id, turn_id=tracer.turn_id)
            except Exception:
                logger.exception("could not queue the understanding review for lead %s", lead_id)
        calls = ctx.model_calls
        log = await tracer.finish(outcome, {
            "action": action, "reply": reply, "used_fallback": result.get("used_fallback", False),
            "fallback_reason": result.get("fallback_reason"), "flag_human": result.get("flag_human", False),
            "retries": result.get("retry_count", 0),
            "send_status": sent.status if sent else None,
            "event_to_send_ms": sent.latency_ms if sent else None,
            "asked": decision.get("slots", []),
            "required": {"filled": decision.get("required_filled"), "total": decision.get("required_total")},
            "ai_calls": ctx.ai_calls,
            "tokens_in": sum(c.get("tokens_in") or 0 for c in calls),
            # Stream G: the part of tokens_in served from OpenAI's prompt cache (billed at the cached price).
            "tokens_cached": sum(c.get("tokens_cached") or 0 for c in calls),
            "tokens_out": sum(c.get("tokens_out") or 0 for c in calls),
            "cost_usd": round(sum(c.get("cost_usd") or 0 for c in calls), 6),
            "campaign_id": (result.get("campaign") or {}).get("campaign_id"),
            "batched": len(batch),
            "summary_queued": summary_queued,
            "send_check": (sent.compliance or {}).get("outcome") if sent else None,
            "origin": (ctx.compliance or {}).get("origin", {}).get("origin"),
            "review_opened": review,
            "after_hours": (decision.get("after_hours") or {}).get("mode"),
            # MASTER_PLAN_3 C4: the other channel this touch also went out on (Omnichannel PDF p.10).
            "also_sent": {"channel": also_sent.channel, "status": also_sent.status} if also_sent else None,
            "touch": (lead_state or {}).get("pending_touch") if trigger == TRIGGER_CADENCE_TOUCH else None,
            # MASTER_PLAN_3 C3: where the lead now stands, and whether this turn moved it.
            "stage": (stage_change or {}).get("stage"),
            "stage_change": stage_change if (stage_change or {}).get("changed") else None,
            # MASTER_PLAN_3 B4 item 7: for the visit offer / booking rates.
            "visit_offer_attempt": (decision.get("visit_offer") or {}).get("attempt"),
            "booked": bool((decision.get("visit") or {}).get("just_booked")
                           and not (decision.get("visit") or {}).get("moved_this_turn")),
        })
        await db.collection(AI_TURN_LOG_COLLECTION).insert_one(log)
        return log


async def _after_hours_followup(db: DealerScopedDatabase, decision: dict[str, Any], sent: SendOutcome | None, *,
                                lead_id: str, lead: dict | None, customer: dict | None, customer_id: str,
                                channel: str, turn_id: str, shadow: bool) -> dict[str, Any] | None:
    """The after-hours plan's follow-up (MASTER_PLAN_3 B1): after "later" the
    morning message is scheduled; after "now" (or a visit request, or the
    dealer opening) a pending one is cancelled. Only when the reply went out."""
    plan = decision.get("after_hours") or {}
    if shadow or sent is None or sent.status not in ("sent", "failed", "duplicate"):
        return None
    if plan.get("schedule_resume"):
        return await plan_resume(db, lead_id=lead_id, customer_id=customer_id, channel=channel, turn_id=turn_id,
                                 lead=lead, customer=customer)
    if plan.get("cancel_resume"):
        cancelled = await cancel_resume(db, lead_id, reason=plan.get("why") or "the conversation carried on")
        return {"created": False, "cancelled": cancelled,
                "reason": f"Morning message cancelled: {plan.get('why')}" if cancelled
                else "No morning message was pending."}
    return None


#: Turns whose message the client requires on every permitted channel at once (Omnichannel PDF p.10).
#: The staff call task (C2) is a separate timer behind these, so that means text + email together. The dated
#: check-back of Contact Made - Specific Follow-Up is one too (p.10 "Applies Everywhere Follow-Up Occurs").
#: Stream X2: the dated fresh visit offer after a 3rd decline is a follow-up too (p.10 "Applies Everywhere").
OMNICHANNEL_TRIGGERS = frozenset({TRIGGER_CADENCE_TOUCH, TRIGGER_NEXT_ACTION, TRIGGER_VISIT_FOLLOWUP})
#: Turns whose sent message starts the 60-minute connection timer behind a staff call task (MASTER_PLAN_3 C2):
#: Touch 1, every cadence touch and the specific follow-up's check-back (Global Human Call Task Escalation
#: Rule, "Where This Rule Applies"), not a reply to something the customer just wrote.
#: Stream X2: the visit follow-up and the after-hours morning message are AI follow-ups as well (p.9-10); the
#: appointment / no-show steps start theirs in scheduler/followups.py, SOLD PENDING in scheduler/sold_lifecycles.py.
CALL_TASK_TRIGGERS = frozenset({"lead_created", TRIGGER_CADENCE_TOUCH, TRIGGER_NEXT_ACTION, TRIGGER_VISIT_FOLLOWUP,
                                TRIGGER_RESUME})


def _hold_cadence(decision: dict[str, Any]) -> str | None:
    """Why no cadence touch is planned this turn: the customer chose to wait for the team (B1), so its
    morning message comes first and no touch lands at opening on top of it."""
    if (decision.get("after_hours") or {}).get("schedule_resume"):
        return "the customer chose to wait for the team: its morning message comes first"
    return None


async def _send_other_channel(tracer: TurnTracer, deps: TurnDeps, *, draft: dict[str, Any], trigger: str,
                              dealer_id: str, lead_id: str, customer_id: str, channel: str, shadow: bool,
                              event_received_at: datetime | None, ctx: TurnContext | None = None,
                              decision: dict[str, Any] | None = None) -> SendOutcome | None:
    """The same touch on the other channel (MASTER_PLAN_3 C4). The send check
    runs again for it, so one channel being opted out, suppressed or outside
    its window never stops the other (Omnichannel PDF p.10, "continue every
    remaining permitted channel"). The idempotency key carries the channel, so
    a re-run can't send either message twice."""
    if trigger not in OMNICHANNEL_TRIGGERS:
        return None
    other = "email" if channel == "sms" else "sms"
    ticked = ((decision or {}).get("touch") or {}).get("channels")
    if ticked and other not in ticked:
        # AI Studio (client, 13 Oct 2026): this touch goes out only on the channels ticked for it.
        await tracer.skipped(f"send_{other}", f"This touch isn't sent by {other} (its AI Studio channels).")
        return None
    text = draft.get("sms_text") if other == "sms" else draft.get("email_body")
    if not text:
        await tracer.skipped(f"send_{other}", f"The draft has no {other} version.")
        return None
    subject = None if other == "sms" else draft.get("email_subject")
    text, subject = await _in_customer_language(tracer, decision or {}, text, subject, get_settings())
    if (decision or {}).get("touch1") and not re.search(r"\bmiles\b", str(((decision or {}).get("touch1") or {}).get(
            "lead_answers") or "")):
        text = without_mileage(text)
    photo = await _photo(ctx, draft, other, decision or {}) if ctx is not None else None
    if photo is not None and not photo.urls:
        text, _ = drop_photo_claims(text, asked_for_photos=False)
    text = await _short_links(tracer, dealer_scoped_db(dealer_id), text, lead_id, get_settings())
    request = SendRequest(
        dealer_id=dealer_id, lead_id=lead_id, customer_id=customer_id, turn_id=tracer.turn_id, channel=other,
        text=text, subject=subject, shadow=shadow,
        event_received_at=event_received_at, is_reply=False, purpose="marketing",
        media_urls=photo.urls if photo else [],
    )
    async with tracer.node(f"send_{other}", {"channel": other, "idempotency_key": request.idempotency_key,
                                             "text": request.text, "subject": request.subject,
                                             "media_urls": request.media_urls}) as span:
        outcome = await deps.sender.send(request)
        span.output = {**outcome.as_dict(), **({"photo": photo.as_dict()} if photo else {})}
        span.reasoning = ["Every follow-up goes out on text and email together.",
                          *(photo.reasons if photo else []), *outcome.reasoning]
        span.metrics = {"attempts": outcome.attempts}
        span.edge_label = f"{other}: {outcome.status}"
    return outcome


async def _plan_next_contact(db: DealerScopedDatabase, *, sent: SendOutcome, draft: dict[str, Any],
                             lead: dict | None, customer: dict | None, lead_id: str, customer_id: str,
                             turn_id: str, channel: str, action: str | None, lead_state: dict | None,
                             shadow: bool, trigger: str, hold_cadence: str | None = None) -> dict[str, Any]:
    """What happens next if the customer doesn't answer. Once a lead's cadence
    is running (MASTER_PLAN_3 C4) that's the next cadence touch, which goes to
    both channels; Plan 1's one-channel 24h switch is what it replaces
    (decision 147). A lead with no cadence - one from before C4, or a dealer
    whose cadence never started - keeps the old switch."""
    # The channels ticked for this touch in AI Studio (none: every channel, as the client's PDF has it).
    ticked = ((lead_state or {}).get("pending_touch") or {}).get("channels") if trigger == TRIGGER_CADENCE_TOUCH \
        else None
    if shadow:
        return {"created": False, "reason": "shadow mode: nothing is scheduled"}
    state = cadence.CadenceState.load(lead_state)
    if state.started_at is None:
        return await plan_followup(db, sent=sent, draft=draft, lead=lead, customer=customer, lead_id=lead_id,
                                   customer_id=customer_id, turn_id=turn_id, channel=channel, action=action)
    if trigger == "inbound_message" and state.touch_number <= 2:
        # The customer wrote back: no name nudge for someone who has answered (agent/cadence.py).
        state = cadence.after_reply(state)
        await db.collection(AI_LEAD_STATE_COLLECTION).update_one(
            {"lead_id": lead_id}, {"$set": {"cadence": state.as_dict()}})
        lead_state = {**(lead_state or {}), "cadence": state.as_dict()}
    if trigger == TRIGGER_CADENCE_TOUCH and ((lead_state or {}).get("pending_touch") or {}).get("studio_cadence"):
        # A touch of a cadence added in AI Studio (scheduler/studio_cadences.py plans its next one itself): the
        # sales cadence's own count doesn't move, and the touch it already planned stays (scenarios, 22 Oct 2026:
        # the 15-minute "Still with me?" re-planned and superseded the Day 2 touch).
        await db.collection(AI_LEAD_STATE_COLLECTION).update_one({"lead_id": lead_id},
                                                                 {"$unset": {"pending_touch": ""}})
        return {"cadence": True, "created": False,
                "reason": "An AI Studio cadence touch: the regular follow-up keeps its own schedule."}
    elif trigger == TRIGGER_CADENCE_TOUCH:
        # This turn WAS a touch: it used up its theme, so the next one moves on (agent/cadence.py).
        pending = (lead_state or {}).get("pending_touch") or {}
        planned_touch = cadence.PlannedTouch(
            touch_number=int(pending.get("touch_number") or state.touch_number), day=int(pending.get("day") or 0),
            theme=cadence.BY_ID.get(pending.get("theme") or ""))
        state = cadence.after_touch(state, planned_touch, at=clock.now())
        await db.collection(AI_LEAD_STATE_COLLECTION).update_one(
            {"lead_id": lead_id}, {"$set": {"cadence": state.as_dict()}, "$unset": {"pending_touch": ""}})
        # The next touch is planned from the state this touch just left, not the one the turn started with.
        lead_state = {**(lead_state or {}), "cadence": state.as_dict()}
    if hold_cadence:
        # The customer chose to wait for the team (B1): the morning message comes first, so no touch
        # lands at opening on top of it. It's planned again once that message has gone out.
        await cancel_cadence_touch(db, lead_id, reason=hold_cadence)
        return {"cadence": True, "created": False, "reason": f"No cadence touch yet: {hold_cadence}."}
    if action == "handoff":
        await cancel_cadence_touch(db, lead_id, reason="the lead is with a person now")
        return {"cadence": True, "created": False,
                "reason": "No cadence touch: the lead has been handed to a person."}
    if sent.status not in ("sent", "failed", "duplicate"):
        return {"cadence": True, "created": False, "reason": f"No cadence touch: message not sent ({sent.status})."}
    fallback = None
    if trigger not in OMNICHANNEL_TRIGGERS:
        # A single-channel message (Touch 1, a reply): a send that failed falls back to the other channel
        # now; a delivery failure the provider reports later does the same through the dormant `standby`
        # copy (decision 154). The cadence's own touches already go out on both channels.
        fallback = await plan_followup(db, sent=sent, draft=draft, lead=lead, customer=customer, lead_id=lead_id,
                                       customer_id=customer_id, turn_id=turn_id, channel=channel, action=action,
                                       standby=sent.status != "failed")
    planned = await plan_cadence_touch(db, lead_id=lead_id, customer_id=customer_id, channel=channel,
                                       turn_id=turn_id, lead=lead, customer=customer, lead_state=lead_state,
                                       first_contact_done=True)
    call_task = None
    if trigger in CALL_TASK_TRIGGERS and sent.status in ("sent", "duplicate") and (not ticked or "call_task" in ticked):
        call_task = await plan_call_task(db, lead_id=lead_id, customer_id=customer_id, turn_id=turn_id, lead=lead,
                                         customer=customer, lead_state=lead_state, sent_channels=[channel])
    return {"cadence": True, "fallback": fallback, "call_task": call_task, **planned}


async def _booking_already_past(db: DealerScopedDatabase, lead_id: str) -> bool:
    """The lead's booking (data.bookingId) is over: its time + the no-show hour has passed."""
    from upsell_agent.agent.appointment import NO_SHOW_AFTER, appointment_at
    from upsell_agent.integrations.dealer_profile import dealer_profile
    from upsell_agent.tools.booking_tool import find_active_booking
    try:
        booking = await find_active_booking(db.dealer_id, await find_lead(db, lead_id))
        at = appointment_at(tz=(await dealer_profile(db.dealer_id)).tz, booking=booking) if booking else None
    except Exception:  # noqa: BLE001 - unknown means "not past": the old behaviour
        return False
    return bool(at) and at + NO_SHOW_AFTER <= clock.now()


async def _lifecycle_after_turn(db: DealerScopedDatabase, lead_id: str | None, trigger: str,
                                sent: SendOutcome | None, result: dict[str, Any], *, inbound_text: str,
                                lead: dict | None, customer: dict | None, customer_id: str, channel: str,
                                turn_id: str, shadow: bool, hold_cadence: str | None = None) -> dict[str, Any] | None:
    """MASTER_PLAN_3 C3: what this turn means for the lead's stage
    (agent/lifecycle.py's response router, Omnichannel PDF §5): a meaningful
    customer reply (with or without a dated next step), a booking made or
    moved, or one cancelled. A dated next step also gets its scheduled
    check-back (`next_action`). Shadow turns change nothing."""
    if shadow or not lead_id:
        return None
    asked = str((result.get("draft") or {}).get("sms_text") or (result.get("draft") or {}).get("email_body") or "")
    decision_now = result.get("decision") or {}
    if (trigger == "inbound_message" and sent is not None and sent.status in ("sent", "duplicate") and "?" in asked
            and not decision_now.get("ask_when_free") and not decision_now.get("next_action")
            and not (decision_now.get("visit") or {}).get("just_booked")
            and (decision_now.get("visit") or {}).get("status") not in ("pending", "confirmed")):
        # Client, 20 Oct 2026 (Betsy, approved): an AI Studio cadence can start when the AI asks the customer a
        # question in the conversation (her 15-minute "no response to a question" nudge); a reply stops it.
        from upsell_agent.scheduler import studio_cadences
        await studio_cadences.start(db, lead_id=lead_id, customer_id=customer_id, channel=channel,
                                    trigger={"type": "ai_asked"})
    decision = result.get("decision") or {}
    visit = decision.get("visit") or {}
    dated = decision.get("next_action")
    events: list[lifecycle.Event] = []
    # Christian Balado, 20 Oct 2026: a second lead form, answered as a turn on the open lead ("(New inquiry submitted on
    # a lead form) ..."), was counted as the customer replying and set him Contacted. Betsy, 12 Oct 2026: "THE
    # INCOMING LEAD EMAIL IS NOT A CONTACT MADE" - only the customer's own message is contact.
    form = str(inbound_text or "").startswith(NEW_INQUIRY_PREFIX) and not SECOND_FORM_IS_CONTACT
    if trigger == "inbound_message" and not form:
        meaningful, why = lifecycle.is_meaningful_reply(inbound_text)
        if meaningful:
            events.append(lifecycle.Event("customer_replied", reason=f"The customer replied: {why}",
                                          detail={"next_action": dated}))
    if visit.get("just_booked"):
        events.append(lifecycle.Event("appointment_set", reason=(
            f"Appointment {'moved to' if visit.get('moved_this_turn') else 'booked for'} {visit.get('display')}"),
            detail={"appointment": {"display": visit.get("display"), "booking_id": visit.get("booking_id"),
                                    "status": visit.get("status"), "by": "ai"},
                    "rescheduled": bool(visit.get("moved_this_turn"))}))
    elif visit.get("status") in ("pending", "confirmed") and trigger == "inbound_message":
        # Live, 23-24 Oct 2026 (Manuel, Christian): a booking the turn didn't make itself (one created by a request
        # that timed out, or made while the stage couldn't move) left the lead outside Appointment Set with no
        # reminders. A standing booking is an appointment: the stage and its reminders catch up.
        state_now = await db.collection(AI_LEAD_STATE_COLLECTION).find_one({"lead_id": lead_id}) or {}
        if await _booking_already_past(db, lead_id):
            # Towana Dockery, 28 Oct 2026: after her no-show she wrote back and went to Contacted - No Next Action, then
            # her missed 3 PM booking (still "pending" on the platform) put her back to Appointment Set. A booking whose
            # time has passed is not an appointment to catch up to.
            pass
        elif lifecycle.stage_of(state_now.get("stage")) not in (
                lifecycle.Stage.APPOINTMENT_SET, lifecycle.Stage.NO_SHOW, lifecycle.Stage.SALES_VISIT,
                lifecycle.Stage.SOLD_PENDING, lifecycle.Stage.SOLD_DELIVERED, lifecycle.Stage.OPTED_OUT):
            events.append(lifecycle.Event("appointment_set", reason="An existing booking was found for this lead",
                                          detail={"appointment": {"status": visit.get("status"), "by": "ai"}}))
    elif visit.get("cancelled_this_turn"):
        events.append(lifecycle.Event("appointment_cancelled", reason="The customer cancelled their appointment",
                                      detail={"next_action": dated}))
    if (trigger == TRIGGER_CADENCE_TOUCH and sent is not None and sent.status in ("sent", "duplicate")
            and ((decision.get("touch") or {}).get("theme") == cadence.NAME_NUDGE.id)):
        # Touch 1 and the 3-hour nudge have both gone out with no word back: No Contact Made
        # (decision 124; Omnichannel PDF §1).
        events.append(lifecycle.Event("touch2_unanswered", source="cadence",
                                      reason="Touch 1 and the 3-hour name nudge went unanswered"))
    if not events:
        return None
    change = await lifecycle.apply(db, lead_id, events, lead=lead, customer_id=customer_id)
    if (change and change.get("cadence_started") and not hold_cadence and sent is not None
            and sent.status in ("sent", "failed", "duplicate")):
        # The lead entered a Short-Term stage from outside it (a re-entry after a dated step went unanswered,
        # an Unsold visit...): a fresh cadence starts, and its first touch is planned now.
        change["cadence_touch"] = await plan_cadence_touch(
            db, lead_id=lead_id, customer_id=customer_id, channel=channel, turn_id=turn_id, lead=lead,
            customer=customer, first_contact_done=True)
    if change and change.get("stage") == lifecycle.Stage.APPOINTMENT_SET and any(
            e.kind == "appointment_set" for e in events):
        # An appointment was set or moved (MASTER_PLAN_3 C5): its countdown, day-before confirmation and
        # +1h no-show check are planned from the appointment itself, replacing any older ones.
        change["appointment_timers"] = await plan_appointment_timers(
            db, lead_id=lead_id, customer_id=customer_id, lead=lead, customer=customer, channel=channel,
            turn_id=turn_id)
    if change and change.get("stage") == lifecycle.Stage.SPECIFIC_FOLLOWUP and dated:
        change["next_action_scheduled"] = await plan_next_action(
            db, lead_id=lead_id, customer_id=customer_id, channel=dated.get("channel") or channel, turn_id=turn_id,
            next_action=dated, lead=lead, customer=customer)
    if change and change.get("stage") == lifecycle.Stage.CLOSED_LOST and trigger == "inbound_message":
        # The customer wrote on a closed lead: answered (never silent), and the team is told - only a person
        # reopens it, or a new lead starts its own workflow (client, 1 Oct 2026).
        await db.collection(AI_LEAD_STATE_COLLECTION).update_one({"lead_id": lead_id}, {"$set": {"staff_notice": {
            "at": clock.now(), "kind": "reply_on_closed_lead",
            "text": f"The customer wrote on a Closed - Lost lead: {inbound_text[:200]!r}. Reopen it or start a "
                    "new lead if they're back in the market."}}})
    return change


async def _visit_followup_schedule(db: DealerScopedDatabase, decision: dict[str, Any], sent: SendOutcome | None, *,
                                   lead_id: str, lead: dict | None, customer: dict | None, customer_id: str,
                                   channel: str, turn_id: str, shadow: bool) -> dict[str, Any] | None:
    """The dated visit follow-up after a 3rd decline (MASTER_PLAN_3 B4 item
    4): scheduled once the decline reply goes out; cancelled once a booking
    exists (nothing left to follow up on). Only when the reply went out.
    A decline that named its own date ("maybe next month") is a dated next
    step instead (MASTER_PLAN_3 C3): `next_action` covers it, not this."""
    plan = decision.get("visit_plan") or {}
    if shadow or sent is None or sent.status not in ("sent", "failed", "duplicate"):
        return None
    if decision.get("next_action"):
        return None
    if plan.get("schedule_followup") and plan.get("followup_due"):
        planned = await plan_visit_followup(db, lead_id=lead_id, customer_id=customer_id, channel=channel,
                                            turn_id=turn_id, due_date=plan["followup_due"], lead=lead,
                                            customer=customer)
        return {**planned, "reason": planned.get("reason") or f"No visit follow-up: {planned.get('reason', '')}"}
    if (decision.get("visit") or {}).get("just_booked"):
        cancelled = await cancel_visit_followup(db, lead_id, reason="a booking was made")
        return {"created": False, "reason": "Visit follow-up cancelled: a booking was made."} if cancelled else None
    return None


async def _note_not_interested(db: DealerScopedDatabase, platform: Any, lead_id: str | None, customer_id: str | None,
                               decision: dict[str, Any], turn_id: str) -> None:
    """MASTER_PLAN_4 (stream R): the customer is no longer interested and the lead goes to a person - the reason, in
    their own words, as a staff note in the CRM conversation (agent/crm_notes.py)."""
    info = decision.get("not_interested") or {}
    if not lead_id or info.get("mode") != "handoff":
        return
    from upsell_agent.agent import crm_notes
    reason = info.get("reason")
    text = (f"The customer says they're no longer interested. Their reason: {reason!r}." if reason else
            "The customer says they're no longer interested and gave no reason after being asked.")
    await crm_notes.write(db, lead_id=lead_id, kind="not_interested", platform=platform, customer_id=customer_id,
                          key=f"{turn_id}:not_interested",
                          text=text + " The AI has stopped following up; a person decides whether to close the lead.")


async def _notify_team_of_booking(db: DealerScopedDatabase, lead_id: str, decision: dict[str, Any]) -> None:
    """The team is told of every booking, move or cancel (B5 item 6), with
    the known-gap notes (architecture §15 decisions 58-59: old reminders and
    the lead's status may need a manual check until C5)."""
    visit = decision.get("visit") or {}
    if visit.get("just_booked"):
        kind = "visit_moved" if visit.get("moved_this_turn") else "visit_booked"
        text = (f"Visit {'moved to' if visit.get('moved_this_turn') else 'booked for'} {visit.get('display')} "
                f"({visit.get('status')}).")
        if visit.get("moved_this_turn"):
            text += " Known gap: the platform doesn't cancel the old reminders on a move - please clear them."
    elif visit.get("cancelled_this_turn"):
        kind, text = "visit_cancelled", ("The customer cancelled their visit. Known gaps: the platform doesn't "
                                         "cancel reminders on a cancel, and the lead's status still needs updating "
                                         "by hand (both until C5).")
    else:
        return
    await db.collection(AI_LEAD_STATE_COLLECTION).update_one(
        {"lead_id": lead_id}, {"$set": {"staff_notice": {"at": clock.now(), "kind": kind, "text": text}}})


async def _customer_name(db: DealerScopedDatabase, customer_id: str | None, lead_id: str | None,
                         customer: dict | None, lead: dict | None) -> str | None:
    """The name to greet the customer by: the lead's, then the CRM customer's, unless it isn't a real name ("null null", "Name" - client,
    12 Oct 2026), then the one the customer gave us in the conversation (slot contact.name), else none."""
    from upsell_agent.agent.templates import known_first_name
    from upsell_agent.integrations.dealer_profile import dealer_profile
    # Live, 23 Oct 2026 (Steve was greeted "Thanks, Central"): the dealership's own name is never the customer's.
    try:
        dealer_words = {w.lower() for w in str((await dealer_profile(db.dealer_id)).name or "").split()}
    except Exception:  # noqa: BLE001 - a name check is never worth a failed turn
        dealer_words = set()

    def real(name: Any) -> bool:
        first = known_first_name(name)
        return bool(first) and first.lower() not in dealer_words

    # Wilmer Rocano, 26 Oct 2026: greeted "Hi Ana" - the CRM's customer record ("ROCANO,ANA") is shared with another
    # person; the name on this inquiry's own lead comes first.
    for name in ((lead or {}).get("name"), (customer or {}).get("name")):
        if real(name):
            return name
    if customer_id:
        from upsell_agent.slots.store import current_facts
        for fact in await current_facts(db, customer_id, lead_id):
            if fact.get("path") == "contact.name" and real(fact.get("value")):
                return str(fact["value"])
    return None


async def _show_booking(db: DealerScopedDatabase, lead_id: str, decision: dict[str, Any]) -> None:
    """Client, 18 Oct 2026 (Evan: the AI moved his visit to Sunday 3 PM, the status stayed "Contacted - No Next
    Action"): a visit the AI booked or moved shows as Appointment Booked on the lead and on the customer's linked
    repeat leads, so the dashboard counts it. The CRM keeps a later staff status (Visited, Sold, DND...)."""
    visit = decision.get("visit") or {}
    if not (visit.get("just_booked") or visit.get("moved_this_turn")):
        return
    from upsell_agent.agent import crm_status
    state = await db.collection(AI_LEAD_STATE_COLLECTION).find_one({"lead_id": lead_id}) or {}
    linked = [r.get("lead_id") for r in state.get("linked_leads") or [] if r.get("lead_id")]
    for each in [lead_id, *linked]:
        await crm_status.sync_status(db, each, "Appointment Booked",
                                     reason=f"The AI booked the visit for {visit.get('display') or 'the customer'}",
                                     event_kind="appointment_set")


# "My name is Sal", "this is Sal Romano", "call me Sal", "it's Sal" - the customer saying who they are.
NEW_INQUIRY_PREFIX = "(New inquiry submitted on a lead form)"
SECOND_FORM_IS_CONTACT = False  # AI Studio > Compliance > Safeguards (Betsy, 12 Oct 2026: a lead form isn't contact)
_NAME_STATED = re.compile(r"\b(?:my\s+name\s+is|my\s+name'?s|name\s+is|this\s+is|it'?s|call\s+me|i\s+go\s+by|i'?m|i\s+am)"
                          r"\s+([A-Za-z][A-Za-z'.-]+(?:\s+[A-Za-z][A-Za-z'.-]+)?)", re.IGNORECASE)


# The unmistakable ones, read without the model ("I'm" / "it's" / "this is" need it: "I'm busy", "it's fine").
_NAME_SAID_PLAINLY = re.compile(r"\b(?:my\s+name\s+is|my\s+name'?s|call\s+me|i\s+go\s+by)\s+"
                                r"([A-Z][a-z'.-]+(?:\s+[A-Z][a-z'.-]+)?)")


# "Call me Monday", "call me back", "call me later": never a name (review 23 Oct 2026).
_NOT_A_NAME = frozenset({
    "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "mon", "tue", "tues", "wed", "thu",
    "thur", "thurs", "fri", "sat", "sun", "today", "tomorrow", "tonight", "later", "back", "asap", "anytime",
    "after", "before", "around", "now", "soon", "please", "pls", "again", "morning", "afternoon", "evening", "noon",
    "this", "next", "at", "on", "in", "when", "if", "instead", "sometime", "whenever", "maybe", "the", "a", "an",
    "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november",
    "december", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec", "sir", "maam",
    "ma'am", "busy", "here", "there", "ready", "interested", "good", "fine", "ok", "okay",
})


def _name_word_ok(said: str) -> bool:
    words = str(said or "").split()
    return bool(words) and not any(w.lower().strip(".,!?") in _NOT_A_NAME for w in words)


def stated_name(text: str | None, extracted: str | None) -> bool:
    """The name Extract read is one the customer stated about themselves in this message (not a salesperson's or
    a spouse's name mentioned in passing)."""
    first = str(extracted or "").split()[:1]
    if not first:
        return False
    return any(m.group(1).split()[0].lower() == first[0].lower() for m in _NAME_STATED.finditer(text or ""))


def name_as_written(said: str) -> str:
    """The name as the customer wrote it ("Darren McIntosh" stays - title() made it "Mcintosh"); one typed all in
    lowercase or capitals is capitalised ("SEAN BURROWES" -> "Sean Burrowes")."""
    name = " ".join(said.split())
    return name.title() if name.islower() or name.isupper() else name


async def _save_name(deps: TurnDeps, dealer_id: str, lead_id: str, lead: dict | None, result: dict[str, Any],
                     inbound_text: str | None = None) -> None:
    """Client, 18 Oct 2026: the name the customer gave goes onto a lead that had none ("N/A", "null"). Betsy, 21 Oct
    2026 (item 10, Sal): one they state themselves ("my name is Sal") replaces the stored name too - lead and customer
    profile, logged on the timeline as updated by the AI - and is used from then on. Never raises."""
    from upsell_agent.agent.templates import known_first_name
    value = next((v for v in (result.get("extraction") or {}).get("values") or []
                  if v.get("path") == "contact.name" and v.get("value")), None)
    said = value.get("value") if value else None
    if not said and (m := _NAME_SAID_PLAINLY.search(inbound_text or "")):
        said = m.group(1)  # "my name is Sal" needs no model to read it
    if not said or not known_first_name(str(said)) or not _name_word_ok(str(said)):
        return
    # Rocco, 26 Oct 2026: "my name isn't luis it's rocco" came in a burst; the turn that went out read only the last
    # message (his email). The words Extract quoted for the name count too.
    stated = stated_name(inbound_text, str(said)) or stated_name((value or {}).get("quote"), str(said))
    if known_first_name((lead or {}).get("name")) and not stated:
        return
    try:
        await deps.platform.set_lead_name(dealer_id, lead_id, name_as_written(str(said))[:80],
                                          said=(inbound_text or "").strip()[:300] if stated else None)
    except Exception:
        logger.exception("could not save the customer's name on lead %s", lead_id)


async def _save_contact(deps: TurnDeps, dealer_id: str, lead_id: str, lead: dict | None, inbound_text: str | None) -> None:
    """Betsy, 21 Oct 2026 (item 10): an email or phone the customer texted (Decide asks for the missing one before
    booking) goes onto the lead and the customer when they had none - read from their words, never replacing one.
    A phone saved this way is for staff to call; texting consent is the AI's own record and doesn't change. Never
    raises."""
    from upsell_agent.agent.nodes.decide import _EMAIL, _PHONE
    text = inbound_text or ""
    email = None if (lead or {}).get("email") else (m.group(0) if (m := _EMAIL.search(text)) else None)
    phone = None if (lead or {}).get("phone") else (m.group(0) if (m := _PHONE.search(text)) else None)
    given = _PHONE.search(text)
    on_file = re.sub(r"\D", "", str((lead or {}).get("phone") or ""))[-10:]
    if given and on_file and re.sub(r"\D", "", given.group(0))[-10:] != on_file:
        # Live, 25 Oct 2026 (Kevin: "you can text me on 845-645-8068" - the AI said it would; the number on the lead
        # was never changed): a different number is never switched by the AI (consent, and whose number it is) - staff
        # are told and decide; the reply says it was passed on (agent/llm.py).
        notice = (f"The customer asked to be contacted on a different number: {given.group(0)} (the lead has "
                  f"{(lead or {}).get('phone')}). Please check it and update the lead if right. They said: "
                  f"{text.strip()[:200]!r}")
        try:
            await dealer_scoped_db(dealer_id).collection(AI_LEAD_STATE_COLLECTION).update_one(
                {"lead_id": lead_id}, {"$set": {"staff_notice": {"at": clock.now(), "kind": "new_number", "text": notice}}})
            await deps.platform.add_lead_note(dealer_id, lead_id, notice, kind="new_number",
                                              idempotency_key=f"new_number:{lead_id}:{on_file}:{given.group(0)}")
        except Exception:
            logger.exception("could not tell staff about the new number on lead %s", lead_id)
    if not email and not phone:
        return
    try:
        await deps.platform.set_lead_contact(dealer_id, lead_id, email=email, phone=phone, said=text.strip()[:300])
    except Exception:
        logger.exception("could not save the customer's contact details on lead %s", lead_id)


async def _workflow_actions(db: DealerScopedDatabase, lead_id: str, customer_id: str, result: dict[str, Any], *,
                            turn_id: str, lead: dict | None, customer: dict | None) -> None:
    """A workflow answer's end step set in AI Studio (client, 13 Oct 2026): set the lead's status, or create the staff
    call task. (Dealership Action Required goes through _escalate_cannot_supply.)"""
    actions = ((result.get("decision") or {}).get("cannot_supply") or {}).get("actions") or {}
    if actions.get("set_status"):
        from upsell_agent.agent import crm_status
        await crm_status.sync_status(db, lead_id, str(actions["set_status"]), reason="Set by an AI Studio workflow",
                                     event_kind="studio_workflow")
    if actions.get("call_task"):
        await plan_call_task(db, lead_id=lead_id, customer_id=customer_id, turn_id=turn_id, lead=lead,
                             customer=customer, lead_state=None, sent_channels=[])


async def _escalate_person_request(db: DealerScopedDatabase, lead_id: str, result: dict[str, Any], *,
                                   customer_name: str | None) -> None:
    """Betsy, 21 Oct 2026 (item 7): "I want to talk to a person" always reaches Dealer Action Required with a manager
    alert. When they didn't say call or text, the AI asks which first (agent/human_contact.py) and used to hand off
    only on the answer - a customer who never answered never reached anyone. Now the request itself puts the lead
    into Managerial Review (the CRM's one escalation flow: one manager alert, never repeated while the lead is in
    it) and leaves a staff notice; the AI still asks call-or-text, and the answer adds the call task or text notice.
    "Never mind" takes the notice back (the lead stays in Managerial Review for staff to clear)."""
    from upsell_agent.agent import crm_status, escalation, human_contact
    person = (result.get("decision") or {}).get("human_contact") or {}
    states = db.collection(AI_LEAD_STATE_COLLECTION)
    if (person.get("record") or {}).get("choice") == "withdrawn":
        await states.update_one({"lead_id": lead_id, "staff_notice.kind": human_contact.NOTICE_PERSON_KIND},
                                {"$unset": {"staff_notice": ""}})
        return
    if person.get("mode") != human_contact.OFFER:
        return
    who = customer_name or "The customer"
    await states.update_one({"lead_id": lead_id}, {"$set": {"staff_notice": {
        "at": clock.now(), "kind": human_contact.NOTICE_PERSON_KIND, "reason": human_contact.REASON_PERSON,
        "text": f"{who} asked to talk to a person. The AI asked whether they'd like a call or a text - please "
                f"reach out."}}})
    await crm_status.sync_status(db, lead_id, escalation.MANAGERIAL_REVIEW,
                                 reason=f"{human_contact.REASON_PERSON}: the customer asked to talk to a person",
                                 event_kind="person_requested")


async def _escalate_form_request(db: DealerScopedDatabase, lead_id: str, form_text: str | None) -> None:
    """Live, 23 Oct 2026 (Ryanne's form: "Is there any way I could get a video of the car?"): what only staff can
    provide (a video, a walk-around, an out-of-state customer) puts the lead into Dealership Action Required from the
    lead form too, as it does from a text - the first reply itself stays as written."""
    from upsell_agent.agent import cannot_supply, crm_status, escalation
    from upsell_agent.agent.portal_text import clean_comments
    topic = cannot_supply.detect(clean_comments(form_text))
    if not topic or topic not in cannot_supply.ESCALATES:
        return
    what = "custom photos or a video" if topic == cannot_supply.CUSTOM_MEDIA else (
        "an out-of-state customer (pick-up or shipping)" if topic == cannot_supply.OUT_OF_STATE else topic)
    await crm_status.sync_status(db, lead_id, escalation.MANAGERIAL_REVIEW,
                                 reason=f"{cannot_supply.ESCALATION_REASON}: {what} (asked on the lead form)",
                                 event_kind="cannot_supply", hold=True)


async def _escalate_cannot_supply(db: DealerScopedDatabase, lead_id: str, result: dict[str, Any]) -> None:
    """Client, 12 Oct 2026 (Betsy): a customer asking for something the AI can't supply (custom photos, a video)
    puts the lead into Dealership Action Required - the AI still asks about the test drive, a person sends them."""
    decision = result.get("decision") or {}
    if remind := decision.get("remind_original"):
        # Betsy, 27 Oct 2026: reminded of their original car; their next "no" (or the other car again) escalates.
        await db.collection(AI_LEAD_STATE_COLLECTION).update_one(
            {"lead_id": lead_id}, {"$set": {"original_reminded_for": remind.get("asked")}})
    cannot = decision.get("cannot_supply") or {}
    check = decision.get("vehicle_check") or {}
    if not cannot.get("escalates") and not check:
        return
    from upsell_agent.agent import cannot_supply, crm_status, escalation
    if cannot.get("topic") == "buyers_order":
        from upsell_agent.agent.buyers_order import ESCALATE_REASON
        await crm_status.sync_status(db, lead_id, escalation.MANAGERIAL_REVIEW, reason=ESCALATE_REASON,
                                     event_kind="buyers_order", hold=True)
        return
    topic = str(cannot.get("topic") or "")
    custom = cannot_supply.CUSTOM_LABELS.get(topic) or (topic.split(":", 1)[1].replace("_", " ")
                                                        if topic.startswith("workflow:") else None)
    what = (f"the {custom!r} workflow (AI Studio)" if custom else
            "an out-of-state customer (pick-up or shipping)" if topic == "out_of_state"
            else "a number for the customer's own car" if topic == "trade_value"
            else "custom photos or a video") if cannot.get("escalates") else (
        f"confirm {check.get('vehicle')} is available before scheduling")
    # A vehicle to check before booking is a staff check: the AI carries on (only what it can't supply holds it).
    await crm_status.sync_status(db, lead_id, escalation.MANAGERIAL_REVIEW,
                                 reason=f"{cannot_supply.ESCALATION_REASON}: {what}", event_kind="cannot_supply",
                                 hold=bool(cannot.get("escalates")))


# Our own reply saying it can't answer (the writer should have flagged needs_manager instead): "I don't have the seating
# count listed", "I can't confirm the seating" (Hannah Rudansky, 3 Nov 2026).
_CANT_ANSWER = re.compile(
    r"\b(?:i|we) (?:don'?t|do not) have (?:the |that |this |its |a |an )?[\w\s-]{0,30}?(?:listed|on file|"
    r"info(?:rmation)?|details?)\b|\b(?:i|we) (?:can'?t|cannot|am not able to|'?m not able to|'?m unable to) "
    r"(?:confirm|say|tell you|verify)\b|\bisn'?t listed\b", re.IGNORECASE)


async def _escalate_needs_manager(db: DealerScopedDatabase, platform: Any, lead_id: str | None, customer_id: str | None,
                                  text: str | None, turn_id: str, result: dict[str, Any]) -> None:
    """The user, 3 Nov 2026 (Hannah Rudansky: "Is this 8 seats?", then "not interested unless it's 8 seater", got "I
    don't have the seating count listed" and "I can't confirm the seating" with visit times): "if the AI is unsure
    about anything, never tell the client it can't provide the details - send it to Managerial Review". A question
    the writer couldn't answer from its facts (needs_manager), or a reply that still says it can't: the lead goes to
    Managerial Review (Dealer Action Required), the AI holds, and the manager gets the question."""
    if not lead_id or result.get("used_template"):
        return
    decision = result.get("decision") or {}
    if (decision.get("cannot_supply") or {}).get("escalates") or decision.get("action") in ("stop", "handoff",
                                                                                            "offer_human"):
        return
    draft = result.get("draft") or {}
    said = f"{draft.get('sms_text') or ''} {draft.get('email_body') or ''}"
    question = str(draft.get("needs_manager") or "").strip() or (
        str(text or "").strip()[:240] if _CANT_ANSWER.search(said) else "")
    if not question:
        return
    from upsell_agent.agent import cannot_supply, crm_notes, crm_status, escalation
    await crm_status.sync_status(db, lead_id, escalation.MANAGERIAL_REVIEW,
                                 reason=f"{cannot_supply.ESCALATION_REASON}: an answer about the car or the deal: "
                                        f"{question[:200]!r}", event_kind="needs_manager", hold=True)
    await crm_notes.write(db, lead_id=lead_id, kind="needs_manager", key=f"needs_manager:{turn_id}", platform=platform,
                          customer_id=customer_id, text=(
                              f"The customer asked: \"{question[:240]}\" - the AI doesn't have the answer, so it told "
                              "them our sales manager will check and get back to them. Please answer them; the AI "
                              "has stopped following up until you hand the lead back."))


async def _notify_team_of_promises(db: DealerScopedDatabase, lead_id: str, result: dict[str, Any]) -> None:
    """A reply that told the customer "the team will ..." always leaves staff something to act on.

    The specific notices (service request, visit booked, call task...) are written by their own steps. This is the
    safety net for every other promise, so "the team will reach out" is never said with nobody told. It never
    replaces a notice staff haven't dealt with yet: the promise stays on the conversation state either way."""
    from upsell_agent.api.staff_view import _same_time

    promises = [p.strip() for p in ((result.get("draft") or {}).get("promises") or []) if p and p.strip()]
    if not promises:
        return
    states = db.collection(AI_LEAD_STATE_COLLECTION)
    state = await states.find_one({"lead_id": lead_id}, projection={"staff_notice": 1, "handled_notices": 1}) or {}
    notice = state.get("staff_notice")
    if notice and notice.get("at"):
        mark = (state.get("handled_notices") or {}).get("notice") or {}
        if not _same_time(mark.get("notice_at"), notice["at"]):
            return  # an unhandled notice is still waiting for staff
    text = "The AI told the customer the team would act: " + "; ".join(dict.fromkeys(promises))
    await states.update_one({"lead_id": lead_id},
                            {"$set": {"staff_notice": {"at": clock.now(), "kind": "team_promise", "text": text}}})
    # Not Dealership Action Required by itself (client, 12 Oct 2026, Betsy: that status is only for the cases in
    # agent/escalation.py) - the AI no longer promises "the team will ..." outside them; this note stays for staff.


async def _notify_team_at_opening(db: DealerScopedDatabase, lead_id: str, result: dict[str, Any]) -> None:
    """The team's notice when the morning message goes out (MASTER_PLAN_3 B1,
    decision 57): a notification only, the AI stays in charge. Saved on the
    AI's lead state (shown in the Debug UI); the platform doesn't show it yet."""
    pack = result.get("context_pack") or {}
    known = [f"{k['label']}: {k['value']}" for k in (pack.get("about_customer") or {}).get("known", [])]
    open_questions = [q["text"] for q in (pack.get("conversation") or {}).get("open_questions", [])]
    decision = result.get("decision") or {}
    text = ("After-hours lead: the customer asked for the team to pick this up at opening, and the AI has just "
            f"messaged them. {decision.get('required_filled')} of {decision.get('required_total')} required "
            "details collected" + (f" ({'; '.join(known)})" if known else "") + "."
            + (f" Still open: {'; '.join(open_questions)}." if open_questions else ""))
    await db.collection(AI_LEAD_STATE_COLLECTION).update_one(
        {"lead_id": lead_id},
        {"$set": {"staff_notice": {"at": clock.now(), "kind": "after_hours_resume", "text": text}}})


async def _save_origin(db: DealerScopedDatabase, lead_id: str, check: Decision) -> None:
    """Inbound or outbound and the customer's time zone, on the lead
    (MASTER_PLAN_3 B2 item 4, B0.5), with how each was found."""
    await db.collection(AI_LEAD_STATE_COLLECTION).update_one(
        {"lead_id": lead_id},
        {"$set": {"origin": check.origin, **({"customer_zone": check.zone} if check.zone else {})},
         "$setOnInsert": {"lead_id": lead_id, "created_at": clock.now(), "status": "active"}},
        upsert=True)


async def _open_review_if_possible_opt_out(db: DealerScopedDatabase, lead_id: str | None, customer_id: str,
                                           result: dict[str, Any], text: str, channel: str) -> bool:
    """Extract flagged a possible opt-out (C1 item 3, decision 72): marketing
    stops until the customer writes again with something that isn't one, or
    an admin resumes the AI. Staff get a notice quoting the message."""
    extraction = result.get("extraction") or {}
    if not lead_id or not possible_opt_out(extraction):
        return False
    now = clock.now()
    await consent.record_consent(
        db, customer_id=customer_id, channel="all", consent_type="review", status="open",
        source="possible_opt_out", lead_id=lead_id,
        evidence={"message": text, "channel": channel, "confidence": extraction.get("opt_out_confidence")})
    await db.collection(AI_LEAD_STATE_COLLECTION).update_one(
        {"lead_id": lead_id},
        {"$set": {"compliance_review": {"at": now, "message": text, "channel": channel,
                                        "confidence": extraction.get("opt_out_confidence")},
                  "staff_notice": {"at": now, "kind": "possible_opt_out",
                                   "text": f"Possible opt-out, please review: {text!r}. Marketing is stopped "
                                           "until the customer writes again or the AI is resumed; set the "
                                           "lead to DND if it was an opt-out."}}})
    return True


async def _resolve_review(db: DealerScopedDatabase, lead_id: str, customer_id: str, text: str,
                          channel: str) -> None:
    await consent.record_consent(db, customer_id=customer_id, channel="all", consent_type="review",
                                 status="resolved", source="customer_answered_review", lead_id=lead_id,
                                 evidence={"message": text, "channel": channel})
    await db.collection(AI_LEAD_STATE_COLLECTION).update_one({"lead_id": lead_id},
                                                             {"$set": {"compliance_review": None}})


async def _resolve_review_if_answered(db: DealerScopedDatabase, lead_id: str | None, customer_id: str,
                                      result: dict[str, Any], text: str, channel: str) -> bool:
    """PLAN_4 stream X1 item 3 (decision 72): an open review is resolved by the customer only with a message that
    clearly isn't an opt-out and answers it (opt_out.answers_review: real words, no stop / remove / "too many"
    vocabulary, not a bare "ok"), and only when Extract saw no sign of an opt-out in it. Anything else leaves it
    open for staff (DND) or an admin resume."""
    from upsell_agent.compliance.opt_out import answers_review

    if not lead_id or not await consent.open_review(db, customer_id):
        return False
    extraction = result.get("extraction") or {}
    if extraction.get("possible_opt_out") or not answers_review(text):
        return False
    await _resolve_review(db, lead_id, customer_id, text, channel)
    return True


async def _queue_summary(deps: TurnDeps, result: dict[str, Any], dealer_id: str, lead_id: str | None,
                         turn_id: str) -> bool:
    """After the send: when messages have left working memory and the summary
    doesn't cover them yet, queue its update (agent/summary.py)."""
    budget = (result.get("context_pack") or {}).get("budget") or {}
    if not (lead_id and deps.enqueue and budget.get("summary_behind")):
        return False
    try:
        await deps.enqueue(UPDATE_SUMMARY_JOB, key=f"{UPDATE_SUMMARY_JOB}:{lead_id}:{turn_id}",
                           dealer_id=dealer_id, lead_id=lead_id)
    except Exception:
        logger.exception("could not queue the summary update for lead %s", lead_id)
        return False
    return True


async def _deadline_fallback(tracer: TurnTracer, state: AgentState, deadline: float,
                             reason: str | None = None) -> dict[str, Any]:
    """The turn ran out of time mid-graph (or a CRM call failed): build the template reply here and
    trace it as the fallback step, so the customer still gets an answer."""
    reason = reason or f"the turn ran past its {deadline:g}s limit"
    async with tracer.node("fallback", {"reason": reason, "lead_type": state.lead_type}) as span:
        lead_type = lead_type_for(await find_lead(dealer_scoped_db(state.dealer_id), state.lead_id))
        draft = template_draft(lead_type, state.customer_name, f"Template used because {reason}.",
                               mid_conversation=mid_conversation(state), decision=state.decision)
        span.output = draft
        span.reasoning = [f"Out of time: {reason}. Sending the '{lead_type.value}' template instead."]
        span.edge_label = "fallback template"
    return {"draft": draft, "used_template": True, "used_fallback": True, "fallback_reason": reason}


def _dealer_time(iso: str, timezone: str) -> str:
    """A due time as the dealer reads it, e.g. "Tue 10:30 EDT"."""
    return datetime.fromisoformat(iso).astimezone(ZoneInfo(timezone)).strftime("%a %H:%M %Z")


async def _fresh_send_text(ctx: TurnContext, dealer_id: str, draft: dict[str, Any], channel: str,
                           reply: str | None, subject: str | None) -> tuple[str | None, str | None, dict[str, Any] | None]:
    """MASTER_PLAN_3 Phase 5 item 1: if this turn named a vehicle, re-check it
    right before sending (writing the reply, the guard, and a possible rewrite
    all take time). One sold in the meantime means sending the stock-free
    version Compose already wrote alongside it (decision L), not a bare
    fallback and not another AI call. `None` (no vins named) skips the check
    entirely - the common case, and free."""
    vins = list((draft.get("sms_vins") if channel == "sms" else draft.get("email_vins")) or [])
    if not vins:
        return reply, subject, None
    source = ctx.inventory or get_inventory_source(ctx.settings)
    sold = await find_sold(dealer_id, vins, source)
    info = {"checked": vins, "sold": sold}
    if not sold:
        return reply, subject, info
    no_vehicle_reply = draft.get("sms_text_no_vehicles") if channel == "sms" else draft.get("email_body_no_vehicles")
    no_vehicle_subject = None if channel == "sms" else draft.get("email_subject_no_vehicles")
    # Never fall back to `reply` here: it's the version that names the sold
    # vehicle. A missing stock-free version (Compose didn't write one despite
    # the instruction to) gets the generic fallback instead, never the original.
    if no_vehicle_reply:
        return no_vehicle_reply, no_vehicle_subject or subject, info
    return SOLD_VEHICLE_FALLBACK_TEXT, (None if channel == "sms" else SOLD_VEHICLE_FALLBACK_SUBJECT), info


async def _photo(ctx: TurnContext, draft: dict[str, Any], channel: str, decision: dict[str, Any], *,
                 stock_free: bool = False, customer_text: str | None = None,
                 inventory: list[dict] | None = None) -> MediaPick:
    """MASTER_PLAN_4 F3 (agent/vehicle_media.py): the photo for this channel's version of the draft."""
    return await photo_for_draft(
        ctx.db.dealer_id, draft, channel, settings=ctx.settings, source=ctx.inventory,
        theme=(decision.get("touch") or {}).get("theme"), lead=ctx.lead, lead_state=ctx.lead_state,
        stock_free=stock_free, customer_text=customer_text, db=ctx.db, first_reply=bool(decision.get("touch1")),
        inventory=inventory)


# 朱宇, 27 Oct 2026: "I'm on my way, I will be there in 10 minutes" -> "Ask for Nicole when you arrive" (Nicole is the AI;
# no one at the store is Nicole) and no one at the store was told he was coming.
_ON_THE_WAY = re.compile(r"\b(?:on my way|on the way|omw|heading (?:over|there|your way)|leaving now|"
                         r"(?:be|get) there in \d+|(?:i'?m|i am) (?:here+|outside|inside|in the parking lot|at (?:the )?entrance+|"
                         r"in (?:the|your) (?:office|showroom)|already (?:here|in)|at the (?:dealer|lot|store)))\b",
                         re.IGNORECASE)
_SENTENCE = re.compile(r"[^.!?\n]*[.!?]?\s*")
_ASK_FOR_ON_ARRIVAL = re.compile(r"\b[Aa]sk for [A-Z][a-z]+\b")
_ARRIVAL = re.compile(r"\b(?:arriv\w*|get here|come in|stop by|you'?re here|at the (?:front )?desk)\b", re.IGNORECASE)


# Betsy, 27 Oct 2026 meeting (the Tesla lead's first text: "...the 2021 Model 3 Standard Range Plus in Red Multi-Coat is
# here with 69,248 miles"): "I do want the year, make, model, price ... we don't need to give the miles - the customer
# has no reason to ask anything". The first text leaves the mileage out unless the lead form asked for it.
_MILEAGE = re.compile(r",?\s+(?:and\s+|with\s+(?:only\s+|just\s+)?)?(?:about\s+)?[\d,.]+\s?k?\s+miles(?:\s+on\s+it)?\b"
                      r"|\s*It has (?:about |only |just )?[\d,.]+\s?k?\s+miles(?: on it)?\.", re.IGNORECASE)


def without_mileage(text: str | None) -> str | None:
    if not text:
        return text
    return re.sub(r"\s+([.,!?])", r"\1", _MILEAGE.sub("", text))


def without_ask_for_assistant(text: str | None) -> str | None:
    """No "ask for Nicole when you arrive": the assistant isn't someone at the store."""
    if not text:
        return text
    parts = _SENTENCE.findall(text)
    kept = [p for p in parts if not (_ASK_FOR_ON_ARRIVAL.search(p) and _ARRIVAL.search(p))]
    if len(kept) == len(parts):
        return text
    return ("".join(kept).strip() + " Let the front desk know you're here for the vehicle.").strip()


async def _alert_arriving(db: DealerScopedDatabase, platform: Any, lead_id: str | None, customer_id: str | None,
                          text: str | None, turn_id: str) -> None:
    """The customer says they're on their way or here: staff are told at once to greet them."""
    if not lead_id or not text or not _ON_THE_WAY.search(text):
        return
    from upsell_agent.agent import crm_notes
    await crm_notes.write(db, lead_id=lead_id, kind="customer_arriving", key=f"arriving:{turn_id}", platform=platform,
                          customer_id=customer_id, text=(f"The customer says they're on the way / here: \"{text[:200]}\". "
                                                         "Please be ready to greet them."))
    await db.collection(AI_LEAD_STATE_COLLECTION).update_one({"lead_id": lead_id}, {"$set": {"staff_notice": {
        "at": clock.now(), "kind": "customer_arriving", "text": "The customer is on the way: please greet them."}}})


# Robby Torres, 27 Oct 2026: "I can give them 19k out the door ... you can confirm here if is ok then I can go there" -
# the AI can't agree a price (client, 21 Oct 2026: a price question is answered by inviting them in), and no one at the
# store saw the offer. A number they offer goes to staff at once; the reply is unchanged.
_PRICE_OFFER = re.compile(
    r"(?:\b(?:i can|i could|i'?ll|i will|i would|i'?d|we can|can you do|would you take|will you take|i can pay|offer)\b"
    r"[^.?!\n]{0,30}?\$?\s?\d{1,3}(?:[,.]?\d{3}|(?:\.\d)?\s?k)\b)"
    r"|(?:\$?\s?\d{1,3}(?:[,.]?\d{3}|(?:\.\d)?\s?k)\b[^.?!\n]{0,12}\b(?:out the door|otd|all in|cash)\b)", re.IGNORECASE)


async def _alert_price_offer(db: DealerScopedDatabase, platform: Any, lead_id: str | None, customer_id: str | None,
                             text: str | None, turn_id: str) -> None:
    """The customer names a price they'd pay: staff are told at once, with their words."""
    from upsell_agent.agent.lifecycle import is_lead_document
    if not lead_id or not text or is_lead_document(text) or not (m := _PRICE_OFFER.search(text)):
        return
    from upsell_agent.agent import crm_notes
    await crm_notes.write(db, lead_id=lead_id, kind="price_offer", key=f"price_offer:{turn_id}", platform=platform,
                          customer_id=customer_id, text=(f"The customer made a price offer ({m.group(0).strip()!r}): "
                                                         f"\"{text[:240]}\". The AI can't agree a price - a manager "
                                                         "please answer them."))
    await db.collection(AI_LEAD_STATE_COLLECTION).update_one({"lead_id": lead_id}, {"$set": {"staff_notice": {
        "at": clock.now(), "kind": "price_offer", "text": "The customer made a price offer: a manager please answer."}}})


# Mujahid Khan, 28 Oct 2026 (selling his G-Class for cash, came in once already): "How much u gonna pay?", "first check
# and then let me know - I don't wanna waste my time". The AI can't give a number for their car; a manager can.
from upsell_agent.agent.customer_hold import WANTS_TRADE_NUMBER as _WANTS_TRADE_NUMBER  # noqa: E402


async def _alert_trade_value(db: DealerScopedDatabase, platform: Any, lead_id: str | None, customer_id: str | None,
                             text: str | None, turn_id: str) -> None:
    """The customer wants a number for their own car: a manager is told at once, with their words."""
    if not lead_id or not text or not _WANTS_TRADE_NUMBER.search(text):
        return
    from upsell_agent.agent import crm_notes
    await crm_notes.write(db, lead_id=lead_id, kind="trade_value_asked", key=f"trade_value:{turn_id}", platform=platform,
                          customer_id=customer_id, text=(f"The customer wants a number for their car: \"{text[:240]}\". "
                                                         "The AI can't give one - a manager please call or text them."))
    await db.collection(AI_LEAD_STATE_COLLECTION).update_one({"lead_id": lead_id}, {"$set": {"staff_notice": {
        "at": clock.now(), "kind": "trade_value_asked", "text": "The customer wants a number for their car: a manager "
        "please answer."}}})


async def _alert_unsure(db: DealerScopedDatabase, platform: Any, lead_id: str | None, customer_id: str | None,
                        text: str | None, turn_id: str, result: dict[str, Any]) -> None:
    """Betsy, 27 Oct 2026 meeting: "if the AI doesn't know what to do it can't lie - escalation is better". When the
    AI's own replies were both turned down (wrong, a promise nobody keeps, a question left unanswered) the safe reply
    went out instead; a manager is told with the customer's words. The AI keeps the lead (the user's rule: it is
    never handed off or switched off without their OK)."""
    reason = str(result.get("fallback_reason") or "")
    if not lead_id or not text or not result.get("used_fallback") or "guard rejected" not in reason:
        return
    from upsell_agent.agent import crm_notes
    why = "; ".join(str(v) for v in ((result.get("guard_result") or {}).get("violations") or [])[:2])[:300]
    await crm_notes.write(db, lead_id=lead_id, kind="ai_unsure", key=f"ai_unsure:{turn_id}", platform=platform,
                          customer_id=customer_id, text=(
                              f"The AI wasn't sure how to answer \"{text[:240]}\" and sent a safe reply instead"
                              f"{f' ({why})' if why else ''}. A manager may want to answer this one; the AI keeps "
                              "the lead."))
    await db.collection(AI_LEAD_STATE_COLLECTION).update_one({"lead_id": lead_id}, {"$set": {"staff_notice": {
        "at": clock.now(), "kind": "ai_unsure", "text": "The AI wasn't sure how to answer: a manager may want to."}}})


async def _without_photo_claims(tracer: TurnTracer, ctx: TurnContext, reply: str | None, photo: MediaPick,
                                inbound_text: str | None, lead_id: str | None, customer_id: str | None) -> str | None:
    """Cathy Lanza, 27 Oct 2026: "Sure thing—here it is." went out with no photo (it failed the image check at send
    time, after the reply was written). No photo going: the reply never says one is, and when they asked for photos
    it says the team will send them and staff get a note to do it."""
    if photo.urls or not reply:
        return reply
    asked = asks_for_photos(inbound_text)
    fixed, dropped = drop_photo_claims(reply, asked_for_photos=asked)
    if not dropped:
        return reply
    photo.reasons.append(f"No photo is going, so the words saying one is were taken out (was: {reply[:120]!r}).")
    if asked and lead_id:
        from upsell_agent.agent import crm_notes
        await crm_notes.write(ctx.db, lead_id=lead_id, kind="photos_requested", key=f"photos:{tracer.turn_id}",
                              customer_id=customer_id, text=(
                                  "The customer asked for photos of the vehicle and the photo couldn't be sent "
                                  f"automatically. They were told the team will text photos shortly: please send them. "
                                  f"They wrote: \"{(inbound_text or '')[:200]}\""))
    return fixed


async def _short_links(tracer: TurnTracer, db: DealerScopedDatabase, text: str | None, lead_id: str | None,
                       settings: Any) -> str | None:
    """Betsy, 22 Oct 2026: every link goes out as a short AutoPulse link (agent/short_links.py)."""
    from upsell_agent.agent.short_links import shorten_links
    shortened, notes = await shorten_links(db, text, base=getattr(settings, "short_link_base_url", None),
                                           lead_id=lead_id)
    if notes:
        tracer.log.setdefault("short_links", []).extend(notes)
    return shortened


def _hands_off(result: dict[str, Any]) -> bool:
    return bool(result.get("flag_human")) or (result.get("decision") or {}).get("action") == "handoff"


def _handoff_reason(result: dict[str, Any]) -> str:
    if result.get("flag_human"):
        return "AI couldn't write a safe reply"
    decision = result.get("decision") or {}
    return next((r["why"] for r in decision.get("rules", []) if r["result"] == "fired"), "Customer asked for a person")


def _asked_slots(result: dict[str, Any], channel: str) -> list[str]:
    """What the reply that went out asked for: a template's own question, or
    the slots Decide chose to ask about or confirm."""
    draft = result.get("draft") or {}
    if result.get("used_template"):
        return list((draft.get("asks") or {}).get(channel, []))
    decision = result.get("decision") or {}
    return list(decision.get("slots", [])) if decision.get("action") in ("ask", "confirm", "answer") else []


def _after_hours_record(result: dict[str, Any]) -> dict | None:
    """The after-hours choice as this turn leaves it. An offer only counts when
    the AI-written reply (which carries it) went out, not a template."""
    plan = (result.get("decision") or {}).get("after_hours") or {}
    if plan.get("mode") == "offer" and result.get("used_template"):
        return None
    return plan.get("record")


def _human_contact_record(result: dict[str, Any]) -> dict | None:
    """PLAN_4 stream H: the call-or-text state as this turn leaves it. An offer only counts when the AI-written
    reply (which carries the question) went out, not a template - the same rule as _after_hours_record."""
    plan = (result.get("decision") or {}).get("human_contact") or {}
    if plan.get("mode") == human_contact.OFFER and result.get("used_template"):
        return None
    return plan.get("record")


def _visit_record(result: dict[str, Any], lead_state: dict | None = None) -> dict | None:
    """The visit-offer state as this turn leaves it (MASTER_PLAN_3 B4/B5). An
    offer only counts when the AI-written reply (which carries it) went out,
    not a template - the same rule as _after_hours_record. The day the customer
    asked for is theirs, not ours, so it is kept even then (PLAN_4 stream X3 item 3)."""
    plan = (result.get("decision") or {}).get("visit_plan") or {}
    if plan.get("fire") and result.get("used_template"):
        record = plan.get("record") or {}
        current = ((lead_state or {}).get("conversation") or {}).get("visit")
        if record.get("asked_day") and current is not None:
            return {**current, "asked_day": record["asked_day"], "asked_turn": record.get("asked_turn") or 0}
        return None
    offered = (result.get("draft") or {}).get("offered_times")
    if offered and not plan.get("record") and not result.get("used_template"):
        # agent/open_time_question.py put two times in place of "what day works?": the customer's pick books.
        current = ((lead_state or {}).get("conversation") or {}).get("visit") or {}
        return {**current, "offered_times": offered, "pending_pick": None,
                "attempts": int(current.get("attempts") or 0) + 1,
                "why": "Two times offered in place of an open \"what day works?\"."}
    return plan.get("record")


async def _update_lead_state(db: DealerScopedDatabase, lead_id: str | None, trigger: str,
                             sent: SendOutcome | None, result: dict[str, Any], *, lead_state: dict | None,
                             channel: str, shadow: bool, turn_id: str) -> None:
    """Lead status follows the turn (architecture §8.3): qualified when
    nothing is missing, handed off when the customer asked for a person or
    the AI couldn't write a safe reply. The conversation state
    (agent/conversation.py) is updated from what actually went out."""
    if not lead_id:
        return
    decision = result.get("decision") or {}
    draft = result.get("draft") or {}
    conversation = after_turn(
        load_conversation(lead_state),
        now=clock.now(),
        send_status=sent.status if sent else None,
        shadow=shadow,
        action=decision.get("action"),
        asked_slots=_asked_slots(result, channel),
        answered=list(draft.get("answered_questions") or []),
        new_questions=list((result.get("extraction") or {}).get("questions") or []),
        used_template=bool(result.get("used_template")),
        promises=list(draft.get("promises") or []),
        after_hours=_after_hours_record(result),
        visit=_visit_record(result, lead_state),
        shown_vins=list((draft.get("sms_vins") if channel == "sms" else draft.get("email_vins")) or []),
        # PLAN_4 stream X3: what each vehicle was shown as, and the shown vehicle the customer referred to.
        shown_details={r.get("vin"): r for r in (result.get("context_pack") or {}).get("inventory") or []
                       if r.get("vin")},
        focus_vin=((result.get("context_pack") or {}).get("referred_vehicle") or {}).get("vin"),
        channel=channel,
        not_interested_reason=(decision.get("not_interested") or {}).get("reason"),
        human_contact=_human_contact_record(result),
        asked_when_free=bool(decision.get("ask_when_free")),
        asked_delivery=(decision.get("not_interested") or {}).get("mode") == "ask_delivery",
        confirmed_fact=(decision.get("confirm") or {}).get("fact_id"),
        used_fallback=bool(result.get("used_fallback")),
    )
    fields: dict[str, Any] = {"conversation": conversation.model_dump(mode="json"), "last_turn_at": clock.now()}
    if sent is not None:
        fields["last_send_status"] = sent.status
        if sent.status == "sent":
            fields["last_outbound_at"] = clock.now()
            if trigger == "lead_created" and sent.latency_ms is not None:
                fields["first_reply_ms"] = sent.latency_ms
    if "reply_language" in decision:
        # Stream Q: the customer's language, for staff (agent/language.py); None means English.
        fields["customer_language"] = decision.get("reply_language") or "English"
    if decision.get("required_total") is not None:
        fields["required"] = {"filled": decision.get("required_filled"), "total": decision.get("required_total")}
    if _hands_off(result):
        # handoff_id ties this handoff to its staff check (scheduler/followups.py).
        reason = _handoff_reason(result) + (f" (the customer writes in {decision['reply_language']})"
                                            if decision.get("reply_language") else "")
        fields.update(status="handoff", status_reason=reason, status_at=clock.now(),
                      handoff_id=turn_id, staff_alert=None,
                      # PLAN_4 stream X3 item 4: no person's decision is pending - the AI may take it back to book.
                      # Not an upset customer any more (Betsy, 2 Nov 2026: "once it's manager review it's manager
                      # review" - a customer who isn't satisfied stays with the manager).
                      handoff_soft=bool(result.get("flag_human")))
        if not fields["handoff_soft"]:
            # The user, 3 Nov 2026 (Sierra, April Carman, Jeffry Turman): a lead handed to a person stays with people -
            # no holding replies, no taking it back when staff go quiet; a customer who asked for a person also
            # stays with people when staff move the status (events/handlers.py). Cleared when staff hand it back.
            said = " / ".join(str(m.get("text") or "") for m in (result.get("context_pack") or {}).get(
                "new_messages") or [])
            # `about`: what the lead went to a person for - a later message about the same thing isn't answered
            # (events/handlers.py, agent/loop_check.same_topic).
            fields["with_person"] = {"at": clock.now(), "reason": reason, "about": f"{reason} / {said}"[:800],
                                     "asked_for_person": reason.startswith("Customer asked for a person")}
        if sent is not None and sent.status == "sent":
            # The handoff reply counts as the first "passed to the team" notice.
            fields["last_handoff_notice_at"] = clock.now()
    elif decision.get("action") == "qualified":
        fields.update(status="qualified", status_reason="All required details collected", status_at=clock.now())
    elif decision.get("action") == "partly_qualified":
        why = next((r["why"] for r in decision.get("rules", []) if r["result"] == "fired"), "")
        fields.update(status="partly_qualified", status_reason=f"Passed to the team with what we have. {why}",
                      status_at=clock.now())
    await db.collection(AI_LEAD_STATE_COLLECTION).update_one(
        {"lead_id": lead_id},
        {"$set": fields, "$setOnInsert": {"lead_id": lead_id, "created_at": clock.now(),
                                          **({} if "status" in fields else {"status": "active"})}},
        upsert=True)
    if lead_id and fields.get("status") == "handoff" and not shadow:
        # Client, 8 Oct 2026: an escalation that needs a manager puts the lead into the CRM's Managerial Review, so
        # the CRM's one escalation flow (its follow-ups, its lists, the client's if/then rules) takes it from here.
        from upsell_agent.agent import crm_status, escalation
        if why := escalation.manager_escalation(fields.get("status_reason")):
            await crm_status.sync_status(db, lead_id, escalation.MANAGERIAL_REVIEW,
                                         reason=f"{fields['status_reason']}: {why}", event_kind="manager_escalation")
