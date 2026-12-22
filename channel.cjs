'use strict';
// Standalone client for the published Tencent/openclaw-weixin protocol. No GUI control.
const crypto = require('node:crypto');
const {setTimeout:sleep} = require('node:timers/promises');
const API='https://ilinkai.weixin.qq.com', CDN='https://novac2c.cdn.weixin.qq.com';
const version='3.0.0/self-file-1.5';
const b64=b=>Buffer.from(b).toString('base64');
function check(ok,code){if(!ok)throw Object.assign(new Error(code),{safe:code})}
function str(v){return typeof v==='string'&&v.length>0&&v.length<=16384&&!/[\0\r\n]/.test(v)}
function digest(b){return crypto.createHash('sha256').update(b).digest('hex')}
function urlAllowed(value,cdn=false){
  let u;try{u=new URL(value)}catch{check(false,'UNTRUSTED_HOST')}
  check(u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&!u.hash,'UNTRUSTED_HOST');
  check(cdn?/^[a-z0-9-]+\.cdn\.weixin\.qq\.com$/.test(u.hostname):
    /^ilinkai[a-z0-9-]*\.weixin\.qq\.com$/.test(u.hostname),'UNTRUSTED_HOST');
  if(!cdn)check(u.pathname==='/'&&!u.search,'BAD_API_BASE');
  return cdn?u.href:u.origin;
}
// Only print bounded status numbers. Never echo a server message, URL, or token.
function statusNumber(v){
  if(v===undefined)return 'missing';
  return Number.isInteger(v)&&Math.abs(v)<=2147483648?String(v):'invalid';
}
function result(r,op){
  check(r&&typeof r==='object'&&!Array.isArray(r),'BAD_REPLY');
  check(r.ret!==-14&&r.errcode!==-14,'SESSION_EXPIRED');
  if(op==='sendmessage'){
    // Successful replies may omit ret. An empty or ambiguous reply never proves delivery.
    const detail=' sendmessage ret='+statusNumber(r.ret)+' errcode='+statusNumber(r.errcode);
    const codes=[r.ret,r.errcode];
    check(!codes.some(v=>Number.isSafeInteger(v)&&v!==0),'API_REJECTED'+detail);
    check(codes.every(v=>v===undefined||v===0),'SUBMIT_UNCONFIRMED'+detail);
    const id=r.message_id;
    const receipt=(typeof id==='string'||Number.isSafeInteger(id))&&/^[1-9][0-9]{0,19}$/.test(id)&&BigInt(id)<=18446744073709551615n;
    check((r.errmsg===undefined||r.errmsg===''||r.errmsg==='ok'||r.errmsg==='OK')&&
      (id===undefined||receipt)&&(r.ret===0||receipt),'SUBMIT_UNCONFIRMED'+detail);
  }else if(op==='getupdates'){
    const detail=' getupdates ret='+statusNumber(r.ret)+' errcode='+statusNumber(r.errcode);
    check([r.ret,r.errcode].every(v=>v===undefined||Number.isSafeInteger(v)),'BAD_INBOX_STATUS'+detail);
    check(!r.ret&&!r.errcode,'API_REJECTED'+detail);
    // A missing status is permitted for inbound updates only when the
    // response has recognizable inbox fields. Never infer delivery from it.
    check(!r.errmsg || r.errmsg==='ok' || r.errmsg==='OK','INBOX_WARNING'+detail);
    check(r.msgs===undefined||Array.isArray(r.msgs),'BAD_INBOX');
    check(r.get_updates_buf===undefined||r.get_updates_buf===''||str(r.get_updates_buf),'BAD_INBOX_CURSOR');
    check(Array.isArray(r.msgs)||str(r.get_updates_buf)||r.ret===0,'BAD_INBOX');
  }else{
    check((r.ret===0||r.ret===undefined)&&
      (r.errcode===undefined||r.errcode===0),'API_REJECTED');
  }
  return r;
}
function identity(raw){
  check(raw?.status==='confirmed'&&str(raw.ilink_user_id)&&/^[a-zA-Z0-9_-]+@im\.wechat$/.test(raw.ilink_user_id)
    &&str(raw.ilink_bot_id)&&/^[a-zA-Z0-9_-]+@im\.bot$/.test(raw.ilink_bot_id)&&str(raw.bot_token),'IDENTITY_MISSING');
  return {owner:raw.ilink_user_id,bot:raw.ilink_bot_id,token:raw.bot_token,base:urlAllowed(raw.baseurl||API)};
}
function fingerprint(s){return digest(JSON.stringify([s.owner,s.bot])).slice(0,24)}
function validate(s){
  check(s&&s.verified===true&&s.pin===fingerprint(s)&&str(s.context)&&s.peer===s.owner&&s.peerBot===s.bot,'NOT_PAIRED');
  identity({status:'confirmed',ilink_user_id:s.owner,ilink_bot_id:s.bot,bot_token:s.token,baseurl:s.base});
  check(s.base===urlAllowed(s.base),'BAD_API_BASE');
}
function match(s,msg,code){
  let a=msg?.item_list;
  return msg?.from_user_id===s.owner&&msg.to_user_id===s.bot&&msg.message_type===1
    &&(msg.group_id===undefined||msg.group_id==='')&&!msg.room_id&&!msg.chatroom_id
    &&Array.isArray(a)&&a.length===1&&a[0]?.type===1&&!a[0].ref_msg
    &&a[0].text_item?.text===code&&str(msg.context_token);
}
function verified(s,msg,code){
  check(match(s,msg,code),'OWNER_MISMATCH');
  return Object.freeze({...s,pin:fingerprint(s),peer:msg.from_user_id,peerBot:msg.to_user_id,
    verified:true,context:msg.context_token,enabled:false});
}
function client(request=globalThis.fetch){
  async function api(base,op,data,token,timeout=42000,stop){
    const poll=op.startsWith('get_qrcode_status?');
    const headers={'iLink-App-Id':'bot','iLink-App-ClientVersion':String(3<<16)};
    const opt={method:poll?'GET':'POST',headers,redirect:'error',signal:stop?AbortSignal.any([stop,AbortSignal.timeout(timeout)]):AbortSignal.timeout(timeout)};
    if(!poll){
      headers['Content-Type']='application/json';headers.AuthorizationType='ilink_bot_token';
      headers['X-WECHAT-UIN']=b64(String(crypto.randomBytes(4).readUInt32BE()));
      if(token){
        headers.Authorization='Bearer '+token;
        data={...data,base_info:{channel_version:version,bot_agent:'SelfFile/1.5'}};
      }
      opt.body=JSON.stringify(data);
    }
    const url=urlAllowed(base)+'/ilink/bot/'+op;
    try{
      const res=await request(url,opt);
      check(res.status===200,op==='getupdates'?'INBOX_HTTP '+statusNumber(res.status):'API_HTTP');
      const raw=(op==='getupdates'||op==='sendmessage')&&typeof res.text==='function'?
        JSON.parse(await res.text(),(key,v,ctx)=>key==='message_id'&&typeof v==='number'?ctx.source:v):await res.json();
      return result(raw,op);
    }catch(e){
      if(op==='sendmessage'&&!e?.safe)check(false,'SUBMIT_UNCONFIRMED');
      if(op!=='getupdates'||e?.safe)throw e;
      if(e?.name==='TimeoutError'||opt.signal.aborted)return null;
      check(false,e instanceof SyntaxError?'INBOX_BAD_JSON':'INBOX_NETWORK');
    }
  }
  async function pair(showQR,showCode,old=null,refresh=false){
    let s;
    if(old)validate(old);
    if(refresh){check(old,'NOT_PAIRED');s=old}
    else{
      const qr=await api(API,'get_bot_qrcode?bot_type=3',{local_token_list:[]});
      check(str(qr.qrcode)&&str(qr.qrcode_img_content)&&/^[\x21-\x7e]+$/.test(qr.qrcode_img_content),'QR_INVALID');
      showQR(qr.qrcode_img_content);
      let host=API;
      const until=Date.now()+240000;
      while(Date.now()<until){
        const r=await api(host,'get_qrcode_status?qrcode='+encodeURIComponent(qr.qrcode));
        if(r.status==='confirmed'){s=identity(r);break}
        if(r.status==='scaned_but_redirect'){host=urlAllowed('https://'+r.redirect_host);continue}
        check(['wait','scaned'].includes(r.status),'QR_EXPIRED_OR_ADDITIONAL_AUTH_REQUIRED');
        await sleep(650);
      }
      check(s,'BIND_TIMEOUT');
      check(!old||(s.owner===old.owner&&s.bot===old.bot),'DIFFERENT_ACCOUNT');
    }
    const code='SELF-'+crypto.randomBytes(6).toString('hex').toUpperCase();
    showCode(code);
    const until=Date.now()+240000;let cursor='',seen=false,timedOut=false;
    while(Date.now()<until){
      const r=await api(s.base,'getupdates',{get_updates_buf:cursor},s.token,
        Math.max(1,Math.min(42000,until-Date.now())));
      if(Date.now()>=until)break;
      if(!r){timedOut=true;await sleep(500);continue}
      timedOut=false;
      if(str(r.get_updates_buf))cursor=r.get_updates_buf;
      for(const msg of r.msgs??[]){
        seen=true;
        if(match(s,msg,code))return verified(s,msg,code);
      }
      await sleep(500);
    }
    check(false,seen?'PROOF_NO_MATCH':timedOut?'INBOX_TIMEOUT':'PROOF_TIMEOUT');
  }
  async function transmit(account,file,stage){
    const s=Object.freeze({...account});validate(s);
    check(s.enabled===true,'NOT_ENABLED');
    const key=crypto.randomBytes(16),filekey=crypto.randomBytes(16).toString('hex');
    const cipher=crypto.createCipheriv('aes-128-ecb',key,null);
    const bytes=file.data;
    check(digest(bytes)===file.sha256,'FILE_CHANGED');
    const encrypted=Buffer.concat([cipher.update(bytes),cipher.final()]);
    stage('REQUESTING_UPLOAD');
    const r=await api(s.base,'getuploadurl',{filekey,media_type:3,to_user_id:s.owner,
      rawsize:bytes.length,rawfilemd5:crypto.createHash('md5').update(bytes).digest('hex'),
      filesize:encrypted.length,no_need_thumb:true,aeskey:key.toString('hex')},s.token);
    check(str(r.upload_full_url)||str(r.upload_param),'NO_UPLOAD_URL');
    const target=urlAllowed(r.upload_full_url||CDN+'/c2c/upload?encrypted_query_param='+encodeURIComponent(r.upload_param)+'&filekey='+filekey,true);
    stage('UPLOADING');
    const res=await request(target,{method:'POST',body:encrypted,redirect:'error',
      headers:{'Content-Type':'application/octet-stream'},signal:AbortSignal.timeout(120000)});
    const download=res.headers.get('x-encrypted-param');
    check(res.status===200&&str(download),'UPLOAD_UNCONFIRMED');
    await res.body?.cancel();
    const msg={from_user_id:'',to_user_id:s.owner,client_id:'self-file-'+crypto.randomUUID(),
      message_type:2,message_state:2,context_token:s.context,
      item_list:[{type:4,file_item:{file_name:file.name,len:String(bytes.length),
      media:{encrypt_query_param:download,aes_key:b64(key.toString('hex')),encrypt_type:1}}}]};
    stage('SUBMITTING');
    await api(s.base,'sendmessage',{msg},s.token);
    stage('SERVER_ACCEPTED');
  }
  async function inbox(s,cursor,stop){
    validate(s);check(s.enabled===true,'NOT_ENABLED');
    return api(s.base,'getupdates',{get_updates_buf:cursor},s.token,42000,stop);
  }
  async function reply(s,text){
    validate(s);check(s.enabled===true,'NOT_ENABLED');
    check(typeof text==='string'&&text.length>0&&text.length<=1600,'INVALID_REPLY');
    const msg={from_user_id:'',to_user_id:s.owner,client_id:'self-list-'+crypto.randomUUID(),
      message_type:2,message_state:2,context_token:s.context,item_list:[{type:1,text_item:{text}}]};
    await api(s.base,'sendmessage',{msg},s.token);
  }
  return {pair,transmit,inbox,reply};
}
module.exports={client,check,digest,identity,validate,fingerprint,verified,match,urlAllowed};
