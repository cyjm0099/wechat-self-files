'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {layout}=require('./workspace.cjs'),{extract}=require('./intent-bridge.cjs');
const {createSearch,parse}=require('./global.cjs'),drive=require('./drive.cjs');
const {identity,verified}=require('./channel.cjs'),{vault}=require('./local.cjs');
const {processOne}=require('./remote.cjs');
global.fetch=()=>{throw Error('OFFLINE_ONLY')};
const root=fs.mkdtempSync(path.join(path.dirname(__dirname),'offline-intent-'));
const work=layout(root,true),scope=path.join(root,'docs');
fs.mkdirSync(scope);
const store=vault(path.join(root,'private'),b=>Buffer.from(b));
const owner=identity({status:'confirmed',bot_token:'offline-only',ilink_user_id:'mine@im.wechat',ilink_bot_id:'bot@im.bot'});
let now=Date.now()-10000,id=0;
function message(text,changes={}){
  return {message_type:1,message_state:2,message_id:String(++id),from_user_id:owner.owner,to_user_id:owner.bot,context_token:'test'+id,create_time_ms:++now,item_list:[{type:1,text_item:{text}}],...changes};
}
const first=verified(owner,message('bind'),'bind'),account={...first,enabled:true};
store.save(first,null);store.save(account,first);
let checks=0,calls=0,files=0,scans=0,answer,query,reply='';
function ok(value){assert.ok(value);checks++}
const request='帮我找一下前几天修改的那份个人简历，应该是 PDF 格式，发我一下。';
async function main(){
  const {scan}=await import('./dsh-wechat/index.js');
  const ws={id:'work',path:root,sessionIds:['existing']};
  fs.writeFileSync(path.join(work.log,'dsh-session.json'),JSON.stringify({workspace:ws.id,id:'existing'}));
  const ctx={workspaceRegistry:{list:()=>[ws],archivedSessionIds:[]},sessionController:{
    async create(){throw Error('Must reuse the existing session')},
    async prompt({sessionId,requestId,content}){
      calls++;ok(sessionId==='existing');
      const target=path.join(work.tmp,requestId+'.intent');
      const job=JSON.parse(fs.readFileSync(target,'utf8'));
      ok(Object.keys(job).sort().join(',')==='description,expires');
      ok(content[0].text.includes(job.description)&&content[0].text.includes(requestId+'.intent.json'));
      ok(!content[0].text.includes(owner.owner)&&!content[0].text.includes(owner.token)&&!content[0].text.includes(scope));
      const sample=/文件名叫《(.+?)》/.exec(job.description)?.[1];
      fs.writeFileSync(target+'.json',answer==='echo'&&sample?JSON.stringify({terms:[sample]}):answer,{flag:'wx'});return {accepted:true}
    }
  }};
  const signal=new AbortController().signal;
  const bridge=text=>extract(work,text,signal,{tick:()=>scan(ctx,root,signal)});
  const engine={scan(q){scans++;query=q;return drive.scan(q,[scope])},recheck(entry){return drive.recheck(entry,[scope])}};
  const search=createSearch(engine,()=>now,bridge);
  const channel={
    async reply(a,text){ok(a.owner===owner.owner&&a.bot===owner.bot);reply=text},
    async transmit(a,f,stage){
      ok(a.owner===owner.owner&&a.bot===owner.bot&&f.name==='应聘简历.PDF');files++;
      for(const x of ['REQUESTING_UPLOAD','UPLOADING','SUBMITTING','SERVER_ACCEPTED'])stage(x);
    }
  };
  const run=(msg,q=search)=>processOne(work,store,channel,account,typeof msg==='string'?message(msg):msg,0,undefined,q);
  for(const attrs of [{from_user_id:'other'},{to_user_id:'other'},{group_id:'group'},{room_id:'room'},{create_time_ms:now-190000},{message_type:2}]){
    ok(await run(message(request,attrs))==='IGNORED');
  }
  for(const t of ['将我的简历发我','查找 简历','查找 昨天 简历','发送 简历.pdf','DSH 发送 简历.pdf','你好','帮我查找前几天的密码文件','将昨天的简历发给小王','帮我找一下昨天的简历，发给群里','不要把我的简历发我']){
    ok(parse(t)?.action!=='interpret')
  }
  ok(scans===0&&calls===0&&files===0);
  for(const name of ['应聘简历.PDF','简历.pdf.docx','旧简历.pdf','简历.docx','报告.pdf']){
    const p=path.join(scope,name);fs.writeFileSync(p,'local test '+name);
    if(name.startsWith('旧'))fs.utimesSync(p,new Date(now-10*86400000),new Date(now-10*86400000));
  }
  answer='{"terms":["简历"]}';
  const initial=message(request);
  assert.equal(await run(initial),'LISTED',JSON.stringify({calls,scans,query,reply}));checks++;ok(scans===1&&files===0&&calls===1);
  ok(reply.includes('DSH 解析')&&reply.includes('近7天')&&reply.includes('应聘简历.PDF')&&!reply.includes('旧简历')&&!reply.includes('docx'));
  ok(query.exact===''&&query.extensions[0]==='.pdf'&&query.to-query.from===7*86400000);
  ok(await run(initial)==='DUPLICATE'&&calls===1);
  ok(await run(message('1',{from_user_id:'other'}))==='IGNORED'&&files===0);
  ok(await run('1')==='SERVER_ACCEPTED'&&files===1);
  ok(await run('1')==='IGNORED'&&files===1);
  ok(fs.readdirSync(work.tmp).length===0);
  for(const malformed of ['broken','{"terms":["工资"]}','{"terms":[]}','{"terms":["简历"],"exact":"简历.pdf"}','{"terms":["简历"],"recipient":"other"}','{"terms":["../简历"]}','{"terms":["简历"],"action":"pick"}','{"terms":["PDF"]}']){
    answer=malformed;
    ok(await run(request)==='SEARCH_HINT');ok(scans===1&&files===1&&fs.readdirSync(work.tmp).length===0);
  }
  answer='{"terms":["简历"]}';
  const local=createSearch(engine,()=>now,t=>extract(work,t,signal,{tick:async()=>{},claimMs:0}));
  const count=calls;
  ok(await run(request,local)==='LISTED'&&reply.includes('本机解析')&&reply.includes('应聘简历.PDF')&&files===1&&calls===count);
  ok(await run('取消',local)==='CANCELLED');
  ok(await run('DSH 查找 这周修改的简历')==='LISTED'&&calls===count+1);
  ok(await run('取消')==='CANCELLED');
  ok(await run('DSH 查找 今天或者昨天的简历')==='SEARCH_HINT'&&calls===count+1);
  ok(await run('DSH 查找 密码.txt')==='SEARCH_HINT'&&calls===count+1);
  const interrupted=new AbortController();
  await assert.rejects(extract(work,request,interrupted.signal,{tick:async()=>interrupted.abort()}),{name:'AbortError'});checks++;
  ok(fs.readdirSync(work.tmp).length===0);
  const example=createSearch({scan(q){query=q;return {items:[],total:0}}},()=>now,async()=>({terms:['简历']}));
  ok(await run('帮我找一下D盘里上周修改的简历，Word格式',example)==='NO_MATCH');
  ok(query.drive==='D'&&query.extensions[0]==='.docx'&&query.to-query.from===7*86400000&&query.exact==='');
  ok(files===1);
  const beforeChecks=calls,initialScans=scans;
  answer='echo';
  ok(await run(message('DSH 自检',{from_user_id:'other'}))==='IGNORED'&&calls===beforeChecks);
  ok(await run(message('DSH 自检',{group_id:'group'}))==='IGNORED'&&calls===beforeChecks);
  const diagnostic=message('DSH 自检');
  ok(await run(diagnostic)==='DSH_CHECK_OK'&&reply.includes('DSH 自检通过')&&calls===beforeChecks+1);
  ok(await run(diagnostic)==='DUPLICATE'&&calls===beforeChecks+1);
  answer='{"terms":["错误"]}';
  ok(await run('dsh自检')==='DSH_CHECK_INVALID'&&!reply.includes('自检通过'));
  const unavailable=createSearch(engine,()=>now,(t,opts)=>extract(work,t,signal,{...opts,tick:async()=>{},claimMs:0}));
  ok(await run('DSH 自检',unavailable)==='DSH_CHECK_OFFLINE'&&reply.includes('未认领'));
  const timeout=createSearch(engine,()=>now,(t,opts)=>extract(work,t,signal,{...opts,limit:0}));
  ok(await run('DSH 自检',timeout)==='DSH_CHECK_TIMEOUT'&&reply.includes('45 秒'));
  ok(files===1&&scans===initialScans&&fs.readdirSync(work.tmp).length===0);
  const roleRequest='把投嵌入式岗位的简历发我';
  answer=JSON.stringify({terms:['嵌入式','简历']});
  ok(await run(roleRequest)==='NO_MATCH');
  ok(query.terms.join(',')==='嵌入式,简历'&&query.exact==='');
  const localOnly=createSearch(engine,()=>now,async()=>null);
  ok(await run(roleRequest,localOnly)==='NO_MATCH');
  ok(query.terms.join(',')==='嵌入式,简历'&&query.exact==='');
  ok(await run('把能编辑的简历发我',localOnly)==='LISTED');
  ok(query.extensions.join(',')==='.docx'&&!reply.includes('应聘简历.PDF')&&files===1);
  ok(await run('找能编辑的 PDF 简历',localOnly)==='SEARCH_HINT'&&files===1);
  console.log(JSON.stringify({intent_checks:checks,mock_prompts:calls,network:false,real_sends:0,mock_files:files,existing_session:true}));
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  store.close();
  if(path.dirname(root)===path.dirname(__dirname)&&path.basename(root).startsWith('offline-intent-'))fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
});
