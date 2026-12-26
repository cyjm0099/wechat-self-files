'use strict';
// Read-only operations have no filesystem, subprocess, messaging or model handle.
// The listener verifies the owner and freshness before it hands us any metadata.
const os=require('node:os');
const {formatExtensions}=require('./interpret.cjs');
const format='(?:pdf|docx|word|pptx?|xlsx|excel|jpg|jpeg|png|webp|md|txt|zip|csv)';
const page='(?:这几份|这几个|这批|这些|当前页|这一页|这页|本页|当前列表|上面|刚才|其中|列表里)(?:中|里|的)?';
const summary=new RegExp('^('+page+')?('+format+')?(?:格式的?|的)?(?:文件|文档)?(?:一共|总共|合计|总计|加起来|合起来)?(?:有多大|多大|多大了|占多少空间|多少兆|有多少份|有几份|有几个|有多少个|几份|几个|多少份|多少个|总大小是多少|大小是多少|有多少)$','i');
const countByType=new RegExp('^(?:'+page+')?(?:一共|总共)?有?(?:几|多少)(?:份|个)('+format+')(?:格式的?|的)?(?:文件|文档)?$','i');
const follow=new RegExp('^(?:那|那么)?('+format+')(?:的|格式的?)?呢$','i');
function parseQuestion(raw,afterSummary=false){
  if(typeof raw!=='string'||raw.length>80)return null;
  const t=raw.replace(/\s+/gu,'').replace(/[？?。！!]$/u,'').replace(/^(?:目前|请问|请帮我看看|帮我看看|帮我看下|帮我查一下|帮我算一下|帮我算算)/u,'');
  if(/^(?:你能做什么|你能干什么|你会做什么|你能帮我做什么|助手帮助|工具列表)$/.test(t))
    return {action:'readTool',tool:'help'};
  if(/^(?:我(?:的)?)?(?:电脑|电脑端|计算机|机器|主机|这台电脑)(?:现在|目前)?(?:还在线吗|还在吗|在线吗|还开着吗|开着吗|还在运行吗|开机(?:了)?多久(?:了)?|运行(?:了)?多久(?:了)?|开了?多久(?:了)?|开机了?多长时间了?|状态)$/.test(t))
    return {action:'readTool',tool:'uptime'};
  const q=summary.exec(t);
  const kind=countByType.exec(t)||(afterSummary&&follow.exec(t));
  if(/^(?:一共|总共|合起来|加起来)(?:多大|有多大|有几份)$/.test(t))return {action:'readTool',tool:'visibleFiles',type:''};
  if((q&&(q[1]||q[2]))||kind){
    const type=(kind?kind[1]:q[2])?.toLowerCase()||'';
    return {action:'readTool',tool:'visibleFiles',type};
  }
  return null;
}
function elapsed(seconds){
  if(!Number.isFinite(seconds)||seconds<0)return '暂时读不到系统运行时间';
  const min=Math.floor(seconds/60);
  if(!min)return '系统运行不足 1 分钟';
  const values=[Math.floor(min/1440),Math.floor(min/60)%24,min%60];
  return '系统已运行约 '+values.map((v,i)=>v?v+[' 天',' 小时',' 分钟'][i]:'').filter(Boolean).join(' ');
}
function invoke(call,rows=[],uptime=os.uptime){
  if(!call||call.action!=='readTool')throw Error('INVALID_READ_TOOL');
  const keys=Object.keys(call).sort().join(',');
  if(keys==='action,tool'){
    if(call.tool==='help')return '我可以帮你核对材料、找文件、打包和取件，也能查电脑运行时间和本页文件大小。\n试试「核对 开题报告、任务书」「电脑还在线吗」「查找 月报」，看到列表后问「这些 PDF 一共多大」。';
    if(call.tool==='uptime'){
      let seconds;
      try{seconds=uptime()}catch{}
      return '电脑在线，'+elapsed(seconds)+'。';
    }
  }
  if(call.tool!=='visibleFiles'||keys!=='action,tool,type'||typeof call.type!=='string'||
     (call.type&&!formatExtensions(call.type)))throw Error('INVALID_READ_TOOL');
  if(!Array.isArray(rows)||rows.length>6||rows.some(r=>!Number.isSafeInteger(r.bytes)||r.bytes<0||
     !Number.isSafeInteger(r.id)||r.id<1||typeof r.ext!=='string'))throw Error('INVALID_VIEW');
  if(!rows.length)return '当前没有有效的文件列表。请先查找文件，再问「这几份一共多大」。';
  const exts=call.type?formatExtensions(call.type):null;
  const selected=rows.filter(r=>!exts||exts.includes(r.ext));
  const label=call.type?({word:'Word',excel:'Excel'}[call.type]||call.type.toUpperCase()):'文件';
  if(!selected.length)return '当前列表里没有 '+label+'。';
  const total=selected.reduce((n,row)=>n+row.bytes,0);
  if(!Number.isSafeInteger(total))throw Error('INVALID_VIEW');
  const amount=total<1024?total+' B':total<1048576?(total/1024).toFixed(1)+' KB':(total/1048576).toFixed(1)+' MB';
  const note=selected.length===rows.length?'':'\n统计未改变列表。只取这些请回「'+selected.map(r=>r.id).join('，')+'」。';
  return '本页 '+label+' '+selected.length+' 份，合计 '+amount+'。'+note;
}
module.exports={parseQuestion,invoke};
