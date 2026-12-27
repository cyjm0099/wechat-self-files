'use strict';
// Page-local refinements. No filesystem, model, destination or attachment transport.
const path=require('node:path');
const {formatExtensions}=require('./interpret.cjs');
const norm=s=>s.normalize('NFC').toLowerCase();
const nameOf=f=>norm(path.basename(f.name,path.extname(f.name)));
const compact=t=>norm(t).replace(/\s+/gu,'');
const suspicious=/草稿|草案|初稿|未定|未完|非最|非正|非定|非终|临时|作废|废弃|样例|模板|范本|副本|预览|旧版|备份|待审|待定|待改|待修|待确认|未确认|未正|未最|未终|修改中|非提交|撤回|[(（]\d+[)）]$|draft|backup|(?:^|[^a-z])(?:bak|old|temp|copy|not|non|pre|unconfirmed|wip)(?:$|[^a-z])|(?:not|non|un|pre)[-_. ]*final/iu;
const finalMark=/最终版|终稿|定稿|(?:^|[^a-z])final(?:$|[^a-z])/i;
function isFinal(name,key='最终版'){
  return !suspicious.test(name)&&(key==='最终版'?finalMark.test(name):name.includes(key));
}
const numeral='零一二三四五六七八九';
function digits(s){
  if(/^\d+$/.test(s))return Number(s);
  if(s==='两')return 2;
  if(s.length===1&&s!=='十')return numeral.indexOf(s);
  if(!/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(s))return NaN;
  const [a,b]=s.split('十');
  return 10*(a?numeral.indexOf(a):1)+(b?numeral.indexOf(b):0);
}
// A version is a complete label, never a date, a copy suffix or the "v1" in "v10".
const versionSource=String.raw`(?:v\d{1,5}(?:\.\d{1,5}){0,3}|第(?:\d{1,5}|[一二两三四五六七八九十]{1,3})版)`;
function parts(label){
  const a=label.startsWith('v')?label.slice(1).split('.').map(Number):[digits(label.slice(1,-1))];
  return a.every(Number.isSafeInteger)?a:null;
}
function revision(f){
  const stem=nameOf(f);
  const found=[...stem.matchAll(new RegExp('(?<![a-z0-9])'+versionSource+'(?![a-z0-9]|[.]\\d)','gu'))];
  if(found.length!==1||suspicious.test(stem))return null;
  const m=found[0],v=parts(m[0]);
  if(!v)return null;
  const rest=stem.slice(m.index+m[0].length);
  if(/^(?:[._ -]*(?:beta|alpha|rc|测试|预览|修订|草稿|候选)|[.]\d)/i.test(rest))return null;
  const family=(stem.slice(0,m.index)+rest).replace(/[（(]\s*[）)]/gu,'').replace(/^[ _·.－—-]+|[ _·.－—-]+$/gu,'');
  return {v,family};
}
function compare(a,b){
  for(let i=0;i<Math.max(a.length,b.length);i++){
    const diff=(a[i]||0)-(b[i]||0);
    if(diff)return diff;
  }
  return 0;
}
const aliases=new Map([['desktop','桌面'],['downloads','下载'],['documents','文档']]);
const alias=d=>aliases.get(norm(d))||d;
function source(f){
  const dir=f.dir||path.dirname(f.file),root=path.parse(dir).root;
  const drive=/^[a-z]:/i.test(root)?root[0].toUpperCase()+'盘':'';
  const dirs=dir.slice(root.length).split(/[\\/]/).filter(Boolean);
  return {drive,dirs};
}
function limit(t,width=25){
  const a=Array.from(t);
  return a.length<=width?t:a.slice(0,Math.floor(width/2)).join('')+'…'+a.slice(-Math.floor(width/2)).join('');
}
// Display only the distinguishing suffix of duplicate paths, never the full home path.
function origin(f,items){
  const group=items.filter(x=>norm(x.name)===norm(f.name));
  if(group.length<=1)return '';
  const {drive,dirs}=source(f);
  const peers=group.filter(x=>x!==f).map(source);
  for(let depth=1;depth<=Math.min(dirs.length,3);depth++){
    const suffix=limit(dirs.slice(-depth).join('/'));
    if(!peers.some(x=>norm(limit(x.dirs.slice(-depth).join('/')))===norm(suffix)))return suffix;
  }
  const tail=dirs.length?limit(dirs.at(-1),16):'根目录';
  if(drive&&!peers.some(x=>x.drive===drive&&norm(limit(x.dirs.at(-1)||'根目录',16))===norm(tail)))
    return drive+' · '+tail;
  return tail+' · 见详情';
}
const fmt='(?:pdf|word|docx|excel|xlsx|pptx?|txt|md|csv|zip|png|jpe?g|webp)';
const prefix=/^(?:请|麻烦)?(?:帮我)?(?:再|接着|然后)?(我说的是|我指的是|只看|看看|看一下|只显示|只保留|保留|筛选|只留|只要|只发|发给我|发我|把|将|给我|我要|我想要|就要|要|选)?(?:(?:当前页|本页|这页|上面|这里|其中|剩下)(?:里面|中|里)?的?)?/u;
const tail=/(发给我|发送给我|传给我|发我|传我|给我)(?:一下|吧)?$/u;
const end=/^(?:的)?(?:那一份|那份|那一个|那个|这一份|这份|这个|文件|文档|那一版|那版|一份)?$/;
const fmtOnly=new RegExp('^\\.?('+fmt+')(?:格式|文件|文档|版本|版)?的?(?:文件|文档)?$');
const versionKey=new RegExp('^('+versionSource+')(?:版本|版)?(.*)$');
const lastEdit=/^(最后修改过?|最近修改过?|最后改过?|最后更新|修改时间最新|最新修改过?|最近更新|时间最新|修改时间最晚|最新)(.*)$/;
const high=/^(版本号最高|最高版本号?|最高版|版本最高|版本号最大|版本号最新|最新版本|最新版)(.*)$/;
const byPlace=/^([a-z]盘|桌面文件夹|下载文件夹|文档文件夹|桌面|下载|文档(?=里|目录|文件夹)|[\p{L}\d_·.-]{1,36}?(?:目录|文件夹))(?:里(?:面)?|中|下|上)?的?(.*)$/u;
const inFolder=/^([\p{L}\d_·.-]{1,36}?)里面?的(.*)$/u;
const numbered=/^(?:对比|比较|看看|查看)?(?:一下)?(?:第)?([1-9]\d{0,6})号?(?:和|跟|与|、|,|，)(?:第)?([1-9]\d{0,6})号?(?:这两份|这两个|两份|两个)?(?:有什么区别|有啥区别|的区别|哪个更新|哪份更新|哪个新|哪份新|有什么不同|哪里不一样|对比一下)?$/;
const hint=message=>({action:'selectionHint',message});
const pick=(rows,send,label)=>({action:'selection',numbers:rows.map(([id])=>id),send,label});
const ids=rows=>rows.map(([id])=>id).join('、');
function rank(entries){
  const latest=Math.max(...entries.map(([,f])=>f.time));
  const updated=entries.filter(([,f])=>f.time===latest);
  const tagged=entries.map(([id,f])=>({id,tag:revision(f)})).filter(x=>x.tag);
  const families=new Set(tagged.map(x=>x.tag.family));
  if(!tagged.length||families.size!==1||!tagged[0].tag.family)return {updated,highest:[],numbered:tagged.length};
  const best=tagged.map(x=>x.tag.v).reduce((a,b)=>compare(a,b)>0?a:b);
  const top=new Set(tagged.filter(x=>compare(x.tag.v,best)===0).map(x=>x.id));
  return {updated,highest:entries.filter(([n])=>top.has(n)),numbered:tagged.length};
}
function explain(entries){
  const {updated,highest,numbered}=rank(entries);
  return '修改时间最新为 '+ids(updated)+' 号。'+(highest.length?'可比的最高版号为 '+ids(highest)+' 号。':
    numbered?'不同材料的版本号不作统一排名。':'未识别出可比较的版号。');
}
function info(t,entries){
  const q=t.replace(/^(?:请问|请|麻烦)?(?:帮我|我想)?(?:看一下|看看)?(?:这些|这几份文件|这几份|这几版|这两个|这两份|这里|本页|上面|它们)?(?:中|里|的)?/u,'');
  const pair=numbered.exec(t);
  if(pair&&/对比|比较|区别|不同|不一样|哪个新|哪份新|更新/.test(t)){
    const wanted=[Number(pair[1]),Number(pair[2])],selected=entries.filter(([n])=>wanted.includes(n));
    return selected.length===2?{action:'compare',numbers:wanted}:hint('请使用本页两个不同的编号，例如「对比 1 和 2」。');
  }
  if(/^(?:对比一下|对比|比较一下|有什么区别|有啥区别|有什么不同|哪里不一样|怎么区分|区别在哪|哪一?[个份版](?:更?新|是?最新的?|版本号?最高|修改时间最新|是?最后修改的|是?最新版的?|是?最终版的?)|(?:最新的|修改时间最新的|最后修改的|版本号最高的|最终版)是哪一?[个份版])$/.test(q))
    return {action:'compare',final:/最终版/.test(q)};
  return null;
}

