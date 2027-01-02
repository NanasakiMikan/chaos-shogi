'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {archivedRecords}=require('../scripts/archived-catalog.cjs');
const E=require('../dist/engine.js'),current=ChaosBalanced.records,r=current[0];
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'chaos-archive-test-')),file=path.join(temp,'archive.json');
const seed=(()=>{let n=4294967295;const ids=new Set(current.map(x=>x.seed));while(ids.has(n))n--;return n;})();
const certify=x=>({teacherScore:35,teacherConfirmScore:-20,teacherDepth:9,teacherConfirmDepth:12,budgets:[100000,400000],...x});
const write=records=>fs.writeFileSync(file,JSON.stringify({schema:1,records}));
try{
 assert.deepEqual(archivedRecords(E,current,file),[]);
 const old=certify({seed,sfen:r.sfen});
 write([certify(r),old,old]);
 assert.deepEqual(archivedRecords(E,current,file),[{seed,sfen:r.sfen}],'same-SFEN duplicate accepted, only public fields');
 write([certify({...r,sfen:current[1].sfen})]);assert.throws(()=>archivedRecords(E,current,file),/seed collision/);
 for(const change of [{teacherScore:101},{teacherScore:100,teacherConfirmScore:-100},{teacherDepth:8},{budgets:[1000,400000]},{sfen:'4k4/9/9/9/9/9/9/9/4K4 b - 1'}]){
   write([{...old,...change}]);assert.throws(()=>archivedRecords(E,current,file));
 }
 console.log('PASS: optional archive absent, certified legacy duplicate/id, sanitized public fields, same-ID SFEN collision and invalid dual gate/variant rejection.');
}finally{fs.rmSync(temp,{recursive:true,force:true});}
