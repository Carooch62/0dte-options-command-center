// Per-share ask budget for a dashboard selection, not a scoring or broker access setting.
export const DEFAULT_ASK_RANGE=Object.freeze({ask_min:.10,ask_max:.30});
export const ISOLATED_QA_ASK_RANGE=Object.freeze({ask_min:.10,ask_max:1}); // historical
export const ISOLATED_QA_UNCAPPED=Object.freeze({ask_min:0,ask_max:null});
export const isUncappedQaRange=range=>range?.ask_min===0&&range.ask_max===null;
// Only explicitly versioned isolated data can widen QA. Neither dashboard
// inputs nor the default quote/production budget depend on this QA policy.
export function isolatedQaAskRange(batch){
 if(batch?.environment!=='isolated_test')return null;
 if(isUncappedQaRange(batch.qa_ask_range))return ISOLATED_QA_UNCAPPED;
 return sameAskRange(batch.qa_ask_range,ISOLATED_QA_ASK_RANGE)?ISOLATED_QA_ASK_RANGE:null;
}
export function quoteBatchAskRange(batch){return isolatedQaAskRange(batch)??DEFAULT_ASK_RANGE;}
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
 return typeof ask==='number'&&Number.isFinite(ask)&&ask>0&&!!range&&ask>=range.ask_min&&(isUncappedQaRange(range)||ask<=range.ask_max);
}
