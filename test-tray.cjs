'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {spawnSync}=require('node:child_process');
const {PassThrough}=require('node:stream'),{createInterface}=require('node:readline');
const {setTimeout:sleep}=require('node:timers/promises');
global.fetch=()=>{throw Error('NETWORK_FORBIDDEN')};
const {worker}=require('./tray-agent.cjs'),{exclusive}=require('./remote.cjs');
const {identity,verified}=require('./channel.cjs');
const {vault,passphraseCodec}=require('./local.cjs');
const {layout}=require('./workspace.cjs');
const root=fs.mkdtempSync(path.join(__dirname,'offline-tray-'));
const folder=path.join(root,'private'),work=layout(root,true);
const secret='离线 取件 123456789012345🏠';
const open=s=>'OPEN '+Buffer.from(s).toString('base64');
const a=identity({status:'confirmed',bot_token:'fake',ilink_user_id:'u@im.wechat',ilink_bot_id:'bot@im.bot'});
const first=verified(a,{from_user_id:a.owner,to_user_id:a.bot,message_type:1,context_token:'c1',item_list:[{type:1,text_item:{text:'x'}}]},'x');
let checks=0,sends=0;
function same(x,y){assert.deepEqual(x,y);checks++}
async function main(){
  let db=vault(folder,passphraseCodec(secret));
  db.save(first,null);db.close();
  const workspace=()=>work;
  async function error(s,expected){
    const status=[];
    await worker(folder,[open(s)],x=>status.push(x),workspace,{});
    same(status,['ERROR '+expected]);
  }
  await error('xxxx123456789012345','INVALID_PASSPHRASE_OR_TAMPER');
  await error(secret,'NOT_ENABLED');
  db=vault(folder,passphraseCodec(secret));db.save({...first,enabled:true},first);db.close();
  let offline=false,calls=0,stops=0;
  const mock={
    async inbox(account,cursor,signal){
      same(account.owner,a.owner);same(account.bot,a.bot);calls++;
      if(calls===3)return {msgs:[]};
      if(offline)throw Object.assign(Error(),{safe:'INBOX_NETWORK'});
      return new Promise(resolve=>signal.addEventListener('abort',()=>{stops++;resolve({msgs:[]})},{once:true}));
    },
    async reply(){sends++},async transmit(){sends++}
  };
  const pipe=new PassThrough(),output=[];
  const send=x=>pipe.write(x+'\n');
  const task=worker(folder,createInterface({input:pipe,terminal:false}),x=>output.push(x),workspace,mock);
  let index=0;
  async function expect(value){
    for(let i=0;i<300&&output.length<=index;i++)await sleep(10);
    same(output[index++],value);
  }
  try{
    send(open(secret));await expect('READY');same(calls,0);
    await error(secret,'ALREADY_LISTENING');
    send('RUN');await expect('LISTENING');same(calls,1);
    send('RUN');send('PAUSE');await expect('PAUSED');same(calls,1);same(stops,1);
    offline=true;send('RUN');await expect('LISTENING');await expect('OFFLINE');
    offline=false;await expect('LISTENING');
    for(let i=0;i<200&&calls<4;i++)await sleep(10);
    same(calls,4);
    send('PAUSE');await expect('PAUSED');same(stops,2);
    offline=true;send('RUN');await expect('LISTENING');await expect('OFFLINE');
    send('PAUSE');await expect('PAUSED');
    offline=false;send('RUN');await expect('LISTENING');
  }finally{pipe.end();await task}
  same(stops,3);same(output.length,index);
  const lock=exclusive(folder);lock.close();
  fs.mkdirSync(path.join(root,'dsh-wechat'));
  for(const file of ['dsh-wechat/intent.cjs','interpret.cjs','intent-bridge.cjs','followup.cjs','selection.cjs','refine.cjs','read-tools.cjs','dialogue.cjs','batch.cjs','tray-agent.cjs','remote.cjs','channel.cjs','local.cjs','workspace.cjs','scope.cjs','workspace-rules.md','drive.cjs','global.cjs'])
    fs.copyFileSync(path.join(__dirname,file),path.join(root,file));
  fs.appendFileSync(path.join(root,'workspace.cjs'),'\nmodule.exports.layout=()=>layout(__dirname,true);\n');
  fs.writeFileSync(path.join(root,'offline.cjs'),"global.fetch=()=>{throw Error('NETWORK_FORBIDDEN')};");
  for(const [key,status] of [[secret,'READY'],['123456789012345xxx','ERROR INVALID_PASSPHRASE_OR_TAMPER']]){
    const env={...process.env};delete env.NODE_OPTIONS;delete env.WECHAT_SELF_SECRET;
    const p=spawnSync(process.execPath,['--require','./offline.cjs','tray-agent.cjs'],{cwd:root,env,windowsHide:true,encoding:'utf8',input:open(key)+'\nQUIT\n',timeout:8000});
    same(p.status,0);same(p.stdout.trim(),status);
    same(p.stderr.includes(key),false);
  }
  same(sends,0);
  console.log(JSON.stringify({tray_checks:checks,network:false,real_sends:sends,reconnected:true,closed_on_eof:true}));
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  if(path.dirname(root)===__dirname&&path.basename(root).startsWith('offline-tray-'))fs.rmSync(root,{recursive:true,force:true,maxRetries:4});
});
