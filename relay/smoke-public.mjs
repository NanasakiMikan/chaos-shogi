import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import WebSocket from 'ws';
const require=createRequire(import.meta.url),C=require('../docs/relay-crypto.js');
const endpoint=new URL(process.argv[2]);assert.equal(endpoint.protocol,'https:');assert.match(endpoint.hostname,/^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/);
const invite=C.newInvite(), url='wss://'+endpoint.host+'/r/'+invite.room, sockets=[];
async function connect(){
 const ws=new WebSocket(url,{origin:'https://nanasakimikan.github.io',handshakeTimeout:10000});
 sockets.push(ws);
 const messages=[];let waiter=null;
 ws.on('message',raw=>{const x=JSON.parse(String(raw));if(waiter){const w=waiter;waiter=null;w.resolve(x);}else messages.push(x);});
 await new Promise((resolve,reject)=>{ws.once('open',resolve);ws.once('error',reject);});
 return {send:x=>ws.send(JSON.stringify(x)),async take(op){
  const x=messages.length?messages.shift():await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{waiter=null;reject(Error('Timed out waiting for '+op));},10000);waiter={resolve:x=>{clearTimeout(timer);resolve(x);}};});
  assert.equal(x.op,op);return x;
 }};
}
try{
 const hs=await C.session(invite,'host'),gs=await C.session(invite,'guest');
 const h=await connect();h.send(hs.auth);await h.take('registered');
 const g=await connect();g.send(gs.auth);await g.take('registered');await Promise.all([h.take('peer_ready'),g.take('peer_ready')]);
 h.send(hs.hello);g.send(gs.hello);await Promise.all([h.take('hello').then(x=>hs.acceptHello(x)),g.take('hello').then(x=>gs.acceptHello(x))]);
 h.send(await hs.encrypt('synthetic relay smoke',1));assert.equal(await gs.decrypt(await g.take('cipher'),1),'synthetic relay smoke');
 g.send(await gs.encrypt('synthetic relay ACK',1));assert.equal(await hs.decrypt(await h.take('cipher'),1),'synthetic relay ACK');
 console.log('PASS: actual public Worker, two authorized clients, fresh E2E handshake and encrypted duplex messages.');
} finally{for(const ws of sockets)ws.close();}
