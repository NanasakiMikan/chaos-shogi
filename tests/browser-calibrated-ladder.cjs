'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const base=process.env.CHAOS_TEST_URL||'http://127.0.0.1:8768/dist/';
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});
try {
 for(const level of ['lo900','lo100','hi100','hi1000','expert']){
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{window.__requests=[];window.__moves=[];const Base=window.Worker;window.Worker=class extends Base{constructor(...args){super(...args);this.addEventListener('message',e=>window.__moves.push(e.data));}postMessage(q,...rest){window.__requests.push(q);return super.postMessage(q,...rest)}};});
  await page.goto(base);
  const levels=await page.locator('#level option').allTextContents();
  assert.ok(levels.some(n=>n.includes('レベル21')));assert.ok(!levels.some(n=>/レベル2[2-9]/.test(n)));
  const info=await page.evaluate(level=>({profile:ChaosProfiles[level],position:ChaosBalanced.records.find(r=>r.sfen.split(' ')[1]==='b'&&Chaos.legal(Chaos.parse(r.sfen)).length>3)}),level);
  // CPU has first move (human is gote). Existing warmup does not start game or clock.
  await page.goto(base+'?seed='+info.position.seed+'&side=w');await page.locator('#level').selectOption(level);await page.locator('#time-control').selectOption('30s');
  await page.locator('#start-game').click();await page.waitForFunction(()=>window.__moves.some(q=>q?.engine),{}, {timeout:95000});
  const q=await page.evaluate(()=>({req:window.__requests.find(q=>q?.s&&q?.level),move:window.__moves.find(q=>q?.engine)}));
  assert.equal(q.req.level,level);assert.ok(q.req.budgetMs<=info.profile.timeMs);
  assert.equal(q.move.engine,'sekirei-r9-long');assert.ok(!q.move.error);
  const legal=await page.evaluate(({sf,move})=>Chaos.legal(Chaos.parse(sf)).some(m=>m.from===move.from&&m.to===move.to&&m.p===move.p&&m.prom===move.prom),{sf:info.position.sfen,move:q.move.move});
  assert.ok(legal);assert.ok(q.move.nodes<=info.profile.nodeLimit+128,JSON.stringify({level,nodes:q.move.nodes,limit:info.profile.nodeLimit}));
  if(level==='expert'){assert.equal(info.profile.timeMs,1000);assert.equal(info.profile.softMs,1000);assert.ok(q.move.elapsedMs<=1250);}
  assert.deepEqual(errors,[]);console.log(JSON.stringify({level,budget:q.req.budgetMs,nodeLimit:info.profile.nodeLimit,actualNodes:q.move.nodes,elapsedMs:q.move.elapsedMs,legal}));
  await page.close();
 }
 const page=await browser.newPage();await page.goto(base);await page.evaluate(()=>localStorage.setItem('chaos-shogi-settings-v1',JSON.stringify({level:'hi1600',time:'10s'})));await page.reload();assert.equal(await page.locator('#level').inputValue(),'expert');assert.equal(await page.locator('#time-control').inputValue(),'10s');
 await page.close();console.log('PASS calibrated ladder real worker, legal moves, budgets, old upper selection migration');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
