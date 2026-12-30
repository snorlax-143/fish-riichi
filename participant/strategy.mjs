// Runs only with the external DSH participant. The model makes every
// decision. All calculations use the same public information as its seat.
import M from '@kobalab/majiang-core';
import {normal, ownHand, visibility, waiting, meldTiles, doraOf, score} from '../server/hand.mjs';

const winds='东南西北';
const unique=xs=>[...new Set(xs)];
const sum=(xs,f)=>xs.reduce((n,x)=>n+f(x),0);
const honors=t=>t[0]==='z';
const outside=t=>honors(t)||/[19]/.test(t[1]);
const aka=t=>t[1]==='0';
const rank=t=>+normal(t)[1];
const count=(ts,t)=>ts.filter(x=>normal(x)===t).length;
function removeOne(ts,t) {
  const out=ts.slice(),i=out.indexOf(t);
  if(i<0)throw Error('missing private tile');
  out.splice(i,1);
  return out;
}

// Defense is per opponent. Suji only discounts a two-sided wait. Neither
// a wall nor a nearly exhausted honor guarantees safety against a pair wait.
export function threats(b){
  const list=[];
  for(const p of b.players){
    if(p.wind===b.wind)continue;
    const open=p.melds.filter(m=>/[+=-]/.test(m));
    const value=['z5','z6','z7','z'+(1+p.wind),'z'+(1+b.round)];
    const yakuhai=open.some(m=>value.includes(m.slice(0,2)));
    const suit=unique(open.map(m=>m[0]).filter(c=>c!=='z'));
    const flush=open.length>=2 && suit.length===1 && p.discards.length>=5
      && p.discards.filter(d=>d[0]===suit[0]).length<=1;
    const dora=b.indicators.map(doraOf);
    const bonus=sum(open.flatMap(meldTiles),t=>Number(aka(t))+count(dora,normal(t)));
    if(!p.riichi && open.length<3 && !flush && !(yakuhai && (bonus>=2||open.length>=2)))continue;
    const safe=new Set(p.discards.map(normal));
    if(p.riichi){
      let declared=false;
      for(const e of b.events??[]){
        if(e.kind!=='discard')continue;
        // A passed discard cannot be won again by a riichi player. Do
        // not rely on an unconfirmed pass in the active reaction window.
        if(declared && !(e===b.events.at(-1) && b.turn?.options.some(o=>o.kind==='pass')))
          safe.add(normal(e.tile));
        if(e.wind===p.wind && e.tile.includes('*'))declared=true;
      }
    }
    list.push({wind:p.wind,riichi:p.riichi,safe,flush:flush?suit[0]:null,bonus,yakuhai});
  }
  return list;
}

export function assessDanger(tile,target,visible,bonus=0){
  const t=normal(tile), n=rank(t), suit=t[0];
  if(target.safe.has(t))return {level:0,why:'现物'};
  let level,why;
  if(honors(t)){
    // left includes only unseen copies. Even a fourth copy can deal into kokushi.
    const left=visible.left(t);
    level=left<=1?1:left===2?2:3;
    why=left<=1?'字牌已见三枚以上':'字牌未见'+left;
  }else{
    const sides=[n-3,n+3].filter(i=>i>0&&i<10);
    const suji=sides.filter(i=>target.safe.has(suit+i)).length;
    const edge=n===1||n===9;
    const fullWall=(n<=3||n>=7) && [1,2].some(k=>visible.left(suit+(n+(n<=3?k:-k)))===0);
    if(suji===sides.length||fullWall){
      level=edge?1:2;
      why=fullWall?'外侧壁':'筋牌';
    }else{
      level=edge?3:suji?3:4;
      why=suji?'半筋':edge?'无筋幺九':'无筋';
    }
  }
  if(target.flush===suit||target.flush && honors(t)){level++;why+='染色警戒'}
  if(bonus){level++;why+='宝牌'}
  return {level,why};
}

