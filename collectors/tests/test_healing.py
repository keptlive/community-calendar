"""Self-healing sources: waits after a flag, one check, a lighter schedule,
recovery; the schedule across restarts; redirects; empty versus broken
answers; the run lock. Invented sites, an injected fetcher and a test
clock: nothing leaves this machine.

    python3 -m unittest collectors/tests/test_healing.py

With HEALING_LOG=<file> the 40-day request log is written there.
"""
import argparse
import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import textwrap
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
COLLECTORS = HERE.parent
sys.path.insert(0, str(COLLECTORS))

import collect  # noqa: E402
import healing  # noqa: E402
import sites  # noqa: E402
from fetchers import Fetcher, Page  # noqa: E402
from registry import load_adapters  # noqa: E402

HOUR, DAY = timedelta(hours=1), timedelta(days=1)
START = datetime(2027, 1, 4, 0, 0, tzinfo=timezone.utc)
SOON = (datetime.now(timezone.utc) + timedelta(days=10)).strftime("%Y%m%d")
ICS = f"BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Story Time\r\nDTSTART:{SOON}T150000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
EMPTY_ICS = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n"
CHALLENGE = ("<html><head><title>Just a moment...</title></head><body><p>Checking your browser before "
             "accessing library.riverton.example.</p><script src=\"/cdn-cgi/challenge-platform/h/b/orchestrate/"
             "chl_page/v1\"></script></body></html>")


def public(host):
    """Every invented host resolves to a documentation address (public)."""
    return ["203.0.113.7"]


class Clock:
    def __init__(self, now=START):
        self.now = now

    def __call__(self):
        return self.now


class FakeSites(Fetcher):
    """Answers every request from `answer(url, now)`; logs each one."""
    name = "fake"

    def __init__(self, clock, answer):
        super().__init__({}, "TestCalendar/1.0")
        self.clock, self.answer, self.log = clock, answer, []

    def get(self, url, **kwargs):
        assert kwargs.get("allow_redirects") is False  # the collector follows redirects itself
        self.log.append((self.clock(), url))
        reply = self.answer(url, self.clock())
        if isinstance(reply, Page):
            return reply
        status, body, headers = (reply + (None,))[:3] if isinstance(reply, tuple) else (200, reply, None)
        return Page(status, body, url, headers)

    post = get


def args(**more):
    return argparse.Namespace(**{"source": None, "retry_held": False, "forget": None, "keep_past_days": 0,
                                 "verbose": False, **more})


class World:
    """A data folder, its sources and a fake internet on a test clock."""

    def __init__(self, test, sources, answer, every=6, heal=None):
        self.dir = Path(tempfile.mkdtemp(prefix="healing-"))
        test.addCleanup(lambda: subprocess.run(["rm", "-rf", str(self.dir)]))
        (self.dir / "sources.json").write_text(json.dumps(sources))
        self.sources = sources
        self.clock = Clock()
        self.site = FakeSites(self.clock, answer)
        self.settings = {"timezone": "America/Chicago", "user_agent": "TestCalendar/1.0",
                         "sources_file": self.dir / "sources.json", "data": self.dir / "data",
                         "every_hours": every, "healing": heal or dict(healing.DEFAULTS)}

    def runner(self, key, src, moved):
        return collect.run_source(key, src, self.settings, fetch=self.site, moved=moved, lookup=public)

    def run(self, **flags):
        """One collector run (a fresh process each time, as from a timer,
        a restart or cron)."""
        with contextlib.redirect_stdout(io.StringIO()) as said:
            collect.collect(args(**flags), self.settings, self.sources, clock=self.clock, runner=self.runner)
        self.said = said.getvalue()

    def status(self, key=None):
        statuses = json.loads((self.dir / "data" / "pipeline-sources.json").read_text())
        return statuses[key] if key else statuses

    def run_file(self):
        return json.loads((self.dir / "data" / "pipeline-run.json").read_text())

    def requests(self, host=None):
        return [t for t, url in self.site.log if host is None or sites.host_of(url) == host]


LIBRARY = {"library": {"name": "Riverton Library", "type": "ics", "feed": "https://library.riverton.example/events.ics"}}


