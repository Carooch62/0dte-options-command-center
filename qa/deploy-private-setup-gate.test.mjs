import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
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