function distance(b,seatCount,format) {
  const self=b.players[b.wind];
  const sorted=b.players.slice().sort((a,c)=>c.score-a.score);
  const place=1+sorted.filter(p=>p.score>self.score).length;
  const next=sorted.filter(p=>p.score>self.score).at(-1);
  const below=sorted.find(p=>p!==self&&p.score<=self.score);
  const round=format==='south'?1:0;
  const late=b.round>round||b.round===round && b.hand===seatCount-1;
  const needs=next?next.score-self.score:0;
  return {place,late,needs,lead:below?self.score-below.score:null,tied:sorted.every(p=>p.score===self.score)};
}

// These are routes to investigate, not promises of a yaku. For a completed
// shape, exact ron and tsumo tests below replace the route heuristics.
function routes(b,tiles,melds){
  const groups=melds.map(meldTiles),all=tiles.concat(...groups).map(normal);
  const locked=groups.flat().map(normal);
  const values=unique(['z5','z6','z7','z'+(1+b.wind),'z'+(1+b.round)]);
  const notes=[];
  for(const t of values){
    const n=count(all,t);
    if(n>=3)notes.push('役牌'+t+(count(locked,t)>=3?'已固定':'成刻'));
    else if(n===2)notes.push(t+'对子待成刻');
  }
  if(!locked.some(outside)&&all.filter(outside).length<=2)notes.push('断幺候选');
  for(const s of 'mps'){
    if(all.filter(t=>t[0]===s).length>=7 && !locked.some(t=>!honors(t)&&t[0]!==s)
      && all.filter(t=>!honors(t)&&t[0]!==s).length<=2)notes.push(s+'染手候选');
  }
  const sets=groups.filter(g=>unique(g.map(normal)).length===1);
  if(sets.length===groups.length && unique(all.filter(t=>count(all,t)>=2)).length>=4)notes.push('对对候选');
  const runs=groups.filter(g=>unique(g.map(normal)).length===3);
  if(runs.length>=2){
    const starts=runs.map(g=>Math.min(...g.map(rank)));
    if(unique(runs.map(g=>g[0][0])).length===1 && unique(starts).length>=2 && starts.every(n=>[1,4,7].includes(n)))notes.push('一气候选');
    if(unique(starts).length===1&&unique(runs.map(g=>g[0][0])).length>=2)notes.push('三色同顺候选');
  }
  return notes;
}

function summarizeWaits(b,hand,visible,discard,special){
  const {waits,furiten}=waiting(b,hand,visible,discard,special);
  const live=waits.filter(x=>x.left>0);
  const wins=live.filter(x=>x.ron&&!furiten);
  const draws=live.filter(x=>x.tsumo);
  return {furiten,ron:sum(wins,x=>x.left),tsumo:sum(draws,x=>x.left),
    waits:live.map(x=>({tile:x.tile,left:x.left,ron:x.ron?.value??0,tsumo:x.tsumo?.value??0})),
    ronValue:wins.length?Math.min(...wins.map(x=>x.ron.value)):0,
    tsumoValue:draws.length?Math.min(...draws.map(x=>x.tsumo.value)):0};
}

function evaluate(ctx,hand,discard,canRiichi=false){
  const {b,visible,dora,against}=ctx;
  const shanten=M.Util.xiangting(hand);
  const effective=(M.Util.tingpai(hand)??[]).filter(t=>visible.left(t)>0);
  const unseen=sum(effective,t=>visible.left(t));
  const loss=discard?Number(aka(discard))+count(dora,normal(discard)):0;
  const risk=discard?against.map(p=>assessDanger(discard,p,visible,loss)):[];
  const detail={shanten,effective,unseen,loss,risk};
  if(shanten===0){
    const first=b.players[b.wind].discards.length===0 && b.players.every(p=>!p.melds.length);
    detail.win=summarizeWaits(b,hand,visible,discard);
    if(canRiichi)detail.riichi=summarizeWaits(b,hand,visible,discard,{lizhi:first?2:1});
  }
  return detail;
}
function compare(a,b){
  return a.shanten-b.shanten || (b.win?.ron??0)-(a.win?.ron??0) ||
    b.unseen-a.unseen || a.loss-b.loss || sum(a.risk,k=>k.level)-sum(b.risk,k=>k.level);
}
function safety(a,b){
  return sum(a.risk,k=>k.level)-sum(b.risk,k=>k.level)||compare(a,b);
}

