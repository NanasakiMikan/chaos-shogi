'use strict';
importScripts('./engine.js?v=33','./profiles.js?v=33','./ladder-policy.js?v=33');
let hasAdapter=false, searched=false;
const profileFor=l=>globalThis.ChaosProfiles?.[l]||{kind:'M',timeMs:1500};
const variant=level=>profileFor(level).variant||null;
onmessage=async({data:q})=>{
 const {s,level,randomSeed,history,initial,usiMoves,requestId,budgetMs,kind}=q,h=history||[],type=variant(level);
 if(type){try{if(!hasAdapter){importScripts('./sekirei-adapter.js?v=33');hasAdapter=true;}
   if(kind==='prepare'){await ChaosSekireiAdapter.prepare(type);postMessage({ready:true,requestId});return;}
   const result=await ChaosSekireiAdapter.move(Chaos,s,{type,initial,usiMoves,timeMs:Math.max(1,Math.min(profileFor(level).timeMs,budgetMs||profileFor(level).timeMs)),nodeLimit:profileFor(level).nodeLimit||20000000,softMs:profileFor(level).softMs,reset:!searched,fixedTime:profileFor(level).fixedTime===true});searched=true;postMessage({...result,requestId});
  }catch(e){postMessage({error:String(e),requestId});}return;}
 // Keep old moderate exactly 1500ms when the player's clock allows it.
 if(profileFor(level).kind==='M')postMessage(Chaos.strongSearch(s,{timeMs:Math.max(1,Math.min(profileFor(level).timeMs,budgetMs||profileFor(level).timeMs)),history:h}).move);
 else postMessage(ChaosLadderPolicy.choose(Chaos,s,profileFor(level),Chaos.rng(randomSeed),h).move);
};