@mock.patch.object(os, "fsync", lambda fd: None)  # thousands of runs: skip the disk flush
class FlaggedSourceLife(unittest.TestCase):
    """The whole life of a flagged source over 40 simulated days."""

    @classmethod
    def setUpClass(cls):
        load_adapters()

    def simulate(self, refuse_at, days=40, restarts=True, step=HOUR):
        """Runs the collector every `step` for `days` (and again right after
        each run: a restart), the site refusing the requests that start at
        the times in `refuse_at`. Returns the world. (Every time in this
        story is on the hour, so an hourly timer sees all of it.)"""
        def answer(url, now):
            return (403, "Forbidden") if now in refuse_at else ICS
        world = World(self, LIBRARY, answer)
        stages = []
        end = START + days * DAY
        while world.clock.now < end:
            before = len(world.site.log)
            world.run()
            if restarts:
                world.run()  # a restart right after: no request, ever
            if len(world.site.log) > before:
                stages.append((world.clock.now, dict(world.status("library"))))
            world.clock.now += step
        world.stages = stages
        return world

    def test_forty_days_flag_wait_probe_lighter_recovery(self):
        flag_1 = START + 12 * HOUR  # the third read is refused
        probe_1 = flag_1 + 24 * HOUR  # one check after a day: refused again
        probe_2 = probe_1 + 48 * HOUR  # one check after two more days: good
        flagged = self.simulate({flag_1, probe_1})
        plain = self.simulate(set(), restarts=False, step=6 * HOUR)
        times = flagged.requests()
        # The schedule, read by read: 00:00, 06:00, 12:00 (403), one check a
        # day later (403), one check two days after that (200), then every
        # 12 hours, and after 30 days without a flag every 6 hours again.
        recovered = probe_1 + 30 * DAY  # 30 days after the last flag
        expected = [START, START + 6 * HOUR, flag_1, probe_1, probe_2]
        t = probe_2
        while t + 12 * HOUR <= recovered:
            t += 12 * HOUR
            expected.append(t)
        # At `recovered` the step back happens; the source was last read at
        # `t` (12-hour schedule), so it is due again 6 hours after `t`.
        t = max(t + 6 * HOUR, recovered)
        while t < START + 40 * DAY:
            expected.append(t)
            t += 6 * HOUR
        self.assertEqual(times, expected)
        self.assertEqual(len(plain.requests()), 160)  # 4 a day without a flag
        # Fewer requests than without the flag at every point after it.
        mark = START
        rows = []
        while mark <= START + 40 * DAY:
            with_flag = sum(1 for x in times if x <= mark)
            without = sum(1 for x in plain.requests() if x <= mark)
            if mark >= flag_1 + HOUR:
                self.assertLess(with_flag, without, mark)
            else:
                self.assertEqual(with_flag, without, mark)
            rows.append((mark, with_flag, without))
            mark += 6 * HOUR
        self.write_log(flagged, plain, rows, {flag_1: "403 (flag 1)", probe_1: "403 (check refused)",
                                              probe_2: "200 (check good)"})
        # The status at each stage.
        stage = dict(flagged.stages)
        s = stage[flag_1]
        self.assertEqual((s["status"], s["flag"]["count"], s["flag"]["next_try_at"], s["pace"]["level"]),
                         ("held", 1, healing.iso(flag_1 + 24 * HOUR), 1))
        self.assertEqual(s["flag"]["reason"], "refused")
        s = stage[probe_1]
        self.assertEqual((s["status"], s["flag"]["count"], s["flag"]["next_try_at"], s["flag"]["since"]),
                         ("held", 2, healing.iso(probe_1 + 48 * HOUR), healing.iso(flag_1)))
        s = stage[probe_2]
        self.assertEqual((s["status"], "flag" in s, s["pace"]["level"], s["pace"]["every_hours"]),
                         ("ok", False, 1, 12))
        self.assertEqual(s["healed"]["since"], healing.iso(flag_1))
        last = flagged.status("library")
        self.assertEqual(last["pace"]["level"], 0)
        self.assertEqual(last["pace"]["every_hours"], 6)
        self.assertEqual(last["pace"]["stepped_back_at"] if "stepped_back_at" in last["pace"] else
                         last["pace"]["since"], healing.iso(recovered))

    def write_log(self, flagged, plain, rows, notes):
        target = os.environ.get("HEALING_LOG")
        if not target:
            return
        lines = ["40 days, one invented site (library.riverton.example), normal interval 6 h.",
                 "Each request of the flagged run:"]
        for when in flagged.requests():
            lines.append(f"  {when:%Y-%m-%d %H:%M} day {(when - START) / DAY:5.2f}  {notes.get(when, '200')}")
        lines.append("")
        lines.append("Cumulative requests (with flag / without flag), every 6 hours:")
        for mark, a, b in rows:
            lines.append(f"  day {(mark - START) / DAY:5.2f}  {a:4d} / {b:4d}")
        Path(target).write_text("\n".join(lines) + "\n")

    def test_a_run_killed_during_a_read_never_repeats_it(self):
        world = World(self, LIBRARY, lambda url, now: ICS)
        world.run()
        world.clock.now += 6 * HOUR

        def killed(key, src, moved):
            world.site.log.append((world.clock(), src["feed"]))  # the request went out
            raise KeyboardInterrupt  # and then the process was killed
        with self.assertRaises(KeyboardInterrupt), contextlib.redirect_stdout(io.StringIO()):
            collect.collect(args(), world.settings, world.sources, clock=world.clock, runner=killed)
        status = world.status("library")
        self.assertTrue(status["in_progress"])
        for _ in range(23):  # restarts every 15 minutes for almost six hours
            world.clock.now += 15 * timedelta(minutes=1)
            world.run()
        self.assertEqual(len(world.requests()), 2)
        self.assertEqual(world.status("library")["trouble"], "unfinished")
        world.clock.now += 15 * timedelta(minutes=1)
        world.run()
        self.assertEqual(len(world.requests()), 3)  # six hours after the killed read

    def test_a_check_killed_midway_is_not_sent_again(self):
        answers = iter([ICS, (403, "No")])
        world = World(self, LIBRARY, lambda url, now: next(answers))
        world.run()
        world.clock.now += 6 * HOUR
        world.run()  # 403: waits a day
        world.clock.now += 24 * HOUR

        def killed(key, src, moved):
            world.site.log.append((world.clock(), src["feed"]))
            raise KeyboardInterrupt
        with self.assertRaises(KeyboardInterrupt), contextlib.redirect_stdout(io.StringIO()):
            collect.collect(args(), world.settings, world.sources, clock=world.clock, runner=killed)
        for _ in range(4 * 47):  # 47 hours of restarts
            world.clock.now += 15 * timedelta(minutes=1)
            world.run()
        self.assertEqual(len(world.requests()), 3)
        status = world.status("library")
        self.assertEqual(status["status"], "held")
        self.assertIn("did not finish", status["message"])


