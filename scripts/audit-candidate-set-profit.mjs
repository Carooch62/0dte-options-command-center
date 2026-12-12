import {readFileSync} from 'node:fs';
import {freezeCandidateSet,compareCandidateSets} from './candidate-set-profit-benchmark.mjs';
const [mode,path]=process.argv.slice(2);
if(!['freeze','compare'].includes(mode)||!path)throw new Error('Usage: node scripts/audit-candidate-set-profit.mjs freeze|compare /private/input.json');
const input=JSON.parse(readFileSync(path,'utf8'));
console.log(JSON.stringify(mode==='freeze'?freezeCandidateSet(input):compareCandidateSets(input),null,2));
