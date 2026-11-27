import copy
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).parent))
import server


LOCAL = "aw-webui-schedule_self"
GENERATION = LOCAL + "_generation-00000000-0000-4000-8000-000000000001"
PEER = "aw-webui-schedule_peer-synced-from-peer"


def event(uid="u", title="meeting", identifier=7, timestamp="2026-11-18T01:00:00Z"):
    return {"id": identifier, "timestamp": timestamp, "duration": 3600, "data": {"uid": uid, "title": title}}


def envelope(hostname, events, bucket_id=None):
    return {
        "version": 1, "hostname": hostname,
        "buckets": [{"id": bucket_id or server.SCHEDULE_PREFIX + hostname, "events": events}],
        "writtenAt": "2026-11-27T01:00:00Z",
    }


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.shared = self.root / "shared"
        self.cache = self.root / "cache"
        self.service = server.ScheduleService(snapshot_dir=self.shared, cache_dir=self.cache)
        self.events = {LOCAL: [event()]}
        self.error_for = set()
        self.service._aw_json = self.aw_json

    def tearDown(self):
        self.service.stop_polling()
        self.temporary.cleanup()

    def aw_json(self, resource):
        if resource in self.error_for:
            raise OSError("offline")
        if resource == "info":
            return {"hostname": "self"}
        if resource == "buckets/":
            return {bucket: {"id": bucket} for bucket in self.events}
        for bucket, events in self.events.items():
            if resource == "buckets/" + server.quote(bucket, safe="") + "/events?limit=-1":
                return copy.deepcopy(events)
        raise AssertionError(resource)

    def write_snapshot(self, name, payload, mtime=None):
        self.shared.mkdir(exist_ok=True)
        path = self.shared / name
        path.write_text(json.dumps(payload), encoding="utf-8")
        if mtime is not None:
            os.utime(path, (mtime, mtime))
        return path

    def test_full_local_export_includes_generations_tombstones_and_backdated_inserts(self):
        self.events[LOCAL] = [event(timestamp="2026-12-01T01:00:00Z"), event("old", "backdated", 8, "2020-01-01T01:00:00Z")]
        tombstone = {"id": 9, "timestamp": "2026-11-27T01:00:00Z", "duration": 0, "data": {"deleted": True, "uid": "deleted"}}
        self.events[GENERATION] = [tombstone]
        self.events[GENERATION + "-synced-from-peer"] = [event("replica")]
        self.events[LOCAL + "_generation-invalid"] = [event("invalid-generation")]
        self.events[PEER] = [event("peer")]
        self.assertTrue(self.service.refresh())
        payload = json.loads((self.shared / "self.json").read_text())
        self.assertEqual([bucket["id"] for bucket in payload["buckets"]], [LOCAL, GENERATION])
        self.assertEqual(payload["buckets"][0]["events"], self.events[LOCAL])
        self.assertEqual(payload["buckets"][1]["events"], [tombstone])
        self.assertNotIn("_bucket_id", payload["buckets"][0]["events"][0])
        self.assertIn("backdated", self.service.calendar()[0].decode())

    def test_same_contents_do_not_rewrite_snapshot_or_calendar_cache(self):
        self.assertTrue(self.service.refresh())
        path = self.shared / "self.json"
        os.utime(path, (12345, 12345))
        feed_path = self.service._feed_path
        os.utime(feed_path, (23456, 23456))
        before = path.read_bytes()
        self.assertTrue(self.service.refresh())
        self.assertEqual(path.read_bytes(), before)
        self.assertEqual(path.stat().st_mtime, 12345)
        self.assertEqual(feed_path.stat().st_mtime, 23456)

    def test_safe_hostname_filenames_are_distinct_and_stay_in_shared_directory(self):
        self.assertEqual(server.snapshot_filename("a/b"), "a%2Fb.json")
        self.assertNotEqual(server.snapshot_filename("a/b"), server.snapshot_filename("a%2Fb"))
        name = server.snapshot_filename("../../device")
        self.assertEqual((self.shared / name).parent, self.shared)
        with self.assertRaises(ValueError):
            server.snapshot_filename("")

    def test_atomic_write_keeps_old_complete_file_until_replace_and_cleans_failed_temporary(self):
        path = self.root / "atomic.json"
        path.write_text('{"old": true}', encoding="utf-8")
        replace = os.replace
        observed = []

        def inspect(source, destination):
            observed.append(json.loads(path.read_text()))
            self.assertEqual(json.loads(Path(source).read_text()), {"new": True})
            replace(source, destination)

        with patch.object(server.os, "replace", side_effect=inspect):
            server.atomic_write(path, '{"new": true}')
        self.assertEqual(observed, [{"old": True}])
        with patch.object(server.os, "replace", side_effect=OSError("disk failure")):
            with self.assertRaises(OSError):
                server.atomic_write(path, '{"bad": true}')
        self.assertEqual(json.loads(path.read_text()), {"new": True})
        self.assertEqual(list(self.root.glob("*.tmp")), [])
        self.assertEqual(list(self.root.glob(".*.tmp")), [])

    def test_missing_directory_is_silent_and_does_not_create_a_snapshot_on_read(self):
        self.assertEqual(self.service.read_snapshots(), {"snapshots": [], "warnings": []})
        self.assertFalse(self.shared.exists())

    def test_snapshot_order_is_newest_first_with_a_stable_tie_break_and_source_paths(self):
        newest = self.write_snapshot("peer-conflict-new.json", envelope("peer", [event("p", "new")]), 300)
        old = self.write_snapshot("peer.json", envelope("peer", [event("p", "old")]), 200)
        same = self.write_snapshot("another.json", envelope("another", [event("a")]), 300)
        response = self.service.read_snapshots()
        self.assertEqual([item["path"] for item in response["snapshots"]], [str(same), str(newest), str(old)])
        record = response["snapshots"][1]["records"][0]
        self.assertEqual(record["_bucket_id"], str(newest))
        self.assertEqual(record["_snapshot_path"], str(newest))
        self.assertEqual(record["_origin_bucket_id"], "aw-webui-schedule_peer")
        self.assertEqual(record["timestamp"], "2026-11-18T01:00:00Z")

    def test_invalid_files_are_skipped_independently(self):
        self.write_snapshot("valid.json", envelope("peer", [event("peer")]))
        self.write_snapshot("bad.json", {"version": 999})
        (self.shared / "half.json").write_text('{"version":', encoding="utf-8")
        self.write_snapshot("replica.json", envelope("peer", [event()], PEER))
        response = self.service.read_snapshots()
        self.assertEqual(len(response["snapshots"]), 1)
        self.assertEqual(len(response["warnings"]), 3)

    def test_malformed_record_invalidates_its_file_without_hiding_other_sources(self):
        bad = event()
        bad["duration"] = -1
        self.write_snapshot("bad.json", envelope("peer", [event(), bad]))
        self.write_snapshot("good.json", envelope("other", [event("good")]))
        self.assertEqual(len(self.service.read_snapshots()["snapshots"]), 1)

    def test_local_then_snapshot_then_transition_replica_precedence(self):
        self.events[LOCAL] = [event("same", "local wins")]
        self.events[PEER] = [event("same", "replica loses"), event("peer", "old replica", 9)]
        self.write_snapshot("peer.json", envelope("peer", [event("same", "snapshot loses"), event("peer", "snapshot wins", 9)]))
        self.assertTrue(self.service.refresh())
        body = self.service.calendar()[0].decode()
        self.assertIn("SUMMARY:local wins", body)
        self.assertIn("SUMMARY:snapshot wins", body)
        self.assertNotIn("replica loses", body)
        self.assertNotIn("snapshot loses", body)
        self.assertNotIn("old replica", body)

    def test_conflict_tombstone_suppresses_local_and_replica_live_versions(self):
        tombstone = {"id": 9, "timestamp": "2026-11-27T01:00:00Z", "duration": 0, "data": {"deleted": True, "uid": "u"}}
        self.write_snapshot("peer.json", envelope("peer", [event()]), 200)
        self.write_snapshot("peer-conflict.json", envelope("peer", [tombstone]), 100)
        self.events[PEER] = [event()]
        self.assertTrue(self.service.refresh())
        self.assertNotIn("BEGIN:VEVENT", self.service.calendar()[0].decode())

    def test_local_read_failure_never_overwrites_snapshot_or_complete_feed(self):
        self.assertTrue(self.service.refresh())
        before = (self.shared / "self.json").read_bytes()
        body, etag = self.service.calendar()
        self.error_for.add("buckets/" + LOCAL + "/events?limit=-1")
        self.events[GENERATION] = [event("new")]
        self.assertFalse(self.service.refresh())
        self.assertEqual((self.shared / "self.json").read_bytes(), before)
        self.assertEqual(self.service.calendar(), (body, etag))

    def test_replica_failure_still_exports_complete_local_snapshot_but_keeps_feed(self):
        self.assertTrue(self.service.refresh())
        old_feed = self.service.calendar()
        self.events[LOCAL].append(event("new", "new local", 10))
        self.events[PEER] = [event("peer")]
        self.error_for.add("buckets/" + PEER + "/events?limit=-1")
        self.assertFalse(self.service.refresh())
        payload = json.loads((self.shared / "self.json").read_text())
        self.assertEqual(len(payload["buckets"][0]["events"]), 2)
        self.assertEqual(self.service.calendar(), old_feed)

    def test_bad_snapshot_keeps_previous_complete_feed_and_cache_survives_restart(self):
        peer = self.write_snapshot("peer.json", envelope("peer", [event("peer")]))
        self.assertTrue(self.service.refresh())
        before = self.service.calendar()
        peer.write_text("broken", encoding="utf-8")
        self.assertFalse(self.service.refresh())
        self.assertEqual(self.service.calendar(), before)
        restarted = server.ScheduleService(snapshot_dir=self.shared, cache_dir=self.cache)
        self.assertEqual(restarted.calendar(), before)
        restarted._aw_json = lambda _: (_ for _ in ()).throw(OSError("offline"))
        self.assertFalse(restarted.refresh())
        self.assertEqual(restarted.calendar(), before)

    def test_missing_previous_host_keeps_feed_but_removing_one_conflict_copy_is_safe(self):
        one = self.write_snapshot("peer.json", envelope("peer", [event("peer")]))
        two = self.write_snapshot("peer-conflict.json", envelope("peer", [event("peer")]))
        self.assertTrue(self.service.refresh())
        one.unlink()
        self.assertTrue(self.service.refresh())
        before = self.service.calendar()
        two.unlink()
        self.assertFalse(self.service.refresh())
        self.assertEqual(self.service.calendar(), before)

    def test_failed_first_refresh_has_no_calendar_instead_of_an_empty_feed(self):
        self.error_for.add("info")
        self.assertFalse(self.service.refresh())
        self.assertEqual(self.service.calendar(), (None, None))
        self.assertFalse(self.service.status()["ready"])

    def test_restart_retains_missing_peer_instead_of_publishing_apparent_deletion(self):
        peer = self.write_snapshot("peer.json", envelope("peer", [event("peer", "peer meeting")]))
        self.assertTrue(self.service.refresh())
        before = self.service.calendar()
        peer.unlink()
        restarted = server.ScheduleService(snapshot_dir=self.shared, cache_dir=self.cache)
        restarted._aw_json = self.aw_json
        self.assertFalse(restarted.refresh())
        self.assertEqual(restarted.calendar(), before)
        self.assertIn(b"peer meeting", restarted.calendar()[0])

    def test_failed_cache_persistence_keeps_previous_feed_and_source_manifest(self):
        self.assertTrue(self.service.refresh())
        before = self.service.calendar()
        peer = self.write_snapshot("peer.json", envelope("peer", [event("peer")]))
        real_write = server.atomic_write
        def fail_cache(path, content):
            if Path(path) == self.service._feed_path:
                raise OSError("disk full")
            return real_write(path, content)
        with patch.object(server, "atomic_write", side_effect=fail_cache):
            self.assertFalse(self.service.refresh())
        self.assertEqual(self.service.calendar(), before)
        cache = json.loads(self.service._feed_path.read_text())
        self.assertNotIn("peer", cache["sourceHosts"])
        self.assertTrue(peer.exists())

    def test_refreshes_are_serialized_and_later_request_reads_new_state(self):
        first_started = threading.Event()
        release = threading.Event()
        calls = []
        original = self.service._read_bucket

        def read(bucket):
            events = original(bucket)
            calls.append(events)
            if len(calls) == 1:
                first_started.set()
                release.wait(2)
            return events

        self.service._read_bucket = read
        results = []
        first = threading.Thread(target=lambda: results.append(self.service.refresh()))
        second = threading.Thread(target=lambda: results.append(self.service.refresh()))
        first.start()
        self.assertTrue(first_started.wait(2))
        self.events[LOCAL] = [event("u", "latest")]
        second.start()
        time.sleep(0.02)
        self.assertEqual(len(calls), 1)
        release.set()
        first.join(2)
        second.join(2)
        self.assertFalse(first.is_alive())
        self.assertFalse(second.is_alive())
        self.assertEqual(results, [True, True])
        self.assertIn("SUMMARY:latest", self.service.calendar()[0].decode())


