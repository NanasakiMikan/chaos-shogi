import {DurableObject} from 'cloudflare:workers';
import {RoomCore,LIMIT} from './room-core.mjs';
const originOK=(request,env)=>request.headers.get('Origin')===(env.ALLOWED_ORIGIN||'https://nanasakimikan.github.io');
const roomFrom=request=>new URL(request.url).pathname.match(/^\/r\/([a-f0-9]{32})$/)?.[1];
const refuse=(status=400)=>new Response('relay unavailable',{status,headers:{'Cache-Control':'no-store'}});
export default {
 async fetch(request,env){
  const room=roomFrom(request);
  if(!room||request.method!=='GET'||request.headers.get('Upgrade')?.toLowerCase()!=='websocket'||!originOK(request,env)||new URL(request.url).search)return refuse(403);
  return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request);
 }
};
export class GameRoom extends DurableObject{
 constructor(ctx,env){super(ctx,env);this.ctx=ctx;this.env=env;this.core=null;}
 use(room){
  if(!this.core)this.core=new RoomCore({
   sockets:()=>this.ctx.getWebSockets(),
   get:()=>this.ctx.storage.get('room'),
   put:v=>this.ctx.storage.put('room',v),
   del:()=>this.ctx.storage.delete('room'),
   alarm:t=>this.ctx.storage.setAlarm(t),
   clearAlarm:()=>this.ctx.storage.deleteAlarm()
  },room);
  return this.core;
 }
 async fetch(request){
  const room=roomFrom(request);
  if(!room||!originOK(request,this.env)||request.headers.get('Upgrade')?.toLowerCase()!=='websocket'||new URL(request.url).search)return refuse(403);
  const core=this.use(room);
  return core.run(async()=>{
   const state=await this.ctx.storage.get('room');
   if(state?.closed||state?.joined||state&&state.expires<=Date.now()||this.ctx.getWebSockets().length>=LIMIT.pending)return refuse(409);
   const pair=new WebSocketPair(),client=pair[0],server=pair[1];
   this.ctx.acceptWebSocket(server);core.accept(server);await core.schedule();
   return new Response(null,{status:101,webSocket:client});
  });
 }
 async webSocketMessage(ws,msg){const a=ws.deserializeAttachment();if(!a?.room)return ws.close(1008);const c=this.use(a.room);await c.run(()=>c.onMessage(ws,msg));}
 async webSocketClose(ws,code){const a=ws.deserializeAttachment();if(a?.room){const c=this.use(a.room);await c.run(()=>c.onClose(ws));}try{ws.close(code===1006?1000:code,'connection closed');}catch{}}
 async webSocketError(ws){const a=ws.deserializeAttachment();if(a?.room){const c=this.use(a.room);await c.run(()=>c.onClose(ws));}try{ws.close(1011);}catch{}}
 async alarm(){const state=await this.ctx.storage.get('room'),room=state?.room||this.ctx.getWebSockets().map(w=>w.deserializeAttachment()?.room).find(Boolean);if(room){const c=this.use(room);await c.run(()=>c.onAlarm());}}
}
