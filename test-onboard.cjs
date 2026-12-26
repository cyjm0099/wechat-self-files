'use strict';
// Exercise production search, pairing and owner pinning in a throwaway instance.
const {spawnSync}=require('node:child_process'),assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
global.fetch=()=>{throw Error('NETWORK_FORBIDDEN')};
if(process.argv[2]!=='child'){
  const root=fs.mkdtempSync(path.join(path.dirname(__dirname),'offline-v19-'));
  try{
    const src=path.join(root,'程序 有空格');fs.mkdirSync(src);
    const copy=n=>fs.cpSync(path.join(__dirname,n),path.join(src,n),{recursive:true});
    for(const f of fs.readdirSync(__dirname))if(f.endsWith('.cjs'))copy(f);
    for(const f of ['drive-search.cs','workspace-rules.md','dsh-wechat/intent.cjs'])copy(f);
    if(fs.existsSync(path.join(__dirname,'node_modules/qrcode-terminal')))copy('node_modules/qrcode-terminal');
    const base=path.join(root,'我的工作');fs.mkdirSync(base);
    const ws=path.join(src,'workspace.cjs');
    // In a private build, inject a test-only workspace into the disposable copy.
    fs.writeFileSync(ws,fs.readFileSync(ws,'utf8').replace(/^const BASE=.*/m,'const BASE=process.env.WECHAT_SELF_WORKSPACE;'));
    const result=spawnSync(process.execPath,['test-onboard.cjs','child'],{cwd:src,env:{...process.env,WECHAT_SELF_WORKSPACE:base,WECHAT_SELF_SCOPE:''},encoding:'utf8',timeout:95000,windowsHide:true});
    assert.equal(result.status,0,result.stderr);process.stdout.write(result.stdout);
  }finally{
    if(path.dirname(root)===path.dirname(__dirname)&&path.basename(root).startsWith('offline-v19-'))fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
  }
}else test().catch(e=>{console.error(e);process.exitCode=1});
async function test(){
  const {handle,matrix}=require('./onboard.cjs'),{identity,verified}=require('./channel.cjs');
  const {vault,passphraseCodec}=require('./local.cjs'),{exclusive}=require('./remote.cjs');
  const {BASE}=require('./workspace.cjs'),scope=require('./scope.cjs'),drive=require('./drive.cjs');
  const secret='local-only-demo-phrase',b=s=>Buffer.from(s).toString('base64'),pass=b(secret);
  const folder=path.join(__dirname,'private'),root=path.dirname(__dirname),extra=path.join(root,'附加 甲');
  let checks=0,attempts=0,seen=[],identityName='mine',reject=false;
  function yes(x){assert.ok(x);checks++}
  function eq(a,b){assert.deepEqual(a,b);checks++}
  const transport={async pair(show,proof){
    attempts++;show('https://example.invalid/offline');proof('SELF-123456ABCDEF');
    if(reject)throw Object.assign(Error(),{safe:'PROOF_TIMEOUT'});
    const a=identity({status:'confirmed',bot_token:'fake',ilink_user_id:identityName+'@im.wechat',ilink_bot_id:'bot@im.bot'});
    return verified(a,{from_user_id:a.owner,to_user_id:a.bot,message_type:1,context_token:'ctx',item_list:[{type:1,text_item:{text:'ok'}}]},'ok');
  }};
  async function run(line){seen=[];await handle(line,x=>seen.push(x),{folder,transport});return seen.at(-1)}
  async function no(line,code){await assert.rejects(run(line),e=>e.safe===code);checks++}
  const save=(dirs,fixed=false)=>'SCOPE '+b(JSON.stringify({fixed,extra:dirs}));
  yes((await run('INFO')).startsWith('INFO NEW '));
  vault(folder,passphraseCodec(secret)).close();yes((await run('INFO')).startsWith('INFO NEW '));
  await no(save([],true),'CONFIRM_SCOPE');
  await no(save([BASE]),'OVERLAPPING_SCOPE');
  await no(save([path.parse(BASE).root]),'INVALID_SCOPE');
  await no(save(['\\\\server\\share']),'INVALID_SCOPE');
  await no(save([path.join(extra,'..')]),'OVERLAPPING_SCOPE');
  fs.mkdirSync(extra);
  await no(save([extra,extra]),'OVERLAPPING_SCOPE');
  const j=path.join(root,'目录链接');fs.symlinkSync(extra,j,'junction');
  await no(save([j]),'UNSAFE_DIRECTORY');
  eq(await run(save([])),'SAVED');
  const query={terms:['样本'],from:0,to:8640000000000000};
  const sub=path.join(extra,'样本文件夹');fs.mkdirSync(sub);
  const one=path.join(BASE,'样本内.txt'),two=path.join(sub,'样本外.txt');
  fs.writeFileSync(one,'one');fs.writeFileSync(two,'two');
  fs.writeFileSync(path.join(root,'样本意外.txt'),'outside');
  eq(drive.scan(query).items.map(i=>i.file),[one]);
  assert.throws(()=>drive.scan(query,[]));checks++;
  eq(await run(save([extra])),'SAVED');
  eq(drive.scan(query).items.map(i=>i.file).sort(),[one,two].sort());
  const candidate=drive.scan(query).items.find(i=>i.file===two),dir=drive.folders(query).items[0];
  eq(drive.collect(dir).items.length,1);
  eq(drive.recheck(candidate).file,two);
  eq(await run(save([])),'SAVED');
  assert.throws(()=>drive.recheck(candidate));checks++;
  assert.throws(()=>drive.collect(dir));checks++;
  const file=path.join(folder,'scope-v1.json');fs.writeFileSync(file,'invalid');
  assert.throws(()=>drive.scan(query),e=>e.safe==='INVALID_SCOPE');checks++;
  eq(await run(save([])),'SAVED');
  const guard=exclusive(folder);try{await no(save([extra]),'ALREADY_LISTENING')}finally{guard.close()}
  await no('PAIR '+b('short')+' NEW','PASSPHRASE_TOO_SHORT');eq(attempts,0);
  reject=true;await no('PAIR '+pass+' NEW','PROOF_TIMEOUT');reject=false;
  yes((await run('INFO')).startsWith('INFO NEW '));
  const paired=await run('PAIR '+pass+' NEW'),pin=paired.split(' ')[1];
  yes(/^PAIRED [a-f0-9]{24}$/.test(paired));yes(/^QR [01]+$/.test(seen[0]));
  eq(seen[1],'CODE SELF-123456ABCDEF');yes(!seen.join('').includes('https:'));
  yes((await run('INFO')).startsWith('INFO BOUND '));eq(await run('AUTH '+pass),paired);
  await no('AUTH '+b('wrong-password-long-enough'),'INVALID_PASSPHRASE_OR_TAMPER');
  await no('ENABLE '+pass+' wrong','BINDING_CHANGED');
  eq(await run('AUTH '+pass),paired);eq(await run('ENABLE '+pass+' '+pin),'ENABLED');
  eq(await run('AUTH '+pass),'ACTIVE '+pin);
  await no(save([extra]),'AUTH_REQUIRED');
  await no(save([extra])+' LIMITED '+b('a-bad-key-123456'),'INVALID_PASSPHRASE_OR_TAMPER');
  eq(scope.read().extra,[]);
  eq(await run(save([extra])+' LIMITED '+pass),'SAVED');
  eq(scope.read().extra,[extra]);await no('PAIR '+pass+' '+pin,'DISABLE_BEFORE_REBIND');
  eq(await run('DISABLE '+pass+' '+pin),paired);identityName='different';await no('PAIR '+pass+' '+pin,'DIFFERENT_ACCOUNT');
  eq(await run('AUTH '+pass),paired);yes(!fs.readFileSync(file,'utf8').includes(secret));
  eq(scope.read().fixed,false);yes(matrix('https://example.invalid').length>400);
  console.log(JSON.stringify({onboard_checks:checks,network:false,real_sends:0}));
}
