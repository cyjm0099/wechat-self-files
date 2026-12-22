'use strict';
// Only exchange local file-location requests. No listener, WeChat credentials or uploads.
const fs=require('node:fs'),path=require('node:path'),{randomBytes}=require('node:crypto');
const {setTimeout:sleep}=require('node:timers/promises');
const {layout,verify,unique,locate}=require('./workspace.cjs');
const descriptions={
  PLUGIN_SILENT:'插件未认领任务。请检查 DSH 是否打开了指定工作区，插件是否已启用。',
  NO_SESSION:'插件已认领，但尚未建立会话。请检查 DSH 的会话服务。',
  NO_RESULT:'会话未及时写回定位结果，请检查 DSH 是否在等待审批或模型响应。',
  NO_MATCH:'DSH 未找到唯一测试文件。',WRONG_PATH:'DSH 返回的位置与测试文件不一致。',
  SESSION_CHANGED:'两次定位的会话或工作区不同。',BAD_RECORD:'结果记录格式异常。',
  FILE_CHANGED:'临时文件被更改，已保留供核对。',RULES_CONFLICT:'工作区规则与工具不一致，请先核对原规则。',
  EACCES:'没有工作区写权限。',EPERM:'当前进程不能访问工作区。',ENOENT:'请核对工作区和助手目录。'
};
function must(ok,code){if(!ok)throw Object.assign(new Error(code),{safe:code})}
function read(p){
  verify(path.dirname(p));
  const st=fs.lstatSync(p);
  must(st.isFile()&&st.nlink===1&&st.size<=2048,'BAD_RECORD');
  return fs.readFileSync(p,'utf8');
}
function session(p){
  if(!fs.existsSync(p))return null;
  const s=JSON.parse(read(p));
  must(typeof s.workspace==='string'&&s.workspace&&typeof s.id==='string'&&s.id,'BAD_RECORD');
  return JSON.stringify([s.workspace,s.id]);
}
function discard(p,expected){
  try{if(read(p)===expected)fs.unlinkSync(p)}catch{}
}
async function checkPair(w,{tick=()=>sleep(500),wait=120000,print=console.log}={}){
  const folder=verify(path.join(w.tasks,'微信连接自检'),true);
  const file=path.join(w.log,'dsh-session.json');
  const prev=session(file);
  let first=prev;
  for(let step=1;step<=2;step++){
    const id='wx-'+randomBytes(16).toString('hex');
    const name='自检 '+step+'-'+id.slice(3,15)+'.txt';
    const doc=path.join(verify(folder),name);
    const req=path.join(verify(w.tmp),id+'.request'),claimed=path.join(w.tmp,id+'.claimed'),reply=path.join(w.tmp,id+'.result');
    const content='DSH local check '+id;
    const expires=Date.now()+wait;
    const payload=JSON.stringify({name,expires});
    const part=req+'.partial';
    let issued=false,answer;
    fs.writeFileSync(doc,content,{flag:'wx'});
    try{
      const expected=unique(w,name);
      must(expected.dir===folder&&!fs.existsSync(reply)&&!fs.existsSync(claimed)&&!fs.existsSync(req),'BAD_RECORD');
      fs.writeFileSync(part,payload,{flag:'wx'});
      fs.renameSync(part,req);issued=true;
      print('第 '+step+'/2 次定位，等待插件认领。');
      let active=false;
      while(Date.now()<expires){
        await tick();
        if(!active&&fs.existsSync(claimed)){
          must(read(claimed)==='1','BAD_RECORD');
          active=true;print('任务已认领，等待 DSH 返回相对路径。');
        }
        if(!active||!fs.existsSync(reply))continue;
        const text=read(reply);
        if(!text.trim())continue;
        answer=text;
        const rel=text.trim();
        must(rel!=='NONE','NO_MATCH');
        must(rel.replaceAll('\\','/')===expected.relative.replaceAll('\\','/'),'WRONG_PATH');
        must(locate(w,rel).relative===expected.relative&&read(doc)===content,'FILE_CHANGED');
        const key=session(file);
        must(key,'NO_SESSION');
        if(!first)first=key;
        must(first===key,'SESSION_CHANGED');
        print('第 '+step+' 次定位通过。');break;
      }
      must(answer!==undefined,!active?'PLUGIN_SILENT':!session(file)?'NO_SESSION':'NO_RESULT');
    }finally{
      if(issued)discard(req,payload);
      discard(part,payload);
      if(answer!==undefined)discard(reply,answer);
      if(issued&&!fs.existsSync(req))discard(claimed,'1');
      discard(doc,content);
    }
  }
  return {lookups:2,same_session:true,previous_session:!!prev,wechat_sends:0};
}
async function main(){
  global.fetch=async()=>{throw Error('No network in DSH check')};
  const w=layout();
  console.log('DSH 微信远程助手联调。保持 DSH 打开，此工具不会调用微信或读取微信密码。');
  console.log('将使用 DSH 当前模型做两次文件定位，可能消耗模型额度。每次最多等待两分钟。');
  console.log(w.base);
  const report={start:new Date().toISOString(),wechat_sends:0};
  try{
    Object.assign(report,await checkPair(w),{phase:'PASS'});
    console.log('通过。两次定位复用了同一专属会话，未发送微信消息。');
  }catch(e){
    const code=e.safe||e.code||'BAD_RECORD';
    report.phase=/^[A-Z0-9_]+$/.test(code)?code:'BAD_RECORD';
    console.error(report.phase,descriptions[report.phase]||'未通过，请检查 DSH 的提示。');
    process.exitCode=1;
  }finally{
    fs.writeFileSync(path.join(verify(w.log),'dsh-check-'+randomBytes(5).toString('hex')+'.json'),
      JSON.stringify({...report,end:new Date().toISOString()})+'\n',{flag:'wx'});
  }
}
if(require.main===module)main().catch(e=>{console.error(descriptions[e.safe||e.code]||'请检查目录、规则和权限。');process.exitCode=1});
module.exports={checkPair};
