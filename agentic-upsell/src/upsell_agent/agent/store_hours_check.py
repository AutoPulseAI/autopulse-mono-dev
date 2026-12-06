import re
from datetime import datetime, timedelta
from typing import Any

from upsell_agent.integrations.dealer_profile import (
    WEEKDAYS,
    DealerProfile,
    format_time,
    parse_time,
)

_DAY = r"(today|tonight|this\s+(?:morning|afternoon|evening)|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|hoy|ma[ñn]ana|lunes|martes|mi[ée]rcoles|jueves|viernes|s[áa]bado|domingo)"
_CLOCK = r"(\d{1,2}(?::\d{2})?\s*(?:[ap]\.?\s?m\.?))"
_SENTENCE = re.compile(r"[^.?!\n]+[.?!\n]?")
_DAY_RE = re.compile(r"\b" + _DAY + r"\b", re.IGNORECASE)
_CLOCK_RE = re.compile(r"\b" + _CLOCK, re.IGNORECASE)
_HOURS_WORDS = re.compile(r"\b(?:until|till|til|close|closes|closing|open|opens|hasta|cierra|abre)\b", re.IGNORECASE)
_SPANISH = {"lunes": 0, "martes": 1, "miercoles": 2, "miércoles": 2, "jueves": 3, "viernes": 4, "sabado": 5,
            "sábado": 5, "domingo": 6}


def _day_offset(word: str, today: int) -> int | None:
    w = re.sub(r"\s+", " ", word.lower())
    if w in ("today", "tonight", "hoy") or w.startswith("this "):
        return 0
    if w in ("tomorrow", "mañana", "manana"):
        return 1
    if w in _SPANISH:
        index = _SPANISH[w]
    else:
        if w not in WEEKDAYS:
            return None
        index = WEEKDAYS.index(w)
    return (index - today) % 7


def closed_times(text: str, dealer: DealerProfile, now: datetime, customer_said: str = "") -> list[str]:
    local = now.astimezone(dealer.tz)
    said = {m.group(1).replace(" ", "").lower() for m in _CLOCK_RE.finditer(customer_said or "")}
    found: list[str] = []
    for sentence in _SENTENCE.findall(text or ""):
        current: int | None = None
        for token in re.finditer(_DAY_RE.pattern + "|" + _CLOCK_RE.pattern, sentence, re.IGNORECASE):
            if token.group(1):
                current = _day_offset(token.group(1), local.weekday())
                continue
            raw = token.group(2)
            if current is None or raw.replace(" ", "").lower() in said:
                continue
            at = parse_time(re.sub(r"\.", "", raw))
            if at is None:
                continue
            day = local.date() + timedelta(days=current)
            name = WEEKDAYS[day.weekday()].capitalize()
            if not dealer.hours_known:
                found.append(f"{name} {format_time(at)} (the store has no hours set, so no times can be offered)")
                continue
            hours = dealer.hours.get(day.weekday())
            if not hours:
                found.append(f"{name} {format_time(at)} (closed on {name})")
            elif not hours[0] <= at <= hours[1] or (at == hours[1] and not _HOURS_WORDS.search(
                    sentence[max(0, token.start() - 25):token.start()])):
                found.append(f"{name} {format_time(at)} (open {format_time(hours[0])} to {format_time(hours[1])})")
    return found


def violations(draft: dict[str, Any], dealer: DealerProfile, now: datetime, customer_said: str = "") -> list[str]:
    out = []
    for name, key in (("SMS", "sms_text"), ("email", "email_body")):
        bad = closed_times(str(draft.get(key) or ""), dealer, now, customer_said)
        if bad:
            out.append(f"the {name} offers a time the store is closed: {', '.join(bad)} - offer only the times in "
                       "visit_offer, or ask which day and time suit them")
    return out
