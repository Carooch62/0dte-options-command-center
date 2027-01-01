import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,relative,resolve,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {execFileSync,spawnSync} from 'node:child_process';

const gate=fileURLToPath(new URL('../scripts/private-setup-deploy-gate.sh',import.meta.url));
test('dashboard-only pushes cannot provision private bindings',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'deploy-gate-'));
 const git=(...args)=>execFileSync('git',args,{cwd:dir,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 const run=(event,before,after)=>{
  const r=spawnSync('bash',[gate,event,before,after],{cwd:dir,encoding:'utf8',timeout:10000});
  assert.equal(r.status,0,r.stderr);return r.stdout.trim();
 };
 try{
  git('init','-b','main');git('config','user.email','test@example.invalid');git('config','user.name','Synthetic Test');
  await writeFile(join(dir,'dashboard-delivery.js'),'initial');
  await writeFile(join(dir,'wrangler.toml'),'initial');
  git('add','.');git('commit','-m','base');const base=git('rev-parse','HEAD');
  await writeFile(join(dir,'dashboard-delivery.js'),'updated');
  git('add','.');git('commit','-m','dashboard only');const dashboard=git('rev-parse','HEAD');
  assert.equal(run('push',base,dashboard),'false');
  // Code-only releases of these modules must not reprovision private bindings.
  await mkdir(join(dir,'.github','workflows'),{recursive:true});
  await writeFile(join(dir,'.github','workflows','deploy-worker.yml'),'updated paths');
  await writeFile(join(dir,'production-pilot-broker.js'),'updated broker');
  await writeFile(join(dir,'production-suggestion-evaluator.js'),'updated evaluator');
  for(const path of ["production-pilot-route.js","production-pilot-gate.js","scan-queue.js","production-quote-bridge.js","contract-watch.js","robinhood-review.js","production-option-suggestions.js","coverage-report.js","brokerage-history.js","execution-evidence.js","robinhood-panel.js","quote-review-bridge.js","shadow-review.js","shadow-review-panel.js"])
   await writeFile(join(dir,path),'updated dependency');
  git('add','.');git('commit','-m','worker module paths');const modules=git('rev-parse','HEAD');
  assert.equal(run('push',dashboard,modules),'false','module and workflow changes skip private setup');
  await writeFile(join(dir,'wrangler.toml'),'changed private configuration');
  git('add','.');git('commit','-m','private config');const privateChange=git('rev-parse','HEAD');
  assert.equal(run('push',modules,privateChange),'true');
  assert.equal(run('push','',''), 'false');
  assert.equal(run('push','not-a-sha',privateChange),'false');
  assert.equal(run('workflow_dispatch','',''),'true');
  assert.equal(run('pull_request',base,dashboard),'false');
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('shallow CI checkout fetches the before commit, and missing history fails closed',async()=>{
 const root=await mkdtemp(join(tmpdir(),'deploy-gate-shallow-'));
 const source=join(root,'source'),clone=join(root,'clone');
 const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 const run=(before,after)=>{
  const r=spawnSync('bash',[gate,'push',before,after],{cwd:clone,encoding:'utf8',timeout:10000});
  assert.equal(r.status,0,r.stderr);return r.stdout.trim();
 };
 try{
  await mkdir(source);
  git(source,'init','-b','main');git(source,'config','user.email','test@example.invalid');git(source,'config','user.name','Synthetic Test');
  await writeFile(join(source,'wrangler.toml'),'before');
  git(source,'add','.');git(source,'commit','-m','base');const base=git(source,'rev-parse','HEAD');
  await writeFile(join(source,'wrangler.toml'),'after');
  git(source,'add','.');git(source,'commit','-m','private change');const head=git(source,'rev-parse','HEAD');
  git(root,'clone','--depth=1',pathToFileURL(source).href,clone);
  const absent=spawnSync('git',['cat-file','-e',base+'^{commit}'],{cwd:clone});
  assert.notEqual(absent.status,0,'fixture must be shallow');
  assert.equal(run(base,head),'true','fetch and compare the actual previous commit');
  assert.equal(run('f'.repeat(40),head),'false','missing previous commit must not provision');
 }finally{await rm(root,{recursive:true,force:true});}
});

test('only the exact scheduled quote shutdown skips private setup',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'pilot-shutdown-gate-'));
 const git=(...args)=>execFileSync('git',args,{cwd:dir,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 const run=(before,after)=>{
  const r=spawnSync('bash',[gate,'push',before,after],{cwd:dir,encoding:'utf8',timeout:10000});
  assert.equal(r.status,0,r.stderr);return r.stdout.trim();
 };
 const beforeText='[vars]\nROBINHOOD_UNATTENDED_CONFIRMED = "true"\nWATCH_QUOTE_PILOT_ENABLED = "true"\nOTHER = "true"\n';
 const off=beforeText.replaceAll(' = "true"',' = "false"').replace('OTHER = "false"','OTHER = "true"');
 const commit=message=>{git('add','.');git('commit','-m',message);return git('rev-parse','HEAD');};
 try{
  git('init','-b','main');git('config','user.email','test@example.invalid');git('config','user.name','Synthetic Test');
  await writeFile(join(dir,'wrangler.toml'),beforeText);const base=commit('base');
  await writeFile(join(dir,'wrangler.toml'),off);const disabled=commit('disable pilot');
  assert.equal(run(base,disabled),'false','exact shutdown does not configure credentials');
  await writeFile(join(dir,'wrangler.toml'),off.replace('OTHER = "true"','OTHER = "false"'));
  const extra=commit('other setting');assert.equal(run(base,extra),'true','extra changes require setup');
  assert.equal(run(disabled,base),'true','re-enabling is not a shutdown');
  await writeFile(join(dir,'wrangler.toml'),off);await writeFile(join(dir,'robinhood-live.js'),'changed');
  const privateChange=commit('private code');assert.equal(run(base,privateChange),'true','private code still requires setup');
  git('checkout','--detach',base);
  await writeFile(join(dir,'wrangler.toml'),beforeText.replace('WATCH_QUOTE_PILOT_ENABLED = "true"','WATCH_QUOTE_PILOT_ENABLED = "false"'));
  const partial=commit('partial');assert.equal(run(base,partial),'true','partial shutdown is not exempt');
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('production pilot modules trigger a main-branch Worker deployment',async()=>{
 const workflow=await readFile(new URL('../.github/workflows/deploy-worker.yml',import.meta.url),'utf8');
 const push=workflow.match(/^  push:\n([\s\S]*?)(?=^  \S)/m)?.[1];
 assert.ok(push,'push configuration is required');
 assert.match(push,/^    branches: \[main\]$/m);
 const paths=push.match(/^    paths: \[([^\n]+)\]$/m)?.[1];
 assert.ok(paths,'explicit push paths are required');
 const entries=[...paths.matchAll(/'([^']+)'/g)].map(m=>m[1]);
 for(const path of ['production-pilot-broker.js','production-suggestion-evaluator.js','.github/workflows/deploy-worker.yml'])
  assert.ok(entries.includes(path),path+' must trigger the Worker deployment');
});

function mainPushPaths(workflow){
 const push=workflow.match(/^  push:\n([\s\S]*?)(?=^  \S)/m)?.[1];
 assert.ok(push,'main push configuration is required');
 assert.match(push,/^    branches: \[main\]$/m);
 const paths=push.match(/^    paths: \[([^\n]+)\]$/m)?.[1];
 assert.ok(paths,'explicit push paths are required');
 return [...paths.matchAll(/'([^']+)'/g)].map(m=>m[1]);
}
function matchesPath(pattern,path){
 // Support the positive GitHub path patterns used by these workflows.
 assert.ok(!/[!?\[\]{}+\\]/.test(pattern),'unsupported path pattern: '+pattern);
 let expr='^';
 for(let i=0;i<pattern.length;i++){
  const c=pattern[i];
  if(c==='*'&&pattern[i+1]==='*'){
   if(pattern[i+2]==='/'){expr+='(?:.*/)?';i+=2;}else{expr+='.*';i++;}
  }else if(c==='*')expr+='[^/]*';
  else if('\\^$.+()[]{}|'.includes(c))expr+='\\'+c;
  else expr+=c;
 }
 return new RegExp(expr+'$').test(path);
}
test('all Worker imports and published browser assets trigger deployment',async()=>{
 const root=fileURLToPath(new URL('../',import.meta.url));
 const workflow=await readFile(join(root,'.github/workflows/deploy-worker.yml'),'utf8');
 const paths=mainPushPaths(workflow);
 const manifest=await readFile(join(root,'scripts/build-assets.mjs'),'utf8');
 const assetList=manifest.match(/const assets = \[([\s\S]*?)\];/)?.[1];
 assert.ok(assetList,'explicit browser asset manifest is required');
 const assets=[...assetList.matchAll(/"([^"]+)"/g)].map(m=>m[1]);
 assert.ok(assets.length,'browser assets must not be empty');
 const files=new Set(assets),seen=new Set(),queue=['worker.js'];
 const imports=/\bfrom\s*['"](\.[^'"]+)['"]|\bimport\s*['"](\.[^'"]+)['"]|\bimport\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g;
 while(queue.length){
  const file=queue.pop();if(seen.has(file))continue;
  seen.add(file);files.add(file);
  const source=await readFile(join(root,file),'utf8');
  for(const m of source.matchAll(imports)){
   const ref=(m[1]||m[2]||m[3]).split(/[?#]/)[0];
   const dep=relative(root,resolve(root,dirname(file),ref)).split(sep).join('/');
   assert.ok(dep&&dep!=='..'&&!dep.startsWith('../'),'import outside repository: '+ref);
   files.add(dep);
   if(/\.[cm]?js$/.test(dep)&&!seen.has(dep))queue.push(dep);
  }
 }
 const uncovered=[...files].filter(file=>!paths.some(p=>matchesPath(p,file))).sort();
 assert.deepEqual(uncovered,[],'files that would not deploy on a main-only change');
});
test('deployment path and QA changes do not dispatch a market scan',async()=>{
 const root=fileURLToPath(new URL('../',import.meta.url));
 const workflow=await readFile(join(root,'.github/workflows/market-scan.yml'),'utf8');
 const paths=mainPushPaths(workflow);
 for(const file of ['.github/workflows/deploy-worker.yml','qa/deploy-private-setup-gate.test.mjs'])
  assert.ok(!paths.some(p=>matchesPath(p,file)),file+' must not trigger a production scan');
});
