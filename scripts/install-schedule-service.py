#!/usr/bin/env python3
"""Install the schedule snapshot/ICS helper as a per-user macOS LaunchAgent."""

import argparse
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from urllib.parse import urlsplit


LABEL = "org.activitywatch.schedule-service"
SERVICE_FILES = ("server.py", "ical.py")
VALUE_OPTIONS = {
    "--host": "host",
    "--port": "port",
    "--aw-url": "aw_url",
    "--snapshot-dir": "snapshot_dir",
    "--timezone": "timezone",
    "--poll-seconds": "poll_seconds",
    "--cache-dir": "cache_dir",
}


@dataclass(frozen=True)
class InstallPaths:
    service_dir: Path
    plist: Path
    log_dir: Path
    cache_dir: Path

    @classmethod
    def for_home(cls, home):
        home = Path(home)
        return cls(
            home / "Library/Application Support/activitywatch/schedule-service",
            home / "Library/LaunchAgents" / (LABEL + ".plist"),
            home / "Library/Logs/activitywatch/schedule-service",
            home / "Library/Caches/activitywatch/schedule-service",
        )


def positive_number(value):
    number = float(value)
    if not 0 < number < float("inf"):
        raise argparse.ArgumentTypeError("must be a positive finite number")
    return number


def port_number(value):
    number = int(value)
    if not 1 <= number <= 65535:
        raise argparse.ArgumentTypeError("must be between 1 and 65535")
    return number


def argument_parser():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--dry-run", action="store_true", help="validate and show the installation plan")
    mode.add_argument("--install", action="store_true", help="install/update and start the LaunchAgent")
    mode.add_argument("--uninstall", action="store_true", help="stop the helper and remove its installed code and LaunchAgent")
    parser.add_argument("--python", help="Python 3.9+ executable; preserves the installed interpreter by default")
    parser.add_argument("--host", choices=("127.0.0.1", "localhost", "::1"))
    parser.add_argument("--port", type=port_number)
    parser.add_argument("--aw-url")
    parser.add_argument("--snapshot-dir")
    parser.add_argument("--timezone")
    parser.add_argument("--poll-seconds", type=positive_number)
    parser.add_argument("--cache-dir")
    parser.add_argument("--allow-origin", action="append", help="explicitly replace additional allowed web origins; repeat for multiple origins")
    return parser


def read_installed_config(plist_path):
    """Read only options owned by this helper, preserving user configuration."""
    if not plist_path.exists():
        return {}
    with plist_path.open("rb") as handle:
        plist = plistlib.load(handle)
    arguments = plist.get("ProgramArguments")
    if plist.get("Label") != LABEL or not isinstance(arguments, list) or len(arguments) < 2:
        raise ValueError("existing LaunchAgent does not contain a recognized schedule-service configuration")
    config = {"python": arguments[0]}
    origins = []
    index = 2
    while index < len(arguments):
        option = arguments[index]
        if option in VALUE_OPTIONS or option == "--allow-origin":
            if index + 1 >= len(arguments):
                raise ValueError("existing LaunchAgent is missing a value for " + option)
            value = arguments[index + 1]
            if option == "--allow-origin":
                origins.append(value)
            else:
                config[VALUE_OPTIONS[option]] = value
            index += 2
        else:
            raise ValueError("existing LaunchAgent contains an unsupported option: " + str(option))
    config["allow_origin"] = origins
    return config


def resolve_python(value):
    expanded = os.path.expanduser(str(value))
    executable = shutil.which(expanded)
    if not executable:
        raise ValueError("Python executable was not found: " + expanded)
    # Keep the selected executable path rather than resolving a virtualenv symlink.
    return os.path.abspath(executable)


def build_config(args, paths, home, existing=None):
    config = {
        "python": sys.executable,
        "host": "127.0.0.1",
        "port": 5601,
        "aw_url": "http://127.0.0.1:5600",
        "snapshot_dir": str(Path(home) / "ActivityWatchSync/schedule"),
        "timezone": "Asia/Shanghai",
        "poll_seconds": 60,
        "cache_dir": str(paths.cache_dir),
        "allow_origin": [],
    }
    config.update(existing or {})
    for name in config:
        explicit = getattr(args, name, None)
        if explicit is not None:
            config[name] = explicit
    config["python"] = resolve_python(config["python"])
    config["port"] = port_number(config["port"])
    config["poll_seconds"] = positive_number(config["poll_seconds"])
    for name in ("snapshot_dir", "cache_dir"):
        config[name] = str(Path(config[name]).expanduser().absolute())
    url = urlsplit(config["aw_url"])
    if url.scheme not in ("http", "https") or not url.hostname:
        raise ValueError("--aw-url must be an absolute HTTP or HTTPS URL")
    config["aw_url"] = config["aw_url"].rstrip("/")
    if not isinstance(config["allow_origin"], list):
        raise ValueError("additional allowed origins must be a list")
    config["allow_origin"] = list(dict.fromkeys(config["allow_origin"]))
    return config


def service_arguments(config, paths):
    arguments = [config["python"], str(paths.service_dir / "server.py")]
    for option, name in VALUE_OPTIONS.items():
        value = config[name]
        if name == "poll_seconds" and float(value).is_integer():
            value = int(value)
        arguments.extend((option, str(value)))
    for origin in config["allow_origin"]:
        arguments.extend(("--allow-origin", origin))
    return arguments


