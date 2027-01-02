'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
// Historical records still need the old certification, but not a future
// stricter current-catalog inventory gate. Publish only ID and SFEN.
function archivedRecords(raw,currentRecords,archivePath){
  if(!fs.existsSync(archivePath))return [];
  const file=JSON.parse(fs.readFileSync(archivePath,'utf8'));
  assert.ok(file.schema===1&&Array.isArray(file.records),'invalid archived catalog');
  const ids=new Map(currentRecords.map(r=>[r.seed,r.sfen])),out=[];
  for(const r of file.records){
    assert.ok(Number.isInteger(r.seed)&&r.seed>=0&&r.seed<=0xffffffff&&typeof r.sfen==='string','invalid archived seed');
    assert.ok(Number.isFinite(r.teacherScore)&&Number.isFinite(r.teacherConfirmScore)&&Math.abs(r.teacherScore)<=100&&Math.abs(r.teacherConfirmScore)<=100&&Math.abs(r.teacherScore-r.teacherConfirmScore)<=100&&r.teacherDepth>=9&&r.teacherConfirmDepth>=9&&Array.isArray(r.budgets)&&r.budgets[0]>=100000&&r.budgets[1]>=400000,'archived certification rejected');
    assert.ok(raw.variantInventoryOK(raw.parse(r.sfen)),'archived variant rejected');
    if(ids.has(r.seed)){assert.equal(ids.get(r.seed),r.sfen,'seed collision between current and archived catalog');continue;}
    ids.set(r.seed,r.sfen);out.push({seed:r.seed,sfen:r.sfen});
  }
  return out;
}
module.exports={archivedRecords};
