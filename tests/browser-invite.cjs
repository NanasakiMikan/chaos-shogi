'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,headless:true,args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
 // Mock only ICE peer gathering and connection. BroadcastChannel, URL
 // fragment processing, DOM, tap interactions and Web Share are browser real.
 await context.addInitScript(()=>{
  globalThis.applied=[];
  globalThis.RTCPeerConnection=class{
   constructor(){this.iceGatheringState='complete';this.connectionState='new';}
   createDataChannel(){return {label:'chaos-v2',readyState:'connecting',close(){}};}
   async createOffer(){return {type:'offer',sdp:'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\na=candidate:1 1 udp 100 test.local 9000 typ host\r\n'};}
   async createAnswer(){return {type:'answer',sdp:'v=0\r\no=- 3 4 IN IP4 127.0.0.1\r\na=candidate:1 1 udp 100 test.local 9000 typ host\r\n'};}
   async setLocalDescription(d){this.localDescription=d;}
   async setRemoteDescription(d){applied.push(d);}
   close(){}
  };
 });
 const base=process.env.CHAOS_TEST_URL||'http://127.0.0.1:8816/dist/';
 const open=async(hash='')=>{const p=await context.newPage();p.on('pageerror',e=>{throw e;});await p.goto(base+hash);await p.locator('#setup-panel').waitFor();return p;};
 const h=await open();await h.locator('#mode').selectOption('online');await h.locator('#host-room').click();await h.locator('#room-link').waitFor();
 const offer=new URL(await h.locator('#room-link').inputValue());assert.ok(offer.hash.startsWith('#invite='));
 fs.mkdirSync('invite-shots',{recursive:true});await h.screenshot({path:'invite-shots/host.png',fullPage:true});
 const g=await open(offer.hash);assert.equal(await g.evaluate(()=>location.hash),'');
 await g.locator('#join-link').waitFor();assert.equal(await g.locator('#rtc-out').inputValue(),'');await g.screenshot({path:'invite-shots/guest.png',fullPage:true});
 await g.locator('#join-link').click();await g.locator('#room-link').waitFor();
 const answer=new URL(await g.locator('#room-link').inputValue());assert.ok(answer.hash.startsWith('#answer='));
 await g.screenshot({path:'invite-shots/answer.png',fullPage:true});
 const a=await open(answer.hash);
 await a.waitForFunction(()=>document.querySelector('#room-status').textContent.includes('元の招待タブへ応答を送りました'));
 assert.equal(await a.evaluate(()=>location.hash),'');assert.equal(await h.evaluate(()=>applied.length),1);
 assert.equal(await h.evaluate(()=>applied[0].type),'answer');
 assert.equal(await h.locator('#game-panel').isVisible(),false);
 await a.screenshot({path:'invite-shots/relay.png',fullPage:true});
 const d=await open(answer.hash);await d.waitForFunction(()=>document.querySelector('#room-status').textContent.includes('応答リンクを貼り付け'));
 assert.equal(await h.evaluate(()=>applied.length),1);assert.equal(await d.locator('#copy-received-link').isVisible(),true);
 assert.equal(await d.evaluate(()=>document.documentElement.scrollWidth),390);
 await d.screenshot({path:'invite-shots/fallback.png',fullPage:true});
 await browser.close();
 console.log('PASS Chromium 390: real BroadcastChannel, invite/answer URL fragments, explicit guest tap, host nonce route exactly once, hash removed, duplicate fallback, no game start before transport.');
})().catch(e=>{console.error(e);process.exit(1)});
