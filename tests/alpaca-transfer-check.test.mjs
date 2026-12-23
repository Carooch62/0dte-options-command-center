import test from 'node:test';
import assert from 'node:assert/strict';
import {mountOnDemandQuotePanel} from '../alpaca-quote-panel.js';

function panel({blocked=false}={}){
 const nodes=new Map(),downloads=[],calls=[];
 const make=()=>({value:'',textContent:'',replaceChildren(){}});
 const get=id=>{if(!nodes.has(id))nodes.set(id,make());return nodes.get(id);};
 let time=0,tick;
 const input=get('transfer-file');
 input.disabled=true;
 mountOnDemandQuotePanel({getElementById:get,createElement:make},{
  hostname:'0dte-options-command-center-test.h69htk56cq.workers.dev',
  now:()=>time,setInterval:fn=>{tick=fn;},
  fetch:()=>calls.push('network'),get tabStorage(){calls.push('storage');},
  download:(sample,kind)=>{
   if(blocked)throw Error('blocked');
   downloads.push({sample,kind});
  }
 });
 return {
  get,input,downloads,calls,status:()=>get('transfer-status').textContent,
  advance:(ms,render=true)=>{time+=ms;if(render)tick();},
  start:()=>{get('transfer-start').onclick();return JSON.stringify(downloads.at(-1)?.sample,null,2);},
  select:file=>{
   input.files=[typeof file==='string'?new File([file],'sample.json'):file];
   return input.onchange();
  }
 };
}
test('after-hours sample verifies only browser transfer, without data access or enabling quote controls',async()=>{
 const p=panel(),sample=p.start();
 assert.equal(p.downloads[0].kind,'transfer');
 assert.deepEqual(Object.keys(JSON.parse(sample)),['format','id']);
 assert.equal(JSON.parse(sample).format,'isolated-transfer-test-v1');
 assert.equal(p.input.disabled,false);
 p.advance(8300);
 await p.select(sample);
 assert.match(p.status(),/returned in 8\.3 seconds.*No quote checked/);
 assert.equal(p.input.disabled,true);
 for(const id of ['download','quotes','alpaca-discovery-file','alpaca-download','manual-fallback-file'])
  assert.equal(p.get(id).disabled,true,id);
 assert.deepEqual(p.calls,[]);
});
test('wrong download, oversized file and unreadable file never verify or expose contents',async()=>{
 const p=panel(),old=p.start();
 assert.notEqual(old,p.start());
 await p.select(old);
 assert.match(p.status(),/Could not verify/);
 let read=false;
 p.start();
 await p.select({size:1024,text:()=>{read=true;}});
 assert.equal(read,false);
 assert.match(p.status(),/Could not verify/);
 const size=p.start().length;
 await p.select({size,text:async()=>{throw Error('private');}});
 assert.match(p.status(),/Could not verify/);
 assert.doesNotMatch(p.status(),/private/);
});
test('a stalled chooser expires even without a file change event',async()=>{
 const p=panel(),sample=p.start();
 p.advance(60001);
 assert.match(p.status(),/window closed/);
 assert.equal(p.input.disabled,true);
 await p.select(sample);
 assert.match(p.status(),/window closed/);
});
test('the timer includes file reads even if the browser suspended rendering',async()=>{
 const p=panel(),sample=p.start();
 await p.select({size:sample.length,text:async()=>{p.advance(60001,false);return sample;}});
 assert.match(p.status(),/window closed/);
});
test('an earlier file read cannot overwrite a newer attempt',async()=>{
 const p=panel(),old=p.start();
 let complete;
 const first=p.select({size:old.length,text:()=>new Promise(resolve=>{complete=resolve;})});
 const latest=p.start();
 complete(old);
 await first;
 assert.match(p.status(),/Waiting/);
 await p.select(latest);
 assert.match(p.status(),/returned/);
});
test('a blocked download leaves the test input disabled',()=>{
 const p=panel({blocked:true});
 p.start();
 assert.equal(p.input.disabled,true);
 assert.match(p.status(),/Could not start/);
});
