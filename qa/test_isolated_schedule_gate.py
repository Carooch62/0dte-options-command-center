"""Exercise the literal isolated workflow Bash guards with deterministic ET clocks.

No scanner, provider, network, or GitHub credentials are used.
"""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

WORKFLOW = Path(__file__).resolve().parents[1] / ".github/workflows/test-market-scan.yml"


def script_for(step_id):
    lines = WORKFLOW.read_text().splitlines()
    start = next(i for i, line in enumerate(lines) if line.strip() in (
        f"- id: {step_id}", f"id: {step_id}"
    ))
    run = next(i for i in range(start + 1, len(lines)) if lines[i] == "        run: |")
    script = []
    for line in lines[run + 1:]:
        if not line.startswith("          "):
            break
        script.append(line[10:])
    return "\n".join(script)


def guard(step_id, clock, **values):
    with tempfile.TemporaryDirectory() as temp:
        out = Path(temp) / "output"
        summary = Path(temp) / "summary"
        env = dict(os.environ, FAKE_CLOCK=clock, GITHUB_OUTPUT=str(out),
                   GITHUB_STEP_SUMMARY=str(summary), **values)
        # Match Actions' Bash -e behavior. Assert the workflow uses its ET clock.
        fake_date = 'date() { [[ "$TZ" == America/New_York ]] || return 1; printf "%s\\n" "$FAKE_CLOCK"; }\n'
        subprocess.run(["bash", "-e", "-c", fake_date + script_for(step_id)],
                       env=env, check=True, capture_output=True, text=True)
        return dict(line.split("=", 1) for line in out.read_text().splitlines()), summary.read_text()


class IsolatedScheduleGateTests(unittest.TestCase):
    def initial(self, slot, hhmm, expected, *, date="2026-12-29", weekday=2, event="schedule"):
        time = f"{hhmm[:2]}:{hhmm[2:]}:00-0500"
        outputs, summary = guard("time", f"{weekday} {hhmm} {date}T{time}",
                                 EVENT_NAME=event, SLOT=slot)
        self.assertEqual(outputs["run_scan"], expected)
        self.assertEqual(outputs["gate_date"], date)
        self.assertIn(f"run_scan={expected}", summary)
        return outputs, summary

    def test_seed_boundaries(self):
        for hhmm, expected in (("1005", "false"), ("1006", "true"),
                               ("1009", "true"), ("1010", "false")):
            with self.subTest(hhmm=hhmm):
                outputs, _ = self.initial("6 10 * * 1-5", hhmm, expected)
                self.assertEqual(outputs["window"], "1006-1009_ET")

    def test_evaluation_boundaries(self):
        for hhmm, expected in (("1010", "false"), ("1011", "true"),
                               ("1025", "true"), ("1026", "false")):
            with self.subTest(hhmm=hhmm):
                outputs, _ = self.initial("11 10 * * 1-5", hhmm, expected)
                self.assertEqual(outputs["window"], "1011-1025_ET")

    def test_observed_late_dispatches_do_not_scan(self):
        for slot, date, weekday, hhmm in (
            ("6 10 * * 1-5", "2026-12-28", 1, "1909"),
            ("11 10 * * 1-5", "2026-12-28", 1, "1909"),
            ("6 10 * * 1-5", "2026-12-29", 2, "1648"),
            ("11 10 * * 1-5", "2026-12-29", 2, "1649"),
        ):
            with self.subTest(slot=slot, date=date):
                _, summary = self.initial(slot, hhmm, "false", date=date, weekday=weekday)
                self.assertIn("reason=outside_slot_window", summary)

    def test_weekend_unknown_and_push_fail_closed(self):
        _, weekend = self.initial("6 10 * * 1-5", "1007", "false", weekday=6)
        _, unknown = self.initial("8 10 * * 1-5", "1007", "false")
        _, push = self.initial("", "1007", "false", event="push")
        self.assertIn("reason=outside_slot_window", weekend)
        self.assertIn("reason=unknown_slot", unknown)
        self.assertIn("reason=not_scan_event", push)

    def test_manual_preserves_explicit_dispatch(self):
        outputs, summary = self.initial("", "2300", "true", event="workflow_dispatch")
        self.assertEqual(outputs["window"], "manual")
        self.assertIn("reason=manual_dispatch", summary)

    def post_setup(self, window, hhmm, expected, *, date="2026-12-29"):
        time = f"{hhmm[:2]}:{hhmm[2:]}:00-0500"
        outputs, summary = guard("schedule_recheck", f"2 {hhmm} {date}T{time}",
                                 WINDOW=window, GATE_DATE="2026-12-29")
        self.assertEqual(outputs["ready"], expected)
        return summary

    def test_both_slots_rechecked_after_setup(self):
        for window, hhmm, expected in (
            ("1006-1009_ET", "1009", "true"), ("1006-1009_ET", "1010", "false"),
            ("1011-1025_ET", "1025", "true"), ("1011-1025_ET", "1026", "false"),
            ("1011-1025_ET", "1010", "false"),
        ):
            with self.subTest(window=window, hhmm=hhmm):
                self.post_setup(window, hhmm, expected)

    def test_post_setup_cannot_use_next_day_or_unknown_slot(self):
        self.assertIn("reason=gate_date_changed",
                      self.post_setup("1011-1025_ET", "1015", "false", date="2026-12-30"))
        self.assertIn("reason=unknown_slot", self.post_setup("manual", "1015", "false"))

    def test_pipeline_and_publish_remain_gated_and_test_only(self):
        text = WORKFLOW.read_text()
        self.assertEqual([line.strip() for line in text.splitlines() if "- cron:" in line],
                         ["- cron: '6 10 * * 1-5'", "- cron: '11 10 * * 1-5'"])
        self.assertEqual(text.count("timezone: America/New_York"), 2)
        self.assertIn("if: needs.gate.outputs.run_scan == 'true'", text)
        self.assertIn("if: github.event_name == 'workflow_dispatch' || steps.schedule_recheck.outputs.ready == 'true'", text)
        self.assertIn("(steps.pipeline.outcome == 'success' || steps.pipeline.outcome == 'failure')", text)
        self.assertIn("github.event.schedule != '6 10 * * 1-5' || steps.pipeline.outcome == 'success'", text)
        self.assertIn("cancel-in-progress: false", text)
        self.assertIn("ref: test/post-20261119", text)
        self.assertIn("git push origin HEAD:refs/heads/test/post-20261119", text)
        self.assertNotIn("git push origin HEAD:refs/heads/main", text)


if __name__ == "__main__":
    unittest.main()
