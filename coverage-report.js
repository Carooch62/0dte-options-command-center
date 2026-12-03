export function coverageReport(coverage = {}) {
  const attempted = coverage?.chains_attempted;
  const omitted = coverage?.chains_not_attempted;
  if (!Number.isInteger(attempted) || attempted < 0 || !Number.isInteger(omitted) || omitted < 0 || attempted + omitted === 0) {
    return {summary: 'Option-chain coverage unknown.', incomplete: true};
  }
  const total = attempted + omitted;
  const percent = (100 * attempted / total).toFixed(1);
  const counts = coverage.chain_status_counts;
  const entries = counts && typeof counts === 'object' && !Array.isArray(counts) ? Object.entries(counts) : [];
  const reconciled = entries.every(([, count]) => Number.isSafeInteger(count) && count >= 0)
    && entries.reduce((sum, [, count]) => sum + count, 0) === attempted;
  return {
    summary: `Option-chain checks: ${attempted}/${total} (${percent}%).`,
    incomplete: omitted > 0 || !reconciled || entries.some(([status, count]) => count > 0 && !['SUCCESS', 'NO_EXPIRATION_TODAY'].includes(status)),
  };
}

export function coverageHeadline(coverage = {}, candidates = []) {
  const attempted=coverage?.chains_attempted,counts=coverage?.chain_status_counts;
  if(!Number.isSafeInteger(attempted)||attempted<=0||!counts||typeof counts!=='object'||Array.isArray(counts))return '';
  const entries=Object.entries(counts);
  if(entries.some(([,n])=>!Number.isSafeInteger(n)||n<0)||entries.reduce((sum,[,n])=>sum+n,0)!==attempted)return 'Option-chain status counts incomplete; review coverage details.';
  const success=counts.SUCCESS||0,empty=counts.EMPTY_UNVERIFIED||0,failed=counts.SOURCE_FAILURE||0;
  if(!empty&&!failed&&success===attempted)return '';
  const later = Array.isArray(candidates) ? candidates.filter(row => row.chain_status === 'EMPTY_UNVERIFIED' && ['week', 'two_weeks'].some(key => row.expiry_groups?.[key]?.options?.length > 0)).length : 0;
  return `Same-day option-chain coverage: ${success}/${attempted} succeeded${empty?` · ${empty} same-day empty/unverified`:''}${failed?` · ${failed} source failed`:''}.${later ? ` ${later} of the same-day unverified chains returned 1–14 DTE contracts for separate screening.` : ''} Missed-candidate review is incomplete.`;
}

export function sourceGaps(coverage = {}, candidates = []) {
  const received = coverage.stocks_received, configured = coverage.stocks_configured;
  const stock = Number.isInteger(received) && Number.isInteger(configured) && configured > 0 && received >= 0 && received < configured
    ? `Missing stock rows: ${configured - received}/${configured}.` : '';
  const failed = [...new Set(candidates.filter(row => row.chain_status === 'SOURCE_FAILURE').map(row => row.ticker))].sort();
  const chains = failed.length ? `Failed option sources: ${failed.slice(0, 12).join(', ')}${failed.length > 12 ? ` (+${failed.length - 12} more)` : ''}.` : '';
  const total=coverage.same_day_contract_observations, verified=coverage.same_day_verified_delta_observations;
  const quality=Number.isInteger(total)&&total>=0&&Number.isInteger(verified)&&verified>=0&&verified<=total ? `Verified delta: ${verified}/${total} returned same-day contract observations. Quote freshness and entry checks remain separate.` : Number.isInteger(total)&&total>0&&(verified===undefined||verified===null)?'Verified delta count unreported; do not infer zero.':'';
  return [stock, chains, quality].filter(Boolean).join(' ');
}

function hasVerifiedDelta(o) {
  return (o.delta_verified ?? o.greeks_verified) === true && Number.isFinite(o.delta)
    && ((o.side === 'call' && o.delta > 0 && o.delta <= 1) || (o.side === 'put' && o.delta < 0 && o.delta >= -1));
}

export function boardAvailability(rows, matchingStocks, askRange) {
  if (!rows.length) return 'No stock rows loaded in this snapshot. Contract availability is unknown.';
  const prefix = `${rows.length} stock rows loaded · ${matchingStocks} ${matchingStocks===1?'stock has':'stocks have'} contracts passing your current price and quality filters for this expiry.`;
  if (askRange === null) return 'Enter a valid ask range to see price matches for this expiry.';
  const options = rows.flatMap(row => row.options || []);
  if (!options.length) return prefix + ' No option contracts were returned for this expiry; missing or unchecked sources do not establish that no suitable contracts exist.';
  if (askRange !== undefined) {
    const {ask_min:min, ask_max:max}=askRange;
    if(!Number.isFinite(min)||!Number.isFinite(max)||min<0||max<min)return 'Enter a valid ask range to see price matches for this expiry.';
    const priced=options.filter(o=>Number.isFinite(o.ask)&&o.ask>0&&o.ask>=min&&o.ask<=max);
    const missing=priced.filter(o=>!hasVerifiedDelta(o)).length;
    const label=priced.length===1?'published ask matches':'published asks match';
    const price=`${priced.length} ${label} your range in the loaded snapshot for this expiry.`;
    if(!priced.length)return price+' Missing chain coverage may hide other contracts.';
    const delta=missing?` ${missing} of ${priced.length} ${missing===1?'lacks':'lack'} verified delta.`:'';
    return price+delta+' '+prefix;
  }
  if (matchingStocks > 0) return prefix;
  return prefix + (options.some(hasVerifiedDelta) ? ' Returned quotes do not pass all selected filters; inspect a stock’s contract details for reasons.' : ` None of the ${options.length} returned contracts has verified delta. Contract matching is blocked by missing provider data, not proof that no suitable contracts exist.`);
}
