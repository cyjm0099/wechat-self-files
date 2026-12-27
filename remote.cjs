'use strict';
const fs=require('node:fs'),path=require('node:path');
const {setTimeout:sleep}=require('node:timers/promises');
const {check,validate,match,digest}=require('./channel.cjs');
const {system,snapshot,transferReserved}=require('./local.cjs');
const {verify,locate,unique,eligible,layout}=require('./workspace.cjs');
const {createSearch,snapshotGlobal}=require('./global.cjs');
function command(s,m,since,now,search=null){
  const t=m?.item_list?.[0]?.text_item?.text;
  if(typeof t!=='string'||!match(s,m,t)||m.group_id||m.room_id||m.chatroom_id||
     m.delete_time_ms>0||m.message_state!==2||/[\p{Cc}\p{Cf}]/u.test(t)||t.length>480)return;
  const time=Number(m.create_time_ms);
  if(!Number.isSafeInteger(time)||time<since||time<now-180000||time>now+10000)return;
  if(!(typeof m.message_id==='string'||Number.isSafeInteger(m.message_id))||!/^[1-9]\d{0,19}$/.test(m.message_id))return;
  const global=search?.route(t,s);
  if(global)return {id:'wx-'+digest(s.pin+'|'+m.message_id).slice(0,32),global};
  const hit=/^(DSH 发送|发送) (.+)$/u.exec(t);
  if(!hit||hit[2]!==hit[2].trim())return;
  const dsh=hit[1]==='DSH 发送',arg=hit[2];
  if(dsh&&(!eligible(arg)||!/^[\p{L}\p{N} _.（）()\-]{1,120}$/u.test(arg)))return;
  return {id:'wx-'+digest(s.pin+'|'+m.message_id).slice(0,32),arg,dsh};
}
function current(store,s){
  const fresh=store.load();
  check(fresh?.enabled===true&&fresh.pin===s.pin&&fresh.bot===s.bot&&fresh.owner===s.owner&&fresh.token===s.token,'BINDING_CHANGED');
  return fresh;
}
async function lookup(w,id,name,signal){
  const folder=verify(w.tmp);
  const job=path.join(folder,id+'.request'),reply=path.join(folder,id+'.result');
  check(!fs.existsSync(reply),'STALE_RESULT');
  fs.writeFileSync(job,JSON.stringify({name,expires:Date.now()+120000}),{flag:'wx'});
  console.log('等待 DSH 专属会话定位文件，最长两分钟。');
  for(let i=0;i<120;i++){
    await sleep(1000,null,{signal});verify(folder);
    if(!fs.existsSync(reply))continue;
    const st=fs.lstatSync(reply);
    check(st.isFile()&&st.nlink===1&&st.size<=2048,'BAD_RESULT');
    const rel=fs.readFileSync(reply,'utf8').trim();
    check(rel&&rel!=='NONE','DSH_NO_MATCH');
    return rel;
  }
  check(false,'DSH_TIMEOUT');
}
async function processOne(w,store,channel,s,m,since,resolve=lookup,search=null){
  validate(s);check(s.enabled===true,'NOT_ENABLED');
  const q=command(s,m,since,Date.now(),search);if(!q)return 'IGNORED';
  const old=current(store,s);
  if(!store.claim(q.id))return 'DUPLICATE';
  let target,sha256,accepted,validUntil;
  const checkNow=()=>{
    const again=command(s,m,since,Date.now(),q.global?{route:()=>q.global}:null);
    check(again?.id===q.id,'COMMAND_EXPIRED');
    const fresh=current(store,old);
    check(JSON.stringify(fresh)===JSON.stringify(old),'BINDING_CHANGED');
    return fresh;
  };
  if(q.global){
    const response=await search.handle(q.global,old,Number(m.create_time_ms),async text=>{
      const bound=checkNow();
      await channel.reply({...bound,context:m.context_token},text);
    });
    accepted=response.accepted;validUntil=response.validUntil;
    if(response.files){
      const fresh=checkNow(),updated={...fresh,context:m.context_token};
      if(validUntil&&!validUntil()){
        await channel.reply(updated,'原列表已过期，请重新查找。未发送。');
        return 'SELECTION_EXPIRED';
      }
      const skipped=[];
      const files=response.files.filter((file,i)=>{
        if(!response.formatNumbers||!store.accepted(file.sha256))return true;
        skipped.push(response.formatNumbers[i]);return false;
      });
      const skippedNote=skipped.length?'第 '+skipped.join('、')+' 号的内容此前已被微信接口受理，本次跳过。':'';
      if(!files.length){
        await channel.reply(updated,skippedNote+'请查看之前的消息。');
        return 'ALREADY_ATTEMPTED_FILE';
      }
      const entries=files.map((file,i)=>({id:q.id+'-'+i,hash:file.sha256}));
      check(entries.length>=1&&entries.length<=6,'BATCH_LIMIT');
      if(new Set(entries.map(x=>x.hash)).size<entries.length){
        await channel.reply(updated,'所选文件有相同内容，未发送。请重新查找并去掉重复项。');
        return 'BATCH_STOPPED';
      }
      store.save(updated,fresh);
      try{store.reserveMany(entries)}
      catch(e){
        if(e.safe!=='ALREADY_ATTEMPTED_FILE')throw e;
        await channel.reply(updated,'其中有内容已尝试发送过。本次整批未发送，请核对微信记录。');
        return e.safe;
      }
      for(let i=0;i<entries.length;i++){
        try{
          check(Date.now()-Number(m.create_time_ms)<=180000,'COMMAND_EXPIRED');
          if(validUntil)check(validUntil(),'SELECTION_EXPIRED');
          await transferReserved(store,channel,updated,files[i],entries[i].id);
        }catch(e){
          for(const entry of entries.slice(i))if(store.get(entry.id).phase==='RESERVED')store.mark(entry.id,'BEFORE_UPLOAD_STOP');
          const phase=store.get(entries[i].id).phase;
          if(['BINDING_CHANGED','SESSION_EXPIRED','NOT_ENABLED'].includes(e.safe))throw e;
          const active=current(store,updated);
          if(JSON.stringify(active)===JSON.stringify(updated)){
            const note=e.safe==='SELECTION_EXPIRED'?'原列表已过期，剩余文件未发送，请重新查找。':'第 '+(i+1)+' 份未确认，已停止，未自动重试。请核对手机。';
            await channel.reply(updated,skippedNote+'本批共 '+entries.length+' 份，前 '+i+' 份已受理。'+note);
          }
          return phase==='UNKNOWN'||phase==='UPLOAD_UNCERTAIN'?phase:'BATCH_STOPPED';
        }
      }
      if(skipped.length){
        const active=current(store,updated);
        check(JSON.stringify(active)===JSON.stringify(updated),'BINDING_CHANGED');
        await channel.reply(updated,skippedNote+'本次另提交了 '+entries.length+' 份。');
      }
      accepted?.();
      return 'SERVER_ACCEPTED';
    }
    if(!response.target)return response.phase;
    target=response.target;
    sha256=snapshotGlobal(target).sha256;
  }else{
    search?.clear();
    target=q.dsh?unique(w,q.arg):locate(w,q.arg);
    sha256=snapshot(target.dir,target.name).sha256;
  }
  if(q.dsh){
    const answer=await resolve(w,q.id,q.arg);
    const chosen=locate(w,answer===target.name&&target.dir===w.base?'./'+answer:answer);
    check(chosen.relative===target.relative&&unique(w,q.arg).relative===target.relative,'DSH_MISMATCH');
  }
  const fresh=checkNow();
  const updated={...fresh,context:m.context_token};
  store.save(updated,fresh);
  const call=system(verify(target.dir),store,channel,updated,validUntil);
  try{
    const result=await call('wechat_file_send',{file:target.name,sha256,request_id:q.id});
    if(result.phase==='SERVER_ACCEPTED')accepted?.();
    return result.phase;
  }catch(e){
    if(q.global&&e.safe==='SELECTION_EXPIRED'){
      const fresh=current(store,updated);
      check(JSON.stringify(fresh)===JSON.stringify(updated),'BINDING_CHANGED');
      await channel.reply(fresh,'文件复核时列表已过期，未发送。请重新查找。');return e.safe;
    }
    if(q.global&&e.safe==='ALREADY_ATTEMPTED_FILE'&&store.get(q.id).phase==='NO_RECORD'){
      const still=current(store,updated);
      check(JSON.stringify(still)===JSON.stringify(updated),'BINDING_CHANGED');
      await channel.reply(still,explain(e.safe));return e.safe;
    }
    throw e;
  }
}
function explain(phase){
  const notes={
    INFO:'已回复状态或帮助。',PAGE_BOUNDARY:'已到页边界，当前列表仍有效。',
    FILTERED:'已在当前页筛选，未发送。',PAGE_NO_MATCH:'当前页无该格式，保留原列表。',AWAIT_CONFIRM:'等待本人确认清单。',MANIFEST:'已返回清单。',BATCH_STOPPED:'已停止批量取件。',CODE_MISMATCH:'确认码不匹配。',
    DETAILS:'已回复本页详情。',BAD_DETAIL_NUMBER:'本页无此编号，原列表保留。',
    DSH_CHECK_OK:'DSH 关键词自检通过。',DSH_CHECK_OFFLINE:'插件未响应。',DSH_CHECK_TIMEOUT:'专属会话未及时返回。',
    DSH_CHECK_INVALID:'关键词结果不符合要求。',DSH_CHECK_ERROR:'无法进行关键词自检。',
    LISTED:'已向本人微信提交候选列表，三分钟内可回复编号。',
    CANCELLED:'候选列表已关闭。',NO_MATCH:'未找到可发送的文件。',
    INVALID_NUMBER:'编号无效，未发送。',FILE_CHANGED:'文件发生变化，未发送。',
    SELECTION_EXPIRED:'列表已过期，未发送。',SCAN_FAILED:'搜索未完成，未发送。',
    SEARCH_HINT:'已提示查询格式。',
    OUTBOX_NOT_FOUND:'待发送目录里没有此文件。工作区根目录请用「发送 ./文件名」，子目录用「发送 项目名/文件名」。',
    FILE_NOT_FOUND:'指定位置没有此文件，请核对相对路径。',
    NOT_REGULAR:'不是可发送的普通文件，已停止。',
    SERVER_ACCEPTED:'微信接口已受理。手机是否收到请以微信为准。',
    UNKNOWN:'已提交请求，回执未确认。请查看手机，勿重复发送。',
    UPLOAD_UNCERTAIN:'上传结果不明，已停止，勿重复发送。',
    ALREADY_ATTEMPTED_FILE:'此前已尝试上传相同内容，本次未重发。请检查原消息。',
    MULTIPLE_FILES:'有多个同名文件，请指定工作区相对路径。',
    BAD_PATH:'路径或文件类型不支持，已停止。',
    DSH_TIMEOUT:'DSH 定位超时，未发送。请检查插件状态和工作区。'
  };
  return notes[phase]||'操作已停止，请核查状态。';
}
function exclusive(folder){
  const {DatabaseSync}=require('node:sqlite');
  const db=new DatabaseSync(path.join(verify(folder),'listener.guard.sqlite'));
  try{db.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE');return db}
  catch(e){db.close();check(false,e.errcode===5?'ALREADY_LISTENING':'LOCK_FAILED')}
}
async function listen(w,store,channel,s,settings={}){
  const {signal,notify=()=>{},background=false}=settings;
  const log=background?()=>{}:console.log;
  const idle=async ms=>{try{await sleep(ms,null,{signal})}catch(e){if(!signal?.aborted)throw e}};
  if(signal){
    const original=channel;
    channel={inbox:original.inbox,reply:(...args)=>{signal.throwIfAborted();return original.reply(...args)},
      transmit:(a,f,stage)=>original.transmit(a,f,phase=>{
        if(phase!=='SERVER_ACCEPTED')signal.throwIfAborted();
        stage(phase);
        notify('STEP '+phase);
      })};
  }
  const since=Date.now(),search=createSearch(undefined,Date.now,(description,options)=>require('./intent-bridge.cjs').extract(w,description,signal,options),notify);let cursor='',errors=0;
  log('监听已开启，仅受理启动后本人私聊发来的明确取件指令。关闭窗口即停止。');
  log(('查找范围 · '+require('./scope.cjs').label()+'。')+'查找 关键词、查找 昨天 关键词、全局发送 完整文件名。候选列表只发给本人。');
  log('工作区 '+w.base+'\n发送 文件名   从 02-待发送文件 取件\n发送 ./文件名   从工作区根目录取件\n发送 项目名/文件名   从指定目录取件\nDSH 发送 文件名   需先安装配套 DSH 插件');
  try{
  notify('LISTENING');
  while(!signal?.aborted){
    const active=current(store,s);
    let r;
    try{
      r=await channel.inbox(active,cursor,signal);
      if(signal?.aborted)return;
      if(errors)notify('LISTENING');
      errors=0;
    }catch(e){
      if(signal?.aborted)return;
      if(e.safe!=='INBOX_NETWORK'||(++errors>5&&!background))throw e;
      notify('OFFLINE');
      log('网络暂时不可用，仅重新读取消息。');
      await idle(Math.min(60000,2000*errors));continue;
    }
    if(r?.get_updates_buf)cursor=r.get_updates_buf;
    for(const m of r?.msgs??[]){
      if(signal?.aborted)return;
      const q=command(s,m,since,Date.now(),search);if(!q)continue;
      notify('BUSY');
      notify('STEP '+(q.global?.action==='folders'?'FOLDERS':q.global?.action==='search'?'SEARCH':q.dsh?'DSH':'CHECK'));
      let phase,detail;
      try{phase=await processOne(layout(w.base),store,channel,s,m,since,(...args)=>lookup(...args,signal),search)}
      catch(e){
        phase=e.safe||'STOPPED_UNCONFIRMED';
        if(['SESSION_EXPIRED','BINDING_CHANGED','NOT_ENABLED'].includes(phase))throw e;
        const saved=store.get(q.id).phase;
        if(saved==='UNKNOWN'||saved==='UPLOAD_UNCERTAIN'){
          detail=phase;phase=saved;
        }else if(e.code==='ENOENT')phase='FILE_NOT_FOUND';
      }
      if(!['DUPLICATE','IGNORED'].includes(phase))notify('RESULT '+(/^[A-Z0-9_]+$/.test(phase)?phase:'UNKNOWN'));
      notify('LISTENING');
      if(phase==='DUPLICATE'||phase==='IGNORED')continue;
      const event=JSON.stringify({at:new Date().toISOString(),id:q.id,phase,detail});
      log(new Date().toLocaleTimeString('zh-CN'),phase,explain(phase));
      const file=path.join(verify(w.log),q.id+'.json');
      if(!fs.existsSync(file))fs.writeFileSync(file,event+'\n',{flag:'wx'});
    }
    await idle(650);
  }
  }finally{search.clear()}
}
module.exports={command,processOne,listen,lookup,exclusive};
