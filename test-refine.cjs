'use strict';
// End to end through the private-message gate. No live accounts, disk scan or network.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
global.fetch=()=>{throw Error('OFFLINE_ONLY')};
const {identity,verified}=require('./channel.cjs'),{vault}=require('./local.cjs');
const {layout}=require('./workspace.cjs'),drive=require('./drive.cjs');
const {processOne}=require('./remote.cjs'),{createSearch}=require('./global.cjs');
const {revision,isFinal,origin,refine}=require('./refine.cjs');
const root=fs.mkdtempSync(path.join(path.dirname(__dirname),'offline-refine-'));
const work=layout(root,true),store=vault(path.join(root,'private'),v=>Buffer.from(v));
const user=identity({status:'confirmed',ilink_user_id:'me@im.wechat',ilink_bot_id:'fake@im.bot',bot_token:'offline'});
let seq=500,now=Date.now()-15000,checks=0,scans=0,models=0,reply='',context,docs,ageNext=false;
const sent=[];
function eq(a,b,msg){assert.deepEqual(a,b,msg);checks++}
function ok(a,msg){assert.ok(a,msg);checks++}
function message(text,extra={}){
  return {from_user_id:user.owner,to_user_id:user.bot,context_token:'ref'+seq,message_id:String(++seq),
    message_type:1,message_state:2,create_time_ms:++now,item_list:[{type:1,text_item:{text}}],...extra};
}
const first=verified(user,message('verify'),'verify'),self={...first,enabled:true};
store.save(first,null);store.save(self,first);
const channel={
  async reply(s,t){eq(s.owner,self.owner);eq(s.context,context);ok(t.length<=1600);reply=t},
  async transmit(s,f,stage){
    eq(s.owner,self.owner);eq(s.bot,self.bot);eq(s.context,context);
    for(const v of ['REQUESTING_UPLOAD','UPLOADING','SUBMITTING','SERVER_ACCEPTED'])stage(v);
    sent.push(f.data.toString());
    if(ageNext){now+=3000;ageNext=false}
  }
};
const search=createSearch({
  scan(){scans++;return {items:docs,total:docs.length}},
  recheck(f){if(f.key!==drive.stamp(f.file))throw Error('CHANGED');return f}
},()=>now,async()=>{models++;return null});
function fixture(group,files){
  docs=files.map((relative,i)=>{
    const file=path.join(root,group,relative),dir=path.dirname(file);
    fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(file,group+'-'+i);
    return {name:path.basename(file),dir,file,time:now-i*60000,size:fs.statSync(file).size,key:drive.stamp(file)};
  });
}
const numbers=()=>Array.from(reply.matchAll(/^(\d+)\. /mg),m=>Number(m[1]));
async function step(t,phase){
  const m=typeof t==='string'?message(t):t;
  reply='';context=m.context_token;
  const len=sent.length;
  const result=await processOne(work,store,channel,self,m,0,undefined,search);
  eq(result,phase,JSON.stringify([m.item_list[0].text_item.text,reply,result,phase]));
  if(!['SERVER_ACCEPTED','BATCH_STOPPED'].includes(result))eq(sent.length,len);
}
async function start(){await step('查找 报告','LISTED');return numbers()}
async function test(){
  for(const [name,v] of [['报告v1.pdf',[1]],['报告-V10.PDF',[10]],['报告 v1.10.5.docx',[1,10,5]],['报告第四版.pdf',[4]],['报告第十一版.txt',[11]],['报告第十二版.pdf',[12]],['报告第20版.pdf',[20]]])
    eq(revision({name})?.v,v,name);
  for(const name of ['报告.pdf','2026-10-01.pdf','报告-v1-v2.pdf','报告-v10-草稿.pdf','报告-V4-备份.pdf','报告-v1（1）.pdf','报告-v2.1-rc1.docx','报告-v20-beta.1.pdf','报告-v12-副本.pdf','报告第十十版.pdf','报告.v6pre.pdf'])
    eq(revision({name}),null,name);
  for(const name of ['非最终版','未定稿','not-final','non_final','pre-final','backup-final','初稿-最终版','终稿-待确认','最终版(1)','最终版-副本','草稿-正式版'])eq(isFinal(name),false,name);
  for(const name of ['报告-final','报告-终稿','材料最终版','报告 已定稿'])ok(isFinal(name));
  const cross=[{name:'报告.pdf',dir:'D:\\相同\\提交'},{name:'报告.pdf',dir:'E:\\相同\\提交'}];
  ok(origin(cross[0],cross).includes('D盘'));ok(origin(cross[1],cross).includes('E盘'));
  eq(refine('E盘的那份发我',{choices:new Map([[1,cross[0]],[2,cross[1]]])}).numbers,[2]);
  fixture('mix',['甲/提交/报告.pdf','乙/提交/报告.pdf','乙/提交/报告.docx','甲/报告.docx','桌面/报告.pdf','下载/报告.pdf','丙/提交/报告.pdf']);
  const ids=await start();
  eq(ids.length,6);ok(reply.includes('甲/提交')&&reply.includes('乙/提交')&&!reply.includes(root)&&!reply.includes('丙/'));
  ok(reply.includes('北京时间'));
  for(const extra of [{group_id:'grp'},{room_id:'grp'},{from_user_id:'unknown'},{to_user_id:'stranger'},{message_state:1}])
    await step(message('把桌面那份发我',extra),'IGNORED');
  await step('1和2有什么区别？','INFO');
  eq(numbers(),ids.slice(0,2));ok(reply.includes('未读正文')&&!reply.includes(root));
  await step('取件状态','INFO');ok(reply.includes('本页 2 项'));
  await step('3','INVALID_NUMBER');
  await step('对比 1 和 7','INFO');ok(!reply.includes('丙'));
  await step('上一步','FILTERED');eq(numbers(),ids);
  await step('只看 PDF','FILTERED');eq(numbers(),[1,2,5,6]);
  await step('只看甲目录','FILTERED');eq(numbers(),[1]);
  await step('只看乙目录','PAGE_NO_MATCH');
  await step('上一步','FILTERED');eq(numbers(),[1,2,5,6]);
  await step('只看提交文件夹里的','FILTERED');eq(numbers(),[1,2]);
  await step('把这份发我','INFO');ok(reply.includes('编号'));
  await step('撤销上一步','FILTERED');eq(numbers(),[1,2,5,6]);
  await step('撤销上一步','FILTERED');eq(numbers(),ids);
  await step('上一步','INFO');
  await step('只看 PDF','FILTERED');
  await step('只看桌面上的','FILTERED');eq(numbers(),[5]);
  const old=message('把这份发我');
  await step('上一步','FILTERED');
  await step(old,'SELECTION_EXPIRED');
  await step('只看丙目录','PAGE_NO_MATCH');
  await step('甲里的那份发我','SERVER_ACCEPTED');
  eq(sent,['mix-0']);eq(scans,1);eq(models,0);
  await start();
  await step('只看 PDF','FILTERED');await step('只看下载里的','FILTERED');
  await step('就把这份发我','SERVER_ACCEPTED');eq(sent.at(-1),'mix-5');
  await start();await step('只看PDF','FILTERED');await step('下一页','LISTED');
  await step('上一步','INFO');ok(reply.includes('没有可撤销'));
  await step('上一页','LISTED');await step('1','INVALID_NUMBER');
  await step('取消','CANCELLED');await step('上一步','IGNORED');
  fixture('revision',['报告-v2.pdf','报告-v1.pdf','报告-v10.pdf','报告-v10-草稿.pdf','报告-v12-备份.pdf','报告-v1.1.pdf']);
  const versions=await start(),before=scans;
  await step('把最新版发我','INFO');
  ok(reply.includes('歧义')&&reply.includes('最新为 '+versions[0])&&reply.includes('最高版号为 '+versions[2]));
  for(const t of ['最新的一份发我','最新的一份 PDF 发我','把最新版的报告发我','请把最新版的 PDF 报告发我']){
    await step(t,'INFO');ok(reply.includes('未发送'));eq(numbers(),versions);
  }
  await step('哪个更新？','INFO');eq(numbers(),versions);
  await step('只看 V1','FILTERED');eq(numbers(),[versions[1]]);
  await step('恢复本页','FILTERED');await step('上一步','INFO');
  await step('只看v1.1','FILTERED');eq(numbers(),[versions[5]]);
  await step('上一步','FILTERED');await step('只看第2版','FILTERED');eq(numbers(),[versions[0]]);
  await step('恢复本页','FILTERED');
  await step('把v3发我','PAGE_NO_MATCH');await step('把版本号最高的那份发我','SERVER_ACCEPTED');
  eq(sent.at(-1),'revision-2');eq(scans,before);
  await start();await step('把最后修改的那份发我','SERVER_ACCEPTED');eq(sent.at(-1),'revision-0');
  await start();await step('把 V1 发我','SERVER_ACCEPTED');eq(sent.at(-1),'revision-1');
  await start();await step('把V10和V2发我','INFO');
  await step('只看 V1.2','PAGE_NO_MATCH');
  eq(models,0);
  fixture('tie',['报告-V1.10.pdf','报告-v1.9.pdf','报告-V1.10.docx','报告-V2-备份.pdf']);
  const tied=await start();
  await step('把版本号最高的发我','FILTERED');eq(numbers(),[tied[0],tied[2]]);
  await step('只看PDF','FILTERED');eq(numbers(),[tied[0]]);
  await step('上一步','FILTERED');eq(numbers(),[tied[0],tied[2]]);
  await step('都发我','SERVER_ACCEPTED');eq(sent.slice(-2),['tie-0','tie-2']);
  fixture('final',['报告-终稿.pdf','报告-not-final.pdf','报告-草稿-最终版.pdf','报告-初稿.pdf']);
  const final=await start();
  await step('哪份是最终版？','INFO');ok(reply.includes('标有定稿或最终版的有 '+final[0]+' 号'));
  await step('只要最终版','FILTERED');eq(numbers(),[final[0]]);
  await step('把这份发我','SERVER_ACCEPTED');eq(sent.at(-1),'final-0');
  fixture('split',['报告第3版.pdf','总结第4版.pdf']);
  await start();await step('把版本号最高的发我','INFO');ok(reply.includes('同一份材料'));
  await step('最新版发我','INFO');ok(reply.includes('歧义'));
  await step('第三版发我','SERVER_ACCEPTED');eq(sent.at(-1),'split-0');
  fixture('compare',['报告-V1.pdf','报告-V10.pdf','报告-V12.docx']);
  const trio=await start();
  await step('把最新的 PDF 发我','INFO');eq(numbers(),trio.slice(0,2));
  await step('版本号最高的发我','SERVER_ACCEPTED');eq(sent.at(-1),'compare-1');
  fixture('choose',['甲/报告.pdf','乙/报告.pdf','丙/报告.pdf','丁/报告.pdf']);
  const four=await start();
  await step('对比 '+four[0]+' 和 '+four[2],'INFO');eq(numbers(),[four[0],four[2]]);
  const beforePair=sent.length;
  await step('都发我','SERVER_ACCEPTED');eq(sent.slice(beforePair),['choose-0','choose-2']);
  fixture('draft',['月报-最终版-草稿.pdf','月报-终稿.pdf']);
  for(const t of ['只发月报最终版','把那份最终版发我','把最终版的 PDF 发我']){
    const pair=await start();
    if(t==='只发月报最终版'){await step(t,'FILTERED');eq(numbers(),[pair[1]]);}
    else if(t==='把那份最终版发我'){await step(t,'SERVER_ACCEPTED');eq(sent.at(-1),'draft-1');}
    else{await step(t,'ALREADY_ATTEMPTED_FILE');eq(sent.at(-1),'draft-1');}
  }
  fixture('negative',['桌面/报告V2.pdf','下载/报告V1.pdf']);
  const beforeSend=sent.length;
  for(const t of ['不要把V2发我','桌面那份发给小王','把V2发给我妈妈','只发最新的PDF可以吗','不要发我','把这个发我？','把下载里的发给群里','发给别人','先别发桌面那份','能不能把V1发我？','把V1和不存在的V12发我']){
    await start();
    const m=message(t);context=m.context_token;
    await processOne(work,store,channel,self,m,0,undefined,search);
    eq(sent.length,beforeSend,t);
  }
  await start();await step('只看桌面上的','FILTERED');
  fs.appendFileSync(docs[0].file,'different');
  await step('这份发我','BATCH_STOPPED');eq(sent.length,beforeSend);
  fixture('expires',['桌面/报告月报.pdf','下载/报告月报.pdf']);
  // Start just inside the real inbound freshness window, then advance the fake page clock.
  now=Date.now()-174000;
  await start();await step('只看桌面的','FILTERED');
  const tick=now;now+=178000;await step('上一步','FILTERED');
  ok(reply.includes('秒'));now+=3000;
  await step('都发我','SELECTION_EXPIRED');eq(sent.length,beforeSend);now=tick;
  await start();now+=178000;ageNext=true;
  await step('都发我','BATCH_STOPPED');ok(reply.includes('过期'));eq(sent.length,beforeSend+1);eq(sent.at(-1),'expires-0');
  console.log(JSON.stringify({refine_checks:checks,network:false,real_sends:0,mock_files:sent.length}));
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  search.clear();store.close();
  if(path.dirname(root)===path.dirname(__dirname)&&path.basename(root).startsWith('offline-refine-'))
    fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
});
