import importlib.util
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
import unittest


SPEC = importlib.util.spec_from_file_location(
    "install_schedule_service", Path(__file__).resolve().parents[1] / "install-schedule-service.py"
)
installer = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = installer
SPEC.loader.exec_module(installer)


class InstallTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.home = Path(self.temp.name) / "home"
        self.home.mkdir()
        self.paths = installer.InstallPaths.for_home(self.home)
        self.source = Path(self.temp.name) / "sources"
        self.source.mkdir()
        for filename in installer.SERVICE_FILES:
            (self.source / filename).write_text("# installed " + filename, encoding="utf-8")
        self.calls = []

    def args(self, *arguments):
        return installer.argument_parser().parse_args(["--dry-run", "--python", sys.executable, *arguments])

    def runner(self, command, **kwargs):
        self.calls.append((command, kwargs))
        code = 3 if command[:2] == ["launchctl", "print"] else 0
        return subprocess.CompletedProcess(command, code, stdout="", stderr="")

    def config(self, *arguments, existing=None):
        return installer.build_config(self.args(*arguments), self.paths, self.home, existing)

    def test_defaults_use_installed_directory_and_argument_arrays(self):
        config = self.config()
        plist = installer.make_plist(config, self.paths)
        self.assertEqual(plist["Label"], installer.LABEL)
        self.assertEqual(plist["ProgramArguments"][1], str(self.paths.service_dir / "server.py"))
        self.assertNotIn(str(self.source), " ".join(plist["ProgramArguments"]))
        self.assertEqual(config["snapshot_dir"], str(self.home / "ActivityWatchSync/schedule"))
        self.assertTrue(plist["KeepAlive"])
        self.assertTrue(plist["RunAtLoad"])

    def test_preserves_existing_options_and_updates_only_explicit_values(self):
        original = self.config("--port", "5701", "--timezone", "UTC", "--poll-seconds", "90", "--allow-origin", "http://dev.example:8080")
        self.paths.plist.parent.mkdir(parents=True)
        self.paths.plist.write_bytes(plistlib.dumps(installer.make_plist(original, self.paths)))
        existing = installer.read_installed_config(self.paths.plist)
        preserved = self.config(existing=existing)
        self.assertEqual(preserved["port"], 5701)
        self.assertEqual(preserved["timezone"], "UTC")
        self.assertEqual(preserved["allow_origin"], ["http://dev.example:8080"])
        changed = self.config("--port", "5801", "--allow-origin", "http://localhost:8080", existing=existing)
        self.assertEqual(changed["port"], 5801)
        self.assertEqual(changed["timezone"], "UTC")
        self.assertEqual(changed["allow_origin"], ["http://localhost:8080"])

    def test_bad_existing_config_is_not_silently_overwritten(self):
        self.paths.plist.parent.mkdir(parents=True)
        self.paths.plist.write_bytes(plistlib.dumps({"Label": "other-service", "ProgramArguments": ["python", "other.py"]}))
        with self.assertRaises(ValueError):
            installer.read_installed_config(self.paths.plist)

    def test_install_validates_copies_sources_and_bootstraps(self):
        config = self.config()
        installer.install(config, self.paths, self.source, self.runner)
        self.assertIn("zoneinfo", self.calls[0][0][2])
        for filename in installer.SERVICE_FILES:
            self.assertEqual((self.paths.service_dir / filename).read_bytes(), (self.source / filename).read_bytes())
        with self.paths.plist.open("rb") as handle:
            self.assertEqual(plistlib.load(handle), installer.make_plist(config, self.paths))
        self.assertEqual(self.calls[-1][0][:2], ["launchctl", "bootstrap"])
        self.assertFalse(list(self.paths.plist.parent.glob(".*.plist.*")))

    def test_validation_failure_leaves_existing_install_running_and_untouched(self):
        self.paths.service_dir.mkdir(parents=True)
        (self.paths.service_dir / "server.py").write_text("original", encoding="utf-8")

        def failed_probe(command, **kwargs):
            self.calls.append((command, kwargs))
            return subprocess.CompletedProcess(command, 1, stdout="", stderr="missing timezone")

        with self.assertRaisesRegex(ValueError, "missing timezone"):
            installer.install(self.config(), self.paths, self.source, failed_probe)
        self.assertEqual((self.paths.service_dir / "server.py").read_text(), "original")
        self.assertEqual(len(self.calls), 1)
        self.assertFalse(self.paths.plist.exists())

    def test_missing_source_fails_before_launchctl(self):
        (self.source / "ical.py").unlink()
        with self.assertRaisesRegex(ValueError, "source is missing"):
            installer.install(self.config(), self.paths, self.source, self.runner)
        self.assertFalse(self.calls)

    def test_source_syntax_or_import_failure_keeps_old_install_untouched(self):
        self.paths.service_dir.mkdir(parents=True)
        installed_server = self.paths.service_dir / "server.py"
        installed_server.write_text("original service", encoding="utf-8")
        cases = (
            ("server.py", "def broken(\n", "SyntaxError"),
            ("ical.py", "import missing_aw_schedule_test_dependency\n", "ModuleNotFoundError"),
        )
        for filename, broken_source, expected in cases:
            with self.subTest(filename=filename):
                self.calls.clear()
                for source_name in installer.SERVICE_FILES:
                    (self.source / source_name).write_text("# valid source", encoding="utf-8")
                (self.source / filename).write_text(broken_source, encoding="utf-8")

                def actual_probe(command, **kwargs):
                    self.calls.append((command, kwargs))
                    self.assertNotEqual(command[0], "launchctl")
                    return subprocess.run(command, **kwargs)

                with self.assertRaisesRegex(ValueError, expected):
                    installer.install(self.config("--timezone", "UTC"), self.paths, self.source, actual_probe)
                self.assertEqual(installed_server.read_text(), "original service")
                self.assertEqual(len(self.calls), 1)
                self.assertFalse(self.paths.plist.exists())

    def test_valid_sources_are_imported_without_running_main(self):
        (self.source / "server.py").write_text(
            "import ical\nif __name__ == '__main__':\n    raise RuntimeError('must not start')\n",
            encoding="utf-8",
        )
        installer.validate_install(self.config("--timezone", "UTC"), self.source)
        self.assertFalse((self.source / "__pycache__").exists())
        self.assertFalse(self.paths.plist.exists())

    def test_existing_service_is_stopped_before_upgrade(self):
        def loaded_runner(command, **kwargs):
            self.calls.append((command, kwargs))
            return subprocess.CompletedProcess(command, 0, stdout="", stderr="")

        installer.install(self.config(), self.paths, self.source, loaded_runner)
        commands = [command for command, _ in self.calls]
        self.assertEqual(commands[2][:2], ["launchctl", "bootout"])
        self.assertEqual(commands[-1][:2], ["launchctl", "bootstrap"])

    def test_uninstall_preserves_user_data_and_unrelated_files(self):
        installer.install(self.config(), self.paths, self.source, self.runner)
        unrelated = self.paths.service_dir / "keep.txt"
        unrelated.write_text("keep", encoding="utf-8")
        cache = self.paths.cache_dir / "last.ics"
        cache.write_text("cached", encoding="utf-8")
        log = self.paths.log_dir / "stdout.log"
        log.write_text("log", encoding="utf-8")
        installer.uninstall(self.paths, self.runner)
        self.assertFalse(self.paths.plist.exists())
        self.assertFalse((self.paths.service_dir / "server.py").exists())
        self.assertTrue(unrelated.exists())
        self.assertTrue(cache.exists())
        self.assertTrue(log.exists())

    def test_plan_does_not_write_files_or_start_processes(self):
        plan = installer.installation_plan(self.config(), self.paths, self.source)
        self.assertEqual(plan["subscriptionUrl"], "http://127.0.0.1:5601/schedule.ics")
        self.assertFalse(self.paths.plist.exists())
        self.assertFalse(self.calls)

    def test_ipv6_subscription_url_uses_brackets(self):
        plan = installer.installation_plan(self.config("--host", "::1"), self.paths, self.source)
        self.assertEqual(plan["subscriptionUrl"], "http://[::1]:5601/schedule.ics")


if __name__ == "__main__":
    unittest.main()
