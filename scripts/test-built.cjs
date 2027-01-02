'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const fs=require('node:fs'),crypto=require('node:crypto'),dist=path.resolve(__dirname,'../dist');
const vendor='peerjs-1.5.5.min.js';
assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(dist,vendor))).digest('hex'),'95f57b9e94e1b96c829145b3f3ef0d04b332c9bda0567e144bed70d13712e3d0');
assert.match(fs.readFileSync(path.join(dist,'PEERJS-LICENSE.txt'),'utf8'),/MIT License/);
assert.match(fs.readFileSync(path.join(dist,'PEERJS-THIRD-PARTY.txt'),'utf8'),/webrtc-adapter/);
const html=fs.readFileSync(path.join(dist,'index.html'),'utf8');assert.ok(html.indexOf(vendor)>=0&&html.indexOf(vendor)<html.indexOf('app.js'));
const vm=require('node:vm'),config=require('./relay-config.cjs'),relayContext=vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(dist,'relay-config.js'),'utf8'),relayContext);
assert.doesNotThrow(()=>config.normalize(relayContext.ChaosRelayURL));
assert.ok(fs.existsSync(path.join(dist,'relay-crypto.js')));
assert.ok(html.indexOf('relay-crypto.js')<html.indexOf('app.js')&&html.indexOf('relay-config.js')<html.indexOf('app.js'));
const raw=require(path.resolve(process.env.CHAOS_AI_SOURCE||'.private-ai/docs/engine.js')),built=require('../dist/engine.js');
assert.equal(globalThis.ChaosBalanced.records.length,JSON.parse(fs.readFileSync(path.resolve(path.dirname(process.env.CHAOS_AI_SOURCE||".private-ai/docs/engine.js"),"balanced-catalog.json"),"utf8")).records.length);
for(const r of globalThis.ChaosBalanced.records)assert.ok(built.variantInventoryOK(built.parse(r.sfen)));
const seenSeeds=new Map(globalThis.ChaosBalanced.records.map(r=>[r.seed,r.sfen]));
for(const r of globalThis.ChaosBalanced.archivedRecords||[]){assert.ok(built.variantInventoryOK(built.parse(r.sfen)));if(seenSeeds.has(r.seed))assert.equal(seenSeeds.get(r.seed),r.sfen);seenSeeds.set(r.seed,r.sfen);}

for(let seed=1;seed<=20;seed++){
 const a=raw.generate(seed),b=built.generate(seed);assert.equal(raw.sfen(a),built.sfen(b));assert.deepEqual(raw.legal(a),built.legal(b));
 const r=built.strongSearch(b,{timeMs:20,nodeLimit:1000});assert.ok(built.legal(b).some(m=>JSON.stringify(m)===JSON.stringify(r.move)));
 const x=built.expertSearch(b,{timeMs:20,nodeLimit:1000});assert.ok(built.legal(b).some(m=>JSON.stringify(m)===JSON.stringify(x.move)));
}
const mate=built.parse('4k4/9/4G4/9/9/9/9/9/4K4 b G 1'),next=built.apply(mate,built.strongSearch(mate,{timeMs:25}).move);
assert.ok(built.check(next));assert.equal(built.legal(next).length,0);
console.log('PASS: minified artifact parity across 20 seeds, legal AI move, mate-in-one.');
