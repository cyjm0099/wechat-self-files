'use strict';
const fs=require('node:fs'),path=require('node:path'),readline=require('node:readline');
const {DatabaseSync}=require('node:sqlite');
const {check,client,validate}=require('./channel.cjs');
const {vault,directory,passphraseCodec,seal}=require('./local.cjs');
const {layout,BASE,verify}=require('./workspace.cjs');
const {exclusive}=require('./remote.cjs');
const scope=require('./scope.cjs');
const drive=require('./drive.cjs');
const b64=s=>Buffer.from(s,'utf8').toString('base64');
function matrix(text){
  const lib=path.join(path.dirname(process.execPath),'node_modules','npm','node_modules','qrcode-terminal');
  const pkg=fs.existsSync(path.join(__dirname,'node_modules/qrcode-terminal/package.json'))?
    path.join(__dirname,'node_modules/qrcode-terminal'):lib;
  try{
    const QR=require(path.join(pkg,'vendor/QRCode'));
    const qr=new QR(-1,require(path.join(pkg,'vendor/QRCode/QRErrorCorrectLevel')).M);
    qr.addData(text);qr.make();
    return qr.modules.map(row=>row.map(x=>x?'1':'0').join('')).join('');
  }catch{check(false,'QR_MODULE_MISSING')}
}
function exists(folder){
  const file=path.join(folder,'private.sqlite');
  if(!fs.existsSync(file))return false;
  const st=fs.lstatSync(file);
  check(st.isFile()&&st.nlink===1&&!st.isSymbolicLink(),'UNSAFE_DIRECTORY');
  const db=new DatabaseSync(file,{readOnly:true});
  try{return !!db.prepare('SELECT 1 FROM binding WHERE id=1').get()}finally{db.close()}
}
function decode(data){
  const b=Buffer.from(data,'base64');
  try{return b.toString('utf8')}finally{b.fill(0)}
}
function protect(data){return data==='-'?seal:passphraseCodec(decode(data))}
async function handle(line,send,options={}){
  const folder=options.folder||path.join(__dirname,'private');
  const transport=options.transport||client();
  const [op,value,confirm,auth,extra]=line.split(' ');
  check(!extra&&line.length<65536,'INVALID_INPUT');
  check(process.platform==='win32'&&process.arch==='x64'&&process.versions.node.split('.')[0]==='24','NEED_NODE24');
  directory(folder);verify(folder);
  if(op==='INFO'){
    const c=scope.read(folder);matrix('self-check');
    const state=exists(folder)?'BOUND':'NEW';
    send(['INFO',state,b64(BASE),c.fixed?'FIXED':'LIMITED',...c.extra.map(b64)].join(' '));return;
  }
  const lock=exclusive(folder);let store;
  try{
    if(op==='SCOPE'){
      const c=scope.clean(JSON.parse(decode(value)));
      check(!c.fixed||confirm==='FIXED','CONFIRM_SCOPE');
      if(exists(folder)){
        check(auth,'AUTH_REQUIRED');
        store=vault(folder,protect(auth));check(store.load(),'NOT_PAIRED');
      }
      const w=layout(undefined,true);
      drive.probe([w.base,...c.extra].map(d=>verify(d)));
      scope.write(folder,c);send('SAVED');return;
    }
    check(['AUTH','ENABLE','DISABLE','PAIR'].includes(op),'INVALID_INPUT');
    const codec=protect(value);
    if(op==='PAIR')check(value!=='-','PASSPHRASE_REQUIRED_OR_BAD_STORE');
    const probe=Buffer.from('onboarding');
    check(codec(codec(probe),true).equals(probe),'PROTECTION_FAILED');
    store=vault(folder,codec);
    const old=store.load();
    if(op==='PAIR'){
      check(!old?.enabled,'DISABLE_BEFORE_REBIND');
      check(old?confirm===old.pin:confirm==='NEW','BINDING_CHANGED');
      const account=await transport.pair(url=>send('QR '+matrix(url)),code=>send('CODE '+code),old,false);
      validate(account);
      check(!account.enabled&&(!old||account.owner===old.owner&&account.bot===old.bot),'DIFFERENT_ACCOUNT');
      store.save(account,old);send('PAIRED '+account.pin);return;
    }
    check(old,'NOT_PAIRED');
    if(op==='AUTH'){send((old.enabled?'ACTIVE ':'PAIRED ')+old.pin);return}
    check(confirm===old.pin,'BINDING_CHANGED');
    if(op==='ENABLE'){
      const c=scope.read(folder),w=layout(undefined,true);
      drive.probe([w.base,...c.extra].map(d=>verify(d)));
    }
    store.save({...old,enabled:op==='ENABLE'},old);
    send(op==='ENABLE'?'ENABLED':'PAIRED '+old.pin);
  }finally{store?.close();lock.close()}
}
async function main(){
  delete process.env.WECHAT_SELF_SECRET;
  const input=readline.createInterface({input:process.stdin,crlfDelay:Infinity});
  const send=s=>process.stdout.write(s+'\n');
  input.once('close',()=>process.exit(0));
  for await(const line of input){
    try{await handle(line,send)}catch(e){
      const code=(e?.safe||e?.code||'SETUP_FAILED').split(' ')[0];
      send('ERROR '+(/^[A-Z0-9_]{1,60}$/.test(code)?code:'SETUP_FAILED'));
    }
  }
}
if(require.main===module){
  if(process.argv[2]==='--preflight'){
    check(process.platform==='win32'&&process.arch==='x64'&&process.versions.node.split('.')[0]==='24','NEED_NODE24');
    matrix('self-check');
    const folders=['runtime','node_modules/qrcode-terminal'];
    for(const d of folders)verify(path.join(__dirname,d));
    check(fs.existsSync(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')),'POWERSHELL_REQUIRED');
    console.log('OFFLINE_OK');
  }else main().catch(()=>process.exit(1));
}
module.exports={matrix,handle,exists};
