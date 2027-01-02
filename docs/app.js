(() => {
'use strict';
const E=globalThis.Chaos,$=id=>document.getElementById(id),side=t=>t===1?'先手':'後手';
const rnd=()=>globalThis.crypto?.getRandomValues?crypto.getRandomValues(new Uint32Array(1))[0]:(Math.random()*4294967296)>>>0;
let s,initial,seed,human=1, ms=[],states=[],moves=[],usiMoves=[],last=null,ended=null,sel=null,clock,started;
let worker=null,thinking=false,aiTimer=0,promotion=null,confirmAction=null,gameId=0,focused=null;
let mode='ai',running=false,net=null,configuring=true,gameLevel='strong',timeId='fischer';
let preparing=false,prepareTimer=0,sekireiFailed=false,missingSeedNotice=false;
let record=[],undoLeft=3,review=null,reviewWorker=null,sharedReplay=false,replayNotice='';
let resultFxTimer=0,resultFxGame=-1;
const storageKey='chaos-shogi-settings-v1';
const validLevel=id=>typeof id==='string'&&Object.hasOwn(globalThis.ChaosProfiles||{},id);
let preferredLevel='strong',preferredTime='fischer';
function restoreSettings(){
  try{const v=JSON.parse(globalThis.localStorage?.getItem(storageKey)||'{}');
    if(validLevel(v?.level))preferredLevel=v.level;
    else if(typeof v?.level==='string' && /^hi1[1-6]00$/.test(v.level))preferredLevel='expert';
    if(validTime(v?.time))preferredTime=v.time;
  }catch{}
  $('level').value=preferredLevel;if($('level').value!==preferredLevel){preferredLevel='strong';$('level').value='strong';}timeId=preferredTime;
}
function saveSettings(){
  if(validLevel($('level').value))preferredLevel=$('level').value;
  try{globalThis.localStorage?.setItem(storageKey,JSON.stringify({level:preferredLevel,time:preferredTime}));}catch{}
}
const profileFor=l=>globalThis.ChaosProfiles?.[l]||{kind:'M',timeMs:1500};
const modernLevel=l=>profileFor(l).kind==='S';
const TIME={
  'unlimited':{main:0,byo:0,inc:0,unlimited:true,label:'持ち時間なし（無制限）',note:'時間切れはありません。好きなだけ考えて指せます。'},
  '10m30':{main:600000,byo:30000,inc:0,label:'10分＋秒読み30秒',note:'10分の持ち時間を使い切ると、1手30秒の秒読みになります。'},
  '5m30':{main:300000,byo:30000,inc:0,label:'5分＋秒読み30秒',note:'5分の持ち時間を使い切ると、1手30秒の秒読みになります。'},
  '30s':{main:0,byo:30000,inc:0,label:'30秒将棋',note:'毎手30秒以内に指してください。'},
  '10s':{main:0,byo:10000,inc:0,label:'10秒将棋',note:'毎手10秒以内に指してください。'},
  'fischer':{main:300000,byo:0,inc:5000,label:'5分＋1手5秒（フィッシャー）',note:'5分から始まり、1手指すたびに5秒が加算されます。'}
};
const validTime=id=>typeof id==='string'&&Object.hasOwn(TIME,id);
const rule=()=>TIME[timeId];
// For byoyomi, bank is main time remaining plus one full per-move period.
// A turn consumes main time first, then the byoyomi period. The period
// replenishes on a legal move but is never accumulated across moves.
const initialBank=()=>rule().main+rule().byo;
const afterMove=remaining=>Math.max(rule().byo,remaining)+rule().inc;
function configUI(){
  $('setup-panel').hidden=!configuring;$('game-panel').hidden=configuring;$('game-share-footer').hidden=configuring;
  $('ai-options').hidden=mode!=='ai';$('online-options').hidden=!isOnline();$('setup-actions').hidden=isOnline();
  $('mode').value=mode;$('mode').disabled=Boolean(net)||preparing;
  $('level').disabled=preparing;$('start-game').disabled=preparing;$('prepare-cancel').hidden=!preparing;
  $('time-control').value=timeId;$('time-control').disabled=Boolean(net)||preparing;
  $('time-explanation').textContent=rule().note+(rule().unlimited&&isOnline()?'（オンライン中継の接続には有効期限があります。）':'');$('setup-seed').textContent=String(seed??'');
  $('setup-replay-notice').hidden=!replayNotice;$('setup-replay-notice').textContent=replayNotice;
  $('setup-seed-notice').hidden=!missingSeedNotice;
  $('setup-seed-notice').textContent=missingSeedNotice?'局面IDが見つかりません。表示された別の候補局面から開始できます。':'';

  $('random-seed').disabled=Boolean(net)||preparing;
  $('game-online-status').hidden=!isOnline();$('game-diag').hidden=!isOnline()||!diagnostic;
}
function showSetup(n=seed,seat=human){
  configuring=true;running=false;
  newGame(n,seat,true);configUI();
}
function pickTime(){
  if(validTime($('time-control').value)){timeId=$('time-control').value;preferredTime=timeId;saveSettings();}
}
const isOnline=()=>mode==='online';
const canAct=t=>review?viewState()?.t===t:!ended&&running&&s?.t===t&&(mode==='local'||t===human&&(!isOnline()||net?.stage==='active'&&!net.pending));
const seatName=t=>mode==='local'?side(t)+'プレイヤー':t===human?'あなた':isOnline()?'相手':'AI';
const matchName=()=>mode==='local'?'対人 · 同じ端末':isOnline()?'対人 · オンライン':'対 AI';
const sameMove=(a,b)=>Boolean(a&&b&&a.from===b.from&&a.to===b.to&&a.p===b.p&&a.prom===b.prom);
const clockSnapshot=()=>({1:remain(1),'-1':remain(-1)});
const moveUSI=m=>{const sq=i=>(9-i%9)+'abcdefghi'[Math.floor(i/9)];return m.from<0?' PLNSGBR'[m.p]+'*'+sq(m.to):sq(m.from)+sq(m.to)+(m.prom?'+':'');};
const viewNode=()=>review?.branchCursor>0?review.branch[review.branchCursor-1]:review?record[review.cursor]:null;
const viewState=()=>viewNode()?.pos||s;
const viewLegal=()=>review?review.legal:ms;
const viewLast=()=>review?viewNode()?.move:last;
const sqs=Array(81);
// Every public start is pre-screened by the private native teacher. Invalid IDs do not create unscreened boards.
const catalog=globalThis.ChaosBalanced;
const certified=new Map(catalog.records.map(r=>[r.seed,r.sfen]));
const available=catalog.records.map(r=>r.seed);
// Archived certified IDs remain addressable by explicit link or ID, never
// enter the default random pool. Duplicate IDs must refer to the same SFEN.
for(const r of catalog.archivedRecords||[]){
  if(certified.has(r.seed)&&certified.get(r.seed)!==r.sfen)throw Error('局面IDが重複しています');
  certified.set(r.seed,r.sfen);
}
const pickStart=()=>{let choices=available.filter(x=>x!==seed);if(!choices.length)choices=available;return choices[rnd()%choices.length];};
// Unlimited games keep a finite zero bank in records and network messages.
const remain=t=>rule().unlimited?0:Math.max(0,clock[t]-(s.t===t&&!ended&&running?performance.now()-started:0));
const availableTime=()=>rule().unlimited?Infinity:remain(s.t);
const shown=ms=>{const n=Math.ceil(ms/1000);return Math.floor(n/60)+':'+String(n%60).padStart(2,'0');};
function newGame(n,seat,paused=false,preparedWorker=null) {
  if($('play-menu')?.open)$('play-menu').close();
  stopReview();sharedReplay=false;clearResultFx();clearShare(true);gameId++;clearTimeout(aiTimer);clearTimeout(prepareTimer);preparing=false;if(worker!==preparedWorker)worker?.terminate();worker=preparedWorker;thinking=false;sekireiFailed=false;
  seed=n>>>0;human=seat; if(!certified.has(seed))throw Error("存在しない局面ID"); s=E.parse(certified.get(seed));initial=E.sfen(s);moves=[];usiMoves=[];last=null;ended=null;sel=null;promotion=null;focused=null;
  states=[{key:E.key(s),mover:0,check:false}];ms=E.legal(s);clock={1:initialBank(),'-1':initialBank()};started=performance.now();running=!paused;undoLeft=3;record=[{pos:s,move:null,times:{...clock}}];
  $('seed').value=String(seed);
  $('summary').textContent='局面IDを使って、同じ開始局面を再現できます。';
  // URI rewriting is optional: restricted previews and mobile file providers can deny it.
  if(!missingSeedNotice&&(location.protocol==='http:'||location.protocol==='https:')) {
    try {
      const url=new URL(location.href);url.searchParams.set('seed',seed);url.searchParams.set('side',human===1?'b':'w');
      for(const k of ['kifu','at','variation'])url.searchParams.delete(k);
      history.replaceState(null,'',url);
    } catch {}
  }
  buildBoard();configUI();render();schedule();
}
function buildBoard() {
  $('board').replaceChildren();$('files').replaceChildren();$('ranks').replaceChildren();
  for(let x=0;x<9;x++){
    const f=document.createElement('span'),r=document.createElement('span');
    f.textContent=human===1?9-x:x+1;r.textContent='一二三四五六七八九'[human===1?x:8-x];
    $('files').append(f);$('ranks').append(r);
  }
  for(let k=0;k<81;k++){
    const j=human===1?k:80-k,b=document.createElement('button');
    b.type='button';b.dataset.square=j;b.onclick=()=>clickSquare(j);
    b.addEventListener('keydown',ev=>{
      const delta={ArrowUp:-9,ArrowDown:9,ArrowLeft:-1,ArrowRight:1}[ev.key];
      if(!delta)return;
      const n=k+delta;
      if(n<0||n>80||Math.abs(delta)===1&&Math.floor(n/9)!==Math.floor(k/9))return;
      ev.preventDefault();const nn=human===1?n:80-n;sqs[nn].focus();
    });
    b.addEventListener('focus',()=>{if(focused!==null)sqs[focused].tabIndex=-1;focused=j;b.tabIndex=0;});
    b.tabIndex=k===40?0:-1;sqs[j]=b;$('board').append(b);
  }
}
function renderSeat(t,where) {
  const el=$(where),who=seatName(t);
  const seat=document.createElement('div');seat.className='seat';seat.id='seat'+t;
  const title=document.createElement('div');title.className='seatName';title.textContent=(t===1?'☗ ':'☖ ')+side(t);const role=document.createElement('span');role.className='seat-role';role.textContent=' · '+who;title.append(role);
  const time=document.createElement('div');time.className='clock';time.id='clock'+t;time.setAttribute('aria-label',side(t)+'の残り時間');
  const stack=document.createElement('div');stack.className='hand';stack.setAttribute('aria-label',side(t)+'の持駒');
  const pos=viewState(),legal=viewLegal();const h=pos.h[t===1?0:1];
  for(let p=7;p>0;p--)if(h[p]){
    const b=document.createElement('button'),strong=document.createElement('strong');b.type='button';strong.textContent=E.name[p];
    b.append(strong,document.createTextNode(' ×'+h[p]));b.setAttribute('aria-label','持駒 '+E.name[p]+' '+h[p]+'枚');
    b.disabled=!canAct(t)||!legal.some(m=>m.from<0&&m.p===p);
    if(sel?.from===-1&&sel.p===p&&canAct(t))b.classList.add('sel');
    b.onclick=()=>{if(!canAct(t))return;sel=sel?.from===-1&&sel.p===p?null:{from:-1,p};render();$(where).querySelector('button[aria-label="'+b.getAttribute('aria-label')+'"]')?.focus();};
    stack.append(b);
  }
  if(!stack.children.length){const no=document.createElement('span');no.className='muted';no.textContent='持駒なし';stack.append(no);}
  seat.append(title,time,stack);el.replaceChildren(seat);
}
function render() {
  document.body?.classList.toggle('review-mode',Boolean(review));
  document.body?.classList.toggle('play-mode',!configuring&&!review);
  document.body?.classList.toggle('shared-replay',sharedReplay);
  const pos=viewState(),legal=viewLegal(),highlight=viewLast();
  const choosable=new Set(legal.filter(m=>sel&&m.from===sel.from&&(m.from>=0||sel.p===m.p)).map(m=>m.to));
  const checked=E.check(pos);
  for(let j=0;j<81;j++){
    const v=pos.b[j],b=sqs[j];
    b.className=['sq',v?'occupied':'',highlight&&(highlight.to===j||highlight.from===j)?'last':'',sel?.from===j?'sel':'',choosable.has(j)?'legal':'',checked&&v===pos.t*E.K?'danger':''].filter(Boolean).join(' ');
    b.setAttribute('aria-label',(9-j%9)+'一二三四五六七八九'[Math.floor(j/9)]+' '+(v?side(Math.sign(v))+' '+E.name[Math.abs(v)]:'空')+(choosable.has(j)?'、着手可能':''));
    b.replaceChildren();
    if(v){const p=document.createElement('span');p.className='piece'+(v*human<0?' flip':'')+(Math.abs(v)>8?' red':'');p.textContent=E.name[Math.abs(v)];b.append(p);}
  }
  renderSeat(-human,'top');renderSeat(human,'bottom');timeUI();
  const winner=ended?.winner;
  $('match-caption').textContent=sharedReplay?'共有棋譜':matchName()+' ・ '+rule().label+(mode==='ai'?' ・ '+($('level').selectedOptions?.[0]?.textContent||gameLevel):'');
  $('status').textContent=sharedReplay?'共有棋譜を振り返る':ended?(ended.interrupted?'対局中断':winner===0?'引き分け':mode==='local'?side(winner)+'の勝ち':seatName(winner)+'の勝ち'):
    !running?'対局開始待ち':mode==='local'?side(s.t)+'の手番':s.t===human?(net?.pending?'着手を確認中':'あなたの手番'):isOnline()?'相手の手番':'AIが考え中';
  if(!ended&&running&&checked)$('status').textContent+=' ・ 王手';
  $('result').textContent=sharedReplay?'棋譜を再生したり、同じ開始局面に挑戦できます。':ended?ended.reason:!running?'オンライン接続と対局開始を待っています。':checked?(canAct(s.t)?'玉への王手を解消してください。':seatName(s.t)+'側の玉に王手がかかっています。'):'駒を選ぶと、指せるマスが光ります。';
  $('resign').disabled=Boolean(ended)||!running||Boolean(net?.pending);
  $('resign').hidden=Boolean(ended);$('undo').hidden=mode!=='ai'||Boolean(ended);
  $('undo').textContent='待った（'+undoLeft+'）';$('undo').setAttribute('aria-label','待った 残り'+undoLeft+'回');$('undo').disabled=!running||undoLeft<=0||undoTarget()<0;
  $('review-panel').hidden=!review;$('game-share-footer').hidden=configuring;$('share-site-game').hidden=Boolean(review);$('share-review').hidden=!review;
  const onlineLocked=isOnline()&&Boolean(net)&&!(net.role==='host'&&ended&&net.channel?.readyState==='open');
  $('new').disabled=onlineLocked;$('swap').disabled=onlineLocked;$('load').disabled=onlineLocked;$('seed').disabled=onlineLocked;
  $('new').textContent=isOnline()&&net?.role==='host'&&ended?'次の局面で再戦':'別の局面';
  $('count').textContent=moves.length?'· '+moves.length+'手':'';
  $('empty').hidden=moves.length!==0;
  const list=$('moves');
  list.replaceChildren(...moves.map((x,i)=>{const li=document.createElement('li');li.textContent=x;
    if(review){li.className='reviewable'+(review.cursor===i+1&&!review.branchCursor?' selected':'')+(badMove(i+1)?' bad':'');li.onclick=()=>reviewMain(i+1);li.tabIndex=0;li.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();reviewMain(i+1);}});}
    return li;}));if(!review)list.scrollTop=list.scrollHeight;
  if(review)renderReview();
}
function timeUI(){
  if(!s)return;
  for(const t of [1,-1]){
    const c=$('clock'+t),seat=$('seat'+t),n=remain(t);
    if(c){
      const byo=rule().byo,phase=byo?(n>byo?'持ち時間':'秒読み'):'';
      const display=phase==='持ち時間'?n-byo:n;
      const label=rule().unlimited?'∞':shown(display);
      if(c.textContent!==label)c.textContent=label;
      c.dataset.phase=phase;c.setAttribute('aria-label',side(t)+'の'+(rule().unlimited?'持ち時間なし（無制限）':(phase||'残り時間')+' '+label));
    }
    seat?.classList.toggle('active',s.t===t&&!ended&&running);
    seat?.classList.toggle('low',!rule().unlimited&&n<20000);
  }
}
// The effect is emitted only on a terminal result, never by render() or
// review navigation. No overlay takes focus, touches the clock or blocks input.
function clearResultFx(){
  clearTimeout(resultFxTimer);resultFxTimer=0;
  $('result-fx').hidden=true;$('result-confetti').replaceChildren();$('result-fx-label').textContent='';
}
function presentResult(r){
  if(resultFxGame===gameId||r?.interrupted||![1,0,-1].includes(r?.winner))return;
  resultFxGame=gameId;clearResultFx();
  const fx=$('result-fx'),label=$('result-fx-label'),confetti=$('result-confetti');
  const kind=r.winner===0?'draw':mode==='local'||r.winner===human?'win':'loss';
  fx.dataset.kind=kind;
  label.textContent=kind==='win'?(mode==='local'?side(r.winner)+'の勝利！':'勝利！'):kind==='loss'?'負け':'引き分け';
  const reduced=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches===true;
  if(kind==='win'&&!reduced){
    const colors=['#f5ca71','#f2a0a0','#a8d5bd','#f4ebd2','#8ebfda','#f2b76e'];
    const pieces=[];
    // Two lightweight cracker bursts, composed solely of CSS-moving paper.
    for(let i=0;i<58;i++){
      const u=rnd()/4294967296,v=rnd()/4294967296,w=rnd()/4294967296,z=rnd()/4294967296;
      const left=i%2===0,dir=left?1:-1,span=document.createElement('span');
      span.className='confetti-paper';
      const peak=dir*(14+29*u),fall=peak+dir*(6+18*w);
      span.setAttribute('style',[
        '--origin:'+((left?10:90)+(v-.5)*7).toFixed(2)+'%',
        '--launch:'+(57+8*w).toFixed(2)+'%',
        '--peak-x:'+peak.toFixed(2)+'vw','--peak-y:'+(-(27+26*v)).toFixed(2)+'vh',
        '--fall-x:'+fall.toFixed(2)+'vw','--fall-y:'+(46+26*z).toFixed(2)+'vh',
        '--spin-a:'+(dir*(110+380*z)).toFixed(0)+'deg','--spin-b:'+(dir*(560+740*u)).toFixed(0)+'deg',
        '--paper-w:'+(5+5*w).toFixed(1)+'px','--paper-h:'+(8+8*u).toFixed(1)+'px',
        '--paper-color:'+colors[i%colors.length],
        '--fall-duration:'+(1900+700*v).toFixed(0)+'ms','--paper-delay:'+(130*z).toFixed(0)+'ms'
      ].join(';'));pieces.push(span);
    }
    confetti.replaceChildren(...pieces);
  }
  fx.hidden=false;
  const id=gameId;resultFxTimer=setTimeout(()=>{if(gameId===id)clearResultFx();},kind==='win'&&!reduced?2850:1500);
}
function finish(r,times=null){
  if($('play-menu')?.open)$('play-menu').close();
  if(times)clock={...times};else clock[s.t]=remain(s.t);running=false;ended=r;sel=null;promotion=null;thinking=false;
  clearTimeout(aiTimer);worker?.terminate();worker=null;
  if($('promote').open)$('promote').close('cancel');
  startReview();render();revealReviewBoard(true);presentResult(r);
}
// The host is authoritative for clocks and orders online moves. Both peers
// independently validate all moves against the same game rules and catalog.
function finishAuthoritative(r){
  finish(r);if(isOnline()&&net?.role==='host'&&net.stage==='active')sendNet({type:'end',game:net.game,seq:moves.length,result:r,times:clockSnapshot()});
}
function commitMove(m,remote=null){
  if(ended||!running)return false;
  const t=s.t,remaining=remain(t);
  if(!remote&&!rule().unlimited&&!remaining){finishAuthoritative({winner:-t,reason:'時間切れ'});return false;}
  const declined=m.from>=0&&!m.prom&&ms.some(q=>q.from===m.from&&q.to===m.to&&q.p===m.p&&q.prom);
  const notation=E.notation(s,m)+(declined?'不成':''),n=E.apply(s,m);
  if(remote)clock={...remote.times};else clock[t]=afterMove(remaining);
  s=n;last=m;sel=null;started=performance.now();
  const check=E.check(s);
  states.push({key:E.key(s),mover:t,check});moves.push(notation);
  usiMoves.push(moveUSI(m));record.push({pos:s,move:{...m},times:{...clock}});
  ms=E.legal(s);const result=E.adjudicate(states,s,ms);
  if(result)finish(result,clock);
  else {render();schedule();}
  return true;
}
function play(m){
  if(review){reviewPlay(m);return;}
  if(!canAct(s.t)||!ms.some(q=>sameMove(q,m)))return;
  if(isOnline()&&net?.role==='guest'){
    net.pending=true;sel=null;render();
    sendNet({type:'play',game:net.game,seq:moves.length,m});return;
  }
  if(commitMove(m)&&isOnline()&&net?.role==='host'){
    sendNet({type:'move',game:net.game,seq:moves.length,m,key:E.key(s),times:{...clock}});
  }
}
function clickSquare(j){
  const pos=viewState(),legal=viewLegal();if(!canAct(pos.t)||promotion)return;
  if(pos.b[j]*pos.t>0){
    sel=sel?.from===j?null:{from:j};render();return;
  }
  if(!sel)return;
  const matches=legal.filter(m=>m.to===j&&m.from===sel.from&&(m.from>=0||m.p===sel.p));
  if(matches.length===1)play(matches[0]);
  else if(matches.length===2){promotion=matches;$('promote').showModal();}
}
// Desired total CPU turn time, not additional post-search time. The
// search's iterative best-move confidence is a difficulty proxy, not a
// validated estimate of objective position complexity or Elo.
function targetThinkMs(meta){
  let target;
  if(ms.length<=1)target=3000;
  else if(Number.isFinite(meta?.confidence)){
    const c=Math.max(0,Math.min(1,meta.confidence));
    const changes=Number.isFinite(meta.bestMoveChanges)?Math.max(0,meta.bestMoveChanges):0;
    const swing=Number.isFinite(meta.scoreSwing)?Math.max(0,meta.scoreSwing):0;
    // Reserve 10–13 seconds for exceptionally unstable iterations.
    const severe=c<0.16||(c<0.21&&changes>=3)||changes>=5;
    target=severe?10300+2400*Math.max(0,(0.21-c)/0.21):
      3000+5300*(1-c)**1.3+150*Math.min(changes,4)+1.5*Math.min(swing,150);
  }else{
    const boardMoves=ms.filter(x=>x.from>=0).length;
    const tactical=ms.filter(x=>x.from>=0&&(s.b[x.to]!==0||x.prom)).length;
    const branch=Math.log2(Math.max(1,boardMoves+0.2*(ms.length-boardMoves)));
    const proxy=Math.min(1,branch/7+Math.min(tactical,8)*0.035+(E.check(s)?0.12:0));
    target=3000+2500*proxy**1.3;
  }
  return target+(rnd()%501-250); // small, symmetric ±250 ms jitter
}
function waitForCpuTurn(id,legal,meta){
  // Include all time already spent on search/worker roundtrip in the target.
  // Never schedule extra waiting past the remaining clock minus 350 ms.
  const delay=Math.min(Math.max(0,targetThinkMs(meta)-Math.max(0,performance.now()-started)),
    Math.max(0,availableTime()-350));
  const commit=()=>{
    if(mode!=='ai'||gameId!==id||!thinking||ended||!running||s.t===human)return;
    thinking=false;clearTimeout(aiTimer);commitMove(legal);
  };
  if(delay>0)aiTimer=setTimeout(commit,delay);else commit();
}
function schedule(){
  if(mode!=='ai'||ended||s.t===human||thinking||!running)return;
  // A forced move needs no search, but follows the easy-turn target.
  if(ms.length===1){
    thinking=true;waitForCpuTurn(gameId,ms[0],null);return;
  }
  thinking=true;
  const id=gameId,level=gameLevel,randomSeed=rnd();
  const fallback=()=>modernLevel(level)?E.expertSearch(s,{timeMs:Math.max(20,Math.min(500,availableTime()-400)),history:states}).move:profileFor(level).kind==='M'?E.strongSearch(s,{timeMs:Math.max(1,Math.min(250,profileFor(level).timeMs,availableTime()-400)),history:states}).move:ChaosLadderPolicy.choose(E,s,profileFor(level),E.rng(randomSeed),states).move;
  const requestId=id+':'+moves.length;
  let resolved=false;
  function done(m,meta=null){
    if(mode!=='ai'||gameId!==id||!thinking||ended||s.t===human||resolved)return;
    resolved=true;clearTimeout(aiTimer);
    const keep=modernLevel(level)&&meta?.engine&&!meta.error;
    if(!keep){worker?.terminate();worker=null;if(modernLevel(level)&&meta?.error){sekireiFailed=true;$('summary').textContent='強化AIを利用できないため、簡易AIで続行します。';}}
    const legal=ms.find(x=>sameMove(x,m))??ms[0];
    waitForCpuTurn(id,legal,meta);
  }
  aiTimer=setTimeout(()=>{
    try{
      // Local HTML copies can fall back to a small synchronous search.
      if(!worker&&!sekireiFailed)worker=(location.protocol==='http:'||location.protocol==='https:')?new Worker('./worker.js?v=32'):null;
    }catch{worker=null;}
    if(!worker){done(availableTime()>650?fallback():ms[0],modernLevel(level)?{error:'unavailable'}:null);return;}
    worker.onmessage=e=>{const q=e.data;if(q?.requestId&&q.requestId!==requestId)return;if(q?.error)done(availableTime()>650?fallback():ms[0],q);else done(q?.move??q,q?.move?q:null);};
    worker.onerror=()=>done(availableTime()>650?fallback():ms[0],{error:'worker'});
    const limit=profileFor(level).timeMs, budgetMs=Math.max(1,Math.floor(Math.min(limit,availableTime()-750)));
    worker.postMessage({s,level,randomSeed,history:states,initial,usiMoves,requestId,budgetMs});
    aiTimer=setTimeout(()=>done(availableTime()>650?fallback():ms[0],{error:'timeout'}),Math.max(0,Math.min(modernLevel(level)?budgetMs+850:4500,availableTime()-700)));
  },Math.min(260,Math.max(0,availableTime()-800)));
}
function confirmIfStarted(question,action){
  if($('play-menu')?.open)$('play-menu').close();
  if((!running&&!net)||ended){action();return;}
  confirmAction=action;$('confirm-text').textContent=question;$('confirm').showModal();
}
$('promote').addEventListener('close',()=>{
  const options=promotion;promotion=null;
  const a=$('promote').returnValue;
  if(options&&['yes','no'].includes(a))play(options.find(m=>m.prom===(a==='yes')));
});
$('confirm').addEventListener('close',()=>{const a=confirmAction;confirmAction=null;if($('confirm').returnValue==='yes')a?.();});
$('promote').addEventListener('cancel',()=>{$('promote').returnValue='cancel';});
$('confirm').addEventListener('cancel',()=>{$('confirm').returnValue='no';});
function requestNew(n,seat){
  if(isOnline()&&net){if(net.role==='host'&&ended&&net.channel?.readyState==='open')startRoom(n,seat);return;}
  if(isOnline())timeId=preferredTime;showSetup(n,seat);
}
$('play-menu-open').onclick=()=>{if(!configuring&&!review){$('play-kifu-list').replaceChildren(...moves.map(text=>{const li=document.createElement('li');li.textContent=text;return li;}));$('play-menu').showModal();}};
$('new').onclick=()=>confirmIfStarted('この対局を終了し、別の局面を始めますか？',()=>requestNew(pickStart(),mode==='local'?1:Math.random()<.5?1:-1));
$('swap').onclick=()=>confirmIfStarted('この対局を終了し、同じ局面で先後を交代しますか？',()=>requestNew(seed,-human));
$('load').onclick=()=>{
  const v=$('seed').value.trim(),n=Number(v);
  if(!/^\d+$/.test(v)||!certified.has(n)){$('seed').setCustomValidity('この局面IDは存在しません。');$('seed').reportValidity();return;}
  confirmIfStarted('指定した局面で新しい対局を始めますか？',()=>{missingSeedNotice=false;requestNew(n,human);});
};
$('seed').oninput=()=>$('seed').setCustomValidity('');
$('resign').onclick=()=>{
  if(ended||!running)return;
  const loser=mode==='local'?s.t:human;
  confirmAction=()=>{
    if(ended||!running)return;
    if(isOnline()&&net?.role==='guest'){if(!net.pending){net.pending=true;render();sendNet({type:'resign',game:net.game});}}
    else finishAuthoritative({winner:-loser,reason:'投了'});
  };$('confirm-text').textContent=side(loser)+'が投了しますか？';$('confirm').showModal();
};
$('save').onclick=()=>{
  if($('play-menu')?.open)$('play-menu').close();
  const usi=[];let state=E.parse(initial);
  for(const st of states.slice(1)){
    const m=E.legal(state).find(m=>E.key(E.apply(state,m))===st.key);
    if(!m)break;
    const sq=i=>(9-i%9)+'abcdefghi'[Math.floor(i/9)];
    usi.push((m.from<0?' PLNSGBR'[m.p]+'*':sq(m.from))+sq(m.to)+(m.prom?'+':''));state=E.apply(state,m);
  }
  const lines=['ケイオス将棋 β','局面ID '+seed,matchName()+' ・ '+rule().label+(mode==='local'?'':' ・ あなた '+side(human)),'position sfen '+initial+(usi.length?' moves '+usi.join(' '):''),...moves.map((x,i)=>(i+1)+' '+x),ended?'終局: '+ended.reason:'対局中'];
  const url=URL.createObjectURL(new Blob([lines.join('\n')+'\n'],{type:'text/plain;charset=utf-8'})),a=document.createElement('a');
  a.href=url;a.download='chaos-shogi-'+seed+'.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
};
// Static-site signaling: private URL fragments carry offer/answer SDP.
// BroadcastChannel routes an answer opened in another same-origin browser
// tab to the original live host peer. Legacy v2 JSON remains accepted.
const roomStatus=msg=>{$('room-status').textContent=msg;$('game-online-status').textContent=msg;};
const nonceOK=x=>typeof x==='string'&&/^[0-9a-f]{32}$/.test(x);
function newNonce(){
  if(!globalThis.crypto?.getRandomValues)throw Error('安全な招待リンクを作れません');
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
}
let incomingInvite=null,answerRelay=null,answerRelayTimer=0,roomBus=null,relayedAnswer=false;
// Diagnostics retain only bounded, allow-listed states/candidate counts.
// Never retain SDP, ICE addresses, URLs, usernames, nonce, raw error text,
// user agent or peer identifier. Snapshot before close destroys RTC state.
const CANDIDATE_KINDS=['host','srflx','prflx','relay','other'];
const candidateKind=x=>CANDIDATE_KINDS.includes(x)?x:'other';
function countCandidates(desc){
  const counts={host:0,srflx:0,prflx:0,relay:0,other:0};
  if(!desc||typeof desc.sdp!=='string')return null;
  for(const line of desc.sdp.split(/\r?\n/))if(line.startsWith('a=candidate:')){
    const m=line.match(/(?:^|\s)typ\s+(\S+)/);counts[candidateKind(m?.[1])]++;
  }
  return counts;
}
const totalCandidates=x=>x?Object.values(x).reduce((a,b)=>a+b,0):null;
const safeState=(x,allowed)=>allowed.includes(x)?x:'unknown';
const errorName=e=>safeState(e?.name,['NotSupportedError','InvalidStateError','InvalidAccessError','OperationError','TypeError','SecurityError','NotAllowedError','SyntaxError','NetworkError','AbortError','RangeError']);
let diagnostic=null;
function beginDiag(role,stage){
  for(const p of ['rtc-diag','game-diag']){$(p).open=false;$(p+'-status').textContent='';}
  diagnostic={schema:1,role,stage,steps:[],start:performance.now(),local:null,sent:null,received:null,remote:null,hostMdns:0,gather:'unknown',ice:'unknown',connection:'unknown',signaling:'unknown',channel:'none',errors:{},route:'none',answerApplied:false,pair:null,failure:null,gatherDeadline:false,gatherPolicy:'pending',guestGrace:false,guestEarlyFailure:null,remoteSet:false,broker:'none'};
  diagStep(diagnostic,stage);return diagnostic;
}
function diagStep(d,stage){
  if(!d)return;d.stage=stage;
  if(d.steps.at(-1)?.stage!==stage){d.steps.push({stage,ms:Math.max(0,Math.round(performance.now()-d.start))});if(d.steps.length>24)d.steps.shift();}
  if(d===diagnostic)renderDiag();
}
function snapshotDiag(n){
  const d=n?.diag;if(!d||d.failure)return;
  const pc=n.pc;if(!pc){d.channel=n.channel?safeState(n.channel.readyState,['connecting','open','closing','closed']):'none';if(d===diagnostic)renderDiag();return;}
  d.gather=safeState(pc.iceGatheringState,['new','gathering','complete']);
  d.ice=safeState(pc.iceConnectionState,['new','checking','connected','completed','disconnected','failed','closed']);
  d.connection=safeState(pc.connectionState,['new','connecting','connected','disconnected','failed','closed']);
  d.signaling=safeState(pc.signalingState,['stable','have-local-offer','have-remote-offer','have-local-pranswer','have-remote-pranswer','closed']);
  d.channel=n.channel?safeState(n.channel.readyState,['connecting','open','closing','closed']):'none';
  d.local=countCandidates(pc.localDescription);d.remote=countCandidates(pc.remoteDescription);
  d.hostMdns=pc.localDescription?.sdp?.split(/\r?\n/).filter(x=>/^a=candidate:/.test(x)&&/\styp host(?:\s|$)/.test(x)&&/\.local(?:\s|$)/i.test(x)).length||0;
  if(d===diagnostic)renderDiag();
}
async function selectedPair(n){
  const d=n.diag;if(!d||d.failure||typeof n.pc?.getStats!=='function')return;
  try{
    const stats=await n.pc.getStats();if(net!==n||d.failure)return;
    let pair=null;
    for(const x of stats.values())if(x.type==='transport'&&x.selectedCandidatePairId){pair=stats.get(x.selectedCandidatePairId);break;}
    if(!pair)for(const x of stats.values())if(x.type==='candidate-pair'&&x.state==='succeeded'&&(x.selected||x.nominated)){pair=x;break;}
    if(!pair)return;
    const l=stats.get(pair.localCandidateId),r=stats.get(pair.remoteCandidateId);
    d.pair={local:candidateKind(l?.candidateType),remote:candidateKind(r?.candidateType),protocol:safeState(l?.protocol,['udp','tcp'])};
    if(d===diagnostic)renderDiag();
  }catch{}
}
function diagFailure(d,reason,e){
  if(!d||d.failure)return;d.failure={reason,elapsed:Math.max(0,Math.round(performance.now()-d.start)),...(e?{error:errorName(e)}:{})};
  if(d===diagnostic){renderDiag();if(reason!=='cancel')for(const p of ['rtc-diag','game-diag'])$(p).open=true;}
}
function diagHint(d){
  if(d?.route==='ws_relay_e2e')return d.failure?'暗号化中継への接続が終了しました。再招待または別の接続方法をお試しください。':d.channel==='open'?'暗号化された対局通信が開きました。':'暗号化中継で接続を準備中です。';
  if(d?.route==='peer_cloud'&&d?.failure?.reason?.startsWith('broker_'))return '接続仲介サービスで接続できませんでした。元の招待タブを確認し、必要なら手動接続をお試しください。';
  if(d?.route==='peer_cloud'&&d?.stage==='cloud_host_ready')return '招待リンクを相手に送り、元の招待タブを開いてお待ちください。';
  if(d?.role==='relay')return d.stage==='relay_ack'?'応答を元の招待タブに渡しました。接続の診断は元のタブをご確認ください。':d.stage==='relay_no_ack'?'元の招待タブから確認が届きません。応答リンクを手動で適用してください。':'元の招待タブへの応答受け渡しを確認しています。';
  if(d?.failure?.reason==='cancel')return '接続操作を終了しました。終了直前の状態です。';
  if(d?.failure?.reason==='unsupported')return 'このブラウザではWebRTCが利用できません。';
  if(d?.failure?.reason==='no_local_candidates'||(d?.sent&&totalCandidates(d.sent)===0))return '自端末の接続候補が0件です。リンクは作成していません。ブラウザ・ネットワーク設定を確認し再招待してください。';
  if((d?.remote||d?.received)&&totalCandidates(d.remote||d.received)===0)return '相手のリンクに接続候補がありません。相手側でも診断を確認してください。';
  if(d?.guestGrace&&!d.failure)return '応答リンクを返すための待機時間です。招待者が元のタブで速やかに応答を適用してください。復旧するとは限りません。';
  if(d?.role==='host'&&!d.answerApplied&&d.sent)return '応答がまだ適用されていません。元の招待タブをご確認ください。';
  if(d?.ice==='failed')return 'ICE接続候補の組み合わせが成立しませんでした。端末のファイアウォール、Wi-Fiの端末間通信制限、mDNSなども考えられますが、この情報だけでは特定できません。';
  if(d?.channel==='open')return 'データ通信が開きました。';
  if(d?.ice==='connected'||d?.ice==='completed'||d?.connection==='connected')return 'ICE接続は成立していますが、対局用データ通信はまだ開いていません。';
  if(d?.ice==='checking')return 'ICE接続確認中です。対局用データ通信が開くまでお待ちください。';
  return '接続の進行状況です。失敗時は両端末の診断情報を比較してください。';
}
const formatCandidates=x=>x?CANDIDATE_KINDS.map(k=>k+'='+x[k]).join(' '):'未設定';
function diagnosticText(d){
  if(!d)return '';
  const lines=['Chaos Shogi 接続診断 v1','役割: '+d.role,'最後の段階: '+d.stage,'失敗: '+(d.failure?d.failure.reason+(d.failure.error?' / '+d.failure.error:''):'なし'),'終了時経過(ms): '+(d.failure?d.failure.elapsed:'進行中'),
    '経路: '+d.route,'仲介: '+d.broker,'相手SDP適用: '+(d.remoteSet?'yes':'no'),'招待者の応答適用: '+(d.answerApplied?'yes':'no'),
    'ICE gathering: '+d.gather+' / timeout: '+(d.gatherDeadline?'yes':'no')+' / policy: '+d.gatherPolicy,'参加者の応答猶予: '+(d.guestGrace?'yes':'no')+' / 早期障害: '+(d.guestEarlyFailure||'なし'),'ICE connection: '+d.ice,'Peer connection: '+d.connection,'Signaling: '+d.signaling,'DataChannel: '+d.channel,
    '自端末候補: '+formatCandidates(d.local),'自端末mDNS host候補: '+d.hostMdns,'送信リンク候補: '+formatCandidates(d.sent),'受信リンク候補: '+formatCandidates(d.received),'相手の適用済み候補: '+formatCandidates(d.remote),
    'ICE candidate errors: '+(Object.keys(d.errors).length?Object.entries(d.errors).map(([k,v])=>k+'='+v).join(' '):'なし'),
    '選択ペア: '+(d.pair?d.pair.local+' / '+d.pair.remote+' / '+d.pair.protocol:'不明'),
    '経過(ms): '+d.steps.map(x=>x.stage+'@'+x.ms).join(' → ')];
  return lines.join('\n');
}
function renderDiag(){
  for(const p of ['rtc-diag','game-diag']){
    $(p).hidden=!diagnostic||(p==='game-diag'&&!isOnline());
    $(p+'-hint').textContent=diagnostic?diagHint(diagnostic):'';
    $(p+'-text').value=diagnosticText(diagnostic);
  }
}
for(const p of ['rtc-diag','game-diag'])$(p+'-copy').onclick=async()=>{
  const out=$(p+'-text'),status=$(p+'-status');if(!diagnostic)return;
  try{await navigator.clipboard.writeText(out.value);status.textContent='診断情報をコピーしました。';}catch{out.focus();out.select();status.textContent='選択しました。手動でコピーしてください。';}
};
function roomControls(){
  $('ws-host-room').hidden=!relayEnabled();$('cloud-host-room').hidden=relayEnabled();$('p2p-host-room').hidden=!relayEnabled();$('ws-host-room').disabled=Boolean(net);$('p2p-host-room').disabled=Boolean(net);
  const receiving=Boolean(incomingInvite||answerRelay||relayedAnswer||net?.role==='guest');
  $('copy-received-link').hidden=!answerRelay;
  $('host-action').hidden=receiving||Boolean(net);
  $('join-room').hidden=receiving||Boolean(net);
  $('time-options').hidden=receiving;
  $('setup-seed-row').hidden=receiving;
  $('setup-help').textContent=receiving?'招待者の開始局面・持ち時間で対局します。':'対局モード・CPUレベル・持ち時間を選択してください。';
  $('online-instructions').hidden=receiving;

  $('host-room').disabled=Boolean(net);$('cloud-host-room').disabled=Boolean(net);$('join-room').disabled=Boolean(net);$('join-link').disabled=Boolean(net);
  $('invite-received').hidden=Boolean(net)||!incomingInvite;
  $('leave-room').hidden=!net;
  $('accept-answer').hidden=!(net?.role==='host'&&net.stage==='offer');configUI();
}
function cleanRoomHash(){
  try{const u=new URL(location.href);if(/^#(?:invite|answer|room|ws)=/.test(u.hash)){u.hash='';history.replaceState(null,'',u);}}catch{}
}
function clearRelay(){clearTimeout(answerRelayTimer);answerRelay=null;}
function clearCodes(){
  incomingInvite=null;relayedAnswer=false;clearRelay();cleanRoomHash();
  $('rtc-in').value='';$('rtc-out').value='';$('room-link').value='';$('rtc-out-box').hidden=true;$('rtc-legacy-out').hidden=true;$('invite-received').hidden=true;
}
function roomLink(x){
  const url=new URL(SITE_URL);url.hash=(x.type==='offer'?'invite':'answer')+'='+encodeURIComponent(JSON.stringify(x));return url.href;
}
function showCode(description,label,n){
  n.diag.sent=countCandidates(description);snapshotDiag(n);diagStep(n.diag,description.type==='offer'?'offer_sent_ready':'answer_sent_ready');
  const x={v:2,type:description.type,sdp:description.sdp,...(n.nonce?{nonce:n.nonce}:{})};
  $('rtc-out').value=JSON.stringify(x);$('room-link').value=n.nonce?roomLink(x):'';
  $('rtc-out-label').textContent=label;$('rtc-out-box').hidden=!n.nonce;$('rtc-legacy-out').hidden=false;if(!n.nonce)$('rtc-details').open=true;
  $('share-room-link').hidden=typeof navigator.share!=='function';
  $('room-link-note').textContent=x.type==='offer'?'このタブを閉じずに、相手の応答リンクを待ってください。':'招待者に返してください。招待者は元のタブを閉じず、同じブラウザの別タブですぐに応答リンクを開きます。この参加タブも閉じないでください（最大75秒待機）。';
  if(totalCandidates(n.diag.sent)===0){$('room-link-note').textContent+=' 接続候補が0件です。接続できない可能性があるため、いったん終了して再招待してください。';$('rtc-diag').open=true;}else if(n.diag.gatherDeadline){$('room-link-note').textContent+=' 候補取得が制限時間内に完了しなかったため、現在の候補だけを使用します。';}else if(n.diag.gatherPolicy==='early_srflx'||n.diag.gatherPolicy==='early_host'){$('room-link-note').textContent+=' 取得済みの候補で早めにリンクを作成しました。';}
}
function parseEnvelope(raw,type){
  if(typeof raw!=='string'||raw.length>100000)throw Error('リンクまたはコードが長すぎます');
  let x;try{
    const trimmed=raw.trim();
    if(trimmed.startsWith('{'))x=JSON.parse(trimmed);
    else{
      const url=new URL(trimmed),site=new URL(SITE_URL);
      if(url.origin!==site.origin||url.pathname!==site.pathname)throw Error();
      const prefix=type==='offer'?'#invite=':'#answer=';
      if(!url.hash.startsWith(prefix))throw Error();
      x=JSON.parse(decodeURIComponent(url.hash.slice(prefix.length)));
      if(!nonceOK(x?.nonce))throw Error();
    }
  }catch{throw Error('リンクまたはコードが正しくありません');}
  if(x?.v!==2||x.type!==type||typeof x.sdp!=='string'||x.sdp.length>60000||!x.sdp.startsWith('v=0')||(x.nonce!==undefined&&!nonceOK(x.nonce)))throw Error(type==='offer'?'有効な招待リンクを入力してください':'有効な応答リンクを入力してください');
  return {v:2,type:x.type,sdp:x.sdp,...(x.nonce?{nonce:x.nonce}:{})};
}
const description=x=>({type:x.type,sdp:x.sdp});
function offerFromLocation(){
  const hash=location.hash||'';
  if(!/^#(?:invite|answer|room|ws)=/.test(hash))return;
  if(hash.startsWith('#ws=')){
    cleanRoomHash();if(!configuring||net){roomStatus('対局を終了してから招待リンクを開いてください。');return;}
    mode='online';clearCodes();roomControls();
    try{void joinRelay(globalThis.ChaosRelayCrypto.parseInvite(hash));}catch{roomStatus('招待リンクが正しくありません。');}return;
  }
  if(hash.startsWith('#room=')){
    cleanRoomHash();
    if(!configuring||net){roomStatus('対局を終了してから招待リンクを開いてください。');return;}
    const id=hash.slice(6);
    mode='online';clearCodes();roomControls();
    if(!cloudIdOK(id)){roomStatus('招待リンクが正しくありません。');return;}
    void joinCloud(id);return;
  }
  const type=hash.startsWith('#invite=')?'offer':'answer';
  cleanRoomHash();
  if(net?.role==='host'&&net.stage==='offer'&&type==='answer'){
    try{void applyAnswer(net,parseEnvelope(SITE_URL+hash,'answer'),'same_tab');}catch(e){roomStatus(e.message);}return;
  }
  if(!configuring||net)return roomStatus('対局を終了してからリンクを開いてください。');
  mode='online';clearCodes();roomControls();
  try{
    const x=parseEnvelope(SITE_URL+hash,type);
    if(type==='offer'){
      beginDiag('guest','invite_received');diagnostic.received=countCandidates(x);renderDiag();incomingInvite=x;$('rtc-in').value=JSON.stringify(x);$('invite-received-text').textContent='招待リンクを受け取りました。参加を押すと応答リンクが作られます。';
      roomStatus('招待を受け取りました。');roomControls();
    }else{
      $('rtc-in').value=roomLink(x);$('rtc-details').open=true;
      beginDiag('relay','relay_wait');diagnostic.route='broadcast';diagnostic.received=countCandidates(x);renderDiag();answerRelay=x;roomControls();
      roomStatus('元の招待タブへ応答リンクを送っています…');
      if(roomBus)roomBus.postMessage({kind:'answer',answer:x});
      answerRelayTimer=setTimeout(()=>{if(answerRelay===x){diagStep(diagnostic,'relay_no_ack');roomStatus('元の招待タブを開き、下の応答リンクを貼り付けて「応答を適用」を押してください。');}},1200);
    }
  }catch(e){roomStatus(e.message);}
}
function initRoomBus(){
  if(typeof BroadcastChannel!=='function')return;
  try{
    roomBus=new BroadcastChannel('chaos-shogi-invite-v1');
    roomBus.onmessage=async e=>{
      const msg=e.data;
      if(msg?.kind==='answer'&&net?.role==='host'&&net.stage==='offer'&&nonceOK(msg.answer?.nonce)&&msg.answer.nonce===net.nonce){
        const n=net;let x;try{x=parseEnvelope(JSON.stringify(msg.answer),'answer');}catch{return;}
        // Reserve the phase synchronously before awaiting, preventing repeats.
        if(await applyAnswer(n,x,'broadcast'))roomBus.postMessage({kind:'received',nonce:x.nonce});
      }else if(msg?.kind==='received'&&answerRelay&&msg.nonce===answerRelay.nonce){
        diagStep(diagnostic,'relay_ack');clearRelay();relayedAnswer=true;$('rtc-in').value='';$('rtc-details').open=false;roomControls();
        roomStatus('元の招待タブへ応答を送りました。元のタブに戻ってください。');
      }
    };
  }catch{roomBus=null;}
}
// Non-trickle: freeze the link once useful candidates have settled;
// do not wait 12s while the guest's ICE checks are already running.
const ICE_POLL_MS=100,ICE_SRFLX_SETTLE_MS=300,ICE_HOST_WAIT_MS=1800,ICE_ZERO_MAX_MS=25000,GUEST_ANSWER_GRACE_MS=75000;
function gather(n){
  const pc=n.pc,d=n.diag,started=performance.now();diagStep(d,'gathering');snapshotDiag(n);
  return new Promise(resolve=>{
    let timer,firstUseful=null,changedAt=started,signature='';
    const done=policy=>{
      clearTimeout(timer);n.cancelGather=null;if(!d.failure){d.gatherPolicy=policy;d.gatherDeadline=policy==='zero_timeout';snapshotDiag(n);}resolve();
    };
    const check=()=>{
      if(net!==n){done('cancelled');return;}
      const now=performance.now(),c=countCandidates(pc.localDescription),total=totalCandidates(c)||0;
      if(pc.iceGatheringState==='complete'){done('complete');return;}
      const sign=JSON.stringify(c);
      if(sign!==signature){signature=sign;changedAt=now;}
      if(total>0&&firstUseful===null)firstUseful=now;
      // Prefer a STUN-discovered candidate plus any LAN candidate already
      // available. Briefly settle additional candidates; never postpone an
      // otherwise usable link indefinitely because a STUN server is slow.
      if(total>0&&c.srflx>0&&now-changedAt>=ICE_SRFLX_SETTLE_MS){done('early_srflx');return;}
      if(firstUseful!==null&&now-firstUseful>=ICE_HOST_WAIT_MS){done('early_host');return;}
      if(now-started>=ICE_ZERO_MAX_MS){done(total>0?'early_host':'zero_timeout');return;}
      timer=setTimeout(check,ICE_POLL_MS);
    };
    n.cancelGather=()=>done('cancelled');check();
  });
}
function usableLocalCandidates(n){
  snapshotDiag(n);
  if(totalCandidates(n.diag.local)>0)return true;
  n.diag.sent=null;netError(n,'接続候補が0件のため、リンクを作成できませんでした。再招待してください。','no_local_candidates');
  return false;
}
function closeRoom(reason='',notify=true,code='cancel'){
  const n=net;if(!n){roomControls();return;}
  // Mark the object inactive first so closing it cannot race a late packet.
  snapshotDiag(n);diagFailure(n.diag,code);net=null;n.cancelGather?.();clearTimeout(n.disconnectTimer);clearTimeout(n.phaseTimer);clearTimeout(n.guestGraceTimer);clearTimeout(n.cloudTimer);clearTimeout(n.wsTimer);
  if(notify&&n.channel?.readyState==='open')try{n.channel.send(JSON.stringify({type:'leave'}));}catch{}
  try{n.channel?.close();}catch{}try{n.peer?.destroy();}catch{}try{n.pc?.close();}catch{}
  clearCodes();roomControls();
  if(reason){roomStatus(reason);if(running&&!ended)finish({winner:0,reason,interrupted:true});else render();}
}
function netError(n,reason,code='transport_error',e){if(net===n){snapshotDiag(n);diagFailure(n.diag,code,e);closeRoom(reason,true,code);}}
function sendNet(msg){
  const n=net;if(!n||n.channel?.readyState!=='open'){if(n)netError(n,'相手との接続が切れました。');return false;}
  try{n.channel.send(JSON.stringify(msg));return true;}catch{netError(n,'通信に失敗しました。');return false;}
}
function phaseTimeout(n,ms,reason){clearTimeout(n.phaseTimer);n.phaseTimer=setTimeout(()=>netError(n,reason,n.stage==='connecting'?'answer_connection_timeout':n.stage==='await-start'?'game_start_timeout':'phase_timeout'),ms);}
// A guest may begin checking before the offerer has received the manual
// answer link. Retain the live peer and frozen link for a bounded window.
// Browser ICE recovery is best-effort; never claim failure was fixed.
function awaitingGuestAnswer(n){
  return n.role==='guest'&&(n.stage==='preparing'||n.stage==='answer')&&n.channel?.readyState!=='open';
}
function guestEarlyFailure(n,code){
  if(!awaitingGuestAnswer(n))return false;
  const d=n.diag;
  d.guestEarlyFailure=code;d.guestGrace=true;diagStep(d,'guest_waiting_answer');
  if(n.stage==='answer')roomStatus('接続がまだ成立していません。直ちに応答リンクを招待者へ返してください。参加タブはそのままお待ちください。');
  return true;
}
function startGuestGrace(n){
  clearTimeout(n.guestGraceTimer);n.diag.guestGrace=true;
  n.guestGraceTimer=setTimeout(()=>{
    if(net===n&&awaitingGuestAnswer(n))netError(n,'応答リンクを返す待機時間が終了し、接続できませんでした。診断情報を確認して再招待してください。','guest_answer_grace_timeout');
  },GUEST_ANSWER_GRACE_MS);
  renderDiag();
}
function initRoom(role){
  const d=beginDiag(role,'peer_create');
  if(typeof RTCPeerConnection==='undefined'){diagFailure(d,'unsupported');throw Error('このブラウザはオンライン対局に対応していません');}
  // STUN obtains a public candidate; no TURN relay is configured.
  const pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]});
  const n={role,pc,diag:d,stage:'preparing',channel:null,game:null,pending:false,disconnectTimer:null,phaseTimer:null,guestGraceTimer:null,cancelGather:null};
  net=n;snapshotDiag(n);roomControls();render();
  pc.onicegatheringstatechange=()=>{if(net===n)snapshotDiag(n);};
  pc.onsignalingstatechange=()=>{if(net===n)snapshotDiag(n);};
  pc.onicecandidate=()=>{if(net===n)snapshotDiag(n);};
  pc.onicecandidateerror=e=>{
    if(net!==n||d.failure)return;const k=Number.isInteger(e.errorCode)&&e.errorCode>=300&&e.errorCode<=799?String(e.errorCode):'other';
    d.errors[k]=(d.errors[k]||0)+1;snapshotDiag(n);
  };
  pc.oniceconnectionstatechange=()=>{
    if(net!==n)return;snapshotDiag(n);
    if(d.ice==='checking')diagStep(d,'ice_checking');
    if(d.ice==='connected'||d.ice==='completed'){if(d.channel!=='open')diagStep(d,'ice_connected');void selectedPair(n);}
    if(d.ice==='failed'&&!guestEarlyFailure(n,'ice_failed'))netError(n,'ICE接続が成立しませんでした。双方の診断情報を確認してください。','ice_failed');
  };
  pc.onconnectionstatechange=()=>{
    if(net!==n)return;
    snapshotDiag(n);const st=pc.connectionState;
    if((st==='failed'&&!guestEarlyFailure(n,'peer_failed'))||st==='closed')netError(n,'接続できませんでした。双方の診断情報を確認してください。',d.ice==='failed'?'ice_failed':'peer_'+st);
    else if(st==='disconnected'){
      if(guestEarlyFailure(n,'peer_disconnected'))return;
      roomStatus('接続が不安定です。復旧を待っています。');
      clearTimeout(n.disconnectTimer);n.disconnectTimer=setTimeout(()=>netError(n,'接続が切れたため対局を中断しました。'),10000);
    }else if(st==='connected'){
      clearTimeout(n.disconnectTimer);n.disconnectTimer=null;
      if(d.channel!=='open')diagStep(d,'peer_connected');void selectedPair(n);
      if(n.stage==='active')roomStatus('接続中 · '+(n.role==='host'?'招待者':'参加者'));
    }
  };
  pc.ondatachannel=e=>{
    if(net!==n||role!=='guest'||n.channel||e.channel.label!=='chaos-v2'){e.channel.close();return;}
    attachChannel(n,e.channel);
  };
  return n;
}
function attachChannel(n,ch){
  n.channel=ch;snapshotDiag(n);diagStep(n.diag,'datachannel_created');
  ch.onopen=()=>{
    if(net!==n)return;
    n.diag.guestGrace=false;clearTimeout(n.cloudTimer);clearTimeout(n.guestGraceTimer);clearTimeout(n.disconnectTimer);snapshotDiag(n);diagStep(n.diag,'datachannel_open');void selectedPair(n);clearTimeout(n.phaseTimer);
    roomStatus('接続しました。対局の準備中です。');clearCodes();roomControls();
    if(n.role==='host')startRoom(seed,human);else {n.stage='await-start';phaseTimeout(n,20000,'相手から対局情報が届きませんでした。');}
  };
  ch.onmessage=e=>{
    if(net!==n)return;
    try{
      if(typeof e.data!=='string'||e.data.length>10000)throw Error('invalid message');
      receiveNet(n,JSON.parse(e.data));
    }catch(e){netError(n,'対局情報の同期に失敗しました。対局を中断しました。');}
  };
  ch.onclose=()=>netError(n,'相手との接続を終了しました。','datachannel_closed');
  ch.onerror=()=>netError(n,'通信エラーのため対局を中断しました。','datachannel_error');
}
// PeerJS Cloud brokers the initial handshake only. Pin the vendored client
// and supply STUN-only ICE policy explicitly (no bundled TURN defaults).
const CLOUD_LABEL='chaos-v2',CLOUD_PROTOCOL='chaos-shogi-one-link-v1';
const cloudIdOK=id=>typeof id==='string'&&/^chaos-[a-f0-9]{32}$/.test(id);
function newCloudId(){return 'chaos-'+newNonce();}
function cloudTimeout(n,ms,reason,code){
  clearTimeout(n.cloudTimer);n.cloudTimer=setTimeout(()=>netError(n,reason,code),ms);
}
function cloudErrorCode(e){
  return safeState(e?.type,['browser-incompatible','disconnected','invalid-id','invalid-key','network','peer-unavailable','server-error','socket-error','socket-closed','ssl-unavailable','unavailable-id','webrtc']);
}
function watchCloudRTC(n,conn){
  const pc=conn.peerConnection;if(!pc||n.pc===pc)return;
  n.pc=pc;snapshotDiag(n);
  const refresh=()=>{if(net===n)snapshotDiag(n);};
  pc.addEventListener('icegatheringstatechange',refresh);
  pc.addEventListener('signalingstatechange',refresh);
  pc.addEventListener('icecandidate',refresh);
  pc.addEventListener('icecandidateerror',e=>{
    if(net!==n||n.diag.failure)return;const k=Number.isInteger(e.errorCode)&&e.errorCode>=300&&e.errorCode<=799?String(e.errorCode):'other';
    n.diag.errors[k]=(n.diag.errors[k]||0)+1;refresh();
  });
  pc.addEventListener('iceconnectionstatechange',()=>{
    if(net!==n)return;refresh();const d=n.diag;
    if(d.ice==='checking')diagStep(d,'ice_checking');
    if(d.ice==='connected'||d.ice==='completed'){if(d.channel!=='open')diagStep(d,'ice_connected');void selectedPair(n);}
    if(d.ice==='failed')netError(n,'直接接続が成立しませんでした。診断情報を確認してください。','ice_failed');
  });
  pc.addEventListener('connectionstatechange',()=>{
    if(net!==n)return;refresh();const d=n.diag;
    if(d.connection==='failed'||d.connection==='closed')netError(n,'直接接続が成立しませんでした。診断情報を確認してください。',d.ice==='failed'?'ice_failed':'peer_'+d.connection);
    else if(d.connection==='disconnected'){
      roomStatus('接続が不安定です。復旧を待っています。');clearTimeout(n.disconnectTimer);n.disconnectTimer=setTimeout(()=>netError(n,'接続が切れました。','peer_disconnected'),10000);
    }else if(d.connection==='connected'){
      clearTimeout(n.disconnectTimer);n.disconnectTimer=null;if(d.channel!=='open')diagStep(d,'peer_connected');void selectedPair(n);
      if(n.stage==='active')roomStatus('接続中 · '+(n.role==='host'?'招待者':'参加者'));
    }
  });
}
function cloudAttach(n,conn){
  if(net!==n||n.channel||conn.label!==CLOUD_LABEL||conn.metadata?.protocol!==CLOUD_PROTOCOL||conn.serialization!=='json'){conn.close();return false;}
  // PeerJS owns its own event handlers. Adapt its ordered, reliable JSON
  // DataConnection to our existing string-based, validated game protocol.
  let opened=false,closed=false;
  const bridge={get readyState(){return closed?'closed':conn.open?'open':'connecting';},send:data=>conn.send(data),close:()=>{closed=true;conn.close();}};
  n.conn=conn;n.stage='connecting';watchCloudRTC(n,conn);attachChannel(n,bridge);
  diagStep(n.diag,'cloud_data_connecting');roomStatus('相手と直接接続しています。');
  cloudTimeout(n,35000,'直接接続できませんでした。診断情報を確認してください。','cloud_data_timeout');
  const onOpen=()=>{if(net!==n||opened)return;opened=true;watchCloudRTC(n,conn);bridge.onopen?.();};
  conn.on('open',onOpen);
  conn.on('data',data=>{if(net===n)bridge.onmessage?.({data});});
  conn.on('close',()=>{closed=true;if(net===n)bridge.onclose?.();});
  conn.on('error',e=>{if(net===n)netError(n,'直接接続でエラーが発生しました。診断情報を確認してください。','cloud_data_'+cloudErrorCode(e));});
  if(conn.open)queueMicrotask(onOpen);
  return true;
}
function initCloudPeer(role,id,remoteId=null){
  const d=beginDiag(role,'cloud_broker_connecting');d.route='peer_cloud';d.broker='connecting';
  if(typeof globalThis.Peer!=='function'){diagFailure(d,'broker_unavailable');roomStatus('接続仲介を利用できません。手動接続をお試しください。');return null;}
  const n={role,pc:null,diag:d,stage:'cloud-registering',channel:null,game:null,pending:false,disconnectTimer:null,phaseTimer:null,cloudTimer:null,cloud:true};
  net=n;roomControls();render();roomStatus('接続仲介サービスに接続しています。');
  try{
    const peer=n.peer=new globalThis.Peer(id,{host:'0.peerjs.com',port:443,path:'/',secure:true,debug:0,config:{iceServers:[{urls:'stun:stun.l.google.com:19302'}],sdpSemantics:'unified-plan'}});
    cloudTimeout(n,20000,'接続仲介サービスに接続できませんでした。手動接続をお試しください。','broker_timeout');
    peer.on('open',actualId=>{
      if(net!==n||n.stage!=='cloud-registering')return;
      if(actualId!==id){netError(n,'招待IDを登録できませんでした。再招待してください。','broker_id_mismatch');return;}
      d.broker='open';clearTimeout(n.cloudTimer);
      if(role==='host'){
        n.stage='cloud-waiting';diagStep(d,'cloud_host_ready');
        const url=new URL(SITE_URL);url.hash='room='+id;
        $('room-link').value=url.href;$('rtc-out-label').textContent='相手に送る招待リンク';
        $('rtc-out-box').hidden=false;$('rtc-legacy-out').hidden=true;$('share-room-link').hidden=typeof navigator.share!=='function';
        $('room-link-note').textContent='相手がリンクを開くと自動で接続します。このタブを閉じずにお待ちください（招待は10分間有効）。';
        roomStatus('招待リンクを相手に送ってください。応答リンクは不要です。');
        cloudTimeout(n,600000,'招待の待機時間が終了しました。再招待してください。','broker_invite_expired');
      }else{
        diagStep(d,'cloud_guest_connecting');
        try{
          const conn=peer.connect(remoteId,{label:CLOUD_LABEL,metadata:{protocol:CLOUD_PROTOCOL},serialization:'json',reliable:true});
          if(!conn||!cloudAttach(n,conn))netError(n,'招待者に接続できませんでした。','broker_connect_error');
        }catch(e){netError(n,'招待者に接続できませんでした。','broker_connect_error',e);}
      }
    });
    peer.on('connection',conn=>{
      if(net!==n||role!=='host'||n.stage!=='cloud-waiting'||!cloudAttach(n,conn))try{conn.close();}catch{}
    });
    peer.on('call',call=>{try{call.close();}catch{}});
    peer.on('error',e=>{
      if(net!==n)return;
      // A lost signaling socket should not end an already-open P2P game.
      if(n.channel?.readyState==='open'){d.broker='unavailable';renderDiag();return;}
      d.broker='error';
      netError(n,'接続仲介に失敗しました。招待が有効か確認し、必要なら手動接続をお試しください。','broker_'+cloudErrorCode(e));
    });
    peer.on('disconnected',()=>{
      if(net!==n)return;d.broker='disconnected';renderDiag();
      if(n.channel?.readyState!=='open')netError(n,'接続仲介サービスとの通信が切れました。手動接続をお試しください。','broker_disconnected');
    });
    peer.on('close',()=>{if(net===n)netError(n,'接続を終了しました。','broker_closed');});
    return n;
  }catch(e){netError(n,'接続仲介を利用できません。手動接続をお試しください。','broker_create_error',e);return null;}
}
$('cloud-host-room').onclick=()=>{
  if(net||!isOnline())return;
  try{missingSeedNotice=false;pickTime();newGame(seed,human,true);clearCodes();initCloudPeer('host',newCloudId());}
  catch(e){roomStatus('招待リンクを作成できませんでした。手動接続をお試しください。');}
};
function joinCloud(id){
  if(net||!isOnline()||!cloudIdOK(id))return;
  try{newGame(seed,human,true);clearCodes();initCloudPeer('guest',newCloudId(),id);}
  catch(e){roomStatus('招待リンクを利用できませんでした。手動接続をお試しください。');}
}
// Optional Workers WebSocket relay. The room URL contains only a random
// capability id + secret in its fragment. No AES key or plaintext move is
// sent to the relay; role-auth tokens are domain-separated HKDF outputs.
function relayEnabled(){
  return typeof globalThis.ChaosRelayURL==='string'&&Boolean(globalThis.ChaosRelayURL)&&typeof globalThis.WebSocket==='function'&&Boolean(globalThis.crypto?.subtle)&&Boolean(globalThis.ChaosRelayCrypto);
}
function relayTimeout(n,ms,code){
  clearTimeout(n.wsTimer);n.wsTimer=setTimeout(()=>netError(n,'暗号化中継に接続できませんでした。診断情報を確認してください。',code),ms);
}
function showRelayLink(n,invite){
  $('room-link').value=globalThis.ChaosRelayCrypto.inviteLink(SITE_URL,invite);
  $('rtc-out-label').textContent='相手に送る招待リンク';$('rtc-out-box').hidden=false;$('rtc-legacy-out').hidden=true;
  $('share-room-link').hidden=typeof navigator.share!=='function';
  $('room-link-note').textContent='相手がリンクを開くと自動で接続します。このタブは閉じずにお待ちください（招待は10分間有効）。';
}
async function initRelay(role,invite){
  const d=beginDiag(role,'relay_preparing');d.route='ws_relay_e2e';d.broker='connecting';
  if(!relayEnabled()){diagFailure(d,'relay_unavailable');roomStatus('暗号化中継を利用できません。別の接続方法をお試しください。');return;}
  const n={role,pc:null,diag:d,stage:'relay-registering',channel:null,game:null,pending:false,wsTimer:null};
  net=n;roomControls();render();roomStatus('暗号化中継に接続しています。');
  relayTimeout(n,20000,'relay_register_timeout');
  let session,ws;
  try{
    session=await globalThis.ChaosRelayCrypto.session(invite,role);
    if(net!==n)return;
    const u=new URL(globalThis.ChaosRelayURL);u.protocol=u.protocol==='https:'?'wss:':'ws:';u.pathname='/r/'+invite.room;u.search='';u.hash='';
    ws=n.ws=new WebSocket(u.href);
    let open=false,closed=false,helloSent=false,registered=false,outSeq=0,inSeq=0,outTail=Promise.resolve(),inTail=Promise.resolve();
    const fail=()=>{if(net===n)netError(n,'暗号化中継の通信に失敗しました。','relay_protocol_error');};
    const send=x=>{if(ws.readyState!==1)throw Error('socket not open');ws.send(JSON.stringify(x));};
    const bridge={get readyState(){return closed?'closed':open?'open':'connecting';},
      send:data=>{
        if(!open||closed)throw Error('channel not open');
        const seq=++outSeq;outTail=outTail.then(async()=>send(await session.encrypt(data,seq))).catch(fail);
      },
      close:()=>{
        if(closed)return;closed=true;open=false;
        // Flush an already-enqueued encrypted leave. Pending failures or
        // unregistered sockets close immediately; never reuse session keys.
        if(ws.readyState===1)outTail.finally(()=>{try{ws.close(1000,'closed');}catch{}});
        else try{ws.close();}catch{}
      }
    };
    attachChannel(n,bridge);
    ws.onopen=()=>{if(net===n)try{send(session.auth);}catch{fail();}};
    ws.onmessage=e=>{
      if(net!==n)return;
      inTail=inTail.then(async()=>{
        if(net!==n)return;
        if(typeof e.data!=='string'||e.data.length>14000)throw Error('envelope');
        const x=JSON.parse(e.data);
        if(x.op==='registered'){
          if(registered||x.role!==role)throw Error('register');
          registered=true;d.broker='authenticated';diagStep(d,role==='host'?'relay_host_ready':'relay_guest_ready');n.stage='relay_waiting';
          if(role==='host'){showRelayLink(n,invite);roomStatus('招待リンクを相手に送ってください。応答リンクは不要です。');relayTimeout(n,610000,'relay_invite_expired');}
          else {roomStatus('招待者との暗号化接続を準備しています。');relayTimeout(n,20000,'relay_peer_timeout');}
          return;
        }
        if(x.op==='peer_ready'){
          if(!registered||helloSent)throw Error('peer ready');
          helloSent=true;n.stage='relay_handshake';diagStep(d,'relay_key_exchange');roomStatus('暗号化接続を確認しています。');
          send(session.hello);relayTimeout(n,20000,'relay_key_timeout');return;
        }
        if(x.op==='hello'){
          if(!registered||!helloSent||open)throw Error('hello');
          await session.acceptHello(x);if(net!==n)return;
          open=true;d.broker='e2e_open';clearTimeout(n.wsTimer);bridge.onopen?.();return;
        }
        if(x.op==='cipher'){
          if(!open)throw Error('cipher before authentication');
          const data=await session.decrypt(x,inSeq+1);if(net!==n)return;inSeq++;
          bridge.onmessage?.({data});return;
        }
        throw Error('unexpected envelope');
      }).catch(fail);
    };
    ws.onerror=()=>{if(net===n)netError(n,'暗号化中継への接続ができませんでした。別の接続方法をお試しください。','relay_socket_error');};
    ws.onclose=e=>{
      if(net!==n)return;closed=true;open=false;
      if(n.stage==='active')bridge.onclose?.();
      else netError(n,'招待が終了したか、暗号化中継に接続できませんでした。','relay_closed_'+(Number.isInteger(e.code)&&e.code>=1000&&e.code<=4999?e.code:'unknown'));
    };
  }catch{if(net===n)netError(n,'暗号化中継を利用できませんでした。','relay_create_error');}
}
$('ws-host-room').onclick=()=>{
  if(net||!isOnline())return;
  try{missingSeedNotice=false;pickTime();newGame(seed,human,true);clearCodes();void initRelay('host',globalThis.ChaosRelayCrypto.newInvite());}
  catch{roomStatus('招待リンクを作成できませんでした。');}
};
$('p2p-host-room').onclick=()=>$('cloud-host-room').onclick();
function joinRelay(invite){
  if(net||!isOnline())return;
  newGame(seed,human,true);clearCodes();void initRelay('guest',invite);
}
function startRoom(nSeed,seat){
  const n=net;
  if(!n||n.role!=='host'||n.channel?.readyState!=='open'||!certified.has(nSeed))return;
  n.game=rnd().toString(36)+'-'+rnd().toString(36);n.pending=false;n.stage='ready-wait';roomControls();
  newGame(nSeed,seat,true);
  roomStatus('接続済み · 相手の準備を待っています。');
  if(sendNet({type:'start',game:n.game,seed:nSeed,hostSide:seat,sfen:initial,time:timeId}))phaseTimeout(n,20000,'相手の対局準備を確認できませんでした。');
}
function resumeRoom(n){
  clearTimeout(n.phaseTimer);n.stage='active';n.pending=false;configuring=false;running=true;started=performance.now();configUI();
  roomStatus('接続中 · '+(n.role==='host'?'招待者':'参加者')+'（'+side(human)+'）');roomControls();render();
}
function verifyTimes(x,seq){
  const max=initialBank()+seq*rule().inc;
  return x&&[1,-1].every(t=>typeof x[t]==='number'&&Number.isFinite(x[t])&&x[t]>=0&&x[t]<=max);
}
function receiveNet(n,x){
  if(!x||typeof x.type!=='string')throw Error('message');
  if(x.type==='leave'){closeRoom('相手が接続を終了しました。',false);return;}
  if(n.role==='guest'&&x.type==='start'){
    if(!(n.stage==='await-start'||n.stage==='active'&&ended))throw Error('unexpected start');
    if(!validTime(x.time)||!Number.isInteger(x.seed)||!certified.has(x.seed)||![1,-1].includes(x.hostSide)||typeof x.game!=='string'||!/^[a-z0-9]+-[a-z0-9]+$/.test(x.game)||x.game===n.game)throw Error('start');
    if(E.sfen(E.parse(certified.get(x.seed)))!==x.sfen)throw Error('catalog mismatch');
    n.game=x.game;n.pending=false;n.stage='ready-wait';timeId=x.time;newGame(x.seed,-x.hostSide,true);
    roomStatus('接続済み · 対局開始を待っています。');
    if(sendNet({type:'ready',game:n.game}))phaseTimeout(n,20000,'相手から開始通知が届きませんでした。');return;
  }
  if(x.game!==n.game)throw Error('game token');
  if(n.role==='host'&&x.type==='ready'&&n.stage==='ready-wait'){
    resumeRoom(n);sendNet({type:'go',game:n.game});return;
  }
  if(n.role==='guest'&&x.type==='go'&&n.stage==='ready-wait'){
    resumeRoom(n);return;
  }
  if(n.stage!=='active')throw Error('not started');
  if(n.role==='host'&&x.type==='play'){
    if(ended){return;} // A move arriving after an already sent timeout is ignored.
    const m=ms.find(q=>sameMove(q,x.m));
    if(x.seq!==moves.length||s.t!==-human||!m)throw Error('illegal or out-of-order move');
    if(commitMove(m))sendNet({type:'move',game:n.game,seq:moves.length,m,key:E.key(s),times:{...clock}});
    return;
  }
  if(n.role==='guest'&&x.type==='move'){
    if(ended||x.seq!==moves.length+1||!verifyTimes(x.times,x.seq)||
       x.times[s.t]>clock[s.t]+rule().inc+0.00001||x.times[s.t]<rule().byo||x.times[-s.t]!==clock[-s.t])throw Error('move clock');
    const m=ms.find(q=>sameMove(q,x.m));
    if(!m||E.key(E.apply(s,m))!==x.key)throw Error('move key');
    if($('promote').open){promotion=null;$('promote').close('cancel');}
    n.pending=false;if(!commitMove(m,x))throw Error('move');return;
  }
  if(n.role==='host'&&x.type==='resign'){
    if(!ended)finishAuthoritative({winner:human,reason:'投了'});return;
  }
  if(n.role==='guest'&&x.type==='end'){
    if(ended||x.seq!==moves.length||!verifyTimes(x.times,x.seq)||!x.result||![1,-1].includes(x.result.winner)||
      !['投了','時間切れ'].includes(x.result.reason)||[1,-1].some(t=>x.times[t]>clock[t]+0.00001)||
      (x.result.reason==='時間切れ'&&(rule().unlimited||x.result.winner!==-s.t||x.times[s.t]!==0)))throw Error('result');
    n.pending=false;finish(x.result,x.times);return;
  }
  throw Error('unexpected command');
}
$('mode').onchange=()=>{
  const next=$('mode').value;if(!['ai','local','online'].includes(next)||next===mode)return;
  if(!configuring||net){$('mode').value=mode;return;}
  mode=next;clearCodes();roomControls();if(isOnline()){roomStatus('相手を招待するか、届いた招待リンクを開いてください。');}
  showSetup(seed,mode==='local'?1:human);
};
$('level').onchange=()=>{if(configuring&&!preparing)saveSettings();};
$('time-control').onchange=()=>{
  if(!configuring||net){$('time-control').value=timeId;return;}
  pickTime();showSetup(seed,human);
};
function cancelPrepare(message=''){
  if(!preparing)return;clearTimeout(prepareTimer);worker?.terminate();worker=null;preparing=false;configUI();$('prepare-status').textContent=message;
}
$('prepare-cancel').onclick=()=>cancelPrepare('AIの準備を中止しました。');
$('start-game').onclick=()=>{
  if(!configuring||isOnline()||net||preparing)return;
  missingSeedNotice=false;pickTime();gameLevel=validLevel($('level').value)?$('level').value:'strong';saveSettings();
  if(mode!=='ai'||!modernLevel(gameLevel)){configuring=false;newGame(seed,human,false);return;}
  if(!['http:','https:'].includes(location.protocol)){$('prepare-status').textContent='強化AIはウェブ版でご利用ください。';return;}
  preparing=true;configUI();$('prepare-status').textContent='AIを準備中です。準備が終わるまで持ち時間は進みません。';
  const id=gameId,requestId='prepare:'+id;
  try{worker=new Worker('./worker.js?v=32');}catch(e){cancelPrepare('AIの準備ができませんでした。');return;}
  worker.onmessage=e=>{const q=e.data;if(!preparing||gameId!==id||q?.requestId!==requestId)return;
    if(q.error){cancelPrepare('AIの準備に失敗しました。別のレベルを選ぶか、もう一度試してください。');return;}
    if(q.ready){const prepared=worker;clearTimeout(prepareTimer);preparing=false;$('prepare-status').textContent='';configuring=false;newGame(seed,human,false,prepared);}
  };
  worker.onerror=()=>cancelPrepare('AIの準備ができませんでした。');
  worker.postMessage({kind:'prepare',level:gameLevel,requestId});
  prepareTimer=setTimeout(()=>cancelPrepare('AIの準備に時間がかかりすぎています。再試行できます。'),90000);
};
$('settings').onclick=()=>confirmIfStarted('対局を終了して設定に戻りますか？',()=>{
  closeRoom('');timeId=preferredTime;showSetup(seed,human);roomStatus('相手を招待するか、届いた招待リンクを開いてください。');
});
$('random-seed').onclick=()=>{if(configuring&&!net){missingSeedNotice=false;showSetup(pickStart(),mode==='local'?human:Math.random()<.5?1:-1);}};
$('host-room').onclick=async()=>{
  if(net||!isOnline())return;let n;
  try{
    missingSeedNotice=false;pickTime();newGame(seed,human,true);clearCodes();n=initRoom('host');n.nonce=newNonce();roomStatus('招待リンクの作成中です。');
    attachChannel(n,n.pc.createDataChannel('chaos-v2',{ordered:true}));
    diagStep(n.diag,'offer_create');await n.pc.setLocalDescription(await n.pc.createOffer());snapshotDiag(n);await gather(n);
    if(net!==n||!usableLocalCandidates(n))return;
    n.stage='offer';showCode(n.pc.localDescription,'招待リンク（相手に送る）',n);roomStatus('招待リンクを相手に送り、このタブを開いたままお待ちください。');roomControls();
  }catch(e){if(!n||net===n){if(n){snapshotDiag(n);diagFailure(n.diag,'offer_create_error',e);}else diagFailure(diagnostic,'peer_create_error',e);closeRoom('');roomStatus('招待リンクを作れませんでした。診断情報を確認してください。');}}
};
$('join-room').onclick=async()=>{
  if(net||!isOnline())return;let n;
  try{
    const offer=parseEnvelope($('rtc-in').value.trim(),'offer');newGame(seed,human,true);clearCodes();n=initRoom('guest');n.nonce=offer.nonce;roomStatus('応答リンクの作成中です。');
    n.diag.received=countCandidates(offer);diagStep(n.diag,'offer_apply');await n.pc.setRemoteDescription(description(offer));n.diag.remoteSet=true;snapshotDiag(n);diagStep(n.diag,'answer_create');await n.pc.setLocalDescription(await n.pc.createAnswer());snapshotDiag(n);await gather(n);
    if(net!==n||!usableLocalCandidates(n))return;
    if(n.stage==='preparing'){
      n.stage='answer';showCode(n.pc.localDescription,'応答リンク（招待者に返す）',n);startGuestGrace(n);
      roomStatus(n.diag.guestEarlyFailure?'接続がまだ成立していません。応答を直ちに招待者へ返してください。':n.nonce?'応答リンクを招待者へすぐに返してください。':'応答コードを招待者へすぐに返してください。');roomControls();
    }
  }catch(e){if(!n||net===n){if(n){snapshotDiag(n);diagFailure(n.diag,'guest_setup_error',e);}else diagFailure(diagnostic||beginDiag('guest','invite_parse'),'invite_parse_error',e);closeRoom('');roomStatus('参加できませんでした。診断情報を確認してください。');}}
};
$('join-link').onclick=()=>{if(!incomingInvite||net)return;$('rtc-in').value=JSON.stringify(incomingInvite);return $('join-room').onclick();};
async function applyAnswer(n,answer,route='manual'){
  if(net!==n||n.role!=='host'||n.stage!=='offer')return false;
  if(n.nonce!==answer.nonce){diagStep(n.diag,'answer_nonce_mismatch');roomStatus('この招待に対応する応答ではありません。');return false;}
  n.diag.route=route;n.diag.received=countCandidates(answer);diagStep(n.diag,'answer_apply');n.stage='connecting';roomControls();roomStatus('相手と直接接続しています。');
  try{
    await n.pc.setRemoteDescription(description(answer));n.diag.answerApplied=true;n.diag.remoteSet=true;snapshotDiag(n);if(n.diag.stage==='answer_apply')diagStep(n.diag,'answer_applied');
    if(net===n&&n.stage==='connecting')phaseTimeout(n,25000,'直接接続できませんでした。ネットワークを変えてお試しください。');
    return net===n;
  }catch(e){if(net===n)netError(n,'応答を適用できませんでした。診断情報を確認してください。','answer_apply_error',e);return false;}
}
$('accept-answer').onclick=async()=>{
  const n=net;if(!n||n.role!=='host'||n.stage!=='offer')return;
  let answer;try{answer=parseEnvelope($('rtc-in').value.trim(),'answer');}catch(e){roomStatus(e.message);return;}
  await applyAnswer(n,answer);
};
$('copy-received-link').onclick=async()=>{
  if(!answerRelay)return;const out=$('rtc-in');
  try{await navigator.clipboard.writeText(out.value);roomStatus('応答リンクをコピーしました。元の招待タブに貼り付けてください。');}
  catch{out.focus();out.select();roomStatus('応答リンクを選択しました。手動でコピーしてください。');}
};
$('copy-room-link').onclick=async()=>{
  const out=$('room-link');if(!out.value)return;
  try{await navigator.clipboard.writeText(out.value);roomStatus('リンクをコピーしました。対局相手に送ってください。');}
  catch{out.focus();out.select();roomStatus('リンクを選択しました。手動でコピーしてください。');}
};
$('share-room-link').onclick=async()=>{
  const url=$('room-link').value;if(!url)return;
  try{await navigator.share({title:'ケイオス将棋 オンライン対局',url});}catch(e){if(e?.name!=='AbortError')roomStatus('共有できませんでした。リンクをコピーしてください。');}
};
$('copy-code').onclick=async()=>{
  const out=$('rtc-out');if(!out.value)return;
  try{await navigator.clipboard.writeText(out.value);roomStatus('コピーしました。相手に送ってください。');}
  catch{out.focus();out.select();roomStatus('コードを選択しました。手動でコピーしてください。');}
};
$('leave-room').onclick=()=>confirmIfStarted('オンライン接続を終了しますか？',()=>closeRoom('オンライン接続を終了しました。'));