// A recognised condition consumes the whole sentence. Never pass a partially
// parsed version/location request to the permissive filename matcher.
function refine(text,active){
  if(!active||text.length>140||/^(?:查找|搜索|全局|DSH\s|发送 |打包|压缩|(?:请|麻烦)?(?:帮我)?(?:找|搜|寻找))/i.test(text))return null;
  const raw=compact(text).replace(/[。！!]$/,'');
  if(/^(?:撤销(?:上一步|上次筛选|筛选)|退回上一步|退一步|回到上一步|上一步|返回上一步|撤回上一步)$/.test(raw))
    return {action:'undoFilter'};
  const entries=[...active.choices];
  const question=info(raw.replace(/[？?]$/,''),entries);
  if(question)return question;
  if(/^(?:好(?:的)?[,，]?)?(?:就|那就)?(?:把|将)?(?:这(?:一)?份|这个|这一个|它|那一份|那份|那个|这版|这一版)(?:发给我|发送给我|发我|传给我|传我)(?:吧|一下)?$/.test(raw)||
     /^(?:就|那就)?(?:发给我|发我|传我)(?:吧|一下)?$/.test(raw)){
    return entries.length===1?pick(entries,true):hint('当前有 '+entries.length+' 份。请回一个编号，或先继续筛选。');
  }
  if(/(?:转发|发给(?!我)|传给(?!我)|给(?!我)|发到|发至|别人|群里|群聊|不要发|别发|不发|暂不|先别|取消|撤回|[?？]|吗$)/.test(raw))return null;
  const pre=prefix.exec(raw),op=pre[1]||'';
  const body=raw.slice(pre[0].length),verb=tail.exec(body);
  let core=verb?body.slice(0,verb.index):body;
  const request=!!(verb||/发|给我/.test(op))&&!/看|筛选|显示|保留|留/.test(op);
  const types=fmtOnly.exec(core);
  if(types&&/看|筛选|显示|保留|留|只要/.test(op)){
    const keep=formatExtensions(types[1]);
    const rows=entries.filter(([,f])=>keep.includes(path.extname(f.name).toLowerCase()));
    return rows.length?pick(rows,false,'本机筛选 · '+types[1].toUpperCase()):hint('本页没有这种格式，当前列表不变。');
  }
  const byName=byPlace.exec(core)||inFolder.exec(core);
  let rows=entries,desc=[],label=null,loc=false;
  if(byName){
    const place=byName[1],key=place.replace(/目录$|文件夹$/,'');
    if(!key||/不要|不用|别|取消|排除|不要发|不发|不想|不需要|不是|除了|去掉|忽略|别的|其他|还是|或者/.test(key))return hint('当前列表不变。请直接指定要保留的目录或回编号。');
    const drive=/^[a-z]盘$/.test(key);
    rows=rows.filter(([,f])=>{
      const src=source(f);
      return drive?norm(src.drive)===key:src.dirs.some(p=>[norm(alias(p)),norm(p)].includes(key));
    });
    loc=true;
    core=byName[2];
    desc.push(drive?key.toUpperCase():limit(key,16));
  }
  core=core.replace(/^(?:那一?份|那个)(?=最终版|定稿|正式版|终稿|最新|第|v\d)/u,'');
  const marked=/^(最终版|正式版|定稿版?|终稿|final)(.*)$/.exec(core);
  const rawV=versionKey.exec(core),top=high.exec(core),edit=lastEdit.exec(core);
  if(rawV){
    const v=parts(rawV[1]);
    rows=rows.filter(([,f])=>{
      const tag=revision(f);
      return v&&tag&&v.length===tag.v.length&&compare(v,tag.v)===0;
    });
    core=rawV[2];label='explicit';desc.push(rawV[1]);
  }else if(marked){
    rows=rows.filter(([,f])=>isFinal(nameOf(f),marked[1]==='final'?'最终版':marked[1]));
    core=marked[2].replace(/^[,，]?不要(?:草稿版?|初稿)$/,'');label='explicit';desc.push(marked[1]);
  }else if(top||edit){
    const [_,word,suffix]=top||edit;
    label=['最新版','最新版本','最新'].includes(word)?'latest':top?'max':'edited';
    core=suffix;desc.push(word);
  }
  if(!loc&&!label){
    const named=/^([\p{L}\d_·-]{2,28}?)(?:的)?(最终版|定稿版?|正式版|终稿)(?:的)?(pdf|word|docx)?$/u.exec(core);
    if(named){
      const types=named[3]?formatExtensions(named[3]):null;
      const found=entries.filter(([,f])=>isFinal(nameOf(f),named[2])&&nameOf(f).includes(named[1])&&
          (!types||types.includes(path.extname(f.name).toLowerCase())));
      return found.length?pick(found,false,'本页定稿候选，请核对编号'):{action:'refineMiss'};
    }
    if(!op&&!verb&&!/版本号|第[零一二两三四五六七八九十\d]+版|最新版本|最新版/.test(core))return null;
    if(!/版本号|第[零一二两三四五六七八九十\d]+版|(?:^|[^a-z0-9])v\d|最终版|正式版|定稿|终稿|final|最新|[a-z]盘的|文件夹里|目录里/.test(core))return null;
    return hint('请用本页编号，或单独回复「只看 V2」「只看桌面的」「版本号最高的」。当前列表不变。');
  }
  // Keep singular "最新的一份" on the same disambiguation path as "最新版".
  const amount=/^的?(?:那|这)?([一二两三四五六七八九十]|\d+)(?:份|个|项|张)/.exec(core);
  if(amount&&label&&label!=='explicit'){
    if(digits(amount[1])===1)core=core.slice(amount[0].length);
    else if(!loc&&/^(最新|最早|最近修改|最后修改)$/.test((edit||top)[1])&&
        /^(?:的)?(?:pdf|word|docx|excel|xlsx|pptx?|可编辑|能编辑|能修改|能改|可以编辑|可以修改|可以改)?(?:格式|版本|版|文件|文档|的)?(?:也|都|也都)?$/.test(core.slice(amount[0].length)))
      return null;
    else return hint('请先按格式或版本筛选，再按编号多选。未发送。');
  }
  core=core.replace(/^的/,'');
  const type=new RegExp('^(?:那份|那一份|那个)?\\.?('+fmt+')(?:格式|版本|版)?(.*)$').exec(core);
  if(type){
    desc.push(type[1].toUpperCase());
    const allowed=formatExtensions(type[1]);
    rows=rows.filter(([,f])=>allowed.includes(path.extname(f.name).toLowerCase()));
    core=type[2];
  }
  if(!end.test(core)){
    if(!loc&&label==='latest'&&/^[\p{L}\d_-]{2,36}$/u.test(core)&&rows.length&&
        rows.every(([,f])=>compact(nameOf(f)).includes(core)))
      return {action:'compare',numbers:rows.map(([id])=>id),clarify:true};
    if(!loc&&!rawV&&!top&&!marked&&!(op||verb))return null;
    return hint('这几个条件没能完整匹配。请分开筛选，或直接回本页编号。未发送。');
  }
  if(!rows.length)return {action:'refineMiss'};
  if(label&&label!=='explicit'){
    const {highest,updated,numbered}=rank(rows);
    if(label==='max'&&!highest.length)
      return hint('本页没有可统一比较的版号。请先限定同一份材料，或直接按编号选择。');
    if(label==='latest'){
      const ambiguous=numbered&&(!highest.length||highest.length!==1||updated.length!==1||
        updated[0][0]!==highest[0][0]||numbered!==rows.length);
      if(ambiguous||!numbered&&rows.some(([,f])=>suspicious.test(nameOf(f))))
        return {action:'compare',numbers:rows.map(([id])=>id),clarify:true};
    }
    rows=label==='max'?highest:updated;
    desc=[label==='max'?'按文件名版号':'按修改时间'];
  }
  const reason=rows.length>1?' · 有多份，请回编号':'';
  return pick(rows,request&&rows.length===1&&!/不要|排除|别发|不需要/.test(raw),desc.join(' · ')+reason);
}
function comparison(action,choices,date,size){
  const rows=[...choices].filter(([n])=>!action.numbers||action.numbers.includes(n));
  if(!rows.length||action.numbers&&rows.length!==action.numbers.length)
    return '当前列表没有对应的编号，请重新查看列表。';
  const items=rows.map(([,f])=>f);
  const final=rows.filter(([,f])=>isFinal(nameOf(f)));
  const summary=action.final?(final.length?'文件名标有定稿或最终版的有 '+ids(final)+' 号。':'文件名没有明确的定稿标记。'):explain(rows);
  let out=(action.clarify?'“最新”有歧义，未发送。\n':'')+summary;
  for(const [n,f] of rows){
    const from=origin(f,items)||limit(path.basename(f.dir)||path.parse(f.file).root,16);
    out+='\n'+n+'. '+limit(f.name,39)+' ['+from+']\n'+date(f.time)+' · '+size(f.size);
  }
  return out+'\n按北京时间列出，只比文件信息，未读正文。回编号取件。';
}
module.exports={refine,comparison,origin,isFinal,suspicious,revision};
