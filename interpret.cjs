'use strict';
const {allowed}=require('./dsh-wechat/intent.cjs');
const day=86400000,offset=8*3600000;
const names={pdf:['.pdf'],word:['.docx'],docx:['.docx'],ppt:['.pptx'],pptx:['.pptx'],excel:['.xlsx'],xlsx:['.xlsx'],zip:['.zip'],csv:['.csv'],txt:['.txt'],md:['.md'],jpg:['.jpg','.jpeg'],jpeg:['.jpg','.jpeg'],png:['.png'],webp:['.webp']};
const days={'一':1,'两':2,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'十':10};
function filters(text,now,dateFilter){
  const letters=[...new Set(Array.from(text.matchAll(/([a-z])盘/ig),m=>m[1].toUpperCase()))];
  const formats=[...new Set(Array.from(text.matchAll(/(?<![a-z])(?:pdf|word|docx|pptx?|excel|xlsx|csv|zip|txt|md|jpe?g|png|webp)(?![a-z])/ig),m=>m[0].toLowerCase()))];
  const dates=text.match(/\d{4}-\d{2}-\d{2}|今天|昨天|前天|前几天|这几天|最近几天|最近一周|近一周|上周|这周|本周|近(?:[一二两三四五六七八九十]|\d+)天/g)||[];
  if(letters.length>1||dates.length>1||formats.length>1||/上个?月|本月|这月|去年|今年|上星期|(?:\d+|[一二三四五六七八九十]+)月|天前|不含|排除|不要|除了|上周[一二三四五六日天]|(?:本|这)周[一二三四五六日天]/.test(text))return null;
  const editableCV=/简历/.test(text)&&/能编辑|可编辑|可以修改|能改|可以编辑/.test(text);
  if(editableCV&&formats.length&&!['word','docx'].includes(formats[0]))return null;
  const drive=letters[0]||'',extensions=names[formats[0]]||(editableCV?names.word:[]);
  let from=0,to=8640000000000000,when=dates[0]||'';
  if(when){
    if(/^(?:本周|这周|上周)$/.test(when)){
      const today=dateFilter('今天',now)[0];
      from=today-((new Date(today+offset).getUTCDay()+6)%7)*day-(when==='上周'?7*day:0);
      to=from+7*day;
    }else{
      if(/几天$|一周$/.test(when))when='近7天';
      if(/^近/.test(when)){
        const part=when.slice(1,-1),n=days[part]||Number(part);
        if(!(n>=1&&n<=99))return null;
        when='近'+n+'天';
      }
      const interval=dateFilter(when,now);
      if(!interval)return null;
      [from,to]=interval;
    }
  }
  return {drive,from,to,extensions,when};
}
const plain=/^[\p{L}\p{N}][\p{L}\p{N}_·\-]{0,39}$/u;
function acceptable(term,text){
  return typeof term==='string'&&plain.test(term)&&Array.from(term).length>=2&&text.toLowerCase().includes(term.toLowerCase())&&
   !/^(?:我的|文件|文档|电脑|磁盘|格式|一份|那份|最新|最近|今天|昨天|前天|前几天|发送|给我|修改|个人|帮我|查找|搜索|报告一下|请问|一下|一个|[a-z]盘|近\d+天|pdf|word|docx|pptx?|excel|xlsx|txt|md|png|jpe?g|webp|csv|zip)$/iu.test(term);
}
// Conservative offline fallback for a single named item. Never guess an attachment.
function fallback(raw){
  const role=/^(?:请|麻烦)?(?:帮我)?(?:找一下|找|查找|把|将|发我|发给我|我想要)(?:我)?(?:用来)?(?:投递?|应聘|申请)([\p{L}\d]{2,16}?)(?:岗位|方向|职位)?的?(?:那份)?(?:个人)?简历(?:发我|发给我|传给我)?[。！!]?$/u.exec(raw.replace(/\s+/g,''));
  if(role&&acceptable(role[1],raw)&&!/[和与或]/.test(role[1]))return [role[1],'简历'];
  const words=raw.replace(/(?:请|麻烦|帮我|给我|我想要|能编辑|可编辑|可以修改|能改|可以编辑|我要找|我想找|找一下|找下|找找|查找|搜索|寻找|取回|发给我|发送给我|发我|传给我|传我|一下|一份|那一份|那份|那一版|最新版|最新的|昨天|今天|前天|前几天|这几天|最近几天|最近一周|近一周|本周|上周|这周|近[一二两三四五六七八九十\d]+天|最近|修改过的|修改的|修改过|修改|生成的|写的|做的|电脑里的|电脑上的|我的|应该是|可能是|好像是|格式|[a-z]盘|pdf|word|docx|pptx?|excel|xlsx|txt|md|zip|jpe?g|png|webp|csv|\d{4}-\d{2}-\d{2})/gi,' ')
    .split(/[\s，,。？！!?《》.]+/u).map(x=>x.replace(/^(?:把|将|找|搜|的|上|里)+|(?:吧|的)$/gu,'')).filter(Boolean);
  if(words.length!==1)return null;
  const core=words[0]==='个人简历'?'简历':words[0];
  return acceptable(core,raw)?[core]:null;
}
async function interpret(description,clock,dateFilter,extract){
  if(!allowed(description))return null;
  const bounds=filters(description,clock(),dateFilter);
  if(!bounds)return null;
  let data;
  try{data=await extract(description)}
  catch(e){if(e?.name==='AbortError')throw e;return null}
  const local=data===null;
  if(!local&&(!data||Object.keys(data).join(',')!=='terms'))return null;
  const terms=local?fallback(description):data.terms;
  if(!Array.isArray(terms)||terms.length<1||terms.length>4||!terms.every(t=>acceptable(t,description)))return null;
  const {drive,from,to,extensions,when}=bounds;
  const label=[local?'本机解析':'DSH 解析',terms.join(' + '),drive&&drive+'盘',when&&when+'修改',extensions.join('/')].filter(Boolean).join(' · ');
  return {action:'search',label,query:{terms,drive,from,to,extensions,exact:''}};
}
function formatExtensions(name){
  const key=name.toLowerCase();
  return Object.hasOwn(names,key)?names[key]:null;
}
module.exports={interpret,filters,fallback,formatExtensions};