@mock.patch.object(os, "fsync", lambda fd: None)
class Flags(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        load_adapters()

    def test_429_retry_after_shorter_and_longer_than_the_wait(self):
        for asked, waits in ((3600, 24), (3 * 86400, 72), (30 * 86400, 168)):
            answers = iter([ICS, (429, "Slow down", {"Retry-After": str(asked)})])
            world = World(self, LIBRARY, lambda url, now: next(answers, ICS))
            world.run()
            world.clock.now += 6 * HOUR
            world.run()
            status = world.status("library")
            self.assertEqual((status["flag"]["http_status"], status["flag"]["reason"], status["flag"]["retry_after"]),
                             (429, "too many requests", asked))
            self.assertEqual(status["flag"]["next_try_at"], healing.iso(world.clock.now + waits * HOUR), asked)
            # Nothing before then, whatever runs.
            for _ in range(waits * 4 - 1):
                world.clock.now += 15 * timedelta(minutes=1)
                world.run()
            self.assertEqual(len(world.requests()), 2, asked)
            world.clock.now += 15 * timedelta(minutes=1)
            world.run()
            self.assertEqual(len(world.requests()), 3, asked)
            self.assertEqual(world.status("library")["status"], "ok")

    def test_a_bot_check_page_is_a_flag(self):
        answers = iter([ICS, CHALLENGE])
        world = World(self, LIBRARY, lambda url, now: next(answers, ICS))
        world.run()
        world.clock.now += 6 * HOUR
        world.run()
        status = world.status("library")
        self.assertEqual((status["status"], status["flag"]["reason"], status["http_statuses"]),
                         ("held", "bot check", [403]))
        self.assertIn("challenge markup", status["flag"]["challenge"])
        # A page that merely mentions a captcha form is read as usual.
        page = ("<html><head><title>Riverton Library Events</title></head><body><form><div class=\"g-recaptcha\">"
                "</div></form><p>Story Time</p></body></html>")
        self.assertEqual(sites.challenge_of({}, page), "")
        self.assertEqual(sites.challenge_of({"CF-Mitigated": "challenge"}, "<html></html>"), "cf-mitigated: challenge")

    def test_a_flag_holds_the_family_and_one_good_check_frees_it(self):
        sources = {
            "events": {"name": "Riverton Library Events", "type": "ics", "feed": "https://library.riverton.example/events.ics"},
            "kids": {"name": "Riverton Library Kids", "type": "ics", "feed": "https://kids.riverton.example/kids.ics"},
            "parks": {"name": "Lakeside Parks", "type": "ics", "feed": "https://parks.lakeside.example/parks.ics"},
        }
        refuse = {"on": True}
        world = World(self, sources, lambda url, now: (403, "No") if refuse["on"] and "library." in url else ICS)
        world.run()
        self.assertEqual(world.status("events")["status"], "held")
        # kids (same family: riverton.example) was not read after the refusal in the same run.
        self.assertEqual(world.requests("kids.riverton.example"), [])
        self.assertEqual(len(world.requests("parks.lakeside.example")), 1)
        for _ in range(4 * 24 - 1):
            world.clock.now += 15 * timedelta(minutes=1)
            world.run()
        self.assertEqual(len(world.requests("library.riverton.example")), 1)
        self.assertEqual(world.requests("kids.riverton.example"), [])
        self.assertEqual(len(world.requests("parks.lakeside.example")), 4)  # every 6 h, untouched
        refuse["on"] = False
        world.clock.now += 15 * timedelta(minutes=1)
        world.run()  # the check, then kids in the same run
        self.assertEqual(len(world.requests("library.riverton.example")), 2)
        self.assertEqual(len(world.requests("kids.riverton.example")), 1)
        # Both now on the family's lighter schedule (12 h).
        world.clock.now += 6 * HOUR
        world.run()
        self.assertEqual(len(world.requests("kids.riverton.example")), 1)
        world.clock.now += 6 * HOUR
        world.run()
        self.assertEqual(len(world.requests("kids.riverton.example")), 2)

    def test_retry_held_checks_now_and_resets_only_the_wait(self):
        world = World(self, LIBRARY, lambda url, now: (403, "No"))
        world.run()
        world.clock.now += HOUR
        world.run(retry_held=True, source="library")
        status = world.status("library")
        self.assertEqual((len(world.requests()), status["flag"]["count"], status["pace"]["level"]), (2, 2, 1))
        self.assertEqual(status["flag"]["next_try_at"], healing.iso(world.clock.now + 48 * HOUR))
        self.assertEqual(status["holds_cleared_at"], healing.iso(world.clock.now))

    def test_a_hold_from_an_older_version_is_checked_after_its_wait(self):
        world = World(self, LIBRARY, lambda url, now: ICS)
        (world.dir / "data").mkdir(mode=0o700)
        (world.dir / "data" / "pipeline-sources.json").write_text(json.dumps({"library": {
            "name": "Riverton Library", "status": "held", "http_statuses": [403],
            "attempted_at": healing.iso(START - 20 * DAY), "checked_at": healing.iso(START - 20 * DAY)}}))
        world.run()  # waited long ago: one check now
        status = world.status("library")
        self.assertEqual((len(world.requests()), status["status"], status["pace"]["level"]), (1, "ok", 1))
        world.clock.now += 6 * HOUR
        world.run()
        self.assertEqual(len(world.requests()), 1)  # 12-hour schedule now
        # A recent one waits its day.
        other = World(self, LIBRARY, lambda url, now: ICS)
        (other.dir / "data").mkdir(mode=0o700)
        (other.dir / "data" / "pipeline-sources.json").write_text(json.dumps({"library": {
            "name": "Riverton Library", "status": "held", "http_statuses": [403],
            "attempted_at": healing.iso(START - 3 * HOUR)}}))
        other.run()
        self.assertEqual(len(other.requests()), 0)
        self.assertEqual(other.run_file()["next_due_at"], healing.iso(START + 21 * HOUR))

    def test_gentler_settings_and_the_limits(self):
        heal, problems = healing.heal_settings({"first_wait_hours": 2, "longest_wait_days": 14, "recovery_days": 400,
                                                "faster": 1})
        self.assertEqual(heal, {"first_wait_hours": 24, "longest_wait_days": 14, "recovery_days": 365})
        self.assertEqual(len(problems), 3)
        self.assertEqual([healing.wait_hours(n, heal) for n in range(1, 7)], [24, 48, 96, 192, 336, 336])
        self.assertEqual([healing.wait_hours(n, healing.DEFAULTS) for n in range(1, 6)], [24, 48, 96, 168, 168])
        self.assertEqual([healing.interval_hours(level, 6) for level in range(4)], [6, 12, 24, 24])
        self.assertEqual([healing.interval_hours(level, 4) for level in range(5)], [4, 8, 16, 24, 24])
        self.assertEqual(healing.interval_hours(2, 36), 36)  # never faster than the site's own interval
        self.assertEqual((healing.max_level(6), healing.max_level(4), healing.max_level(24)), (2, 3, 0))
        self.assertEqual(healing.every_hours("0.1"), 1)


@mock.patch.object(os, "fsync", lambda fd: None)
class Redirects(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        load_adapters()

    def test_a_permanent_move_within_the_family_is_followed_and_remembered(self):
        moved_to = "https://www.library.riverton.example/calendar/events.ics"

        def answer(url, now):
            if url == "https://library.riverton.example/events.ics":
                return 301, "", {"Location": moved_to}
            return ICS if url == moved_to else (404, "missing")
        world = World(self, LIBRARY, answer)
        world.run()
        status = world.status("library")
        self.assertEqual((status["status"], status["moved_to"]), ("ok", moved_to))
        self.assertEqual(len(world.requests()), 2)
        world.clock.now += 6 * HOUR
        world.run()  # the new address directly; sources.json untouched
        self.assertEqual(world.site.log[-1][1], moved_to)
        self.assertEqual(len(world.requests()), 3)
        self.assertEqual(json.loads((world.dir / "sources.json").read_text()), LIBRARY)

    def test_the_307_of_a_moved_feed_is_followed_but_not_remembered(self):
        def answer(url, now):
            if url.endswith("/events.ics"):
                return 307, "", {"Location": "https://library.riverton.example/feeds/all.ics"}
            return ICS
        world = World(self, LIBRARY, answer)
        world.run()
        status = world.status("library")
        self.assertEqual((status["status"], "moved_to" in status, status["http_statuses"]), ("ok", False, [200]))

    def test_a_redirect_elsewhere_is_reported_and_not_followed(self):
        cases = {
            "https://calendar-host.example/riverton.ics": "on another site (calendar-host.example)",
            "http://library.riverton.example/events.ics": "not a public https link",
            "https://library.riverton.example:8443/x.ics": "not a public https link",
            "": "it did not say where to",
        }
        for location, why in cases.items():
            def answer(url, now, location=location):
                if url.endswith("/events.ics") and url.startswith("https://library."):
                    return 302, "", ({"Location": location} if location else {})
                return ICS
            world = World(self, LIBRARY, answer)
            world.run()
            status = world.status("library")
            self.assertEqual((status["status"], status["trouble"]), ("failed", "unexpected"), location)
            self.assertIn(why, status["message"])
            self.assertEqual(len(world.requests()), 1, location)  # never followed
        # A private address is never followed either.
        target, why = sites.redirect_target("https://library.riverton.example/a", "https://intranet.riverton.example/b",
                                            lambda host: ["10.0.0.5"])
        self.assertEqual((target, why), (None, "intranet.riverton.example is not a public address"))
        # http to https on the same site is the one upgrade.
        self.assertEqual(sites.redirect_target("http://library.riverton.example/a", "https://library.riverton.example/a",
                                               public)[0], "https://library.riverton.example/a")


@mock.patch.object(os, "fsync", lambda fd: None)
class EmptyOrBroken(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        load_adapters()

    def test_nothing_listed_is_a_good_read_and_keeps_listings(self):
        answers = iter([ICS, EMPTY_ICS])
        world = World(self, LIBRARY, lambda url, now: next(answers))
        world.run()
        world.clock.now += 6 * HOUR
        world.run()
        status = world.status("library")
        self.assertEqual((status["status"], status["listed"], status["message"]), ("ok", 0, "Nothing listed right now."))
        events = json.loads((world.dir / "data" / "pipeline-events.json").read_text())
        self.assertEqual([e["title"] for e in events], ["Story Time"])  # kept by the type's rule

    def test_an_events_calendar_api_with_no_events_is_nothing_listed(self):
        src = {"parks": {"name": "Riverton Parks", "type": "tribe_api", "url": "https://parks.riverton.example/events/"}}
        world = World(self, src, lambda url, now: json.dumps({"events": [], "rest_url": url, "total": 0}))
        world.run()
        self.assertEqual((world.status("parks")["status"], world.status("parks")["listed"]), ("ok", 0))
        broken = World(self, src, lambda url, now: "<html><body>Database error</body></html>")
        broken.run()
        status = broken.status("parks")
        self.assertEqual((status["status"], status["trouble"]), ("failed", "unexpected"))

    def test_a_civicplus_page_that_says_so_versus_one_that_changed(self):
        src = {"town": {"name": "Riverton Town", "type": "civicplus", "url": "https://town.riverton.example/calendar.aspx?CID=4"}}
        empty = "<html><body><div id=\"calendar\"><p>There are no events to display.</p></div></body></html>"
        world = World(self, src, lambda url, now: empty)
        world.run()
        self.assertEqual((world.status("town")["status"], world.status("town")["listed"]), ("ok", 0))
        changed = "<html><body><div class=\"newCalendarWidget\"><h3>Tree Lighting</h3></div></body></html>"
        broken = World(self, src, lambda url, now: changed)
        for day in range(4):  # every six hours for three days and more
            for _ in range(4):
                broken.run()
                broken.clock.now += 6 * HOUR
        status = broken.status("town")
        self.assertEqual((status["status"], status["trouble"]), ("failed", "unexpected"))
        self.assertEqual(len(broken.requests()), 16)  # the normal schedule: no faster, no slower
        self.assertEqual(status["needs_attention_since"],
                         healing.iso(healing.parse(status["trouble_since"]) + 3 * DAY))
        # A cut-off feed and an error page with status 200 are not "nothing listed".
        for body in ("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Sto", "<html><body>Error</body></html>"):
            cut = World(self, LIBRARY, lambda url, now, body=body: body)
            cut.run()
            self.assertEqual((cut.status("library")["status"], cut.status("library")["trouble"]),
                             ("failed", "unexpected"), body)


class RunLock(unittest.TestCase):
    def test_a_hung_run_past_its_limit_is_stopped_and_the_lock_taken(self):
        folder = Path(tempfile.mkdtemp(prefix="healing-lock-"))
        self.addCleanup(lambda: subprocess.run(["rm", "-rf", str(folder)]))
        data = folder / "data"
        data.mkdir(mode=0o700)
        (folder / "sources.json").write_text(json.dumps({"club": {"name": "Riverton Garden Club", "type": "manual"}}))
        # A stand-in for a hung run: a program named collect.py that holds
        # the lock with a record from long ago.
        fake = folder / "hung" / "collect.py"
        fake.parent.mkdir()
        fake.write_text(textwrap.dedent(f"""
            import fcntl, json, os, socket, sys, time
            lock = open({str(data / 'collector.lock')!r}, "a+")
            fcntl.flock(lock, fcntl.LOCK_EX)
            lock.seek(0); lock.truncate()
            lock.write(json.dumps({{"pid": os.getpid(), "host": socket.gethostname(), "started_at": sys.argv[1]}}))
            lock.flush()
            print("ready", flush=True)
            time.sleep(600)
        """))

        def hold(started):
            holder = subprocess.Popen([sys.executable, str(fake), started], stdout=subprocess.PIPE, text=True)
            self.addCleanup(holder.stdout.close)
            self.addCleanup(holder.kill)
            self.assertEqual(holder.stdout.readline().strip(), "ready")
            return holder

        def run():
            return subprocess.run([sys.executable, str(COLLECTORS / "collect.py"), "--sources", str(folder / "sources.json"),
                                   "--data", str(data)], capture_output=True, text=True, timeout=60,
                                  env={**os.environ, "CALENDAR_TIMEZONE": "America/Chicago"})
        recent = hold(healing.iso(datetime.now(timezone.utc) - timedelta(minutes=5)))
        busy = run()
        self.assertIn("already running (since", busy.stderr)
        self.assertIsNone(recent.poll())  # a run within its limit is left alone
        recent.kill()
        recent.wait()
        stale = hold(healing.iso(datetime.now(timezone.utc) - timedelta(hours=2)))
        done = run()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("still running past its limit", done.stderr)
        self.assertIsNotNone(stale.wait(timeout=15))
        self.assertEqual(json.loads((data / "pipeline-sources.json").read_text())["club"]["status"],
                         "manual-refresh-required")
        # A damaged status file stops a run without changing anything.
        (data / "pipeline-sources.json").write_text('{"club": ')
        broken = run()
        self.assertNotEqual(broken.returncode, 0)
        self.assertIn("cannot be read", broken.stderr)
        self.assertEqual((data / "pipeline-sources.json").read_text(), '{"club": ')


if __name__ == "__main__":
    unittest.main()
