'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
global.fetch=()=>{throw Error('OFFLINE_ONLY')};
const root=fs.mkdtempSync(path.join(path.dirname(__dirname),'offline-scope-'));
try{
  delete process.env.WECHAT_SELF_SCOPE;
  const base=process.env.WECHAT_SELF_WORKSPACE=path.join(root,'工作 甲');
  const {layout,BASE}=require('./workspace.cjs');
  const drive=require('./drive.cjs');
  assert.equal(base,BASE);
  const w=layout(undefined,true);
  assert.equal(w.base,base);
  const query={terms:['范围'],from:0,to:8640000000000000};
  const file=path.join(base,'范围内.pdf'),other=path.join(root,'范围外.pdf');
  fs.writeFileSync(file,'inside');fs.writeFileSync(other,'outside');
  const a=drive.scan(query);
  assert.deepEqual(a.items.map(x=>x.file),[file]);
  assert.equal(drive.recheck(a.items[0]).file,file);
  assert.throws(()=>drive.recheck({file:other,name:path.basename(other),key:drive.stamp(other)}));
  assert.throws(()=>drive.scan({...query,drive:base[0].toLowerCase()==='d'?'E':'D'}));
  fs.mkdirSync(path.join(base,'范围内目录'));fs.mkdirSync(path.join(root,'范围外目录'));
  assert.deepEqual(drive.folders(query).items.map(x=>x.name),['范围内目录']);
  process.env.WECHAT_SELF_SCOPE='unknown';
  assert.deepEqual(drive.scan(query).items.map(x=>x.file),[file]);
  console.log(JSON.stringify({scope_checks:8,network:false,real_sends:0}));
}finally{
  if(path.dirname(root)===path.dirname(__dirname)&&path.basename(root).startsWith('offline-scope-'))
    fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
}
