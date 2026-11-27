"""Tests for calendar identity, deletion, dates and RFC 5545 wire formatting."""

import copy
import unittest

from ical import render_calendar


def entry(uid="meeting", **changes):
    record = {
        "id": 1,
        "timestamp": "2026-11-27T09:00:00+08:00",
        "duration": 3600,
        "data": {"title": "会议", "uid": uid},
        "_bucket_id": "aw-webui-schedule_Air",
    }
    record.update(changes)
    return record


def unfold(calendar):
    return calendar.replace("\r\n ", "").replace("\r\n\t", "")


def events(calendar):
    result = []
    current = None
    for line in unfold(calendar).split("\r\n"):
        if line == "BEGIN:VEVENT":
            current = []
        elif line == "END:VEVENT":
            result.append("\r\n".join(current))
            current = None
        elif current is not None:
            current.append(line)
    return result


def property_value(event, name):
    prefix = name + ":"
    return next(line[len(prefix) :] for line in event.split("\r\n") if line.startswith(prefix))


class CalendarTests(unittest.TestCase):
    def test_timed_event_uses_utc_and_keeps_original_uid(self):
        event = events(render_calendar([entry()]))[0]
        self.assertEqual(property_value(event, "UID"), "meeting")
        self.assertEqual(property_value(event, "DTSTART"), "20261127T010000Z")
        self.assertEqual(property_value(event, "DTEND"), "20261127T020000Z")
        self.assertEqual(property_value(event, "DTSTAMP"), "20261127T010000Z")

    def test_edit_preserves_uid_and_changes_displayed_content(self):
        before = entry()
        after = copy.deepcopy(before)
        after["timestamp"] = "2026-11-26T23:00:00+08:00"
        after["data"].update(title="补记羽毛球", notes="场地 B")
        old = events(render_calendar([before]))[0]
        new = events(render_calendar([after]))[0]
        self.assertEqual(property_value(old, "UID"), property_value(new, "UID"))
        self.assertEqual(property_value(new, "SUMMARY"), "补记羽毛球")
        self.assertEqual(property_value(new, "DESCRIPTION"), "场地 B")
        self.assertEqual(property_value(new, "DTSTART"), "20261126T150000Z")

    def test_historical_insert_is_present_beside_later_events(self):
        past = entry(uid="past", timestamp="2026-11-23T19:00:00+08:00")
        feed_events = events(render_calendar([entry(uid="future"), past]))
        self.assertEqual({property_value(event, "UID") for event in feed_events}, {"past", "future"})

    def test_uid_dedupe_prefers_first_source_without_mutating_records(self):
        local = entry()
        conflict = entry(data={"title": "旧冲突副本", "uid": "meeting"})
        records = [local, conflict, entry(uid="another")]
        original = copy.deepcopy(records)
        feed_events = events(render_calendar(records))
        self.assertEqual(len(feed_events), 2)
        self.assertNotIn("旧冲突副本", render_calendar(records))
        self.assertEqual(records, original)

    def test_distinct_uids_with_identical_content_are_kept(self):
        self.assertEqual(len(events(render_calendar([entry(uid="a"), entry(uid="b")]))), 2)

    def test_tombstone_anywhere_in_history_suppresses_all_live_versions(self):
        marker = entry(
            timestamp="2040-01-01T00:00:00Z",
            data={"uid": "meeting", "deleted": True},
            duration=0,
        )
        for records in ([entry(), marker], [marker, entry(), entry()]):
            self.assertEqual(events(render_calendar(records)), [])
        self.assertEqual(len(events(render_calendar([marker, entry(uid="survivor")]))), 1)

    def test_deleted_record_without_uid_is_not_a_live_event(self):
        record = entry(uid=None, data={"deleted": True, "title": "deleted"})
        self.assertEqual(events(render_calendar([record])), [])

    def test_all_day_zero_duration_restores_local_date_and_exclusive_next_day(self):
        record = entry(
            timestamp="2026-11-26T16:00:00Z",
            duration=0,
            data={"uid": "day", "title": "全天", "allDay": True},
        )
        event = events(render_calendar([record]))[0]
        self.assertEqual(property_value(event, "DTSTART;VALUE=DATE"), "20261127")
        self.assertEqual(property_value(event, "DTEND;VALUE=DATE"), "20261128")
        self.assertEqual(property_value(event, "DTSTAMP"), "20261126T160000Z")

    def test_multi_day_event_uses_calendar_date_end(self):
        record = entry(
            timestamp="2026-12-31T00:00:00+08:00",
            duration=2 * 86400,
            data={"uid": "trip", "title": "出行", "allDay": True},
        )
        event = events(render_calendar([record]))[0]
        self.assertEqual(property_value(event, "DTSTART;VALUE=DATE"), "20261231")
        self.assertEqual(property_value(event, "DTEND;VALUE=DATE"), "20270102")

    def test_all_day_dates_use_requested_business_timezone(self):
        record = entry(
            timestamp="2026-11-27T01:00:00Z",
            duration=0,
            data={"uid": "day", "title": "全天", "allDay": True},
        )
        event = events(render_calendar([record], timezone="America/New_York"))[0]
        self.assertEqual(property_value(event, "DTSTART;VALUE=DATE"), "20261126")

    def test_all_day_day_count_does_not_drift_at_daylight_saving(self):
        record = entry(
            timestamp="2026-03-08T00:00:00-05:00",
            duration=86400,
            data={"uid": "day", "title": "全天", "allDay": True},
        )
        event = events(render_calendar([record], timezone="America/New_York"))[0]
        self.assertEqual(property_value(event, "DTEND;VALUE=DATE"), "20260309")

    def test_timed_event_crosses_day_and_handles_z_timestamp_on_python39(self):
        record = entry(timestamp="2026-11-27T23:30:00Z", duration=5400)
        event = events(render_calendar([record]))[0]
        self.assertEqual(property_value(event, "DTEND"), "20261128T010000Z")

    def test_timed_duration_zero_is_an_instant_without_equal_dtend(self):
        event = events(render_calendar([entry(duration=0)]))[0]
        self.assertIn("DTSTART:", event)
        self.assertNotIn("DTEND", event)

    def test_positive_fractional_interval_cannot_emit_equal_start_and_end(self):
        event = events(render_calendar([entry(duration=0.1)]))[0]
        self.assertEqual(property_value(event, "DTEND"), "20261127T010001Z")

    def test_text_escaping_and_uid_prevent_property_injection(self):
        record = entry(
            data={
                "uid": "id\r\nBEGIN:VEVENT",
                "title": "中文,分号;斜线\\\r\n下一行",
                "notes": "说明\r第二行\n第三行",
            }
        )
        event = events(render_calendar([record]))[0]
        self.assertEqual(property_value(event, "UID"), "id\\nBEGIN:VEVENT")
        self.assertEqual(property_value(event, "SUMMARY"), "中文\\,分号\\;斜线\\\\\\n下一行")
        self.assertEqual(property_value(event, "DESCRIPTION"), "说明\\n第二行\\n第三行")
        self.assertEqual(len(events(render_calendar([record]))), 1)

    def test_chinese_and_emoji_fold_without_splitting_utf8_and_use_crlf(self):
        title = "中文🏸" * 60
        feed = render_calendar([entry(data={"uid": "long", "title": title})])
        physical_lines = feed.encode("utf-8").split(b"\r\n")
        self.assertTrue(any(line.startswith(b" ") for line in physical_lines))
        for line in physical_lines:
            self.assertLessEqual(len(line), 75)
            line.decode("utf-8")
        self.assertNotIn("\n", feed.replace("\r\n", ""))
        self.assertEqual(property_value(events(feed)[0], "SUMMARY"), title)
        self.assertTrue(feed.endswith("END:VCALENDAR\r\n"))

    def test_repeated_export_and_source_reordering_keep_bytes_stable(self):
        a, b = entry(uid="a"), entry(uid="b")
        self.assertEqual(render_calendar([a, b]), render_calendar([b, a]))
        self.assertEqual(render_calendar([a, b]), render_calendar([a, b]))

    def test_legacy_identity_survives_edits_and_replica_origin_suffix(self):
        old = entry(uid=None)
        changed = copy.deepcopy(old)
        changed["timestamp"] = "2020-01-02T12:00:00Z"
        changed["duration"] = 100
        changed["data"]["title"] = "修改后"
        changed["_bucket_id"] += "-synced-from-mini"
        old_uid = property_value(events(render_calendar([old]))[0], "UID")
        new_uid = property_value(events(render_calendar([changed]))[0], "UID")
        self.assertEqual(old_uid, new_uid)
        self.assertEqual(len(events(render_calendar([old, changed]))), 1)

    def test_legacy_origin_field_takes_precedence_over_snapshot_path(self):
        local = entry(uid=None)
        snapshot = copy.deepcopy(local)
        snapshot["_origin_bucket_id"] = local["_bucket_id"]
        snapshot["_bucket_id"] = "/Users/me/ActivityWatchSync/schedule/Air-conflict.json"
        snapshot["_snapshot_path"] = snapshot["_bucket_id"]
        self.assertEqual(render_calendar([local]), render_calendar([snapshot]))

    def test_legacy_event_ids_are_scoped_to_origin_bucket(self):
        local = entry(uid=None)
        remote = entry(uid=None, _bucket_id="aw-webui-schedule_mini")
        self.assertEqual(len(events(render_calendar([local, remote]))), 2)

    def test_missing_legacy_identity_fails_instead_of_publishing_fake_uid(self):
        for changes in ({"id": None}, {"id": ""}, {"id": True}, {"_bucket_id": None}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                render_calendar([entry(uid=None, **changes)])

    def test_invalid_visible_records_fail_instead_of_publishing_partial_feed(self):
        for changes in (
            {"timestamp": "broken"},
            {"timestamp": "2026-11-27T09:00:00"},
            {"duration": -1},
            {"duration": float("nan")},
            {"duration": float("inf")},
            {"duration": "3600"},
            {"data": {"title": "invalid\x00", "uid": "bad"}},
            {"data": {"title": "bad", "uid": "bad", "notes": 1}},
        ):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                render_calendar([entry(), entry(uid="bad", **changes)])

    def test_empty_calendar_is_valid_and_has_no_request_method(self):
        feed = render_calendar([])
        self.assertTrue(feed.startswith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"))
        self.assertEqual(events(feed), [])
        self.assertNotIn("METHOD:", feed)


if __name__ == "__main__":
    unittest.main()
