import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,mkdir} from 'node:fs/promises';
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
  await writeFile(join(dir,'wrangler.toml'),'changed private configuration');
  git('add','.');git('commit','-m','private config');const privateChange=git('rev-parse','HEAD');
  assert.equal(run('push',dashboard,privateChange),'true');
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
