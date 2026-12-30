"""Exercise the isolated workflow's publication read-back, without network access."""
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

WORKFLOW = Path(__file__).resolve().parents[1] / ".github/workflows/test-market-scan.yml"

def publication_script():
    text = WORKFLOW.read_text()
    body = text.split("          python - <<'PY'\n", 1)[1].split("          PY\n", 1)[0]
    return "\n".join(line[10:] if line.startswith("          ") else line for line in body.splitlines())

class PublicationReadbackTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.data = self.root / "data"
        self.data.mkdir()
        self.now = datetime.now(timezone.utc)
        self.iso = lambda delta: (self.now + timedelta(seconds=delta)).isoformat()
        self.health = dict(scan_id="test-123", generated_at=self.iso(-20), market_session="OPEN",
                           session_open_at=self.iso(-3600), session_close_at=self.iso(3600))
        self.stock = dict(scan_id="test-123", generated_at=self.iso(-20), market_session="OPEN",
                          candidates=[dict(ticker="FIX", bar_complete=True, bar_end=self.iso(-60))])
        self.pub = dict(format="isolated-quote-publication-v1", health=dict(self.health),
                        batch=dict(scan_id="test-123", generated_at=self.iso(-20), market_session="OPEN",
                                   environment="isolated_test", format="candidate-identities-v1", candidates=[]))

    def run_gate(self, prepare="success", expected="test-123", omit=False, oversized=False):
        (self.data / "market-dashboard.json").write_text(json.dumps(self.stock))
        (self.data / "scan-health.json").write_text(json.dumps(self.health))
        target = self.data / "isolated-quote-publication.json"
        if not omit:
            payload = json.dumps(self.pub)
            target.write_text(payload + (" " * (192 * 1024) if oversized else ""))
        env = dict(os.environ, SCAN_REQUEST_ID=expected, PREPARE_OUTCOME=prepare)
        result = subprocess.run([sys.executable, "-c", publication_script()], cwd=self.root, env=env,
                                capture_output=True, text=True, check=True, timeout=10)
        return result.stdout.strip().split("=", 1)[1], target

    def test_matching_publication_is_preserved(self):
        status, target = self.run_gate()
        self.assertEqual(status, "PUBLICATION_MATCHED")
        self.assertTrue(target.exists())

    def test_failed_preparation_cannot_leave_quote_packet(self):
        status, target = self.run_gate(prepare="failure")
        self.assertEqual(status, "QUOTE_PUBLICATION_UNAVAILABLE")
        self.assertFalse(target.exists())
        self.assertTrue((self.data / "market-dashboard.json").exists())

    def test_missing_or_oversized_packet(self):
        for options in (dict(omit=True), dict(oversized=True)):
            with self.subTest(options=options):
                status, target = self.run_gate(**options)
                self.assertEqual(status, "QUOTE_PUBLICATION_UNAVAILABLE")
                self.assertFalse(target.exists())

    def test_mismatched_health_batch_or_clock(self):
        for field, value in (("scan_id", "test-older"), ("generated_at", self.iso(-100))):
            with self.subTest(field=field):
                old = self.pub["batch"][field]
                self.pub["batch"][field] = value
                status, target = self.run_gate()
                self.assertEqual(status, "QUOTE_PUBLICATION_UNAVAILABLE")
                self.assertFalse(target.exists())
                self.pub["batch"][field] = old

    def test_wrong_run_cannot_be_promoted(self):
        status, target = self.run_gate(expected="test-456")
        self.assertEqual(status, "STOCK_PUBLICATION_UNVERIFIED")
        self.assertFalse(target.exists())

    def test_stale_or_incomplete_bar_is_not_quote_ready(self):
        for row in (dict(bar_complete=True, bar_end=self.iso(-500)),
                    dict(bar_complete=False, bar_end=self.iso(-60)),
                    dict(bar_complete=True, bar_end=self.iso(30))):
            with self.subTest(row=row):
                self.stock["candidates"] = [row]
                status, target = self.run_gate()
                self.assertEqual(status, "QUOTE_PUBLICATION_UNAVAILABLE")
                self.assertFalse(target.exists())

    def test_stale_scan_and_closed_session(self):
        self.stock["generated_at"] = self.health["generated_at"] = self.iso(-500)
        status, target = self.run_gate()
        self.assertEqual(status, "STOCK_PUBLICATION_UNVERIFIED")
        self.assertFalse(target.exists())
        self.stock["generated_at"] = self.health["generated_at"] = self.iso(-20)
        self.health["session_close_at"] = self.iso(-1)
        status, target = self.run_gate()
        self.assertEqual(status, "STOCK_PUBLICATION_UNVERIFIED")
        self.assertFalse(target.exists())

    def test_wrong_environment_or_session_clocks(self):
        for where, field, value in (("batch", "environment", "production"),
                                    ("health", "session_close_at", self.iso(7200))):
            with self.subTest(field=field):
                old = self.pub[where][field]
                self.pub[where][field] = value
                status, target = self.run_gate()
                self.assertEqual(status, "QUOTE_PUBLICATION_UNAVAILABLE")
                self.assertFalse(target.exists())
                self.pub[where][field] = old

if __name__ == "__main__":
    unittest.main()
