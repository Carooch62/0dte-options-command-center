import {readFileSync} from 'node:fs';
import {freezeSuggestion,matchCheckpoints} from './suggestion-capture.mjs';
const [command, first, second, ...rest]=process.argv.slice(2);
const load=path=>JSON.parse(readFileSync(path,'utf8'));
try {
 let result;
 if(command==='freeze'&&first&&!second&&!rest.length) result=freezeSuggestion(load(first));
 else if(command==='checkpoints'&&first&&second&&!rest.length) {
  const quotes=load(second);
  result=matchCheckpoints(load(first),Array.isArray(quotes)?quotes:quotes.observations);
 } else throw new Error('Usage: capture-suggestion-evidence.mjs freeze HANDOFF.json | checkpoints FROZEN.json QUOTES.json');
 console.log(JSON.stringify(result,null,2));
} catch(error) {console.error(`Suggestion capture failed: ${error.message}`); process.exitCode=1;}
