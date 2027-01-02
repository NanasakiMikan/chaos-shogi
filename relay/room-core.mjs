// Browser-independent two-slot state machine, shared by Worker and local tests.
// Never log, persist, inspect, or decrypt game traffic. Only authentication
// hash/expiry and per-socket bounded counters are stored.
export const LIMIT={pending:4,authMs:10000,lobbyMs:600000,gameMs:7200000,tombstoneMs:86400000,maxEnvelope:14000,burst:40,refillPerMs:0.004,maxSeq:20000};
const roomOK=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const hashOK=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{43}$/.test(x);
const enc=new TextEncoder();
function b64(bytes){return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
async function digest(s){return b64(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s))));}
function equal(a,b){if(!hashOK(a)||!hashOK(b))return false;let x=0;for(let i=0;i<a.length;i++)x|=a.charCodeAt(i)^b.charCodeAt(i);return x===0;}
const sideOK=x=>x==='host'||x==='guest';
const now=()=>Date.now();
export class RoomCore{
 constructor(io,room){this.io=io;this.room=room;this.chain=Promise.resolve();}
 // Serializes async digest/storage and concurrent auth events. The tail is
 // always fulfilled and idle after each event, allowing DO hibernation.
 run(f){const next=this.chain.then(f);this.chain=next.catch(()=>{});return next;}
 sockets(){return this.io.sockets();}
 attached(ws){try{return ws.deserializeAttachment();}catch{return null;}}
 send(ws,obj){try{ws.send(JSON.stringify(obj));return true;}catch{return false;}}
 close(ws,code=1008){try{ws.close(code,'connection closed');}catch{}}
 accept(ws){ws.serializeAttachment({room:this.room,stage:'pending',expires:now()+LIMIT.authMs,seq:0,tokens:LIMIT.burst,at:now()});}
 async schedule(){
  const state=await this.io.get();let next=state?.expires||Infinity;
  for(const ws of this.sockets()){const a=this.attached(ws);if(a?.stage==='pending')next=Math.min(next,a.expires);}
  if(Number.isFinite(next))await this.io.alarm(Math.max(next,now()+1));else await this.io.clearAlarm();
 }
 authenticated(role){return this.sockets().find(w=>{const a=this.attached(w);return a?.stage==='auth'&&a.role===role;});}
 async endRoom(state,code=1000){
  if(state?.closed)return;
  if(state)await this.io.put({room:this.room,closed:true,expires:now()+LIMIT.tombstoneMs});
  for(const ws of this.sockets()){try{ws.serializeAttachment({room:this.room,stage:'closed'});}catch{}this.close(ws,code);}
  await this.schedule();
 }
 async onMessage(ws,msg){
  const a=this.attached(ws);if(!a||a.room!==this.room||a.stage==='closed')return this.close(ws);
  if(typeof msg!=='string'||msg.length>LIMIT.maxEnvelope)return this.reject(ws,a);
  let x;try{x=JSON.parse(msg);}catch{return this.reject(ws,a);}
  if(a.stage==='pending'){
   if(now()>a.expires||msg.length>512||x?.op!=='auth'||x.room!==this.room||!roomOK(x.room)||!sideOK(x.role)||!hashOK(x.token))return this.reject(ws,a);
   const role=x.role,proof=await digest(x.token);let state=await this.io.get();
   if(state?.closed||state&&state.expires<=now())return this.reject(ws,a);
   if(role==='host'){
    // Immutable, one-use room. Catch duplicate host registrations.
    if(state||this.authenticated('host')||!hashOK(x.guestHash))return this.reject(ws,a);
    state={room:this.room,guestHash:x.guestHash,expires:now()+LIMIT.lobbyMs,closed:false,joined:false};await this.io.put(state);
   }else{
    if(!state||state.joined||!this.authenticated('host')||this.authenticated('guest')||!equal(proof,state.guestHash))return this.reject(ws,a);
    state={room:this.room,closed:false,joined:true,expires:now()+LIMIT.gameMs};await this.io.put(state);
   }
   ws.serializeAttachment({...a,stage:'auth',role,seq:0,hello:false,tokens:LIMIT.burst,at:now()});
   this.send(ws,{op:'registered',role});
   if(role==='guest'){const host=this.authenticated('host');if(!host||!this.send(ws,{op:'peer_ready'})||!this.send(host,{op:'peer_ready'}))return this.endRoom(state,1011);}
   await this.schedule();return;
  }
  const state=await this.io.get();
  if(!state||state.closed||!state.joined||state.expires<=now())return this.reject(ws,a);
  const peer=this.authenticated(a.role==='host'?'guest':'host');if(!peer)return this.endRoom(state,1011);
  if(x?.op==='hello'){
   if(a.hello||Object.keys(x).length!==4||x.role!==a.role||typeof x.challenge!=='string'||!/^[A-Za-z0-9_-]{22}$/.test(x.challenge)||!hashOK(x.proof))return this.reject(ws,a);
   ws.serializeAttachment({...a,hello:true});
   if(!this.send(peer,{op:'hello',role:x.role,challenge:x.challenge,proof:x.proof}))await this.endRoom(state,1011);return;
  }
  if(!a.hello||!this.attached(peer)?.hello)return this.reject(ws,a);
  const t=now(),tokens=Math.min(LIMIT.burst,a.tokens+Math.max(0,t-a.at)*LIMIT.refillPerMs);
  if(tokens<1||x?.op!=='cipher'||Object.keys(x).length!==3||!Number.isInteger(x.seq)||x.seq!==a.seq+1||x.seq>LIMIT.maxSeq||typeof x.ct!=='string'||x.ct.length<23||x.ct.length>13355||!/^[A-Za-z0-9_-]+$/.test(x.ct))return this.reject(ws,a);
  const other=peer;
  ws.serializeAttachment({...a,seq:x.seq,tokens:tokens-1,at:t});
  // Send only ciphertext + sequence, never arbitrary fields.
  if(!this.send(other,{op:'cipher',seq:x.seq,ct:x.ct}))await this.endRoom(state,1011);
 }
 async reject(ws,a){
  if(a?.stage==='auth'){const s=await this.io.get();return this.endRoom(s,1008);}
  try{ws.serializeAttachment({room:this.room,stage:'closed'});}catch{}this.close(ws,1008);await this.schedule();
 }
 async onClose(ws){
  const a=this.attached(ws);if(a?.stage==='auth'){const s=await this.io.get();await this.endRoom(s,1000);}
  else await this.schedule();
 }
 async onAlarm(){
  const s=await this.io.get(),t=now();
  if(s&&s.expires<=t){
    if(s.closed){await this.io.del();await this.io.clearAlarm();return;}
    await this.endRoom(s,1000);return;
  }
  for(const w of this.sockets()){const a=this.attached(w);if(a?.stage==='pending'&&a.expires<=t){try{w.serializeAttachment({room:this.room,stage:'closed'});}catch{}this.close(w);}}
  await this.schedule();
 }
}
