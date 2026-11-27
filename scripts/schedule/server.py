#!/usr/bin/env python3
"""Local JSON snapshot transport and read-only calendar feed for ActivityWatch.

The shared directory contains JSON only. All database access goes through the
running AW server's read-only HTTP API; this program never starts an AW server.
"""

import argparse
import copy
import datetime as dt
import hashlib
import json
import logging
import math
import os
from pathlib import Path
import re
import signal
import socket
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote, urlsplit
from urllib.request import Request, urlopen

from ical import render_calendar


LOG = logging.getLogger("aw-schedule")
SCHEDULE_PREFIX = "aw-webui-schedule_"
GENERATION_UUID = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"
)
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}


def utc_now():
    return dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")


def is_local_schedule_bucket(bucket_id, local_id):
    if bucket_id == local_id:
        return True
    prefix = local_id + "_generation-"
    return bucket_id.startswith(prefix) and bool(GENERATION_UUID.fullmatch(bucket_id[len(prefix):]))


def snapshot_filename(hostname):
    # Encoding is injective, so distinct hostnames cannot overwrite one another.
    if not isinstance(hostname, str) or not hostname.strip():
        raise ValueError("AW did not return a valid hostname")
    return quote(hostname, safe="") + ".json"


def atomic_write(path, content):
    """Replace a UTF-8 file without exposing partially written JSON or ICS."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", newline="", dir=str(path.parent),
            prefix="." + path.name + ".", suffix=".tmp", delete=False,
        ) as stream:
            temporary = Path(stream.name)
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(str(temporary), str(path))
        temporary = None
    finally:
        if temporary is not None:
            try:
                temporary.unlink()
            except FileNotFoundError:
                pass


def validate_event(event):
    if not isinstance(event, dict):
        raise ValueError("event must be an object")
    timestamp = event.get("timestamp")
    if not isinstance(timestamp, str):
        raise ValueError("event timestamp must be an ISO string")
    try:
        parsed = dt.datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
    except ValueError as error:
        raise ValueError("invalid event timestamp") from error
    if parsed.tzinfo is None:
        raise ValueError("event timestamp must contain a timezone")
    duration = event.get("duration")
    if isinstance(duration, bool) or not isinstance(duration, (int, float)):
        raise ValueError("event duration must be a number")
    if not math.isfinite(duration) or duration < 0:
        raise ValueError("invalid event duration")
    data = event.get("data")
    if not isinstance(data, dict):
        raise ValueError("event data must be an object")
    if "id" in event and (
        isinstance(event["id"], bool) or not isinstance(event["id"], int) or event["id"] < 0
    ):
        raise ValueError("invalid event id")
    for field in ("uid", "title", "notes"):
        if field in data and not isinstance(data[field], str):
            raise ValueError("invalid event " + field)
    for field in ("deleted", "allDay"):
        if field in data and not isinstance(data[field], bool):
            raise ValueError("invalid event " + field)
    if data.get("deleted") is True:
        if not data.get("uid", "").strip():
            raise ValueError("tombstone requires a uid")
    elif not isinstance(data.get("title"), str):
        raise ValueError("live event requires a title")
    return {
        key: copy.deepcopy(event[key])
        for key in ("id", "timestamp", "duration", "data") if key in event
    }


def parse_snapshot(payload, path):
    if not isinstance(payload, dict) or payload.get("version") != 1:
        raise ValueError("unsupported snapshot format")
    hostname = payload.get("hostname")
    snapshot_filename(hostname)
    buckets = payload.get("buckets")
    if not isinstance(buckets, list):
        raise ValueError("snapshot buckets must be a list")
    records = []
    seen_buckets = set()
    for bucket in buckets:
        if not isinstance(bucket, dict) or not isinstance(bucket.get("id"), str):
            raise ValueError("invalid snapshot bucket")
        bucket_id = bucket["id"]
        if not is_local_schedule_bucket(bucket_id, SCHEDULE_PREFIX + hostname):
            raise ValueError("snapshot contains a non-local schedule bucket")
        if bucket_id in seen_buckets:
            raise ValueError("duplicate snapshot bucket")
        seen_buckets.add(bucket_id)
        if not isinstance(bucket.get("events"), list):
            raise ValueError("snapshot events must be a list")
        for event in bucket["events"]:
            record = validate_event(event)
            record.update({
                "_bucket_id": str(path), "_snapshot_path": str(path),
                "_origin_bucket_id": bucket_id,
            })
            records.append(record)
    return hostname, records


def default_cache_dir():
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Caches" / "activitywatch" / "schedule"
    if os.name == "nt":
        return Path(os.environ.get("LOCALAPPDATA", str(Path.home() / "AppData" / "Local"))) / "ActivityWatch" / "schedule"
    return Path(os.environ.get("XDG_CACHE_HOME", str(Path.home() / ".cache"))) / "activitywatch" / "schedule"


class ScheduleService:
    def __init__(
        self, aw_url="http://127.0.0.1:5600", snapshot_dir=None, cache_dir=None,
        timezone="Asia/Shanghai", subscription_url="http://127.0.0.1:5601/schedule.ics",
        timeout=5,
    ):
        parsed = urlsplit(aw_url)
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            raise ValueError("aw-url must be an HTTP or HTTPS server URL")
        self.aw_url = aw_url.rstrip("/")
        if self.aw_url.endswith("/api/0"):
            self.aw_url = self.aw_url[:-6]
        self.aw_origin = "{}://{}".format(parsed.scheme, parsed.netloc)
        self.snapshot_dir = Path(snapshot_dir or Path.home() / "ActivityWatchSync" / "schedule").expanduser().absolute()
        self.cache_dir = Path(cache_dir or default_cache_dir()).expanduser().absolute()
        self.timezone = timezone
        self.subscription_url = subscription_url
        self.timeout = timeout
        self.hostname = None
        self.last_refresh = None
        self.warnings = []
        self._refresh_lock = threading.Lock()
        self._state_lock = threading.RLock()
        self._snapshot_lock = threading.Lock()
        self._snapshot_cache = {}
        self._known_snapshot_hosts = set()
        self._persisted_snapshot_hosts = set()
        self._stop = threading.Event()
        self._poll_thread = None
        self._ics = None
        self._etag = None
        identity = "\n".join((self.aw_url, str(self.snapshot_dir), timezone))
        cache_key = hashlib.sha256(identity.encode("utf-8")).hexdigest()[:16]
        # The feed and its source manifest must survive/revert together.
        self._feed_path = self.cache_dir / ("calendar-" + cache_key + ".json")
        self._restore_feed()

    def _restore_feed(self):
        try:
            cache = json.loads(self._feed_path.read_text(encoding="utf-8"))
            if not isinstance(cache, dict) or cache.get("version") != 1:
                raise ValueError("invalid calendar cache format")
            source_hosts = cache.get("sourceHosts")
            calendar_text = cache.get("calendar")
            if not isinstance(source_hosts, list) or not all(isinstance(host, str) and host.strip() for host in source_hosts):
                raise ValueError("invalid cached calendar sources")
            if not isinstance(calendar_text, str):
                raise ValueError("invalid cached calendar body")
            body = calendar_text.encode("utf-8")
            if not body.startswith(b"BEGIN:VCALENDAR\r\n") or not body.endswith(b"END:VCALENDAR\r\n"):
                raise ValueError("invalid cached calendar")
            body.decode("utf-8")
        except FileNotFoundError:
            return
        except (OSError, ValueError, TypeError, UnicodeError) as error:
            LOG.warning("Skipping calendar cache: %s", error)
            return
        self._ics = body
        self._known_snapshot_hosts = set(source_hosts)
        self._persisted_snapshot_hosts = set(source_hosts)
        self._etag = '"' + hashlib.sha256(body).hexdigest() + '"'
        self.last_refresh = dt.datetime.fromtimestamp(
            self._feed_path.stat().st_mtime, dt.timezone.utc
        ).isoformat().replace("+00:00", "Z")

    def _aw_json(self, resource):
        request = Request(self.aw_url + "/api/0/" + resource, headers={"Accept": "application/json"})
        with urlopen(request, timeout=self.timeout) as response:
            return json.loads(response.read().decode("utf-8"))

    def _read_aw_catalogue(self):
        info = self._aw_json("info")
        hostname = info.get("hostname") if isinstance(info, dict) else None
        snapshot_filename(hostname)
        buckets = self._aw_json("buckets/")
        if not isinstance(buckets, dict):
            raise ValueError("AW bucket catalogue must be an object")
        ids = sorted(bucket_id for bucket_id in buckets if bucket_id.startswith(SCHEDULE_PREFIX))
        return hostname, ids

    def _read_bucket(self, bucket_id):
        events = self._aw_json("buckets/" + quote(bucket_id, safe="") + "/events?limit=-1")
        if not isinstance(events, list):
            raise ValueError("AW events response must be a list")
        return [validate_event(event) for event in events]

    def _write_local_snapshot(self, hostname, buckets):
        path = self.snapshot_dir / snapshot_filename(hostname)
        payload = {"version": 1, "hostname": hostname, "buckets": buckets}
        try:
            previous = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(previous, dict):
                previous.pop("writtenAt", None)
                if previous == payload:
                    return False
        except (OSError, ValueError):
            pass
        payload["writtenAt"] = utc_now()
        atomic_write(path, json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n")
        return True

    def _read_snapshots(self):
        """Read files independently, reporting whether the complete feed is safe."""
        with self._snapshot_lock:
            snapshots = []
            warnings = []
            current_hosts = set()
            existing = set()
            try:
                paths = list(self.snapshot_dir.glob("*.json")) if self.snapshot_dir.exists() else []
                if self.snapshot_dir.exists() and not self.snapshot_dir.is_dir():
                    raise OSError("snapshot path is not a directory")
            except OSError as error:
                paths = []
                warnings.append("Cannot read snapshot directory: " + str(error))
            for path in paths:
                path = path.absolute()
                existing.add(path)
                try:
                    if path.is_symlink():
                        raise ValueError("snapshot symlinks are not supported")
                    stat = path.stat()
                    if not path.is_file():
                        continue
                    signature = (stat.st_mtime_ns, stat.st_ctime_ns, stat.st_size)
                    cached = self._snapshot_cache.get(path)
                    if cached and cached[0] == signature:
                        hostname, records = cached[1], cached[2]
                    else:
                        hostname, records = parse_snapshot(json.loads(path.read_text(encoding="utf-8")), path)
                        self._snapshot_cache[path] = (signature, hostname, records)
                    current_hosts.add(hostname)
                    snapshots.append({"path": str(path), "mtime": stat.st_mtime, "records": copy.deepcopy(records)})
                except (OSError, ValueError, TypeError, UnicodeError) as error:
                    warnings.append("Skipping snapshot {}: {}".format(path, error))
            for path in set(self._snapshot_cache) - existing:
                del self._snapshot_cache[path]
            missing_hosts = self._known_snapshot_hosts - current_hosts
            self._known_snapshot_hosts.update(current_hosts)
            # A removed conflict copy is harmless when another file from the
            # same host remains. Losing a whole previously seen source is not.
            complete = not warnings and not missing_hosts
            snapshots.sort(key=lambda item: (-item["mtime"], item["path"]))
            return snapshots, warnings, complete, missing_hosts

    def read_snapshots(self):
        snapshots, warnings, _, _ = self._read_snapshots()
        for warning in warnings:
            LOG.warning("%s", warning)
        return {"snapshots": snapshots, "warnings": warnings}

    def refresh(self):
        # An API request waits for an in-flight poll, then performs a new read.
        # A mutation completed during that poll must not export an older scan.
        with self._refresh_lock:
            warnings = []
            local_records = []
            remote_records = []
            local_buckets = []
            local_ok = True
            try:
                hostname, ids = self._read_aw_catalogue()
            except Exception as error:
                warning = "Cannot read AW schedule: " + str(error)
                LOG.warning("%s", warning)
                with self._state_lock:
                    self.warnings = [warning]
                return False
            with self._state_lock:
                self.hostname = hostname
            local_id = SCHEDULE_PREFIX + hostname
            # Fetch local buckets first, so a failing transition replica never
            # prevents a complete local snapshot from being exported.
            ids.sort(key=lambda bucket_id: (not is_local_schedule_bucket(bucket_id, local_id), bucket_id))
            for bucket_id in ids:
                is_local = is_local_schedule_bucket(bucket_id, local_id)
                try:
                    events = self._read_bucket(bucket_id)
                    records = [dict(event, _bucket_id=bucket_id) for event in events]
                    if is_local:
                        local_buckets.append({"id": bucket_id, "events": events})
                        local_records.extend(records)
                    else:
                        remote_records.extend(records)
                except Exception as error:
                    warnings.append("Cannot read schedule bucket {}: {}".format(bucket_id, error))
                    if is_local:
                        local_ok = False
            export_ok = local_ok
            if local_ok:
                try:
                    self._write_local_snapshot(hostname, local_buckets)
                except Exception as error:
                    export_ok = False
                    warnings.append("Cannot write local schedule snapshot: " + str(error))
            snapshots, snapshot_warnings, snapshots_complete, missing_hosts = self._read_snapshots()
            warnings.extend(snapshot_warnings)
            if missing_hosts:
                warnings.append("Keeping previous calendar: snapshots unavailable for " + ", ".join(sorted(missing_hosts)))
            read_complete = local_ok and not any(w.startswith("Cannot read schedule bucket") for w in warnings) and snapshots_complete
            rendered = False
            if read_complete:
                records = local_records + [record for item in snapshots for record in item["records"]] + remote_records
                try:
                    body = render_calendar(records, timezone=self.timezone).encode("utf-8")
                    if not body.startswith(b"BEGIN:VCALENDAR\r\n") or not body.endswith(b"END:VCALENDAR\r\n"):
                        raise ValueError("calendar renderer returned an invalid feed")
                    with self._state_lock:
                        changed = body != self._ics
                    with self._snapshot_lock:
                        source_hosts = set(self._known_snapshot_hosts)
                    if changed or source_hosts != self._persisted_snapshot_hosts:
                        cache = {"version": 1, "calendar": body.decode("utf-8"),
                                 "sourceHosts": sorted(source_hosts)}
                        atomic_write(self._feed_path, json.dumps(cache, ensure_ascii=False, allow_nan=False) + "\n")
                        self._persisted_snapshot_hosts = source_hosts
                    with self._state_lock:
                        self._ics = body
                        self._etag = '"' + hashlib.sha256(body).hexdigest() + '"'
                        self.last_refresh = utc_now()
                    rendered = True
                except Exception as error:
                    warnings.append("Cannot generate complete calendar: " + str(error))
            for warning in warnings:
                LOG.warning("%s", warning)
            with self._state_lock:
                self.warnings = warnings
            return export_ok and rendered

    def status(self):
        with self._state_lock:
            return {
                "ready": self._ics is not None, "subscriptionUrl": self.subscription_url,
                "hostname": self.hostname, "lastRefresh": self.last_refresh,
                "warnings": list(self.warnings),
            }

    def calendar(self):
        with self._state_lock:
            return self._ics, self._etag

    def start_polling(self, poll_seconds=60):
        if poll_seconds <= 0:
            raise ValueError("poll-seconds must be positive")
        if self._poll_thread is not None:
            raise RuntimeError("schedule polling is already running")

        def poll():
            while not self._stop.is_set():
                self.refresh()
                if self._stop.wait(poll_seconds):
                    break

        self._poll_thread = threading.Thread(target=poll, name="schedule-snapshots", daemon=True)
        self._poll_thread.start()

    def stop_polling(self):
        self._stop.set()
        if self._poll_thread is not None:
            self._poll_thread.join(timeout=self.timeout + 1)


class ScheduleHTTPServer(ThreadingHTTPServer):
    daemon_threads = True


def create_http_server(service, host="127.0.0.1", port=5601, allowed_origins=None):
    if host not in LOOPBACK_HOSTS:
        raise ValueError("schedule service must bind to a loopback address")
    origins = {service.aw_origin}
    if urlsplit(service.aw_origin).hostname in LOOPBACK_HOSTS:
        parsed = urlsplit(service.aw_origin)
        for hostname in ("localhost", "127.0.0.1"):
            origins.add("{}://{}{}".format(parsed.scheme, hostname, ":" + str(parsed.port) if parsed.port else ""))
    origins.update(allowed_origins or ())

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def _allowed(self):
            try:
                parsed_host = urlsplit("http://" + self.headers.get("Host", ""))
                if parsed_host.hostname not in LOOPBACK_HOSTS or parsed_host.port != self.server.server_port:
                    raise ValueError("untrusted Host header")
            except ValueError:
                self._json(403, {"error": "Untrusted Host header"})
                return False
            origin = self.headers.get("Origin")
            if origin is not None and origin not in origins:
                self._json(403, {"error": "Origin is not allowed"})
                return False
            return True

        def _send(self, status, body=b"", content_type="application/json; charset=utf-8", extra_headers=None):
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-cache")
            self.send_header("X-Content-Type-Options", "nosniff")
            origin = self.headers.get("Origin")
            if origin in origins:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
            for key, value in (extra_headers or {}).items():
                self.send_header(key, value)
            self.end_headers()
            if body and self.command != "HEAD":
                self.wfile.write(body)

        def _json(self, status, payload):
            self._send(status, json.dumps(payload, ensure_ascii=False).encode("utf-8"))

        def do_OPTIONS(self):
            if not self._allowed():
                return
            requested_headers = self.headers.get("Access-Control-Request-Headers", "")
            if any(value.strip().lower() != "content-type" for value in requested_headers.split(",") if value.strip()):
                self._json(403, {"error": "Requested headers are not allowed"})
                return
            self._send(204, extra_headers={
                "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
                "Access-Control-Allow-Headers": "Content-Type",
            })

        def do_GET(self):
            if not self._allowed():
                return
            path = urlsplit(self.path).path
            if path == "/api/snapshots":
                self._json(200, service.read_snapshots())
            elif path == "/api/status":
                self._json(200, service.status())
            elif path == "/schedule.ics":
                body, etag = service.calendar()
                if body is None:
                    self._json(503, {"error": "No complete calendar is available yet", "warnings": service.status()["warnings"]})
                    return
                cached = [value.strip() for value in self.headers.get("If-None-Match", "").split(",")]
                status = 304 if etag in cached or "*" in cached else 200
                self._send(status, body if status == 200 else b"", "text/calendar; charset=utf-8", {"ETag": etag})
            else:
                self._json(404, {"error": "Not found"})

        def do_HEAD(self):
            self.do_GET()

        def do_POST(self):
            if not self._allowed():
                return
            if urlsplit(self.path).path != "/api/refresh":
                self._json(404, {"error": "Not found"})
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length < 0 or length > 4096 or self.headers.get("Transfer-Encoding"):
                    raise ValueError("invalid request length")
            except ValueError:
                self.close_connection = True
                self._json(400, {"error": "Invalid request length"})
                return
            if length:
                self.rfile.read(length)
            success = service.refresh()
            self._json(200 if success else 503, dict(service.status(), ok=success))

        def log_message(self, message, *args):
            LOG.info(message, *args)

    server_type = ScheduleHTTPServer
    if host == "::1":
        class IPv6Server(ScheduleHTTPServer):
            address_family = socket.AF_INET6
        server_type = IPv6Server
    server = server_type((host, port), Handler)
    url_host = "[::1]" if host == "::1" else host
    service.subscription_url = "http://{}:{}/schedule.ics".format(url_host, server.server_port)
    return server


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", choices=sorted(LOOPBACK_HOSTS), default="127.0.0.1")
    parser.add_argument("--port", type=int, default=5601)
    parser.add_argument("--aw-url", default="http://127.0.0.1:5600")
    parser.add_argument("--snapshot-dir", default=str(Path.home() / "ActivityWatchSync" / "schedule"))
    parser.add_argument("--cache-dir", default=str(default_cache_dir()))
    parser.add_argument("--timezone", default="Asia/Shanghai")
    parser.add_argument("--poll-seconds", type=float, default=60)
    parser.add_argument("--allow-origin", action="append", default=[])
    args = parser.parse_args(argv)
    if not 0 < args.port < 65536 or args.poll_seconds <= 0:
        parser.error("port must be 1..65535 and poll-seconds must be positive")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    service = ScheduleService(args.aw_url, args.snapshot_dir, args.cache_dir, args.timezone)
    server = create_http_server(service, args.host, args.port, args.allow_origin)

    def stop(_signum, _frame):
        service._stop.set()
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    service.start_polling(args.poll_seconds)
    LOG.info("Schedule subscription: %s", service.subscription_url)
    try:
        server.serve_forever(poll_interval=0.25)
    finally:
        service.stop_polling()
        server.server_close()


if __name__ == "__main__":
    main()