// One more draw for the closest alternatives. For each improving tile,
// search all legal discards for at least one live, non-furiten ron and
// for a broad tsumo wait. Weight draws by unseen copies, never wall order.
// The same draw counts once per column, even if several discards work.
function nextDraws({b,visible},hand,row){
  if(row?.shanten!==1)return;
  const river=new Set(b.players[b.wind].discards.map(normal));
  if(row.tile)river.add(normal(row.tile));
  let live=0,ron=0,broad=0;
  for(const t of row.effective){
    const available=visible.left(t);
    const draw=visible.exactLeft(t)?t:t[0]+'0';
    const fourteen=hand.clone().zimo(draw);
    let canRon=false,bestDraw=0;
    for(const cut of unique(fourteen.get_dapai(false).map(x=>x.slice(0,2)))){
      const after=fourteen.clone().dapai(cut);
      if(M.Util.xiangting(after)!==0)continue;
      const waits=M.Util.tingpai(after);
      const furiten=waits.some(w=>river.has(w)||normal(cut)===w);
      let winning=0;
      for(const w of waits){
        const n=visible.left(w)-Number(w===t);
        if(n<=0)continue;
        // Dora cannot change yaku eligibility, and a winning ron also
        // qualifies on a self-draw. A concealed tsumo always has a yaku.
        const yaku=!!score(b,after,w+'-');
        if(!furiten && yaku)canRon=true;
        if(yaku || after.menqian || score(b,after.clone().zimo(w)))winning+=n;
      }
      bestDraw=Math.max(bestDraw,winning);
      if(canRon && bestDraw>=5)break;
    }
    if(bestDraw)live+=available;
    if(canRon)ron+=available;
    if(bestDraw>=5)broad+=available;
  }
  row.next={live,ron,broad};
}
function candidateList(ctx,hand){
  const {b}=ctx, options=b.turn.options;
  const choices=[];
  const seen=new Set();
  for(const o of options){
    if(o.kind!=='discard'||seen.has(o.tile))continue;
    seen.add(o.tile);
    const riichi=options.find(v=>v.kind==='riichi'&&v.tile===o.tile);
    const after=hand.clone().dapai(o.tile);
    const info=evaluate(ctx,after,o.tile,!!riichi);
    choices.push({tile:o.tile,id:o.id,riichiId:riichi?.id,...info});
  }
  choices.sort(compare);
  if(choices[0]?.shanten===1){
    for(const row of choices.slice(0,4)){
      if(row.shanten!==1)break;
      nextDraws(ctx,hand.clone().dapai(row.tile),row);
    }
  }
  return choices;
}

// A chi or pon is a two-step commitment. Use the engine's actual kuikae
// restriction before comparing tempo, yaku and danger with passing.
function calls(ctx,hand){
  const {b,against}=ctx, options=b.turn.options, result=[];
  for(const o of options){
    if(!['pon','chi','kan','kakan','ankan'].includes(o.kind))continue;
    const self=o.kind==='ankan'||o.kind==='kakan';
    const called=self?hand.clone().gang(o.meld):hand.clone().fulou(o.meld);
    if(o.kind==='chi'||o.kind==='pon'){
      const after=[];
      for(const t of unique(called.get_dapai(true).map(v=>v.slice(0,2)))){
        const next=called.clone().dapai(t);
        after.push({tile:t,...evaluate(ctx,next,t)});
      }
      after.sort(compare);
      const safest=against.length?after.slice().sort(safety)[0]:undefined;
      const best=after[0];
      if(best)nextDraws(ctx,called.clone().dapai(best.tile),best);
      const used=o.meld.match(/\d(?![+=-])/g).map(n=>o.meld[0]+n);
      let left=b.tiles.slice();
      for(const t of used)left=removeOne(left,t);
      const melds=b.players[b.wind].melds.concat(o.meld);
      const paths=best?routes(b,removeOne(left,best.tile),melds):[];
      result.push({kind:o.kind,id:o.id,meld:o.meld,best,safest,paths,
        noSafe:after.length>0&&after.every(a=>a.risk.some(d=>d.level>0))});
    }else{
      result.push({kind:o.kind,id:o.id,meld:o.meld,beforeDraw:evaluate(ctx,called)});
    }
  }
  return result;
}

