const STALLED_QUEUE_MS = 60 * 60 * 1000;

export async function blockingScanRun(runs, loadJobs, now = Date.now()) {
  const unfinished = runs.filter(run => run.status !== 'completed');
  if (unfinished.length !== 1) return unfinished[0];
  const stale = unfinished[0];
  const created = Date.parse(stale.created_at);
  if (stale.status !== 'queued' || !Number.isFinite(created) ||
      now - created < STALLED_QUEUE_MS || stale.head_branch !== 'main' ||
      stale.path !== '.github/workflows/market-scan.yml' ||
      !Number.isSafeInteger(stale.id) || stale.id <= 0 ||
      !Number.isSafeInteger(stale.workflow_id) || stale.workflow_id <= 0) return stale;
  const successor = runs.some(run => run.status === 'completed' && run.conclusion === 'success' &&
    run.workflow_id === stale.workflow_id && run.head_branch === stale.head_branch &&
    run.path === stale.path && Date.parse(run.run_started_at) > created && run.id !== stale.id);
  if (!successor) return stale;
  try {
    const report = await loadJobs(stale.id);
    // Only the API's explicit empty result counts; a network error is not evidence.
    if (report?.total_count === 0 && Array.isArray(report.jobs) && report.jobs.length === 0) return undefined;
  } catch {
    // Keep the serialization guard in place when we cannot verify the old run.
  }
  return stale;
}
