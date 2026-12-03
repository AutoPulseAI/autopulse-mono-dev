"""Event payloads the platform sends (architecture §11). These are the
contract with aidmvcs-be-dev: change them only after agreeing with the
platform side (TEAM_SPLIT.md, "Contracts, not code").

Event ID rules (MASTER_PLAN_1 Stage 0): `lead-created` uses the Lead ID,
`inbound-message` uses the platform's Email record ID. Both are stable, so a
retried event is recognised as a duplicate.
"""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

Channel = Literal["sms", "email"]


class BaseEvent(BaseModel):
    event_id: str = Field(min_length=1)
    dealer_id: str = Field(min_length=1)


class LeadCreatedEvent(BaseEvent):
    lead_id: str = Field(min_length=1)
    customer_id: str = Field(min_length=1)
    channel: Channel
    # Set by the platform when the dealer's AI mode is `shadow` (Stage 13).
    shadow: bool = False


class InboundMessageEvent(BaseEvent):
    customer_id: str = Field(min_length=1)
    lead_id: str | None = None
    channel: Channel
    message_id: str = Field(min_length=1)
    text: str
    received_at: datetime
    shadow: bool = False
    # PLAN_4 stream X3 item 10: the CRM saw auto-responder headers on this email (agent/auto_reply.py).
    auto_reply: bool = False

    @field_validator("text", mode="before")
    @classmethod
    def _readable(cls, value: object) -> object:
        """An email arrives as the words the customer wrote, not its HTML or the quoted older message (live,
        23 Oct 2026)."""
        if not isinstance(value, str):
            return value
        from upsell_agent.agent.email_text import plain_text
        from upsell_agent.agent.raw_email import is_raw, readable
        if is_raw(value):
            # Dominick Telesco, 2 Nov 2026: the raw email source arrived as his message (agent/raw_email.py).
            return plain_text(readable(value)) or readable(value)
        return plain_text(value) or value


class LeadPausedEvent(BaseEvent):
    lead_id: str = Field(min_length=1)
    reason: str | None = None


class LeadResumedEvent(BaseEvent):
    lead_id: str = Field(min_length=1)


class BookingChangedEvent(BaseEvent):
    """Staff cancelled or moved the lead's booking in the CRM (`PUT /api/booking`, or the status screen taking
    the lead off "Appointment Booked"), PLAN_4 stream S. The AI re-reads the booking itself; `change` only says
    what staff did. Not sent for the AI's own booking changes."""
    lead_id: str = Field(min_length=1)
    booking_id: str | None = None
    # PLAN_4 stream X2: "confirmed" - staff confirmed it (a phone call; Omnichannel PDF §8 "Human phone confirmation").
    change: Literal["cancelled", "moved", "confirmed"]


class VisitRemovedEvent(BaseEvent):
    lead_id: str = Field(min_length=1)
    checked_in_at: datetime | None = None


# URL segment -> (worker job name, payload model)
EVENT_TYPES: dict[str, tuple[str, type[BaseEvent]]] = {
    "lead-created": ("handle_lead_created", LeadCreatedEvent),
    "inbound-message": ("handle_inbound_message", InboundMessageEvent),
    "lead-paused": ("handle_lead_paused", LeadPausedEvent),
    "lead-resumed": ("handle_lead_resumed", LeadResumedEvent),
    "booking-changed": ("handle_booking_changed", BookingChangedEvent),
    "visit-removed": ("handle_visit_removed", VisitRemovedEvent),
}
