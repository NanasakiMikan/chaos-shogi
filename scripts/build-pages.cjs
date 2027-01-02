'use strict';
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {minify}=require('terser');
const {archivedRecords:readArchive}=require('./archived-catalog.cjs');
const root=path.resolve(__dirname,'..'),source=path.resolve(process.env.CHAOS_AI_SOURCE||path.join(root,'.private-ai','docs','engine.js'));
const out=path.join(root,'dist');
const catalogPath=path.resolve(process.env.CHAOS_BALANCED_CATALOG||path.join(path.dirname(source),'balanced-catalog.json'));
(async()=>{
  const catalog=JSON.parse(fs.readFileSync(catalogPath,'utf8'));
  assert.ok(catalog.schema===1&&catalog.engine==='extended-tsuyoura11mini-20261003-repeat-last-slot'&&Number.isInteger(catalog.records.length)&&catalog.records.length>=1000&&catalog.records.length<=10000);
  const raw=require(source),seen=new Set(),ids=new Set();
  const rules=require(path.join(path.dirname(source),'..','native','major38_rules.cjs'));
  const major38=catalog.qualityGate==='diverse38-promoted6-dense-v3'?rules.diverse38:catalog.qualityGate==='major38-promoted6-dense-v2'?rules.major38:null;
  assert.ok(major38,'unrecognized catalog quality gate');
  if(catalog.qualityGate==='diverse38-promoted6-dense-v3')assert.ok(Number.isInteger(catalog.records.length)&&catalog.records.length>=1000&&catalog.records.length<=10000);
  const records=catalog.records.map(r=>{
    assert.ok(Number.isInteger(r.seed)&&!ids.has(r.seed)&&!seen.has(r.sfen));ids.add(r.seed);seen.add(r.sfen);
    assert.ok(Math.abs(r.teacherScore)<=100&&Math.abs(r.teacherConfirmScore)<=100&&Math.abs(r.teacherScore-r.teacherConfirmScore)<=100&&r.teacherDepth>=9&&r.teacherConfirmDepth>=9&&Array.isArray(r.budgets)&&r.budgets[0]===128000&&r.budgets[1]===512000);
    const pos=raw.parse(r.sfen);assert.ok(raw.variantInventoryOK(pos));if(major38)assert.ok(major38(pos),'current major38 quality gate rejected');
    return {seed:r.seed,sfen:r.sfen};
  });
  const archivedRecords=readArchive(raw,records,path.resolve(process.env.CHAOS_ARCHIVED_CATALOG||path.join(path.dirname(source),'archived-catalog.json')));
  const result=await minify(fs.readFileSync(source,'utf8')+'\n;globalThis.ChaosBalanced='+JSON.stringify({records,archivedRecords})+';', {compress:{passes:2},mangle:{toplevel:true},format:{comments:false},sourceMap:false});
  assert.ok(result.code&&result.code.length>0);
  fs.rmSync(out,{recursive:true,force:true});fs.mkdirSync(out,{recursive:true});
  for(const name of ['index.html','style.css','app.js','worker.js','review-worker.js','profiles.js','peerjs-1.5.5.min.js','relay-crypto.js','PEERJS-LICENSE.txt','PEERJS-THIRD-PARTY.txt','.nojekyll'])fs.copyFileSync(path.join(root,'docs',name),path.join(out,name));
  fs.writeFileSync(path.join(out,'relay-config.js'),require('./relay-config.cjs').generate());
  fs.writeFileSync(path.join(out,'engine.js'),result.code+'\n');
  const privateRoot=path.resolve(path.dirname(source),'..'),crypto=require('node:crypto');
  for(const type of ["r9-long", "w-adaptive"]){
    const pkg=path.join(privateRoot,'native','research','sekirei','dist-'+type),target=path.join(out,'sekirei-'+type);
    const hashes=new Map(fs.readFileSync(path.join(pkg,'SHA256SUMS'),'utf8').trim().split(/\r?\n/).map(l=>{const [hash,name]=l.trim().split(/\s+/);return [name,hash];}));
    const allowed=['sekirei.js','sekirei_bg.wasm','NOTICE','LICENSE-MIT','LICENSE-APACHE'];if(type.startsWith('r9'))allowed.push('NNUE-LICENSE.md','nn_r9.bin.gz');
    fs.mkdirSync(target,{recursive:true});for(const name of allowed){const f=fs.readFileSync(path.join(pkg,name));assert.equal(crypto.createHash('sha256').update(f).digest('hex'),hashes.get(name));fs.writeFileSync(path.join(target,name),f);}
    assert.deepEqual(fs.readdirSync(target).sort(),allowed.sort());
  }
  const adapter=await minify(fs.readFileSync(path.join(privateRoot,'native','sekirei_adapter.js'),'utf8'),{compress:{passes:2},mangle:{toplevel:true},format:{comments:false},sourceMap:false});assert.ok(adapter.code&&!adapter.code.includes('sourceMappingURL'));fs.writeFileSync(path.join(out,'sekirei-adapter.js'),adapter.code);
  const policy=await minify(fs.readFileSync(path.join(privateRoot,'native','ladder_policy.js'),'utf8'),{compress:{passes:2},mangle:{toplevel:true},format:{comments:false},sourceMap:false});assert.ok(policy.code&&!policy.code.includes('sourceMappingURL'));fs.writeFileSync(path.join(out,'ladder-policy.js'),policy.code);
  const expected=[".nojekyll", "PEERJS-LICENSE.txt", "PEERJS-THIRD-PARTY.txt", "app.js", "engine.js", "index.html", "ladder-policy.js", "peerjs-1.5.5.min.js", "profiles.js", "relay-config.js", "relay-crypto.js", "review-worker.js", "sekirei-adapter.js", "sekirei-r9-long", "sekirei-w-adaptive", "style.css", "worker.js"];
  assert.deepEqual(fs.readdirSync(out).sort(),expected);
  assert.ok(!result.code.includes('sourceMappingURL'));
  console.log('Built Pages artifact; only allowlisted UI, compiled AI artifacts, and licenses.');
})().catch(e=>{console.error('Pages build failed:',e.message);process.exitCode=1;});
