import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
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
