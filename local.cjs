'use strict';
const crypto=require('node:crypto');
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {DatabaseSync}=require('node:sqlite');
const {check,validate,digest}=require('./channel.cjs');
function windowsProtect(input,opening=false){
  check(process.platform==='win32','WINDOWS_REQUIRED');
  const operation=opening?'Unprotect':'Protect';
  const program="$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $data=[Convert]::FromBase64String([Console]::In.ReadToEnd()); $out=[Security.Cryptography.ProtectedData]::"+operation+"($data,[Text.Encoding]::UTF8.GetBytes('SelfFile-1'),[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($out))";
  const r=spawnSync(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
    ['-NoLogo','-NoProfile','-NonInteractive','-Command',program],
    {input:Buffer.from(input).toString('base64'),encoding:'utf8',timeout:15000,windowsHide:true});
  check(r.status===0&&r.stdout?.length>0,'WINDOWS_PROTECTION_FAILED');
  return Buffer.from(r.stdout,'base64');
}
// AES-GCM for a user-supplied passphrase. Never fall back to storing plaintext.
function passphraseCodec(secret){
  check(typeof secret==='string'&&secret.length>=16,'PASSPHRASE_TOO_SHORT');
  return (b,opening=false)=>{
    b=Buffer.from(b);
    check(!opening||b.length>=45&&b[0]===2,'PASSPHRASE_REQUIRED_OR_BAD_STORE');
    const header=opening?b.subarray(0,29):Buffer.concat([Buffer.from([2]),crypto.randomBytes(28)]);
    const k=crypto.scryptSync(secret,header.subarray(1,17),32,{N:65536,r:8,p:1,maxmem:128*1024*1024});
    try{
      const iv=header.subarray(17);
      if(!opening){
        const c=crypto.createCipheriv('aes-256-gcm',k,iv);c.setAAD(header);
        return Buffer.concat([header,c.update(b),c.final(),c.getAuthTag()]);
      }
      const c=crypto.createDecipheriv('aes-256-gcm',k,iv);c.setAAD(header);
      c.setAuthTag(b.subarray(-16));
      return Buffer.concat([c.update(b.subarray(29,-16)),c.final()]);
    }catch{check(false,'INVALID_PASSPHRASE_OR_TAMPER')}finally{k.fill(0)}
  };
}
function seal(input,opening=false){
  if(opening)check(input[0]===1,'PASSPHRASE_REQUIRED_OR_BAD_STORE');
  return opening?windowsProtect(input.subarray(1),true):Buffer.concat([Buffer.from([1]),windowsProtect(input)]);
}
function directory(dir) {
  if(!fs.existsSync(dir))fs.mkdirSync(dir);
  check(fs.lstatSync(dir).isDirectory()&&fs.realpathSync.native(dir).toLowerCase()===path.resolve(dir).toLowerCase(),'DIRECTORY_LINK');
}
function snapshot(dir,name){
  check(typeof name==='string'&&name.length>0&&name.length<=180&&name===name.trim()&&
    !/[\/\\:*?"<>|\p{Cc}\p{Cf}]/u.test(name)&&!name.startsWith('.')&&!name.endsWith('.')&&
    !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(name)&&
    !/\.(?:lnk|url|pem|pfx|key|kdbx|env|sqlite|db|exe|bat|cmd|ps1|dll|reg|msi|scr|js|vbs|hta)$/i.test(name),'UNSAFE_FILE');
  check(fs.existsSync(dir)&&fs.lstatSync(dir).isDirectory()&&
    fs.realpathSync.native(dir).toLowerCase()===path.resolve(dir).toLowerCase(),'DIRECTORY_LINK');
  const p=path.join(dir,name);
  check(fs.existsSync(p)&&fs.lstatSync(p).isFile()&&fs.realpathSync.native(p).toLowerCase()===p.toLowerCase(),'NOT_REGULAR');
  const fd=fs.openSync(p,'r');
  try{
    const a=fs.fstatSync(fd);
    check(a.nlink===1&&a.size>0&&a.size<=50*1024*1024,'SIZE_OR_LINK');
    const data=Buffer.alloc(a.size);let n=0;
    while(n<a.size){const k=fs.readSync(fd,data,n,a.size-n,null);check(k>0,'FILE_CHANGED');n+=k}
    const b=fs.fstatSync(fd),c=fs.lstatSync(p);
    check(c.isFile()&&[b,c].every(z=>a.size===z.size&&a.ino===z.ino&&a.dev===z.dev&&a.mtimeMs===z.mtimeMs&&a.ctimeMs===z.ctimeMs),'FILE_CHANGED');
    return {name,bytes:n,sha256:digest(data),data};
  }finally{fs.closeSync(fd)}
}
function vault(folder,codec=seal){
  directory(folder);
  const db=new DatabaseSync(path.join(folder,'private.sqlite'));
  db.exec('PRAGMA busy_timeout=3000;PRAGMA synchronous=FULL;CREATE TABLE IF NOT EXISTS binding(id INTEGER PRIMARY KEY CHECK(id=1),blob BLOB NOT NULL); CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, hash TEXT, phase TEXT, updated INTEGER);');
  function load(){
    const r=db.prepare('SELECT blob FROM binding WHERE id=1').get();
    if(!r)return null;
    const account=JSON.parse(codec(r.blob,true).toString('utf8'));
    validate(account);return Object.freeze(account);
  }
  function transaction(fn){
    db.exec('BEGIN IMMEDIATE');
    try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}
  }
  function save(s,previous){
    validate(s);const bytes=codec(JSON.stringify(s));
    transaction(()=>{
      const old=load();
      check(!old&&!previous&&!s.enabled || old&&previous&&old.pin===s.pin&&old.owner===s.owner&&old.bot===s.bot&&
        JSON.stringify(old)===JSON.stringify(previous),'BINDING_CHANGED');
      db.prepare('INSERT OR REPLACE INTO binding(id,blob) VALUES(1,?)').run(bytes);
    });
  }
  function get(id){
    check(typeof id==='string'&&/^[a-z0-9][a-z0-9_-]{7,63}$/.test(id),'BAD_REQUEST_ID');
    return db.prepare('SELECT phase,updated FROM jobs WHERE id=?').get(id)||{phase:'NO_RECORD'};
  }
  function accepted(hash){
    return !!db.prepare("SELECT 1 FROM jobs WHERE hash=? AND phase='SERVER_ACCEPTED' LIMIT 1").get(hash);
  }
  function reserveMany(entries){
    transaction(()=>{
      for(const {id,hash} of entries){
        check(get(id).phase==='NO_RECORD','ALREADY_RECORDED');
        check(!db.prepare("SELECT 1 FROM jobs WHERE hash=? AND phase!='BEFORE_UPLOAD_STOP'").get(hash),'ALREADY_ATTEMPTED_FILE');
        db.prepare('INSERT INTO jobs VALUES(?,?,?,?)').run(id,hash,'RESERVED',Date.now());
      }
    });
  }
  function reserve(id,hash){reserveMany([{id,hash}])}
  function mark(id,phase){check(db.prepare('UPDATE jobs SET phase=?,updated=? WHERE id=?').run(phase,Date.now(),id).changes===1,'LOG_MISSING')}
  function claim(id){
    db.exec('CREATE TABLE IF NOT EXISTS inbound(id TEXT PRIMARY KEY, updated INTEGER)');
    return db.prepare('INSERT OR IGNORE INTO inbound VALUES(?,?)').run(id,Date.now()).changes===1;
  }
  return {load,save,get,reserve,reserveMany,accepted,mark,claim,close:()=>db.close()};
}
const fields={wechat_file_preview:['file'],wechat_file_status:['request_id'],wechat_file_send:['file','request_id','sha256']};
function system(dir,store,channel,expected=null,validUntil=null){
  async function call(name,a){
    check(Object.hasOwn(fields,name)&&a&&typeof a==='object'&&!Array.isArray(a)&&
      Object.keys(a).sort().join('|')===[...fields[name]].sort().join('|')&&
      fields[name].every(k=>Object.hasOwn(a,k)&&typeof a[k]==='string'),'INVALID_INPUT');
    if(name==='wechat_file_status')return store.get(a.request_id);
    const file=snapshot(dir,a.file);
    if(name==='wechat_file_preview')return {file:file.name,bytes:file.bytes,sha256:file.sha256};
    check(file.sha256===a.sha256,'FILE_CHANGED');
    const s=store.load();check(s,'NOT_PAIRED');validate(s);check(s.enabled===true,'NOT_ENABLED');
    if(expected)check(JSON.stringify(expected)===JSON.stringify(s),'BINDING_CHANGED');
    if(validUntil)check(validUntil(),'SELECTION_EXPIRED');
    const id=a.request_id;store.reserve(id,file.sha256);
    return transferReserved(store,channel,s,file,id);
  }
  return call;
}
async function transferReserved(store,channel,s,file,id){
    let phase='RESERVED';
    try{
      check(JSON.stringify(store.load())===JSON.stringify(s),'BINDING_CHANGED');
      await channel.transmit(s,file,p=>{
        if(p!=='SERVER_ACCEPTED')check(JSON.stringify(store.load())===JSON.stringify(s),'BINDING_CHANGED');
        store.mark(id,p);phase=p;
      });
      check(phase==='SERVER_ACCEPTED','UNCONFIRMED');
      return {request_id:id,phase,phone_confirmed:false};
    }catch(e){
      if(phase!=='SERVER_ACCEPTED')store.mark(id,phase==='SUBMITTING'?'UNKNOWN':phase==='UPLOADING'?'UPLOAD_UNCERTAIN':'BEFORE_UPLOAD_STOP');
      throw e;
    }
}
module.exports={transferReserved,fields,vault,system,snapshot,directory,seal,passphraseCodec};
