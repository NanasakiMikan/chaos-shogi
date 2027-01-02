'use strict';
// Real Chromium/mobile touch and key focus. Inject only deterministic review
// worker scores and one legal mate fixture to isolate presentation behavior.
// Real WASM review is separately exercised by tests/browser-review.cjs.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const base=process.env.CHAOS_TEST_URL||'http://127.0.0.1:8768/dist/';
const shots=process.env.CHAOS_VICTORY_SHOTS||path.join(__dirname,'..','victory-shots');
fs.mkdirSync(shots,{recursive:true});
const seed=4294967001,fixture='4k4/9/4G4/9/9/9/9/9/4K4 b G 1';
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const errors=[];
  async function pageFor(reducedMotion='no-preference'){
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1,reducedMotion});
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/engine.js?*',async route=>{
      const response=await route.fetch(),body=await response.text();
      await route.fulfill({response,body:body+'\nChaosBalanced.records.push('+JSON.stringify({seed,sfen:fixture})+');'});
    });
    await page.addInitScript(()=>{
      const Real=window.Worker;
      window.Worker=class {
        constructor(url,opts){if(!String(url).includes('review-worker'))return new Real(url,opts);this.dead=false;}
        terminate(){this.dead=true;}
        postMessage(q){
          const emit=x=>setTimeout(()=>{if(!this.dead)this.onmessage?.({data:{token:q.token,...x}});},0);
          if(q.kind==='main'){emit({kind:'ready'});for(let i=0;i<=q.usiMoves.length;i++)emit({kind:'point',index:i,score:[100,-350,200][i%3]});}
          else if(q.kind==='branch')emit({kind:'branch',serial:q.serial,score:250});
        }
      };
    });
    return page;
  }
  const gestureMove=async(page,m)=>{
    if(m.from<0)await page.locator('.hand button:not(:disabled)').filter({hasText:'金'}).tap();
    else await page.locator('[data-square="'+m.from+'"]').tap();
    await page.locator('[data-square="'+m.to+'"]').tap();
    if(await page.locator('#promote').evaluate(x=>x.open))await page.locator('#promote button[value="'+(m.prom?'yes':'no')+'"]').tap();
  };
  // CPU win by actual legal mate, with brief CSS cracker animation.
  for(const reduced of [false,true]){
    const page=await pageFor(reduced?'reduce':'no-preference');
    await page.goto(base+'?seed='+seed+'&side=b');await page.locator('#start-game').tap();
    const m=await page.evaluate(sf=>{
      const s=Chaos.parse(sf);return Chaos.legal(s).find(m=>{const n=Chaos.apply(s,m);return Chaos.check(n)&&!Chaos.legal(n).length;});
    },fixture);assert.ok(m);
    await gestureMove(page,m);
    assert.equal(await page.locator('#status').innerText(),'あなたの勝ち');
    assert.equal(await page.locator('#result-fx-label').innerText(),'勝利！');
    assert.equal(await page.locator('#result-fx').evaluate(x=>getComputedStyle(x).pointerEvents),'none');
    assert.equal(await page.locator('#result-confetti .confetti-paper').count(),reduced?0:58);
    await page.waitForTimeout(520);
    await page.screenshot({path:path.join(shots,reduced?'victory-reduced-motion.png':'victory-cracker.png')});
    // Overlay is still showing; tapping a review point works through it.
    await page.locator('#review-chart [data-ply="1"]').tap();
    assert.match(await page.locator('#review-position').innerText(),/1 \/ 1手/);
    await page.locator('#review-first').tap();
    assert.match(await page.locator('#review-position').innerText(),/0 \/ 1手/);
    await page.waitForFunction(()=>document.querySelector('#result-fx').hidden,{},{timeout:5000});
    await page.locator('#review-next').tap();assert.equal(await page.locator('#result-fx').isVisible(),false);
    await page.locator('#settings').tap();assert.equal(await page.locator('#result-confetti .confetti-paper').count(),0);
    await page.close();
  }
  // A loss uses text only, with no confetti or celebratory animation.
  {
    const page=await pageFor();await page.goto(base+'?side=b');
    await page.locator('#start-game').tap();
    await page.locator('#resign').tap();await page.locator('#confirm button[value=yes]').tap();
    assert.equal(await page.locator('#result-fx-label').innerText(),'負け');
    assert.equal(await page.locator('#result-confetti .confetti-paper').count(),0);
    assert.equal(await page.locator('#result-fx-label').evaluate(x=>getComputedStyle(x).animationName),'none');
    await page.screenshot({path:path.join(shots,'loss-simple.png')});
    await page.locator('#settings').tap();assert.equal(await page.locator('#result-fx').isVisible(),false);
    await page.close();
  }
  // Real touchscreen tap / keyboard focus / graph point stability with
  // deterministic red blunders. Keep the same SVG elements through review.
  {
    const page=await pageFor();await page.goto(base);
    const sf=await page.evaluate(()=>ChaosBalanced.records.find(r=>Chaos.parse(r.sfen).t===1));
    await page.goto(base+'?seed='+sf.seed+'&side=b');
    await page.locator('#mode').selectOption('local');await page.locator('#start-game').tap();
    const {m1,m2,alt}=await page.evaluate(sf=>{
      const s=Chaos.parse(sf),pick=(pos)=>Chaos.legal(pos).find(m=>m.from>=0&&!m.prom&&!Chaos.legal(pos).some(q=>q.from===m.from&&q.to===m.to&&q.prom));
      const m1=pick(s),m2=pick(Chaos.apply(s,m1)),alt=Chaos.legal(s).find(m=>m.from>=0&&!m.prom&&(m.from!==m1.from||m.to!==m1.to)&&!Chaos.legal(s).some(q=>q.from===m.from&&q.to===m.to&&q.prom));return {m1,m2,alt};
    },sf.sfen);
    await gestureMove(page,m1);await gestureMove(page,m2);await page.locator('#resign').tap();await page.locator('#confirm button[value=yes]').tap();
    assert.match(await page.locator('#result-fx-label').innerText(),/後手の勝利！/);
    await page.waitForFunction(()=>document.querySelectorAll('#review-chart circle').length===3);
    assert.equal(await page.locator('#review-chart .point.bad').count(),2);
    const before=await page.locator('#review-chart [data-ply="1"]').elementHandle();
    const trace=await page.locator('#review-chart path.trace').elementHandle();
    assert.equal(await page.locator('#review-chart').evaluate(x=>getComputedStyle(x).webkitTapHighlightColor),'rgba(0, 0, 0, 0)');
    assert.equal(await before.evaluate(x=>getComputedStyle(x).webkitTapHighlightColor),'rgba(0, 0, 0, 0)');
    await page.waitForFunction(()=>document.querySelector('#result-fx').hidden,{},{timeout:5000});
    await page.locator('#review-chart [data-ply="1"]').tap();
    assert.match(await page.locator('#review-position').innerText(),/1 \/ 2手/);
    assert.ok(await before.evaluate(x=>x.isConnected&&x===document.querySelector('#review-chart [data-ply="1"]')),'point DOM remains identical after tap');
    assert.ok(await trace.evaluate(x=>x.isConnected&&x===document.querySelector('#review-chart path.trace')),'trace is never replaced for navigation');
    assert.equal(await before.evaluate(x=>getComputedStyle(x).stroke),'rgb(235, 195, 122)');
    await page.screenshot({path:path.join(shots,'graph-tap-no-flash.png')});
    await page.keyboard.press('Tab');await page.locator('#review-chart [data-ply="1"]').focus();
    assert.equal(await before.evaluate(x=>x.matches(':focus-visible')),true,'keyboard focus is visible');
    assert.equal(await before.evaluate(x=>getComputedStyle(x).stroke),'rgb(228, 246, 237)');
    await page.keyboard.press('Enter');assert.ok(await before.evaluate(x=>x===document.activeElement),'keyboard point focus survives navigation');
    await page.locator('#review-first').tap();await gestureMove(page,alt);
    await page.waitForFunction(()=>/変化局面を検討中/.test(document.querySelector('#review-branch').textContent));
    await page.locator('#review-prev').tap();await page.locator('#review-next').tap();assert.match(await page.locator('#review-position').innerText(),/変化/);
    await page.locator('#review-chart [data-ply="2"]').tap();
    assert.match(await page.locator('#review-position').innerText(),/2 \/ 2手/);assert.equal(await page.locator('#review-chart .point.bad').count(),2);
    const dimensions=await page.evaluate(()=>({board:document.querySelector('#board').getBoundingClientRect().bottom,graph:document.querySelector('#review-chart').getBoundingClientRect().bottom,height:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth+1}));
    assert.ok(dimensions.board<=dimensions.height&&dimensions.graph<=dimensions.height&&!dimensions.overflow);
    assert.equal(await page.locator('#result-fx').isVisible(),false);
    console.log('Mobile graph geometry',JSON.stringify(dimensions));
    await page.close();
  }
  assert.deepEqual(errors,[]);
  console.log('PASS: real Chromium mobile touch/keyboard, transparent graph tap highlight, stable SVG focus, red blunders, branch navigation; legal CPU mate confetti, local win, simple loss, reduced motion and cleanup. Mock review scores only in this presentation regression; no JS errors.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
