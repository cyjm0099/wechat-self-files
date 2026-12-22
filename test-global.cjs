'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {parse,createSearch}=require('./global.cjs');
const drive=require('./drive.cjs');
const {layout}=require('./workspace.cjs');
const {processOne}=require('./remote.cjs');
const {identity,verified,client}=require('./channel.cjs');
const {vault}=require('./local.cjs');
global.fetch=()=>{throw Error('OFFLINE_ONLY')};
const root=fs.mkdtempSync(path.join(path.dirname(__dirname),'offline-search-')),scope=path.join(root,'盘符'),work=path.join(root,'工作');
fs.mkdirSync(scope);fs.mkdirSync(work);
const w=layout(work,true);
const store=vault(path.join(root,'private'),b=>Buffer.from(b));
const owner=identity({status:'confirmed',ilink_user_id:'mine@im.wechat',ilink_bot_id:'mine@im.bot',bot_token:'synthetic'});
let clock=Date.now()-10000,seq=100000;
function message(text,changes={}){
  return {message_type:1,message_state:2,message_id:String(seq++),create_time_ms:++clock,
    from_user_id:owner.owner,to_user_id:owner.bot,context_token:'ctx'+seq,item_list:[{type:1,text_item:{text}}],...changes};
}
const first=verified(owner,message('bind'),'bind'),active={...first,enabled:true};store.save(first,null);store.save(active,first);
let count=0,files=0,lists=0,expectedFile='',expectedContext='',lastList='';
function ok(x){assert.ok(x);count++}
function write(relative,data){
  const file=path.join(scope,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,data);return file
}
function guard(account){ok(account.owner===owner.owner&&account.bot===owner.bot&&account.context===expectedContext)}
const endpoint={
  async reply(account,text){guard(account);lastList=text;lists++},
  async transmit(account,file,stage){guard(account);ok(file.data.toString()===expectedFile);files++;stage('REQUESTING_UPLOAD');stage('UPLOADING');stage('SUBMITTING');stage('SERVER_ACCEPTED')}
};
const date=Date.parse('2026-12-22T00:30:00+08:00');
let mock;
const engine={scan:q=>mock||drive.scan(q,[scope]),recheck:v=>drive.recheck(v,[scope])};
const search=createSearch(engine,()=>clock);
const run=async(msg,channel=endpoint)=>{
  if(typeof msg==='string')msg=message(msg);
  expectedContext=msg.context_token;
  return processOne(w,store,channel,active,msg,0,undefined,search)
};
async function test(){
  for(const input of ['发送 a.pdf','DSH 发送 a.pdf','搜索 ../windows','查找 a:b','查找 a*','查找 a\nb','全局发送 D:\\x.pdf','查找 2026-02-30 test'])ok(!parse(input,date));
  ok(parse('帮我找一下电脑里的报告.pdf').query.terms[0]==='报告.pdf');
  ok(parse('把昨天的实验报告发给我',date).query.terms[0]==='实验报告');
  ok(parse('全局搜索 E盘 近7天 图纸 pdf',date).query.drive==='E');
  ok(parse('查找 昨天 报告',date).query.from===Date.parse('2026-12-21T00:00:00+08:00'));
  ok(parse('查找 2026-12-21 报告',date).query.to===Date.parse('2026-12-22T00:00:00+08:00'));
  ok(parse('全局发送 报告').action==='format');
  for(const text of ['将我的简历发我','把我的简历发给我','请将我的简历发送给我。','帮我找一下我的简历','发我一份简历','把我电脑上的简历传给我吧','麻烦把我的电脑里的简历发我一下','帮我搜索一下简历']){
    assert.deepEqual(parse(text,date),parse('查找 简历',date));count++;
  }
  for(const text of ['将我的简历发给小王','不要将我的简历发我','将我的简历转发给我','将我的简历发给老板再发我','将我的发我','把../简历发我','将我的简历发我，发给群里','发我一份'])ok(!parse(text,date));
  ok(parse('全局发送 我的简历.pdf').query.exact==='我的简历.pdf');
  ok(parse('查找 我的简历').query.terms[0]==='我的简历');
  ok(parse('将我的简历.pdf发我').query.exact==='');
  ok(parse('请将D盘的昨天的简历发我',date).query.drive==='D');
  const a=write('桌面/项目月报.pdf','one'),b=write('下载/项目月报.pdf','two'),c=write('文档/中文 测试.docx','three');
  fs.utimesSync(a,new Date(date),new Date(date));
  fs.utimesSync(b,new Date(date-86400000),new Date(date-86400000));
  for(const dir of ['Windows','AppData','User Data','微信','WeChat Files','xwechat_files','wxid_123','Chrome','profiles','WeChatSelf','.ssh','private','99-临时文件','密码目录'])write(dir+'/项目月报.pdf','should not match');
  for(const name of ['项目月报密码.txt','项目月报.exe','项目月报token.md','项目月报cookie.pdf','项目月报.lnk','项目月报.pdf:stream']) {
    if(!name.includes(':'))write('文档/'+name,'no')
  }
  fs.symlinkSync(path.join(scope,'下载'),path.join(scope,'目录链接'),'junction');
  const hard=write('桌面/硬链接.pdf','4');fs.linkSync(hard,path.join(scope,'下载/硬链接.pdf'));
  const found=drive.scan(parse('查找 项目 月报').query,[scope]);
  ok(found.items.length===2&&found.total===2&&found.items[0].file===a&&found.items[1].file===b);
  ok(!drive.scan(parse('查找 硬链接').query,[scope]).items.length);
  const yesterday=drive.scan(parse('查找 昨天 月报',date).query,[scope]);
  ok(yesterday.items.length===1&&yesterday.items[0].file===b);
  const filtered=drive.scan(parse('查找 今天 月报',date).query,[scope]);
  ok(filtered.items.length===1&&filtered.items[0].file===a);
  mock=found;
  ok(await run(message('查找 月报',{from_user_id:'other@im.wechat'}))==='IGNORED');
  ok(await run(message('查找 月报',{group_id:'group'}))==='IGNORED');
  ok(await run(message('查找 月报',{to_user_id:'other@im.bot'}))==='IGNORED');
  ok(await run('1')==='IGNORED'&&!files&&!lists);
  ok(await run('全局发送 项目月报.pdf')==='LISTED');
  ok(lastList.includes('桌面')&&lastList.includes('下载')&&lastList.includes('1.')&&!files);
  ok(!lastList.includes(scope)&&lastList.includes('详情'));
  const originalList=lastList;
  ok(await run(message('详情',{from_user_id:'other@im.wechat'}))==='IGNORED'&&lastList===originalList);
  ok(await run(message('详情 2',{group_id:'group'}))==='IGNORED'&&lastList===originalList);
  ok(await run('详情')==='DETAILS'&&lastList.includes(a)&&lastList.includes(b)&&!files);
  ok(await run('详情 2')==='DETAILS'&&lastList.includes(b)&&!lastList.includes(a)&&!files);
  ok(await run('详情 8')==='BAD_DETAIL_NUMBER'&&!files);
  ok(await run(message('2',{from_user_id:'other@im.wechat'}))==='IGNORED');
  const pick=message('2');expectedFile='two';
  ok(await run(pick)==='SERVER_ACCEPTED');ok(files===1);
  ok(await run(pick)==='IGNORED');ok(files===1);
  ok(await run('查找 月报')==='LISTED');ok(await run('2')==='INVALID_NUMBER');ok(files===1);
  ok(await run('查找 月报')==='LISTED');ok(await run('取消')==='CANCELLED');ok(await run('5')==='IGNORED');
  ok(await run('查找 月报')==='LISTED');clock+=180001;ok(!search.route('7',active));clock-=180001;
  mock={...filtered,partial:true};ok(await run('全局发送 项目月报.pdf')==='LISTED');ok(lastList.includes('部分位置'));
  fs.writeFileSync(a,'changed');
  ok(await run('9')==='FILE_CHANGED');ok(files===1);
  mock=null;expectedFile='three';
  ok(await run('全局发送 中文 测试.docx')==='SERVER_ACCEPTED');ok(files===2);
  ok(fs.readFileSync(c,'utf8')==='three');
  ok(await run('全局发送 中文 测试.docx')==='ALREADY_ATTEMPTED_FILE'&&files===2);
  mock={items:[],total:0,partial:false};ok(await run('查找 不存在')==='NO_MATCH');ok(files===2);
  mock={items:Array(8).fill(found.items[1]),total:8,partial:false};
  ok(await run('查找 月报')==='LISTED');ok(lastList.includes('下一页'));
  ok(await run('下一页')==='LISTED');ok(lastList.includes('16.'));
  ok(await run('取消')==='CANCELLED');
  const resume=write('桌面/个人简历.pdf','synthetic-cv');
  mock=null;
  const before=files,beforeLists=lists;
  ok(await run(message('将我的简历发我',{from_user_id:'other@im.wechat'}))==='IGNORED');
  ok(await run(message('将我的简历发我',{group_id:'room'}))==='IGNORED');
  ok(files===before&&lists===beforeLists);
  ok(await run('将我的简历发我')==='LISTED');
  ok(!lastList.includes(resume)&&lastList.includes('个人简历.pdf')&&lists===beforeLists+1&&files===before);
  const label=lastList.match(/\n(\d+)\. /)[1];
  ok(await run('详情'+label)==='DETAILS'&&lastList.includes(resume)&&files===before);
  expectedFile='synthetic-cv';
  ok(await run(label)==='SERVER_ACCEPTED'&&files===before+1);
  ok(await run(label)==='IGNORED'&&files===before+1);
  const names=['简历维护交接文档.md','姓名简历-实习生.pdf','姓名简历-实习生.docx','姓名简历-工程师.docx'];
  mock={items:names.map((name,i)=>({...found.items[0],name,file:path.join(scope,name),time:clock-i})),total:4};
  ok(await run('将我的简历发我')==='LISTED');
  ok(lastList.indexOf('实习生 · PDF')>0&&lastList.indexOf('工程师 · Word')<lastList.indexOf('简历维护交接文档'));
  ok(!lastList.includes(scope)&&lastList.length<180&&lastList.includes('姓名简历'));
  const firstNumber=lastList.match(/\n(\d+)\. /)[1];
  ok(await run('详情 '+firstNumber)==='DETAILS'&&lastList.includes(names[1])&&!lastList.includes(names[2]));
  const detailMsg=message('详情'),expiredMsg=message('详情'),latePick=message(firstNumber);
  clock+=179000;ok(await run(detailMsg)==='DETAILS');clock+=1100;
  ok(await run(expiredMsg)==='SELECTION_EXPIRED'&&!lastList.includes(scope));
  ok(await run(latePick)==='IGNORED');clock-=180100;
  const subdir=path.join(scope,'文'.repeat(240));
  mock={items:Array.from({length:8},(_,i)=>({...found.items[0],file:path.join(subdir,i+'.pdf'),name:i+'.pdf'})),total:8};
  ok(await run('查找 pdf')==='LISTED'&&lastList.includes('下一页'));
  const priorNumber=lastList.match(/\n(\d+)\. /)[1];
  ok(await run('详情')==='DETAILS'&&lastList.length<=1600&&lastList.includes(subdir));
  ok(await run('下一页')==='LISTED'&&lastList.includes('pdf'));
  ok(await run('详情 '+priorNumber)==='BAD_DETAIL_NUMBER');
  ok(await run('取消')==='CANCELLED'&&files===before+1);
  const post=client(async(url,opt)=>{
    const data=JSON.parse(opt.body).msg;
    ok(url.endsWith('/sendmessage')&&data.to_user_id===owner.owner&&data.message_type===2);
    ok(data.item_list.length===1&&data.item_list[0].type===1&&data.item_list[0].text_item.text==='local');
    return {status:200,json:async()=>({ret:0})}
  });
  await post.reply(active,'local');
  await assert.rejects(()=>post.reply(first,'x'),e=>e.safe==='NOT_ENABLED');count++;
  ok(fs.readdirSync(scope).every(name=>!name.startsWith('wx-')));
  console.log(JSON.stringify({global_checks:count,mock_lists:lists,mock_files:files,network:false,real_sends:0}))
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  store.close();
  if(path.dirname(root)===path.dirname(__dirname)&&path.basename(root).startsWith('offline-search-'))fs.rmSync(root,{recursive:true,force:true});
});
