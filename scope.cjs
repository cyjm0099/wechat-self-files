'use strict';
// Only the local setup window writes this file. No message or model can supply roots.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {check}=require('./channel.cjs');
const {verify,BASE}=require('./workspace.cjs');
const personal=false;
const defaults=()=>({fixed:personal||process.env.WECHAT_SELF_SCOPE==='fixed',extra:[]});
function clean(c){
  check(c&&typeof c.fixed==='boolean'&&Array.isArray(c.extra)&&c.extra.length<=16&&
    (!c.fixed||!c.extra.length)&&Object.keys(c).every(k=>['extra','fixed'].includes(k)),'INVALID_SCOPE');
  const roots=[BASE];
  for(const d of c.extra){
    check(typeof d==='string'&&/^[a-z]:\\[^\\]/i.test(d)&&d.length<=220&&d===path.resolve(d)&&
      !/[:*?"<>|~\p{Cc}\p{Cf}]/u.test(d.slice(2))&&d.slice(3).split('\\').every(s=>s.trim()===s&&!s.endsWith('.')&&!s.startsWith('.')),'INVALID_SCOPE');
    check(!roots.some(p=>under(d,p)||under(p,d)),'OVERLAPPING_SCOPE');
    roots.push(d);
  }
  return {fixed:c.fixed,extra:roots.slice(1)};
}
function under(candidate,root){
  const r=path.relative(root,candidate);
  return r===''||(!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep));
}
function read(folder=path.join(__dirname,'private')){
  const f=path.join(folder,'scope-v1.json');
  try{
    let s;
    try{s=fs.lstatSync(f)}catch(e){if(e.code==='ENOENT')return defaults();throw e}
    verify(folder);
    check(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&s.size<32768,'INVALID_SCOPE');
    return clean(JSON.parse(fs.readFileSync(f,'utf8')));
  }catch(e){check(false,'INVALID_SCOPE')}
}
function write(folder,config){
  verify(folder);
  const c=clean(config);
  const f=path.join(folder,'scope-v1.json'),tmp=f+'.'+crypto.randomUUID();
  try{
    fs.writeFileSync(tmp,JSON.stringify(c),{flag:'wx',mode:0o600});
    fs.renameSync(tmp,f);
  }finally{try{fs.unlinkSync(tmp)}catch{}}
}
function label(c=read()){return c.fixed?'本机固定盘和工作区':c.extra.length?'工作区及 '+c.extra.length+' 个授权文件夹':'仅工作区'}
function roots(query,c=read()){
  if(c.fixed)return undefined;
  const dirs=[BASE,...c.extra].filter(d=>!query.drive||d[0].toUpperCase()===query.drive.toUpperCase());
  check(dirs.length,'DRIVE_UNAVAILABLE');
  return dirs.map(d=>verify(d));
}
module.exports={clean,read,write,label,roots,under,personal};
