'use strict';
const {randomInt}=require('node:crypto'),{crc32,deflateRawSync}=require('node:zlib');
const path=require('node:path');
const {check,digest}=require('./channel.cjs');
const {eligible,part}=require('./workspace.cjs');
const MAX=50*1024*1024;
// Closed grammar: only explicit delivery to self and an exact format, never
// arbitrary filename fragments, third parties or a model-selected destination.
function pageFormat(text){
  const compact=text.trim().replace(/[\s\u3000]+/gu,'').replace(/[。！!]$/u,'');
  const body=compact.replace(/^(?:请|麻烦)?(?:帮我)?(?:将|把)?(?:刚才的?|这页的?|本页的?|这一页的?|列表里(?:面)?的?|上面(?:这些|的)?|这些|其中的?)?/u,'');
  const suffix=/^(所有的?|全部的?|只要|只选|仅选)?\.?([a-z]{2,5})(?:格式|版本|版)?的?(?:文件|文档)?(全部|全都|都|一起|全)?(打包|压缩)?(?:发我|发给我|发送给我|传给我|传我)(?:一下|吧)?$/iu.exec(body);
  const prefix=/^(?:只|仅|都)?(?:发给我|发我|发送给我|传我|传给我)(?:所有的?|全部的?)?\.?([a-z]{2,5})(?:格式|版本|版)?的?(?:文件|文档)?$/iu.exec(body);
  if(!suffix&&!prefix)return null;
  const label=(suffix?.[2]||prefix[1]).toUpperCase();
  const extensions=require('./interpret.cjs').formatExtensions(label);
  if(!extensions)return null;
  return {action:'multiple',all:true,format:label,extensions,zip:!!suffix?.[4]};
}
function parse(text){
  const scoped=pageFormat(text);
  if(scoped)return scoped;
  // A whole-message selection can only refer to the current result page.
  const all=/^(?:请|麻烦)?(?:(?:把|将)?(?:这页|本页|这一页|这些|这几份|这几个|上面这些|上面的|这?([一二两三四五六1-6])(?:份|个))(?:文件)?)?(?:全部都?|都|全都?|一起)(打包|压缩)?(?:发给我|发我|发送给我|传给我|传我)(?:吧|一下)?[。！!]?$/u.exec(text.replace(/ /g,''));
  if(all){
    const count=all[1]?Number(all[1])||'零一二三四五六'.indexOf(all[1].replace('两','二')):null;
    return {action:'multiple',all:true,count,zip:!!all[2]};
  }
  const confirm=/^确认(?:发送|打包)?\s*([0-9]{6})$/.exec(text);
  if(confirm)return {action:'confirm',code:confirm[1]};
  const list=/^清单(?:\s*([1-9]\d?))?$/.exec(text);
  if(list)return {action:'manifest',page:Number(list[1]||1)};
  const pick=/^(?:(打包|压缩|多选|发送|把|将|取)\s*)?(?:第\s*)?([1-9]\d{0,6}(?:\s*[,，、和]\s*(?:第\s*)?[1-9]\d{0,6})+)\s*(?:个文件|份文件|个|份)?\s*(打包|压缩)?(?:发给我|发我|发送给我)?[。！]?$/.exec(text);
  if(pick)return {action:'multiple',numbers:pick[2].match(/\d+/g).map(Number),zip:!!pick[3]||['打包','压缩'].includes(pick[1])};
  const explicit=/^(?:打包文件夹|压缩文件夹|查找文件夹|文件夹|打包|压缩)\s+(.+)$/u.exec(text);
  const spoken=/^(?:请|麻烦)?(?:帮我)?(?:把|将)\s*(.+?)\s*(?:文件夹|目录)\s*(?:压缩|打包)(?:后|一下)?(?:发给我|发我|发送给我)?[。！]?$/u.exec(text);
  if(explicit||spoken){
    let arg=(explicit||spoken)[1].trim().replace(/^(?:我的|我)?电脑[上里]的?/,'');
    const disk=/^([a-z])盘(?:里|上)?(?:的|\s+)?/i.exec(arg);
    if(disk)arg=arg.slice(disk[0].length).trim();
    if(arg.length<2||arg.length>110||!part(arg)||!/[0-9\p{L}]/u.test(arg)||/发给|发到|转发|全部|所有|确认|不要|密码|令牌|密钥|私钥|验证码|[，,、]|\.\./u.test(arg))return {action:'batchHelp'};
    return {action:'folders',query:{drive:disk?disk[1].toUpperCase():'',terms:arg.split(/\s+/)}};
  }
  if(/^(?:把|将|请把|帮我把|帮我将).*(?:文件夹|目录).*(?:压缩|打包)/u.test(text))return {action:'batchHelp'};
  return null;
}
// Small deterministic UTF-8 ZIP archives. No temporary plaintext files or shell calls.
function archive(name,entries){
  check(eligible(name)&&/\.zip$/i.test(name)&&entries.length>0&&entries.length<=100,'BATCH_LIMIT');
  const blocks=[],central=[],used=new Set();let offset=0,bytes=0;
  for(const {rel,data,time} of entries){
    const parts=rel.split('/'),key=rel.normalize('NFC').toLowerCase();
    check(parts.every(part)&&eligible(parts.at(-1))&&!used.has(key),'UNSAFE_FILE');
    used.add(key);bytes+=data.length;check(bytes<=MAX&&data.length>0,'BATCH_LIMIT');
    const label=Buffer.from(rel),packed=deflateRawSync(data,{level:5});
    check(label.length<65535,'BATCH_LIMIT');
    const header=Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt16LE(0x800,6);
    header.writeUInt16LE(8,8);
    // ZIP timestamps use local wall time and two-second resolution.
    const modified=new Date(Number.isFinite(time)?time:0);
    const year=Math.max(1980,Math.min(2107,modified.getFullYear()));
    header.writeUInt16LE((modified.getHours()<<11)|(modified.getMinutes()<<5)|(modified.getSeconds()>>1),10);
    header.writeUInt16LE(((year-1980)<<9)|((modified.getMonth()+1)<<5)|modified.getDate(),12);
    header.writeUInt32LE(crc32(data),14);header.writeUInt32LE(packed.length,18);
    header.writeUInt32LE(data.length,22);header.writeUInt16LE(label.length,26);
    const index=Buffer.alloc(46);
    index.writeUInt32LE(0x02014b50);index.writeUInt16LE(20,4);header.copy(index,6,4,30);
    index.writeUInt32LE(offset,42);
    blocks.push(header,label,packed);central.push(index,label);
    offset+=header.length+label.length+packed.length;
  }
  const directory=Buffer.concat(central),end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);
  end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);
  check(offset+directory.length+22<=MAX,'BATCH_LIMIT');
  const data=Buffer.concat([...blocks,directory,end]);
  return {name,data,bytes:data.length,sha256:digest(data)};
}
function inventory(selection,engine,snapshot,includeData){
  let items,skipped=0;
  if(selection.folder){
    const scan=engine.collect(selection.folder);
    items=scan.items;skipped=scan.skipped;
  }else{
    const names=selection.entries.map(e=>e.item.name.normalize('NFC').toLowerCase());
    const repeated=new Set(names).size!==names.length;
    items=selection.entries.map(({number,item},index)=>{
      const f=engine.recheck(item);
      check(f.key===item.key&&f.file===item.file,'FILE_CHANGED');
      return {...f,rel:(repeated?(index+1)+'/':'')+f.name,number};
    });
  }
  check(items.length>0,'EMPTY_BATCH');
  const total=items.reduce((sum,x)=>sum+x.size,0);
  check(items.length<=100&&total<=MAX,'BATCH_LIMIT');
  const records=[],contents=[];
  for(const f of items){
    const snap=snapshot(f);
    check(snap.bytes===f.size,'FILE_CHANGED');
    records.push([f.file,f.rel,f.key,snap.sha256,snap.bytes]);
    if(includeData)contents.push({...snap,time:f.time,rel:selection.folder?selection.folder.name+'/'+f.rel:f.rel});
  }
  return {items,skipped,total,contents,signature:digest(JSON.stringify([records,skipped]))};
}
function prepare(selection,engine,snapshot,size){
  const {items,skipped,total,signature}=inventory(selection,engine,snapshot,false);
  const code=String(randomInt(100000,1000000));
  const folder=selection.folder;
  const pages=[''];
  for(const f of items){
    const line='\n'+(folder?f.rel:f.number+'. '+f.file)+' · '+size(f.size);
    check(line.length<=950,'BATCH_LIMIT');
    if(pages.at(-1).length+line.length>950||pages.at(-1).split('\n').length>8)pages.push('');
    pages[pages.length-1]+=line;
  }
  const title=(folder?'文件夹 '+folder.file+'\n':'')+(selection.zip?'合成一个 ZIP':'逐份发送')+' · '+items.length+' 份 · '+size(total)+
    (skipped?'\n已跳过 '+skipped+' 个不支持或受限的文件/目录，非完整备份。':'');
  return {selection,code,signature,pages,title};
}
function preview(plan,page=1){
  if(page>plan.pages.length)return '没有该页。共 '+plan.pages.length+' 页，回复「清单 1」查看。';
  const head=page===1?plan.title:'取件清单';
  return head+plan.pages[page-1]+(plan.pages.length>1?'\n第 '+page+'/'+plan.pages.length+' 页。回复「清单 '+(page<plan.pages.length?page+1:1)+'」翻页。':'')+
    '\n\n3 分钟内回复「确认 '+plan.code+'」发送，或回复「取消」。';
}
function selectedFiles(selection,engine,snapshot){
  // Only current-page file objects reach this path. Folders always need a separate manifest.
  check(!selection.folder&&selection.entries?.length>=1&&selection.entries.length<=6,'BAD_SELECTION');
  const {contents}=inventory(selection,engine,snapshot,true);
  return selection.zip?[archive('微信取件.zip',contents)]:contents;
}
function finish(plan,engine,snapshot){
  const {contents,signature}=inventory(plan.selection,engine,snapshot,true);
  check(signature===plan.signature,'FILE_CHANGED');
  if(!plan.selection.zip)return contents;
  const folder=plan.selection.folder;
  return [archive(folder&&folder.name.length<=144?folder.name+'.zip':'微信取件.zip',contents)];
}
function error(e){
  if(e.safe==='SELECTION_EXPIRED')return '清单已过期，未发送。请重新选择。';
  if(e.safe==='EMPTY_BATCH')return '没有符合取件条件的普通文件。未发送。';
  if(e.safe==='BATCH_LIMIT')return '超过本次限制。请缩小范围，最多 100 份，合计及压缩后各不超过 50 MB。未发送。';
  if(e.safe==='INCOMPLETE_FOLDER')return '目录中有无法核对的项目或链接，未发送。请选择更小的子目录。';
  return '文件清单有变化或无法安全读取，未发送。请重新查找。';
}
module.exports={selectedFiles,parse,prepare,preview,finish,error,archive};
