// Offline only. Both sources must already be normalized to the same book definition.
// The hosted status is insufficient. Never request, print or persist either book here.
import {SPY_SMOKE} from '../spy-quote-smoke-config.js';

const validPrice=n=>Number.isSafeInteger(n)&&n>0;
function usable(book,now){
 return book?.occ===SPY_SMOKE.contract.occ_symbol&&
  typeof book.source==='string'&&/^[a-z][a-z0-9_-]*$/.test(book.source)&&
  book.basis==='NBBO'&&book.delayed===false&&
  Number.isSafeInteger(book.asOfMs)&&book.asOfMs>0&&book.asOfMs<=now&&now-book.asOfMs<=60000&&
  validPrice(book.bidMicros)&&validPrice(book.askMicros)&&book.bidMicros<=book.askMicros;
}
// Integer millionths of a dollar per share. Exact timestamp alignment is deliberately
// conservative. Agreement at a supplied timestamp is not proof of source independence.
export function compareSpyBooks(candidate,reference,now){
 if(!Number.isSafeInteger(now)||!usable(candidate,now)||!usable(reference,now)||
    candidate.source===reference.source||candidate.asOfMs!==reference.asOfMs)
  return 'NOT_COMPARABLE';
 const bid=candidate.bidMicros===reference.bidMicros,ask=candidate.askMicros===reference.askMicros;
 return bid&&ask?'AGREE':bid?'ASK_DIFFERS':ask?'BID_DIFFERS':'BOTH_DIFFER';
}
