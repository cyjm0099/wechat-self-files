'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {parse,createSearch}=require('./global.cjs'),drive=require('./drive.cjs'),batch=require('./batch.cjs');
const {processOne}=require('./remote.cjs'),{identity,verified}=require('./channel.cjs');
const {layout}=require('./workspace.cjs'),{vault}=require('./local.cjs');
global.fetch=async()=>{throw Error('OFFLINE_ONLY')};
const root=fs.mkdtempSync(path.join(path.dirname(__dirname),'offline-batch-'));
const w=layout(root,true),scope=path.join(root,'本机');
const store=vault(path.join(root,'guard'),b=>Buffer.from(b));
const owner=identity({status:'confirmed',ilink_user_id:'mine@im.wechat',ilink_bot_id:'bot@im.bot',bot_token:'local-fake'});
let seq=1000,clock=Date.now()-4000,count=0,reply='',context='',simulateFailure=false,archiveCount=0;
const sent=[];
function message(text,patch={}){return {message_type:1,message_state:2,message_id:String(++seq),create_time_ms:++clock,from_user_id:owner.owner,to_user_id:owner.bot,context_token:'m'+seq,item_list:[{type:1,text_item:{text}}],...patch}}
const initial=verified(owner,message('start'),'start'),s={...initial,enabled:true};
store.save(initial,null);store.save(s,initial);
function ok(v){assert.ok(v);count++}
function write(name,text){const file=path.join(scope,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text);return file}
const channel={
  async reply(account,text){ok(account.owner===owner.owner&&account.bot===owner.bot&&account.context===context&&text.length<=1600);reply=text},
  async transmit(account,file,stage){
    ok(account.owner===owner.owner&&account.bot===owner.bot&&account.context===context);
    stage('REQUESTING_UPLOAD');stage('UPLOADING');stage('SUBMITTING');
    if(simulateFailure&&file.name==='二号.txt')throw Error('interrupted');
    sent.push(file);stage('SERVER_ACCEPTED')
  }
};
let fixture=null,scans=0;
const engine={folders:q=>drive.folders(q,[scope]),collect:f=>drive.collect(f,[scope]),scan:q=>{scans++;return fixture||drive.scan(q,[scope])},recheck:f=>{
  if(fixture){assert.equal(drive.stamp(f.file),f.key);return f}
  return drive.recheck(f,[scope])
}};
const search=createSearch(engine,()=>clock);
async function run(m){
  if(typeof m==='string')m=message(m);
  reply='';context=m.context_token;
  return processOne(w,store,channel,s,m,0,undefined,search);
}
function confirm(){const m=/确认 (\d{6})/.exec(reply);ok(!!m);return '确认 '+m[1]}
function listed(){return Array.from(reply.matchAll(/^(\d+)\. /gm),m=>+m[1])}
function unzip(file,expect){
  const result=spawnSync('python',['-X','utf8','-c',[
    'import sys,io,json,zipfile',
    'z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))',
    'assert z.testzip() is None and len(z.infolist())==len(set(z.namelist()))',
    'print(json.dumps({n:z.read(n).decode("utf8") for n in z.namelist()}))'
  ].join('\n')],{input:file.data,windowsHide:true,timeout:8000});
  assert.equal(result.status,0,result.stderr?.toString());
  assert.deepEqual(JSON.parse(result.stdout),expect);count++;archiveCount++;
}
async function test(){
  for(const t of ['1,2','1，2','1、2','把第 1、2 个文件发我','第1和第2个文件','发送 1,2'])ok(parse(t).numbers.join(',')==='1,2');
  for(const t of ['打包 1、2','把第1、2个文件打包发我'])ok(parse(t).zip);
  ok(parse('把D盘的 PLC 实训文件夹压缩发我').query.drive==='D');
  for(const t of ['打包文件夹 ../../a','打包文件夹 C:\\Windows','打包文件夹 *','将我的简历发给别人','把文件夹打包发给小王'])ok(parse(t)?.action!=='folders');
  for(const t of ['都发我','全部发给我','全发我','请把这些文件都发给我','这页都发我','都传给我','全都发我吧'])ok(parse(t)?.all===true&&!parse(t).zip);
  for(const t of ['不要都发我','都发我吗','都发给他','这些都发我同学','都发我，再给群里','不是都发我','都发我？','全部','都发'])ok(!parse(t)?.all);
  ok(parse('这两个都发我').count===2&&parse('两份都发我').count===2&&parse('这3个都发我').count===3);
  ok(parse('都打包发我').all&&parse('都打包发我').zip);
  ok(await run('都发我')==='SELECTION_EXPIRED'&&sent.length===0);
  const folder='00-PLC 实训';
  const f1=write(folder+'/一号.txt','内容甲');
  const f2=write(folder+'/图纸/二号.txt','内容乙');
  write(folder+'/密码.txt','blocked');write(folder+'/data.exe','blocked');write(folder+'/private/内部.pdf','blocked');
  write('Windows/PLC 实训/跳过.txt','blocked');write('外部/跳过.txt','blocked');
  fs.symlinkSync(path.join(scope,'外部'),path.join(scope,folder,'目录链接'),'junction');
  ok(await run(message('打包文件夹 PLC 实训',{from_user_id:'other'}))==='IGNORED');
  ok(await run('把 PLC 实训文件夹压缩发我')==='LISTED'&&listed().length===1&&reply.includes(folder));
  const n=listed()[0];
  ok(await run('都发我')==='INVALID_NUMBER'&&sent.length===0);
  ok(await run(String(n))==='AWAIT_CONFIRM'&&reply.includes('2 份')&&reply.includes('已跳过')&&!reply.includes('密码.txt')&&!sent.length);
  const old=confirm();
  ok(await run('都发我')==='AWAIT_CONFIRM'&&!sent.length);
  ok(await run(message(old,{group_id:'not-private'}))==='IGNORED');
  ok(await run(message(old,{from_user_id:'other'}))==='IGNORED');
  ok(await run('确认 000000')==='CODE_MISMATCH'&&!sent.length);
  ok(await run('清单')==='MANIFEST'&&reply.includes('图纸/二号.txt'));
  ok(await run('1')==='AWAIT_CONFIRM'&&!sent.length);
  const action=message(old);
  ok(await run(action)==='SERVER_ACCEPTED'&&sent.length===1&&sent[0].name===folder+'.zip');
  unzip(sent[0],{[folder+'/一号.txt']:'内容甲',[folder+'/图纸/二号.txt']:'内容乙'});
  ok(await run(action)==='DUPLICATE'&&sent.length===1);
  ok(await run(old)==='SELECTION_EXPIRED');
  ok(fs.readFileSync(f1,'utf8')==='内容甲'&&fs.readFileSync(f2,'utf8')==='内容乙');
  ok(await run('打包文件夹 PLC 实训')==='LISTED');ok(await run(String(listed()[0]))==='AWAIT_CONFIRM');
  const changed=confirm();
  write(folder+'/新增.docx','new');
  ok(await run(changed)==='BATCH_STOPPED'&&sent.length===1);
  const f3=write('其他/三号.txt','内容丙');
  const item=file=>({file,name:path.basename(file),size:fs.statSync(file).size,dir:path.dirname(file),key:drive.stamp(file),time:Date.now()});
  fixture={items:[f1,f2,f3].map(item),total:3};
  async function select(){ok(await run('查找 号')==='LISTED');return listed()}
  let nums=await select();
  ok(reply.includes('都发我'));
  ok(await run(message('都发我',{from_user_id:'other'}))==='IGNORED');
  ok(await run(message('都发我',{group_id:'group'}))==='IGNORED');
  ok(await run('这两份都发我')==='INVALID_NUMBER'&&sent.length===1);
  const expired=message('都发我');clock+=180001;
  ok(await run(expired)==='SELECTION_EXPIRED'&&sent.length===1);clock-=180001;
  nums=await select();
  ok(await run(nums[0]+','+nums[0])==='INVALID_NUMBER');
  ok(await run(nums[0]+',98000')==='INVALID_NUMBER');
  ok(await run('取消')==='CANCELLED'&&await run('都发我')==='SELECTION_EXPIRED');
  nums=await select();ok(await run('打包 '+nums[0]+'、'+nums[2])==='SERVER_ACCEPTED'&&sent.length===2&&reply==='');
  unzip(sent[1],{'一号.txt':'内容甲','三号.txt':'内容丙'});
  nums=await select();ok(await run(nums[0]+'，'+nums[2]+'发我')==='SERVER_ACCEPTED'&&sent.length===4&&reply==='');
  ok(sent[2].name==='一号.txt'&&sent[3].name==='三号.txt');
  nums=await select();ok(await run(nums.join(','))==='ALREADY_ATTEMPTED_FILE'&&sent.length===4);
  const f4=write('临时/四号.txt','内容丁'),f5=write('临时/五号.txt','内容戊');
  fixture={items:[f4,f2,f5].map(item),total:3};simulateFailure=true;
  nums=await select();const interrupted=message('都发我');
  ok(await run(interrupted)==='UNKNOWN'&&reply.includes('已停止')&&sent.length===5);
  ok(await run(interrupted)==='DUPLICATE'&&sent.length===5);
  nums=await select();const stale=message('这三个都发我');write('临时/五号.txt','modified');
  ok(await run(stale)==='BATCH_STOPPED'&&sent.length===5);
  simulateFailure=false;
  const many=Array.from({length:8},(_,i)=>item(write('本页/协议'+i+'.docx','sample'+i)));
  fixture={items:many,total:8};
  nums=await select();ok(nums.length===6);
  const delayed=message('都发我');
  ok(await run('下一页')==='LISTED'&&listed().length===2);
  ok(await run(delayed)==='SELECTION_EXPIRED'&&sent.length===5);
  const sendPage=message('都发我');
  ok(await run(sendPage)==='SERVER_ACCEPTED'&&!reply&&sent.length===7);
  ok(sent[5].name==='协议6.docx'&&sent[6].name==='协议7.docx');
  ok(await run(sendPage)==='DUPLICATE'&&sent.length===7);
  ok(await run('都发我')==='SELECTION_EXPIRED'&&sent.length===7);
  nums=await select();ok(await run('全部发我')==='SERVER_ACCEPTED'&&sent.length===13&&!reply);
  ok(sent.slice(7).every((f,i)=>f.name==='协议'+i+'.docx'));
  fixture={items:many.slice(0,2),total:2};
  nums=await select();ok(await run('都打包发我')==='SERVER_ACCEPTED'&&sent.length===14&&!reply);
  unzip(sent[13],{'协议0.docx':'sample0','协议1.docx':'sample1'});
  // Replay the 6 visible CVs. A seventh PDF is on a different page.
  const request='将所有的 PDF 发我';
  for(const t of [request,'把所有pdf都发给我','全 部 的 PDF 文件发我','PDF的都发我','只发我PDF格式的','将本页的.PDF发我','这些PDF全发我','把上面的pdf全部发给我'])ok(parse(t)?.format==='PDF');
  for(const t of ['不要将所有的PDF发我','把所有的PDF发我吗','将所有的PDF发给小王','将所有的PDF发我？','只查找 PDF','把简历.pdf发我','PDF'])ok(!parse(t)?.format);
  ok(await run(request)==='SELECTION_EXPIRED'&&sent.length===14);
  const cvs=['大模型实习生.pdf','大模型实习生.docx','电气工程师.PDF','嵌入式实习生.pdf','电气工程师.docx','嵌入式实习生.docx','其他岗位.pdf'];
  const page=cvs.map((f,i)=>item(write('样本/简历-'+f,'fakecv'+i)));
  fixture={items:page,total:page.length};
  ok(await run('将简历发我')==='LISTED'&&listed().length===6);
  const before=scans,fmtMsg=message(request);
  ok(await run(message(request,{from_user_id:'other'}))==='IGNORED');
  ok(await run(message(request,{group_id:'test'}))==='IGNORED');
  ok(await run('所有Excel发我')==='PAGE_NO_MATCH'&&reply.includes('本页没有')&&sent.length===14);
  ok(await run(fmtMsg)==='SERVER_ACCEPTED'&&sent.length===17&&reply==='');
  ok(scans===before&&sent.slice(14).every((f,i)=>f.name===page[[0,2,3][i]].name));
  ok(await run(fmtMsg)==='DUPLICATE'&&sent.length===17);
  ok(await run('将简历发我')==='LISTED');
  ok(await run(request)==='ALREADY_ATTEMPTED_FILE'&&sent.length===17&&reply.includes('本次跳过'));
  fixture={items:[page[0],page[1],page[6]],total:3};
  ok(await run('将简历发我')==='LISTED');
  const acceptedNo=listed()[0];
  ok(await run(request)==='SERVER_ACCEPTED'&&reply.includes('第 '+acceptedNo+' 号')&&sent.length===18&&sent.at(-1).name===page[6].name);
  fixture={items:[item(write('样本/简历.pdf.docx','docx-only')),page[1]],total:2};
  ok(await run('将简历发我')==='LISTED');
  ok(await run(request)==='PAGE_NO_MATCH'&&sent.length===18);
  ok(await run('所有的 Word 发给我')==='SERVER_ACCEPTED'&&sent.length===20);
  ok(sent.slice(-2).every(f=>f.name.endsWith('.docx')));
  ok(await run('将简历发我')==='LISTED');
  const expiredFormat=message(request);clock+=180001;
  ok(await run(expiredFormat)==='SELECTION_EXPIRED'&&sent.length===20);clock-=180001;
  fixture={items:page,total:page.length};
  ok(await run('将简历发我')==='LISTED');
  ok(await run('将所有的PDF打包发我')==='SERVER_ACCEPTED'&&sent.length===21);
  unzip(sent.at(-1),Object.fromEntries([0,2,3].map(i=>[page[i].name,'fakecv'+i])));
  const invalid={folder:{file:'invalid'},zip:true};
  assert.throws(()=>batch.prepare(invalid,{collect:()=>({items:[{size:52428801}]})},null,String),e=>e.safe==='BATCH_LIMIT');count++;
  assert.throws(()=>batch.archive('选择.zip',[{rel:'../file.txt',data:Buffer.from('x')}]),e=>e.safe==='UNSAFE_FILE');count++;
  const pages=batch.prepare({folder:{name:'示例',file:'示例'},zip:true},{collect:()=>({items:Array.from({length:15},(_,i)=>({rel:i+'.txt',size:2}))})},()=>({bytes:2,sha256:'x'}),String);
  ok(pages.pages.length===2&&batch.preview(pages,2).includes('14.txt'));
  console.log(JSON.stringify({batch_checks:count,zipfile_verified:archiveCount,mock_files:sent.length,network:false,real_sends:0}));
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  search.clear();store.close();
  if(path.dirname(root)===path.dirname(__dirname)&&path.basename(root).startsWith('offline-batch-'))fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
});
