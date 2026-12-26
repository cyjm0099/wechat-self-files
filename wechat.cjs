'use strict';
const path=require('node:path'),fs=require('node:fs'),readline=require('node:readline');
const {createInterface}=require('node:readline/promises');
const {client,check}=require('./channel.cjs');
const {fields,system,directory,seal,passphraseCodec,vault}=require('./local.cjs');
const describe={wechat_file_preview:'只读预览待发送目录内一个普通文件的大小和摘要。',
 wechat_file_status:'只读查询原任务的本地记录，不重试。',
 wechat_file_send:'仅在用户明确要求本次传输后，向绑定的本人微信 ClawBot 提交一个已预览的文件。无收件人参数。结果不明禁止重试。'};
const info={file:'待发送目录中的单一文件名，禁止目录或路径',request_id:'原任务稳定 ID，8 到 64 位小写字母、数字、短横线或下划线',sha256:'预览返回的 SHA-256 小写十六进制'};
function tools(enabled){
  return Object.keys(fields).filter(n=>enabled||n!=='wechat_file_send').map(n=>({
    name:n,description:describe[n],inputSchema:{type:'object',properties:Object.fromEntries(fields[n].map(k=>[k,{type:'string',description:info[k]}])),required:fields[n],additionalProperties:false},
    annotations:{readOnlyHint:n!=='wechat_file_send',openWorldHint:n==='wechat_file_send'}
  }));
}
const error=e=>e?.safe||'NOT_CONFIRMED_DO_NOT_RETRY';
async function mcp(call,store){
  const lines=readline.createInterface({input:process.stdin,crlfDelay:Infinity,terminal:false});
  let started=false,ready=false;
  for await(const line of lines){
    let q;
    try{q=JSON.parse(line)}catch{process.stdout.write('{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}\n');continue}
    if(!q||typeof q!=='object'||q.jsonrpc!=='2.0')continue;
    if(!Object.hasOwn(q,'id')){
      if(q.method==='notifications/initialized'&&started)ready=true;
      continue;
    }
    const reply={jsonrpc:'2.0',id:q.id};
    try{
      if(q.method==='initialize'){
        started=true;
        reply.result={protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'wechat-self-file',version:'1.8.0-beta.6'}};
      }else if(q.method==='ping')reply.result={};
      else if(!ready)reply.error={code:-32600,message:'Not initialized'};
      else if(q.method==='tools/list')reply.result={tools:tools(store.load()?.enabled===true)};
      else if(q.method==='tools/call'){
        const p=q.params;check(p&&typeof p.name==='string'&&Object.hasOwn(fields,p.name)&&Object.keys(p).every(k=>['name','arguments','_meta'].includes(k)),'INVALID_TOOL');
        const v=await call(p.name,p.arguments);
        reply.result={content:[{type:'text',text:JSON.stringify(v)}],isError:false};
      }else reply.error={code:-32601,message:'Method not found'};
    }catch(e){
      reply.result={content:[{type:'text',text:error(e)}],isError:true};
    }
    process.stdout.write(JSON.stringify(reply)+'\n');
  }
}
function qrLibrary(){
  const lib=path.join(path.dirname(process.execPath),'node_modules','npm','node_modules','qrcode-terminal');
  const local=path.join(__dirname,'node_modules','qrcode-terminal');
  for(const dir of [lib,local]){
    if(fs.existsSync(path.join(dir,'package.json')))return require(dir);
  }
  check(false,'QR_MODULE_MISSING');
}
function showQR(url){
  console.log('只用自己的手机微信扫描，不分享或截图。窗口请使用深色背景，若二维码折行请拉宽窗口。');
  qrLibrary().generate(url,{small:true},qr=>console.log('\n'+qr+'\n'));
}
async function ask(prompt){
  check(process.stdin.isTTY&&process.stdout.isTTY,'LOCAL_CONSOLE_REQUIRED');
  const rl=createInterface({input:process.stdin,output:process.stdout});
  try{return (await rl.question(prompt)).trim()}finally{rl.close()}
}
async function secret(){
  check(process.stdin.isTTY&&process.stdout.isTTY,'LOCAL_CONSOLE_REQUIRED');
  const input=process.stdin;process.stdout.write('请输入私人密码（至少 16 位，不回显，不可找回） ');
  input.setRawMode(true);input.resume();input.setEncoding('utf8');
  try{return await new Promise((resolve,reject)=>{
    let s='';
    function key(data){
      for(const ch of data){
        if(ch==='\r'||ch==='\n'||ch==='\u0003'){
          input.off('data',key);if(ch==='\u0003')reject(new Error());else resolve(s);return;
        }
        if(ch==='\b'||ch==='\u007f')s=s.slice(0,-1);else if(ch>=' ')s+=ch;
      }
    }
    input.on('data',key);
  })}finally{input.setRawMode(false);input.pause();console.log()}
}
function protectionTest(f){
  const input=Buffer.from('offline-protection-check');
  try{return f(f(input),true).equals(input)}catch{return false}
}
async function menu(){
  console.log('\n微信收件 1.8 Beta 6 · 仅本人 ClawBot 私聊\n');
  console.log('1  首次绑定 / 重新绑定同一账号');
  console.log('2  查看绑定状态');
  console.log('3  启用发送（不会立即发文件）');
  console.log('4  停用发送');
  console.log('5  刷新本人私聊会话');
  console.log('6  离线环境检查');
  console.log('7  显示本目录的 MCP 接入配置');
  console.log('8  初始化或核对工作区目录（不联网）');
  console.log('9  初始化目录并开启本人微信取文件（需保持本窗口运行）');
  console.log('0  退出');
  const index=await ask('选择操作：');
  if(index==='0')return;
  if(index==='7')return main(['config']);
  if(index==='8'){console.log(require('./workspace.cjs').layout(undefined,true).home);return}
  check(/^[1-69]$/.test(index),'INVALID_COMMAND');
  const op=['','bind','status','enable','disable','refresh','doctor',null,null,'listen'][Number(index)];
  if(op==='doctor')return main([op]);
  const mode=await ask('保护方式：回车使用 Windows 当前用户，输入 P 使用独立密码。须与首次设置一致：');
  check(mode===''||mode.toUpperCase()==='P','CANCELLED');
  if(!mode&&!protectionTest(seal)){console.log('当前环境不支持 Windows 用户保护。请重新进入并选择 P。未请求二维码。');return}
  return main(mode?['--password',op]:[op]);
}
async function main(args){
  const root=__dirname,out=path.join(root,'待发送'),privateDir=path.join(root,'private');
  if(args[0]==='--check-launcher'){console.log('WeChatSelf 1.8.0-beta.6 offline');return}
  if(args.includes('listen')){
    console.log('微信取件 1.8 Beta 6 | 仅本人 ClawBot 私聊。关闭窗口停止监听。');
    console.log('输入绑定时的密码后，可通过本人微信查找和取回配置范围内的文件，默认仅限工作区。');
  }
  if(!args.length){console.log('doctor | bind | refresh | enable | disable | status [ID] | preview NAME | send NAME ID SHA256 | mcp');return}
  if(args.length===1&&args[0]==='menu')return menu();
  if(args.length===1&&args[0]==='config'){
    console.log(JSON.stringify({mcpServers:{'wechat-self-file':{command:process.execPath,args:[__filename,'mcp']}}},null,2));
    return;
  }
  directory(out);
  let pass=process.env.WECHAT_SELF_SECRET;
  delete process.env.WECHAT_SELF_SECRET;
  if(args[0]==='--password'){
    args.shift();pass=await secret();
    if(args[0]==='bind')check(pass===await secret(),'PASSPHRASE_MISMATCH');
  }
  const codec=pass===undefined?seal:passphraseCodec(pass);
  pass=null;
  const [op,...rest]=args;
  const channel=client();
  function storageTest(){
    const data=Buffer.from('local-protection-check');
    check(codec(codec(data),true).equals(data),'PROTECTION_FAILED');
  }
  if(op==='doctor'){
    qrLibrary().generate('offline-self-check',{small:true},s=>check(s.length>10,'QR_FAILED'));
    let windows='OK';
    try{storageTest()}catch(e){windows=error(e)}
    console.log(JSON.stringify({node:process.version,qr:'OK',selected_storage:windows,network_used:false}));
    return;
  }
  const store=vault(privateDir,codec);
  try{
    const call=system(out,store,channel);
    if(op==='mcp'&&!rest.length)return await mcp(call,store);
    if(op==='preview'&&rest.length===1)return console.log(JSON.stringify(await call('wechat_file_preview',{file:rest[0]})));
    if(op==='status'&&rest.length===1)return console.log(JSON.stringify(store.get(rest[0])));
    if(op==='send'&&rest.length===3)return console.log(JSON.stringify(await call('wechat_file_send',{file:rest[0],request_id:rest[1],sha256:rest[2]})));
    check(rest.length===0,'INVALID_INPUT');
    const old=store.load();
    if(op==='status')return console.log(JSON.stringify({verified:!!old,enabled:old?.enabled===true,fingerprint:old?.pin||null}));
    if(op==='listen'){
      check(process.stdin.isTTY&&process.stdout.isTTY,'LOCAL_CONSOLE_REQUIRED');
      check(old?.enabled===true,'NOT_ENABLED');
      const work=require('./workspace.cjs').layout(undefined,true);
      const remote=require('./remote.cjs'),lock=remote.exclusive(privateDir);
      try{return await remote.listen(work,store,channel,old)}finally{lock.close()}
    }
    check(['bind','refresh','enable','disable'].includes(op),'INVALID_COMMAND');
    check(process.stdin.isTTY&&process.stdout.isTTY,'LOCAL_CONSOLE_REQUIRED');
    if(op==='bind'||op==='refresh'){
      storageTest();
      if(op==='bind')qrLibrary();
      if(op==='refresh')check(old,'NOT_PAIRED');
      if(old?.enabled)check(false,'DISABLE_BEFORE_REBIND');
      check(await ask(op==='bind'?'仅绑定本人的微信，绑定不发送文件。输入 BIND 继续：':'仅更新本人会话，输入 REFRESH 继续：')===op.toUpperCase(),'CANCELLED');
      let paired;
      try{
        paired=await channel.pair(showQR,c=>{
          console.clear();
          console.log('请在 4 分钟内向自己的微信 ClawBot 私聊发送一次以下核对码。不要截图分享。\n'+c);
          console.log('正在读取核对消息，请保持窗口打开。');
        },old,op==='refresh');
      }catch(e){
        console.clear();
        console.error('本次核对未完成，未保存新绑定，未发送文件。');
        const code=error(e);
        if(code==='SESSION_EXPIRED')console.error('微信会话已失效，请暂停操作，稍后重新扫码。');
        if(code==='PROOF_NO_MATCH')console.error('收到消息，但没有一条同时符合本人、机器人、私聊、核对码和会话要求。');
        if(code==='PROOF_TIMEOUT')console.error('未读到核对消息。请检查是否有其他程序使用同一个机器人收取消息。');
        if(!e?.safe)check(false,'PAIR_CONNECTION_ERROR');
        console.error('如需排查，仅提供下一行错误信息。');
        throw e;
      }
      console.clear();
      store.save(paired,old);
      console.log('已核对本人私聊，未启用发送。账号指纹 '+paired.pin);
    }else{
      check(old,'NOT_PAIRED');
      if(op==='enable'){
        console.log('核对是你本人扫码且由本人私聊完成核对。账号指纹 '+old.pin);
        console.log('启用后，MCP 工具可提交待发送目录中的文件。开启监听后，绑定的本人私聊可查找并取回'+(process.env.WECHAT_SELF_SCOPE==='fixed'?'本机固定盘及工作区':'工作区')+'内允许的文件。');
        check(await ask('同意以上范围，请输入账号指纹最后 8 位：')===old.pin.slice(-8),'CANCELLED');
      }
      store.save({...old,enabled:op==='enable'},old);
      console.log(op==='enable'?'已启用，仅向已绑定的本人微信发送。':'已停用。');
    }
  }finally{store.close()}
}
if(require.main===module)main(process.argv.slice(2)).catch(e=>{
  if(e.safe==='QR_MODULE_MISSING')console.error('缺少二维码组件。请参阅使用说明，在可信程序目录安装 qrcode-terminal。');
  console.error(['EPERM','EACCES'].includes(e.code)?'目录访问被拒绝，请检查工作区写权限。':error(e));process.exitCode=1
});
module.exports={main,tools};
