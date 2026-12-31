import {readFileSync} from 'node:fs';
import {audit} from './option-profit-readiness.mjs';
const path=process.argv[2]||'data/option-observations.json';
console.log(JSON.stringify(audit(JSON.parse(readFileSync(path,'utf8'))),null,2));
