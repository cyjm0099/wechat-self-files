'use strict';
const {allowedDialog}=require('./dsh-wechat/intent.cjs');
const {filters,formatExtensions}=require('./interpret.cjs');
const compact=s=>s.trim().replace(/\s+/gu,'').replace(/[！？!？?。]+$/u,'');
const wantsList=/缺什么|缺哪些|缺哪几|缺了|还缺|齐不齐|齐了吗|齐全|核对|对照|备齐|准备齐|材料清单|清单核查/;
const machine=/(电脑|机器|主机|系统).{0,15}(运行时间|启动|开机|在线|开着|多久|多长时间|在运行)/;
const totals=/(本页|这[些几批]|上面|当前|刚才|列表|其中).*(多大|几份|多少|大小|体积|空间|几项|数量)/;
const inquiry=/修改过哪些|更新了哪些|帮我看|帮我查|帮我瞧|帮我确认|能帮我|能否帮|可以帮我|能不能帮|帮忙看看|想知道|查一下|查一查|看看|有没有|有哪些|有什么|哪几|改了什么|改了哪些|动过哪些|找得到|能找到|有没|在不在/;
const fileTopic=/文件|材料|文档|报告|简历|项目|表格|清单|方案|设计|论文|合同|协议|任务书|附件|[a-z]盘|[.](?:pdf|docx|xlsx)|修改过|改了哪些|改过的|最后修改/i;
const keyOK=(word,text)=>typeof word==='string'&&/^[\p{L}\p{N}][\p{L}\p{N}_·-]{1,31}$/u.test(word)&&
  text.toLowerCase().includes(word.toLowerCase())&&allowedDialog(word)&&!formatExtensions(word)&&
  !/^(?:这些|哪些|几个|电脑|文件|文档|材料|清单|近期|最近|上周|本周|这周|今天|昨天|前天|这几天|修改|改了|修改过|帮我|查找|看看|明天|有没有|什么|一下|全部|所有|[a-z]盘|近.{1,3}天)$/iu.test(word);