// Takeback is a casual CPU-game feature only. Return to the start of the
// player's previous turn, including its recorded clock snapshot.
function undoTarget(){
  if(mode!=='ai'||ended||!running||undoLeft<=0)return -1;
  for(let i=states.length-1;i>0;i--)if(states[i].mover===human)return i-1;
  return -1;
}
$('undo').onclick=()=>{
  const target=undoTarget();if(target<0||!record[target])return;
  undoLeft--;gameId++;clearTimeout(aiTimer);worker?.terminate();worker=null;thinking=false;
  promotion=null;sel=null;if($('promote').open)$('promote').close('cancel');
  const node=record[target];s=node.pos;last=node.move;clock={...node.times};started=performance.now();
  moves.length=target;usiMoves.length=target;states.length=target+1;record.length=target+1;ms=E.legal(s);
  render();schedule();
};

const BAD_CP=300,GRAPH_CP=3000,MATE_CP=899000;
const scoreText=score=>!Number.isFinite(score)?'未評価':Math.abs(score)>=MATE_CP?(score>0?'先手勝ちの詰み評価':'後手勝ちの詰み評価'):(score>0?'+':'')+Math.round(score);
function badMove(i){
  if(!review||i<1||i>=record.length)return false;
  const before=review.scores[i-1],after=review.scores[i];
  return Number.isFinite(before)&&Number.isFinite(after)&&(before-after)*record[i-1].pos.t>=BAD_CP;
}
function stopReview(){
  if(reviewWorker){reviewWorker.terminate();reviewWorker=null;}
  review=null;if($('review-more')?.open)$('review-more').close();document.body?.classList.remove('review-mode');if($('review-panel'))$('review-panel').hidden=true;
}
function startReview(){
  if(review||!ended||record.length!==moves.length+1)return;
  review={cursor:0,branchBase:null,branch:[],branchCursor:0,legal:E.legal(record[0].pos),scores:Array(record.length).fill(null),
    completed:new Set(),errors:0,error:null,loaded:false,serial:0,token:gameId+':'+rnd()};
  const q=review;$('review-panel').hidden=false;
  try{reviewWorker=new Worker('./review-worker.js?v=32');}
  catch{q.error='この環境では自動検討を利用できません。';return;}
  const w=reviewWorker;
  w.onmessage=e=>{
    if(review!==q||reviewWorker!==w||e.data?.token!==q.token)return;
    const x=e.data;
    if(x.kind==='ready')q.loaded=true;
    else if(x.kind==='fatal'){q.error='最強AIの解析を準備できませんでした。';w.terminate();reviewWorker=null;}
    else if(x.kind==='point'&&Number.isInteger(x.index)&&x.index>=0&&x.index<q.scores.length&&!q.completed.has(x.index)){
      q.completed.add(x.index);
      if(Number.isFinite(x.score))q.scores[x.index]=x.score;else q.errors++;
    }else if(x.kind==='branch'&&x.serial===q.serial&&q.branchCursor>0){
      const node=viewNode();node.score=Number.isFinite(x.score)?x.score:null;node.evalFailed=!Number.isFinite(x.score);
    }
    // Update chart/analysis text without destroying a current branch selection.
    renderReview();updateReviewLog();
  };
  w.onerror=()=>{if(review!==q||reviewWorker!==w)return;q.error='自動検討の途中でエラーが発生しました。';w.terminate();reviewWorker=null;renderReview();};
  w.postMessage({kind:'main',token:q.token,initial,usiMoves:[...usiMoves]});
}
function refreshReview(){
  if(!review)return;sel=null;
  if($('promote').open){promotion=null;$('promote').close('cancel');}
  review.legal=E.legal(viewState());review.serial++;
  render();requestBranchEval();revealReviewBoard();
}
// Mobile review fits board and controls in one compact stack. If a player
// clicked the graph after scrolling, restore the board to the visible area.
function revealReviewBoard(force=false){
  if(!review||typeof globalThis.matchMedia!=='function'||!globalThis.matchMedia('(max-width:700px)').matches)return;
  const r=review;
  const show=()=>{
    if(review!==r)return;
    const rect=$('board').getBoundingClientRect();
    const top=$('top').getBoundingClientRect().top;
    if(force||top<0||rect.bottom>globalThis.innerHeight)globalThis.scrollTo?.({top:0,behavior:'auto'});
  };
  if(typeof requestAnimationFrame==='function')requestAnimationFrame(show);else show();
}
function reviewMain(i){
  if(!review||!Number.isInteger(i))return;
  review.cursor=Math.max(0,Math.min(record.length-1,i));review.branchBase=null;review.branch=[];review.branchCursor=0;refreshReview();
}
function reviewBack(){
  if(!review)return;
  if(review.branchCursor>0){review.branchCursor--;refreshReview();return;}
  if(review.cursor>0)reviewMain(review.cursor-1);
}
function reviewNext(){
  if(!review)return;
  if(review.branchBase===review.cursor&&review.branchCursor<review.branch.length){review.branchCursor++;refreshReview();return;}
  if(!review.branchCursor&&review.cursor<record.length-1)reviewMain(review.cursor+1);
}
function reviewPlay(m){
  if(!review||!viewLegal().some(q=>sameMove(q,m)))return;
  const r=review;
  if(!r.branchCursor&&r.cursor<record.length-1&&sameMove(record[r.cursor+1].move,m)){reviewMain(r.cursor+1);return;}
  const pos=E.apply(viewState(),m),node={pos,move:{...m},usi:moveUSI(m),score:undefined};
  if(r.branchBase!==r.cursor){r.branchBase=r.cursor;r.branch=[];r.branchCursor=0;}
  r.branch.length=r.branchCursor;r.branch.push(node);r.branchCursor++;refreshReview();
}
function requestBranchEval(){
  if(!review||!review.branchCursor||!reviewWorker||viewNode()?.score!==undefined)return;
  reviewWorker.postMessage({kind:'branch',token:review.token,serial:review.serial,usiMoves:[...usiMoves.slice(0,review.cursor),...review.branch.slice(0,review.branchCursor).map(n=>n.usi)]});
}
function updateReviewLog(){
  if(!review)return;
  [...$('moves').children].forEach((li,i)=>{
    li.classList.toggle('bad',badMove(i+1));li.classList.toggle('selected',review.cursor===i+1&&!review.branchCursor);
  });
}
function renderReview(){
  if(!review)return;
  const r=review,total=r.scores.length,done=r.completed.size;
  $('review-panel').classList.toggle('has-variation',r.branchCursor>0||(r.branchBase===r.cursor&&r.branch.length>0));
  $('review-progress').dataset.short=r.error?'解析エラー':!r.loaded?'AI準備中…':done<total?'解析 '+done+'/'+total+'局面':'解析 '+(total-r.errors)+'/'+total+'局面';
  $('review-branch').dataset.short=r.branchCursor?'変化を検討中':'進むで変化手順へ';
  $('review-outcome').textContent=sharedReplay?'共有された棋譜 · '+(record.length-1)+'手':$('status').textContent+' ・ '+ended.reason;
  $('review-progress').textContent=r.error||(!r.loaded?'最強AIの評価関数を準備中…':done<total?'解析中 '+done+' / '+total+' 局面':'最強AIで評価 '+(total-r.errors)+' / '+total+' 局面')+(r.errors?'（'+r.errors+'局面は未評価）':'');
  const score=r.branchCursor?viewNode()?.score:r.scores[r.cursor];
  $('review-position').textContent=(r.branchCursor?'変化 '+r.cursor+'手目から +'+r.branchCursor+'手':r.cursor+' / '+(record.length-1)+'手')+' · '+side(viewState().t)+' · 評価 '+scoreText(score);
  $('review-branch').textContent=r.branchCursor?(viewNode()?.evalFailed?'変化局面の評価が取得できませんでした。':score===undefined?(reviewWorker?'変化局面を解析中…':'変化局面の評価は利用できません。'):'変化局面を検討中（本譜は変更されません）'):(r.branchBase===r.cursor&&r.branch.length?'進むで変化手順を再生できます。':'本譜を検討中');
  if(r.branchCursor&&viewNode()?.evalFailed)$('review-branch').dataset.short='変化の評価を取得できません';
  else if(r.branchCursor&&score===undefined)$('review-branch').dataset.short=reviewWorker?'変化を解析中…':'変化の評価は利用できません';
  $('review-first').disabled=r.cursor===0&&!r.branchCursor;$('review-prev').disabled=r.cursor===0&&!r.branchCursor;
  $('review-next').disabled=r.branchCursor>0?r.branchCursor>=r.branch.length:r.cursor>=record.length-1&&!(r.branchBase===r.cursor&&r.branch.length);
  $('review-last').disabled=r.cursor===record.length-1&&!r.branchCursor;
  const chart=$('review-chart'),ns='http://www.w3.org/2000/svg';
  const svg=(name,attrs)=>{
    const el=document.createElementNS(ns,name);for(const [key,value] of Object.entries(attrs))el.setAttribute(key,String(value));return el;
  };
  // Symmetric scale, at least ±500 for stability; expand as scores arrive.
  const maximum=r.scores.reduce((max,v)=>Number.isFinite(v)?Math.max(max,Math.abs(v)):max,0);
  const scale=Math.min(GRAPH_CP,Math.max(500,Math.ceil(maximum/500)*500));
  $('review-positive').textContent='先手良し +'+scale;$('review-negative').textContent='後手良し −'+scale;
  const xx=i=>8+304*i/Math.max(1,total-1),yy=v=>70-60*Math.max(-scale,Math.min(scale,v))/scale;
  // Keep the graph and point nodes stable across taps. Only change cursor
  // and selection on navigation; update path/points when a score arrives.
  // This also preserves keyboard focus on a point while reviewing.
  if(!r.graph){
    const zero=svg('line',{x1:0,y1:70,x2:320,y2:70,class:'zero'});
    const cursor=svg('line',{x1:xx(r.cursor),y1:0,x2:xx(r.cursor),y2:140,class:'cursor'});
    const trace=svg('path',{d:'',class:'trace'});
    const top=svg('text',{x:4,y:12,class:'axis-label'}),bottom=svg('text',{x:4,y:136,class:'axis-label'});
    r.graph={cursor,trace,top,bottom,points:new Map(),scale:null,done:-1,selected:null};
    chart.replaceChildren(zero,cursor,trace,top,bottom);
  }
  const g=r.graph;g.top.textContent='+'+scale;g.bottom.textContent='−'+scale;
  g.cursor.setAttribute('x1',String(xx(r.cursor)));g.cursor.setAttribute('x2',String(xx(r.cursor)));
  if(g.scale!==scale||g.done!==done){
    let path='',connected=false;
    for(let i=0;i<total;i++){
      const v=r.scores[i];if(!Number.isFinite(v)){connected=false;continue;}
      path+=(connected?' L':' M')+xx(i)+','+yy(v);connected=true;
      const isBad=badMove(i);
      let dot=g.points.get(i);
      if(!dot){
        dot=svg('circle',{role:'button',tabindex:'0',class:'point'});
        dot.dataset.ply=String(i);dot.setAttribute('aria-pressed','false');const tip=svg('title',{});dot.append(tip);
        dot.addEventListener('click',e=>{e.stopPropagation();reviewMain(i);});
        dot.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();reviewMain(i);}});
        g.points.set(i,dot);chart.append(dot);
      }
      dot.setAttribute('cx',String(xx(i)));dot.setAttribute('cy',String(yy(v)));
      dot.setAttribute('r',isBad?'4':'2.5');dot.classList.toggle('bad',isBad);
      const name=i+'手目 評価 '+scoreText(v)+(isBad?' 悪手':'');
      dot.setAttribute('aria-label',name);dot.children[0].textContent=name;
    }
    g.trace.setAttribute('d',path.trim());g.scale=scale;g.done=done;
  }
  // Branches use the base mainline cursor; the graph remains the original game.
  const old=g.points.get(g.selected);if(old){old.classList.toggle('selected',false);old.setAttribute('aria-pressed','false');}
  const selected=g.points.get(r.cursor);
  if(selected){selected.classList.toggle('selected',true);selected.setAttribute('aria-pressed','true');}
  g.selected=r.cursor;
}
$('review-menu-open').onclick=()=>{
  if(!review)return;
  for(const [id,target] of [['review-menu-new','new'],['review-menu-swap','swap']])$(id).disabled=$(target).disabled;
  const list=$('review-kifu-list');list.replaceChildren(...moves.map((text,i)=>{
    const li=document.createElement('li'),b=document.createElement('button');b.type='button';b.textContent=text;
    b.onclick=()=>{$('review-more').close();reviewMain(i+1);};li.append(b);return li;
  }));
  $('review-more').showModal();
};
for(const [id,target] of [['review-menu-new','new'],['review-menu-swap','swap'],['review-menu-settings','settings'],['review-menu-save','save']])$(id).onclick=()=>{$('review-more').close();$(target).click();};
$('review-challenge').onclick=()=>{if(!review)return;if($('review-more').open)$('review-more').close();closeRoom('');mode='ai';timeId=preferredTime;replayNotice='';missingSeedNotice=false;showSetup(seed,human);};
$('review-first').onclick=()=>reviewMain(0);
$('review-prev').onclick=reviewBack;
$('review-next').onclick=reviewNext;
$('review-last').onclick=()=>reviewMain(record.length-1);
$('review-chart').onclick=e=>{
  if(!review)return;const rect=$('review-chart').getBoundingClientRect();
  if(rect.width>0){const x=(e.clientX-rect.left)*320/rect.width;reviewMain(Math.round((x-8)/304*Math.max(0,record.length-1)));}
};
$('review-chart').addEventListener('keydown',e=>{
  if(e.target!==$('review-chart'))return;
  if(e.key==='ArrowLeft'){e.preventDefault();reviewBack();}else if(e.key==='ArrowRight'){e.preventDefault();reviewNext();}
});

