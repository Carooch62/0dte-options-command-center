"""Guard the isolated-workflow draft against production push side effects."""
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
CHANGED = (
    ".github/workflows/test-market-scan.yml",
    ".github/workflows/verify.yml",
    "qa/test_isolated_schedule_gate.py",
    "qa/test_isolated_publication_gate.py",
    "qa/test_isolated_release_paths.py",
)


def push_paths(workflow):
    text = (ROOT / ".github/workflows" / workflow).read_text()
    push = re.search(r"^  push:\n([\s\S]*?)(?=^  \S)", text, re.M)
    if not push:
        raise AssertionError("missing push configuration: " + workflow)
    body = push.group(1)
    if "branches: [main]" not in body:
        raise AssertionError("unexpected branch scope: " + workflow)
    paths = re.search(r"^    paths: \[([^\n]+)\]", body, re.M)
    if not paths:
        raise AssertionError("missing explicit paths: " + workflow)
    return re.findall(r"'([^']+)'", paths.group(1))


def matches(pattern, path):
    # Only the positive *, ** patterns used by these workflows are supported.
    if re.search(r"[!?\[\]{}+\\]", pattern):
        raise AssertionError("unsupported path pattern: " + pattern)
    regex = ""
    i = 0
    while i < len(pattern):
        if pattern[i:i+2] == "**":
            if pattern[i+2:i+3] == "/":
                regex += "(?:.*/)?"
                i += 3
            else:
                regex += ".*"
                i += 2
        elif pattern[i] == "*":
            regex += "[^/]*"
            i += 1
        else:
            regex += re.escape(pattern[i])
            i += 1
    return re.fullmatch(regex, path) is not None


class IsolatedReleasePathTests(unittest.TestCase):
    def test_no_production_scan_or_worker_deployment_on_merge(self):
        for workflow in ("market-scan.yml", "deploy-worker.yml"):
            patterns = push_paths(workflow)
            self.assertTrue(patterns, workflow)
            for path in CHANGED:
                with self.subTest(workflow=workflow, path=path):
                    self.assertFalse(any(matches(p, path) for p in patterns))

    def test_isolated_workflow_push_runs_gate_only(self):
        paths = push_paths("test-market-scan.yml")
        self.assertTrue(any(matches(p, CHANGED[0]) for p in paths))
        text = (ROOT / CHANGED[0]).read_text()
        self.assertIn("run_scan=false", text)
        self.assertIn('if [[ "$EVENT_NAME" == workflow_dispatch ]]; then', text)
        self.assertIn('if: needs.gate.outputs.run_scan == \'true\'', text)
        self.assertIn("if: github.event_name == 'workflow_dispatch' || steps.schedule_recheck.outputs.ready == 'true'", text)

    def test_qa_discovery_is_explicit(self):
        text = (ROOT / ".github/workflows/verify.yml").read_text()
        self.assertIn("python -m unittest discover -s qa -p 'test_isolated_*.py' -v", text)


if __name__ == "__main__":
    unittest.main()
