'use strict';
// Headless protocol/UI regression test. Fake DOM and reliable data channel
// model WebRTC messages; real ICE/NAT traversal must additionally be tested in browsers.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const html=fs.readFileSync(path.join(root,'docs/index.html'),'utf8'),app=fs.readFileSync(path.join(root,'docs/app.js'),'utf8');
const enginePath=path.resolve(process.env.CHAOS_TEST_ENGINE||path.join(root,'dist/engine.js'));
const E=require(enginePath),catalog=globalThis.ChaosBalanced,policy=require(path.join(root,'dist/ladder-policy.js'));const profilesCtx=vm.createContext({});vm.runInContext(fs.readFileSync(path.join(root,'docs/profiles.js'),'utf8'),profilesCtx);
const r=catalog.records.find(r=>E.parse(r.sfen).t===1);assert.ok(r);
const hub=new Map();let id=0,workerCount=0,reviewWorkerCount=0;
class Channel{
  constructor(){this.label='chaos-v2';this.readyState='connecting';}
  send(data){assert.equal(this.readyState,'open');const peer=this.other;queueMicrotask(()=>{if(peer.readyState==='open')peer.onmessage?.({data});});}
  close(){if(this.readyState==='closed')return;this.readyState='closed';queueMicrotask(()=>this.onclose?.());if(this.other?.readyState!=='closed')this.other?.close();}
}
class RTC{
  constructor(opts={}){this.opts={candidates:'a=candidate:1 1 udp 100 test.local 9000 typ host',...opts};this.id=++id;hub.set(this.id,this);this.iceGatheringState=this.opts.gathering?'gathering':'complete';this.events=new Map();this.iceConnectionState='new';this.signalingState='stable';this.connectionState='new';}
  addEventListener(k,fn){this.events.set(k,fn);}
  removeEventListener(k){this.events.delete(k);}
  createDataChannel(){return this.ch=new Channel();}
  async createOffer(){return {type:'offer',sdp:'v=0\n'+this.id+(this.opts.candidates?'\n'+this.opts.candidates:'')};}
  async createAnswer(){return {type:'answer',sdp:'v=0\n'+this.id+(this.opts.candidates?'\n'+this.opts.candidates:'')};}
  async setLocalDescription(d){this.localDescription=d;}
  async setRemoteDescription(d){
    this.remoteDescription=d;
    if(d.type==='answer'){
      if(this.opts.failConnect){this.iceConnectionState='checking';this.connectionState='connecting';this.oniceconnectionstatechange?.();this.onconnectionstatechange?.();return;}
      const guest=hub.get(Number(d.sdp.split('\n')[1]));
      assert.ok(guest);
      guest.ch=new Channel();guest.ch.other=this.ch;this.ch.other=guest.ch;
      guest.ondatachannel?.({channel:guest.ch});
      this.ch.readyState=guest.ch.readyState='open';this.connectionState=guest.connectionState='connected';
      queueMicrotask(()=>{guest.ch.onopen?.();this.ch.onopen?.();guest.onconnectionstatechange?.();this.onconnectionstatechange?.();});
    }
  }
  getStats(){return Promise.resolve(new Map([['transport',{type:'transport',selectedCandidatePairId:'pair'}],['pair',{type:'candidate-pair',localCandidateId:'lc',remoteCandidateId:'rc',state:'succeeded'}],['lc',{candidateType:'host',protocol:'udp',address:'192.168.13.81'}],['rc',{candidateType:'srflx',address:'203.0.113.23'}]]));}
  close(){this.connectionState='closed';this.iceConnectionState='closed';this.ch?.close();}
}
const cloudHub=new Map();
class FakePeerConnection {
  constructor(peer,label,metadata,serialization){this.peer=peer;this.label=label;this.metadata=metadata;this.serialization=serialization;this.events={};this.open=false;this.peerConnection=new RTC();}
  on(k,fn){(this.events[k]??=[]).push(fn);}
  emit(k,x){for(const fn of this.events[k]??[])fn(x);}
  send(x){if(!this.open)throw Error('not open');queueMicrotask(()=>{if(this.other.open)this.other.emit('data',structuredClone(x));});}
  close(){if(this.closed)return;this.closed=true;this.open=false;queueMicrotask(()=>this.emit('close'));this.other?.close();}
}
class FakePeer{
  constructor(id,opts){this.id=id;this.opts=opts;this.events={};this.connections=[];cloudHub.set(id,this);queueMicrotask(()=>{if(!this.destroyed)this.emit('open',id);});}
  on(k,fn){(this.events[k]??=[]).push(fn);}
  emit(k,x){for(const fn of this.events[k]??[])fn(x);}
  connect(id,opts){
    assert.equal(this.opts.config.iceServers.length,1);assert.match(this.opts.config.iceServers[0].urls,/^stun:/);
    const a=new FakePeerConnection(id,opts.label,opts.metadata,opts.serialization);this.connections.push(a);
    const remote=cloudHub.get(id);
    if(!remote){queueMicrotask(()=>this.emit('error',{type:'peer-unavailable'}));return a;}
    const b=new FakePeerConnection(this.id,opts.label,opts.metadata,opts.serialization);remote.connections.push(b);a.other=b;b.other=a;
    queueMicrotask(()=>{remote.emit('connection',b);if(a.closed||b.closed)return;for(const c of [a,b]){c.open=true;c.peerConnection.connectionState='connected';c.peerConnection.iceConnectionState='completed';}a.emit('open');b.emit('open');});
    return a;
  }
  destroy(){if(this.destroyed)return;this.destroyed=true;cloudHub.delete(this.id);for(const c of this.connections)c.close();this.emit('close');}
}
const buses=new Set();
class FakeBroadcastChannel{
  constructor(name){this.name=name;buses.add(this);}
  postMessage(data){for(const b of buses)if(b!==this&&b.name===this.name)queueMicrotask(()=>b.onmessage?.({data:structuredClone(data)}));}
  close(){buses.delete(this);}
}
class Element{
  constructor(tag='div'){this.tagName=tag;this.children=[];this.attrs={};this.dataset={};this.textContent='';this.className='';this.value='';this.events={};}
  get classList(){return {toggle:(c,on)=>{const s=new Set(this.className.split(' ').filter(Boolean));if(on)s.add(c);else s.delete(c);this.className=[...s].join(' ');},add:c=>this.className+=' '+c,contains:c=>this.className.split(' ').includes(c)};}
  setAttribute(k,v){this.attrs[k]=String(v);if(k==='class')this.className=String(v);}getAttribute(k){return this.attrs[k];}
  append(...a){this.children.push(...a);}replaceChildren(...a){this.children=a;}
  addEventListener(type,fn){(this.events[type]??=[]).push(fn);}
  emit(type,event={}){for(const fn of this.events[type]??[])fn({target:this,stopPropagation(){},preventDefault(){},...event});}
  focus(){}select(){}querySelector(){return null;}setCustomValidity(){}reportValidity(){}
  showModal(){this.open=true;this.returnValue='';}close(v){this.open=false;this.returnValue=v;this.emit('close');}
  click(){if(!this.disabled){this.onclick?.({target:this,stopPropagation(){},preventDefault(){}});this.emit('click');}}
  getBoundingClientRect(){return {left:0,width:320};}
}
function fakePage(side,{virtualTimers=false,customCatalog=catalog,customSeed=r.seed,storage=new Map(),reducedMotion=false,hash='',broadcast=true,rtcOptions={},cloud=true,shareMode="unsupported",replayQuery=""}={}){
  const els=new Map([...html.matchAll(/id="([^"]+)"/g)].map(([,id])=>[id,new Element()]));let time=0,intervals=[],jobs=new Map(),timerId=0,lastWorker=null,lastReviewWorker=null,lastRTC=null,lastPeer=null,clipboard='';
  els.get('level').value='strong';els.get('mode').value='ai';els.get('time-control').value='fischer';
  const $=id=>{
    if(els.has(id))return els.get(id);
    const descend=node=>{if(!node||typeof node!=='object')return undefined;if(node.id===id)return node;for(const e of node.children??[]){const r=descend(e);if(r)return r;}};
    return descend(els.get('top'))||descend(els.get('bottom'));
  };
  const search=replayQuery||'?seed='+customSeed+'&side='+side;
  const loc={protocol:'https:',href:'https://test.invalid/'+search+hash,search,hash};
  const timer=(fn,ms)=>{const id=++timerId;jobs.set(id,{fn,at:time+ms});return id;};
  const advance=ms=>{
    const target=time+ms;
    if(virtualTimers)for(;;){const next=[...jobs].filter(([,j])=>j.at<=target).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;
      const [id,j]=next;jobs.delete(id);time=j.at;j.fn();for(const t of intervals)t();}
    time=target;for(const t of intervals)t();
  };
  const shares=[];
  const createElement=t=>{
    const el=new Element(t);
    if(t==='canvas'){
      el.getContext=()=>new Proxy({}, {get:(target,k)=>target[k]??(()=>{}),set:(target,k,v)=>(target[k]=v,true)});
      el.toBlob=fn=>queueMicrotask(()=>fn(new Blob([Buffer.from('89504e470d0a1a0a','hex')],{type:'image/png'})));
    }
    return el;
  };
  const nav={clipboard:{writeText(x){clipboard=x;return Promise.resolve();}}};
  if(shareMode!=='unsupported'){
    nav.canShare=q=>q.files?.[0]?.type==='image/png';
    nav.share=async q=>{shares.push(q);if(shareMode==='error')throw new DOMException('share failed','DataError');if(shareMode==='cancel')throw new DOMException('canceled','AbortError');};
  }
  const c=vm.createContext({File,Blob,btoa,atob,ChaosProfiles:profilesCtx.ChaosProfiles,ChaosLadderPolicy:policy,Chaos:E,ChaosBalanced:customCatalog,document:{getElementById:$,createElement,createElementNS:(_ns,t)=>new Element(t),createTextNode:x=>x},localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},matchMedia:q=>({matches:q.includes('prefers-reduced-motion')&&reducedMotion}),
    performance:{now:()=>time},crypto:require("node:crypto").webcrypto,Peer:cloud?class extends FakePeer{constructor(id,opts){super(id,opts);lastPeer=this;}}:undefined,BroadcastChannel:broadcast?FakeBroadcastChannel:undefined,RTCPeerConnection:class extends RTC{constructor(){super(rtcOptions);lastRTC=this;}},URL,URLSearchParams,location:loc,history:{replaceState(_state,_title,url){if(url){const u=new URL(url);loc.href=u.href;loc.hash=u.hash;loc.search=u.search;}}},navigator:nav,
    setTimeout:virtualTimers?timer:(fn,ms)=>{const t=setTimeout(fn,ms);if(ms>=75000)t.unref();return t;},clearTimeout:virtualTimers?id=>jobs.delete(id):clearTimeout,setInterval:fn=>intervals.push(fn),Worker:class{constructor(url){this.sent=[];this.url=url;if(url.includes('review-worker')){reviewWorkerCount++;lastReviewWorker=this;}else{workerCount++;lastWorker=this;}}terminate(){this.terminated=true;}postMessage(x){this.request=x;this.sent.push(x);}},console});
  vm.runInContext(app,c,{filename:'app.js'});
  const mode=async v=>{$('mode').value=v;$('mode').onchange();if($('confirm').open)$('confirm').close('yes');await flush();};
  const move=m=>{
    const dest=$('board').children.find(e=>e.dataset.square===m.to);
    if(m.from<0){const b=[...$('top').children[0].children[2].children,...$('bottom').children[0].children[2].children].find(e=>!e.disabled&&e.getAttribute?.('aria-label')?.startsWith('持駒 '+E.name[m.p]+' '));assert.ok(b);b.click();}
    else $('board').children.find(e=>e.dataset.square===m.from).click();
    assert.ok(dest.classList.contains('legal'),'target highlighted');dest.click();
    if($('promote').open)$('promote').close(m.prom?'yes':'no');
  };
  const state=()=>({status:$('status').textContent,log:$('moves').children.map(x=>x.textContent),board:$('board').children.slice().sort((a,b)=>a.dataset.square-b.dataset.square).map(x=>x.getAttribute('aria-label').split('、')[0]),seed:$('seed').value});
  const selectTime=v=>{$('time-control').value=v;$('time-control').onchange();};
  const timeState=t=>({value:$('clock'+t).textContent,phase:$('clock'+t).dataset.phase});
  const start=()=>{$('start-game').click();};
  return {$,mode,move,state,loc,shares,getRTC:()=>lastRTC,getPeer:()=>lastPeer,getClipboard:()=>clipboard,selectTime,timeState,start,advance,now:()=>time,nextTimer:()=>Math.min(...[...jobs.values()].map(x=>x.at)),jump(ms){time+=ms;for(const t of intervals)t();},getWorker(){return lastWorker;},getReview(){return lastReviewWorker;},reply(m){assert.ok(lastWorker?.request);lastWorker.onmessage({data:m});}};
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const pick=s=>E.legal(s).find(m=>m.from>=0&&!m.prom)||E.legal(s)[0];
const same=(a,b)=>a.from===b.from&&a.to===b.to&&a.p===b.p&&a.prom===b.prom;
const effect=(p,kind,label,papers)=>{
  assert.equal(p.$('result-fx').hidden,false);assert.equal(p.$('result-fx').dataset.kind,kind);
  assert.equal(p.$('result-fx-label').textContent,label);
  assert.equal(p.$('result-confetti').children.length,papers);
};

async function main(){
  // Local: both sides can move, no AI invoked, resign current turn.
  const local=fakePage('b');await local.mode('local');local.start();assert.equal(local.$('undo').hidden,true);
  let s=E.parse(r.sfen);
  assert.match(local.state().status,/先手の手番/);
  for(let n=0;n<4;n++){
    const m=pick(s);local.advance(1000);local.move(m);s=E.apply(s,m);assert.equal(local.state().log.length,n+1);
    assert.match(local.state().status,new RegExp((s.t===1?'先手':'後手')+'の手番'));
  }
  assert.equal(workerCount,0);
  local.$('resign').click();local.$('confirm').close('yes');
  assert.match(local.state().status,/後手の勝ち/);effect(local,'win','後手の勝利！',58);
  // Online: public catalog, opposite seats, manual SDP exchange, synchronized
  // board and log, guest move ACK, clocks via host, resign, replay and timeout.
  const host=fakePage('b'),guest=fakePage('b');
  await host.mode('online');await guest.mode('online');
  host.advance(20000);assert.equal(host.$('clock1').textContent,'5:00');
  await host.$('host-room').onclick();assert.ok(host.$('rtc-out').value);assert.equal(host.$('accept-answer').hidden,false);
  guest.$('rtc-in').value=host.$('rtc-out').value;await guest.$('join-room').onclick();assert.ok(guest.$('rtc-out').value);
  host.$('rtc-in').value=guest.$('rtc-out').value;await host.$('accept-answer').onclick();await flush();
  assert.equal(host.state().seed,guest.state().seed);
  assert.deepEqual(host.state().board,guest.state().board);
  assert.match(host.state().status,/あなたの手番/);assert.match(guest.state().status,/相手の手番/);
  assert.equal(host.$('new').disabled,true);assert.equal(guest.$('new').disabled,true);assert.equal(host.$('undo').hidden,true);assert.equal(guest.$('undo').hidden,true);
  s=E.parse(r.sfen);
  // Attempt a move from the non-turn peer: no square should become legal.
  const illegal=pick(s);guest.$('board').children.find(e=>e.dataset.square===illegal.from).click();
  assert.equal(guest.$('board').children.some(e=>e.classList.contains('legal')),false);
  for(let seq=0;seq<6;seq++){
    const m=pick(s);host.advance(1200);guest.advance(1200);
    (s.t===1?host:guest).move(m);s=E.apply(s,m);await flush();
    assert.deepEqual(host.state().board,guest.state().board);
    assert.deepEqual(host.state().log,guest.state().log);
    assert.equal(host.state().log.length,seq+1);
    assert.equal(host.$('clock1').textContent,guest.$('clock1').textContent);
    assert.equal(host.$('clock-1').textContent,guest.$('clock-1').textContent);
  }
  assert.equal(workerCount,0);
  guest.$('resign').click();guest.$('confirm').close('yes');await flush();
  assert.match(host.state().status,/あなたの勝ち/);
  assert.match(guest.state().status,/相手の勝ち/);effect(host,'win','勝利！',58);effect(guest,'loss','負け',0);
  assert.equal(host.$('swap').disabled,false);
  host.$('swap').click();await flush();
  assert.equal(host.state().log.length,0);assert.equal(guest.state().log.length,0);
  assert.equal(host.$('result-fx').hidden,true);assert.equal(guest.$('result-fx').hidden,true);
  assert.match(host.state().status,/相手の手番/);assert.match(guest.state().status,/あなたの手番/);
  // Only the host decides timeout; guest's speculative clock zero is not a result.
  guest.advance(301000);assert.doesNotMatch(guest.state().status,/勝ち/);
  host.advance(301000);await flush();assert.match(host.state().status,/あなたの勝ち/);assert.match(guest.state().status,/相手の勝ち/);effect(host,'win','勝利！',58);effect(guest,'loss','負け',0);
  host.$('new').click();await flush();assert.notEqual(host.state().seed,String(r.seed));assert.deepEqual(host.state().board,guest.state().board);
  // Host can also resign independent of whose turn it is; guest receives result.
  assert.equal(host.$('resign').hidden,false);assert.equal(guest.$('resign').hidden,false);
  host.$('resign').click();host.$('confirm').close('yes');await flush();
  assert.match(host.state().status,/相手の勝ち/);assert.match(guest.state().status,/あなたの勝ち/);effect(host,'loss','負け',0);effect(guest,'win','勝利！',58);
  assert.equal(host.$('review-panel').hidden,false);assert.equal(guest.$('review-panel').hidden,false);
  host.$('new').click();await flush();
  // Stale/forged move messages can't change a state; the session is interrupted.
  const [h,g]=[...hub.values()].slice(-2);
  h.ch.send(JSON.stringify({type:'move',game:'wrong',seq:1,m:pick(E.parse(r.sfen)),times:{1:300000,'-1':300000}}));await flush();
  assert.match(host.state().status,/対局中断/);assert.match(guest.state().status,/対局中断/);assert.equal(host.$('result-fx').hidden,true);assert.equal(guest.$('result-fx').hidden,true);assert.equal(host.state().log.length,0);assert.equal(guest.state().log.length,0);
  // All five local time controls: setup stays idle; main time is consumed
  // before byoyomi; each byoyomi period resets, never accumulates.
  for(const [id,main,period] of [['10m30',600000,30000],['5m30',300000,30000],['30s',0,30000],['10s',0,10000],['fischer',300000,0]]){
    const p=fakePage('b');await p.mode('local');p.selectTime(id);
    assert.equal(p.$('setup-panel').hidden,false);assert.equal(p.$('game-panel').hidden,true);
    const before=p.timeState(1);
    p.advance(600000);assert.deepEqual(p.timeState(1),before);assert.equal(p.state().log.length,0);
    p.start();assert.equal(p.$('setup-panel').hidden,true);assert.equal(p.$('game-panel').hidden,false);
    let s=E.parse(r.sfen);
    const turn=()=>{const m=pick(s);p.move(m);s=E.apply(s,m);};
    if(period&&main){
      p.advance(main-1000);assert.deepEqual(p.timeState(1),{value:'0:01',phase:'持ち時間'});
      turn();assert.deepEqual(p.timeState(1),{value:'0:01',phase:'持ち時間'});
      turn();p.advance(1000);assert.deepEqual(p.timeState(1),{value:'0:30',phase:'秒読み'});
    }
    if(period){
      p.advance(period-1000);assert.deepEqual(p.timeState(1),{value:'0:01',phase:'秒読み'});
      turn();assert.deepEqual(p.timeState(1),{value:'0:'+String(period/1000).padStart(2,'0'),phase:'秒読み'});
      turn();p.advance(period);assert.match(p.state().status,/後手の勝ち/);
    }else{
      p.advance(1000);turn();assert.deepEqual(p.timeState(1),{value:'5:04',phase:''});
      turn();p.advance(304000);assert.match(p.state().status,/後手の勝ち/);
    }
  }
  // Each online setting is synchronized from the host even if the guest
  // selected another mode. Check crossing main/period and reset logic.
  for(const [id,main,period] of [['10m30',600000,30000],['5m30',300000,30000],['30s',0,30000],['10s',0,10000],['fischer',300000,0]]){
    const h=fakePage('b'),g=fakePage('b');await h.mode('online');await g.mode('online');h.selectTime(id);g.selectTime(id==='10s'?'30s':'10s');
    await h.$('host-room').onclick();g.$('rtc-in').value=h.$('rtc-out').value;await g.$('join-room').onclick();
    h.$('rtc-in').value=g.$('rtc-out').value;await h.$('accept-answer').onclick();await flush();
    assert.equal(g.$('time-control').value,id);assert.equal(h.$('game-panel').hidden,false);assert.equal(g.$('game-panel').hidden,false);
    let s=E.parse(r.sfen);
    const turn=async()=>{const m=pick(s);(s.t===1?h:g).move(m);s=E.apply(s,m);await flush();assert.deepEqual(h.state().board,g.state().board);assert.deepEqual(h.timeState(1),g.timeState(1));};
    const advance=ms=>{h.advance(ms);g.advance(ms);};
    advance(period?main+period-1000:1000);await turn();
    assert.deepEqual(h.timeState(1),period?{value:'0:'+String(period/1000).padStart(2,'0'),phase:'秒読み'}:{value:'5:04',phase:''});
    await turn();advance(period||304000);await flush();
    assert.match(h.state().status,/相手の勝ち/);assert.match(g.state().status,/あなたの勝ち/);
    h.$('settings').click();if(h.$('confirm').open)h.$('confirm').close('yes');await flush();
  }
  assert.equal(workerCount,0);
  // Unlimited: a zero wire bank is a sentinel, not a timeout.
  {
    const storage=new Map(),p=fakePage('b',{storage,virtualTimers:true});
    await p.mode('local');p.selectTime('unlimited');
    assert.equal(JSON.parse(storage.get('chaos-shogi-settings-v1')).time,'unlimited');
    const restored=fakePage('b',{storage});assert.equal(restored.$('time-control').value,'unlimited');
    p.start();let pos=E.parse(r.sfen);
    for(let n=0;n<4;n++){
      p.jump(24*60*60*1000);assert.doesNotMatch(p.state().status,/勝ち/);
      assert.deepEqual(p.timeState(1),{value:'∞',phase:''});assert.deepEqual(p.timeState(-1),{value:'∞',phase:''});
      assert.equal(p.$('seat1').classList.contains('low'),false);assert.equal(p.$('seat-1').classList.contains('low'),false);
      const m=pick(pos);p.move(m);pos=E.apply(pos,m);assert.equal(p.state().log.length,n+1);
    }
    p.$('resign').click();p.$('confirm').close('yes');assert.match(p.state().status,/勝ち/);
    const h=fakePage('b'),g=fakePage('b');await h.mode('online');await g.mode('online');h.selectTime('unlimited');g.selectTime('10s');
    await h.$('host-room').onclick();g.$('rtc-in').value=h.$('rtc-out').value;await g.$('join-room').onclick();
    h.$('rtc-in').value=g.$('rtc-out').value;await h.$('accept-answer').onclick();await flush();
    assert.equal(g.$('time-control').value,'unlimited');
    pos=E.parse(r.sfen);
    for(let n=0;n<4;n++){
      h.advance(3600000);g.advance(3600000);assert.doesNotMatch(h.state().status,/勝ち/);assert.doesNotMatch(g.state().status,/勝ち/);
      const m=pick(pos);(pos.t===1?h:g).move(m);pos=E.apply(pos,m);await flush();
      assert.deepEqual(h.state().board,g.state().board);assert.equal(h.state().log.length,n+1);assert.equal(g.state().log.length,n+1);
      for(const t of [1,-1]){assert.equal(h.timeState(t).value,'∞');assert.equal(g.timeState(t).value,'∞');}
    }
    g.$('resign').click();g.$('confirm').close('yes');await flush();
    assert.match(h.state().status,/あなたの勝ち/);assert.match(g.state().status,/相手の勝ち/);
    h.$('swap').click();await flush();assert.equal(h.state().log.length,0);assert.equal(g.timeState(1).value,'∞');
    h.$('settings').click();if(h.$('confirm').open)h.$('confirm').close('yes');await flush();
  }
  // Archive URLs reproduce an explicitly selected old position, but the
  // random pool includes only current certified records. Unknown IDs warn.
  {
    const current=catalog.records.slice(0,2),old={seed:123,sfen:catalog.records[2].sfen};
    const archived={records:current,archivedRecords:[old]};
    const p=fakePage('b',{customCatalog:archived,customSeed:old.seed});
    assert.equal(p.state().seed,String(old.seed));assert.equal(p.$('setup-seed-notice').hidden,true);
    const expected=E.parse(old.sfen);assert.equal(p.state().board.filter(x=>!x.endsWith(' 空')).length,expected.b.filter(Boolean).length);
    for(let i=0;i<10;i++){p.$('random-seed').click();assert.ok(current.some(x=>String(x.seed)===p.state().seed));}
    const unknown=fakePage('b',{customCatalog:archived,customSeed:999999});
    assert.equal(unknown.$('setup-seed-notice').hidden,false);assert.match(unknown.$('setup-seed-notice').textContent,/局面IDが見つかりません/);
    assert.equal(unknown.$('game-panel').hidden,true);unknown.$('random-seed').click();assert.equal(unknown.$('setup-seed-notice').hidden,true);
    const normalIntent=new URL(p.$('share-site-setup').href);assert.equal(normalIntent.searchParams.get('url'),'https://nanasakimikan.github.io/chaos-shogi/');assert.match(normalIntent.searchParams.get('text'),/#chaos_shogi$/);assert.equal(p.$('share-site-game').href,p.$('share-site-setup').href);
  }
  console.log('PASS: archived seed explicit load only, unknown seed notice, normal X intent shares site URL only.');
  // Use the actual review dialog and its primary button, testing OS capability,
  // cancellation and error fallback without posting anything.
  for(const shareMode of ['ok','unsupported','error','cancel']){
    const p=fakePage('b',{shareMode});await p.mode('local');p.start();p.$('resign').click();p.$('confirm').close('yes');
    await p.$('share-review').onclick();
    assert.equal(p.$('share-preview').hidden,false);
    assert.equal(p.$('share-native').hidden,shareMode==='unsupported');
    assert.equal(p.$('share-x').hidden,shareMode!=='unsupported');
    const link=p.$('challenge-url').value;
    assert.equal(new URL(link).searchParams.get('seed'),String(r.seed));assert.equal(new URL(link).searchParams.get('kifu'),'v1.');
    if(shareMode!=='unsupported'){
      await p.$('share-native').onclick();
      assert.equal(p.shares.length,1);const data=p.shares[0];
      assert.equal(data.files.length,1);assert.equal(data.files[0].type,'image/png');assert.ok(data.files[0].size>0);
      assert.ok(data.text.endsWith('#chaos_shogi\n'+link));assert.equal(data.url,undefined);
      assert.equal(p.$('share-x').hidden,shareMode!=='error');
      assert.equal(p.$('share-native').disabled,false);
      assert.equal(p.$('share-download').disabled,false);
      if(shareMode==='error')assert.match(p.$('share-status').textContent,/直接共有できません/);
    }else{
      assert.equal(new URL(p.$('share-x').href).searchParams.get('url'),link);assert.match(new URL(p.$('share-x').href).searchParams.get('text'),/#chaos_shogi$/);
      assert.equal(p.$('share-download').disabled,false);
    }
    p.$('share-dialog').close();assert.equal(p.$('share-native').hidden,true);assert.equal(p.$('share-x').hidden,true);
  }
  console.log('PASS: X primary action sends PNG file + challenge link to OS share sheet; no text-only shortcut on supported browsers, error/unsupported fallback and cancel safe.');
  {
    const p=fakePage('b',{shareMode:'ok'});await p.mode('local');p.start();let pos=E.parse(r.sfen);
    const boards=[p.state().board];for(let i=0;i<4;i++){const m=pick(pos);p.move(m);pos=E.apply(pos,m);boards.push(p.state().board);}
    p.$('resign').click();p.$('confirm').close('yes');p.$('review-next').click();p.$('review-next').click();
    const beforeWorkers=workerCount;await p.$('share-review').onclick();const u=new URL(p.$('challenge-url').value);
    assert.equal(u.searchParams.get('at'),'2');assert.match(u.searchParams.get('kifu'),/^v1\./);assert.equal(u.searchParams.get('seed'),String(r.seed));
    const q=fakePage('b',{shareMode:'ok',replayQuery:u.search});
    assert.equal(q.$('game-panel').hidden,false);assert.equal(q.$('review-panel').hidden,false);assert.equal(q.$('resign').hidden,true);
    assert.equal(q.$('status').textContent,'共有棋譜を振り返る');assert.equal(q.state().log.length,4);assert.deepEqual(q.state().board,boards[2]);assert.equal(q.getReview().request.usiMoves.length,4);
    q.$('review-last').click();assert.deepEqual(q.state().board,boards[4]);q.$('review-first').click();assert.deepEqual(q.state().board,boards[0]);assert.equal(workerCount,beforeWorkers);
    q.$('review-challenge').click();assert.equal(q.$('setup-panel').hidden,false);assert.equal(q.$('mode').value,'ai');assert.equal(q.state().seed,String(r.seed));assert.deepEqual(q.state().board,boards[0]);assert.ok(!new URL(q.loc.href).searchParams.has('kifu'));assert.equal(q.$('review-panel').hidden,true);
    // Share an off-mainline variation and open on exactly that position.
    p.$('share-dialog').close();p.$('review-first').click();const legal=E.legal(E.parse(r.sfen)),original=pick(E.parse(r.sfen)),other=legal.find(m=>!same(m,original)&&m.from>=0&&!m.prom);assert.ok(other);p.move(other);
    const branchBoard=p.state().board;await p.$('share-review').onclick();const v=new URL(p.$('challenge-url').value);assert.equal(v.searchParams.get('at'),'0');assert.ok(v.searchParams.has('variation'));
    const branch=fakePage('b',{replayQuery:v.search});assert.deepEqual(branch.state().board,branchBoard);assert.match(branch.$('review-position').textContent,/変化/);assert.equal(branch.state().log.length,4);
    branch.$('review-prev').click();assert.deepEqual(branch.state().board,boards[0]);
    // Reject tampered, oversized, unknown/unsupported and out-of-range links, without evaluating arbitrary boards.
    for(const mutate of [u=>u.searchParams.set('kifu','v1.__8'),u=>u.searchParams.set('kifu','v2.AAAA'),u=>u.searchParams.set('kifu','v1.'+'A'.repeat(1500)),u=>u.searchParams.set('at','999'),u=>u.searchParams.set('seed','999999')]){
      const bad=new URL(u);mutate(bad);const b=fakePage('b',{replayQuery:bad.search});
      assert.equal(b.$('setup-panel').hidden,false);assert.equal(b.$('review-panel').hidden,true);assert.equal(b.$('setup-replay-notice').hidden,false);assert.equal(b.state().log.length,0);
    }
  }
  console.log('PASS: shared replay restores exact legal mainline, cursor and variation; review-only start, same-seed challenge and malformed link rejection.');


  // Persist only valid settings and retain the L10 baseline default.
  {
    const storage=new Map(),p=fakePage('b',{storage});
    assert.equal(p.$('level').value,'strong');assert.equal(p.$('time-control').value,'fischer');
    p.$('level').value='expert';p.$('level').onchange();p.selectTime('10m30');
    const saved=fakePage('b',{storage});assert.equal(saved.$('level').value,'expert');assert.equal(saved.$('time-control').value,'10m30');
    storage.set('chaos-shogi-settings-v1',JSON.stringify({level:'unknown',time:'bad'}));
    const invalid=fakePage('b',{storage});assert.equal(invalid.$('level').value,'strong');assert.equal(invalid.$('time-control').value,'fischer');
  }
  // Three AI takebacks: one before the reply commits, two after the reply.
  // Restoring the prior turn removes both plies and restores both clocks.
  {
    const p=fakePage('b',{virtualTimers:true}),base=E.parse(r.sfen),first=pick(base);
    p.start();const initialBoard=p.state().board;assert.equal(p.$('undo').disabled,true);
    const humanMove=()=>{p.advance(1200);p.move(first);assert.equal(p.state().log.length,1);};
    humanMove();p.advance(260);const stale=p.getWorker();p.reply(pick(E.apply(base,first)));
    p.$('undo').click();assert.equal(p.state().log.length,0);assert.deepEqual(p.state().board,initialBoard);
    assert.equal(p.timeState(1).value,'5:00');assert.equal(p.timeState(-1).value,'5:00');
    assert.match(p.$('undo').getAttribute('aria-label'),/残り2回/);assert.ok(stale.terminated);
    stale.onmessage({data:pick(E.apply(base,first))});p.advance(6000);assert.equal(p.state().log.length,0);
    for(let left=1;left>=0;left--){
      humanMove();p.advance(260);p.reply(pick(E.apply(base,first)));p.advance(6000);
      assert.equal(p.state().log.length,2);p.$('undo').click();
      assert.equal(p.state().log.length,0);assert.deepEqual(p.state().board,initialBoard);
      assert.equal(p.timeState(1).value,'5:00');assert.equal(p.timeState(-1).value,'5:00');assert.match(p.$('undo').getAttribute('aria-label'),new RegExp('残り'+left+'回'));
    }
    assert.equal(p.$('undo').disabled,true);
    humanMove();p.$('undo').click();assert.equal(p.state().log.length,1,'fourth takeback cannot modify history');
  }
  // Post-game review starts at position zero, streams scores, marks both
  // players' blunders, navigates mainline, and explores independent variations.
  {
    const p=fakePage('b');await p.mode('local');p.start();
    const board0=p.state().board,s0=E.parse(r.sfen);assert.equal(p.$('review-panel').hidden,true);assert.equal(p.getReview(),null);
    const m1=pick(s0),s1=E.apply(s0,m1);p.move(m1);const board1=p.state().board;
    const m2=pick(s1);p.move(m2);const board2=p.state().board,log=p.state().log.slice();
    p.$('resign').click();p.$('confirm').close('yes');
    assert.equal(p.$('review-panel').hidden,false);assert.deepEqual(p.state().board,board0);assert.deepEqual(p.state().log,log);
    const w=p.getReview(),token=w.request.token,main=w.request.usiMoves.slice();assert.equal(w.request.kind,'main');assert.equal(main.length,2);
    const feed=x=>w.onmessage({data:{token,...x}});
    feed({kind:'ready'});feed({kind:'point',index:0,score:100});feed({kind:'point',index:1,score:-300});feed({kind:'point',index:2,score:200});
    assert.match(p.$('review-progress').textContent,/3 \/ 3/);
    const dots=()=>p.$('review-chart').children.filter(x=>x.tagName==='circle');
    assert.equal(dots().length,3);assert.equal(dots().filter(x=>x.classList.contains('bad')).length,2);
    const pointNodes=dots(),paperNodes=p.$('result-confetti').children.slice();
    p.$('review-next').click();assert.deepEqual(p.state().board,board1);
    assert.ok(dots().every((n,i)=>n===pointNodes[i]),'review navigation keeps SVG point nodes stable');
    assert.ok(p.$('result-confetti').children.every((n,i)=>n===paperNodes[i]),'review navigation does not replay confetti');
    assert.ok(dots()[1].classList.contains('selected'));assert.equal(dots()[1].getAttribute('aria-pressed'),'true');
    p.$('review-last').click();assert.deepEqual(p.state().board,board2);
    p.$('review-prev').click();assert.deepEqual(p.state().board,board1);
    p.$('review-first').click();assert.deepEqual(p.state().board,board0);
    const alt=E.legal(s0).find(m=>!same(m,m1));assert.ok(alt);
    p.move(alt);const branchBoard=p.state().board;assert.notDeepEqual(branchBoard,board1);assert.deepEqual(p.state().log,log);
    assert.equal(w.request.kind,'branch');assert.notEqual(w.request.usiMoves[0],main[0]);
    const serial=w.request.serial;feed({kind:'branch',serial,score:250});assert.match(p.$('review-position').textContent,/\+250/);
    p.$('review-prev').click();assert.deepEqual(p.state().board,board0);p.$('review-next').click();assert.deepEqual(p.state().board,branchBoard);
    const m3=pick(E.apply(s0,alt));p.move(m3);assert.equal(w.request.usiMoves.length,2);assert.deepEqual(p.state().log,log);
    dots().find(x=>x.dataset.ply==='1').click();assert.deepEqual(p.state().board,board1);
    p.$('review-chart').onclick({clientX:312});assert.deepEqual(p.state().board,board2);
    assert.deepEqual(p.state().log,log);assert.match(p.state().status,/後手の勝ち/);
    p.$('settings').click();assert.ok(w.terminated);assert.equal(p.$('review-panel').hidden,true);assert.equal(p.$('result-fx').hidden,true);assert.equal(p.$('result-confetti').children.length,0);
    feed({kind:'point',index:1,score:999});assert.equal(p.$('game-panel').hidden,true);
  }
  // Promotion dialog wording and both values remain legal in live/review.
  {
    assert.match(html,/<button value="no">不成<\/button>/);
    assert.match(html,/<button value="yes"[^>]*>成る<\/button>/);
    const sf='4k4/9/4P4/9/9/9/9/9/4K4 b - 1',s0=E.parse(sf);
    const ms=E.legal(s0),plain=ms.find(m=>!m.prom&&ms.some(q=>q.from===m.from&&q.to===m.to&&q.prom));
    assert.ok(plain);const promoted=ms.find(q=>q.from===plain.from&&q.to===plain.to&&q.prom);assert.ok(promoted);
    const p=fakePage('b',{customCatalog:{records:[{seed:123,sfen:sf}]},customSeed:123});await p.mode('local');p.start();
    p.move(plain);assert.equal(p.state().log.length,1);const original=p.state().log.slice();assert.match(original[0],/歩不成$/);
    assert.match(p.state().board[plain.to],/先手 歩/);
    p.$('resign').click();p.$('confirm').close('yes');p.move(promoted);
    assert.match(p.state().board[promoted.to],/先手 と/);assert.deepEqual(p.state().log,original);
    const playAt=(sfen,m)=>{
      const page=fakePage('b',{customCatalog:{records:[{seed:123,sfen}]},customSeed:123});return page.mode('local').then(()=>{page.start();page.move(m);return page.state().log[0];});
    };
    assert.match(await playAt(sf,promoted),/歩成$/);assert.doesNotMatch(await playAt(sf,promoted),/不成$/);
    const forcedSf='4k4/5P3/9/9/9/9/9/9/4K4 b - 1';
    const forcedMs=E.legal(E.parse(forcedSf)),mandatory=forcedMs.find(m=>m.p===E.P&&m.prom&&!forcedMs.some(q=>q.from===m.from&&q.to===m.to&&!q.prom));
    assert.ok(mandatory);assert.match(await playAt(forcedSf,mandatory),/歩成$/);assert.doesNotMatch(await playAt(forcedSf,mandatory),/不成$/);
    const goldSf='4k4/9/9/9/9/4G4/9/9/4K4 b P 1',goldMoves=E.legal(E.parse(goldSf));
    const gold=goldMoves.find(m=>m.p===E.G&&m.from>=0),drop=goldMoves.find(m=>m.from<0&&m.p===E.P);
    assert.doesNotMatch(await playAt(goldSf,gold),/不成$/);assert.match(await playAt(goldSf,drop),/歩打$/);

  }
  console.log('PASS: persisted L10/time, AI takeback up to 3, clocks/stale response, progressive post-game review, red blunders, mainline/branch navigation, graph click and immutable result.');
  // CPU total time is measured from first turn start, not from search reply.
  // A worker decision that already took longer than the target is not delayed.
  const launchAi=(level,id,custom={})=>{
    const ai=fakePage(custom.side||'w',{virtualTimers:true,...custom});ai.selectTime(id);ai.$('level').value=level;
    const count=workerCount;ai.advance(10000);assert.equal(workerCount,count);assert.equal(ai.state().log.length,0);
    ai.start();
    if(['expert','hi1000'].includes(level)){
      assert.equal(ai.$('game-panel').hidden,true,'preload must not start clock/game');
      assert.equal(ai.getWorker().request.kind,'prepare');assert.equal(workerCount,count+1);
      ai.advance(1000);assert.equal(ai.state().log.length,0);
      ai.reply({ready:true,requestId:ai.getWorker().request.requestId});
    }
    const started=ai.now();ai.advance(260);assert.equal(workerCount,count+1);
    return {ai,started};
  };
  const respond=(ai,meta=null,selected=pick(E.parse(r.sfen)))=>{
    ai.reply(meta?{move:selected,engine:'sekirei-r9',requestId:ai.getWorker().request.requestId,...meta}:selected);
  };
  // Unlimited CPU uses its normal bounded search, not a zero budget.
  {
    const {ai,started}=launchAi('expert','unlimited');
    assert.equal(ai.getWorker().request.budgetMs,1000);
    respond(ai,{confidence:.1,bestMoveChanges:5,scoreSwing:190});
    const elapsed=ai.nextTimer()-started;assert.ok(elapsed>10000&&elapsed<13000);
    ai.advance(elapsed-260+1);assert.equal(ai.state().log.length,1);
    ai.jump(24*60*60*1000);assert.match(ai.state().status,/あなたの手番/);
    assert.equal(ai.timeState(1).value,'∞');assert.equal(ai.timeState(-1).value,'∞');
    const pos=E.apply(E.parse(r.sfen),pick(E.parse(r.sfen)));ai.move(pick(pos));assert.equal(ai.state().log.length,2);
    ai.$('undo').click();assert.equal(ai.state().log.length,1);assert.equal(ai.timeState(1).value,'∞');
    ai.$('resign').click();ai.$('confirm').close('yes');assert.match(ai.state().status,/AIの勝ち/);
  }
  // Legacy fallback branches by legal/tactical moves, no search metadata.
  {
    const {ai,started}=launchAi('gentle','fischer');
    respond(ai);const elapsed=ai.nextTimer()-started;assert.ok(elapsed>=2750&&elapsed<=5750);
    assert.equal(ai.state().log.length,0);ai.advance(elapsed-261);assert.equal(ai.state().log.length,0);ai.advance(2);assert.equal(ai.state().log.length,1);
    assert.match(ai.state().status,/あなたの手番/);
    const secs=Math.ceil((305000-elapsed)/1000);assert.equal(ai.timeState(1).value,Math.floor(secs/60)+':'+String(secs%60).padStart(2,'0'),'CPU clock includes all search and wait, with 5s increment');
  }
  // Stable search: approximately 3 seconds total, including 2s simulated search.
  {
    const {ai,started}=launchAi('hi1000','fischer');ai.advance(2000);
    respond(ai,{confidence:.99,bestMoveChanges:0,scoreSwing:10});
    const elapsed=ai.nextTimer()-started;assert.ok(elapsed>=2750&&elapsed<=3300);
    ai.advance(elapsed-2261);assert.equal(ai.state().log.length,0);ai.advance(2);assert.equal(ai.state().log.length,1);
  }
  // A 4.26-second search already exceeds the easy target: no additional wait.
  {
    const {ai}=launchAi('hi1000','30s');ai.advance(4000);
    respond(ai,{confidence:.99,bestMoveChanges:0,scoreSwing:10});assert.equal(ai.state().log.length,1);
  }
  // Extreme instability: >10s when allowed. The 10s game caps wait at 9.65s.
  for(const id of ['30s','10s']){
    const {ai,started}=launchAi('expert',id);ai.advance(1000);
    respond(ai,{confidence:.1,bestMoveChanges:5,scoreSwing:190});
    const elapsed=ai.nextTimer()-started;
    if(id==='10s')assert.equal(elapsed,9650);else assert.ok(elapsed>10000&&elapsed<13000);
    ai.advance(elapsed-1261);assert.equal(ai.state().log.length,0);ai.advance(2);assert.equal(ai.state().log.length,1);
    assert.match(ai.state().status,/あなたの手番/);
  }
  // Simulated suspended browser: late callback after the clock expires
  // cannot move; the time limit still adjudicates correctly.
  {
    const {ai}=launchAi('expert','10s');respond(ai,{confidence:.1,bestMoveChanges:5,scoreSwing:190});
    ai.jump(11000);assert.match(ai.state().status,/あなたの勝ち/);assert.equal(ai.state().log.length,0);effect(ai,'win','勝利！',58);
    ai.advance(15000);assert.equal(ai.state().log.length,0);
  }
  // Optional internal calibration: feed actual teacher trace metadata to the
  // same UI scheduling code; not required for the public regression suite.
  if(process.env.CHAOS_TIMING_AUDITS){
    const all=[];
    for(const name of process.env.CHAOS_TIMING_AUDITS.split(':')){
      const rows=JSON.parse(fs.readFileSync(name)).rows,vals=[];
      for(const row of rows){
        const s0=E.parse(row.sfen),meta=row.adaptive;
        const {ai,started}=launchAi('expert','30s',{side:s0.t===1?'w':'b',customCatalog:{records:[{seed:123,sfen:row.sfen}]},customSeed:123});
        ai.advance(meta.ms??meta.elapsedMs);respond(ai,meta,pick(s0));
        const elapsed=ai.state().log.length?ai.now()-started:ai.nextTimer()-started;
        vals.push(elapsed);if(!ai.state().log.length)ai.advance(elapsed-(ai.now()-started)+1);
      }
      all.push(...vals);console.log('timing sample',path.basename(name),JSON.stringify({n:vals.length,meanMs:vals.reduce((a,b)=>a+b,0)/vals.length,minMs:Math.min(...vals),maxMs:Math.max(...vals),hard:vals.filter(x=>x>=10000).length}));
    }
    const avg=all.reduce((a,b)=>a+b,0)/all.length;assert.ok(avg>=4700&&avg<=5300);console.log('combined UI calibration',JSON.stringify({n:all.length,meanMs:avg}));
  }
  const waiting=fakePage('w',{virtualTimers:true});waiting.$('level').value='expert';waiting.start();
  const staleWorker=waiting.getWorker(),staleRequest=staleWorker.request.requestId;waiting.$('prepare-cancel').click();
  staleWorker.onmessage({data:{ready:true,requestId:staleRequest}});waiting.advance(3000);
  assert.equal(waiting.$('game-panel').hidden,true);assert.equal(waiting.state().log.length,0,'canceled preload cannot start game');
  const forcedSfen='6k1+L/L5g2/1r3L3/b1pp4L/P6b1/7PL/n2PNP1Nl/1P+r5P/2K1GL1L1 b Ps 1';
  const forcedMoves=E.legal(E.parse(forcedSfen));assert.equal(forcedMoves.length,1);
  const forced=fakePage('w',{virtualTimers:true,customCatalog:{records:[{seed:123,sfen:forcedSfen}]},customSeed:123});
  forced.selectTime('10s');const beforeForced=workerCount,forcedStart=forced.now();forced.start();assert.equal(workerCount,beforeForced);
  const forcedElapsed=forced.nextTimer()-forcedStart;assert.ok(forcedElapsed>=2750&&forcedElapsed<=3250);forced.advance(2749);assert.equal(forced.state().log.length,0);forced.advance(501);assert.equal(forced.state().log.length,1,'forced moves wait approximately three seconds without searching');
  const pending=fakePage('w',{virtualTimers:true});pending.start();pending.advance(260);pending.reply(pick(E.parse(r.sfen)));
  pending.$('settings').click();pending.$('confirm').close('yes');pending.advance(20000);assert.equal(pending.state().log.length,0);assert.equal(pending.$('game-panel').hidden,true);
  const resign=fakePage('w',{virtualTimers:true});resign.start();resign.advance(260);resign.reply(pick(E.parse(r.sfen)));
  resign.$('resign').click();resign.$('confirm').close('yes');effect(resign,'loss','負け',0);resign.advance(20000);assert.equal(resign.state().log.length,0);assert.equal(resign.$('result-fx').hidden,true);
  // Result presentation on a real legal mate, draw by repetition, and
  // reduced motion. The review can navigate before the overlay expires.
  {
    const sf='4k4/9/4G4/9/9/9/9/9/4K4 b G 1',s0=E.parse(sf);
    const mate=E.legal(s0).find(m=>{const n=E.apply(s0,m);return E.check(n)&&!E.legal(n).length;});assert.ok(mate);
    for(const reducedMotion of [false,true]){
      const p=fakePage('b',{virtualTimers:true,reducedMotion,customCatalog:{records:[{seed:123,sfen:sf}]},customSeed:123});
      p.start();p.move(mate);assert.match(p.state().status,/あなたの勝ち/);effect(p,'win','勝利！',reducedMotion?0:58);
      const w=p.getReview(),token=w.request.token;
      w.onmessage({data:{token,kind:'ready'}});w.onmessage({data:{token,kind:'point',index:0,score:200}});w.onmessage({data:{token,kind:'point',index:1,score:900000}});
      const paper=p.$('result-confetti').children.slice();
      p.$('review-next').click();assert.match(p.$('review-position').textContent,/1 \/ 1手/);assert.ok(p.$('result-confetti').children.every((n,i)=>n===paper[i]));
      p.advance(3000);assert.equal(p.$('result-fx').hidden,true);assert.equal(p.$('result-confetti').children.length,0);
      p.$('review-first').click();assert.equal(p.$('result-fx').hidden,true,'review never replays terminal effect');
      p.$('settings').click();assert.equal(p.$('result-fx').hidden,true);
      p.start();p.move(mate);effect(p,'win','勝利！',reducedMotion?0:58);p.$('settings').click();
      assert.equal(p.$('result-fx').hidden,true);assert.equal(p.$('result-confetti').children.length,0);
    }
    const drawSf='4k4/9/9/9/9/9/9/9/4K4 b - 1';
    const p=fakePage('b',{virtualTimers:true,customCatalog:{records:[{seed:123,sfen:drawSf}]},customSeed:123});
    await p.mode('local');p.start();let state=E.parse(drawSf);
    for(let cycle=0;cycle<3;cycle++)for(const [from,to] of [[76,77],[4,5],[77,76],[5,4]]){
      const m=E.legal(state).find(x=>x.from===from&&x.to===to);assert.ok(m);p.move(m);state=E.apply(state,m);
    }
    assert.equal(p.state().status,'引き分け');effect(p,'draw','引き分け',0);
    p.advance(1501);assert.equal(p.$('result-fx').hidden,true);
  }
  console.log('PASS: one-shot victory confetti (CPU/local/online, mate/resign/timeout), plain loss/draw, interruption silent, reduced motion, reset/expiry, SVG node stability and red points.');
  console.log('PASS: approximately 3s easy, 10–13s severe, total-turn timing, 9.65s hard cap, forced move delay without search, CPU-clock cost, no auto-start, stale move canceled on setup/resign/timeout.');
  console.log('PASS: all six local/online time controls (unlimited incl. persistence, resign, rematch and CPU budget), setup idle + hidden board, main-to-byoyomi transition and reset, host time synchronization and timeouts.');
  // Link flow: explicit guest confirmation, nonce-bound cross-tab answer,
  // no clock before actual transport, stale and mismatched responses ignored.
  {
    const h=fakePage('b'),bad=fakePage('w');await h.mode('online');h.selectTime('10s');
    await h.$('host-room').onclick();const offer=new URL(h.$('room-link').value);
    assert.equal(offer.origin,'https://nanasakimikan.github.io');
    assert.ok(offer.hash.startsWith('#invite='));
    const payload=JSON.parse(decodeURIComponent(offer.hash.slice(8)));assert.match(payload.nonce,/^[0-9a-f]{32}$/);
    const g=fakePage('w',{hash:offer.hash});assert.equal(g.loc.hash,'');
    assert.equal(g.$('mode').value,'online');assert.equal(g.$('invite-received').hidden,false);
    assert.equal(g.$('game-panel').hidden,true);assert.equal(g.$('rtc-out').value,'');
    const wrong={v:2,type:'answer',sdp:'v=0\n999999',nonce:'0'.repeat(32)};
    const wrongUrl=new URL('https://nanasakimikan.github.io/chaos-shogi/');wrongUrl.hash='answer='+encodeURIComponent(JSON.stringify(wrong));
    h.$('rtc-in').value=wrongUrl.href;await h.$('accept-answer').onclick();assert.match(h.$('room-status').textContent,/対応する応答ではありません/);
    await g.$('join-link').onclick();const answer=new URL(g.$('room-link').value);
    assert.ok(answer.hash.startsWith('#answer='));assert.equal(JSON.parse(decodeURIComponent(answer.hash.slice(8))).nonce,payload.nonce);
    const receiver=fakePage('b',{hash:answer.hash});await flush();await flush();
    assert.equal(receiver.loc.hash,'');assert.match(receiver.$('room-status').textContent,/元の招待タブへ応答を送りました/);
    assert.equal(h.$('game-panel').hidden,false);assert.equal(g.$('game-panel').hidden,false);assert.equal(h.$('time-control').value,'10s');
    assert.equal(g.$('time-control').value,'10s');
    const duplicate=fakePage('b',{hash:answer.hash,virtualTimers:true});await flush();duplicate.advance(1300);
    assert.match(duplicate.$('room-status').textContent,/元の招待タブを開き/);assert.equal(duplicate.$('game-panel').hidden,true);
    const unavailable=fakePage('b',{hash:answer.hash,broadcast:false,virtualTimers:true});unavailable.advance(1300);
    assert.match(unavailable.$('room-status').textContent,/応答リンクを貼り付け/);assert.equal(unavailable.$('copy-received-link').hidden,false);
    const c=fakePage('b');await c.mode('online');await c.$('host-room').onclick();
    const staleOffer=new URL(c.$('room-link').value),staleGuest=fakePage('w',{hash:staleOffer.hash});
    await staleGuest.$('join-link').onclick();const staleAnswer=new URL(staleGuest.$('room-link').value);
    c.$('leave-room').onclick();if(c.$('confirm').open)c.$('confirm').close('yes');await flush();
    assert.equal(c.$('rtc-out-box').hidden,true);await c.$('host-room').onclick();
    const newOffer=new URL(c.$('room-link').value);
    assert.notEqual(staleOffer.hash,newOffer.hash);
    c.$('rtc-in').value=staleAnswer.href;await c.$('accept-answer').onclick();
    assert.match(c.$('room-status').textContent,/対応する応答ではありません/);
    const staleReceiver=fakePage('b',{hash:staleAnswer.hash,virtualTimers:true});await flush();staleReceiver.advance(1300);
    assert.match(staleReceiver.$('room-status').textContent,/元の招待タブを開き/);assert.equal(c.$('game-panel').hidden,true);
    const malformed=fakePage('b',{hash:'#invite=%ZZ'});assert.equal(malformed.loc.hash,'');assert.match(malformed.$('room-status').textContent,/正しくありません/);
    bad.$('mode').value='online';bad.$('mode').onchange();bad.$('rtc-in').value=JSON.stringify({v:2,type:'offer',sdp:'v=0\n1'});
    await bad.$('join-room').onclick();assert.equal(bad.$('rtc-out-box').hidden,true);assert.ok(bad.$('rtc-out').value);
  }
  // Diagnostic collection reads only allow-listed facts, not private SDP/IP/nonce.
  {
    const hostCandidate='a=candidate:1 1 udp 100 private-host-123.local 9999 typ host generation 0';
    const srflx='a=candidate:2 1 udp 99 203.0.113.23 9998 typ srflx raddr 192.168.13.81 rport 9999';
    const h=fakePage('b',{virtualTimers:true,rtcOptions:{candidates:hostCandidate,failConnect:true}});
    await h.mode('online');await h.$('host-room').onclick();
    assert.match(h.$('rtc-diag-text').value,/送信リンク候補: host=1 srflx=0/);
    assert.match(h.$('rtc-diag-text').value,/mDNS host候補: 1/);
    assert.match(h.$('rtc-diag-hint').textContent,/応答がまだ適用/);
    const offer=new URL(h.$('room-link').value),g=fakePage('w',{hash:offer.hash,rtcOptions:{candidates:hostCandidate+'\n'+srflx}});
    await g.$('join-link').onclick();
    const answer=new URL(g.$('room-link').value);
    h.$('rtc-in').value=answer.href;await h.$('accept-answer').onclick();
    assert.match(h.$('rtc-diag-text').value,/経路: manual/);assert.match(h.$('rtc-diag-text').value,/ICE connection: checking/);
    assert.match(h.$('rtc-diag-text').value,/相手の適用済み候補: host=1 srflx=1/);
    const pc=h.getRTC();pc.onicecandidateerror({errorCode:701,url:'stun:stun.private.example',errorText:'secret 192.168.13.81'});
    pc.iceConnectionState='failed';pc.connectionState='failed';pc.oniceconnectionstatechange();
    assert.equal(h.$('rtc-diag').open,true);assert.equal(h.$('rtc-out-box').hidden,true);
    const d=h.$('rtc-diag-text').value;
    assert.match(d,/失敗: ice_failed/);assert.match(d,/ICE connection: failed/);
    assert.match(d,/Peer connection: failed/);assert.match(d,/701=1/);
    assert.match(d,/DataChannel: connecting/);assert.match(d,/招待者の応答適用: yes/);
    assert.doesNotMatch(d,/192\.168|203\.0\.113|private-host|stun\.|candidate:1|#invite=|#answer=|[a-f0-9]{32}/);
    await h.$('rtc-diag-copy').onclick();assert.equal(h.getClipboard(),d);
    pc.onconnectionstatechange();assert.equal(h.$('rtc-diag-text').value,d);
    // Candidate-less gathering warns visibly without claiming confirmed root cause.
    const z=fakePage('b',{rtcOptions:{candidates:''}});await z.mode('online');await z.$('host-room').onclick();assert.match(z.$('room-status').textContent,/接続候補が0件/);assert.equal(z.$('rtc-out-box').hidden,true);
    assert.match(z.$('rtc-diag-hint').textContent,/候補が0件/);assert.match(z.$('rtc-diag-text').value,/失敗: no_local_candidates/);
    // Nontrickle: zero candidates wait a further 13 seconds after 12-second
    // deadline, then stop without creating a dead link. Existing LAN host
    // candidates are sufficient even if STUN gathering has not completed.
    const late=fakePage('b',{virtualTimers:true,rtcOptions:{candidates:'',gathering:true}});await late.mode('online');const latePromise=late.$('host-room').onclick();await flush();
    late.advance(12000);await flush();assert.equal(late.$('rtc-out-box').hidden,true);assert.doesNotMatch(late.$('room-status').textContent,/接続候補が0件/);
    late.advance(13000);await latePromise;assert.match(late.$('rtc-status')?.textContent||late.$('room-status').textContent,/接続候補が0件/);assert.match(late.$('rtc-diag-text').value,/timeout: yes/);
    const partial=fakePage('b',{virtualTimers:true,rtcOptions:{candidates:hostCandidate,gathering:true}});await partial.mode('online');const partialPromise=partial.$('host-room').onclick();await flush();partial.advance(1800);await partialPromise;
    assert.equal(partial.$('rtc-out-box').hidden,false);assert.match(partial.$('rtc-diag-text').value,/送信リンク候補: host=1/);assert.match(partial.$('rtc-diag-text').value,/policy: early_host/);
    const t=fakePage('b',{virtualTimers:true,rtcOptions:{candidates:hostCandidate,failConnect:true}});await t.mode('online');await t.$('host-room').onclick();
    const tGuest=fakePage('w',{hash:new URL(t.$('room-link').value).hash,rtcOptions:{candidates:srflx}});
    await tGuest.$('join-link').onclick();const relay=fakePage('b',{hash:new URL(tGuest.$('room-link').value).hash,virtualTimers:true});await flush();await flush();
    assert.match(t.$('rtc-diag-text').value,/経路: broadcast/);assert.match(relay.$('rtc-diag-text').value,/relay_ack/);
    t.advance(25100);assert.match(t.$('rtc-diag-text').value,/失敗: answer_connection_timeout/);
    // Successful selected candidate pair is reduced to type/protocol only.
    const p=fakePage('b',{rtcOptions:{candidates:hostCandidate}});await p.mode('online');await p.$('host-room').onclick();
    const q=fakePage('w',{hash:new URL(p.$('room-link').value).hash,rtcOptions:{candidates:srflx}});await q.$('join-link').onclick();p.$('rtc-in').value=q.$('room-link').value;await p.$('accept-answer').onclick();await flush();
    assert.match(p.$('game-diag-text').value,/選択ペア: host \/ srflx \/ udp/);assert.match(p.$('game-diag-text').value,/DataChannel: open/);
  }
  // Real user diagnostic had ICE checking from 63ms, answer availability
  // 12s later, peer failure at 15.2s. Early SDP snapshot and guest grace.
  {
    const hc='a=candidate:1 1 udp 100 host.local 9000 typ host',sc='a=candidate:2 1 udp 99 203.0.113.5 9001 typ srflx';
    const h=fakePage('b',{virtualTimers:true,rtcOptions:{candidates:hc+'\n'+sc,gathering:true}});
    await h.mode('online');const hp=h.$('host-room').onclick();await flush();h.advance(299);assert.equal(h.$('rtc-out-box').hidden,true);h.advance(1);await hp;
    assert.equal(h.$('rtc-out-box').hidden,false);assert.match(h.$('rtc-diag-text').value,/policy: early_srflx/);
    const offer=new URL(h.$('room-link').value),g=fakePage('w',{virtualTimers:true,hash:offer.hash,rtcOptions:{candidates:hc+'\n'+sc,gathering:true}});
    const gp=g.$('join-link').onclick();await flush();g.advance(300);await gp;
    assert.equal(g.$('rtc-out-box').hidden,false);assert.match(g.$('rtc-diag-text').value,/answer_sent_ready@300/);
    const frozen=g.$('room-link').value,pc=g.getRTC();pc.localDescription.sdp+='\na=candidate:3 1 udp 98 203.0.113.8 9002 typ srflx';pc.onicecandidate();
    assert.equal(g.$('room-link').value,frozen);assert.match(g.$('rtc-diag-text').value,/送信リンク候補: host=1 srflx=1/);
    pc.iceConnectionState='disconnected';pc.connectionState='failed';pc.onconnectionstatechange();
    assert.equal(g.$('rtc-out-box').hidden,false);assert.match(g.$('rtc-diag-text').value,/早期障害: peer_failed/);
    assert.match(g.$('rtc-diag-text').value,/失敗: なし/);g.advance(3000);assert.equal(g.$('room-link').value,frozen);
    // Applying the original frozen answer can recover in a browser that
    // reports a later open event; this is a transport-model test, not proof.
    h.$('rtc-in').value=frozen;await h.$('accept-answer').onclick();await flush();
    assert.equal(g.$('game-panel').hidden,false);assert.match(g.$('game-diag-text').value,/DataChannel: open/);
    g.advance(76000);assert.equal(g.$('game-panel').hidden,false);assert.doesNotMatch(g.$('game-diag-text').value,/guest_answer_grace_timeout/);
    const exp=fakePage('w',{virtualTimers:true,hash:offer.hash,rtcOptions:{candidates:hc,gathering:true}});
    const ep=exp.$('join-link').onclick();await flush();exp.advance(1800);await ep;
    assert.equal(exp.$('rtc-out-box').hidden,false);assert.match(exp.$('rtc-diag-text').value,/answer_sent_ready@1800/);
    const xp=exp.getRTC();xp.iceConnectionState='failed';xp.connectionState='failed';xp.oniceconnectionstatechange();xp.onconnectionstatechange();
    exp.advance(74999);assert.equal(exp.$('rtc-out-box').hidden,false);exp.advance(1);assert.equal(exp.$('rtc-out-box').hidden,true);
    assert.match(exp.$('rtc-diag-text').value,/失敗: guest_answer_grace_timeout/);
    const cancel=fakePage('w',{virtualTimers:true,hash:offer.hash});await cancel.$('join-link').onclick();
    cancel.$('leave-room').onclick();if(cancel.$('confirm').open)cancel.$('confirm').close('yes');cancel.advance(76000);
    assert.match(cancel.$('rtc-diag-text').value,/失敗: cancel/);assert.equal(cancel.$('rtc-out-box').hidden,true);
  }
  // One-share invite: host gets a capability ID from the broker, guest
  // opens the fragment and auto-connects. Existing game protocol is reused.
  {
    const h=fakePage('b',{virtualTimers:true});await h.mode('online');h.selectTime('10s');
    h.$('cloud-host-room').onclick();await flush();
    const url=new URL(h.$('room-link').value);assert.match(url.hash,/^#room=chaos-[a-f0-9]{32}$/);
    assert.equal(url.search,'');assert.equal(h.$('rtc-out').value,'');assert.doesNotMatch(url.href,/sdp|invite=|answer=/);
    assert.equal(h.$('game-panel').hidden,true);assert.match(h.$('room-status').textContent,/応答リンクは不要/);
    const g=fakePage('w',{hash:url.hash,virtualTimers:true});await flush();await flush();
    assert.equal(g.loc.hash,'');assert.equal(h.$('game-panel').hidden,false);assert.equal(g.$('game-panel').hidden,false);
    assert.equal(g.$('time-control').value,'10s');assert.equal(h.$('time-control').value,'10s');
    assert.equal(h.state().seed,g.state().seed);assert.deepEqual(h.state().board,g.state().board);
    let p=E.parse(catalog.records.find(x=>x.seed===Number(h.state().seed)).sfen);
    for(let i=0;i<6;i++){const m=pick(p);(p.t===1?h:g).move(m);p=E.apply(p,m);await flush();assert.deepEqual(h.state().board,g.state().board);assert.equal(h.state().log.length,i+1);}
    assert.match(h.$('game-diag-text').value,/経路: peer_cloud/);assert.match(h.$('game-diag-text').value,/DataChannel: open/);
    assert.doesNotMatch(h.$('game-diag-text').value,/chaos-[a-f0-9]{32}|#room=|203\.0\.113/);
    // Extra connections cannot replace the current guest.
    const impostor=fakePage('w',{hash:url.hash,virtualTimers:true});await flush();assert.equal(impostor.$('game-panel').hidden,true);
    assert.equal(h.state().log.length,6);
    // Broker disconnect/error after P2P open does not interrupt play.
    h.getPeer().emit('disconnected');assert.equal(h.$('game-panel').hidden,false);
    g.$('resign').onclick();if(g.$('confirm').open)g.$('confirm').close('yes');await flush();assert.match(h.$('result').textContent,/投了/);
    h.$('swap').onclick();if(h.$('confirm').open)h.$('confirm').close('yes');await flush();assert.equal(h.state().log.length,0);assert.deepEqual(h.state().board,g.state().board);
    h.advance(11000);await flush();assert.match(g.$('result').textContent,/時間切れ/);
    h.$('settings').onclick();if(h.$('confirm').open)h.$('confirm').close('yes');await flush();assert.ok(h.getPeer().destroyed);
    const stale=fakePage('w',{hash:url.hash,virtualTimers:true});await flush();assert.match(stale.$('rtc-diag-text').value,/失敗: broker_peer-unavailable/);
    assert.equal(stale.$('game-panel').hidden,true);
    const unsupported=fakePage('b',{cloud:false});await unsupported.mode('online');unsupported.$('cloud-host-room').onclick();
    assert.match(unsupported.$('room-status').textContent,/手動接続/);assert.equal(unsupported.$('host-room').disabled,false);
    const malformed=fakePage('w',{hash:'#room=abc!'});assert.equal(malformed.getPeer(),null);assert.equal(malformed.loc.hash,'');
    const expires=fakePage('b',{virtualTimers:true});await expires.mode('online');expires.$('cloud-host-room').onclick();await flush();expires.advance(600001);
    assert.match(expires.$('rtc-diag-text').value,/broker_invite_expired/);assert.equal(expires.$('rtc-out-box').hidden,true);assert.ok(expires.getPeer().destroyed);
  }
  console.log('PASS: one-link cloud model, auto guest join, six synchronized legal plies, host clock/time, resignation/rematch/timeout, duplicate/stale invitations, broker loss/fallback, malformed/expiry and no private ID diagnostics.');
  console.log('PASS: early frozen non-trickle SDP at 300ms (srflx) / 1800ms (host-only), 75s guest grace, simulated recovery, timeout and cancellation.');
  console.log('PASS: sanitized RTC diagnostics: zero/host/mDNS/srflx candidates, manual and BC answer routes, ICE failure vs timeout, selected pair, retained snapshot after close, copy excludes private raw information.');
  console.log('PASS: explicit invite-link acceptance, secure nonce, hash cleanup, cross-tab answer, wrong nonce rejection, duplicate/no-tab fallback, malformed fragment, legacy raw v2.');
  console.log('PASS: local 4 plies; online offer/answer, 6 synchronized plies, clock and turn ownership, resignation/rematch/timeout; malformed message interrupts without move; no AI workers.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
