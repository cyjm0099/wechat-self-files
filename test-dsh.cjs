'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {checkPair}=require('./dsh-check.cjs'),{layout}=require('./workspace.cjs');
global.fetch=async()=>{throw Error('offline')};
const dir=fs.mkdtempSync(path.join(__dirname,'offline-dsh-'));
async function test(){
  const {scan}=await import('./dsh-wechat/index.js');
  const w=layout(dir,true),ws={id:'scope',path:dir,sessionIds:[]};
  let prompts=0,created=0,mode='ok';
  const ctx={workspaceRegistry:{list:()=>[ws],archivedSessionIds:[]},sessionController:{
    async create({workspaceId}){assert.equal(workspaceId,ws.id);created++;ws.sessionIds.push('session');return {sessionId:'session'}},
    async prompt({sessionId,requestId,content}){
      assert.equal(sessionId,'session');prompts++;
      const job=JSON.parse(fs.readFileSync(path.join(w.tmp,requestId+'.request'),'utf8'));
      assert.ok(content[0].text.includes(job.name));
      const file=path.join(w.tasks,'微信连接自检',job.name);
      assert.ok(fs.existsSync(file));
      const result=mode==='ok'?path.relative(dir,file):mode;
      fs.writeFileSync(path.join(w.tmp,requestId+'.result'),result,{flag:'wx'});
      return {accepted:true}
    }
  }};
  const run=()=>checkPair(w,{print:()=>{},tick:()=>scan(ctx,dir,new AbortController().signal)});
  const old=path.join(w.tmp,'keep.txt');fs.writeFileSync(old,'unchanged');
  const one=await run();assert.ok(one.same_session&&!one.previous_session);
  assert.equal(one.wechat_sends,0);assert.equal(created,1);assert.equal(prompts,2);
  const two=await run();assert.ok(two.same_session&&two.previous_session);
  assert.equal(created,1);assert.equal(prompts,4);
  mode='NONE';await assert.rejects(run,e=>e.safe==='NO_MATCH');
  mode='../test.txt';await assert.rejects(run,e=>e.safe==='WRONG_PATH');
  await assert.rejects(()=>checkPair(w,{wait:2,tick:()=>new Promise(r=>setTimeout(r,5)),print:()=>{}}),e=>e.safe==='PLUGIN_SILENT');
  assert.deepEqual(fs.readdirSync(w.tmp),['keep.txt']);assert.equal(fs.readFileSync(old,'utf8'),'unchanged');
  assert.deepEqual(fs.readdirSync(path.join(w.tasks,'微信连接自检')),[]);
  console.log(JSON.stringify({new_pair:true,reused_pair:true,no_match_blocked:true,wrong_path_blocked:true,silent_timeout:true,real_sends:0}));
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  if(path.dirname(dir)===__dirname&&path.basename(dir).startsWith('offline-dsh-'))fs.rmSync(dir,{recursive:true,force:true})
});
