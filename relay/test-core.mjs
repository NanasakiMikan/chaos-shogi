import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {RoomCore,LIMIT} from './room-core.mjs';
const require=createRequire(import.meta.url),C=require('../docs/relay-crypto.js'),{generate,normalize}=require('../scripts/relay-config.cjs');
const invite=C.newInvite(),h=await C.session(invite,'host'),g=await C.session(invite,'guest');
assert.notEqual(h.auth.token,g.auth.token);assert.ok(!JSON.stringify(h.auth).includes(invite.secret));assert.ok(!JSON.stringify(g.auth).includes(invite.secret));
assert.deepEqual(C.parseInvite(new URL(C.inviteLink('https://example.test/',invite)).hash),invite);
assert.throws(()=>C.parseInvite('#ws=bad'));
await Promise.all([h.acceptHello(g.hello),g.acceptHello(h.hello)]);
const cipher=await h.encrypt('private move 7g7f',1);
assert.doesNotMatch(JSON.stringify(cipher),/private move|7g7f/);
assert.equal(await g.decrypt(cipher,1),'private move 7g7f');
await assert.rejects(()=>g.decrypt(cipher,2));await assert.rejects(()=>h.decrypt(cipher,1));
await assert.rejects(()=>g.decrypt({...cipher,ct:(cipher.ct[0]==='A'?'B':'A')+cipher.ct.slice(1)},1));
const h2=await C.session(invite,'host'),g2=await C.session(invite,'guest');
assert.notEqual(h2.hello.challenge,h.hello.challenge);
await Promise.all([h2.acceptHello(g2.hello),g2.acceptHello(h2.hello)]);await assert.rejects(()=>g2.decrypt(cipher,1));
assert.notEqual((await h2.encrypt('private move 7g7f',1)).ct,cipher.ct);
const bad=await C.session(invite,'guest');await assert.rejects(()=>bad.acceptHello({...h.hello,proof:'A'.repeat(43)}));
assert.equal(normalize('https://chaos.example.workers.dev/'),'https://chaos.example.workers.dev');assert.throws(()=>normalize('https://evil.test/'));assert.equal(generate('bad'),";globalThis.ChaosRelayURL=\"\";\n");
class Socket{constructor(){this.out=[];this.closed=false;}serializeAttachment(a){this.a=structuredClone(a);}deserializeAttachment(){return this.a;}send(s){this.out.push(JSON.parse(s));}close(code){this.closed=code;}}
let state=null,alarm=null,sockets=[];
const io={sockets:()=>sockets.filter(s=>!s.closed),get:async()=>structuredClone(state),put:async s=>{state=structuredClone(s);},del:async()=>{state=null;},alarm:async t=>{alarm=t;},clearAlarm:async()=>{alarm=null;}};
let core=new RoomCore(io,invite.room);
const open=()=>{const s=new Socket();sockets.push(s);core.accept(s);return s;},send=(s,x)=>core.run(()=>core.onMessage(s,JSON.stringify(x)));
const hs=open(),unauth=open();await send(unauth,{...g.auth,token:'A'.repeat(43)});assert.equal(unauth.closed,1008);assert.equal(state,null);
await send(hs,h.auth);assert.equal(hs.out[0].op,'registered');assert.ok(state.guestHash);assert.doesNotMatch(JSON.stringify(state),new RegExp(invite.secret));
const dup=open();await send(dup,h.auth);assert.equal(dup.closed,1008);
const wrong=open();await send(wrong,{...g.auth,token:'A'.repeat(43)});assert.equal(wrong.closed,1008);assert.equal(state.joined,false);
const gs=open();await send(gs,g.auth);assert.equal(gs.out.at(-1).op,'peer_ready');assert.equal(hs.out.at(-1).op,'peer_ready');assert.equal(state.joined,true);
assert.equal(state.guestHash,undefined);
const extra=open();await send(extra,g.auth);assert.equal(extra.closed,1008);
await send(hs,h.hello);await send(gs,g.hello);assert.equal(gs.out.at(-1).op,'hello');assert.equal(hs.out.at(-1).op,'hello');
// Simulate hibernation: reconstruct object using only storage + attachment.
core=new RoomCore(io,invite.room);
await send(hs,cipher);assert.deepEqual(gs.out.at(-1),cipher);assert.equal(await g.decrypt(gs.out.at(-1),1),'private move 7g7f');
await send(hs,cipher);assert.equal(hs.closed,1008);assert.equal(gs.closed,1008);assert.equal(state.closed,true);assert.ok(alarm>Date.now());
const stale=open();await send(stale,g.auth);assert.equal(stale.closed,1008);
// Separate rooms: timeout pending guests, rate-limit encrypted frames and
// tombstone an expired active room. Simulated clock is isolated to this test.
{
 const realNow=Date.now;let t=1000000;Date.now=()=>t;
 try{
  const fresh=C.newInvite(),a=await C.session(fresh,'host'),b=await C.session(fresh,'guest');
  let v=null,at=null,ss=[];const io2={sockets:()=>ss.filter(x=>!x.closed),get:async()=>structuredClone(v),put:async x=>{v=structuredClone(x);},del:async()=>{v=null;},alarm:async x=>{at=x;},clearAlarm:async()=>{at=null;}};
  const c=new RoomCore(io2,fresh.room),o=()=>{const x=new Socket();ss.push(x);c.accept(x);return x;},m=(x,y)=>c.run(()=>c.onMessage(x,JSON.stringify(y)));
  const pending=o();t+=LIMIT.authMs+1;await c.run(()=>c.onAlarm());assert.equal(pending.closed,1008);
  const w=o();await m(w,a.auth);assert.equal(at,t+LIMIT.lobbyMs);
  const x=o();await m(x,b.auth);assert.equal(at,t+LIMIT.gameMs);
  await m(w,a.hello);await m(x,b.hello);await a.acceptHello(b.hello);await b.acceptHello(a.hello);
  for(let i=1;i<=LIMIT.burst;i++)await m(w,await a.encrypt('x',i));assert.equal(w.closed,false);
  await m(w,await a.encrypt('x',LIMIT.burst+1));assert.equal(w.closed,1008);assert.equal(x.closed,1008);assert.equal(v.closed,true);
  t+=LIMIT.tombstoneMs+1;await c.run(()=>c.onAlarm());assert.equal(v,null);
  const expired=o();await m(expired,a.auth);t+=LIMIT.lobbyMs+1;await c.run(()=>c.onAlarm());assert.equal(expired.closed,1000);
 }finally{Date.now=realNow;}
}
console.log('PASS cryptography: fresh transcript HKDF directional AES-GCM, authenticated role challenges, no master key in server auth, tamper/reflection/replay rejection, old-session ciphertext fails.');
console.log('PASS room core: guest auth, third/duplicate rejection, 2-slot handshake, encrypted frames only, hibernation reconstruction, sequence replay closes room, tombstone; public endpoint config safe default.');
