import {poolHistory} from './pool-checkpoints.mjs';
import {readFileSync} from 'node:fs';
import {freezeSuggestion,matchCheckpoints} from './suggestion-capture.mjs';
const [command, first, second, ...rest]=process.argv.slice(2);
const load=path=>JSON.parse(readFileSync(path,'utf8'));
try {
 let result;
 if(command==='freeze'&&first&&!second&&!rest.length) result=freezeSuggestion(load(first));
 else if(command==='checkpoints'&&first&&second&&!rest.length) {
  const frozen=load(first),quotes=load(second);
  const history=quotes?.format==='robinhood-research-v1'&&frozen.rank_version==='isolated-alpaca-pool-v1'
   ?poolHistory(frozen,quotes):Array.isArray(quotes)?quotes:quotes.observations;
  result=matchCheckpoints(frozen,history);
 } else throw new Error('Usage: capture-suggestion-evidence.mjs freeze HANDOFF.json | checkpoints FROZEN.json QUOTES.json');
 console.log(JSON.stringify(result,null,2));
} catch(error) {console.error(`Suggestion capture failed: ${error.message}`); process.exitCode=1;}
