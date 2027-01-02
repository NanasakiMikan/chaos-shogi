'use strict';
function normalize(raw){
 if(!raw)return '';
 const u=new URL(raw);
 if(u.protocol!=='https:'||!/^([a-z0-9-]+\.){2}workers\.dev$/.test(u.hostname)||u.port||u.username||u.password||u.search||u.hash||u.pathname!=='/')throw Error('invalid relay endpoint');
 return u.origin;
}
function generate(raw=process.env.CHAOS_WS_RELAY_URL){let endpoint='';try{endpoint=normalize(raw);}catch{console.warn('Invalid relay endpoint; WebSocket relay disabled.');}return ';globalThis.ChaosRelayURL='+JSON.stringify(endpoint)+';\n';}
module.exports={normalize,generate};
