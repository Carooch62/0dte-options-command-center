import {readFileSync} from 'node:fs';
import {freezeCandidateSet,compareCandidateSets} from './candidate-set-profit-benchmark.mjs';
import {enumeratePublishedPool,freezePublishedPool,selectCandidateMarkouts} from './candidate-set-capture.mjs';
const [mode,path]=process.argv.slice(2);
if(!['freeze','compare','enumerate','freeze-pool','markouts'].includes(mode)||!path)throw new Error('Usage: node scripts/audit-candidate-set-profit.mjs freeze|compare|enumerate|freeze-pool|markouts /private/input.json');
const input=JSON.parse(readFileSync(path,'utf8'));
const result=mode==='freeze'?freezeCandidateSet(input):mode==='compare'?compareCandidateSets(input):mode==='enumerate'?enumeratePublishedPool(input):mode==='freeze-pool'?freezePublishedPool(input):selectCandidateMarkouts(input.frozen,input.history);
console.log(JSON.stringify(result,null,2));
