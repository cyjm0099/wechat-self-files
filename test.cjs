'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
global.fetch=async()=>{throw Error('OFFLINE_ONLY')};
const {client,check,digest,identity,verified,validate,match,urlAllowed}=require('./channel.cjs');
const {vault,system,passphraseCodec}=require('./local.cjs');
const {tools}=require('./wechat.cjs');
const root=fs.mkdtempSync(path.join(__dirname,'offline-')),out=path.join(root,'out'),db=path.join(root,'db');
const codec=passphraseCodec(crypto.randomBytes(20).toString('hex'));
const name='中文 空格.txt',data=Buffer.from('local only'),sha=digest(data);
const raw={status:'confirmed',ilink_user_id:'mine@im.wechat',ilink_bot_id:'mine@im.bot',bot_token:'synthetic-token-only'};
const owner=identity(raw);
const incoming=code=>({from_user_id:owner.owner,to_user_id:owner.bot,message_type:1,context_token:'context-one',item_list:[{type:1,text_item:{text:code}}]});
const args={file:name,request_id:'mock-001',sha256:sha};
const send='wechat_file_send';
let count=0,store;
function ok(x){assert.ok(x);count++}
async function reject(fn,code){await assert.rejects(async()=>await fn(),e=>e.safe===code);count++}
async function run(){
  fs.mkdirSync(out);fs.writeFileSync(path.join(out,name),data);
  const bad=[{from_user_id:'friend@im.wechat'},{from_user_id:''},{to_user_id:'other@im.bot'},
    {group_id:'group'},{room_id:'123'},{chatroom_id:'abc'},{message_type:2},{context_token:null},
    {item_list:[]},{item_list:[{type:1,text_item:{text:'wrong'}}]},{item_list:[{type:1,text_item:{text:'abc'},ref_msg:{}}]}];
  for(const change of bad)ok(!match(owner,{...incoming('abc'),...change},'abc'));
  for(const field of ['bot_token','ilink_user_id','ilink_bot_id','status'])await reject(()=>identity({...raw,[field]:''}),'IDENTITY_MISSING');
  for(const v of ['https://ilinkai.weixin.qq.com.evil.invalid','http://ilinkai.weixin.qq.com','https://bad@ilinkai.weixin.qq.com','https://other.invalid'])await reject(()=>urlAllowed(v),'UNTRUSTED_HOST');
  let qr='',challenge='',step=0,posts=[];
  const answer=obj=>({status:200,json:async()=>obj});
  const fake=client(async(url,opts)=>{
    const body=opts.body&&!Buffer.isBuffer(opts.body)?JSON.parse(opts.body):null;
    ok(opts.redirect==='error');
    step++;
    if(url.includes('get_bot_qrcode'))return answer({qrcode:'token',qrcode_img_content:'https://example.invalid/local'});
    if(url.includes('get_qrcode_status'))return answer(raw);
    if(url.endsWith('getupdates'))return answer({ret:0,msgs:[{...incoming(challenge),from_user_id:'other@im.wechat'},incoming(challenge)]});
    if(url.endsWith('getuploadurl')){
      ok(body.to_user_id===owner.owner&&body.media_type===3&&body.rawsize===data.length);
      posts.push(body);return answer({upload_param:'opaque'});
    }
    if(url.startsWith('https://novac2c.cdn.weixin.qq.com/')){
      ok(!opts.headers.Authorization&&opts.body.length===posts[0].filesize&&!opts.body.equals(data));
      const dec=crypto.createDecipheriv('aes-128-ecb',Buffer.from(posts[0].aeskey,'hex'),null);
      ok(Buffer.concat([dec.update(opts.body),dec.final()]).equals(data));
      return {status:200,headers:new Headers({'x-encrypted-param':'download'})};
    }
    if(url.endsWith('sendmessage')){
      const m=body.msg;ok(m.to_user_id===owner.owner&&m.context_token==='context-one'&&m.item_list.length===1);
      const media=m.item_list[0].file_item;
      ok(media.file_name===name&&media.len===String(data.length)&&media.media.encrypt_query_param==='download');
      ok(Buffer.from(media.media.aes_key,'base64').toString()===posts[0].aeskey);
      posts.push(m);return answer({ret:0});
    }
    throw Error('unexpected mock step');
  });
  const session=await fake.pair(v=>qr=v,v=>challenge=v);
  ok(qr.endsWith('local')&&session.owner===owner.owner&&step===3&&!session.enabled);
  // Exercise the real pairing loop without a network, credentials or file transfer.
  async function inbox(...replies){
    let token='',index=0;
    const c=client(async(url,opts)=>{
      if(url.includes('get_bot_qrcode'))return answer({qrcode:'local',qrcode_img_content:'https://example.invalid/test'});
      if(url.includes('get_qrcode_status'))return answer(raw);
      assert.ok(url.endsWith('/getupdates')&&index<replies.length);
      const reply=replies[index++];
      return reply(incoming(token),JSON.parse(opts.body));
    });
    return c.pair(()=>{},v=>token=v);
  }
  const paired=await inbox(
    ()=>answer({get_updates_buf:'cursor'}),
    (m,b)=>{assert.equal(b.get_updates_buf,'cursor');return answer({msgs:[{...m,group_id:'group'}, {...m,to_user_id:'wrong@im.bot'}, {...m,from_user_id:'other@im.wechat'}]})},
    m=>answer({msgs:[m,m]})
  );
  ok(paired.pin===session.pin&&paired.enabled===false&&paired.context===session.context);
  const retry=await inbox(()=>{throw new DOMException('local','TimeoutError')},m=>answer({ret:0,msgs:[m]}));
  ok(retry.pin===paired.pin&&!retry.enabled);
  for(const [values,reason] of [
    [{ret:-14},'SESSION_EXPIRED'],[{errcode:-14},'SESSION_EXPIRED'],
    [{ret:1,errmsg:'sensitive text'},'API_REJECTED getupdates ret=1 errcode=missing'],
    [{ret:0,errcode:-2},'API_REJECTED getupdates ret=0 errcode=-2'],
    [{ret:'token'},'BAD_INBOX_STATUS getupdates ret=invalid errcode=missing'],
    [{errmsg:'sensitive text'},'INBOX_WARNING getupdates ret=missing errcode=missing'],
    [{msgs:{}},'BAD_INBOX'],[{get_updates_buf:12},'BAD_INBOX_CURSOR']
  ])await reject(()=>inbox(m=>answer({msgs:[m],...values})),reason);
  await reject(()=>inbox(()=>answer({})),'BAD_INBOX');
  await reject(()=>inbox(()=>({status:403})),'INBOX_HTTP 403');
  await reject(()=>inbox(()=>{throw Error('sensitive text')}),'INBOX_NETWORK');
  await reject(()=>inbox(()=>({status:200,json(){throw SyntaxError('body')}})),'INBOX_BAD_JSON');
  const missingAck=client(async url=>{
    if(url.endsWith('getuploadurl'))return answer({upload_param:'local'});
    if(url.startsWith('https://novac2c.cdn.weixin.qq.com/'))return {status:200,headers:new Headers({'x-encrypted-param':'local'})};
    assert.ok(url.endsWith('sendmessage'));return answer({});
  });
  await reject(()=>missingAck.transmit({...session,enabled:true},{data,name,sha256:sha},()=>{}),'SUBMIT_UNCONFIRMED sendmessage ret=missing errcode=missing');
  await reject(()=>validate({...session,owner:'other@im.wechat'}),'NOT_PAIRED');
  await reject(()=>validate({...session,peerBot:'other@im.bot'}),'NOT_PAIRED');
  const burned=codec('test');burned[30]^=1;
  await reject(()=>codec(burned,true),'INVALID_PASSPHRASE_OR_TAMPER');
  store=vault(db,codec);
  let call=system(out,store,fake);
  await reject(()=>call(send,args),'NOT_PAIRED');store.save(session,null);
  ok(!fs.readFileSync(path.join(db,'private.sqlite')).includes(owner.token));
  ok(tools(false).length===2&&tools(true).length===3);
  await reject(()=>call(send,args),'NOT_ENABLED');
  const before=store.load(),active={...before,enabled:true};store.save(active,before);
  const alt=verified({...owner,owner:'other@im.wechat'},{...incoming('x'),from_user_id:'other@im.wechat'},'x');
  await reject(()=>store.save(alt,active),'BINDING_CHANGED');
  for(const key of ['to','recipient','target','owner','bot','group_id','to_user_id','context_token','account','url'])
    await reject(()=>call(send,{...args,[key]:'other'}),'INVALID_INPUT');
  for(const n of ['../x','C:\\x','.env','key.pem','x.lnk','a/b.txt','file.txt:other','x\u202E.txt'])await reject(()=>call(send,{...args,file:n}),'UNSAFE_FILE');
  await reject(()=>call(send,{...args,sha256:'changed'}),'FILE_CHANGED');
  ok(step===3);
  ok((await call('wechat_file_preview',{file:name})).sha256===sha);
  const pair=await Promise.allSettled([call(send,args),call(send,args)]);
  ok(pair.filter(x=>x.status==='fulfilled'&&x.value.phase==='SERVER_ACCEPTED').length===1);
  ok(posts.length===2&&step===6);store.close();store=vault(db,codec);call=system(out,store,fake);
  await reject(()=>call(send,args),'ALREADY_RECORDED');
  await reject(()=>call(send,{...args,request_id:'mock-002'}),'ALREADY_ATTEMPTED_FILE');
  ok(step===6&&store.get(args.request_id).phase==='SERVER_ACCEPTED');
  const data2=Buffer.from('interrupted');fs.writeFileSync(path.join(out,name),data2);
  const b={...args,request_id:'mock-003',sha256:digest(data2)};
  const uncertain=system(out,store,{async transmit(s,f,stage){stage('SUBMITTING');check(false,'TIMEOUT')}});
  await reject(()=>uncertain(send,b),'TIMEOUT');
  ok(store.get(b.request_id).phase==='UNKNOWN');
  await reject(()=>call(send,b),'ALREADY_RECORDED');
  const other={...args,request_id:'mock-004',sha256:digest('third')};fs.writeFileSync(path.join(out,name),'third');
  const change=system(out,store,{async transmit(s,f,stage){stage('REQUESTING_UPLOAD');store.save({...s,enabled:false},s);stage('UPLOADING')}});
  await reject(()=>change(send,other),'BINDING_CHANGED');
  ok(step===6);
  for(const f of ['wechat.cjs','channel.cjs','local.cjs'])fs.copyFileSync(path.join(__dirname,f),path.join(root,f));
  const input=[{id:1,method:'initialize'},{method:'notifications/initialized'},{id:2,method:'tools/list'},
    {id:3,method:'tools/call',params:{name:send,arguments:{recipient:'another'}}},{id:4,method:'ping'}].map(x=>JSON.stringify({jsonrpc:'2.0',...x})).join('\n')+'\n';
  const p=spawnSync(process.execPath,[path.join(root,'wechat.cjs'),'mcp'],{input,encoding:'utf8',timeout:12000});
  ok(p.status===0);
  const replies=p.stdout.trim().split('\n').map(s=>JSON.parse(s));
  ok(replies.length===4&&replies[1].result.tools.length===2&&replies[2].result.isError===true);
  const secret=crypto.randomBytes(24).toString('hex');
  const pinned=vault(path.join(root,'private'),passphraseCodec(secret));
  pinned.save(session,null);pinned.save(active,pinned.load());pinned.close();
  fs.writeFileSync(path.join(root,'待发送',name),data);
  const second=input+JSON.stringify({jsonrpc:'2.0',id:5,method:'tools/call',params:{name:'wechat_file_preview',arguments:{file:name}}})+'\n';
  const proc=spawnSync(process.execPath,[path.join(root,'wechat.cjs'),'mcp'],{env:{...process.env,WECHAT_SELF_SECRET:secret},input:second,encoding:'utf8',timeout:12000});
  ok(proc.status===0&&!proc.stdout.includes(raw.bot_token)&&!proc.stdout.includes(owner.owner));
  const rr=proc.stdout.trim().split('\n').map(x=>JSON.parse(x));
  ok(rr[1].result.tools.length===3&&rr[2].result.isError);
  ok(JSON.parse(rr[4].result.content[0].text).sha256===sha);
  console.log(JSON.stringify({checks:count,mock_receivers:1,mock_file_messages:2,network:false,real_sends:0}));
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  if(store)store.close();
  if(path.dirname(root)===__dirname&&path.basename(root).startsWith('offline-'))fs.rmSync(root,{recursive:true,force:true});
});
