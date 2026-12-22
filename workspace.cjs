'use strict';
const fs=require('node:fs'),path=require('node:path');
const {check}=require('./channel.cjs');
const configured=process.env.WECHAT_SELF_WORKSPACE||path.join(process.env.USERPROFILE||'','WeChatFiles');
if(!/^[A-Za-z]:\\[^\\]/.test(configured)||configured.slice(2).includes(':')||
   configured.split(/[\\/]/).some(s=>s==='.'||s==='..'))throw Error('INVALID_WORKSPACE');
const BASE=path.resolve(configured);
const HOME='微信远程助手',dirs=['01-任务项目','02-待发送文件','03-运行记录','99-临时文件'];
const formats=/\.(?:pdf|docx|pptx|xlsx|csv|txt|md|png|jpe?g|webp|zip)$/i;
const reserved=/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\..*)?$/i;
function verify(dir,create=false){
  if(create&&!fs.existsSync(dir))fs.mkdirSync(dir);
  const st=fs.lstatSync(dir);
  check(st.isDirectory()&&!st.isSymbolicLink()&&fs.realpathSync.native(dir).toLowerCase()===path.resolve(dir).toLowerCase(),'UNSAFE_DIRECTORY');
  return dir;
}
function layout(base=BASE,create=false){
  verify(base,create&&base===BASE);
  const home=verify(path.join(base,HOME),create);
  const rule=path.join(home,'AGENTS.md'),content=fs.readFileSync(path.join(__dirname,'workspace-rules.md'));
  if(!fs.existsSync(rule)&&create)fs.writeFileSync(rule,content,{flag:'wx'});
  check(fs.lstatSync(rule).isFile()&&fs.lstatSync(rule).nlink===1&&fs.readFileSync(rule).equals(content),'RULES_CONFLICT');
  const [tasks,out,log,tmp]=dirs.map(n=>verify(path.join(home,n),create));
  return {base,home,tasks,out,log,tmp};
}
function part(s){
  return s&&s.length<=150&&s.trim()===s&&!s.startsWith('.')&&!s.endsWith('.')&&
    !/[\\/:*?"<>|~\p{Cc}\p{Cf}]/u.test(s)&&!reserved.test(s)&&
    !/^(?:private|node_modules|99-临时文件|03-运行记录|AGENTS\.md|secrets?|credentials?)(?:\.|$)/i.test(s);
}
function eligible(n){return !!(part(n)&&formats.test(n)&&!/(?:密码|私钥|密钥|令牌|password|secret|token|credential)/i.test(n))}
function locate(w,relative){
  check(typeof relative==='string'&&relative.length<=460,'BAD_PATH');
  const parts=relative.split(/[\\/]/),name=parts.pop();
  const rootOnly=parts.length===1&&parts[0]==='.';
  if(rootOnly)parts.pop();
  check(parts.length<=12&&parts.every(part)&&eligible(name),'BAD_PATH');
  let dir=(rootOnly||parts.length)?w.base:w.out;
  verify(dir);
  for(const p of parts)dir=verify(path.join(dir,p));
  const file=path.join(dir,name);
  check(fs.existsSync(file),dir===w.out?'OUTBOX_NOT_FOUND':'FILE_NOT_FOUND');
  check(fs.lstatSync(file).isFile()&&fs.realpathSync.native(file).toLowerCase()===file.toLowerCase(),'NOT_REGULAR');
  return {dir,name,relative:path.relative(w.base,file)};
}
function unique(w,name){
  check(eligible(name),'BAD_PATH');
  let budget=25000,found=null;
  function visit(dir,depth){
    check(depth<=12,'SEARCH_LIMIT');verify(dir);
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      check(--budget>=0,'SEARCH_LIMIT');
      if(!part(entry.name)||entry.isSymbolicLink())continue;
      const p=path.join(dir,entry.name);
      if(entry.isDirectory())visit(p,depth+1);
      else if(entry.isFile()&&entry.name.toLowerCase()===name.toLowerCase()){
        check(!found,'MULTIPLE_FILES');
        found=locate(w,dir===w.base?'./'+entry.name:path.relative(w.base,p));
      }
    }
  }
  visit(w.base,0);check(found,'NOT_FOUND');return found;
}
module.exports={BASE,layout,locate,unique,verify,eligible,part};
if(require.main===module){
  try{const w=layout(BASE,true);console.log('已核对四个目录及 AGENTS.md，未覆盖已有规则。\n'+w.home)}
  catch(e){console.error('目录初始化未完成。请检查写权限、目录链接或已有规则。',e.safe||e.code);process.exitCode=1}
}
