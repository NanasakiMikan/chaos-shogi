'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,headless:true,args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
 const base=process.env.CHAOS_TEST_URL||'http://127.0.0.1:8819/dist/';
 const page=await context.newPage();page.on('pageerror',e=>{throw e;});
 await page.goto(base);await page.locator('#mode').selectOption('online');await page.locator('#host-room').click();
 // Actual browser ICE/STUN; no injected RTC. Some cloud browsers cannot gather.
 await page.waitForFunction(()=>!document.querySelector('#rtc-out-box').hidden||document.querySelector('#room-status').textContent.includes('接続候補が0件')||document.querySelector('#room-status').textContent.includes('作れませんでした'),{},{timeout:35000});
 await page.locator('#rtc-diag').evaluate(e=>e.open=true);
 const diag=await page.locator('#rtc-diag-text').inputValue();
 assert.match(diag,/ICE gathering:/);assert.match(diag,/自端末候補:/);
 assert.doesNotMatch(diag,/a=candidate:|#invite=|#answer=|[a-f0-9]{32}|(?:\d{1,3}\.){3}\d{1,3}/);
 if(/失敗: no_local_candidates/.test(diag))assert.equal(await page.locator('#rtc-out-box').isVisible(),false);
 fs.mkdirSync('rtc-shots',{recursive:true});await page.screenshot({path:'rtc-shots/actual-ice.png',fullPage:true});
 fs.writeFileSync('rtc-shots/actual-ice.txt',diag+'\n');
 console.log('ACTUAL Chromium ICE diagnostic:\n'+diag);
 // Explicit mock to exercise failure after one host candidate and relay application.
 const mock=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
 await mock.addInitScript(()=>{
  Object.defineProperty(navigator,'clipboard',{value:{writeText:async x=>{globalThis.copied=x;}},configurable:true});
  globalThis.RTCPeerConnection=class{
   constructor(){globalThis.pc=this;this.iceGatheringState='complete';this.iceConnectionState='new';this.connectionState='new';this.signalingState='stable';}
   createDataChannel(){return {readyState:'connecting',label:'chaos-v2',close(){}};}
   async createOffer(){return {type:'offer',sdp:'v=0\r\na=candidate:1 1 udp 100 hidden-host.local 9000 typ host\r\n'};}
   async createAnswer(){return {type:'answer',sdp:'v=0\r\na=candidate:2 1 udp 100 203.0.113.45 9000 typ srflx raddr 192.168.13.81 rport 9090\r\n'};}
   async setLocalDescription(d){this.localDescription=d;}
   async setRemoteDescription(d){this.remoteDescription=d;this.iceConnectionState='checking';this.connectionState='connecting';this.oniceconnectionstatechange?.();}
   close(){this.connectionState='closed';this.iceConnectionState='closed';}
  };
 });
 const open=async(hash='')=>{const p=await mock.newPage();await p.goto(base+hash);return p;};
 const h=await open();await h.locator('#mode').selectOption('online');await h.locator('#host-room').click();
 const offer=new URL(await h.locator('#room-link').inputValue());const g=await open(offer.hash);
 await g.locator('#join-link').click();const answer=new URL(await g.locator('#room-link').inputValue());
 const a=await open(answer.hash);await a.waitForFunction(()=>document.querySelector('#room-status').textContent.includes('元の招待タブへ応答を送りました'));
 await h.evaluate(()=>{pc.onicecandidateerror({errorCode:701,errorText:'private 192.168.13.81'});pc.iceConnectionState='failed';pc.connectionState='failed';pc.oniceconnectionstatechange();});
 const result=await h.locator('#rtc-diag-text').inputValue();
 assert.match(result,/失敗: ice_failed/);assert.match(result,/経路: broadcast/);assert.match(result,/相手の適用済み候補: host=0 srflx=1/);assert.match(result,/701=1/);
 assert.doesNotMatch(result,/192\.168|203\.0\.113|hidden-host|#invite=|#answer=|[a-f0-9]{32}/);
 assert.equal(await h.locator('#rtc-out-box').isVisible(),false);
 await h.locator('#rtc-diag-copy').click();assert.equal(await h.evaluate(()=>copied),result);
 await h.screenshot({path:'rtc-shots/mock-ice-failed.png',fullPage:true});
 fs.writeFileSync('rtc-shots/mock-ice-failed.txt',result+'\n');
 console.log('PASS: real Chromium BroadcastChannel relay and diagnostic retention/copy with mocked ICE failure; no raw network identifiers.');
 await browser.close();
})().catch(e=>{console.error(e);process.exit(1);});
