'use strict';
// File identity stays local. Models can suggest rows, never a recipient or path.
const path=require('node:path');
const compact=s=>s.toLowerCase().replace(/\s+/gu,'').replace(/[。！!]$/u,'');
const ext=f=>path.extname(f.name).toLowerCase().slice(1);
const stem=f=>path.basename(f.name,path.extname(f.name)).normalize('NFC').toLowerCase();
const same=(a,b)=>a.dir===b.dir&&stem(a)===stem(b);
const count=s=>Number(s)||'零一二三四五六七八九十'.indexOf(s.replace('两','二'));
const number='([一二两三四五六七八九十]|[1-9][0-9]?)';
const kinds='(pdf|word|docx|excel|xlsx|pptx?|可编辑|能编辑|能修改|能改|可以编辑|可以修改|可以改)';
const send='(发给我|发送给我|传给我|给我|发我|传我)';
const prefix='^(?:请|麻烦)?(?:帮我)?(把|将|只看|看看|只要|我要|发我|发给我|只发|仅发)?(?:这页|本页|当前页)?';
const suffix='(?:的|版|版本|格式|文件|文档)*(?:也|都|也都)?'+send+'?(?:一下|吧)?$';
const newest=new RegExp(prefix+'(最新|最早|最近修改|最后修改)的?(?:那|这)?'+number+'(?:个|份|项|张)(?:的)?'+kinds+'?'+suffix);
const other=new RegExp(prefix+'(?:另外|其余|剩下|其他)的?'+number+'(?:个|份)(?:方向|岗位|职位)的?'+kinds+suffix);
const answer=new RegExp('^(?:(?:帮我)?(?:将|把)|(?:我说的|我指的|我要的|我想要的)是|我想要|我要|就要|要|只要|选|给我|发我|只发)?(?:那个|那份|那种)?'+kinds+'(?:的|版|版本|格式|文件|文档)*(?:那个|那份|那种|这个|这份)?'+send+'?(?:吧|一下)?$');
const askOther=/^(?:刚才|本页|这里的)?第([一二两三四五六]|[1-9]\d{0,6})(?:个|份|条|项)(?:文件)?还?有(?:没有)?(?:别的|其他|其它|另外的)格式(?:吗|么)?[?？]?$/;
function extensions(kind){
  if(!kind)return null;
  if(/编辑|改/.test(kind))return ['docx','xlsx','pptx'];
  return [{word:'docx',excel:'xlsx',ppt:'pptx'}[kind]||kind];
}
function pair(choices){
  if(choices?.size!==2)return false;
  const [a,b]=choices.values();
  return same(a,b)&&[ext(a),ext(b)].sort().join(',')==='docx,pdf';
}
const hint=message=>({action:'selectionHint',message});
const pick=(entries,doSend,label)=>({action:'selection',numbers:entries.map(([n])=>n),send:doSend,label});
function resolve(text,active,recent){
  if(text.length>120)return null;
  const t=compact(text);
  if(recent&&!active){
    const m=other.exec(t);
    if(!m)return null;
    const [,op,num,kind,verb]=m;
    return {action:'otherGroups',count:count(num),types:extensions(kind),send:!!(verb||/发/.test(op||''))&&!/看/.test(op||'')};
  }
  if(!active)return null;
  const entries=[...active.choices];
  const q=askOther.exec(t);
  if(q){
    const target=Number(q[1])?active.choices.get(Number(q[1])):entries[count(q[1])-1]?.[1];
    if(!target)return hint('当前列表没有这一项，请按上面的编号选择。');
    const matches=entries.filter(([,f])=>f!==target&&same(f,target));
    return hint(matches.length?'本页同名的其他格式有 '+matches.map(([n,f])=>n+' 号 '+ext(f).toUpperCase()).join('、')+'。回编号取件。':'本页没列出这份文件的其他格式。');
  }
  if(active.formatQuestion&&pair(active.choices)&&/^(?:两份|两个格式|两个|两种|两种格式)都(?:要|发我|给我)$/.test(t))
    return pick(entries,true);
  const fmt=answer.exec(t);
  if(fmt){
    const types=extensions(fmt[1]),found=entries.filter(([,f])=>types.includes(ext(f)));
    if(!found.length)return hint('本页没有这种格式。你可以回复「恢复本页」或重新查找。');
    const direct=Boolean(active.formatQuestion&&pair(active.choices)||fmt[2]||/^(发我|只发|给我)/.test(t));
    if(active.choices.size===1&&ext(entries[0][1])===fmt[1]&&!direct)return null;
    return pick(found,direct&&found.length===1,found.length>1?'符合格式的有多份，请回编号':'按格式筛选');
  }
  const m=newest.exec(t);
  if(!m)return null;
  const [,op,order,num,kind,verb]=m;
  const types=extensions(kind),n=count(num);
  const found=entries.filter(([,f])=>!types||types.includes(ext(f)));
  if(found.length<n)return hint('当前列表只有 '+found.length+' 份符合要求，少于你要的 '+n+' 份。未发送，可换数量或翻页。');
  found.sort((a,b)=>(order==='最早'?1:-1)*(a[1].time-b[1].time));
  const edge=found[n-1][1].time;
  const tied=found[n]?.[1].time===edge;
  const visible=tied?found.filter(([,f],i)=>i<n||f.time===edge):found.slice(0,n);
  const direct=!!(verb||/发/.test(op||''))&&!/看/.test(op||'')&&!tied;
  return pick(visible,direct,tied?'修改时间并列，请回编号选择':'按修改时间筛选');
}
// Other directions must be recognisable matching CV families within the original
// selection. No scan or silent expansion to previously excluded documents.
function alternatives(rule,recent){
  if(!recent.file||!recent.peers||rule.types.length!==1)return null;
  const key=f=>/^(.*?简历[-_—－])(.+)$/.exec(stem(f));
  const current=key(recent.file);
  if(!current)return null;
  const groups=new Map();
  for(const [,f] of recent.peers){
    const k=key(f);
    if(!k||f.dir!==recent.file.dir||k[1]!==current[1]||
       /备份|旧版|初稿|草稿|模板|副本|修改|定稿|终稿|最终|第.{1,4}版|[（(]\d+[)）]|v\d/i.test(k[2]))return null;
    if(same(f,recent.file))continue;
    if(!groups.has(k[2]))groups.set(k[2],[]);
    if(rule.types.includes(ext(f)))groups.get(k[2]).push(f);
  }
  if(groups.size!==rule.count||[...groups.values()].some(group=>group.length!==1))return null;
  return [...groups.values()].map(group=>group[0]);
}
module.exports={pair,resolve,alternatives};
