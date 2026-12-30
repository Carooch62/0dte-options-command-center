// Each file contains one complete view from one scan; never combine scan versions.
// The hosted dashboard reads published snapshots through its own Worker. Other
// deployments keep their existing source; previews must not silently use production.
export function dashboardSnapshotBase(location){
 if(location.hostname==='localhost'||location.hostname==='127.0.0.1')return './data/';
 if(location.origin==='https://0dte-options-command-center.h69htk56cq.workers.dev')return '/data/';
 return 'https://raw.githubusercontent.com/Carooch62/0dte-options-command-center/main/data/';
}

// A scan ID can be reused by a rerun. Treat the generation time as part
// of the displayed publication identity, not as a new broker/watch event ID.
export function dashboardSnapshotKey(snapshot){
 return snapshot?JSON.stringify([snapshot.scan_id??null,snapshot.generated_at??null]):null;
}
export function dashboardPlanCurrent(plan,snapshot){
 return !!snapshot&&typeof snapshot.generated_at==='string'&&
  plan?.scanId===snapshot.scan_id&&plan?.scanGeneratedAt===snapshot.generated_at;
}
export function assertDashboardProgress(previous,incoming){
 if(!previous)return;
 const before=Date.parse(previous.generated_at),after=Date.parse(incoming?.generated_at);
 if(!Number.isFinite(before)||!Number.isFinite(after))throw Error('Invalid scan timestamp');
 const a=previous.scan_id,b=incoming.scan_id,ar=previous.workflow_run_id,br=incoming.workflow_run_id;
 if(after<before)throw Error('Published scan is older than the displayed snapshot');
 if(after===before&&((a&&b&&a!==b)||(ar&&br&&ar!==br)))
  throw Error('Conflicting scan identity or timestamp; keeping the displayed snapshot');
 // Re-publication is allowed only when both snapshots identify the same
 // workflow run. A missing/mismatched run ID is not evidence of a rerun.
 if(after>before&&a&&b&&a===b&&(!ar||!br||ar!==br))
  throw Error('Conflicting scan identity or timestamp; keeping the displayed snapshot');
}

const windows=new Set(['today','week','two_weeks','month']);
export async function loadDashboardSnapshot(base,window,read){
 if(!windows.has(window))throw Error('Unknown expiration window');
 const full=async()=>{
  const legacy=await read(`${base}market-dashboard.json?v=${Date.now()}`);
  if(!legacy.ok)throw Error(`HTTP ${legacy.status}`);
  const snapshot=await legacy.json();
  if(snapshot?.delivery_window||!Array.isArray(snapshot?.candidates)||!Number.isFinite(Date.parse(snapshot.generated_at)))throw Error('Invalid research snapshot');
  return snapshot;
 };
 if(window!=='today')return full();
 const response=await read(`${base}market-dashboard-today.json?v=${Date.now()}`);
 if(response.status===404)return full();
 if(!response.ok)throw Error(`HTTP ${response.status}`);
 const snapshot=await response.json();
 if(snapshot?.delivery_window!==window||!snapshot.scan_id||!Array.isArray(snapshot.candidates)||!Number.isFinite(Date.parse(snapshot.generated_at)))throw Error('Invalid expiration snapshot');
 return snapshot;
}
