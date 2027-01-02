(function(root){
'use strict';
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true}),MAX_PLAIN=10000,MAX_SEQ=20000;
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
function b64(bytes){let out='';for(let i=0;i<bytes.length;i+=3){const v=(bytes[i]<<16)|((bytes[i+1]||0)<<8)|(bytes[i+2]||0);out+=alphabet[v>>>18]+alphabet[(v>>>12)&63]+(i+1<bytes.length?alphabet[(v>>>6)&63]:'')+(i+2<bytes.length?alphabet[v&63]:'');}return out;}
function un64(s){
 if(typeof s!=='string'||!/^[A-Za-z0-9_-]+$/.test(s)||s.length%4===1)throw Error('base64');
 let v=0,bits=0,a=[];for(const c of s){v=(v<<6)|alphabet.indexOf(c);bits+=6;if(bits>=8){bits-=8;a.push((v>>>bits)&255);}}
 const out=Uint8Array.from(a);if(b64(out)!==s)throw Error('base64 canonical');return out;
}
const roomOK=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const sideOK=x=>x==='host'||x==='guest';
const other=role=>role==='host'?'guest':'host';
const seqOK=x=>Number.isInteger(x)&&x>=1&&x<=MAX_SEQ;
function newInvite(crypto=root.crypto){
 const room=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
 return {room,secret:b64(crypto.getRandomValues(new Uint8Array(32)))};
}
function parseInvite(hash){
 const m=typeof hash==='string'&&hash.match(/^#ws=([a-f0-9]{32})\.([A-Za-z0-9_-]{43})$/);if(!m||un64(m[2]).length!==32)throw Error('invite');
 return {room:m[1],secret:m[2]};
}
function inviteLink(base,invite){const u=new URL(base);u.hash='ws='+invite.room+'.'+invite.secret;return u.href;}
function nonce(seq){if(!seqOK(seq))throw Error('sequence');const out=new Uint8Array(12);new DataView(out.buffer).setUint32(8,seq,false);return out;}
function aad(room,role,seq){return enc.encode('chaos-shogi-relay-v1|'+room+'|'+role+'|'+seq);}
async function session(invite,role,crypto=root.crypto){
 if(!roomOK(invite.room)||!sideOK(role))throw Error('session');
 const raw=un64(invite.secret);if(raw.length!==32)throw Error('key size');
 const sub=crypto.subtle,master=await sub.importKey('raw',raw,'HKDF',false,['deriveBits','deriveKey']),salt=enc.encode('chaos-relay-v1:'+invite.room);
 const params=purpose=>({name:'HKDF',hash:'SHA-256',salt,info:enc.encode(purpose)});
 const auth=async r=>b64(new Uint8Array(await sub.deriveBits(params('auth:'+r),master,256)));
 // Authenticate fresh per-connection transcript challenges. Even reopening
 // an old link or recording relay frames cannot reuse a session AES key.
 const hmac=await sub.deriveKey(params('hello-auth'),master,{name:'HMAC',hash:'SHA-256',length:256},false,['sign','verify']);
 const challenge=b64(crypto.getRandomValues(new Uint8Array(16)));
 const helloText=(r,c)=>enc.encode('chaos-relay-hello-v1|'+invite.room+'|'+r+'|'+c);
 const proof=b64(new Uint8Array(await sub.sign('HMAC',hmac,helloText(role,challenge))));
 const [token,guestToken]=await Promise.all([auth(role),role==='host'?auth('guest'):null]);
 const guestHash=guestToken?b64(new Uint8Array(await sub.digest('SHA-256',enc.encode(guestToken)))):null;
 let sendKey=null,recvKey=null,accepted=false;
 return {
  auth:role==='host'?{op:'auth',role,token,guestHash,room:invite.room}:{op:'auth',role,token,room:invite.room},
  hello:{op:'hello',role,challenge,proof},
  async acceptHello(x){
   if(accepted||x?.op!=='hello'||x.role!==other(role)||typeof x.challenge!=='string'||x.challenge.length!==22||un64(x.challenge).length!==16||typeof x.proof!=='string'||un64(x.proof).length!==32)throw Error('hello');
   if(!await sub.verify('HMAC',hmac,un64(x.proof),helloText(x.role,x.challenge)))throw Error('hello auth');
   const transcript=role==='host'?challenge+'.'+x.challenge:x.challenge+'.'+challenge;
   const k=r=>sub.deriveKey(params('cipher:'+r+':'+transcript),master,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
   [sendKey,recvKey]=await Promise.all([k(role),k(other(role))]);accepted=true;
  },
  async encrypt(data,seq){
   if(!accepted||typeof data!=='string')throw Error('plain text');const p=enc.encode(data);if(!p.length||p.length>MAX_PLAIN||!seqOK(seq))throw Error('plain size');
   const c=await sub.encrypt({name:'AES-GCM',iv:nonce(seq),additionalData:aad(invite.room,role,seq),tagLength:128},sendKey,p);
   return {op:'cipher',seq,ct:b64(new Uint8Array(c))};
  },
  async decrypt(envelope,expected){
   if(!accepted||envelope?.op!=='cipher'||envelope.seq!==expected||!seqOK(expected)||typeof envelope.ct!=='string'||envelope.ct.length>13355)throw Error('sequence');
   const c=un64(envelope.ct);if(c.length<17||c.length>MAX_PLAIN+16)throw Error('cipher size');
   const p=await sub.decrypt({name:'AES-GCM',iv:nonce(expected),additionalData:aad(invite.room,other(role),expected),tagLength:128},recvKey,c);
   return dec.decode(p);
  }
 };
}
const api={b64,un64,roomOK,sideOK,seqOK,newInvite,parseInvite,inviteLink,session};
if(typeof module==='object'&&module.exports)module.exports=api;else root.ChaosRelayCrypto=api;
})(globalThis);