// Sharing is strictly client-initiated. X intents open a composer; no post
// is submitted by the game. The PNG never leaves the device automatically.
const SITE_URL='https://nanasakimikan.github.io/chaos-shogi/';
const intent=(text,url)=>'https://twitter.com/intent/tweet?'+new URLSearchParams({text,url}).toString();
const SHARE_TAG='#chaos_shogi';
const siteIntent=intent('ケイオス将棋で遊ぼう！ '+SHARE_TAG,SITE_URL);
$('share-site-setup').href=siteIntent;$('share-site-game').href=siteIntent;
let shareSnapshot=null,shareSerial=0;
function challengeURL(nSeed,seat){
  const url=new URL(SITE_URL);url.searchParams.set('seed',String(nSeed));url.searchParams.set('side',seat===1?'b':'w');return url.href;
}
// The compact, versioned replay format contains only legal moves and a
// catalog seed; it never includes clocks, evals, player names, or invite data.
const REPLAY_LIMIT=512;
const packReplayMove=m=>((m.from<0?81+m.p:m.from)<<7)|m.to|(m.prom?1<<14:0);
function encodeReplayMoves(list){
  if(list.length>REPLAY_LIMIT)throw Error('棋譜が長すぎます');
  let bytes='';for(const m of list){const n=packReplayMove(m);bytes+=String.fromCharCode(n>>>8,n&255);}
  return btoa(bytes).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function decodeReplayMoves(text){
  if(typeof text!=='string'||text.length>Math.ceil(REPLAY_LIMIT*8/3)||!/^[A-Za-z0-9_-]*$/.test(text)||text.length%4===1)throw Error('棋譜コードが不正です');
  const decoded=atob(text.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(text.length/4)*4,'='));
  if(decoded.length%2||decoded.length/2>REPLAY_LIMIT)throw Error('棋譜コードが不正です');
  // Reject non-canonical encodings and reserved bit values.
  if(btoa(decoded).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')!==text)throw Error('棋譜コードが不正です');
  const codes=[];for(let i=0;i<decoded.length;i+=2)codes.push((decoded.charCodeAt(i)<<8)|decoded.charCodeAt(i+1));return codes;
}
function replayMoves(pos,codes,history,allowAfterTerminal=false){
  const nodes=[],log=[],usi=[],keys=[...history];
  for(const c of codes){
    const legal=E.legal(pos);
    if(!allowAfterTerminal&&E.adjudicate(keys,pos,legal))throw Error('終局後に着手があります');
    const m=legal.find(x=>packReplayMove(x)===c);if(!m)throw Error('棋譜に合法でない手があります');
    const declined=m.from>=0&&!m.prom&&legal.some(q=>q.from===m.from&&q.to===m.to&&q.p===m.p&&q.prom);
    const notation=E.notation(pos,m)+(declined?'不成':''),mover=pos.t;pos=E.apply(pos,m);
    keys.push({key:E.key(pos),mover,check:E.check(pos)});
    nodes.push({pos,move:{...m},usi:moveUSI(m),score:undefined});log.push(notation);usi.push(moveUSI(m));
  }
  return {nodes,log,usi,keys,pos};
}
function readSharedReplay(n,params){
  const kifu=params.get('kifu');if(!kifu?.startsWith('v1.'))throw Error('対応していない棋譜形式です');
  const start=E.parse(certified.get(n)),mainCodes=decodeReplayMoves(kifu.slice(3)),at=params.get('at')??'0';
  if(!/^\d{1,3}$/.test(at)||Number(at)>mainCodes.length)throw Error('手数が不正です');
  const cursor=Number(at),main=replayMoves(start,mainCodes,[{key:E.key(start),mover:0,check:false}]);
  const branchCodes=params.has('variation')?decodeReplayMoves(params.get('variation')):[];
  if(mainCodes.length+branchCodes.length>REPLAY_LIMIT)throw Error('棋譜が長すぎます');
  const branch=replayMoves(cursor?main.nodes[cursor-1].pos:start,branchCodes,main.keys.slice(0,cursor+1),true);
  return {start,main,cursor,branch};
}
function openSharedReplay(n,seat,params){
  // Validate the entire mainline and variation before changing UI state.
  const parsed=readSharedReplay(n,params),replayURL=new URL(location.href);
  mode='local';configuring=true;newGame(n,seat,true);configuring=false;running=false;sharedReplay=true;
  const times={...clock};record=[{pos:parsed.start,move:null,times:{...times}},...parsed.main.nodes.map(x=>({...x,times:{...times}}))];
  s=parsed.main.pos;states=parsed.main.keys;moves=parsed.main.log;usiMoves=parsed.main.usi;last=record.at(-1).move;ms=E.legal(s);
  ended={winner:0,reason:'共有棋譜'};startReview();review.cursor=parsed.cursor;
  if(parsed.branch.nodes.length){review.branchBase=parsed.cursor;review.branch=parsed.branch.nodes;review.branchCursor=parsed.branch.nodes.length;}
  // Restore the original replay URL after newGame stripped parameters.
  try{history.replaceState(null,'',replayURL);}catch{}
  configUI();refreshReview();revealReviewBoard(true);
}
function replayShareURL(n,seat,r){
  const url=new URL(challengeURL(n,seat)),main=record.slice(1).map(x=>x.move),branch=r.branch.slice(0,r.branchCursor).map(x=>x.move);
  if(main.length+branch.length>REPLAY_LIMIT)return {link:url.href,full:false};
  url.searchParams.set('kifu','v1.'+encodeReplayMoves(main));url.searchParams.set('at',String(r.cursor));
  if(branch.length)url.searchParams.set('variation',encodeReplayMoves(branch));return {link:url.href,full:true};
}
function clearShare(closeDialog=false){
  shareSerial++;
  if(shareSnapshot?.blobURL)URL.revokeObjectURL(shareSnapshot.blobURL);
  shareSnapshot=null;
  $('share-preview').hidden=true;$('share-preview').removeAttribute?.('src');
  $('share-native').hidden=true;$('share-x').hidden=true;$('share-native').disabled=false;
  if(closeDialog&&$('share-dialog').open)$('share-dialog').close();
}
function drawShareBoard(snapshot){
  const c=document.createElement('canvas');c.width=1080;c.height=1300;const ctx=c.getContext('2d');
  if(!ctx)throw Error('画像作成に対応していません');
  const {pos,seat,nSeed,plyLabel}=snapshot;
  const serif='"Yu Mincho","Hiragino Mincho ProN","Noto Serif CJK JP",serif',sans='system-ui,"Yu Gothic","Noto Sans CJK JP",sans-serif';
  ctx.fillStyle='#171c20';ctx.fillRect(0,0,c.width,c.height);
  ctx.fillStyle='#f1e8d9';ctx.font='bold 48px '+serif;ctx.fillText('ケイオス将棋',52,65);
  ctx.fillStyle='#edc382';ctx.font='600 25px '+sans;ctx.fillText('局面ID '+nSeed+'　'+plyLabel+'　・　'+side(pos.t)+'の手番',52,107);
  const drawHand=(t,y)=>{
    ctx.font='bold 30px '+sans;ctx.fillStyle=pos.t===t?'#a8d5bd':'#f1e8d9';ctx.textAlign='left';
    ctx.fillText((t===1?'☗ ':'☖ ')+side(t),52,y+33);
    const h=pos.h[t===1?0:1];let x=194,any=false;
    for(let p=7;p>=1;p--)if(h[p]){
      any=true;const w=113;ctx.fillStyle='#303a3e';ctx.fillRect(x,y,w,46);ctx.strokeStyle='#485055';ctx.lineWidth=1.5;ctx.strokeRect(x,y,w,46);
      ctx.fillStyle='#edc382';ctx.font='bold 33px '+serif;ctx.fillText(E.name[p],x+8,y+34);
      ctx.fillStyle='#f1e8d9';ctx.font='25px '+sans;ctx.fillText('×'+h[p],x+48,y+32);x+=118;
    }
    if(!any){ctx.font='25px '+sans;ctx.fillStyle='#c4b8a9';ctx.fillText('持駒なし',x,y+32);}
  };
  drawHand(-seat,135);
  const x0=90,y0=225,sqSize=100;
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='25px '+sans;ctx.fillStyle='#c4b8a9';
  for(let i=0;i<9;i++){
    ctx.fillText(String(seat===1?9-i:i+1),x0+(i+.5)*sqSize,y0-18);
    ctx.fillText('一二三四五六七八九'[seat===1?i:8-i],x0+9*sqSize+28,y0+(i+.5)*sqSize);
  }
  for(let k=0;k<81;k++){
    const j=seat===1?k:80-k,x=x0+k%9*sqSize,y=y0+Math.floor(k/9)*sqSize;
    ctx.fillStyle=k%2?'#ddac73':'#e3b47c';ctx.fillRect(x,y,sqSize,sqSize);
    const v=pos.b[j];if(!v)continue;
    ctx.save();ctx.translate(x+sqSize/2,y+sqSize/2);if(v*seat<0)ctx.rotate(Math.PI);
    ctx.beginPath();ctx.moveTo(0,-42);ctx.lineTo(32,-26);ctx.lineTo(42,42);ctx.lineTo(-42,42);ctx.lineTo(-32,-26);ctx.closePath();
    ctx.fillStyle='#f4d09d';ctx.strokeStyle='#b9854e';ctx.lineWidth=2;ctx.fill();ctx.stroke();
    ctx.fillStyle=Math.abs(v)>8?'#9e2e20':'#24170b';ctx.font='bold 58px '+serif;
    ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(E.name[Math.abs(v)],0,6);ctx.restore();
  }
  ctx.beginPath();for(let i=0;i<=9;i++){ctx.moveTo(x0+i*sqSize,y0);ctx.lineTo(x0+i*sqSize,y0+9*sqSize);ctx.moveTo(x0,y0+i*sqSize);ctx.lineTo(x0+9*sqSize,y0+i*sqSize);}
  ctx.strokeStyle='#765331';ctx.lineWidth=2;ctx.stroke();
  ctx.textBaseline='alphabetic';drawHand(seat,1160);
  ctx.fillStyle='#c4b8a9';ctx.font='24px '+sans;ctx.textAlign='left';ctx.fillText('同じ開始局面に挑戦：局面ID '+nSeed,52,1251);
  ctx.font='20px '+sans;ctx.fillText('nanasakimikan.github.io/chaos-shogi/',52,1280);
  return c;
}
function makePNG(canvas){return new Promise((resolve,reject)=>{
  try{canvas.toBlob(blob=>blob?resolve(blob):reject(Error('PNG作成失敗')),'image/png');}catch(e){reject(e);}
});}
$('share-review').onclick=async()=>{
  if(!review||!ended)return;
  clearShare();const serial=shareSerial,r=review;
  // Snapshot the displayed branch position, not always the final game board.
  const pos=viewState(),nSeed=seed,seat=human,plyLabel=r.branchCursor?'変化 '+r.cursor+'手目から +'+r.branchCursor+'手':r.cursor+'手目';
  const {link,full}=replayShareURL(nSeed,seat,r),message=(full?'ケイオス将棋の棋譜を振り返って同じ局面に挑戦！':'ケイオス将棋の開始局面に挑戦！')+' 局面ID '+nSeed+' '+SHARE_TAG;
  const snapshot={pos:{b:pos.b.slice(),h:pos.h.map(h=>h.slice()),t:pos.t},seat,nSeed,plyLabel,link,message,blobURL:null,file:null};
  shareSnapshot=snapshot;
  $('challenge-url').value=link;$('share-x').href=intent(message,link);
  $('share-link-note').textContent=full?'画像とリンクは表示中の検討局面を再現します。棋譜を振り返り、同じ開始局面にも挑戦できます。':'棋譜が長いため、リンクは開始局面のみです。棋譜は保存ボタンから保存できます。';
  $('share-status').textContent='盤面画像を作成しています…';$('share-native').hidden=true;$('share-x').hidden=true;$('share-download').disabled=true;
  $('share-guidance').textContent='画像の準備ができるまでお待ちください。';
  $('share-dialog').showModal();
  try{
    const blob=await makePNG(drawShareBoard(snapshot));
    if(serial!==shareSerial||shareSnapshot!==snapshot||!$('share-dialog').open)return;
    snapshot.blobURL=URL.createObjectURL(blob);
    snapshot.filename='chaos-shogi-'+nSeed+'-'+r.cursor+(r.branchCursor?'-variation-'+r.branchCursor:'')+'.png';
    $('share-preview').src=snapshot.blobURL;$('share-preview').hidden=false;$('share-download').disabled=false;
    // Web Share file support differs by browser/device. Use a second user
    // gesture after image generation so share receives fresh user activation.
    if(typeof File==='function'&&typeof navigator.share==='function'&&typeof navigator.canShare==='function'){
      snapshot.file=new File([blob],snapshot.filename,{type:'image/png'});
      let supported=false;try{supported=navigator.canShare({files:[snapshot.file]});}catch{}
      if(supported){
        // The X intent URL cannot carry local PNG bytes. The primary action
        // always sends the original file to the OS share sheet, not a URL.
        snapshot.shareData={files:[snapshot.file],text:snapshot.message+'\n'+snapshot.link};
        $('share-native').hidden=false;$('share-guidance').textContent='「Xに投稿（画像付き）」を押して、共有先からXを選んでください。';
      }
    }
    if(!snapshot.shareData){$('share-x').hidden=false;$('share-guidance').textContent='このブラウザは画像の直接共有に対応していません。盤面画像を保存し、Xの投稿画面で添付してください。';}
    $('share-status').textContent='画像ができました。';
  }catch(e){if(serial===shareSerial){$('share-x').hidden=false;$('share-status').textContent='盤面画像を作成できませんでした。リンクのみ共有できます。';$('share-guidance').textContent='画像なしでXの投稿画面を開けます。';}}
};
$('share-native').onclick=async()=>{
  const q=shareSnapshot;if(!q?.shareData||$('share-native').hidden||$('share-native').disabled)return;
  $('share-native').disabled=true;
  try{await navigator.share(q.shareData);if(shareSnapshot===q)$('share-status').textContent='画像と共有リンクを端末の共有機能に渡しました。Xで内容を確認して投稿してください。';}
  catch(e){if(shareSnapshot===q&&e?.name!=='AbortError'){
    $('share-x').hidden=false;
    $('share-status').textContent='画像を直接共有できませんでした。';
    $('share-guidance').textContent='もう一度試すか、盤面画像を保存してXの投稿画面で添付してください。';
  }}finally{if(shareSnapshot===q)$('share-native').disabled=false;}
};
$('share-download').onclick=()=>{
  const q=shareSnapshot;if(!q?.blobURL)return;
  const a=document.createElement('a');a.href=q.blobURL;a.download=q.filename;a.click();
  $('share-x').hidden=false;$('share-status').textContent='画像を保存して、Xの投稿画面で添付できます。';
};
$('share-copy').onclick=async()=>{
  const q=shareSnapshot;if(!q)return;
  try{await navigator.clipboard.writeText(q.link);if(shareSnapshot===q)$('share-status').textContent='共有リンクをコピーしました。';}
  catch{if(shareSnapshot===q){$('challenge-url').focus();$('challenge-url').select();$('share-status').textContent='リンクを選択しました。手動でコピーしてください。';}}
};
$('share-dialog').addEventListener('close',()=>clearShare());

setInterval(()=>{if(s&&!ended&&running&&!rule().unlimited&&!remain(s.t)&&(!isOnline()||net?.role==='host'))finishAuthoritative({winner:-s.t,reason:'時間切れ'});else timeUI();},150);
const params=new URLSearchParams(location.search),p=params.get('seed'),n=Number(p),t=params.get('side');
const requestedSeed=p!==null&&/^\d+$/.test(p)&&certified.has(n);
missingSeedNotice=p!==null&&!requestedSeed;
restoreSettings();roomControls();
const seat=t==='b'?1:t==='w'?-1:Math.random()<.5?1:-1;
if(params.has('kifu')){
  try{if(!requestedSeed)throw Error('共有された開始局面が見つかりません');openSharedReplay(n,seat,params);}
  catch{replayNotice='共有棋譜を読み込めませんでした。開始局面の対局設定を表示しています。';showSetup(requestedSeed?n:pickStart(),seat);}
}else showSetup(requestedSeed?n:pickStart(),seat);
initRoomBus();if(!params.has('kifu'))offerFromLocation();globalThis.addEventListener?.('hashchange',offerFromLocation);
})();
