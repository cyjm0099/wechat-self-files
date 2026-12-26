'use strict';
const path=require('node:path');
const {allowedFollowup}=require('./dsh-wechat/intent.cjs');
const {formatExtensions}=require('./interpret.cjs');
const formatRx=/(?<![a-z])(?:pdf|docx|word|xlsx|excel|pptx?|csv|md|txt|png|jpe?g|webp|zip)(?![a-z])/ig;
const exclusion=/不要|不含|去掉|排除|除了?|剔除|不需要|不用|去除/;
const delivery=/发给我|发送给我|传给我|发我|传我|^只发|^仅发|^请只发|打包发|^发第.+给我$/;
const rank=/最新|最近修改|最早|最大|最小/;
const ordinal=/第([一二两三四五六1-6])(?:份|个|条|项)/;
const explicitFilter=/^(?:只看|只要|只留|筛选|留下|保留|去掉|排除|剔除|不要|不含|去除|除了?|只显示|换成|换个|改成|我只想要|我只要|看看|就要|只发|仅发)/;
const noSend=/怎么|如何|为什么|有没有|哪个|是不是|能不能|什么|多少|不发|别发|不要发|不用发|不需要发|先别|先不|暂不|不想|不能|不准|不要把|不要将|别把|不要给|请勿|是否|能否|可不可以|可以吗|[?？]|[吗么呢嘛][。！!]?$/;
const extOf=f=>path.extname(f.name).toLowerCase().slice(1);
const stem=f=>path.basename(f.name,path.extname(f.name)).normalize('NFC').toLowerCase();
const formats=text=>[...new Set((text.match(formatRx)||[]).flatMap(t=>formatExtensions(t)||[]))];
const plain=t=>t.toLowerCase().replace(/\s+/g,'');
function overlaps(text,file){
  const result=new Set(),name=stem(file);
  for(const token of text.toLowerCase().match(/[\p{L}\p{N}_-]+/gu)||[]){
    for(let start=0;start+1<token.length;start++){
      for(let end=Math.min(start+32,token.length);end>start+1;end--){
        const word=token.slice(start,end);
        if(!name.includes(word))continue;
        if(!/^(?:文件|文档|这个|那个|那一|上面|这页|本页|里面|其中|最新|最早|最大|最小|全部|所有|只要|不要|只发|给我|打包|格式|名字|文件名|pdf|word|docx|pptx?|excel|xlsx|png|zip|txt)$/.test(word))result.add(word);
        start=end-1;break;
      }
      if(result.size===4)return [...result];
    }
  }
  return [...result];
}
function rows(choices,text){
  const entries=[...choices];
  return entries.map(([id,f])=>({
    id,ext:extOf(f),hits:overlaps(text,f),
    newest:1+entries.filter(([,x])=>x.time>f.time).length,
    smallest:1+entries.filter(([,x])=>x.size<f.size).length
  }));
}
// Entire utterance must match. A plural pronoun never broadens a filtered view.
function position(text){
  // Relative selections are resolved against visible rows, never absolute file IDs.
  const m=/^(?:请|麻烦)?(?:帮我)?(只看|看看|只要|只发|仅发|发我|发给我|把|将)?(?:当前页|本页|这页|这里的)?(倒数第|最后|前面|后面|前|后|最前)([一二两三四五六七八九十1-9]|[1-9]\d+)(?:份|个|项)(?:文件|文档)?(?:也|都)?(发给我|发我|发送给我|传给我)?(?:吧|一下)?$/.exec(text);
  if(!m)return null;
  const count=Number(m[3])||'零一二三四五六七八九十'.indexOf(m[3].replace('两','二'));
  const mode=m[2]==='倒数第'?'reverse':m[2].includes('前')?'first':'last';
  const send=!!(m[4]||/发/.test(m[1]||''))&&!/看/.test(m[1]||'');
  return {action:'position',count,mode,send};
}
function localPage(text){
  const body=plain(text).replace(/[。！!]$/,'');
  if(/^(?:请|麻烦)?(?:看看|查看|只看|列出|显示|看一下)(?:本页|这页)?(?:剩下的|其余的|剩余的)(?:文件|文档)?$/.test(body))
    return {action:'remaining',preview:true};
  const pos=position(body);
  if(pos)return pos;
  if(/^(?:请|麻烦)?(?:把|将)?(?:本页|这页)?(?:剩下的|其余的|剩余的|其他的)(?:文件)?(?:也|都|也都|全部)?(?:发我|发给我|发送给我|传给我)(?:吧|一下)?$/.test(body))
    return {action:'remaining'};
  const m=/^(?:请|麻烦)?(?:帮我)?(只看|只要|要|只发|仅发|把|将|发我|发给我)?(?:本页|这页|其中)?(今天|昨天|前天|最终版|定稿版?|正式版)(?:修改过|修改|改过|改|更新过|更新)?的?(?:那份|那一份|那个|文件|文档)?(?:[,，]?不要(?:草稿|初稿|草稿版))?(发我|发给我|发送给我|传给我)?$/.exec(body);
  if(!m||(!m[1]&&!m[3])||(/版|定稿/.test(m[2])&&/改|更新/.test(body)))return null;
  const send=(!!m[3]||/发/.test(m[1]||''))&&m[1]!=='只看'&&!body.includes('不要');
  return {action:'pageRule',key:m[2],clean:body.includes('不要'),send};
}
function localMatches(rule,choices,clock,dateFilter){
  const interval=dateFilter(rule.key,clock());
  return [...choices].filter(([,f])=>{
    const name=stem(f);
    if((!interval||rule.clean)&&/草稿|初稿|未定稿|非最终|非正式|非定稿|待定|作废|废弃|draft|临时|旧版|备份|预览|未完成|非终稿|待审|未最终|非定版|未正式|待修改|修改中|待定稿|待确认|未确认/.test(name))return false;
    if(interval)return f.time>=interval[0]&&f.time<interval[1];
    if(rule.key==='最终版')return /最终版|终稿|定稿|(?:^|[^a-z])final(?:$|[^a-z])/.test(name);
    return name.includes(rule.key);
  }).map(([n])=>n);
}
function route(text,action,active,recent){
  if(active||recent){
    const local=localPage(text);
    if(local?.action==='remaining'){
      if(active?.remainingView)return local.preview?{action:'remainingPreview'}:
        {action:'multiple',numbers:[...active.choices.keys()],zip:false,contextual:true};
      return recent&&!active?local:{action:'noRemaining'};
    }
    if(active&&local)return local;
  }
  if(action&&!['interpret','search','clarify'].includes(action.action))return null;
  if(/^(?:查找|搜索|全局|DSH |发送 |文件夹|打包文件夹|压缩文件夹|重新查|(?:请|麻烦)?(?:帮我)?(?:找|搜|查找|寻找))/i.test(text))return null;
  if(active&&/^(?:恢复本页|恢复列表|清除筛选|取消筛选|显示全部)$/.test(text))return {action:'resetPage'};
  if(!active&&!recent)return null;
  if(text.length>140||!allowedFollowup(text)||noSend.test(text))return null;
  const body=plain(text);
  if(recent&&!active){
    if(/刚才|上一个|上一份|换成|换个|改成|同名|再来|另一个版/.test(body)&&formats(body).length)
      return {action:'counterpart',text};
    return null;
  }
  // Short descriptions after a list may identify an item without an explicit verb.
  // Only route them when they actually match words from visible file names.
  const table=rows(active.choices,text);
  const focus=table.some(r=>r.hits.length>0)&&
    (/^(?:我想投|我要投|我投|投递|用来投|我想要|我说的是|我要|就要|选|要|换成|换个|改成)/.test(body)||
     /(?:的那份|的那个|那版|那一份|方向的|岗位的|那份|那一版)$/.test(body)||
     table.some(r=>r.hits.includes(body)));
  if(!focus&&!explicitFilter.test(body)&&!delivery.test(body)&&
    !/^(?:刚才|这些|本页|上面|那份|那两个|这几个|剩下|里面|其中|上一条|第[一二两三四五六1-6](?:份|个|条|项)|最大|最小|最新|最早)/.test(body))return null;
  if(!focus&&action?.action==='search'&&!explicitFilter.test(body)&&!rank.test(body)&&!ordinal.test(body)&&
     !/刚才|上面|这些|其中|本页|剩下|那份|那几个/.test(body)&&
     (!formats(body).length||table.every(row=>row.hits.length===0)))return null;
  // A new named search without contextual cues still follows the normal search path.
  if(!explicitFilter.test(body)&&!rank.test(body)&&!ordinal.test(body)&&
    !/刚才|上面|这些|其中|本页|剩下|那份|那几个/.test(body)&&!table.some(r=>r.hits.length))return null;
  return {action:'followup',text,table,focus};
}
function counterpart(text,recent){
  const types=formats(text);
  if(types.length!==1||exclusion.test(text))return [];
  return [...recent.page].filter(([n,f])=>n!==recent.id&&stem(f)===stem(recent.file)&&
    f.dir===recent.file.dir&&types.includes('.'+extOf(f))).map(([n])=>n);
}
// Keep each direction bound to its own format. Never form a Cartesian product.
// A conflict, missing target or unparsed mixed request must not release files.
function pairedTerms(t,words,eligible){
  const parts=t.split(/以及|还有|和|与|跟|、|，|,/);
  if(parts.length!==words.length)return null;
  const used=new Set(),selected=new Set();
  for(const part of parts){
    const names=words.filter(w=>part.includes(w)),types=formats(part);
    if(names.length!==1||used.has(names[0])||(part.match(formatRx)||[]).length!==1)return null;
    used.add(names[0]);
    const hits=eligible.filter(r=>types.includes('.'+r.ext)&&r.hits.some(h=>h.includes(names[0])));
    if(hits.length!==1||selected.has(hits[0]))return null;
    selected.add(hits[0]);
  }
  return eligible.filter(r=>selected.has(r));
}
function evidence(text,table){
  const t=plain(text),types=formats(t);
  const minus=exclusion.test(t);
  const excludingType=/(?:不要|排除|去掉|不含|除了?|剔除)(?:所有的?|全部的?)?\.?(?:pdf|word|docx|pptx?|xlsx|excel|txt|png|zip|jpe?g|webp|md|csv)/i.test(t);
  const eligible=table.filter(r=>!types.length||(types.includes('.'+r.ext)!==excludingType));
  const words=[...new Set(table.flatMap(r=>r.hits))].sort((a,b)=>b.length-a.length);
  const unique=words.filter(w=>!words.some(v=>w!==v&&v.includes(w)));
  let matches=eligible;
  if(unique.length){
    const any=/和|以及|还有|、|或|跟|及|与/.test(t);
    const hit=(r,w)=>r.hits.some(h=>h.includes(w));
    matches=matches.filter(r=>(any?unique.some(w=>hit(r,w)):unique.every(w=>hit(r,w)))!== (minus&&!excludingType));
  }
  const mixed=unique.length>1&&(t.match(formatRx)||[]).length>1;
  if(mixed){
    const paired=!minus&&!rank.test(t)&&!ordinal.test(t)&&pairedTerms(t,unique,eligible);
    if(!paired)return {missing:true};
    matches=paired;
  }
  const pos=ordinal.exec(t);
  if(pos){
    const i=Number(pos[1])||'零一二三四五六'.indexOf(pos[1].replace('两','二'));
    const target=Number(pos[1])?table.find(r=>r.id===i):table[i-1];
    if(!target)return {eligible:[],matches:[],clear:false,minus};
    matches=matches.filter(r=>(r.id===target.id)!==minus);
  }
  if(rank.test(t)&&matches.length){
    const key=/最大|最小/.test(t)?'smallest':'newest';
    const best=(/最大|最早/.test(t)?Math.max:Math.min)(...matches.map(x=>x[key]));
    matches=matches.filter(x=>x[key]===best);
  }
  // An explicit verb plus locally explainable constraints is required to send.
  // Unrecognised or mixed wording can only narrow a list, never release a file.
  let residue=t.replace(/^发(第[一二两三四五六1-6](?:份|个|条|项))给我$/,'$1');
  for(const word of unique)residue=residue.split(word).join('');
  residue=residue.replace(formatRx,'').replace(ordinal,'')
    .replace(/我只想要|这几个里|这几份里|这几份中|这些里面|这些里|帮我|请|麻烦|把|将|只发|仅发|发给我|发送给我|发我|传给我|传我|打包|压缩|本页|这些|上面|当前|其中|这一页|里面|只要|只看|保留|留下|筛选|显示|排除|去掉|不要|剔除|除了|以外|全部|所有|那份|一份|那个|文件|格式|版本|文档|最新|最近修改|最早|最大|最小|以及|还有|和|与|跟|、|的|都|版|吧|[.，,。！!]/gu,'');
  const supported=!!(unique.length||types.length||pos||rank.test(t));
  const ranking=t.match(/最新|最近修改|最早|最大|最小/g)||[];
  const clear=supported&&!residue&&!/或|或者|还是/.test(t)&&ranking.length<=1;
  const named=unique.length>0&&!minus&&!pos&&!rank.test(t);
  // "A and B" does not authorise two revisions of A or two copies of a file.
  const alternatives=named&&/和|以及|还有|与|跟|、|，|,/.test(t);
  const onePerTerm=alternatives&&matches.length===unique.length&&
    unique.every(w=>matches.filter(r=>r.hits.some(h=>h.includes(w))).length===1)&&
    matches.every(r=>unique.filter(w=>r.hits.some(h=>h.includes(w))).length===1);
  const missing=alternatives&&unique.some(w=>!matches.some(r=>r.hits.some(h=>h.includes(w))))||
    !minus&&/和|以及|还有|与|跟|、|，|,/.test(t)&&(t.match(formatRx)||[]).some(kind=>!matches.some(r=>formatExtensions(kind).includes('.'+r.ext)));
  const ambiguous=named&&matches.length>1&&!onePerTerm&&!/所有|全都|全部|都发/.test(t);
  return {eligible,matches,clear,minus,ambiguous,named,missing};
}
async function choose(action,extract){
  const {text,table}=action,local=evidence(text,table);
  if(local.missing)return {numbers:[],missing:true};
  let result;
  try{result=await extract(text,{page:table})}
  catch(e){if(e?.name==='AbortError')throw e;return null}
  const fallback=result===null;
  if(fallback){
    if(!local.clear){
      if(!action.focus||local.minus||!local.named||!local.matches.length)return null;
      const numbers=local.matches.map(r=>r.id);
      return {numbers,send:false,label:'本页可能匹配',focus:true};
    }
    result={ids:local.matches.map(x=>x.id)};
  }
  if(!result||Object.keys(result).join(',')!=='ids'||!Array.isArray(result.ids)||!result.ids.length||
    result.ids.length>table.length||new Set(result.ids).size!==result.ids.length||
    !result.ids.every(n=>Number.isSafeInteger(n)&&local.eligible.some(x=>x.id===n)))return null;
  const numbers=table.filter(r=>result.ids.includes(r.id)).map(r=>r.id);
  const same=local.matches.length===numbers.length&&local.matches.every(r=>numbers.includes(r.id));
  if(local.clear&&!same)return null;
  // A loose description should not let the model silently discard another format.
  if(action.focus&&local.named&&!same&&local.matches.length&&
      numbers.every(n=>local.matches.some(r=>r.id===n)))
    return {numbers:local.matches.map(r=>r.id),send:false,label:'本页可能匹配',focus:true};
  const tie=numbers.length>1&&(/那份|一份|那个|最新|最早|最小|最大/.test(text)||
    (!/所有|全都|都|全部|一起|和|以及|与|跟|、/.test(text)&&new Set(local.matches.map(r=>r.ext)).size>1));
  const send=delivery.test(plain(text))&&!local.ambiguous&&!local.minus&&local.clear&&same&&!tie&&
    !/只看|只显示|看看|筛选|再说|先看|先列|先等|暂时|不要|不需要/.test(text);
  const label=(fallback?'本机筛选':'DSH 筛选')+(local.ambiguous&&numbers.length>1&&new Set(local.matches.map(r=>r.ext)).size===1?' · 有多份匹配，请回编号':'');
  return {numbers,send,zip:/打包|压缩/.test(text),label,focus:!!(local.named&&same&&!local.minus)};
}
module.exports={route,choose,counterpart,localMatches};