export function analyze(state) {
  const b=state.board, hand=ownHand(b), self=b.players[b.wind];
  const against=threats(b),dora=b.indicators.map(doraOf);
  const ctx={b,visible:visibility(b),against,dora};
  const info={position:distance(b,b.players.length,state.format),against,dora,
    paths:routes(b,b.tiles,self.melds),closed:hand.menqian,
    win:b.turn.options.find(o=>o.kind==='tsumo'||o.kind==='ron')};
  if(info.win)return info;
  info.choices=candidateList(ctx,hand);
  info.calls=calls(ctx,hand);
  const pass=b.turn.options.find(o=>o.kind==='pass');
  if(pass){
    info.pass={id:pass.id,...evaluate(ctx,hand)};
    nextDraws(ctx,hand,info.pass);
  }
  if(!self.melds.length){
    info.pairs=M.Util.xiangting_qidui(hand);
    info.orphans=M.Util.xiangting_guoshi(hand);
  }
  return info;
}

const points=n=>n?String(n):'无';
function waitText(w) {
  const kinds=unique(w.waits.map(x=>normal(x.tile))).join('/')||'已见尽';
  const dead=unique(w.waits.filter(x=>!x.tsumo).map(x=>normal(x.tile)));
  const self=unique(w.waits.filter(x=>x.tsumo&&!x.ron).map(x=>normal(x.tile)));
  return '听'+kinds+(w.furiten?'振听':'')+' 荣'+w.ron+'枚/'+points(w.ronValue)+' 自'+w.tsumo+'枚/'+points(w.tsumoValue)+
    (dead.length?' 无役'+dead.join('/'):'')+(self.length?' 仅自摸'+self.join('/'):'');
}
function brief(row,full=false){
  let s=row.shanten+'向/'+row.unseen+'枚';
  if(row.loss)s+=' 弃宝'+row.loss;
  if(row.risk.length)s+=' '+row.risk.map(r=>r.why).join('·');
  if(row.win)s+=' '+waitText(row.win);
  if(row.riichi)s+=' 立直id='+row.riichiId+'后荣'+row.riichi.ron+'枚/'+points(row.riichi.ronValue);
  if(row.next)s+=' 次巡'+row.next.live+'/'+row.next.ron+'/'+row.next.broad;
  if(full && !row.win && row.effective.length<=8)s+=' 进'+row.effective.join('/');
  return s;
}

// Explain trade-offs in action IDs. A discard and a declaration of riichi
// can use the very same tile. Neither filtering nor submitting moves is done here.
function checkpoints(a,b){
  const tips=[];
  const best=a.choices[0];
  if(!best)return tips;
  const safe=a.choices.filter(c=>c.risk.length && c.risk.every(r=>!r.level));
  if(safe.length && best.shanten>=2){
    tips.push('远听面对威胁，防守优先。共同现物 '+safe.map(c=>c.tile+' 打出id='+c.id).join('、')+
      '，即使是宝牌也可弃；没被打过的字牌仍有风险。');
  }
  const ready=a.choices.filter(c=>c.win && (c.win.ron || c.win.tsumo));
  if(ready.length){
    const protectedWaits=ready.filter(c=>safe.includes(c));
    if(protectedWaits.length){
      tips.push('共同现物中，'+protectedWaits.map(c=>c.tile+' 打出id='+c.id).join('、')+
        ' 能安全留听，默听也能保留下一巡撤退的自由。切其他现物退听并不会更安全。');
    }
    const dead=a.choices.filter(c=>c.win && !c.unseen);
    if(dead.length)tips.push('打出 '+dead.map(c=>c.tile).join('/')+' 将死听，待牌已见尽，不值得立直。'+
      '仍有和牌机会的留听切法 '+ready.map(c=>c.tile+' 打出id='+c.id+(c.riichiId?' 或立直id='+c.riichiId:'')).join('、')+'。');
    const boost=ready.filter(c=>c.riichi && !c.win.ron && c.riichi.ron>=5);
    if(boost.length && !a.against.length && b.remaining>=8 &&
        !(a.position.late && !a.position.needs && a.position.lead>0)){
      const c=boost.sort((a,b)=>b.riichi.ron-a.riichi.ron)[0];
      tips.push('门清好待但默听无役。打出id='+c.id+' 只能自摸；立直id='+c.riichiId+' 同样切'+c.tile+
        '，能多荣和'+c.riichi.ron+'枚。无威胁、余巡足，优先比较立直收益。');
    }
  }
  return tips;
}

