export function coverageReport(coverage = {}) {
  const attempted = Number(coverage.chains_attempted);
  const omitted = Number(coverage.chains_not_attempted);
  if (!Number.isInteger(attempted) || attempted < 0 || !Number.isInteger(omitted) || omitted < 0 || attempted + omitted === 0) {
    return {summary: 'Option-chain coverage unknown.', incomplete: true};
  }
  const total = attempted + omitted;
  const percent = (100 * attempted / total).toFixed(1);
  const statusCounts=coverage.chain_status_counts??{};
  const count=n=>Number.isSafeInteger(n)&&n>0?n:0;
  const failed=count(statusCounts.SOURCE_FAILURE);
  const unverified=count(statusCounts.EMPTY_UNVERIFIED);
  const unstarted=count(coverage.chains_deadline_not_started);
  const interrupted=count(coverage.chains_interrupted);
  const details=[
    failed?failed+' unavailable'+(interrupted?' ('+interrupted+' interrupted at the time limit)':''):'',
    unverified?unverified+' same-day chains unverified':'',
    unstarted?unstarted+' not started before the time limit':'',
  ].filter(Boolean);
  return {
    summary: `Option-chain checks: ${attempted}/${total} (${percent}%).`+(details.length?' '+details.join(' · ')+'.':''),
    incomplete: omitted > 0 || failed > 0 || unverified > 0 || unstarted > 0 || interrupted > 0,
  };
}

export function emptyBoardMessage(mode, stockScope) {
  if(mode==='contracts' && stockScope.some(row=>row.chain_status==='SOURCE_FAILURE'||row.chain_attempted===false||row.chain_status==='NOT_SCANNED'||row.chain_status==='EMPTY_UNVERIFIED')) {
    return 'No contracts are shown. Some option chains were unavailable or unverified, so this scan cannot tell whether more contracts match your filters.';
  }
  return 'No candidates match. Clear the search or adjust your filters. Star a stock to add it to your watchlist.';
}
