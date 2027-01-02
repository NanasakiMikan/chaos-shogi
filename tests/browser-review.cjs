'use strict';
// Full post-game review, real R9 WASM worker and UI test in Chromium.
// Run with local built Pages artifact and PLAYWRIGHT Chromium installation.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const base=process.env.CHAOS_TEST_URL||'http://127.0.0.1:8768/dist/';
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base);
  const sf=await page.evaluate(()=>ChaosBalanced.records.find(r=>Chaos.parse(r.sfen).t===1));
  await page.goto(base+'?seed='+sf.seed+'&side=b');
  assert.equal(await page.locator('#level').inputValue(),'strong');
  await page.locator('#level').selectOption('expert');await page.locator('#time-control').selectOption('30s');
  await page.reload();assert.equal(await page.locator('#level').inputValue(),'expert');assert.equal(await page.locator('#time-control').inputValue(),'30s');
  await page.locator('#mode').selectOption('local');await page.locator('#start-game').click();
  const initial=await page.evaluate(sf=>Chaos.parse(sf),sf.sfen);
  const line=await page.evaluate(s=>{
    const pick=(pos)=>Chaos.legal(pos).find(m=>m.from>=0&&!m.prom&&!Chaos.legal(pos).some(q=>q.from===m.from&&q.to===m.to&&q.prom));
    const m1=pick(s),s1=Chaos.apply(s,m1),m2=pick(s1),alt=Chaos.legal(s).find(m=>m.from>=0&&!m.prom&&(m.from!==m1.from||m.to!==m1.to)&&!Chaos.legal(s).some(q=>q.from===m.from&&q.to===m.to&&q.prom));
    return {m1,m2,alt};
  },initial);
  const board=()=>page.locator('#board .sq').evaluateAll(xs=>xs.sort((a,b)=>Number(a.dataset.square)-Number(b.dataset.square)).map(x=>x.getAttribute('aria-label').split('、')[0]));
  const clickMove=async m=>{
    await page.locator('[data-square="'+m.from+'"]').click();await page.locator('[data-square="'+m.to+'"]').click();
  };
  const board0=await board();await clickMove(line.m1);const board1=await board();await clickMove(line.m2);const board2=await board();
  assert.equal(await page.locator('#review-panel').isVisible(),false);assert.equal(await page.locator('#undo').isVisible(),false);
  await page.locator('#resign').click();await page.locator('#confirm button[value=yes]').click();
  assert.equal(await page.locator('#review-panel').isVisible(),true);assert.deepEqual(await board(),board0);
  const log=await page.locator('#moves').innerText();
  await page.waitForFunction(()=>/最強AIで評価 3 \/ 3/.test(document.querySelector('#review-progress').textContent),{},{timeout:60000});
  assert.equal(await page.locator('#review-chart circle').count(),3);
  await page.locator('#review-next').click();assert.deepEqual(await board(),board1);
  await page.locator('#review-last').click();assert.deepEqual(await board(),board2);
  await page.locator('#review-first').click();assert.deepEqual(await board(),board0);
  await clickMove(line.alt);const branch=await board();assert.notDeepEqual(branch,board1);
  await page.waitForFunction(()=>/変化局面を検討中/.test(document.querySelector('#review-branch').textContent),{},{timeout:60000});
  await page.locator('#review-prev').click();assert.deepEqual(await board(),board0);
  await page.locator('#review-next').click();assert.deepEqual(await board(),branch);
  await page.locator('#review-chart [data-ply="1"]').click();assert.deepEqual(await board(),board1);
  assert.equal(await page.locator('#moves').innerText(),log);
  assert.equal(await page.locator('#status').innerText(),'後手の勝ち');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  if(process.env.CHAOS_REVIEW_SHOT)await page.screenshot({path:process.env.CHAOS_REVIEW_SHOT,fullPage:true});
  console.log('PASS: real R9-long post-game evaluations, 3 points, variation evaluation, graph/mainline/navigation, immutable result, mobile viewport and persisted options.');
  await page.locator('#settings').click();await page.locator('#mode').selectOption('ai');await page.locator('#level').selectOption('strong');await page.locator('#time-control').selectOption('fischer');
  await page.locator('#start-game').click();await clickMove(line.m1);
  await page.locator('#undo').click();assert.equal(await page.locator('#moves li').count(),0);assert.deepEqual(await board(),board0);assert.match(await page.locator('#undo').innerText(),/残り2回/);
  await page.waitForTimeout(6000);assert.equal(await page.locator('#moves li').count(),0);
  await clickMove(line.m1);await page.waitForFunction(()=>document.querySelectorAll('#moves li').length===2,{},{timeout:12000});
  await page.locator('#undo').click();assert.equal(await page.locator('#moves li').count(),0);assert.deepEqual(await board(),board0);assert.match(await page.locator('#undo').innerText(),/残り1回/);
  await page.locator('#resign').click();await page.locator('#confirm button[value=yes]').click();assert.equal(await page.locator('#review-panel').isVisible(),true);
  assert.equal(await page.locator('#status').innerText(),'AIの勝ち');assert.deepEqual(errors,[]);
  console.log('PASS: real AI takeback before reply/after 2 plies, stale reply canceled, AI resignation opens review; zero page errors.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
