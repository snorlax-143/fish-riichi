// Hand math shared by the rule guide and the external participant. Only
// consume one player's view. No wall, future indicators or other hands.
import M from '@kobalab/majiang-core';

export const normal = t => t.slice(0,2).replace('0','5');
export const meldTiles = m => m.match(/\d/g).map(d=>m[0]+d);
export const doraOf = t => M.Shan.zhenbaopai(t);
export const closed = melds => !melds.some(m=>/[+=-]/.test(m));

export function ownHand(b) {
  const me=b.players[b.wind];
  const tiles=b.tiles.join('')+(me.riichi?'*':'');
  return M.Shoupai.fromString([tiles,...me.melds].join(','));
}

// A called tile is still displayed in the river, but is already part of
// the meld. Red fives and ordinary fives share a four-copy limit.
export function visibility(b) {
  const exact=new Map(), seen=new Map();
  function count(t) {
    const base=normal(t);
    exact.set(t,(exact.get(t)??0)+1);
    seen.set(base,(seen.get(base)??0)+1);
  }
  for(const t of [...b.tiles,...b.indicators])count(t);
  for(const p of b.players){
    for(const t of p.discards)if(!/[+=-]$/.test(t))count(t.slice(0,2));
    for(const m of p.melds)for(const t of meldTiles(m))count(t);
  }
  return {
    left:t=>Math.max(0,4-(seen.get(normal(t))??0)),
    exactLeft:t=>Math.max(0,(t[0]==='z'?4:t[1]==='0'?1:t[1]==='5'?3:4)-(exact.get(t)??0)),
  };
}

const rules=M.rule();
export function score(b, hand, claim=null, special={}) {
  const p=M.Util.hule_param({rule:rules,zhuangfeng:b.round,menfeng:b.wind,
    baopai:b.indicators,lizhi:hand.lizhi?1:0,...special});
  const result=M.Util.hule(hand,claim,p);
  if(!result?.hupai || !(result.defen>0))return null;
  return {han:result.fanshu,fu:result.fu,yakuman:result.damanguan,value:result.defen,
    yaku:result.hupai.map(y=>y.name)};
}

// Includes exhausted shape waits for furiten, even when only the other side
// can win. No ippatsu, ura, last-tile or replacement-draw bonus is forecast.
export function waiting(b, hand, visible=visibility(b), discarded=null, special={}) {
  const tiles=M.Util.tingpai(hand)??[];
  const river=new Set(b.players[b.wind].discards.map(normal));
  if(discarded)river.add(normal(discarded));
  const furiten=tiles.some(t=>river.has(t));
  const waits=[];
  for(const t of tiles) {
    const five=t[1]==='5'&&t[0]!=='z';
    const forms=five && visible.exactLeft(t[0]+'0')>0
      ? [...(visible.exactLeft(t)>0?[t]:[]),t[0]+'0'] : [t];
    for(const tile of forms) {
      const ron=score(b,hand,tile+'-',special);
      const tsumo=score(b,hand.clone().zimo(tile),null,special);
      waits.push({tile,left:visible.exactLeft(tile),ron,tsumo});
    }
  }
  return {furiten,waits};
}

export function previewHand(b, action, flags={}) {
  const hand=ownHand(b);
  const result={closed:hand.menqian,dora:b.indicators.map(doraOf)};
  if(b.outcome)return result;
  const win=b.turn?.options.find(o=>o.kind==='tsumo'||o.kind==='ron');
  if(win){
    const ron=win.kind==='ron';
    const event=b.events.at(-1);
    const t=ron ? (event.kind==='discard'?event.tile.slice(0,2):event.meld[0]+event.meld.at(-1)) : b.draw;
    const from=b.players.length===2?'-':'_+=-'[(4+b.activeWind-b.wind)%4];
    const value=score(b,hand,ron?t+from:null,flags.win);
    if(value)result.win={tile:t,kind:win.kind,...value};
    if(!action)return result;
  }
  if(action){
    result.discard=action.tile;
    result.declare=action.kind==='riichi';
    hand.dapai(action.tile+(result.declare?'*':''));
  }else if(b.tiles.length%3!==1){
    result.choose=true;
    return result;
  }
  result.shanten=M.Util.xiangting(hand);
  if(result.shanten===0) {
    const lizhi=result.declare?(flags.first?2:1):flags.lizhi;
    Object.assign(result,waiting(b,hand,visibility(b),result.discard,lizhi?{lizhi}:{}));
    if(!action && flags.passed && !result.furiten)result.passed=true;
  }
  return result;
}
