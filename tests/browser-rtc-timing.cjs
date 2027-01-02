'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,headless:true,args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
 await context.addInitScript(()=>{
  const hc='a=candidate:1 1 udp 100 test-host.local 9000 typ host\r\n',sc='a=candidate:2 1 udp 99 203.0.113.5 9001 typ srflx\r\n';
  globalThis.RTCPeerConnection=class{
   constructor(){globalThis.pc=this;this.iceGatheringState='gathering';this.iceConnectionState='new';this.connectionState='new';this.signalingState='stable';}
   createDataChannel(){return {readyState:'connecting',label:'chaos-v2',close(){}};}
   async createOffer(){return {type:'offer',sdp:'v=0\r\n'+hc+sc};}
   async createAnswer(){return {type:'answer',sdp:'v=0\r\n'+hc+(sessionStorage.getItem('hostOnly')?'':sc)};}
   async setLocalDescription(d){this.localDescription=d;}
   async setRemoteDescription(d){this.remoteDescription=d;this.iceConnectionState='checking';this.connectionState='connecting';this.oniceconnectionstatechange?.();}
   close(){this.connectionState='closed';this.iceConnectionState='closed';}
  };
 });
 const base=process.env.CHAOS_TEST_URL||'http://127.0.0.1:8820/dist/';
 const open=async(hash='')=>{const p=await context.newPage();p.on('pageerror',e=>{throw e;});await p.goto(base+hash);return p;};
 const h=await open();await h.locator('#mode').selectOption('online');await h.locator('#host-room').click();
 await h.locator('#room-link').waitFor();
 const offer=new URL(await h.locator('#room-link').inputValue());const g=await open(offer.hash);
 await g.locator('#join-link').click();await g.locator('#room-link').waitFor();
 const diag=await g.locator('#rtc-diag-text').inputValue(),dt=Number(diag.match(/answer_sent_ready@(\d+)/)[1]);
 assert.ok(dt<3000,'srflx answer produced in <3s: '+dt);assert.match(diag,/policy: early_srflx/);assert.match(diag,/ICE gathering: gathering/);
 const frozen=await g.locator('#room-link').inputValue();
 await g.evaluate(()=>{pc.localDescription.sdp+='a=candidate:3 1 udp 98 203.0.113.7 9002 typ srflx\r\n';pc.onicecandidate();pc.iceConnectionState='disconnected';pc.connectionState='failed';pc.onconnectionstatechange();});
 assert.equal(await g.locator('#room-link').inputValue(),frozen);assert.match(await g.locator('#rtc-diag-text').inputValue(),/早期障害: peer_failed/);
 await g.locator('#rtc-diag').evaluate(e=>e.open=true);
 fs.mkdirSync('rtc-timing-shots',{recursive:true});await g.screenshot({path:'rtc-timing-shots/guest-failure-grace.png',fullPage:true});
 const a=await open(new URL(frozen).hash);await a.waitForFunction(()=>document.querySelector('#room-status').textContent.includes('元の招待タブへ応答を送りました'));
 assert.match(await h.locator('#rtc-diag-text').inputValue(),/経路: broadcast/);
 await g.locator('#leave-room').click();if(await g.locator('#confirm').isVisible())await g.locator('#confirm button[value=yes]').click();assert.equal(await g.locator('#rtc-out-box').isVisible(),false);
 const b=await open(offer.hash);await b.evaluate(()=>sessionStorage.setItem('hostOnly','1'));
 await b.locator('#join-link').click();await b.locator('#room-link').waitFor();
 const hostOnlyDiag=await b.locator('#rtc-diag-text').inputValue(),dt2=Number(hostOnlyDiag.match(/answer_sent_ready@(\d+)/)[1]);
 assert.ok(dt2>=1700&&dt2<3500,'host-only answer after short wait: '+dt2);assert.match(hostOnlyDiag,/policy: early_host/);
 fs.writeFileSync('rtc-timing-shots/verification.txt',JSON.stringify({srflxMs:dt,hostOnlyMs:dt2,transport:'mock',browser:'real Chromium, actual BroadcastChannel, DOM and timers',frozen:true,graceRetained:true,manualCancel:true},null,2)+'\n');
 console.log('PASS browser timing, actual browser timers, BC and DOM; mocked RTC: '+dt+'ms srflx, '+dt2+'ms host-only; frozen link retained on pre-open peer failed, cancel cleared.');
 await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
