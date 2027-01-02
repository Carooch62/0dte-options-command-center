"""Exercise the isolated workflow's publication read-back, without network access."""
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / ".github/workflows/test-market-scan.yml"
# CI pins the actual isolated writer/validator; locally set this to a test checkout.
ISOLATED_ROOT = Path(os.environ.get("ISOLATED_VALIDATOR_ROOT", ROOT)).resolve()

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
        self.make_publication()

    def make_publication(self):
        # Exercise the real test-branch writer, not a hand-built approximation.
        (self.data / "market-dashboard.json").write_text(json.dumps(self.stock))
        (self.data / "scan-health.json").write_text(json.dumps(self.health))
        env = dict(os.environ, ISOLATED_TEST="true")
        subprocess.run(
            ["node", "--input-type=module", "-e",
             "import {writeCandidateBatch} from './scripts/write-candidate-batch.mjs'; "
             "const r=await writeCandidateBatch(process.argv[1]); "
             "if(r.status!=='AVAILABLE') process.exit(1);", str(self.data)],
            cwd=ISOLATED_ROOT, env=env, capture_output=True, text=True, check=True, timeout=20)
        target = self.data / "isolated-quote-publication.json"
        self.pub = json.loads(target.read_text())
        target.unlink()

    def run_gate(self, prepare="success", expected="test-123", omit=False, oversized=False, validator_root=None):
        (self.data / "market-dashboard.json").write_text(json.dumps(self.stock))
        (self.data / "scan-health.json").write_text(json.dumps(self.health))
        target = self.data / "isolated-quote-publication.json"
        target.unlink(missing_ok=True)
        if not omit:
            payload = json.dumps(self.pub)
            target.write_text(payload + (" " * (192 * 1024) if oversized else ""))
        env = dict(os.environ, SCAN_REQUEST_ID=expected, PREPARE_OUTCOME=prepare,
                   ISOLATED_VALIDATOR_ROOT=str(validator_root or ISOLATED_ROOT))
        result = subprocess.run([sys.executable, "-c", publication_script()], cwd=self.root, env=env,
                                capture_output=True, text=True, check=True, timeout=10)
        return result.stdout.strip().split("=", 1)[1], target

    def test_matching_publication_is_preserved(self):
        status, target = self.run_gate()
        self.assertEqual(status, "LOCAL_PACKET_VALIDATED")
        self.assertTrue(target.exists())

    def test_false_coverage_and_invalid_candidate_fail_closed(self):
        batch = self.pub["batch"]
        self.assertEqual(batch["candidates"], [])
        batch["included_contracts"] = 1
        status, target = self.run_gate()
        self.assertEqual(status, "QUOTE_PUBLICATION_UNAVAILABLE")
        self.assertFalse(target.exists())
        batch.update(candidates=[{}], included_contracts=1, total_contracts=1,
                     qualifying_contracts=1, omitted_contracts=0)
        status, target = self.run_gate()
        self.assertEqual(status, "QUOTE_PUBLICATION_UNAVAILABLE")
        self.assertFalse(target.exists())

    def test_writer_accepts_positive_ask_outside_old_band(self):
        self.stock["candidates"][0].update(
            direction="UP", execution_state="TRIGGERED", setup_qualified=True,
            qualification_checks={}, qualification_reasons=[],
            options=[dict(expiry=(self.now + timedelta(days=7)).date().isoformat(),
                          strike=100, side="call", ask=1.86, dte=7, quote_valid=True,
                          near_atm=True, delta_ok=True, usable_spread=True, volume=20)])
        self.make_publication()
        self.assertEqual(self.pub["batch"]["included_contracts"], 1)
        self.assertEqual(self.pub["batch"]["candidates"][0]["options"][0]["scanner_ask"], 1.86)
        status, target = self.run_gate()
        self.assertEqual(status, "LOCAL_PACKET_VALIDATED")
        self.assertTrue(target.exists())

    def test_missing_validator_cannot_promote(self):
        status, target = self.run_gate(validator_root=self.root / "missing")
        self.assertEqual(status, "QUOTE_PUBLICATION_UNAVAILABLE")
        self.assertFalse(target.exists())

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