export function explain(state,analysis=analyze(state)){
  const b=state.board;
  const a=analysis,p=a.position;
  if(a.win)return '本巡可'+(a.win.kind==='ron'?'荣和':'自摸')+'，id '+a.win.id+'，优先和牌，goal=win。';
  const lines=[winds[b.round]+'场'+winds[b.wind]+'家'+(p.late?' 末局或延长':'')+
    '，'+(p.tied?'全员同分':(p.needs?'追上一名差'+p.needs:'暂居首位')+(p.lead==null?'':p.lead?'，领先下一家'+p.lead:'，有同分'))+
    '；'+(a.closed?'门清':'副露')+'，宝牌'+a.dora.join('/')+'及赤五，'+(a.paths.join('、')||'留意役种')+
    (a.pairs<=2?'，七对'+a.pairs+'向':'')+(a.orphans<=3?'，国士'+a.orphans+'向':'')];
  if(a.against.length)lines.push('危险依次看'+a.against.map(t=>winds[t.wind]+(t.riichi?'立直':'多副露警戒')+
    (t.flush?'疑似染'+t.flush:'')+(t.bonus?'明宝'+t.bonus:'')).join('、')+'。优先核对现物，非现物不等于必铳。');
  lines.push('枚数是未见上限，含对手手牌与王牌；荣/自为常态有效枚数及最低基础点，不含本场、供托或偶然役。');
  if(a.pass?.next || a.calls.some(c=>c.best?.next) || a.choices.some(c=>c.next))
    lines.push('次巡三数分别为进张后可选有役自摸、无需立直可荣、可听至少五枚自摸的进张枚数，按当前可见牌推演，各列不可相加。');
  if(a.pass)lines.push('过'+a.pass.id+' '+brief(a.pass,true));
  for(const c of a.calls){
    const label=({chi:'吃',pon:'碰',kan:'大明杠',kakan:'加杠',ankan:'暗杠'})[c.kind]+c.id;
    if(c.beforeDraw){
      lines.push(label+' 补牌前'+brief(c.beforeDraw)+'，加宝也利对手；加杠有抢杠风险。');
      continue;
    }
    if(!c.best)continue;
    const line=[label+'后如切'+c.best.tile+' '+brief(c.best,true)];
    if(c.safest && c.safest!==c.best)line.push('较稳切'+c.safest.tile+' '+brief(c.safest));
    if(c.noSafe)line.push('鸣后没有对所有威胁都安全的现物');
    if(!c.best.win)line.push(c.paths.join('、')||'役种尚不明确');
    if(c.best.win && !c.best.win.tsumo && !c.best.win.ron)line.push('形听但常态无可和牌');
    if(a.pass && c.best.shanten>=a.pass.shanten)line.push('鸣牌不降向听');
    lines.push(line.join('，')+'。');
  }
  if(a.choices.length){
    const best=a.choices[0];
    const safe=a.against.length?a.choices.filter(c=>c.risk.every(r=>!r.level)):[];
    if(a.against.length)lines.push(safe.length?'共同现物 '+safe.map(c=>c.tile).join('/')+
      (best.shanten>=2?'，仍远听，重视防守。':'。'):'无共同现物，分别比较威胁。');
    if(best.shanten===0)lines.push('有留听切法，退听前核对安全收益。');
    lines.push('切牌 id/牌  向听/未见进张');
    for(const c of a.choices)lines.push(c.id+'/'+c.tile+' '+brief(c,c===best));
    lines.push(...checkpoints(a,b));
  }
  return lines.join('\n');
}

// Enrichment is local, side-effect free and never makes a legal action
// unavailable. Non-fish agents receive the original MCP protocol unchanged.
export function withCoach(state) {
  const b=state?.board;
  if(!state?.me?.fish || state.phase!=='playing' || !b?.turn || b.outcome)return state;
  try{return {...state,board:{...b,coach:explain(state)}}}
  catch{return state}
}
