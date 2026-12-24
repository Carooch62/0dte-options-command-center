import {poolRank} from './pool-checkpoints.mjs';
import {readFileSync} from 'node:fs';
import {freezeSuggestion,matchCheckpoints} from './suggestion-capture.mjs';
const [command, first, second, ...rest]=process.argv.slice(2);
const load=path=>JSON.parse(readFileSync(path,'utf8'));
try {
 let result;
 if(command==='freeze'&&first&&!rest.length){
  const handoff=load(first);
  const pool=handoff?.display?.rank_version===poolRank&&handoff.display.cohort==='ISOLATED_DISPLAY';
  if(pool!==Boolean(second))throw Error(pool?'Supply the original private entry pack':'Unexpected entry pack');
  const original=second?load(second):undefined;
  result=freezeSuggestion(handoff,Date.now(),original);
 }
 else if(command==='checkpoints'&&first&&second&&!rest.length) {
  const frozen=load(first),quotes=load(second);
  const history=frozen.rank_version===poolRank&&frozen.cohort==='ISOLATED_DISPLAY'
   ?quotes:Array.isArray(quotes)?quotes:quotes.observations;
  result=matchCheckpoints(frozen,history);
 } else throw new Error('Usage: capture-suggestion-evidence.mjs freeze HANDOFF.json [POOL_ENTRY.json] | checkpoints FROZEN.json QUOTES.json');
 console.log(JSON.stringify(result,null,2));
} catch(error) {console.error(`Suggestion capture failed: ${error.message}`); process.exitCode=1;}
