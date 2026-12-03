// Per-share ask budget for a dashboard selection, not a scoring or broker access setting.
export const DEFAULT_ASK_RANGE=Object.freeze({ask_min:.10,ask_max:.30});
function amount(value){
 if(typeof value==='string'&&value.trim()==='')return null;
 if(typeof value!=='string'&&typeof value!=='number')return null;
 const n=Number(value);
 return Number.isFinite(n)&&n>=0&&Math.abs(n*100-Math.round(n*100))<1e-7?Math.round(n*100)/100:null;
}
export function normalizeAskRange(range){
 const lo=amount(range?.ask_min),hi=amount(range?.ask_max);
 return lo!==null&&hi!==null&&hi>=lo?{ask_min:lo,ask_max:hi}:null;
}
export function sameAskRange(a,b){
 const left=normalizeAskRange(a),right=normalizeAskRange(b);
 return !!(left&&right&&left.ask_min===right.ask_min&&left.ask_max===right.ask_max);
}
export function askInRange(ask,range){
 return typeof ask==='number'&&Number.isFinite(ask)&&ask>0&&!!range&&ask>=range.ask_min&&ask<=range.ask_max;
}
