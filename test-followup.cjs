'use strict';
// Exercise the listener, real file snapshots and linked plugin protocol with an isolated model and WeChat.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {identity,verified}=require('./channel.cjs'),{vault}=require('./local.cjs');
const {processOne}=require('./remote.cjs'),{createSearch}=require('./global.cjs');
const {extract}=require('./intent-bridge.cjs'),{layout}=require('./workspace.cjs');
const drive=require('./drive.cjs'),{validPage}=require('./dsh-wechat/intent.cjs');
global.fetch=()=>{throw Error('offline_only')};
const base=fs.mkdtempSync(path.join(path.dirname(__dirname),'offline-dialog-')),w=layout(base,true);
const account=identity({status:'confirmed',bot_token:'mock-only',ilink_user_id:'mine@im.wechat',ilink_bot_id:'robot@im.bot'});
const store=vault(path.join(base,'private'),b=>Buffer.from(b));
let now=Date.now()-8000,seq=500,checks=0,scans=0,prompts=0,reply,answer,expected,deadline=false,offline=false;
const sent=[],requests=[];
function ok(value){assert.ok(value);checks++}
function msg(t,patch={}){
  return {message_type:1,message_state:2,message_id:String(++seq),create_time_ms:++now,
   from_user_id:account.owner,to_user_id:account.bot,context_token:'ctx'+seq,item_list:[{type:1,text_item:{text:t}}],...patch};
}
const first=verified(account,msg('pair'),'pair'),s={...first,enabled:true};store.save(first,null);store.save(s,first);
const names=['大模型实习生.pdf','大模型实习生.docx','电气工程师.pdf','嵌入式实习生.pdf','电气工程师.docx','嵌入式实习生.docx','其他岗位.pdf'];
const docs=names.map((name,i)=>{
  const file=path.join(base,'私有姓名简历-'+name);
  fs.writeFileSync(file,'sample-'+i+'x'.repeat(i));
  return {name:path.basename(file),file,dir:base,size:fs.statSync(file).size,time:now-i*1000,key:drive.stamp(file)};
});
const engine={
 scan(){scans++;return {items:docs,total:docs.length}},
 recheck(f){ok(drive.stamp(f.file)===f.key);return f}
};
const channel={
 async reply(a,text){ok(a.owner===account.owner&&a.context===expected&&text.length<=1600);reply=text},
 async transmit(a,f,stage){
  ok(a.owner===account.owner&&a.bot===account.bot&&a.context===expected);
  for(const name of ['REQUESTING_UPLOAD','UPLOADING','SUBMITTING','SERVER_ACCEPTED'])stage(name);
  sent.push(f.name);
 }
};
async function main(){
  const {scan}=await import('./dsh-wechat/index.js');
  const signal=new AbortController().signal;
  const ws={id:'ws',path:base,sessionIds:['existing']};
  fs.writeFileSync(path.join(w.log,'dsh-session.json'),JSON.stringify({workspace:'ws',id:'existing'}));
  const ctx={workspaceRegistry:{list:()=>[ws],archivedSessionIds:[]},sessionController:{
    async create(){throw Error('Unexpected session')},
    async prompt({sessionId,requestId,content}){
      const file=path.join(w.tmp,requestId+'.intent'),job=JSON.parse(fs.readFileSync(file,'utf8'));
      ok(sessionId==='existing'&&validPage(job.page,job.description));
      ok(Object.keys(job).sort().join(',')==='description,expires,page');
      const text=content[0].text;
      ok(text.includes(requestId+'.intent.json')&&text.includes(job.description)&&text.includes('"newest"'));
      for(const secret of [base,account.token,account.owner,'私有姓名','其他岗位','sample-'])ok(!text.includes(secret));
      requests.push(job.page);prompts++;
      if(deadline)now+=180001;
      const res=typeof answer==='function'?answer(job.page):answer;
      fs.writeFileSync(file+'.json',JSON.stringify(res),{flag:'wx'});
      return {accepted:true};
    }
  }};
  const bridge=(text,options)=>extract(w,text,signal,{...options,tick:()=>offline?Promise.resolve():scan(ctx,base,signal),claimMs:0});
  const search=createSearch(engine,()=>now,bridge);
  async function run(value,phase){
    const m=typeof value==='string'?msg(value):value;
    expected=m.context_token;reply='';
    const result=await processOne(w,store,channel,s,m,0,undefined,search);
    assert.equal(result,phase,JSON.stringify({t:m.item_list[0].text_item.text,result,phase,reply}));checks++;
  }
  const ids=()=>[...reply.matchAll(/^(\d+)\. /gm)].map(m=>Number(m[1]));
  const lookup=async()=>{await run('将简历发我','LISTED');return ids()};
  const firstPage=await lookup();
  ok(firstPage.join(',')==='1,2,3,4,5,6');
  await run(msg('只发大模型和嵌入式的 PDF',{from_user_id:'other'}),'IGNORED');
  await run(msg('只发大模型和嵌入式的 PDF',{group_id:'group'}),'IGNORED');
  await run('不要把所有PDF发我','IGNORED');
  await run('只发大模型的PDF给小王','IGNORED');
  for(const chat of ['今年最大的收获是什么','第一份作业怎么写','现在最新的天气','最近最大的烦恼','只发最新的PDF可以吗']){
    await run(chat,'IGNORED');
  }
  ok(prompts===0&&!sent.length);
  answer={ids:[1,2,4,6]};
  await run('不要电气工程师那份','FILTERED');
  ok(ids().join(',')==='1,2,4,6'&&reply.includes('DSH 筛选')&&!sent.length);
  ok(requests.at(-1)[2].hits.includes('电气工程师'));
  const beforeFormat=prompts;
  await run('只看 PDF','FILTERED');
  ok(ids().join(',')==='1,4'&&prompts===beforeFormat);
  await run('恢复本页','FILTERED');ok(ids().join(',')==='1,2,3,4,5,6');
  await run('详情 4','DETAILS');ok(reply.includes(docs[3].file));
  for(const bad of [{ids:[7]},{ids:[1,1]},{ids:[1],to:'other'},{ids:['1']},{ids:[2,5]},{ids:[3]}, {ids:[]},{path:'X'}, {ids:[1],action:'send'}]){
    answer=bad;await run('只发大模型和嵌入式的 PDF','PAGE_NO_MATCH');ok(!sent.length);
  }
  answer={ids:[4,1]};
  const instruction=msg('只发大模型和嵌入式的 PDF');
  await run(instruction,'SERVER_ACCEPTED');
  ok(sent.join('|')===[docs[0].name,docs[3].name].join('|')&&scans===1);
  await run(instruction,'IGNORED');ok(sent.length===2);
  let nums=await lookup();
  await run(String(nums[2]),'SERVER_ACCEPTED');
  ok(sent.at(-1)===docs[2].name);
  await run(String(nums[2]),'IGNORED');
  await run('刚才那份换成 Word 版','FILTERED');
  ok(ids().length===1&&reply.includes('电气工程师')&&!reply.includes('嵌入式')&&sent.length===3&&scans===2);
  await run(String(ids()[0]),'SERVER_ACCEPTED');
  ok(sent.at(-1)===docs[4].name);
  await run('取消','CANCELLED');
  await run('刚才那份换成 PDF 版','IGNORED');
  nums=await lookup();
  answer=p=>({ids:p.filter(x=>x.ext==='docx'&&x.hits.includes('大模型')).map(x=>x.id)});
  await run('只看大模型的 Word','FILTERED');
  ok(ids().length===1&&ids()[0]===nums[1]);
  await run('都发我','SERVER_ACCEPTED');
  ok(sent.length===5&&sent.at(-1)===docs[1].name);
  nums=await lookup();offline=true;
  await run('只看嵌入式的 Word','FILTERED');ok(ids()[0]===nums[5]&&reply.includes('本机筛选'));
  await run('恢复本页','FILTERED');
  await run('只发最大的 Word','SERVER_ACCEPTED');ok(sent.at(-1)===docs[5].name);
  offline=false;nums=await lookup();
  const delayed=msg('只发最新的PDF');
  await run('下一页','LISTED');
  await run(delayed,'SELECTION_EXPIRED');
  ok(sent.length===6);
  nums=await lookup();answer={ids:[nums[0]]};deadline=true;
  await run('只发大模型的PDF','SELECTION_EXPIRED');
  ok(sent.length===6&&fs.readdirSync(w.tmp).length===0);deadline=false;now-=180001;
  search.clear();
  const before=scans,called=prompts;
  const yesterday=Math.floor((now+28800000)/86400000)*86400000-28800000-3600000;
  const fixtures=['月报-最终版.pdf','月报-最终版-草稿.pdf','月报-终稿.docx','月报-草稿.docx','月报-非最终版.pdf','月报-草稿.txt','月报-定稿.pdf'];
  docs.splice(0,docs.length,...fixtures.map((name,i)=>{
    const file=path.join(base,name);fs.writeFileSync(file,'new-sample-'+i);
    return {file,name,dir:base,time:i===0?yesterday:now,size:fs.statSync(file).size,key:drive.stamp(file)};
  }));
  await run('查找 月报','LISTED');
  const original=ids();
  await run('要最终版，不要草稿','FILTERED');
  ok(ids().join(',')===[original[0],original[2]].join(',')&&sent.length===6);
  await run('把昨天改过的那份发我','SERVER_ACCEPTED');
  ok(sent.at(-1)===fixtures[0]);
  await run(msg('剩下的也发我',{group_id:'group'}),'IGNORED');
  await run(msg('剩下的也发我',{from_user_id:'other'}),'IGNORED');
  await run('剩下的也发我','SERVER_ACCEPTED');
  ok(sent.length===8&&sent.at(-1)===fixtures[2]&&scans===before+1&&prompts===called);
  await run('剩下的也发我','PAGE_NO_MATCH');
  await run('查找 月报','LISTED');const next=ids();
  await run('剩下的也发我','PAGE_NO_MATCH');
  await run('把今天改过的那份发我','FILTERED');ok(ids().length===5&&sent.length===8);
  await run('只看前天修改的文件','PAGE_NO_MATCH');
  await run('恢复本页','FILTERED');
  await run(next[1]+'，'+next[3]+'发我','SERVER_ACCEPTED');
  await run('其余的都发我','SERVER_ACCEPTED');
  ok(sent.length===12&&sent.slice(-2).join('|')===[fixtures[4],fixtures[5]].join('|'));
  await run('取消','CANCELLED');
  await run('剩下的也发我','IGNORED');
  ok(sent.length===12&&scans===before+2&&prompts===called);
  search.clear();
  const beforeUi=scans;
  await run(msg('取件状态',{group_id:'g'}),'IGNORED');
  await run(msg('取件帮助',{from_user_id:'unknown'}),'IGNORED');
  await run('取件状态','INFO');
  ok(reply.includes('1.9 Beta 2')&&reply.includes('暂无有效列表')&&!reply.includes(base)&&!reply.includes(account.owner));
  await run('取件帮助','INFO');ok(reply.includes('直接')&&scans===beforeUi);
  await run('查找 月报','LISTED');const oldPage=ids();
  await run('上一页','PAGE_BOUNDARY');
  await run('取件状态','INFO');ok(reply.includes('本页 6 项'));
  await run('下一页','LISTED');const lastPage=ids();
  ok(lastPage.length===1&&reply.includes('上一页'));
  await run('下一页','PAGE_BOUNDARY');
  await run('详情 '+lastPage[0],'DETAILS');
  await run('上一页','LISTED');const restored=ids();
  ok(restored.length===6&&restored[0]>lastPage[0]&&reply.includes(fixtures[0])&&!reply.includes(fixtures[6]));
  await run('详情 '+oldPage[0],'BAD_DETAIL_NUMBER');
  await run('详情 '+lastPage[0],'BAD_DETAIL_NUMBER');
  await run('下一页','LISTED');
  ok(ids().length===1&&ids()[0]>restored[5]&&scans===beforeUi+1);
  const exact=String(ids()[0]);
  const recheck=engine.recheck;
  engine.recheck=f=>{now+=180001;return recheck(f)};
  await run(exact,'SELECTION_EXPIRED');
  ok(reply.includes('过期')&&sent.length===12);
  engine.recheck=recheck;now-=180001;
  await run('查找 月报','LISTED');
  const nextId=String(ids()[0]);
  const handle=search.handle;
  search.handle=async(...args)=>{const res=await handle(...args);if(res.target)now+=180001;return res};
  await run(nextId,'SELECTION_EXPIRED');now-=180001;
  ok(sent.length===12&&reply.includes('过期')&&prompts===called);
  search.clear();
  const scanStart=scans;
  for(let i=0;i<7;i++) {
    const file=docs[i].file;
    fs.writeFileSync(file,'new-pos-sample-'+i);
    docs[i]={...docs[i],key:drive.stamp(file),size:fs.statSync(file).size};
  }
  await run('查找 月报','LISTED');const list=ids();
  await run(msg('前两份发我',{from_user_id:'stranger'}),'IGNORED');
  await run(msg('前两份发我',{group_id:'room'}),'IGNORED');
  await run('前七份发我','PAGE_NO_MATCH');
  await run('前两份发给小王','IGNORED');
  await run('别发最后一份','IGNORED');
  await run('只看最后两份','FILTERED');ok(ids().join(',')===list.slice(-2).join(',')&&sent.length===12);
  await run('倒数第三份发我','PAGE_NO_MATCH');
  await run('倒数第二份','FILTERED');ok(ids().join(',')===String(list[4])&&sent.length===12);
  await run('恢复本页','FILTERED');
  await run('下一页','LISTED');
  await run('前两份发我','PAGE_NO_MATCH');
  await run('上一页','LISTED');const pageAgain=ids();
  await run('只看前四份','FILTERED');
  await run('前两份发我','SERVER_ACCEPTED');
  ok(sent.slice(-2).join('|')===fixtures.slice(0,2).join('|'));
  await run('看看剩下的','FILTERED');const rest=ids();
  ok(rest.length===2&&rest[0]>pageAgain.at(-1)&&reply.includes(fixtures[2])&&reply.includes(fixtures[3])&&!reply.includes(fixtures[4]));
  await run('详情 '+pageAgain[2],'BAD_DETAIL_NUMBER');
  await run('最后一份发我','SERVER_ACCEPTED');
  ok(sent.at(-1)===fixtures[3]&&sent.length===15);
  await run('剩下的也发我','SERVER_ACCEPTED');
  ok(sent.at(-1)===fixtures[2]&&sent.length===16&&scans===scanStart+1&&prompts===called);
  await run('看看剩下的','PAGE_NO_MATCH');
  await run('取消','CANCELLED');
  for(let i=0;i<7;i++){
    const file=docs[i].file;
    fs.writeFileSync(file,'preview-batch-'+i);
    docs[i]={...docs[i],key:drive.stamp(file),size:fs.statSync(file).size};
  }
  await run('查找 月报','LISTED');
  await run('前两份发我','SERVER_ACCEPTED');
  await run('看看剩下的','FILTERED');const visible=ids();
  await run('看看剩下的','FILTERED');ok(ids().join(',')===visible.join(',')&&visible.length===4);
  await run('只看前两份','FILTERED');
  await run('剩下的也发我','SERVER_ACCEPTED');
  ok(sent.length===20&&sent.slice(-4).join('|')===fixtures.slice(0,4).join('|'));
  await run('查找 月报','LISTED');
  await run('倒数第二份发我','SERVER_ACCEPTED');
  await run('看看剩下的','FILTERED');
  await run('剩下的也发我','SERVER_ACCEPTED');
  ok(sent.length===22&&sent.slice(-2).join('|')===fixtures.slice(4,6).join('|')&&prompts===called);
  search.handle=handle;
  const freshCV=round=>{
    docs.splice(0,docs.length,...names.map((label,i)=>{
      const file=path.join(base,'私有姓名简历-'+label);
      fs.writeFileSync(file,'selection-'+round+'-'+i);
      return {file,name:path.basename(file),dir:base,time:now-1000*i,size:fs.statSync(file).size,key:drive.stamp(file)};
    }));
  };
  freshCV('focus');
  const promptBase=prompts,scanBase=scans;
  const firstCV=await lookup();
  answer={ids:[firstCV[3]]};
  await run('我要投嵌入式岗位','FILTERED');
  ok(ids().join(',')===[firstCV[3],firstCV[5]].join(',')&&reply.includes('PDF 还是 Word'));
  await run('能编辑的那个','SERVER_ACCEPTED');ok(sent.at(-1)===docs[5].name);
  await run('另外三个方向的 PDF 也给我','PAGE_NO_MATCH');
  await run('另外两个方向的 PDF 也给我','SERVER_ACCEPTED');
  ok(sent.slice(-2).join('|')===[docs[0].name,docs[2].name].join('|'));
  ok(prompts===promptBase+1&&scans===scanBase+1);
  freshCV('rank');
  const cv2=await lookup();
  await run('刚才第二个还有别的格式吗？','INFO');
  ok(reply.includes(cv2[0]+' 号 PDF')&&sent.length===25);
  await run('把最新的四个 PDF 发我','INFO');
  ok(reply.includes('少于')&&sent.length===25);
  await run('把最新的两个 PDF 发我','SERVER_ACCEPTED');
  ok(sent.slice(-2).join('|')===[docs[0].name,docs[2].name].join('|'));
  freshCV('tie');docs[3].time=docs[2].time;
  await lookup();await run('把最新的两个 PDF 发我','FILTERED');
  ok(ids().length===3&&reply.includes('并列')&&sent.length===27);
  offline=true;
  freshCV('excluded');await lookup();
  await run('不要电气工程师那份','FILTERED');
  await run('嵌入式那份','FILTERED');
  ok(reply.includes('PDF 还是 Word'));
  await run('PDF','SERVER_ACCEPTED');
  ok(sent.at(-1)===docs[3].name);
  await run('另外两个方向的 PDF 也给我','PAGE_NO_MATCH');
  ok(sent.length===28);
  freshCV('duplicate');docs[1]={...docs[0],dir:base+'other'};
  await lookup();await run('只发大模型 PDF','FILTERED');
  ok(ids().length===2&&sent.length===28);
  freshCV('missing');docs.splice(3,1);await lookup();
  await run('把大模型和嵌入式的 PDF 发我','PAGE_NO_MATCH');
  ok(reply.includes('没')&&sent.length===28);
  freshCV('paired');
  const pairRequest='把大模型的 PDF 和嵌入式的 Word 都发我';
  await lookup();await run(pairRequest,'SERVER_ACCEPTED');
  ok(sent.length===30&&sent.slice(-2).join('|')===[docs[0].name,docs[5].name].join('|'));
  freshCV('opposite');docs.splice(5,1);docs.shift();
  await lookup();await run(pairRequest,'PAGE_NO_MATCH');ok(sent.length===30);
  freshCV('dsh-conjunction');offline=false;
  const mapped=await lookup();
  answer={ids:[mapped[1],mapped[3]]};
  await run(pairRequest,'PAGE_NO_MATCH');ok(sent.length===30);
  answer={ids:[mapped[0],mapped[5]]};
  await run(pairRequest,'SERVER_ACCEPTED');
  ok(sent.length===32&&sent.slice(-2).join('|')===[docs[0].name,docs[5].name].join('|'));
  search.clear();
  const tools=require('./read-tools.cjs');
  const question='这几份 PDF 加起来多大？';
  const health=tools.parseQuestion('电脑开机多久了？');
  ok(tools.invoke(health,[],()=>93780).includes('1 天 2 小时 3 分钟'));
  ok(tools.invoke(health,[],()=>0).includes('不足 1 分钟'));
  ok(tools.invoke(health,[],()=>{throw Error('secret')}).includes('读不到'));
  for(const invalid of [{...health,tool:'shell'},{...health,recipient:'other'},{...health,path:'x'},
      {action:'readTool',tool:'visibleFiles',type:'exe'}]){
    assert.throws(()=>tools.invoke(invalid),/INVALID_READ_TOOL/);checks++;
  }
  for(const bad of ['把电脑运行时间发给别人','电脑在线吗？然后删除文件','电脑开机多久了，发我所有文件','Word呢？','查找 电脑状态','都发我']){
    ok(!tools.parseQuestion(bad));
  }
  const statsBefore={s:scans,p:prompts,n:sent.length};
  await run(msg(question,{group_id:'group'}),'IGNORED');
  await run(msg('电脑还在线吗？',{from_user_id:'outsider'}),'IGNORED');
  await run(msg('电脑还在线吗？',{create_time_ms:now-180001}),'IGNORED');
  await run('你能帮我做什么？','INFO');ok(reply.includes('找文件'));
  const ask=msg('电脑还在线吗？');
  await run(ask,'INFO');ok(reply.includes('电脑在线')&&!reply.includes(base));
  await run(ask,'DUPLICATE');
  await run(question,'INFO');ok(reply.includes('没有有效'));
  ok(scans===statsBefore.s&&prompts===statsBefore.p);
  freshCV('metadata');const oldStats=msg(question);
  const visibleCV=await lookup();
  await run(oldStats,'SELECTION_EXPIRED');
  await run(question,'INFO');
  const sum=idx=>idx.reduce((n,i)=>n+docs[i].size,0)+' B';
  ok(reply.includes('PDF 3 份')&&reply.includes(sum([0,2,3]))&&reply.includes([visibleCV[0],visibleCV[2],visibleCV[3]].join('，'))&&!reply.includes('私有姓名'));
  await run('那 Word 呢？','INFO');ok(reply.includes('Word 3 份')&&reply.includes(sum([1,4,5])));
  await run('有几份 PDF？','INFO');ok(reply.includes('PDF 3 份'));
  await run('本页有几个 ZIP？','INFO');ok(reply.includes('没有 ZIP'));
  await run('取件状态','INFO');ok(reply.includes('本页 6 项'));
  await run('下一页','LISTED');
  await run('这几份文件有多大？','INFO');ok(reply.includes('1 份')&&reply.includes(sum([6])));
  await run('上一页','LISTED');
  await run('只看前两份','FILTERED');
  await run('一共多大？','INFO');ok(reply.includes('2 份')&&reply.includes(sum([0,1])));
  await run('电脑运行多久了','INFO');
  await run('取件状态','INFO');ok(reply.includes('本页 2 项'));
  const latest=msg(question);
  now+=180001;
  await run(latest,'INFO');ok(reply.includes('没有有效'));
  now-=180001;
  ok(sent.length===statsBefore.n&&scans===statsBefore.s+1&&prompts===statsBefore.p);
  search.clear();
  console.log(JSON.stringify({dialog_checks:checks,model_requests:prompts,real_sends:0,mock_files:sent.length,network:false}));
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  store.close();
  if(path.dirname(base)===path.dirname(__dirname)&&path.basename(base).startsWith('offline-dialog-'))fs.rmSync(base,{recursive:true,force:true,maxRetries:3});
});
