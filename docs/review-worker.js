'use strict';
// Post-game-only evaluator. Keep its state/window separate from the opponent
// worker, and stream each completed evaluation so the graph becomes clickable.
importScripts('./engine.js?v=32','./sekirei-adapter.js?v=32');
const E=Chaos,U=ChaosSekireiAdapter;
const TYPE='r9-long',TIME_MS=350,NODES=120000,MATE=900000;
let job=null,pendingBranch=null,busy=false;
function pathOf(initial,usiMoves){
  let s=E.parse(initial);const pos=[s],history=[{key:E.key(s),mover:0,check:false}];
  for(const tok of usiMoves){
    const m=E.legal(s).find(q=>U.usi(q)===tok);
    if(!m)throw Error('illegal history move');
    const mover=s.t;s=E.apply(s,m);pos.push(s);history.push({key:E.key(s),mover,check:E.check(s)});
  }
  return {pos,history};
}
function evaluate(M,initial,usiMoves,pos,history,reset){
  const legal=E.legal(pos),terminal=E.adjudicate(history,pos,legal);
  if(terminal)return terminal.winner*MATE;
  const result=M.chaosComputerMove(initial,usiMoves.join(' '),64,NODES,TIME_MS,reset);
  try{
    if(result.usedFallback||result.depth<1||!Number.isFinite(result.score)||!legal.some(m=>U.usi(m)===result.bestMove))throw Error('evaluation unavailable');
    return result.score*pos.t; // Sekirei score is from the side to move.
  }finally{result.free?.();}
}
const yieldEvents=()=>new Promise(resolve=>setTimeout(resolve,0));
async function pump(){
  if(busy||!job)return;busy=true;const q=job;
  try{
    if(!q.M){
      q.M=await U.prepare(TYPE);
      if(q!==job)return;
      postMessage({kind:'ready',token:q.token});
    }
    while(q===job&&(q.index<q.path.pos.length||pendingBranch)){
      if(pendingBranch){
        const b=pendingBranch;pendingBranch=null;
        let score=null,error=null;
        try{const p=pathOf(q.initial,b.usiMoves);score=evaluate(q.M,q.initial,b.usiMoves,p.pos.at(-1),p.history,false);}
        catch(e){error=String(e);}
        postMessage({kind:'branch',token:q.token,serial:b.serial,score,error});
      }else{
        const i=q.index++;let score=null,error=null;
        try{score=evaluate(q.M,q.initial,q.usiMoves.slice(0,i),q.path.pos[i],q.path.history.slice(0,i+1),i===0);}
        catch(e){error=String(e);}
        postMessage({kind:'point',token:q.token,index:i,score,error});
      }
      await yieldEvents();
    }
  }catch(e){if(q===job){postMessage({kind:'fatal',token:q.token,error:String(e)});job=null;pendingBranch=null;}}
  finally{busy=false;if(job&&(job.index<job.path.pos.length||pendingBranch))pump();}
}
onmessage=({data:x})=>{
  if(x?.kind==='main'&&typeof x.token==='string'&&typeof x.initial==='string'&&Array.isArray(x.usiMoves)){
    try{job={token:x.token,initial:x.initial,usiMoves:x.usiMoves,path:pathOf(x.initial,x.usiMoves),index:0,M:null};pendingBranch=null;pump();}
    catch(e){postMessage({kind:'fatal',token:x.token,error:String(e)});}
  }else if(x?.kind==='branch'&&job?.token===x.token&&Number.isInteger(x.serial)&&Array.isArray(x.usiMoves)){
    pendingBranch=x;pump(); // coalesce rapid review navigation
  }
};
