'use strict';
// Compare the v11 Pages artifact in before/dist against this work's dist.
// A real browser receives actual R9-long evaluation responses on each review.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=process.env.CHAOS_TEST_ROOT||'http://127.0.0.1:18771/';
const out=process.env.CHAOS_LAYOUT_OUT||path.join(__dirname,'..','layout-results');
fs.mkdirSync(out,{recursive:true});
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});
 const results=[];
 try{
  for(const [width,height] of [[390,844],[360,780],[320,640],[1280,900]]){
   for(const version of ['before','after']){
    const page=await browser.newPage({viewport:{width,height},isMobile:width<=700,hasTouch:width<=700,deviceScaleFactor:1});
    // isMobile needs the existing viewport meta; check CSS innerWidth.
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const base=root+(version==='before'?'before/dist/':'dist/');
    await page.goto(base);
    const fixture=await page.evaluate(()=>{
      // Select a real certified start with numerous distinct held pieces,
      // but require at least two board moves with no promotion ambiguity.
      const all=ChaosBalanced.records.filter(r=>Chaos.parse(r.sfen).t===1);
      const options=all.map(r=>{
        const s=Chaos.parse(r.sfen),ms=Chaos.legal(s);
        const board=ms.filter(m=>m.from>=0&&!m.prom&&!ms.some(q=>q.from===m.from&&q.to===m.to&&q.prom));
        const handKinds=s.h.map(h=>h.slice(1,8).filter(n=>n>0).length);
        return {r,s,board,handKinds,stress:Math.max(...handKinds)*2+handKinds.reduce((a,b)=>a+b,0)};
      }).sort((a,b)=>b.stress-a.stress);
      for(const q of options){if(q.board.length<2)continue;
        const m1=q.board[0],s1=Chaos.apply(q.s,m1),ms1=Chaos.legal(s1),m2=ms1.find(m=>m.from>=0&&!m.prom&&!ms1.some(z=>z.from===m.from&&z.to===m.to&&z.prom));
        if(m2)return {seed:q.r.seed,m1,m2,alt:q.board[1],handKinds:q.handKinds};
      }throw Error('no valid fixture');
    });
    await page.goto(base+'?seed='+fixture.seed+'&side=b');
    await page.locator('#mode').selectOption('local');await page.locator('#start-game').click();
    const measure=()=>page.evaluate(()=>{
      const rect=q=>{const r=document.querySelector(q).getBoundingClientRect();return {top:Math.round(r.top*10)/10,bottom:Math.round(r.bottom*10)/10,width:Math.round(r.width*10)/10,height:Math.round(r.height*10)/10};};
      return {vw:innerWidth,vh:innerHeight,scroll:scrollY,docHeight:document.documentElement.scrollHeight,overflow:document.documentElement.scrollWidth>innerWidth+1,
        hero:rect('.hero'),table:rect('.table'),board:rect('#board'),top:rect('#top'),bottom:rect('#bottom'),nav:rect('.review-nav'),graph:rect('#review-chart'),review:rect('#review-panel'),
        clockVisible:!!document.querySelector('.clock').getClientRects().length,roleVisible:!!document.querySelector('.seat-role')?.getClientRects().length,reviewMode:document.body.classList.contains('review-mode')};
    });
    const playing=await measure();assert.equal(playing.clockVisible,true);assert.equal(playing.reviewMode,false);assert.equal(playing.overflow,false);
    const move=async m=>{await page.locator('[data-square="'+m.from+'"]').click();await page.locator('[data-square="'+m.to+'"]').click();};
    await move(fixture.m1);await move(fixture.m2);
    await page.locator('#resign').click();await page.locator('#confirm button[value=yes]').click();
    await page.waitForFunction(()=>/最強AIで評価 3 \/ 3/.test(document.querySelector('#review-progress').textContent),{},{timeout:60000});
    // Before forcibly scroll to top so both versions are measured from the
    // same full visible-board starting position.
    await page.evaluate(()=>window.scrollTo(0,0));await page.waitForTimeout(100);
    const review=await measure();
    const name=version+'-'+width+'x'+height;
    await page.screenshot({path:path.join(out,name+'.png')});
    // Capture full-page for before diagnostics, but viewport crop above
    // shows the exact fold used for the comparison.
    if(version==='before'&&width===390)await page.screenshot({path:path.join(out,name+'-full.png'),fullPage:true});
    assert.equal(review.overflow,false);assert.equal(review.vw,width);
    if(version==='after'){
      assert.equal(review.reviewMode,true);
      if(width<=700){
        assert.equal(review.clockVisible,false);assert.ok(review.board.top>=0&&review.board.bottom<=height);
        assert.ok(review.top.top>=0&&review.bottom.bottom<=height);
        assert.ok(review.nav.top>=0&&review.nav.bottom<=height,'navigation must fit');
        assert.ok(review.graph.top>=0&&review.graph.bottom<=height,'evaluation chart must fit');
        const navHeights=await page.locator('.review-nav button').evaluateAll(xs=>xs.map(x=>x.getBoundingClientRect().height));
        assert.ok(navHeights.every(h=>h>=44),'44px navigation targets');
        // Tapping a graph point from a lower scroll returns the full board.
        await page.locator('#review-chart [data-ply="1"]').click();
        await page.waitForTimeout(100);const afterClick=await measure();
        assert.ok(afterClick.top.top>=0&&afterClick.board.bottom<=height);
        assert.match(await page.locator('#review-position').innerText(),/1 \/ 2手/);
        await page.locator('#review-first').click();await move(fixture.alt);
        await page.waitForFunction(()=>/変化局面を検討中/.test(document.querySelector('#review-branch').textContent),{},{timeout:60000});
        const branch=await measure();assert.ok(branch.graph.bottom<=height,'graph fits even while exploring a branch');
        await page.screenshot({path:path.join(out,name+'-branch.png')});
        await page.locator('#review-prev').click();await page.locator('#review-next').click();assert.match(await page.locator('#review-position').innerText(),/変化/);
        await page.locator('#review-chart [data-ply="2"]').click();assert.match(await page.locator('#review-position').innerText(),/2 \/ 2手/);
      }else assert.equal(review.clockVisible,true,'desktop review clocks unchanged');
    }
    assert.deepEqual(errors,[]);
    results.push({version,width,height,fixture:fixture.seed,handKinds:fixture.handKinds,playing,review});
    console.log(JSON.stringify({version,width,height,handKinds:fixture.handKinds,board:review.board,top:review.top,bottom:review.bottom,nav:review.nav,graph:review.graph,review:review.review,docHeight:review.docHeight,clockVisible:review.clockVisible}));
    await page.close();
   }
  }
  fs.writeFileSync(path.join(out,'layout-metrics.json'),JSON.stringify(results,null,2));
  console.log('PASS: actual Chromium 390x844,360x780,320x640 and desktop; all compact review controls fit, branch / graph / board visibility, live clocks and desktop preserved.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
