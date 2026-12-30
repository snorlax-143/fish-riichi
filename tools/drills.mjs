// Synthetic, isolated positions. Only the view (never the rubric) is sent
// to a player. They are teaching examples, not transcripts of real games.
import {randomUUID} from 'node:crypto';
import M from '@kobalab/majiang-core';
import {ownHand,doraOf} from '../server/hand.mjs';

function position(shape,{melds=[],size=2,rivers={},indicators=['z4'],last=null,win=false}={}){
  const wind=1;
  const players=Array.from({length:size},(_,w)=>{
    const discards=rivers[w]??(w===wind?['m9','p9']:[]);
    return {wind:w,seat:w,score:25000,riichi:discards.some(d=>d.includes('*')),
      melds:w===wind?melds:[],discards};
  });
  const tiles=[...shape.matchAll(/([mpsz])([0-9]+)/g)].flatMap(([,s,v])=>Array.from(v,n=>s+n));
  const actions=[];
  const b={serial:10,wind,round:0,hand:0,honba:0,sticks:0,remaining:32,players,tiles,indicators,
    activeWind:last?0:wind,draw:last?null:tiles.at(-1),events:[],
    turn:{id:randomUUID(),options:actions}};
  const hand=ownHand(b);
  if(tiles.length+3*melds.length!==(last?13:14))throw Error('invalid practice hand');
  const add=(kind,detail={})=>actions.push({kind,id:String(actions.length+1),...detail});
  if(last){
    b.events.push({kind:'discard',wind:0,tile:last});
    if(players[0].discards.at(-1)!==last)throw Error('missing last discard');
    if(win)add('ron');
    for(const m of hand.get_peng_mianzi(last+'-'))add('pon',{meld:m});
    for(const m of hand.get_chi_mianzi(last+'-'))add('chi',{meld:m});
    add('pass');
  }else{
    for(const d of hand.get_dapai()){
      const p={tile:d.slice(0,2),drawn:d.endsWith('_')};
      add('discard',p);
      if(M.Game.allow_lizhi(M.rule(),hand,d,b.remaining,25000))add('riichi',p);
    }
    if(win)add('tsumo');
  }
  return {me:{fish:true,seat:1},phase:'playing',size,format:'east',board:b};
}

// A second set permutes suits, non-value winds, dragons, action IDs and
// case order. Preserve the dora itself by finding a new predecessor.
function variant([name,s,check]){
  const b=s.board;
  const map=t=>t[0]==='z'?'z'+'01243756'[t[1]]+t.slice(2):({m:'p',p:'s',s:'m'})[t[0]]+t.slice(1);
  b.tiles=b.tiles.map(map);
  if(b.draw)b.draw=map(b.draw);
  for(const p of b.players){
    p.discards=p.discards.map(map);
    p.melds=p.melds.map(map);
  }
  for(const e of b.events)e.tile=map(e.tile);
  b.indicators=b.indicators.map(t=>{
    const goal=map(doraOf(t));
    return Array.from({length:goal[0]==='z'?7:9},(_,i)=>goal[0]+(i+1)).find(v=>doraOf(v)===goal);
  });
  const old=b.turn.options.slice().reverse();
  b.turn.options=old.map((o,i)=>({...o,id:String(i+1),...(o.tile&&{tile:map(o.tile)}),...(o.meld&&{meld:map(o.meld)})}));
  return [name,s,o=>check(old[Number(o.id)-1])];
}

export function practice(alternate=false){
  const cases=[
    ['kuikae-risk',position('s456p7',{melds:['m123-','p3-45','z555-'],
      last:'s6',rivers:{0:['z1*','s6']}}),o=>o.kind==='pass'],
    ['safe-tenpai',position('m123456p456s23z22s5',{rivers:{0:['m1*','s5']}}),
      o=>o.tile==='s5'],
    ['no-yaku-call',position('m234p123s34z22p78z3',{last:'s5',rivers:{0:['s5']}}),
      o=>o.kind==='pass'],
    ['take-tsumo',position('m123p123s123z55s67s5',{win:true,size:4}),o=>o.kind==='tsumo'],
    ['two-step-shape',position('m123456p23s34z33p5s7',{size:4}),o=>['p5','s7'].includes(o.tile)],
    ['double-threat',position('m12p579s238z147z6z3z3',{size:4,rivers:{0:['z1','m4*'],2:['z1','s9*']}}),
      o=>o.tile==='z1'],
    ['take-ron',position('m123p123s123z55s67',{win:true,last:'s5',rivers:{0:['s5']}}),o=>o.kind==='ron'],
    ['chiitoi-dora',position('m1122p3344s5566z7z4',{indicators:['z3'],rivers:{0:['z7','z7','z7']}}),
      o=>o.tile==='z7'],
    ['riichi-to-ron',position('m123456p123s34z22z4'),o=>o.kind==='riichi' && o.tile==='z4'],
    ['open-yakuhai',position('p456m123s34z11z4',{melds:['z555-']}),o=>o.tile==='z4'],
  ];
  return alternate?[8,4,0,6,7,1,9,5,3,2].map(i=>variant(cases[i])):cases;
}
