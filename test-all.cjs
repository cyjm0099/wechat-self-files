'use strict';
const {spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');
const env={...process.env};
for(const k of Object.keys(env))if(k.startsWith('WECHAT_SELF_')||k==='NODE_OPTIONS')delete env[k];
const suite=['test','test-remote','test-dsh','test-global','test-tray','test-intent','test-batch','test-followup','test-refine','test-dialogue','test-scope','test-onboard'];
let checks=0;
for(const test of suite){
  const result=spawnSync(process.execPath,[test+'.cjs'],{cwd:__dirname,env,windowsHide:true,encoding:'utf8',timeout:150000});
  assert.equal(result.status,0,result.stderr||String(result.error));
  const row=JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(row.real_sends,0);
  if(test==='test-dsh')assert.ok(row.new_pair&&row.reused_pair&&row.wrong_path_blocked&&row.silent_timeout&&row.no_match_blocked);
  else assert.equal(row.network,false);
  for(const [key,n] of Object.entries(row))if(key.endsWith('checks'))checks+=n;
  console.log(test,JSON.stringify(row));
}
assert.ok(checks>=2166);
console.log('PASS',checks,'checks and DSH integration mocks');
