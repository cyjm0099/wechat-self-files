'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomBytes}=require('node:crypto');
const {setTimeout:sleep}=require('node:timers/promises');
const {verify}=require('./workspace.cjs');
const {check}=require('./channel.cjs');
const {allowed,validPage,allowedDialog}=require('./dsh-wechat/intent.cjs');

function read(file,max=2048){
  verify(path.dirname(file));
  const st=fs.lstatSync(file);
  check(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&st.size<=max,'BAD_INTENT_RESULT');
  return fs.readFileSync(file,'utf8');
}
function removeOwned(file,content){
  try{if(content!==undefined&&read(file,6144)===content)fs.unlinkSync(file)}catch{}
}
// The page contains ranks, types and words already supplied by the user. No path or file data.
async function extract(w,description,signal,{tick=()=>sleep(350,undefined,{signal}),claimMs=5000,limit=45000,diagnostic=false,page,dialog}={}){
  signal?.throwIfAborted();
  check(dialog===undefined?(page===undefined?allowed(description):validPage(page,description)):
    dialog===true&&page===undefined&&allowedDialog(description),'INVALID_DESCRIPTION');
  const dir=verify(w.tmp),id='wx-'+randomBytes(16).toString('hex');
  const job=path.join(dir,id+'.intent'),part=job+'.part',mark=job+'.claimed',output=job+'.json';
  const start=Date.now(),expires=start+limit;
  const data=JSON.stringify({description,expires,page,dialog});
  check(Buffer.byteLength(data)<=6144,'INVALID_DESCRIPTION');
  check(![job,part,mark,output].some(f=>fs.existsSync(f)),'STALE_INTENT');
  let issued=false,answer;
  try{
    fs.writeFileSync(part,data,{flag:'wx'});
    fs.renameSync(part,job);issued=true;
    while(Date.now()<expires){
      await tick();
      signal?.throwIfAborted();
      verify(dir);
      if(Date.now()>=expires)break;
      if(!fs.existsSync(mark)){
        if(Date.now()-start>=claimMs){check(!diagnostic,'NOT_CLAIMED');return null}
        continue;
      }
      check(read(mark)==='1','BAD_INTENT_CLAIM');
      if(!fs.existsSync(output))continue;
      answer=read(output);
      try{return JSON.parse(answer.replace(/^\uFEFF/,''))??{}}catch{check(false,'BAD_INTENT_RESULT')}
    }
    check(!diagnostic,'NO_RESULT');
    return null;
  }finally{
    removeOwned(part,data);
    if(issued){
      removeOwned(job,data);removeOwned(mark,'1');removeOwned(output,answer);
    }
  }
}
module.exports={extract};
