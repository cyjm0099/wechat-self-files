'use strict';
const path=require('node:path');
const {check}=require('./channel.cjs');
const {eligible}=require('./workspace.cjs');
const drive=require('./drive.cjs');
const {classify}=require('./dsh-wechat/intent.cjs');
const {interpret}=require('./interpret.cjs');
const {snapshot}=require('./local.cjs');
const batch=require('./batch.cjs');
const follow=require('./followup.cjs');
const choice=require('./selection.cjs');
const refine=require('./refine.cjs');
const tools=require('./read-tools.cjs');
const dialogue=require('./dialogue.cjs');
const scopeLabel=()=>require('./scope.cjs').label();
const DAY=86400000,MAX=8640000000000000;
function dateFilter(input,now){
  const d=new Date(now+8*3600000);
  const today=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())-8*3600000;
  if(input==='今天')return [today,today+DAY];
  if(input==='昨天')return [today-DAY,today];
  if(input==='前天')return [today-2*DAY,today-DAY];
  if(/^近/.test(input))return [today-(Number(input.slice(1,-1))-1)*DAY,today+DAY];
  const start=Date.parse(input+'T00:00:00+08:00');
  if(!Number.isFinite(start)||new Date(start+8*3600000).toISOString().slice(0,10)!==input)return null;
  return [start,start+DAY];
}
// Conversational requests only produce a candidate list. Keep the explicit
// file commands separate so their file names are never rewritten.
function spokenTerms(text){
  const body=text.trim().replace(/[。！？!?]$/u,'').trim()
    .replace(/^(?:请|麻烦)?(?:帮我|给我)?\s*/u,'');
  if(/转发|别发|不要发|不用发|请勿发/u.test(body))return null;
  const ask=/^(?:把|将)(.+?)(?:发送给我|发给我|发我|传给我|传我)(?:一份|一下)?(?:吧|下)?$/u.exec(body);
  const find=/^(?:查找一下|搜索一下|找一下|找找|查找|搜索|找)(.+)$/u.exec(body);
  const give=/^(?:发送给我|发给我|发我|传给我)(.+)$/u.exec(body);
  const match=ask||find||give;
  if(!match)return null;
  let arg=match[1].trim();
  if(give)arg=arg.replace(/^(?:一份|一下)\s*/u,'');
  arg=arg.replace(/^(?:我(?:的)?电脑|电脑)[里中上]的?\s*|^我的\s*/u,'');
  if(!arg||/^(?:别|不用|不要|取消)|(?:发给|转发|传给|不要发|别发|发到|发至|发送到)|[，,。；;！？!?]/u.test(arg))return null;
  return arg;
}
function parse(text,now=Date.now()){
  if(text==='取件状态'||text==='取件帮助')return {action:'info',help:text==='取件帮助'};
  if(text==='上一页')return {action:'back'};
  if(/^DSH\s*自检$/i.test(text))return {action:'diagnose'};
  const detail=/^详情(?:\s*([1-9]\d{0,6}))?$/.exec(text);
  if(detail)return {action:'details',number:detail[1]?Number(detail[1]):null};
  if(text==='取消'||text==='下一页')return {action:text==='取消'?'cancel':'more'};
  const selection=/^(?:选择 |取 )?([1-9]\d{0,6})$/.exec(text);
  if(selection)return {action:'pick',number:+selection[1]};
  const bundle=batch.parse(text);
  if(bundle)return bundle;
  const direct=/^(全局发送|全局查找|全局搜索|查找|搜索) (.+)$/.exec(text);
  const detailed=!direct&&classify(text);
  if(detailed)return detailed.action==='ignore'?null:detailed;
  let arg=direct?direct[2].trim():spokenTerms(text);
  if(!arg)return null;
  let from=0,to=MAX,letter='';
  for(let i=0;i<2;i++){
    const disk=/^([a-zA-Z])盘(?:的|\s+)(.*)$/u.exec(arg);
    if(disk&&!letter){letter=disk[1].toUpperCase();arg=disk[2].trim();continue}
    const date=/^(今天|昨天|前天|近(?:[1-9]|[1-9]\d)天|\d{4}-\d{2}-\d{2})(?:修改的|生成的|的|\s+)(.*)$/u.exec(arg);
    if(date&&!from){
      const interval=dateFilter(date[1],now);if(!interval)return null;
      [from,to]=interval;arg=date[2].trim();continue;
    }
    break;
  }
  if(!arg||arg.length>120||!/[0-9\p{L}]/u.test(arg)||/[\\/:*?"<>|~\p{Cc}\p{Cf}]/u.test(arg)||arg.includes('..'))return null;
  const exact=direct?.[1]==='全局发送';
  if(exact&&!eligible(arg))return {action:'format'};
  return {action:'search',query:{drive:letter,from,to,terms:exact?[]:arg.split(/\s+/),exact:exact?arg:''}};
}
function size(n){return n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(1)+' MB'}
function date(t){return new Date(t+28800000).toISOString().slice(0,16).replace('T',' ')}
function createSearch(engine=drive,clock=Date.now,extract=async()=>null,progress=()=>{}){
  let pending=null,recent=null,conversation=null,serial=0,timer;
  function clear(){clearTimeout(timer);pending=null;recent=null;conversation=null}
  function waiting(s){
    return conversation&&conversation.pin===s.pin&&clock()<conversation.expires?conversation:null;
  }
  function waitFor(state){
    clear();conversation=state;
    timer=setTimeout(clear,Math.max(1,state.expires-clock()));timer.unref();
  }
  function arm(state){
    clear();pending=state;
    timer=setTimeout(clear,Math.max(1,state.expires-clock()));timer.unref();
  }
  function remember(state,ids){
    // Called only after acknowledged file submissions. Old numbers stay invalid.
    if(clock()>=state.expires)return;
    clear();
    const id=ids.length===1?ids[0]:null;
    recent={peers:state.formatQuestion&&state.groups?state.groups:state.choices,page:state.fullPage||state.choices,file:state.choices.get(id),id,pin:state.pin,opened:clock(),expires:state.expires,
      remaining:new Map([...state.choices].filter(([n])=>!ids.includes(n)))};
    timer=setTimeout(clear,Math.max(1,state.expires-clock()));timer.unref();
  }
  function canRecall(s){return recent&&recent.pin===s.pin&&clock()<recent.expires}
  function valid(s){return !!pending&&clock()<pending.expires&&s.pin===pending.pin}
  function route(text,s){
    const active=valid(s)&&pending.choices&&!pending.folders?pending:null;
    const read=tools.parseQuestion(text,!!active?.summaryAt);
    if(read)return read;
    const specific=refine.refine(text,active);
    if(specific)return specific;
    const dialog=dialogue.route(text,waiting(s));
    if(dialog)return dialog;
    if(waiting(s)&&/^(?:发送 |全局发送 |DSH 发送 )/.test(text))return {action:'dialogBlocked'};
    if(waiting(s)&&/^(?:详情|下一页|上一页|确认|清单|都发我|全部发我|发我|[0-9])/.test(text))return null;
    const action=parse(text,clock());
    if(active||canRecall(s)){
      if(!active&&action?.action==='cancel')return action;
      const intent=action?.action==='multiple'?null:choice.resolve(text,active,canRecall(s));
      if(intent)return intent;
      const extra=follow.route(text,action,active,canRecall(s));
      if(extra?.action==='counterpart'&&!recent?.file)return null;
      if(extra)return extra;
    }
    if(!action)return null;
    if(action.action==='multiple'&&!action.all&&!valid(s))return null;
    if(['cancel','more','back','pick'].includes(action.action)&&!valid(s))return null;
    return action;
  }
  function detailLine(n,f){
    return '\n\n'+n+'. '+f.file+'\n'+(f.folder?'目录':size(f.size))+' · '+date(f.time);
  }
  function shortName(f,state){
    let name=f.name;
    if(state.prefix&&name.startsWith(state.prefix)){
      name=name.slice(state.prefix.length).replace(/\.docx$/i,' · Word').replace(/\.pdf$/i,' · PDF');
    }
    // Keep both ends so versions and extensions remain visible.
    const chars=Array.from(name);
    if(chars.length>36)name=chars.slice(0,19).join('')+'…'+chars.slice(-15).join('');
    const source=refine.origin(f,state.items);
    if(source)name+=' ['+source+'] · '+date(f.time);
    return name;
  }
  async function page(state,reply){
    const start=state.offset,choices=new Map();
    state.history=state.history||[];
    state.start=start;
    let text=state.label||'本机搜索';
    if(state.prefix)text+=' · '+state.prefix.slice(0,-1);
    if(state.indexed)text+='（索引结果）';
    else if(state.partial)text+='（部分位置未查到）';
    let detailLength=0;
    while(state.offset<state.items.length&&choices.size<6){
      const f=state.items[state.offset];
      const line='\n'+(serial+1)+'. '+(f.folder?f.file:shortName(f,state)+' · '+size(f.size));
      const length=detailLine(serial+1,f).length;
      if(text.length+line.length>1400||detailLength+length>1470)break;
      detailLength+=length;
      choices.set(++serial,f);state.offset++;text+=line;
    }
    check(state.offset>start,'LIST_TOO_LONG');
    text+=state.folders?'\n\n回编号预览清单，不会立即发送。':'\n\n3 分钟内回编号取件 · 详情';
    if(!state.folders&&choices.size>1)text+='\n多选或「都发我」直接发本页所选';
    if(state.history?.length)text+=' · 上一页';
    if(state.offset<state.items.length)text+=' · 下一页';
    text+=' · 取消';
    if(state.offset===state.items.length&&state.total>state.items.length)text+='\n仅显示部分结果，可缩小范围。';
    state.formatQuestion=!state.folders&&choice.pair(choices);
    state.groups=null;state.summaryAt=null;
    if(state.formatQuestion)text+='\n这份材料要 PDF 还是 Word？回格式直接取件。';
    if(!state.folders&&[...choices.values()].some(f=>refine.origin(f,state.items)))
      text+='\n同名文件可问「有什么区别」，时间为北京时间。';
    state.choices=state.fullPage=choices;state.opened=clock();state.filters=[];
    await reply(text);
    state.expires=clock()+180000;arm(state);
    return {phase:'LISTED'};
  }
  function historyFor(state,choices,mode='push'){
    // A filter changes the visible view, never the files or the original deadline.
    let filters=state.filters||[];
    if(mode==='reset')filters=[];
    if(mode==='undo')filters=filters.slice(0,-1);
    if(mode==='push'&&state.choices&&[...state.choices.keys()].join()!==[...choices.keys()].join())
      filters=[...filters.slice(-5),{choices:state.choices,groups:state.groups}];
    return filters;
  }
  async function showSubset(state,choices,label,reply,groups=null,mode='push'){
    const remaining=Math.ceil((state.expires-clock())/1000);
    if(remaining<=0)return {phase:'SELECTION_EXPIRED'};
    let text=label+' · '+choices.size+' 份';
    for(const [n,f] of choices)text+='\n'+n+'. '+shortName(f,state)+' · '+size(f.size);
    const formatQuestion=choice.pair(choices),filters=historyFor(state,choices,mode);
    text+=formatQuestion?'\n\n要 PDF 还是 Word？回格式或「能编辑的那个」直接取件。':'\n\n回列表编号取件 · 详情';
    if(choices.size>1)text+=' · 都发我';
    if(filters.length)text+=' · 上一步';
    if(state.fullPage.size>choices.size)text+=' · 恢复本页';
    if(state.history?.length)text+=' · 上一页';
    if(state.offset<state.items.length)text+=' · 下一页';
    text+=' · 取消\n原列表还剩约 '+remaining+' 秒。';
    const opened=clock();
    await reply(text);
    if(clock()<state.expires)arm({...state,choices,filters,opened,formatQuestion,summaryAt:null,groups:formatQuestion?groups:null});
    return {phase:'FILTERED'};
  }
  async function handle(action,s,created,reply){
    let prior=valid(s)?pending:null;
    if(action.action==='dialogBlocked'){
      await reply('还在核对材料或等待关键词。请先回「取消」结束对话。未发送附件。');
      return {phase:'SEARCH_HINT'};
    }
    if(action.action==='dialog'){
      const state=waiting(s),started=clock();
      if((state&&created<state.opened)||(!state&&['review','answer'].includes(action.step)))return {phase:'SELECTION_EXPIRED'};
      if(prior?.plan){
        await reply('文件夹清单正在等待确认。先回「取消」可结束本次打包。');return {phase:'AWAIT_CONFIRM'};
      }
      if(action.step==='review'){
        const items=state.items.filter(f=>!action.term||f.name.toLowerCase().includes(action.term.toLowerCase()));
        if(!items.length){await reply('本次核对没有匹配这一项。');return {phase:'NO_MATCH'}}
        clear();
        return page({items,total:items.length,pin:s.pin,offset:0,partial:state.partial,label:'材料候选'},reply);
      }
      const answering=action.step==='answer';
      const reading=['visibleFiles','uptime','help'].includes(action.topic);
      if(!reading&&!answering)clear();
      const plan=await dialogue.plan(action,state,started,dateFilter,extract);
      const stale=()=>clock()-created>=180000||answering&&waiting(s)!==state;
      if(stale()||reading&&prior&&(!valid(s)||prior!==pending))return {phase:'SELECTION_EXPIRED'};
      if(plan.kind==='read')return handle(plan.call,s,created,reply);
      if(plan.kind==='unavailable'){
        await reply(answering?'没识别出有效关键词。请直接回关键词或「取消」。':'条件还不够明确。请发「查找 关键词」或「核对 开题报告、任务书」。未发送附件。');
        return {phase:'SEARCH_HINT'};
      }
      if(plan.kind==='clarify'){
        const opened=clock();
        await reply(dialogue.question(plan));
        waitFor({need:plan.need,scope:plan.scope,pin:s.pin,opened,expires:opened+180000});
        return {phase:'CLARIFY'};
      }
      if(plan.kind==='checklist'){
        let result;
        try{result=engine.scan(plan.query)}
        catch{await reply('核对未完成。请检查查找范围或稍后重试。');return {phase:'SCAN_FAILED'}}
        if(stale())return {phase:'SELECTION_EXPIRED'};
        const opened=clock();
        await reply(dialogue.report(plan,result));
        clear();
        if(result.items.length)waitFor({need:'review',terms:plan.terms,items:result.items,
          partial:result.partial||result.items.length<result.total,pin:s.pin,opened,expires:opened+180000});
        return {phase:'CHECKLIST'};
      }
      if(plan.kind!=='lookup'||plan.query.exact!=='')return {phase:'SEARCH_HINT'};
      action={action:'search',query:plan.query,label:['按文件名查找',plan.terms.join(' + '),dialogue.scopeName(plan.scope)].filter(Boolean).join(' · ')};
    }
    if(action.action==='readTool'){
      const page=action.tool==='visibleFiles'&&prior?.choices&&!prior.folders?prior:null;
      if(page&&created<Math.max(page.opened,page.summaryAt||0))return {phase:'SELECTION_EXPIRED'};
      const rows=page?[...page.choices].map(([id,f])=>({id,bytes:f.size,ext:path.extname(f.name).toLowerCase()})):[];
      const message=tools.invoke(action,rows);
      const asked=clock();
      await reply(message);
      if(page&&pending===page&&valid(s))page.summaryAt=asked;
      return {phase:'INFO'};
    }
    if(action.action==='info'){
      const state=prior||waiting(s)||(canRecall(s)?recent:null);
      const ttl=state?Math.max(0,Math.ceil((state.expires-clock())/1000)):0;
      const note=waiting(s)?(waiting(s).need==='review'?'材料核对结果可查看':'等待补充关键词'):prior?.plan?'文件夹清单待确认':prior?.choices?'本页 '+prior.choices.size+' 项':state?'刚才的取件记录有效':'暂无有效列表';
      await reply(action.help?
        '核对 开题报告、任务书 · 电脑在线吗 · 这几份一共多大\n查找 月报 · 详情 2 · 上一页 · 下一页\n只看 PDF · 只看桌面的 · 只看第 2 版 · 对比 1 和 2\n最新两份发我 · 上一步 · 恢复本页 · 看看剩下的 · 取消\n回编号或「都发我」会直接取件。文件夹打包需确认。':
        '微信取件 1.9 Beta 2 · 监听中\n查找范围 · '+scopeLabel()+'\n'+note+(ttl?'，剩约 '+ttl+' 秒':''));
      return {phase:'INFO'};
    }
    if(['compare','refineMiss','undoFilter'].includes(action.action)){
      if(!prior?.choices||prior.folders||created<prior.opened)return {phase:'SELECTION_EXPIRED'};
      if(action.action==='compare'){
        const choices=new Map([...prior.choices].filter(([n])=>!action.numbers||action.numbers.includes(n)));
        if(!choices.size||action.numbers&&choices.size!==action.numbers.length)return {phase:'SELECTION_EXPIRED'};
        const filters=historyFor(prior,choices),opened=clock();
        const note=choices.size<prior.choices.size?'\n仅保留以上 '+choices.size+' 份。回「上一步」可恢复。':'';
        await reply(refine.comparison(action,choices,date,size)+note);
        if(valid(s)&&pending===prior)arm({...prior,choices,filters,opened,formatQuestion:false,groups:null,summaryAt:null});
        return {phase:'INFO'};
      }
      if(action.action==='refineMiss'){
        await reply('当前列表没有明确匹配项，未发送。可回「上一步」或「恢复本页」。');
        return {phase:'PAGE_NO_MATCH'};
      }
      const last=prior.filters?.at(-1);
      if(!last){await reply('当前页没有可撤销的筛选，列表不变。');return {phase:'INFO'}}
      return showSubset(prior,last.choices,'已撤销上一步筛选',reply,last.groups,'undo');
    }
    if(action.action==='selectionHint'){
      if(!prior?.choices||prior.folders||created<prior.opened)return {phase:'SELECTION_EXPIRED'};
      await reply(action.message);return {phase:'INFO'};
    }
    if(action.action==='otherGroups'){
      if(!canRecall(s)||created<recent.opened)return {phase:'SELECTION_EXPIRED'};
      const items=choice.alternatives(action,recent);
      if(!items){
        await reply('没能从刚才的列表唯一确定另外的方向和格式。请重新查找并按编号选择，未发送。');
        return {phase:'PAGE_NO_MATCH'};
      }
      const choices=new Map(items.map(item=>[++serial,item]));
      prior={pin:recent.pin,choices,fullPage:choices,expires:recent.expires,opened:recent.opened,items,offset:items.length};
      if(!action.send)return showSubset(prior,choices,'另外的方向',reply);
      action={action:'multiple',numbers:[...choices.keys()],zip:false,contextual:true};
    }
    if(action.action==='selection'){
      if(!prior?.choices||prior.folders||created<prior.opened)return {phase:'SELECTION_EXPIRED'};
      if(!action.send){
        const selected=new Map(action.numbers.map(n=>[n,prior.choices.get(n)]));
        return showSubset(prior,selected,action.label,reply);
      }
      action={action:'multiple',numbers:action.numbers,zip:false,contextual:true};
    }
    if(action.action==='remainingPreview'){
      if(!prior?.remainingView||created<prior.opened)return {phase:'SELECTION_EXPIRED'};
      return showSubset(prior,prior.choices,'剩余文件',reply);
    }
    if(action.action==='position'){
      if(!prior?.choices||prior.folders||created<prior.opened)return {phase:'SELECTION_EXPIRED'};
      const rows=[...prior.choices],n=action.count;
      if(!Number.isSafeInteger(n)||n<1||n>rows.length){
        await reply('当前只显示 '+rows.length+' 份，没有足够的文件。未发送，仍可回编号。');
        return {phase:'PAGE_NO_MATCH'};
      }
      const selected=action.mode==='first'?rows.slice(0,n):action.mode==='last'?rows.slice(-n):[rows[rows.length-n]];
      if(!action.send)return showSubset(prior,new Map(selected),'按当前顺序筛选',reply);
      action={action:'multiple',numbers:selected.map(([id])=>id),zip:false,contextual:true};
    }
    if(action.action==='noRemaining'||action.action==='remaining'){
      if(!canRecall(s)||created<recent.opened||!recent.remaining.size){
        await reply('没有可继续发送的剩余文件，未发送。');return {phase:'PAGE_NO_MATCH'};
      }
      if(action.preview){
        const items=[...recent.remaining.values()];
        const selected=new Map(items.map(item=>[++serial,item]));
        const state={remainingView:true,pin:s.pin,expires:recent.expires,fullPage:selected,items,offset:items.length};
        return showSubset(state,selected,'剩余文件 · 请用新编号',reply);
      }
      prior={pin:s.pin,choices:recent.remaining,opened:recent.opened,expires:recent.expires};
      action={action:'multiple',numbers:[...prior.choices.keys()],zip:false,contextual:true};
    }
    if(action.action==='pageRule'){
      if(!prior?.choices||prior.folders||created<prior.opened)return {phase:'SELECTION_EXPIRED'};
      const numbers=follow.localMatches(action,prior.choices,clock,dateFilter);
      if(!numbers.length){
        await reply('当前列表没有明确匹配的文件。未发送，仍可回编号或重新查找。');return {phase:'PAGE_NO_MATCH'};
      }
      if(!action.send||numbers.length!==1)
        return showSubset(prior,new Map(numbers.map(n=>[n,prior.choices.get(n)])),'本页筛选 · '+action.key,reply);
      action={action:'multiple',numbers,zip:false,contextual:true};
    }
    if(action.action==='counterpart'){
      if(!canRecall(s)||created<recent.opened)return {phase:'SELECTION_EXPIRED'};
      const ids=follow.counterpart(action.text,recent);
      if(ids.length!==1){
        await reply('刚才那页没有唯一的同名版本，请重新查找。未发送。');
        return {phase:'PAGE_NO_MATCH'};
      }
      const candidate=recent.page.get(ids[0]);
      const selected=new Map([[++serial,candidate]]);
      const state={pin:s.pin,expires:recent.expires,fullPage:selected,items:[candidate],offset:1};
      return showSubset(state,selected,'刚才文件的同名版本',reply);
    }
    if(action.action==='resetPage'||action.action==='followup'){
      if(!prior?.choices||prior.folders||created<prior.opened)return {phase:'SELECTION_EXPIRED'};
      if(action.action==='resetPage')return showSubset(prior,prior.fullPage,'已恢复本页',reply,null,'reset');
      const result=await follow.choose(action,extract);
      if(prior!==pending||!valid(s)){
        await reply('原列表已过期，请重新查找。未发送。');
        return {phase:'SELECTION_EXPIRED'};
      }
      if(result?.missing){
        await reply('本页没能一一匹配你要的文件和格式，未发送。可换个条件或回编号取件。');
        return {phase:'PAGE_NO_MATCH'};
      }
      if(!result||!result.numbers.every(n=>prior.choices.has(n))){
        await reply('没能在当前列表确定匹配项，未发送。可回复编号、「恢复本页」或重新查找。');
        return {phase:'PAGE_NO_MATCH'};
      }
      if(!result.send){
        const selected=new Map(result.numbers.map(n=>[n,prior.choices.get(n)]));
        return showSubset(prior,selected,result.label,reply,result.focus?prior.choices:null);
      }
      action={action:'multiple',numbers:result.numbers,zip:result.zip,contextual:true};
    }
    if(action.action==='confirm'||action.action==='manifest'){
      if(!prior?.plan||created<prior.opened){
        await reply('没有有效的待确认清单，请重新选择。');return {phase:'SELECTION_EXPIRED'};
      }
      if(action.action==='manifest'){
        await reply(batch.preview(prior.plan,action.page));return {phase:'MANIFEST'};
      }
      if(action.code!==prior.plan.code){
        await reply('确认码与当前清单不符，未发送。请核对最新清单。');return {phase:'CODE_MISMATCH'};
      }
      clear();
      try{
        progress('STEP '+(prior.plan.selection.zip?'PACK':'CHECK'));
        const files=batch.finish(prior.plan,engine,snapshotGlobal);
        check(clock()<prior.expires,'SELECTION_EXPIRED');
        return {files,validUntil:()=>clock()<prior.expires};
      }catch(e){await reply(batch.error(e));return {phase:'BATCH_STOPPED'}}
    }
    if(prior?.plan&&['pick','details','more','back','multiple'].includes(action.action)){
      await reply('当前正在等待确认。请回复「清单」查看，或回复「取消」。');
      return {phase:'AWAIT_CONFIRM'};
    }
    if(action.action==='multiple'||(action.action==='pick'&&prior?.folders)){
      if(!prior||created<prior.opened){
        await reply(action.format?'没有可用的当前页，请先重新查找，再按格式取件。':'请先查找，再回复当前页的编号或「都发我」。');return {phase:'SELECTION_EXPIRED'};
      }
      if(action.all&&prior.folders){
        await reply('文件夹请一次选一个编号，先查看打包清单。未发送。');return {phase:'INVALID_NUMBER'};
      }
      if(action.all&&action.count&&action.count!==prior.choices.size){
        await reply('本页显示 '+prior.choices.size+' 份，与指定数量不符，请回复要取的编号。未发送。');return {phase:'INVALID_NUMBER'};
      }
      const numbers=action.all?[...prior.choices].filter(([,f])=>
        !action.format||action.extensions.includes(path.extname(f.name).toLowerCase())
      ).map(([number])=>number):action.numbers||[action.number];
      if(action.format&&!numbers.length){
        await reply('本页没有 '+action.format+' 文件，未发送。当前列表仍可用。'+(prior.offset<prior.items.length?'可回「下一页」。':''));
        return {phase:'PAGE_NO_MATCH'};
      }
      if(new Set(numbers).size!==numbers.length||numbers.length>6||!numbers.every(n=>prior.choices.has(n))||(prior.folders&&numbers.length!==1)){
        await reply('请只选本页不重复的编号。文件夹一次选一个。未发送。');return {phase:'INVALID_NUMBER'};
      }
      const selection=prior.folders?{folder:prior.choices.get(numbers[0]),zip:true}:
        {entries:numbers.map(number=>({number,item:prior.choices.get(number)})),zip:action.zip};
      clear();
      if(!prior.folders){
        try{
          const files=batch.selectedFiles(selection,engine,snapshotGlobal);
          check(clock()<prior.expires,'SELECTION_EXPIRED');
          const response={files,validUntil:()=>clock()<prior.expires};
          if((action.format||action.contextual)&&!action.zip)response.formatNumbers=numbers;
          if(!action.zip)response.accepted=()=>remember(prior,numbers);
          return response;
        }catch(e){await reply(batch.error(e));return {phase:'BATCH_STOPPED'}}
      }
      let plan;
      try{plan=batch.prepare(selection,engine,snapshotGlobal,size)}
      catch(e){await reply(batch.error(e));return {phase:'BATCH_STOPPED'}}
      const opened=clock();
      await reply(batch.preview(plan));
      pending={plan,pin:s.pin,opened,expires:clock()+180000};timer=setTimeout(clear,180000);timer.unref();
      return {phase:'AWAIT_CONFIRM'};
    }
    if(action.action==='details'){
      if(!prior||created<prior.opened){
        await reply('没有有效的候选列表，请重新查找。');
        return {phase:'SELECTION_EXPIRED'};
      }
      const entries=[...prior.choices].filter(([n])=>action.number===null||n===action.number);
      if(!entries.length){
        await reply('本页没有这个编号。回复「详情」查看本页，或回复「取消」。');
        return {phase:'BAD_DETAIL_NUMBER'};
      }
      await reply('文件详情 · 北京时间'+entries.map(([n,f])=>detailLine(n,f)).join('')+'\n\n编号和原有效期不变。');
      return {phase:'DETAILS'};
    }
    if(action.action==='back'||action.action==='more'){
      if(!prior?.choices||created<prior.opened)return {phase:'SELECTION_EXPIRED'};
      const history=[...(prior.history||[])],back=action.action==='back';
      if(back?!history.length:prior.offset>=prior.items.length){
        await reply((back?'已是第一页':'已是最后一页')+'，当前编号仍有效。');return {phase:'PAGE_BOUNDARY'};
      }
      const offset=back?history.pop():prior.offset;
      if(!back)history.push(prior.start);
      clear();
      return page({...prior,offset,history},reply);
    }
    if(action.action==='pick'&&prior?.choices){
      if(created<prior.opened)return {phase:'SELECTION_EXPIRED'};
      if(!prior.choices.has(action.number)){
        await reply('编号与当前列表不符，未发送。请回复本页显示的编号。');
        return {phase:'INVALID_NUMBER'};
      }
    }
    clear();
    if(action.action==='batchHelp'){
      await reply('请用「打包文件夹 PLC 实训」，或在文件列表下回复「1、3」多选。');
      return {phase:'SEARCH_HINT'};
    }
    if(action.action==='folders'){
      let result;
      try{result=engine.folders(action.query)}
      catch{await reply('目录搜索未完成，请指定盘符或缩短名称。');return {phase:'SCAN_FAILED'}}
      if(!result.items.length){
        await reply('在可查范围内未找到该文件夹。可试「打包文件夹 D盘 实训」。');return {phase:'NO_MATCH'};
      }
      return page({...result,label:'选一个文件夹',folders:true,pin:s.pin,offset:0},reply);
    }
    if(action.action==='diagnose'){
      const sample=['青竹','银杏','白桦','海棠'][require('node:crypto').randomInt(4)];
      let phase='DSH_CHECK_INVALID',note='没收到符合要求的关键词，请检查 DSH 会话中的回复。';
      try{
        const data=await extract('帮我找一下上周修改的那份 PDF，文件名叫《'+sample+'》。',{diagnostic:true});
        if(data&&Object.keys(data).join(',')==='terms'&&Array.isArray(data.terms)&&data.terms.length===1&&data.terms[0]===sample){
          phase='DSH_CHECK_OK';note='DSH 自检通过，已正确提取「'+sample+'」。';
        }else if(data===null){
          phase='DSH_CHECK_OFFLINE';note='未收到 DSH 结果，请检查插件与专属会话。';
        }
      }catch(e){
        if(e.name==='AbortError')throw e;
        if(e.safe==='NOT_CLAIMED'){
          phase='DSH_CHECK_OFFLINE';note='插件未认领任务。请确认 DSH NEXT 已打开配置的工作区，并启用微信远程助手。';
        }else if(e.safe==='NO_RESULT'){
          phase='DSH_CHECK_TIMEOUT';note='插件已认领，45 秒内未收到结果。请检查 DSH 是否在等审批或模型响应。';
        }else if(!e.safe){
          phase='DSH_CHECK_ERROR';note='无法完成自检，请检查工作区临时目录和权限。';
        }
      }
      await reply(note+'\n仅测试关键词提取，未查找或发送文件。');
      return {phase};
    }
    if(action.action==='cancel')return {phase:'CANCELLED'};
    if(action.action==='interpret'){
      action=await interpret(action.description,clock,dateFilter,extract);
    }
    if(!action||action.action==='clarify'){
      await reply('没能确定取件条件。请用「查找 简历」或「查找 昨天 报告」指定关键词。没有发送文件。');
      return {phase:'SEARCH_HINT'};
    }
    if(action.action==='format'){
      await reply('全局发送需要完整文件名和支持的扩展名。只知道关键词时，请用「查找 关键词」。');
      return {phase:'SEARCH_HINT'};
    }
    if(action.action==='search'){
      let result;
      try{result=engine.scan(action.query)}
      catch(e){
        await reply(e.safe==='DRIVE_UNAVAILABLE'?'指定的本地磁盘不可用。':'搜索未完成，请缩小范围后再查找。没有发送文件。');
        return {phase:'SCAN_FAILED'};
      }
      if(!result.items.length){
        await reply((action.label?action.label+'\n':'')+'在可查范围内未找到符合条件的普通文件。'+(result.partial?'部分位置无法读取或扫描未完成。':'')+'可改用更短的关键词或指定磁盘。');
        return {phase:'NO_MATCH'};
      }
      if(action.query.exact&&!result.partial&&!result.indexed&&result.total===1&&result.items.length===1){
        const only=result.items[0];
        check(only.name.toLowerCase()===action.query.exact.toLowerCase(),'FILE_CHANGED');
        try{return {target:engine.recheck(only)}}
        catch{await reply('文件已变更或不可用，未发送。请重新查找。');return {phase:'FILE_CHANGED'}}
      }
      // Retain the original objects for numbered picks. Only presentation order changes.
      const items=[...result.items];
      let prefix='';
      if(action.query.terms.length===1&&/^(个人)?简历$/.test(action.query.terms[0])){
        const rank=f=>/交接|维护|说明|模板|指南/.test(f.name)?2:/\.(pdf|docx)$/i.test(f.name)?0:1;
        items.sort((a,b)=>rank(a)-rank(b));
        const prefixes=items.filter(f=>rank(f)===0).map(f=>/^(.{0,12}简历[-_—－])(?=.+\.(pdf|docx)$)/i.exec(f.name)?.[1]);
        if(prefixes.length>1&&prefixes[0]&&prefixes.every(p=>p===prefixes[0]))prefix=prefixes[0];
      }
      return page({...result,items,prefix,label:action.label,pin:s.pin,offset:0},reply);
    }
    check(prior&&created>=prior.opened,'SELECTION_EXPIRED');
    const candidate=prior.choices.get(action.number);
    check(candidate,'INVALID_NUMBER');
    try{
      const target=engine.recheck(candidate);
      check(target.key===candidate.key&&target.file===candidate.file,'FILE_CHANGED');
      if(clock()>=prior.expires){
        await reply('文件复核时列表已过期，未发送。请重新查找。');return {phase:'SELECTION_EXPIRED'};
      }
      return {target,validUntil:()=>clock()<prior.expires,accepted:()=>remember(prior,[action.number])};
    }catch{
      await reply('文件已更改、移动或不可用，未发送。请重新查找。');return {phase:'FILE_CHANGED'};
    }
  }
  return {route,handle,clear};
}
function snapshotGlobal(item){
  check(path.join(item.dir,item.name)===item.file&&drive.stamp(item.file)===item.key,'FILE_CHANGED');
  const file=snapshot(item.dir,item.name);
  check(drive.stamp(item.file)===item.key,'FILE_CHANGED');
  return file;
}
module.exports={createSearch,parse,snapshotGlobal};
