'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{fileURLToPath}=require('node:url');
const dist=path.resolve(__dirname,'../dist'),original=globalThis.fetch;
globalThis.fetch=async (url,...args)=>{
 const v=String(url);if(v.startsWith('http:')||v.startsWith('https:'))return original(url,...args);
 const f=v.startsWith('file:')?fileURLToPath(url):path.resolve(dist,v);
 assert.ok(f.startsWith(dist+path.sep),'unexpected fetch');const raw=await fs.promises.readFile(f);
 return new Response(raw,{headers:{'Content-Type':f.endsWith('.wasm')?'application/wasm':'application/octet-stream'}});
};
globalThis.onmessage=null;
let out;
globalThis.postMessage=q=>{out=q;};
globalThis.importScripts=(...files)=>files.forEach(f=>require(path.resolve(dist,f.split('?')[0])));
require(path.join(dist,'worker.js'));
(async()=>{
 const profiles=globalThis.ChaosProfiles,E=globalThis.Chaos;
 const row=globalThis.ChaosBalanced.records.find(r=>E.legal(E.parse(r.sfen)).length>3);
 const s=E.parse(row.sfen);
 const ids=['lo900','lo800','lo700','lo600','lo500','lo400','lo300','lo200','lo100','hi100','hi200','hi300','hi400','hi500','hi600','compact','hi800','hi900','hi1000','expert'];
 assert.deepEqual(profiles.strong,{kind:'M',timeMs:1500});
 const nodes=ids.slice(0,-1).map(id=>profiles[id].nodeLimit);
 assert.ok(nodes.every((n,i)=>Number.isInteger(n)&&n>0&&(!i||n>nodes[i-1])));
 assert.equal(profiles.expert.timeMs,1000);assert.equal(profiles.expert.softMs,1000);assert.equal(profiles.expert.fixedTime,true);
 await onmessage({data:{level:ids[0],kind:'prepare',requestId:'prep'}});assert.equal(out.ready,true);
 for(const level of ids){
  const p=profiles[level];out=null;const t=performance.now();
  await onmessage({data:{s,level,initial:row.sfen,usiMoves:[],history:[],budgetMs:p.timeMs,requestId:level}});
  const q=out;assert.ok(q&&!q.error,JSON.stringify(q));assert.equal(q.requestId,level);assert.equal(q.engine,'sekirei-r9-long');
  assert.ok(E.legal(s).some(m=>m.from===q.move.from&&m.to===q.move.to&&m.p===q.move.p&&m.prom===q.move.prom));
  assert.ok(q.nodes<=p.nodeLimit+128,JSON.stringify({level,actual:q.nodes,limit:p.nodeLimit}));
  if(level==='expert')assert.ok(q.elapsedMs<=1500,JSON.stringify(q));
  console.log(JSON.stringify({level,nodeLimit:p.nodeLimit,nodes:q.nodes,elapsedMs:q.elapsedMs,wallMs:Math.round(performance.now()-t)}));
 }
 console.log('PASS real compiled WASM, actual Worker JS, legal moves, fixed node and one-second profile');
})().catch(e=>{console.error(e);process.exitCode=1});
