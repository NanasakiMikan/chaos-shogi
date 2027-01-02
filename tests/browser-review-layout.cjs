'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const dist=path.resolve(__dirname,'../dist');
const server=http.createServer((req,res)=>{
 const rel=decodeURIComponent(new URL(req.url,'http://localhost').pathname).replace(/^\/+/, '')||'index.html';
 const f=path.resolve(dist,rel);if(!f.startsWith(dist+'/')||!fs.existsSync(f)){res.writeHead(404).end();return;}
 res.setHeader('Content-Type',f.endsWith('.wasm')?'application/wasm':f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.html')?'text/html':'application/octet-stream');
 fs.createReadStream(f).pipe(res);
});
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+server.address().port+'/';
 let browser;
 try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_BIN||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
 const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1,hasTouch:true,isMobile:true});
 const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.addInitScript(()=>{window.__reviewMessages=[];const W=window.Worker;window.Worker=class extends W{constructor(url,...args){super(url,...args);if(url.includes('review-worker'))this.addEventListener('message',e=>window.__reviewMessages.push({...e.data,at:performance.now()}));}}});
 await page.goto(base);await page.waitForFunction(()=>window.ChaosBalanced?.records?.length>=1000&&window.ChaosBalanced.records.length<=10000);
 const root=await page.evaluate(()=>{
  const r=ChaosBalanced.records.find(r=>Chaos.legal(Chaos.parse(r.sfen)).filter(m=>m.from>=0).length>8);
  let pos=Chaos.parse(r.sfen),codes=[];
  for(let i=0;i<4;i++){const m=Chaos.legal(pos).find(m=>m.from>=0&&!m.prom)||Chaos.legal(pos)[0];pos=Chaos.apply(pos,m);const n=((m.from<0?81+m.p:m.from)<<7)|m.to|(m.prom?1<<14:0);codes.push(n>>8,n&255)}
  return {seed:r.seed,kifu:btoa(String.fromCharCode(...codes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')};
 });
 await page.goto(base+'?seed='+root.seed+'&side=b&kifu=v1.'+root.kifu+'&at=0');
 await page.waitForSelector('#review-panel',{state:'visible'});
 for(const [width,height] of [[320,568],[360,640],[390,844],[844,390],[1024,768]]){
  await page.setViewportSize({width,height});await page.waitForTimeout(100);
  const rects=await page.evaluate(()=>{const r=id=>{const q=document.getElementById(id).getBoundingClientRect();return {top:q.top,bottom:q.bottom,left:q.left,right:q.right,width:q.width,height:q.height}};return {board:r('board'),top:r('top'),bottom:r('bottom'),nav:r('review-last'),prev:r('review-prev'),next:r('review-next'),share:r('share-review'),footer:r('game-share-footer'),menu:r('review-menu-open'),chart:r('review-chart'),hands:[...document.querySelectorAll('.hand button')].map(b=>({width:b.offsetWidth,height:b.offsetHeight})),height:innerHeight,width:innerWidth,scroll:document.documentElement.scrollWidth}});
  console.log('LAYOUT',JSON.stringify({width,height,...rects}));
  assert.ok(rects.top.top>=-1&&rects.bottom.bottom<=height+1&&rects.nav.bottom<=rects.footer.top+1&&rects.share.bottom<=height+1&&rects.menu.bottom<=rects.footer.top+1&&rects.prev.width>=1.95*rects.nav.width&&rects.next.width>=1.95*rects.nav.width&&rects.nav.width>=44&&rects.chart.bottom<=rects.footer.top+1&&rects.hands.every(b=>b.height>=44&&b.width>=44),'review does not fit');
  assert.ok(rects.scroll<=width+1,'horizontal overflow');
  if(process.env.SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,width+'x'+height+'.png')});
 }
 await page.setViewportSize({width:390,height:844});await page.waitForFunction(()=>window.__reviewMessages.some(q=>q.kind==='ready'),{},{timeout:90000});
 // Wait for real WASM evaluation on the original kifu, then navigate
 // via the graph and previous/next controls.
 await page.waitForFunction(()=>window.__reviewMessages.filter(q=>q.kind==='point').length>=5,{},{timeout:12000});
 const points=await page.evaluate(()=>window.__reviewMessages.filter(q=>q.kind==='point'));assert.ok(points.every(q=>Number.isFinite(q.score)));
 await page.locator('#review-next').click();assert.match(await page.locator('#review-position').textContent(),/1 \/ 4手/);
 await page.locator('#review-prev').click();assert.match(await page.locator('#review-position').textContent(),/0 \/ 4手/);
 assert.ok(await page.locator('#share-review').isVisible());await page.locator('#review-menu-open').click();assert.ok(await page.locator('#review-challenge').isVisible());assert.ok(await page.locator('#review-menu-new').isVisible());
 // Use a dense catalog hand case for active play sizing, including clocks.
 await page.goto(base);await page.waitForFunction(()=>ChaosBalanced.records.length>=1000&&ChaosBalanced.records.length<=10000);
 const dense=await page.evaluate(()=>{const candidates=ChaosBalanced.records.map(r=>{const pos=Chaos.parse(r.sfen);return {seed:r.seed,side:pos.t===1?'b':'w',density:pos.h.reduce((a,h)=>a+h.slice(1).filter(Boolean).length,0),hasDrop:Chaos.legal(pos).some(m=>m.from<0)}});return candidates.filter(x=>x.hasDrop).sort((a,b)=>b.density-a.density)[0]});
 await page.goto(base+'?seed='+dense.seed+'&side='+dense.side);await page.locator('#level').selectOption('gentle');await page.locator('#time-control').selectOption('fischer');await page.locator('#start-game').click();
 for(const [width,height] of [[320,568],[360,640],[390,844],[844,390]]){
  await page.setViewportSize({width,height});await page.waitForTimeout(100);
  const g=await page.evaluate(()=>{const r=id=>document.getElementById(id).getBoundingClientRect().toJSON();return {board:r('board'),top:r('top'),bottom:r('bottom'),share:r('share-site-game'),footer:r('game-share-footer'),undo:r('undo'),resign:r('resign'),menu:r('play-menu-open'),width:document.documentElement.scrollWidth,hands:[...document.querySelectorAll('.hand button')].map(b=>({width:b.offsetWidth,height:b.offsetHeight}))}});
  console.log('PLAY',JSON.stringify({width,height,density:dense.density,board:g.board,bottom:g.bottom.bottom,controls:g.share.bottom}));
  assert.ok(g.top.top>=-1&&g.bottom.bottom<=g.footer.top+1&&g.share.bottom<=height+1&&g.undo.bottom<=g.footer.top+1&&g.resign.bottom<=g.footer.top+1&&g.menu.bottom<=g.footer.top+1&&g.width<=width+1&&g.hands.every(b=>b.height>=44&&b.width>=44));
  if(process.env.SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,'play-'+width+'x'+height+'.png')});
 }
 // Real touch path: select a held piece, confirm its legal destination,
 // then tap the destination. Sharing is separate and cannot consume a move.
 await page.setViewportSize({width:390,height:844});
 const drop=await page.evaluate(seed=>{const pos=Chaos.parse(ChaosBalanced.records.find(r=>r.seed===seed).sfen);const m=Chaos.legal(pos).find(m=>m.from<0);return m?{to:m.to,side:pos.t,label:'持駒 '+Chaos.name[m.p]+' '+pos.h[pos.t===1?0:1][m.p]+'枚'}:null},dense.seed);
 assert.ok(drop,'dense test seed must have a legal drop');
 await page.locator('#seat'+drop.side).getByRole('button',{name:drop.label,exact:true}).tap();
 const square=page.locator('#board button[data-square="'+drop.to+'"]');
 assert.ok((await square.getAttribute('class')).includes('legal'));
 await square.tap();assert.equal(await page.locator('#moves li').count(),1);
 await page.locator('#play-menu-open').click();assert.ok(await page.locator('#settings').isVisible());assert.ok(await page.locator('#new').isVisible());await page.locator('#play-menu button[type=submit]').click();
 assert.equal(await page.locator('#play-menu').isVisible(),false);assert.ok(await page.locator('#share-site-game').isVisible());
 assert.deepEqual(errors,[]);console.log('PASS browser review layout, real graph evaluation and navigation, sharing preserved');
 }finally{await browser?.close();server.close()}})().catch(e=>{console.error(e);process.exitCode=1;server.close()});
