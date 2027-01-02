'use strict';
// Real Chromium compares computed held-piece button style at the same initial
// position while playing vs reviewing. Review-worker values are simulated;
// this is a UI regression, not a strength/evaluation test.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const base=process.env.CHAOS_TEST_URL||'http://127.0.0.1:8768/dist/';
const shots=process.env.CHAOS_HAND_SHOTS||path.join(__dirname,'..','hand-style-shots');fs.mkdirSync(shots,{recursive:true});
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});
 const summaries=[];
 try{
  for(const [width,height] of [[390,844],[360,780],[320,640]]){
   const page=await browser.newPage({viewport:{width,height},isMobile:true,hasTouch:true,deviceScaleFactor:1}),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.addInitScript(()=>{
    const Real=window.Worker;
    window.Worker=class{constructor(url,opts){if(!String(url).includes('review-worker'))return new Real(url,opts);this.dead=false;}
     terminate(){this.dead=true;}postMessage(q){const emit=x=>setTimeout(()=>{if(!this.dead)this.onmessage?.({data:{token:q.token,...x}});},0);
     if(q.kind==='main'){emit({kind:'ready'});for(let i=0;i<=q.usiMoves.length;i++)emit({kind:'point',index:i,score:100});}
     else if(q.kind==='branch')emit({kind:'branch',serial:q.serial,score:150});}};
   });
   await page.goto(base);
   const fixture=await page.evaluate(()=>{
    const r=ChaosBalanced.records.find(x=>x.seed===3344894227)||ChaosBalanced.records.find(x=>{const s=Chaos.parse(x.sfen);return s.t===1&&Chaos.legal(s).some(m=>m.from<0);});
    const s=Chaos.parse(r.sfen),drop=Chaos.legal(s).find(m=>m.from<0),t=s.t,h=s.h[t===1?0:1];return {seed:r.seed,side:t===1?'b':'w',drop,heldLabel:'持駒 '+Chaos.name[drop.p]+' '+h[drop.p]+'枚'};
   });
   await page.goto(base+'?seed='+fixture.seed+'&side='+fixture.side);await page.locator('#mode').selectOption('local');await page.locator('#start-game').tap();
   const styles=()=>page.evaluate(()=>{
     const props=['fontSize','fontFamily','fontWeight','lineHeight','paddingTop','paddingBottom','paddingLeft','paddingRight','minHeight','minWidth','borderRadius','borderWidth','backgroundColor','color','opacity'];
     return [...document.querySelectorAll('.hand button')].map(b=>{
       const cs=getComputedStyle(b),st=getComputedStyle(b.querySelector('strong'));
       return {text:b.textContent,aria:b.getAttribute('aria-label'),disabled:b.disabled,css:props.map(k=>cs[k]),nameCss:[st.color,st.fontFamily,st.fontSize,st.fontWeight]};
     });
   });
   const live=await styles();assert.ok(live.length>=2);
   assert.equal(await page.locator('.clock').first().isVisible(),true);
   await page.screenshot({path:path.join(shots,'live-'+width+'x'+height+'.png')});
   // End without a move, review initial position: exactly the same hand.
   await page.locator('#resign').tap();await page.locator('#confirm button[value=yes]').tap();
   await page.waitForFunction(()=>document.querySelector('#result-fx').hidden);
   const review=await styles();assert.deepEqual(review,live,'hand button text, styles, strong glyph styles, disabled state identical');
   assert.equal(await page.locator('.clock').first().isVisible(),false);
   const geometry=await page.evaluate(()=>{
     const bot=id=>document.querySelector(id).getBoundingClientRect().bottom;
     return {board:bot('#board'),bottomHand:bot('#bottom'),nav:bot('.review-nav'),graph:bot('#review-chart'),view:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth+1};
   });
   assert.ok(!geometry.overflow&&geometry.bottomHand<=height&&geometry.nav<=height&&geometry.graph<=height);
   await page.screenshot({path:path.join(shots,'review-'+width+'x'+height+'.png')});
   await page.locator('.hand button:not(:disabled)[aria-label='+JSON.stringify(fixture.heldLabel)+']').first().tap();
   const dest=page.locator('[data-square="'+fixture.drop.to+'"]');assert.ok(await dest.evaluate(el=>el.classList.contains('legal')));
   await dest.tap();assert.match(await page.locator('#review-position').innerText(),/変化/);
   await page.waitForFunction(()=>/変化局面を検討中/.test(document.querySelector('#review-branch').textContent));
   assert.equal(await page.locator('#moves li').count(),0,'drop variation leaves mainline untouched');
   await page.locator('#review-prev').tap();assert.deepEqual(await styles(),live);
   assert.equal(await page.locator('#result-fx').isVisible(),false);assert.deepEqual(errors,[]);
   summaries.push({width,height,seed:fixture.seed,handButtons:live.length,font:live[0].css[0],minWidth:live[0].css[9],radius:live[0].css[10],geometry});
   console.log(JSON.stringify(summaries.at(-1)));
   await page.close();
  }
  fs.writeFileSync(path.join(shots,'metrics.json'),JSON.stringify(summaries,null,2));
  console.log('PASS: real Chromium 390/360/320. Live and review hand-piece names/counts/fonts/padding/radius/min dimensions/colors/disabled states exactly matched; legal held-piece variation, return, graph fit, clocks unchanged, no JS errors.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
