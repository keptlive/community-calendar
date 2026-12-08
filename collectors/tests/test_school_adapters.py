"""The school types live in their own files and the registry still loads
them: ``finalsite`` from adapters/school_calendar.py, ``digitalsports`` from
adapters/school_sports.py. A copy of either works as a plugin under a type
name of its own. No network.

    python3 -m unittest discover -s collectors/tests
"""
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

COLLECTORS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(COLLECTORS))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import collect  # noqa: E402
from adapters import school_sports  # noqa: E402
import test_digitalsports as T  # noqa: E402  (its stand-in athletics site)

import registry  # noqa: E402
from registry import load_adapters  # noqa: E402

ADAPTERS = COLLECTORS / "adapters"


class SchoolAdaptersTest(unittest.TestCase):
    def test_the_registry_loads_them_from_their_files(self):
        load_adapters()
        self.assertEqual(registry.ADAPTERS["finalsite"].__module__, "adapters.school_calendar")
        self.assertEqual(registry.ADAPTERS["digitalsports"].__module__, "adapters.school_sports")
        self.assertEqual(registry.REQUIRES["finalsite"], ("url",))
        self.assertEqual(registry.REQUIRES["digitalsports"], ("site",))
        for name in ("librarycalendar", "civicplus"):
            self.assertEqual(registry.ADAPTERS[name].__module__, "adapters.platforms")

    def test_a_copy_works_as_a_plugin_under_its_own_type_name(self):
        # As docs/data-sources.md says: copy the file into a plugin folder and
        # give the copy its own type name.
        load_adapters()
        builtin = {name: registry.ADAPTERS[name] for name in ("finalsite", "digitalsports")}
        with tempfile.TemporaryDirectory() as folder:
            for file, old, new in (("school_calendar.py", "finalsite", "riverton_school_days"),
                                   ("school_sports.py", "digitalsports", "riverton_athletics")):
                text = (ADAPTERS / file).read_text()
                self.assertEqual(text.count(f'@adapter("{old}"'), 1, file)
                copy = Path(folder) / ("copy_of_" + file)
                copy.write_text(text.replace(f'@adapter("{old}"', f'@adapter("{new}"'))
            errors = len(registry.PLUGIN_ERRORS)
            try:
                load_adapters([folder])
                self.assertEqual(registry.PLUGIN_ERRORS[errors:], [])
                self.assertEqual(registry.ADAPTERS["riverton_school_days"].__module__,
                                 "calendar_plugin_copy_of_school_calendar")
                self.assertEqual(registry.ADAPTERS["riverton_athletics"].__module__,
                                 "calendar_plugin_copy_of_school_sports")
                self.assertEqual(registry.REQUIRES["riverton_athletics"], ("site",))
                # The built-in types are untouched.
                for name, fn in builtin.items():
                    self.assertIs(registry.ADAPTERS[name], fn)
                # The copy reads a schedule as the built-in does.
                plugin = sys.modules["calendar_plugin_copy_of_school_sports"]
                runs = {}
                for kind, module in (("digitalsports", school_sports), ("riverton_athletics", plugin)):
                    with mock.patch.object(module, "DIGITALSPORTS_PAUSE", 0), \
                            mock.patch.object(registry, "datetime", T.FixedClock), \
                            mock.patch.object(collect, "datetime", T.FixedClock):
                        result = collect.run_source("riverton_sports", T.source(type=kind, team_name="Riverton Rams", months=2),
                                                    T.SETTINGS, fetch=T.FakeSite())
                    self.assertEqual(result["status"], "ok", result)
                    runs[kind] = [(e["title"], e["location"], e["time"]) for e in result["events"]]
                self.assertGreater(len(runs["digitalsports"]), 10)
                self.assertEqual(runs["riverton_athletics"], runs["digitalsports"])
            finally:
                for name in ("riverton_school_days", "riverton_athletics"):
                    registry.ADAPTERS.pop(name, None)
                    registry.REQUIRES.pop(name, None)
                for module in ("calendar_plugin_copy_of_school_calendar", "calendar_plugin_copy_of_school_sports"):
                    sys.modules.pop(module, None)

    def test_a_copy_that_keeps_the_built_in_name_replaces_it_and_is_said(self):
        # Kept as before (the plugin's type is used), now with a warning in
        # --list and --check.
        load_adapters()
        builtin, requires = registry.ADAPTERS["digitalsports"], registry.REQUIRES["digitalsports"]
        with tempfile.TemporaryDirectory() as folder:
            copy = Path(folder) / "same_name_athletics.py"
            copy.write_text((ADAPTERS / "school_sports.py").read_text())
            replaced = len(registry.REPLACED)
            try:
                load_adapters([folder])
                self.assertEqual(registry.REPLACED[replaced:], [("digitalsports", str(copy))])
                self.assertEqual(registry.ADAPTERS["digitalsports"].__module__, "calendar_plugin_same_name_athletics")
            finally:
                registry.ADAPTERS["digitalsports"], registry.REQUIRES["digitalsports"] = builtin, requires
                sys.modules.pop("calendar_plugin_same_name_athletics", None)
                del registry.REPLACED[replaced:]
            self.assertIs(registry.ADAPTERS["digitalsports"], builtin)
            # The command line, with the plugin folder: both say it.
            sources = Path(folder) / "sources.json"
            sources.write_text("{}")
            env = {**os.environ, "CALENDAR_PLUGINS": folder}
            warning = f'warning: plugin {copy} replaces the built-in type "digitalsports"'
            for flags in (["--list"], ["--check", "--sources", str(sources), "--data", str(Path(folder) / "data")]):
                run = subprocess.run([sys.executable, str(COLLECTORS / "collect.py"), *flags],
                                     capture_output=True, text=True, env=env, timeout=120)
                self.assertEqual(run.returncode, 0, run.stderr)
                self.assertIn(warning, run.stderr.splitlines(), flags)
            # Without the plugin: no such warning.
            env.pop("CALENDAR_PLUGINS")
            run = subprocess.run([sys.executable, str(COLLECTORS / "collect.py"), "--list"],
                                 capture_output=True, text=True, env=env, timeout=120)
            self.assertNotIn("replaces the built-in type", run.stderr)


if __name__ == "__main__":
    unittest.main()