function parts(s){
  const list=s.replace(/^(?:清单|核对|对照|我要交|需要交|我要提交|需要|包括|分别是|有)[ ，,]*/u,'').split(/[,，、]|以及|还有|和|与/u).map(t=>t.trim());
  if(!list.length||list.length>5||new Set(list.map(v=>v.toLowerCase())).size!==list.length||
     !list.every(v=>keyOK(v,s)))return null;
  return list;
}
// A new question supersedes old picks. Only a pending prompt permits a bare answer.
function route(text,state){
  const t=compact(text);
  if(state&&t==='取消')return {action:'cancel'};
  if(state?.need==='review'){
    if(/^(?:列出|看看|查看|显示)(?:找到的|匹配的|所有候选|候选文件)$/.test(t))
      return {action:'dialog',step:'review'};
    const m=/^(?:列出|看看|查看|显示)(.+)$/.exec(t);
    if(m&&state.terms.includes(m[1]))return {action:'dialog',step:'review',term:m[1]};
  }
  if(!allowedDialog(text)||/^(?:查找 |搜索 |全局|发送 |打包|压缩|DSH (?!问 ))/iu.test(text))return null;
  const forced=/^DSH 问 (.+)$/i.exec(text);
  const description=(forced?.[1]||text).trim();
  const list=/^(?:核对清单|核对材料|材料清单|核对|对照) +(.+)$/u.exec(text);
  if(list)return {action:'dialog',step:'list',value:list[1]};
  const subject=compact(description);
  const topic=wantsList.test(subject)&&(fileTopic.test(subject)||forced)?'list':machine.test(subject)?'uptime':totals.test(subject)?'visibleFiles':
    (inquiry.test(subject)&&fileTopic.test(subject))?'keyword':forced?'help':null;
  if(topic)return {action:'dialog',step:'ask',topic,description};
  if(state&&state.need!=='review'&&!/^(?:取件|详情|清单$|确认|上一页|下一页|只看|DSH|发|把|将|搜索|查找|找一下|查一下|取消)|^\d+$|发我|收到|谢谢|你好|不用|算了|[?？]/u.test(text))
    return {action:'dialog',step:'answer',value:t};
  return null;
}
function bounds(text,time,dates){
  // "最近" means seven calendar days unless the owner specifies a period.
  let t=text.replace(/最近(?!(?:[一二两三四五六七八九十\d]+天|几天|一周))/gu,'近7天').replace(/最近(?=[一二两三四五六七八九十\d]+天)/gu,'近');
  return filters(t,time,dates);
}
function localKeyword(text){
  const core=compact(text).replace(/^(?:我说的是|我指的是|是那份|就是|是)(?=.{2,})/u,'').replace(/^(?:麻烦|请)?(?:你)?(?:能不能|可以|能否|能)?(?:帮我|帮忙)?(?:看一下|看看|查一下|查一查|确认一下|瞧瞧|找一下|找找|看下)?/u,'')
    .replace(/(?:有没有|有什么|有哪些|有哪几份|哪些|哪几个|哪几份|什么|电脑上的?|[a-z]盘里?的?|最近几天|最近一周|近一周|最近[一二两三四五六七八九十\d]+天|最近|这几天|前几天|上周|本周|这周|今天|昨天|前天|近[一二两三四五六七八九十\d]+天|修改过|改动过|动过|改过|修改了?|更新了?|改了|有关的|相关的?|那份|格式|pdf|docx|word|xlsx|excel|pptx?)/gi,'')
    .replace(/(?:的|文件|文档|吗|呢|，|,|。)+$/u,'').replace(/^的+/u,'');
  return keyOK(core,text)?[core]:null;
}
const clarify=(need,scope)=>({kind:'clarify',need,scope});
const unavailable={kind:'unavailable'};
function query(terms,scope,checklist=false){
  return {kind:checklist?'checklist':'lookup',terms,scope,query:{drive:scope.drive,from:scope.from,to:scope.to,
    extensions:scope.extensions,terms,exact:'',...(checklist?{mode:'checklist'}:{})}};
}
function cleanAnswer(raw,need,old,time,dates){
  const scope=bounds(raw,time,dates);
  if(!scope)return unavailable;
  for(const field of ['drive','when']){
    if(scope[field]&&old[field]&&scope[field]!==old[field])return unavailable;
  }
  if(scope.extensions.length&&old.extensions.length&&scope.extensions.join()!==old.extensions.join())return unavailable;
  const merged={...old,drive:scope.drive||old.drive,extensions:scope.extensions.length?scope.extensions:old.extensions};
  if(scope.when)Object.assign(merged,{from:scope.from,to:scope.to,when:scope.when});
  if(need==='list'){
    const terms=parts(raw);
    return terms?query(terms,merged,true):unavailable;
  }
  const terms=localKeyword(raw);
  return terms?query(terms,merged):unavailable;
}
async function plan(action,state,now,dates,extract){
  const {topic,description:text}=action;
  if(action.step==='list')return cleanAnswer(action.value,'list',bounds('',now,dates),now,dates);
  if(action.step==='answer')return cleanAnswer(action.value,state.need,state.scope,now,dates);
  const scope=bounds(text,now,dates);
  if(!scope)return unavailable;
  let hint;
  try{hint=await extract(text,{dialog:true})}
  catch(e){if(e?.name==='AbortError')throw e;return unavailable}
  if(hint===null){
    if(topic==='list')return clarify(topic,scope);
    if(topic==='keyword'){
      const terms=localKeyword(text);
      return terms?query(terms,scope):clarify(topic,scope);
    }
    hint={tool:topic};
  }
  if(!hint||typeof hint!=='object'||Array.isArray(hint))return unavailable;
  const keys=Object.keys(hint).sort().join(',');
  if(keys==='tool'&&hint.tool==='help')return {kind:'read',call:{action:'readTool',tool:'help'}};
  if(keys==='tool'&&hint.tool===topic){
    if(topic==='uptime')return {kind:'read',call:{action:'readTool',tool:'uptime'}};
    const type=(text.match(/(?<![a-z])(?:pdf|word|docx|pptx?|xlsx|excel|txt|png|jpe?g|webp|csv|md|zip)(?![a-z])/i)||[''])[0].toLowerCase();
    if(topic==='visibleFiles')return {kind:'read',call:{action:'readTool',tool:'visibleFiles',type}};
  }
  if(keys==='need,tool'&&hint.tool==='clarify'&&hint.need===topic&&['keyword','list'].includes(topic))return clarify(topic,scope);
  if(keys!=='terms,tool'||!Array.isArray(hint.terms))return unavailable;
  const list=topic==='list'&&hint.tool==='checklist';
  if(!list&&!(topic==='keyword'&&hint.tool==='lookup'))return unavailable;
  const terms=hint.terms;
  if(!terms.length||terms.length>(list?5:4)||!terms.every(v=>keyOK(v,text))||
     new Set(terms.map(v=>v.toLowerCase())).size!==terms.length)return unavailable;
  // Always reconstruct locally. There is no action, path, exact name or recipient from the model.
  return query(terms,scope,list);
}
function scopeName(s){
  return [s.drive&&s.drive+'盘',s.when&&s.when+'修改',s.extensions.join('/')].filter(Boolean).join(' · ');
}
function question(p){
  const label=scopeName(p.scope);
  return (label?'保留条件 · '+label+'\n':'')+(p.need==='list'?
    '你要交哪些材料？请回 1 到 5 个文件名关键词，例如「开题报告、任务书、三方协议」。我会按文件名核对。':
    '想查哪类文件？回一个文件名关键词，例如「开题报告」。')+'\n3 分钟内回复，或回「取消」。只查找，不发附件。';
}
function report(p,result){
  const found=[],absent=[];
  for(const term of p.terms){
    const count=result.items.filter(f=>f.name.toLowerCase().includes(term.toLowerCase())).length;
    if(count)found.push(term+'（'+count+'）');else absent.push(term);
  }
  return ['材料核对 · 仅按文件名'+(scopeName(p.scope)?' · '+scopeName(p.scope):''),
    found.length&&'匹配到 '+found.join('、'),absent.length&&'未找到匹配 '+absent.join('、'),
    (result.partial||result.indexed||result.items.length<result.total)&&'只核对了部分结果，未匹配项可能在范围外或未列出。',
    '未检查正文或提交要求。',found.length?'回「查看找到的」或「看看'+found[0].split('（')[0]+'」列出候选。':'可缩短关键词再查。'].filter(Boolean).join('\n');
}
module.exports={route,plan,question,report,scopeName};
