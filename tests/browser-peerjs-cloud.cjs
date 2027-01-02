'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,headless:true,args:['--no-sandbox']});
 const base=process.env.CHAOS_TEST_URL||'http://127.0.0.1:8822/dist/';
 const open=async(hash='')=>{const c=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});const p=await c.newPage();p.on('pageerror',e=>console.log('browser error type:',e.name));await p.goto(base+hash);return p;};
 const h=await open();assert.equal(await h.evaluate(()=>typeof Peer),'function');await h.locator('#mode').selectOption('online');await h.locator('#cloud-host-room').click();
 await h.waitForFunction(()=>!document.querySelector('#rtc-out-box').hidden||document.querySelector('#rtc-diag-text').value.includes('失敗: broker_'),{},{timeout:25000});
 fs.mkdirSync('one-link-shots',{recursive:true});
 let evidence={host:await h.locator('#rtc-diag-text').inputValue()};
 if(await h.locator('#rtc-out-box').isVisible()){
   const link=new URL(await h.locator('#room-link').inputValue());assert.match(link.hash,/^#room=chaos-[a-f0-9]{32}$/);
   // Only synthetic test IDs; no user SDP/address/ID in output or artifact.
   const g=await open(link.hash);
   await h.waitForFunction(()=>!document.querySelector('#game-panel').hidden||/失敗: (?!なし)/.test(document.querySelector('#rtc-diag-text').value),{},{timeout:45000}).catch(()=>{});
   evidence={host:await h.locator('#rtc-diag-text').inputValue(),guest:await g.locator('#rtc-diag-text').inputValue(),game:await h.locator('#game-panel').isVisible()&&await g.locator('#game-panel').isVisible()};
 }else evidence.game=false;
 for(const value of Object.values(evidence))if(typeof value==='string')assert.doesNotMatch(value,/chaos-[a-f0-9]{32}|#room=|a=candidate:|(?:\d{1,3}\.){3}\d{1,3}/);
 fs.writeFileSync('one-link-shots/cloud-actual.json',JSON.stringify(evidence,null,2));
 console.log(JSON.stringify(evidence,null,2));
 await browser.close();
})().catch(e=>{console.error(e.name,e.message);process.exit(1)});
