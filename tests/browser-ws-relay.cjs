'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,headless:true,args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
 await context.route('**/relay-config.js?*',r=>r.fulfill({contentType:'application/javascript',body:'globalThis.ChaosRelayURL="http://127.0.0.1:8828";'}));
 await context.addInitScript(()=>{Object.defineProperty(navigator,'share',{configurable:true,value:async x=>{window.sharePayload=x;}});});
 const base=process.env.CHAOS_TEST_URL||'http://127.0.0.1:8827/dist/';
 const open=async(suffix='')=>{const p=await context.newPage();p.on('pageerror',e=>{throw e;});await p.goto(base+suffix);return p;};
 const fixture=await open();
 const r=await fixture.evaluate(()=>{
  const r=ChaosBalanced.records.find(x=>Chaos.parse(x.sfen).t===1),s=Chaos.parse(r.sfen),ms=[];
  let p=s;for(let i=0;i<6;i++){const legal=Chaos.legal(p),m=legal.find(x=>x.from>=0&&!x.prom&&!legal.some(q=>q.from===x.from&&q.to===x.to&&q.prom));if(!m)throw Error('fixture');ms.push(m);p=Chaos.apply(p,m);}
  return {seed:r.seed,moves:ms};
 });
 await fixture.close();
 const h=await open('?seed='+r.seed+'&side=b');
 await h.locator('#mode').selectOption('online');await h.locator('#time-control').selectOption('30s');await h.locator('#ws-host-room').tap();
 await h.locator('#room-link').waitFor();
 const link=new URL(await h.locator('#room-link').inputValue());assert.match(link.hash,/^#ws=[a-f0-9]{32}\.[A-Za-z0-9_-]{43}$/);
 assert.equal(link.search,'');assert.equal(await h.locator('#rtc-out').inputValue(),'');
 await h.locator('#share-room-link').tap();assert.equal(await h.evaluate(()=>sharePayload.url),link.href);
 fs.mkdirSync('ws-relay-shots',{recursive:true});
 // Test-only synthetic key is hidden in screenshot evidence.
 await h.locator('#room-link').evaluate(x=>x.style.filter='blur(8px)');
 await h.screenshot({path:'ws-relay-shots/host-invitation.png',fullPage:true});
 const g=await open(link.hash);await h.locator('#game-panel').waitFor();await g.locator('#game-panel').waitFor();
 assert.equal(await g.evaluate(()=>location.hash),'');assert.equal(await g.locator('#time-control').inputValue(),'30s');
 const board=p=>p.locator('#board .sq').evaluateAll(xs=>xs.sort((a,b)=>Number(a.dataset.square)-Number(b.dataset.square)).map(x=>x.getAttribute('aria-label').split('、')[0]));
 assert.deepEqual(await board(h),await board(g));
 const secret=link.hash.split('.')[1];
 for(const p of [h,g]){const d=await p.locator('#game-diag-text').inputValue();assert.match(d,/ws_relay_e2e/);assert.match(d,/e2e_open/);assert.doesNotMatch(d,new RegExp(secret));}
 for(let i=0;i<6;i++){const p=i%2?g:h,m=r.moves[i];await p.locator('[data-square="'+m.from+'"]').tap();await p.locator('[data-square="'+m.to+'"]').tap();
 await h.waitForFunction(n=>document.querySelectorAll('#moves li').length===n,i+1);await g.waitForFunction(n=>document.querySelectorAll('#moves li').length===n,i+1);assert.deepEqual(await board(h),await board(g));}
 await h.screenshot({path:'ws-relay-shots/host-six-moves.png',fullPage:true});
 await g.screenshot({path:'ws-relay-shots/guest-six-moves.png',fullPage:true});
 const third=await open(link.hash);
 await third.waitForFunction(()=>/失敗: (?!なし)/.test(document.querySelector('#rtc-diag-text').value));
 assert.equal(await third.locator('#game-panel').isVisible(),false);assert.equal(await h.locator('#moves li').count(),6);
 await g.locator('#resign').tap();await g.locator('#confirm button[value=yes]').tap();
 await h.waitForFunction(()=>document.querySelector('#result').textContent.includes('投了'));
 await h.locator('#swap').tap();if(await h.locator('#confirm').isVisible())await h.locator('#confirm button[value=yes]').tap();
 await h.waitForFunction(()=>document.querySelectorAll('#moves li').length===0);await g.waitForFunction(()=>document.querySelectorAll('#moves li').length===0);
 assert.deepEqual(await board(h),await board(g));
 await h.locator('#settings').tap();if(await h.locator('#confirm').isVisible())await h.locator('#confirm button[value=yes]').tap();
 await h.locator('#setup-panel').waitFor();
 const stale=await open(link.hash);await stale.waitForFunction(()=>/失敗: (?!なし)/.test(document.querySelector('#rtc-diag-text').value));assert.equal(await stale.locator('#game-panel').isVisible(),false);
 await browser.close();
 console.log('PASS actual Chromium WebCrypto + actual ws local relay/2 pages, one-link auto guest, 6 synchronized legal plies, clocks, third/stale rejection, resignation/rematch, no key in diagnostic.');
})().catch(e=>{console.error(e);process.exit(1)});
