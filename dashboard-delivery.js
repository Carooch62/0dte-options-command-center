// Each file contains one complete view from one scan; never combine scan versions.
// The hosted dashboard reads published snapshots through its own Worker. Other
// deployments keep their existing source; previews must not silently use production.
export function dashboardSnapshotBase(location){
 if(location.hostname==='localhost'||location.hostname==='127.0.0.1')return './data/';
 if(location.origin==='https://0dte-options-command-center.h69htk56cq.workers.dev')return '/data/';
 return 'https://raw.githubusercontent.com/Carooch62/0dte-options-command-center/main/data/';
}

// A late or inconsistent response must not roll the board back to an older scan.
export function assertDashboardProgress(previous,incoming){
 if(!previous)return;
 const before=Date.parse(previous.generated_at),after=Date.parse(incoming?.generated_at);
 if(!Number.isFinite(before)||!Number.isFinite(after))throw Error('Invalid scan timestamp');
 const a=previous.scan_id,b=incoming.scan_id;
 if((a&&b&&a===b&&before!==after)||(a&&b&&a!==b&&before===after))
  throw Error('Conflicting scan identity or timestamp; keeping the displayed snapshot');
 if(after<before)throw Error('Published scan is older than the displayed snapshot');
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