class HTTPTests(ServiceTests):
    # Reuse fixture helpers, but avoid running the complete core suite twice.
    def setUp(self):
        super().setUp()
        self.http = server.create_http_server(self.service, port=0)
        self.thread = threading.Thread(target=self.http.serve_forever, daemon=True)
        self.thread.start()
        self.base = "http://127.0.0.1:" + str(self.http.server_port)

    def tearDown(self):
        self.http.shutdown()
        self.http.server_close()
        self.thread.join(2)
        super().tearDown()

    def request(self, path, method="GET", headers=None):
        request = Request(self.base + path, method=method, headers=headers or {})
        try:
            return urlopen(request, timeout=3)
        except HTTPError as error:
            return error

    def test_endpoints_return_status_snapshots_and_read_only_calendar_with_etag(self):
        with self.request("/schedule.ics") as response:
            self.assertEqual(response.status, 503)
        with self.request("/api/refresh", "POST", {"Origin": "http://127.0.0.1:5600"}) as response:
            self.assertEqual(response.status, 200)
            self.assertTrue(json.loads(response.read())["ok"])
            self.assertEqual(response.headers["Access-Control-Allow-Origin"], "http://127.0.0.1:5600")
        with self.request("/api/status") as response:
            status = json.loads(response.read())
            self.assertTrue(status["ready"])
            self.assertEqual(status["subscriptionUrl"], self.base + "/schedule.ics")
        with self.request("/api/snapshots") as response:
            self.assertEqual(len(json.loads(response.read())["snapshots"]), 1)
        with self.request("/schedule.ics") as response:
            self.assertEqual(response.status, 200)
            self.assertEqual(response.headers["Content-Type"], "text/calendar; charset=utf-8")
            self.assertIn(b"BEGIN:VEVENT", response.read())
            etag = response.headers["ETag"]
        with self.request("/schedule.ics", headers={"If-None-Match": etag}) as response:
            self.assertEqual(response.status, 304)
            self.assertEqual(response.read(), b"")

    def test_cors_and_dns_rebinding_are_rejected_without_refreshing(self):
        with patch.object(self.service, "refresh") as refresh:
            with self.request("/api/refresh", "POST", {"Origin": "https://untrusted.example"}) as response:
                self.assertEqual(response.status, 403)
                self.assertIsNone(response.headers.get("Access-Control-Allow-Origin"))
            with self.request("/api/snapshots", headers={"Host": "untrusted.example:" + str(self.http.server_port)}) as response:
                self.assertEqual(response.status, 403)
            refresh.assert_not_called()

    def test_preflight_and_extra_origin_configuration(self):
        with self.request("/api/refresh", "OPTIONS", {
            "Origin": "http://localhost:5600", "Access-Control-Request-Headers": "content-type",
        }) as response:
            self.assertEqual(response.status, 204)
            self.assertIn("POST", response.headers["Access-Control-Allow-Methods"])

    def test_failed_refresh_returns_503_and_does_not_clear_an_existing_calendar(self):
        self.assertTrue(self.service.refresh())
        original = self.service.calendar()[0]
        self.error_for.add("info")
        with self.request("/api/refresh", "POST") as response:
            self.assertEqual(response.status, 503)
            self.assertFalse(json.loads(response.read())["ok"])
        with self.request("/schedule.ics") as response:
            self.assertEqual(response.status, 200)
            self.assertEqual(response.read(), original)

    def test_snapshot_read_does_not_query_aw(self):
        with patch.object(self.service, "_aw_json") as query:
            with self.request("/api/snapshots") as response:
                self.assertEqual(response.status, 200)
                self.assertEqual(json.loads(response.read()), {"snapshots": [], "warnings": []})
            query.assert_not_called()

    def test_head_returns_feed_headers_without_a_response_body(self):
        self.assertTrue(self.service.refresh())
        body, etag = self.service.calendar()
        with self.request("/schedule.ics", "HEAD") as response:
            self.assertEqual(response.status, 200)
            self.assertEqual(response.headers["Content-Type"], "text/calendar; charset=utf-8")
            self.assertEqual(int(response.headers["Content-Length"]), len(body))
            self.assertEqual(response.headers["ETag"], etag)
            self.assertEqual(response.read(), b"")


# The HTTP class inherits fixture helpers, not the service test cases.
for _name in list(ServiceTests.__dict__):
    if _name.startswith("test_") and _name not in HTTPTests.__dict__:
        setattr(HTTPTests, _name, None)


if __name__ == "__main__":
    unittest.main()
