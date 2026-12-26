'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {check}=require('./channel.cjs');
const {eligible,verify,part}=require('./workspace.cjs');
const scope=require("./scope.cjs");
const ps=String.raw`$ErrorActionPreference='Stop'
$q=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd())) | ConvertFrom-Json
Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path (Get-Location) 'drive-search.cs'),[Text.Encoding]::UTF8))
$roots=@([IO.DriveInfo]::GetDrives()|Where-Object {$_.DriveType -eq 'Fixed' -and $_.IsReady -and (!$q.drive -or $_.Name[0] -eq $q.drive)}|ForEach-Object {$_.Name})
if($null -ne $q.roots){$roots=@($q.roots); if(!$roots.Count){throw "EMPTY_ROOTS"}}
[DriveLookup]::Run([string[]]$roots,[string[]]$q.terms,[string]$q.exact,[long]$q.from,[long]$q.to,[string[]]$q.paths,[bool]$q.limited,[string[]]$q.extensions,[string]$q.mode)`;
function stamp(file){
  const st=fs.lstatSync(file,{bigint:true});
  check(st.isFile()&&st.nlink===1n&&st.size>=1n&&st.size<=52428800n,'SIZE_OR_LINK');
  check(fs.realpathSync.native(file).toLowerCase()===file.toLowerCase(),'UNSAFE_FILE');
  return [st.dev,st.ino,st.size,st.mtimeNs,st.ctimeNs].join(':');
}
function raw(query,roots,paths){
  if(!roots)roots=scope.roots(query);
  if(roots)check(Array.isArray(roots)&&roots.length>0,'DRIVE_UNAVAILABLE');
  const payload={extensions:[],...query,roots,paths:paths||[],limited:Array.isArray(paths)};
  const cmd=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const input=Buffer.from(JSON.stringify(payload)).toString('base64');
  const r=spawnSync(cmd,['-NoLogo','-NoProfile','-NonInteractive','-Command',ps],
    {cwd:__dirname,windowsHide:true,input,encoding:'utf8',timeout:60000,maxBuffer:1024*1024});
  check(!r.error&&r.status===0,'SCAN_FAILED');
  const lines=r.stdout.trim().split(/\r?\n/);
  const end=/^END (\d+) ([01]) (\d+) (\d+)$/.exec(lines.pop());
  check(end,'SCAN_FAILED');
  check(+end[3]>0,'DRIVE_UNAVAILABLE');
  const result={items:[],total:Number(end[1]),partial:end[2]==='1',drives:Number(end[3]),skipped:Number(end[4])};
  if(roots&&result.drives!==roots.length)result.partial=true;
  const seen=new Set();
  for(const l of lines){
    if(query.mode==='folders'){
      const folder=/^D ([\w+/=]+) 0 (\d+)$/.exec(l);
      check(folder,'SCAN_FAILED');
      const file=Buffer.from(folder[1],'base64').toString('utf8');
      try{
        const name=path.basename(file);
        check(path.isAbsolute(file)&&path.resolve(file)===file&&part(name)&&!seen.has(file.toLowerCase()),'BAD_PATH');
        const key=folderKey(file);
        result.items.push({folder:true,file,name,key,time:+folder[2],dir:path.dirname(file)});
        seen.add(file.toLowerCase());
      }catch{result.partial=true}
      continue;
    }
    const hit=/^F ([\w+/=]+) (\d+) (\d+)$/.exec(l);
    check(hit,'SCAN_FAILED');
    const file=Buffer.from(hit[1],'base64').toString('utf8');
    const name=path.basename(file),dir=path.dirname(file);
    if(!eligible(name)||!path.isAbsolute(file)||path.resolve(file)!==file||seen.has(file.toLowerCase())){result.partial=true;continue}
    try{
      verify(dir);
      const key=stamp(file),stats=fs.statSync(file);
      check(+hit[2]===stats.size&&Math.abs(+hit[3]-stats.mtimeMs)<2,'FILE_CHANGED');
      result.items.push({dir,name,file,key,size:+hit[2],time:+hit[3]});
      seen.add(file.toLowerCase());
    }catch{result.partial=true}
  }
  return result;
}
function scan(query,roots){
  // ES is optional. Only a locally configured, absolute CLI path can be used.
  const es=process.env.WECHAT_SELF_ES;
  if(es&&!roots&&scope.read().fixed&&!query.exact&&query.mode!=='checklist'&&path.isAbsolute(es)&&path.basename(es).toLowerCase()==='es.exe'){
    try{
      const pattern=query.terms[0].replace(/[.*+?^$()|[\]\\]/g,'\\$&');
      const r=spawnSync(es,['-n','200','-regex',pattern],{windowsHide:true,timeout:8000,maxBuffer:500000,encoding:'utf8'});
      if(r.status===0&&r.stdout&&!r.stdout.includes('\ufffd')){
        const paths=r.stdout.trim().split(/\r?\n/).filter(x=>/^[a-z]:\\/i.test(x));
        if(paths.length&&paths.length<200){
          const result=raw(query,roots,paths);
          if(result.items.length){result.indexed=true;result.partial=true;return result}
        }
      }
    }catch{}
  }
  return raw(query,roots);
}
function recheck(item,roots){
  const [entry]=raw({terms:[],exact:item.name,from:0,to:8640000000000000},roots,[item.file]).items;
  check(entry&&entry.file===item.file&&entry.key===item.key,'FILE_CHANGED');
  return entry;
}
function folderKey(file){
  verify(file);
  const st=fs.lstatSync(file,{bigint:true});
  return [st.dev,st.ino,st.birthtimeNs].join(':');
}
function folders(query,roots){
  return raw({mode:'folders',drive:query.drive,terms:query.terms,exact:'',from:0,to:8640000000000000},roots);
}
function probe(roots){
  const result=raw({mode:'probe',terms:[],from:0,to:8640000000000000},roots,[]);
  check(result.drives===roots.length,'DRIVE_UNAVAILABLE');
}
function collect(folder,roots){
  const dir=folder.file;
  const allowed=roots||scope.roots({});
  if(allowed)check(allowed.some(d=>scope.under(dir,d)&&path.relative(d,dir)!==''),'BAD_PATH');
  check(folder.folder&&path.isAbsolute(dir)&&path.resolve(dir)===dir&&path.dirname(dir)!==dir&&folderKey(dir)===folder.key,'FILE_CHANGED');
  const result=raw({mode:'collect',terms:[],exact:'',from:0,to:8640000000000000},[dir]);
  check(folderKey(dir)===folder.key,'FILE_CHANGED');
  check(result.total<=100,'BATCH_LIMIT');
  check(!result.partial&&result.total===result.items.length,'INCOMPLETE_FOLDER');
  for(const item of result.items){
    const rel=path.relative(dir,item.file);
    check(!path.isAbsolute(rel)&&rel.split(path.sep).every(part),'UNSAFE_FILE');
    item.rel=rel.split(path.sep).join('/');
  }
  result.items.sort((a,b)=>a.rel<b.rel?-1:a.rel>b.rel?1:0);
  return result;
}
module.exports={scan,recheck,stamp,folders,collect,probe};
