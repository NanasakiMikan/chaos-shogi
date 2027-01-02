'use strict';
// Real Chromium Canvas PNG, touch review sharing and URL reproduction.
// Mock only OS share/clipboard and review scores. No external post/navigation.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PNG}=require('pngjs');
const base=process.env.CHAOS_TEST_URL||'http://127.0.0.1:8768/dist/';
const shots=process.env.CHAOS_SHARE_SHOTS||path.join(__dirname,'..','share-shots');fs.mkdirSync(shots,{recursive:true});
const official='https://nanasakimikan.github.io/chaos-shogi/';
function intentUrl(url,expected){
 const i=new URL(url);assert.equal(i.origin,'https://twitter.com');assert.equal(i.pathname,'/intent/tweet');assert.equal(i.searchParams.get('url'),expected);assert.match(i.searchParams.get('text'),/#chaos_shogi$/);
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});
 const errors=[];
 async function makePage(canShare){
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1,acceptDownloads:true});
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(supported=>{
   window.__shares=[];window.__copy=[];
   Object.defineProperty(navigator,'canShare',{value:x=>supported&&x.files?.[0]?.type==='image/png',configurable:true});
   Object.defineProperty(navigator,'share',{value:async x=>{window.__shares.push({url:x.url,text:x.text,files:x.files.map(f=>({name:f.name,type:f.type,size:f.size})),activation:navigator.userActivation.isActive});},configurable:true});
   Object.defineProperty(navigator,'clipboard',{value:{writeText:async x=>window.__copy.push(x)},configurable:true});
   const Real=window.Worker;
   window.Worker=class{constructor(url,opts){if(!String(url).includes('review-worker'))return new Real(url,opts);this.dead=false;}
    terminate(){this.dead=true;}postMessage(q){const emit=x=>setTimeout(()=>{if(!this.dead)this.onmessage?.({data:{token:q.token,...x}});},0);
    if(q.kind==='main'){emit({kind:'ready'});for(let i=0;i<=q.usiMoves.length;i++)emit({kind:'point',index:i,score:100});}
    else if(q.kind==='branch')emit({kind:'branch',serial:q.serial,score:150});}};
  },canShare);
  return page;
 }
 const imageDownload=async(page,name)=>{
   const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#share-download').tap()]);
   const buffer=fs.readFileSync(await download.path());
   assert.equal(buffer.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
   const image=PNG.sync.read(buffer);assert.equal(image.width,1080);assert.equal(image.height,1300);
   fs.writeFileSync(path.join(shots,name),buffer);return image;
 };
 try{
  const page=await makePage(true);await page.goto(base);
  intentUrl(await page.locator('#share-site-setup').getAttribute('href'),official);
  const fixture=await page.evaluate(()=>{
    const r=ChaosBalanced.records.find(x=>x.seed===3344894227)||ChaosBalanced.records.find(x=>Chaos.parse(x.sfen).t===1);
    const s=Chaos.parse(r.sfen),m=Chaos.legal(s).find(x=>x.from>=0&&!x.prom&&!Chaos.legal(s).some(q=>q.from===x.from&&q.to===x.to&&q.prom));return {seed:r.seed,sfen:r.sfen,m};
  });
  await page.goto(base+'?seed='+fixture.seed+'&side=b');
  await page.locator('#mode').selectOption('local');await page.locator('#start-game').tap();
  intentUrl(await page.locator('#share-site-game').getAttribute('href'),official);
  assert.equal(await page.locator('#share-review').isVisible(),false);
  const board0=await page.locator('#board .sq').evaluateAll(xs=>xs.map(x=>x.getAttribute('aria-label')));
  const hands0=await page.locator('.hand button').evaluateAll(xs=>xs.map(x=>x.getAttribute('aria-label')));
  await page.locator('#resign').tap();await page.locator('#confirm button[value=yes]').tap();
  await page.waitForFunction(()=>document.querySelector('#result-fx').hidden);
  const geometry=await page.evaluate(()=>({graph:document.querySelector('#review-chart').getBoundingClientRect().bottom,view:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth+1}));
  assert.ok(geometry.graph<=geometry.view&&!geometry.overflow);
  await page.locator('#share-review').tap();await page.locator('#share-preview').waitFor({state:'visible'});
  assert.equal(await page.locator('#share-preview').evaluate(x=>x.naturalWidth),1080);
  const challenge=await page.locator('#challenge-url').inputValue(),u=new URL(challenge);
  assert.equal(u.origin+u.pathname,official);assert.equal(u.searchParams.get('seed'),String(fixture.seed));assert.equal(u.searchParams.get('side'),'b');
  intentUrl(await page.locator('#share-x').getAttribute('href'),challenge);
  assert.equal(await page.locator('#share-native').isVisible(),true);assert.equal(await page.locator('#share-x').isVisible(),false);
  await page.locator('#share-native').tap();const payload=await page.evaluate(()=>window.__shares[0]);
  assert.ok(payload.text.includes('#chaos_shogi\n'+challenge));assert.equal(payload.url,undefined);assert.equal(payload.files[0].type,'image/png');assert.ok(payload.files[0].size>0);assert.equal(payload.activation,true);
  await page.locator('#share-copy').tap();assert.deepEqual(await page.evaluate(()=>window.__copy),[challenge]);
  const initialImage=await imageDownload(page,'initial-board.png');
  await page.screenshot({path:path.join(shots,'mobile-share-native.png')});
  await page.locator('#share-dialog button[type=submit]').tap();
  // Image must represent selected legal variation while challenge URL remains
  // original starting seed (never a different catalog position).
  await page.locator('[data-square="'+fixture.m.from+'"]').tap();await page.locator('[data-square="'+fixture.m.to+'"]').tap();
  assert.match(await page.locator('#review-position').innerText(),/変化/);
  await page.locator('#share-review').tap();await page.locator('#share-preview').waitFor({state:'visible'});
  const branchChallenge=await page.locator('#challenge-url').inputValue();assert.ok(new URL(branchChallenge).searchParams.has('variation'));
  const branchImage=await imageDownload(page,'variation-board.png');
  let changedBoardPixels=0;
  // Compare only the interior of the board, excluding text/seed labels.
  for(let y=225;y<1125;y++)for(let x=90;x<990;x++){const i=4*(y*1080+x);if(initialImage.data[i]!==branchImage.data[i]||initialImage.data[i+1]!==branchImage.data[i+1]||initialImage.data[i+2]!==branchImage.data[i+2])changedBoardPixels++;}
  assert.ok(changedBoardPixels>1000,'variation image contains changed board pieces');
  await page.locator('#share-dialog button[type=submit]').tap();assert.equal(await page.locator('#moves li').count(),0);
  // Two independent browsers opening exactly the challenge query get the
  // same original board/hand and orientation after confirming setup.
  for(let k=0;k<2;k++){
   const challenger=await makePage(false);await challenger.goto(base+u.search);
   await challenger.locator('#review-panel').waitFor({state:'visible'});assert.equal(await challenger.locator('#status').innerText(),'共有棋譜を振り返る');
   assert.deepEqual(await challenger.locator('#board .sq').evaluateAll(xs=>xs.map(x=>x.getAttribute('aria-label'))),board0);
   assert.deepEqual(await challenger.locator('.hand button').evaluateAll(xs=>xs.map(x=>x.getAttribute('aria-label'))),hands0);
   await challenger.locator('#share-review').tap();await challenger.locator('#share-preview').waitFor({state:'visible'});
   assert.equal(await challenger.locator('#share-native').isVisible(),false);assert.equal(await challenger.locator('#share-x').isVisible(),true);
   assert.equal(await challenger.locator('#share-download').isEnabled(),true);
   intentUrl(await challenger.locator('#share-x').getAttribute('href'),challenge);
   if(k===0)await challenger.screenshot({path:path.join(shots,'mobile-share-download-fallback.png')});
   await challenger.close();
  }
  await page.close();assert.deepEqual(errors,[]);
  console.log('PASS: actual Chromium Canvas PNG 1080x1300, current branch board pixel difference, user-gesture Web Share file+text+URL, PNG download fallback, copy, X intent destination, two independent challenge seed reproductions, no hidden active-game seed sharing, compact 390px review.',JSON.stringify({geometry,changedBoardPixels}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
