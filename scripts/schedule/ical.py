"""Render the merged ActivityWatch schedule as a read-only iCalendar feed.

The caller supplies records in source-preference order.  Tombstones are read
across the complete history before duplicate live records are selected.
"""

import hashlib
import json
import math
from datetime import datetime, timedelta, timezone as datetime_timezone
from typing import Any, Dict, Iterable, Optional
from zoneinfo import ZoneInfo


UTC = datetime_timezone.utc


def _record_data(record: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(record, dict) or not isinstance(record.get("data"), dict):
        raise ValueError("schedule records must be objects containing data")
    return record["data"]


def _logical_uid(data: Dict[str, Any]) -> Optional[str]:
    uid = data.get("uid")
    return uid if isinstance(uid, str) and uid.strip() else None


def _event_uid(record: Dict[str, Any], data: Dict[str, Any]) -> str:
    uid = _logical_uid(data)
    if uid is not None:
        return uid
    event_id = record.get("id")
    if (
        isinstance(event_id, bool)
        or not isinstance(event_id, (int, str))
        or (isinstance(event_id, str) and not event_id.strip())
    ):
        raise ValueError("a legacy schedule entry requires an immutable event id")
    origin = record.get("_origin_bucket_id") or record.get("_bucket_id")
    if not isinstance(origin, str) or not origin.strip():
        raise ValueError("a legacy schedule entry requires its origin bucket")
    origin = origin.split("-synced-from-", 1)[0]
    identity = json.dumps([origin, event_id], ensure_ascii=False, separators=(",", ":"))
    digest = hashlib.sha256(identity.encode("utf-8")).hexdigest()
    return "legacy-" + digest + "@activitywatch"


def _start_time(record: Dict[str, Any]) -> datetime:
    value = record.get("timestamp")
    if isinstance(value, datetime):
        start = value
    elif isinstance(value, str):
        try:
            start = datetime.fromisoformat(
                value[:-1] + "+00:00" if value.endswith("Z") else value
            )
        except ValueError as error:
            raise ValueError("invalid schedule timestamp") from error
    else:
        raise ValueError("a schedule timestamp must be an ISO datetime")
    if start.tzinfo is None or start.utcoffset() is None:
        raise ValueError("a schedule timestamp must include a timezone")
    return start.astimezone(UTC)


def _duration(record: Dict[str, Any]) -> float:
    value = record.get("duration", 0)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("schedule duration must be a nonnegative number")
    seconds = float(value)
    if not math.isfinite(seconds) or seconds < 0:
        raise ValueError("schedule duration must be finite and nonnegative")
    return seconds


def _utc_text(value: datetime) -> str:
    return value.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")


def _escape_text(value: str) -> str:
    if any(ord(char) < 32 and char not in "\r\n\t" for char in value):
        raise ValueError("iCalendar text contains an unsupported control character")
    return (
        value.replace("\r\n", "\n")
        .replace("\r", "\n")
        .replace("\\", "\\\\")
        .replace("\n", "\\n")
        .replace(";", "\\;")
        .replace(",", "\\,")
    )


def _fold_line(line: str) -> str:
    # A continuation's leading space counts toward the 75-octet limit.
    # Iterating characters keeps UTF-8 code points intact on physical lines.
    parts = []
    current = ""
    octets = 0
    for char in line:
        size = len(char.encode("utf-8"))
        if octets + size > 75:
            parts.append(current)
            current = " "
            octets = 1
        current += char
        octets += size
    parts.append(current)
    return "\r\n".join(parts)


def render_calendar(
    records: Iterable[Dict[str, Any]], timezone: str = "Asia/Shanghai"
) -> str:
    """Return a complete RFC 5545 calendar, or fail before publishing it.

    Existing ``data.uid`` values survive edits.  Legacy identities are derived
    exclusively from the origin bucket and immutable event id.  Unknown dates,
    durations or identities raise ``ValueError`` so the HTTP service can retain
    its last successful feed instead of publishing apparent deletions.
    """
    calendar_timezone = ZoneInfo(timezone)
    records = list(records)
    deleted = {
        uid
        for record in records
        for data in [_record_data(record)]
        for uid in [_logical_uid(data)]
        if data.get("deleted") is True and uid is not None
    }
    selected = {}
    for record in records:
        data = _record_data(record)
        title = data.get("title")
        if (
            data.get("deleted") is True
            or not isinstance(title, str)
            or not title
            or _logical_uid(data) in deleted
        ):
            continue
        uid = _event_uid(record, data)
        if uid not in selected:
            selected[uid] = record

    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//ActivityWatch//Schedule//EN",
        "CALSCALE:GREGORIAN",
        "X-WR-CALNAME:ActivityWatch Schedule",
    ]
    # Source order chooses the winner; UID order keeps the published feed stable.
    for uid, record in sorted(selected.items()):
        data = _record_data(record)
        start = _start_time(record)
        seconds = _duration(record)
        lines.extend(
            [
                "BEGIN:VEVENT",
                "UID:" + _escape_text(uid),
                # No wall-clock export time: repeated reads are byte-identical.
                "DTSTAMP:" + _utc_text(start),
            ]
        )
        if data.get("allDay") is True:
            start_date = start.astimezone(calendar_timezone).date()
            # All-day durations denote whole calendar days; existing entries
            # use duration=0 for one day.  Advance dates independently of DST.
            days = max(1, math.ceil(seconds / 86400))
            end_date = start_date + timedelta(days=days)
            lines.extend(
                [
                    "DTSTART;VALUE=DATE:" + start_date.strftime("%Y%m%d"),
                    "DTEND;VALUE=DATE:" + end_date.strftime("%Y%m%d"),
                ]
            )
        else:
            lines.append("DTSTART:" + _utc_text(start))
            if seconds > 0:
                end = start + timedelta(seconds=seconds)
                # RFC 5545 datetimes have second precision.  Round an end up
                # rather than emit an invalid zero-length positive interval.
                if end.microsecond:
                    end = end.replace(microsecond=0) + timedelta(seconds=1)
                lines.append("DTEND:" + _utc_text(end))
            # A timed entry with duration=0 is an instant; omit DTEND.
        lines.append("SUMMARY:" + _escape_text(data["title"]))
        notes = data.get("notes")
        if notes is not None and not isinstance(notes, str):
            raise ValueError("schedule notes must be text")
        if notes:
            lines.append("DESCRIPTION:" + _escape_text(notes))
        lines.append("END:VEVENT")
    lines.append("END:VCALENDAR")
    return "\r\n".join(_fold_line(line) for line in lines) + "\r\n"
