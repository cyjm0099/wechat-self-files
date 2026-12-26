'use strict';
// Private child process. Credentials arrive on stdin, never in argv or environment.
const fs=require('node:fs'), path=require('node:path');
const {createInterface}=require('node:readline');
const {vault,passphraseCodec,seal}=require('./local.cjs');
const {client,check}=require('./channel.cjs');
const {layout}=require('./workspace.cjs');
const {listen,exclusive}=require('./remote.cjs');
const safe=e=>/^[A-Z0-9_]{1,64}$/.test(e?.safe)?e.safe:'LOCAL_ERROR';
async function worker(folder,control,report,workspace=layout,transport=client()){
  let db,lock,account,work,controller,running,ending=false;
  async function run(signal){
    const notify=x=>{if(!ending)report(x)};
    try{
      await listen(work,db,transport,account,{signal,notify,background:true});
    }catch(e){
      if(!signal.aborted)notify('ERROR '+safe(e));
    }finally{
      running=null;
      if(signal.aborted&&!ending)notify('PAUSED');
    }
  }
  try{
    for await(const line of control){
      if(!db){
        check(line.startsWith('OPEN '),'INVALID_INPUT');
        const bytes=Buffer.from(line.slice(5),'base64');
        let codec;
        try{codec=bytes.length?passphraseCodec(bytes.toString('utf8')):seal}finally{bytes.fill(0)}
        check(fs.existsSync(path.join(folder,'private.sqlite')),'NOT_PAIRED');
        lock=exclusive(folder);
        db=vault(folder,codec);account=db.load();
        check(account,'NOT_PAIRED');check(account.enabled,'NOT_ENABLED');
        require('./scope.cjs').read(folder);
        work=workspace===layout?workspace(undefined,true):workspace();
        report('READY');continue;
      }
      if(line==='RUN'&&!running){
        controller=new AbortController();running=run(controller.signal);
      }else if(line==='PAUSE'){
        if(running)controller.abort();else report('PAUSED');
      }else if(line==='QUIT')break;
    }
  }catch(e){report('ERROR '+safe(e))}
  finally{ending=true;controller?.abort();await running;db?.close();lock?.close();control.close?.()}
}
if(require.main===module){
  delete process.env.WECHAT_SELF_SECRET;
  const input=createInterface({input:process.stdin,terminal:false,crlfDelay:Infinity});
  process.stdout.on('error',()=>input.close());
  worker(path.join(__dirname,'private'),input,msg=>process.stdout.write(msg+'\n'))
    .then(()=>{process.stdin.destroy();process.exit(0)},()=>process.exit(1));
}
module.exports={worker};
