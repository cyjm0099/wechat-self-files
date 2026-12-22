'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
global.fetch=()=>{throw Error('NETWORK_FORBIDDEN')};
const {layout,locate,unique}=require('./workspace.cjs');
const {processOne,command,lookup,listen}=require('./remote.cjs');
const {identity,verified,client}=require('./channel.cjs');
const {vault}=require('./local.cjs');
const root=fs.mkdtempSync(path.join(__dirname,'offline-wx-')),w=layout(root,true);
let count=0;
function yes(x){assert.ok(x);count++}
async function refuse(fn,code){await assert.rejects(async()=>fn(),e=>!code||code===e.safe||e.message===code);count++}
const a=identity({status:'confirmed',bot_token:'fake',ilink_user_id:'u@im.wechat',ilink_bot_id:'a@im.bot'});
let id=1000;
function msg(t){return {message_type:1,message_state:2,message_id:String(++id),from_user_id:a.owner,to_user_id:a.bot,context_token:'c'+id,create_time_ms:Date.now(),item_list:[{type:1,text_item:{text:t}}]}}
const first=verified(a,msg('x'),'x'),s={...first,enabled:true};
const since=Date.now()-100;
const db=vault(path.join(root,'private'),b=>Buffer.from(b));
db.save(first,null);db.save(s,first);
let sent=0;
const mock={async transmit(account,file,stage){
  assert.equal(account.owner,a.owner);assert.equal(account.bot,a.bot);
  assert.notEqual(account.context,first.context);assert.equal(file.name,'月报 A.pdf');
  stage('REQUESTING_UPLOAD');stage('UPLOADING');stage('SUBMITTING');sent++;stage('SERVER_ACCEPTED')
}};
const run=(m,dispatch)=>processOne(w,db,mock,s,m,since,dispatch);
async function test(){
  yes(layout(root,true).home===w.home);
  yes(fs.readdirSync(w.home).length===5);
  const rule=path.join(w.home,'AGENTS.md'),content=fs.readFileSync(rule);
  fs.writeFileSync(rule,'custom');await refuse(()=>layout(root,true),'RULES_CONFLICT');yes(fs.readFileSync(rule,'utf8')==='custom');fs.writeFileSync(rule,content);
  for(const file of ['../x.pdf','c:\\a.txt','../private.sqlite','/a.txt','项目//a.pdf','项目/../a.txt','项目/AGENTS.md','项目/密码.txt','secret.txt','任务.lnk','a.js','项目/a.pdf:stream','\\\\server\\file.pdf','NUL.txt','x\u202E.txt','微信远程助手/03-运行记录/s.pdf','微信远程助手/99-临时文件/x.pdf']){
    await refuse(()=>locate(w,file),'BAD_PATH')
  }
  const rt=path.join(root,'测试.txt'),ob=path.join(w.out,'测试.txt');
  fs.writeFileSync(rt,'root');
  await refuse(()=>locate(w,'测试.txt'),'OUTBOX_NOT_FOUND');
  yes(locate(w,'./测试.txt').dir===root);
  yes(unique(w,'测试.txt').dir===root);
  fs.writeFileSync(ob,'staging');
  yes(locate(w,'测试.txt').dir===w.out);
  yes(locate(w,'./测试.txt').dir===root);
  await refuse(()=>unique(w,'测试.txt'),'MULTIPLE_FILES');
  await refuse(()=>locate(w,'./../测试.txt'),'BAD_PATH');
  await refuse(()=>locate(w,'././测试.txt'),'BAD_PATH');
  await refuse(()=>locate(w,'./AGENTS.md'),'BAD_PATH');
  const n='月报 A.pdf',f=path.join(w.out,n),project=path.join(root,'测试项目');
  fs.mkdirSync(project);fs.writeFileSync(f,'1');
  fs.symlinkSync(w.out,path.join(project,'redirect'),'junction');
  await refuse(()=>locate(w,'测试项目/redirect/'+n),'UNSAFE_DIRECTORY');
  const base=msg('发送 '+n);
  for(const patch of [{message_type:2},{message_state:1},{message_id:''},{message_id:0},{create_time_ms:since-1},{create_time_ms:Date.now()+100000},{delete_time_ms:1},{group_id:'g'},{room_id:'r'},{to_user_id:'b@im.bot'},{from_user_id:'other@im.wechat'},{context_token:''},{item_list:[...base.item_list,...base.item_list]},{item_list:[{...base.item_list[0],ref_msg:{}}]}]){
    yes(!command(s,{...base,...patch},since,Date.now()))
  }
  for(const t of ['1','发送全部','执行 echo','发送 '+n+'\n','DSH 发送 ../../x.pdf','发送  '+n])yes(!command(s,msg(t),since,Date.now()));
  yes(sent===0);
  const large='7511234567890123456';
  const reply=await client(async()=>({status:200,text:async()=>'{"msgs":[{"message_id":'+large+'}]}' })).inbox(s,'');
  yes(reply.msgs[0].message_id===large);
  yes(await run(base)==='SERVER_ACCEPTED');yes(await run(base)==='DUPLICATE');
  await refuse(()=>run(msg('发送 '+n)),'ALREADY_ATTEMPTED_FILE');
  const p=path.join(project,n);
  fs.writeFileSync(p,'2');
  await refuse(()=>run(msg('DSH 发送 '+n)),'MULTIPLE_FILES');yes(sent===1);
  fs.unlinkSync(f);
  yes(await run(msg('发送 测试项目/'+n))==='SERVER_ACCEPTED');
  await refuse(()=>run(msg('DSH 发送 '+n),()=>{fs.writeFileSync(p,'3');return '测试项目/'+n}),'FILE_CHANGED');
  fs.writeFileSync(path.join(w.out,'其他.pdf'),'unrelated');
  await refuse(()=>run(msg('DSH 发送 '+n),()=> '其他.pdf'),'DSH_MISMATCH');
  yes(sent===2);
  const plug=await import('./dsh-wechat/index.js');
  const ws={id:'work',path:root,sessionIds:[]};let created=0,prompts=0;
  const ctx={workspaceRegistry:{list:()=>[ws],archivedSessionIds:[]},sessionController:{
    async create(req){assert.deepEqual(req,{workspaceId:'work'});created++;ws.sessionIds.push('solo');return {sessionId:'solo'}},
    async prompt(q){assert.equal(q.sessionId,'solo');assert.equal(q.mode,'queue');assert.ok(q.content[0].text.includes(n));prompts++;
      fs.writeFileSync(path.join(w.tmp,q.requestId+'.result'),'测试项目/'+n+'\n');return {accepted:true}}
  }};
  const signal=new AbortController().signal;
  const bridge=async(w,id,name)=>{
    const r=lookup(w,id,name);await plug.scan(ctx,root,signal);await plug.scan(ctx,root,signal);return r
  };
  yes(await run(msg('DSH 发送 '+n),bridge)==='SERVER_ACCEPTED');
  fs.writeFileSync(p,'4');
  yes(await run(msg('DSH 发送 '+n),bridge)==='SERVER_ACCEPTED');
  yes(created===1&&prompts===2&&sent===4);
  ctx.workspaceRegistry.archivedSessionIds.push('solo');
  fs.writeFileSync(path.join(w.tmp,'wx-'+'a'.repeat(32)+'.request'),JSON.stringify({name:n,expires:Date.now()+60000}));
  await refuse(()=>plug.scan(ctx,root,signal),'SESSION_MISMATCH');
  ws.path=root+'x';
  fs.writeFileSync(path.join(w.tmp,'wx-'+'b'.repeat(32)+'.request'),JSON.stringify({name:n,expires:Date.now()+60000}));
  await refuse(()=>plug.scan(ctx,root,signal),'OPEN_WORKSPACE_IN_DSH');
  yes(created===1&&prompts===2);
  const integration=msg('发送 测试项目/'+n);
  integration.create_time_ms=Date.now()+300;fs.writeFileSync(p,'integration');
  let polls=0, uploads=0, submits=0;
  const answer=x=>({status:200,json:async()=>x});
  const endpoint=client(async(url,opt)=>{
    if(url.endsWith('/getupdates')){
      if(++polls>1){assert.equal(JSON.parse(opt.body).get_updates_buf,'next');return answer({ret:-14})}
      return answer({msgs:[{...integration,from_user_id:'unknown@im.wechat'},integration,integration],get_updates_buf:'next'});
    }
    if(url.endsWith('/getuploadurl')){
      assert.equal(JSON.parse(opt.body).to_user_id,s.owner);
      return answer({upload_param:'offline'});
    }
    if(url.startsWith('https://novac2c.cdn.weixin.qq.com/')){
      uploads++;assert.ok(!opt.headers.Authorization);return {status:200,headers:new Headers({'x-encrypted-param':'fake'})}
    }
    assert.ok(url.endsWith('/sendmessage'));
    const body=JSON.parse(opt.body);
    assert.equal(body.msg.context_token,integration.context_token);
    assert.equal(body.msg.to_user_id,s.owner);assert.equal(body.msg.item_list[0].file_item.file_name,n);
    submits++;return answer({ret:0});
  });
  await refuse(()=>listen(w,db,endpoint,db.load()),'SESSION_EXPIRED');
  yes(polls===2&&uploads===1&&submits===1);
  const logs=fs.readdirSync(w.log).filter(n=>n.startsWith('wx-'));
  yes(logs.length===1);
  const record=fs.readFileSync(path.join(w.log,logs[0]),'utf8');
  yes(JSON.parse(record).phase==='SERVER_ACCEPTED'&&!record.includes(n)&&!record.includes(s.owner));
  async function ack(body){
    let posts=0;
    const ch=client(async url=>{
      if(url.endsWith('getuploadurl'))return answer({upload_param:'fake'});
      if(url.includes('cdn.weixin.qq.com/'))return {status:200,headers:new Headers({'x-encrypted-param':'fake'})};
      assert.ok(url.endsWith('sendmessage'));posts++;
      return {status:200,text:async()=>body};
    });
    const m=msg('发送 ./测试.txt');fs.writeFileSync(rt,'body'+m.message_id);
    try{return await processOne(w,db,ch,s,m,since)}
    finally{assert.equal(posts,1);assert.equal(await processOne(w,db,ch,s,m,since),'DUPLICATE')}
  }
  yes(await ack('{"message_id":7511234567890123456}')==='SERVER_ACCEPTED');
  yes(await ack('{"message_id":"7511234567890123456"}')==='SERVER_ACCEPTED');
  yes(await ack('{"ret":0}')==='SERVER_ACCEPTED');
  const unknown='SUBMIT_UNCONFIRMED sendmessage ret=missing errcode=missing';
  for(const b of ['{}','{"message_id":0}','{"message_id":"18446744073709551616"}','{"message_id":"bad"}','{"message_id":"1","errmsg":"failed"}'])await refuse(()=>ack(b),unknown);
  await refuse(()=>ack(''),'SUBMIT_UNCONFIRMED');
  await refuse(()=>ack('{"ret":-2,"message_id":"7"}'),'API_REJECTED sendmessage ret=-2 errcode=missing');
  await refuse(()=>ack('{"errcode":123,"ret":0}'),'API_REJECTED sendmessage ret=0 errcode=123');
  await refuse(()=>ack('{"ret":-14}'),'SESSION_EXPIRED');
  const last=db.load();db.save({...last,enabled:false},last);
  await refuse(()=>run(msg('发送 测试项目/'+n)),'BINDING_CHANGED');
  yes(sent===4);
  console.log(JSON.stringify({checks:count,mock_sessions:created,mock_prompts:prompts,mock_submissions:sent+submits+12,network:false,real_sends:0}))
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  db.close();if(path.dirname(root)===__dirname&&path.basename(root).startsWith('offline-wx-'))fs.rmSync(root,{recursive:true,force:true})
});
