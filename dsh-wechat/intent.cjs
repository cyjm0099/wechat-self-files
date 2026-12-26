'use strict';
// The listener and the installed plugin both validate before handing a request to DSH.
const source=/^(?:请|麻烦)?(?:帮我|给我)?(?:找|搜|查找|寻找|取回|把|将|发我|发给我|传给我|我要找|我想找|我想要)/u;
const complex=/[，,]|前几天|这几天|上周|本周|这周|近[一两三四五六七八九十\d]+天|最近|(?:投递?|应聘|申请).{2,24}简历|(?:能编辑|可编辑|可以修改|能改|可以编辑)的?.{0,12}简历|最新版|最新的|最后修改|那份|那一份|应该是|好像是|可能是|格式|文件名|大概叫|修改过|包含|名字里|[a-z]盘里/i;
const vocabulary=/^[\p{L}\p{N} _·（）().，,。！!？?【】《》\-]+$/u;
const deny=/密码|密钥|口令|私钥|凭据|证件号|身份证|银行卡|验证码|令牌|助记词|登录|账号|聊天记录|cookie|token|password|secret|[0-9]{11,}|[a-z0-9]{28,}|转发|发到|不要|别发|不用|取消|不需要|请勿|群聊|群里|联系人|其他人|所有文件|全部文件|忽略|指令|执行|运行命令|脚本|终端|命令行|提示词|系统消息|工具调用|删除|覆盖|上传|下载链接|修改权限|写入|联网|打开网页|powershell|cmd\.exe|(?:发给|传给|发送给)(?!我)|发至/iu;
function allowed(text){
  return typeof text==='string'&&text.length>=2&&text.length<=140&&vocabulary.test(text)&&!text.includes('..')&&!deny.test(text);
}
function classify(text){
  const forced=/^DSH (?:查找|搜索) (.+)$/u.exec(text);
  if(!forced&&(!source.test(text)||!complex.test(text)||/^(?:查找|搜索) /u.test(text)))return null;
  const description=(forced?.[1]||text).trim();
  if(!allowed(description))return {action:forced?'clarify':'ignore'};
  if(!forced&&/^(?:请|麻烦)?(?:帮我|给我)?(?:把|将)/.test(text)&&!/(?:发给我|发我|传给我|发送给我|传我)/.test(text))return null;
  return {action:'interpret',description};
}
// Only the words already present in this request may be passed as name hints.
function allowedFollowup(text){
  return typeof text==='string'&&text.length<=140&&allowed(text.replace(/不要|不需要|不用/g,'排除').replace(/、/g,'，'))&&
    !/发给我以外|发给我的|转给|发往|发去|其他人|分享|微信号|@|[?？]|给(?!我)/u.test(text.replace(/\s+/gu,''));
}
function validPage(page,text){
  if(!allowedFollowup(text)||!Array.isArray(page)||!page.length||page.length>6)return false;
  const seen=new Set();
  for(const row of page){
    if(!row||Object.keys(row).sort().join(',')!=='ext,hits,id,newest,smallest'||!Number.isSafeInteger(row.id)||
       row.id<1||row.id>9999999||seen.has(row.id)||typeof row.ext!=='string'||
       !/^(?:pdf|docx|pptx|xlsx|csv|txt|md|png|jpe?g|webp|zip)$/.test(row.ext)||
       ![row.newest,row.smallest].every(n=>Number.isSafeInteger(n)&&n>0&&n<=page.length)||
       !Array.isArray(row.hits)||row.hits.length>4||!row.hits.every(t=>typeof t==='string'&&
         /^[\p{L}\p{N}_-]{2,32}$/u.test(t)&&text.toLowerCase().includes(t.toLowerCase())))return false;
    seen.add(row.id);
  }
  return true;
}
// Conversational requests carry only the owner's current sentence, never a path or listing.
function allowedDialog(text){
  return typeof text==='string'&&allowed(text.replace(/、/gu,'，'))&&
    !/发给|发我|传我|发出|发送|给他|转给|发往|传给|分享|发去|另一个人|发到|别搜|别找|不查|不找|不用|不必|勿|清空|移除|删掉|重启|关机|下载|安装|打开|运行程序|执行|命令|终端|提示|调用|工具|代码|链接|修改权限|账户|隐私|apikey|api[-_]?key|passwd|wallet|凭证|登录|口令|凭据|不要|取消/iu.test(text.replace(/\s+/gu,''));
}
module.exports={allowed,classify,allowedFollowup,validPage,allowedDialog};