def make_plist(config, paths):
    return {
        "Label": LABEL,
        "ProgramArguments": service_arguments(config, paths),
        "WorkingDirectory": str(paths.service_dir),
        "RunAtLoad": True,
        "KeepAlive": True,
        "ThrottleInterval": 10,
        "EnvironmentVariables": {"PYTHONUNBUFFERED": "1", "PYTHONDONTWRITEBYTECODE": "1"},
        "StandardOutPath": str(paths.log_dir / "stdout.log"),
        "StandardErrorPath": str(paths.log_dir / "stderr.log"),
    }


def validate_install(config, source_dir, run=subprocess.run):
    for filename in SERVICE_FILES:
        if not (source_dir / filename).is_file():
            raise ValueError("service source is missing: " + str(source_dir / filename))
    # Execute the current source with ordinary module names, but never __main__.
    # This checks imports without starting the server or trusting stale .pyc files.
    probe = """import sys
import types
from pathlib import Path
from zoneinfo import ZoneInfo
assert sys.version_info >= (3, 9), 'Python 3.9 or newer is required'
ZoneInfo(sys.argv[1])
sys.dont_write_bytecode = True
source_dir = Path(sys.argv[2])
sys.path.insert(0, str(source_dir))
for name in ('ical', 'server'):
    source_path = source_dir / (name + '.py')
    module = types.ModuleType(name)
    module.__file__ = str(source_path)
    module.__package__ = ''
    sys.modules[name] = module
    source = source_path.read_text(encoding='utf-8')
    exec(compile(source, str(source_path), 'exec'), module.__dict__)
"""
    result = run(
        [config["python"], "-c", probe, config["timezone"], str(source_dir)],
        capture_output=True, text=True, timeout=15,
    )
    if result.returncode:
        raise ValueError("Python/timezone/service validation failed: " + (result.stderr.strip() or result.stdout.strip()))


def atomic_write(path, content, mode=0o600):
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=str(path.parent), prefix="." + path.name + ".", delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        temporary.chmod(mode)
        os.replace(str(temporary), str(path))
        temporary = None
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def stop_loaded_agent(run=subprocess.run):
    target = "gui/{}/{}".format(os.getuid(), LABEL)
    existing = run(["launchctl", "print", target], capture_output=True, text=True)
    if existing.returncode == 0:
        run(["launchctl", "bootout", target], check=True, capture_output=True, text=True)


def install(config, paths, source_dir, run=subprocess.run):
    # Validation completes before stopping any existing helper or changing files.
    validate_install(config, source_dir, run)
    contents = {filename: (source_dir / filename).read_bytes() for filename in SERVICE_FILES}
    serialized_plist = plistlib.dumps(make_plist(config, paths), fmt=plistlib.FMT_XML)
    for directory in (paths.service_dir, paths.plist.parent, paths.log_dir, Path(config["cache_dir"])):
        directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    stop_loaded_agent(run)
    for filename, content in contents.items():
        atomic_write(paths.service_dir / filename, content)
    atomic_write(paths.plist, serialized_plist)
    domain = "gui/{}".format(os.getuid())
    run(["launchctl", "enable", domain + "/" + LABEL], check=True, capture_output=True, text=True)
    run(["launchctl", "bootstrap", domain, str(paths.plist)], check=True, capture_output=True, text=True)


def uninstall(paths, run=subprocess.run):
    stop_loaded_agent(run)
    paths.plist.unlink(missing_ok=True)
    for filename in SERVICE_FILES:
        (paths.service_dir / filename).unlink(missing_ok=True)
    try:
        paths.service_dir.rmdir()
    except OSError:
        pass
    # Preserve snapshots, cached calendars, logs, and any unrelated files.


def installation_plan(config, paths, source_dir):
    url_host = "[{}]".format(config["host"]) if ":" in config["host"] else config["host"]
    return {
        "label": LABEL,
        "sources": [str(source_dir / filename) for filename in SERVICE_FILES],
        "installedDirectory": str(paths.service_dir),
        "launchAgent": str(paths.plist),
        "logs": str(paths.log_dir),
        "programArguments": service_arguments(config, paths),
        "subscriptionUrl": "http://{}:{}/schedule.ics".format(url_host, config["port"]),
        "start": "launchctl bootstrap gui/{} {}".format(os.getuid(), paths.plist),
    }


def main(argv=None):
    parser = argument_parser()
    args = parser.parse_args(argv)
    if sys.platform != "darwin":
        parser.error("LaunchAgent installation is available on macOS; see scripts/schedule/README.md for foreground/Windows startup")
    home = Path.home()
    paths = InstallPaths.for_home(home)
    source_dir = Path(__file__).resolve().parent / "schedule"
    try:
        if args.uninstall:
            uninstall(paths)
            print("Stopped and removed {}. Snapshots, caches and logs were preserved.".format(LABEL))
            return 0
        config = build_config(args, paths, home, read_installed_config(paths.plist))
        if args.dry_run:
            validate_install(config, source_dir)
            print(json.dumps(installation_plan(config, paths, source_dir), indent=2, ensure_ascii=False))
        else:
            install(config, paths, source_dir)
            url_host = "[{}]".format(config["host"]) if ":" in config["host"] else config["host"]
            print("Installed and started {}.".format(LABEL))
            print("Subscription: http://{}:{}/schedule.ics".format(url_host, config["port"]))
            print("Status: http://{}:{}/api/status".format(url_host, config["port"]))
        return 0
    except (OSError, ValueError, argparse.ArgumentTypeError, plistlib.InvalidFileException, subprocess.SubprocessError) as error:
        detail = getattr(error, "stderr", None)
        parser.exit(1, "Installation failed: {}{}\n".format(error, "\n" + detail.strip() if detail else ""))


if __name__ == "__main__":
    raise SystemExit(main())
