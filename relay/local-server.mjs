// Local test harness only. Production uses Worker + SQLite DO hibernation.
import http from 'node:http';
import {WebSocketServer} from 'ws';
import {RoomCore,LIMIT} from './room-core.mjs';
const rooms=new Map(),server=http.createServer((_q,r)=>{r.writeHead(404);r.end('not found');}),wss=new WebSocketServer({noServer:true,maxPayload:LIMIT.maxEnvelope});
const port=Number(process.env.LOCAL_RELAY_PORT||8828),origin=process.env.LOCAL_RELAY_ORIGIN||'http://127.0.0.1:8827';
function make(room){
 let state=null,timer=null;const sockets=new Set();
 const io={sockets:()=>[...sockets],get:async()=>state,put:async v=>{state=structuredClone(v);},del:async()=>{state=null;},
 alarm:async t=>{clearTimeout(timer);timer=setTimeout(()=>core.run(()=>core.onAlarm()).catch(()=>{}),Math.max(0,t-Date.now()));timer.unref();},
 clearAlarm:async()=>{clearTimeout(timer);timer=null;}};
 const core=new RoomCore(io,room);
 return {get state(){return state;},sockets,core};
}
server.on('upgrade',(req,socket,head)=>{
 const room=req.url?.match(/^\/r\/([a-f0-9]{32})$/)?.[1];
 if(!room||req.headers.origin!==origin){socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return;}
 const item=rooms.get(room)||make(room);rooms.set(room,item);
 item.core.run(async()=>{
  const s=item.state;
  if(s?.closed||s?.joined||s&&s.expires<=Date.now()||item.sockets.size>=LIMIT.pending){socket.end('HTTP/1.1 409 Conflict\r\nConnection: close\r\n\r\n');return;}
  wss.handleUpgrade(req,socket,head,ws=>{
   let attachment;ws.serializeAttachment=x=>{attachment=structuredClone(x);};ws.deserializeAttachment=()=>attachment;
   item.sockets.add(ws);item.core.accept(ws);void item.core.schedule();
   ws.on('message',(data,isBinary)=>item.core.run(()=>item.core.onMessage(ws,isBinary?data:data.toString('utf8'))).catch(()=>ws.close(1011)));
   ws.on('close',()=>{item.sockets.delete(ws);void item.core.run(()=>item.core.onClose(ws));});
   ws.on('error',()=>{try{ws.close(1011);}catch{};});
  });
 }).catch(()=>socket.destroy());
});
server.listen(port,'127.0.0.1',()=>console.log('Local relay test server ready'));
