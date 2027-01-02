'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,headless:true,args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
 // Real browser, DOM and transport between two tabs via BroadcastChannel;
 // replace ONLY the external PeerServer/WebRTC adapter with a test model.
 await context.addInitScript(()=>{
  const safePc=()=>({iceGatheringState:'complete',iceConnectionState:'completed',connectionState:'connected',signalingState:'stable',addEventListener(){},close(){},getStats:async()=>new Map()});
  class Connection {
   constructor(owner,id,opts){this.owner=owner;this.peer=id;this.label=opts.label;this.metadata=opts.metadata;this.serialization=opts.serialization;this.open=false;this.events={};this.peerConnection=safePc();}
   on(k,fn){(this.events[k]??=[]).push(fn);}
   emit(k,v){for(const f of this.events[k]??[])f(v);}
   send(data){if(!this.open)throw Error('not open');this.owner.post({type:'data',to:this.peer,data});}
   close(remote=false){if(this.closed)return;this.closed=true;this.open=false;if(!remote)this.owner.post({type:'close',to:this.peer});this.emit('close');}
  }
  class MockPeer{
   constructor(id,opts){this.id=id;this.events={};this.conns=new Map();this.bc=new BroadcastChannel('test-chaos-one-link');this.opts=opts;window.mockPeer=this;
    this.bc.onmessage=e=>{const x=e.data;if(x.to!==id)return;
      if(x.type==='connect'){const c=new Connection(this,x.from,x.opts);this.conns.set(x.from,c);this.emit('connection',c);if(c.closed)return;this.post({type:'ack',to:x.from});c.open=true;c.emit('open');}
      else {const c=this.conns.get(x.from);if(!c)return;if(x.type==='ack'){c.open=true;c.emit('open');}else if(x.type==='data')c.emit('data',x.data);else if(x.type==='close')c.close(true);}
    };
    setTimeout(()=>this.emit('open',id),20);
   }
   on(k,fn){(this.events[k]??=[]).push(fn);}
   emit(k,v){for(const f of this.events[k]??[])f(v);}
   post(x){this.bc.postMessage({...x,from:this.id});}
   connect(id,opts){const c=new Connection(this,id,opts);this.conns.set(id,c);this.post({type:'connect',to:id,opts});return c;}
   destroy(){for(const c of this.conns.values())c.close();this.bc.close();this.emit('close');}
  }
  Object.defineProperty(window,'Peer',{configurable:true,get:()=>MockPeer,set:p=>{window.actualPeer=p;}});
  Object.defineProperty(navigator,'share',{configurable:true,value:async x=>{window.sharePayload=x;}});
 });
 const base=process.env.CHAOS_TEST_URL||'http://127.0.0.1:8823/dist/';
 const open=async(suffix='')=>{const p=await context.newPage();p.on('pageerror',e=>{throw e;});await p.goto(base+suffix);return p;};
 const fixture=await open();
 const r=await fixture.evaluate(()=>{
  const r=ChaosBalanced.records.find(x=>Chaos.parse(x.sfen).t===1),s=Chaos.parse(r.sfen),ms=[];
  let p=s;for(let i=0;i<6;i++){const legal=Chaos.legal(p),m=legal.find(x=>x.from>=0&&!x.prom&&!legal.some(q=>q.from===x.from&&q.to===x.to&&q.prom));if(!m)throw Error('fixture');ms.push(m);p=Chaos.apply(p,m);}
  return {seed:r.seed,moves:ms};
 });
 await fixture.close();const h=await open('?seed='+r.seed+'&side=b');
 await h.locator('#mode').selectOption('online');await h.locator('#time-control').selectOption('30s');await h.locator('#cloud-host-room').tap();
 await h.locator('#room-link').waitFor();const link=new URL(await h.locator('#room-link').inputValue());assert.match(link.hash,/^#room=chaos-[a-f0-9]{32}$/);
 assert.equal(await h.locator('#rtc-out').inputValue(),'');assert.equal(await h.evaluate(()=>typeof actualPeer),'function');
 await h.locator('#share-room-link').tap();assert.equal(await h.evaluate(()=>sharePayload.url),link.href);
 fs.mkdirSync('one-link-shots',{recursive:true});
 // No private room ID in screenshot evidence: obscure the input value.
 await h.locator('#room-link').evaluate(x=>x.style.filter='blur(7px)');
 await h.screenshot({path:'one-link-shots/host-one-link.png',fullPage:true});
 const g=await open(link.hash);await h.locator('#game-panel').waitFor();await g.locator('#game-panel').waitFor();
 assert.equal(await g.evaluate(()=>location.hash),'');assert.equal(await g.locator('#time-control').inputValue(),'30s');
 const board=p=>p.locator('#board .sq').evaluateAll(xs=>xs.sort((a,b)=>Number(a.dataset.square)-Number(b.dataset.square)).map(x=>x.getAttribute('aria-label').split('、')[0]));
 assert.deepEqual(await board(h),await board(g));
 for(let i=0;i<6;i++){const p=i%2?g:h,m=r.moves[i];await p.locator('[data-square="'+m.from+'"]').tap();await p.locator('[data-square="'+m.to+'"]').tap();
   await h.waitForFunction(n=>document.querySelectorAll('#moves li').length===n,i+1);await g.waitForFunction(n=>document.querySelectorAll('#moves li').length===n,i+1);assert.deepEqual(await board(h),await board(g));}
 assert.match(await h.locator('#game-diag-text').inputValue(),/経路: peer_cloud/);assert.match(await g.locator('#game-diag-text').inputValue(),/DataChannel: open/);
 await h.screenshot({path:'one-link-shots/host-after-six.png',fullPage:true});
 await g.screenshot({path:'one-link-shots/guest-after-six.png',fullPage:true});
 await g.locator('#resign').tap();await g.locator('#confirm button[value=yes]').tap();
 await h.waitForFunction(()=>document.querySelector('#result').textContent.includes('投了'));
 assert.match(await h.locator('#result').innerText(),/投了/);
 await h.locator('#swap').tap();if(await h.locator('#confirm').isVisible())await h.locator('#confirm button[value=yes]').tap();
 await h.waitForFunction(()=>document.querySelectorAll('#moves li').length===0);await g.waitForFunction(()=>document.querySelectorAll('#moves li').length===0);
 assert.deepEqual(await board(h),await board(g));await browser.close();
 console.log('PASS real Chromium 390, local vendored client loaded, simulated Peer service via actual BroadcastChannel, one-link auto join, six synchronized legal plies, host time, resignation and rematch.');
})().catch(e=>{console.error(e);process.exit(1)});
