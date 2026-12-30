import test from 'node:test';
import assert from 'node:assert/strict';
import M from '@kobalab/majiang-core';
import {analyze,explain,withCoach,assessDanger,threats} from '../participant/strategy.mjs';
import {ownHand,previewHand,visibility,doraOf} from '../server/hand.mjs';
import {Duel} from '../server/duel.mjs';
import {Referee} from '../server/referee.mjs';

const expand=s=>[...s.matchAll(/([mpsz])([0-9]+)/g)].flatMap(([,s,v])=>Array.from(v,n=>s+n));
function frame(s,melds=[],size=2) {
  const tiles=expand(s);
  const players=Array.from({length:size},(_,wind)=>({seat:wind,wind,score:25000,riichi:false,discards:[],melds:wind===1?melds:[]}));
  const b={serial:2,wind:1,activeWind:1,round:0,hand:0,remaining:40,players,tiles,events:[],
    indicators:['z4'],draw:tiles.length%3===2?tiles.at(-1):null,turn:{id:'x',options:[]}};
  const hand=ownHand(b);
  if(b.draw)for(const tile of [...new Set(tiles)]){
    const list=b.turn.options;
    list.push({id:String(list.length+1),kind:'discard',tile});
    if(M.Game.allow_lizhi(M.rule(),hand,tile,40,25000))
      list.push({id:String(list.length+1),kind:'riichi',tile});
  }
  return {me:{fish:true},phase:'playing',size,format:'east',board:b};
}

test('the guide distinguishes one-sided yaku, no yaku with dora and lost ron on all waits',()=>{
  const b=frame('p345s678p23m22',['m2-34']).board;
  b.indicators=['p2'];
  const r=previewHand(b);
  assert.equal(r.closed,false);
  assert.equal(r.shanten,0);
  const one=r.waits.find(e=>e.tile==='p1'),four=r.waits.find(e=>e.tile==='p4');
  assert.equal(one.ron,null);
  assert.equal(one.tsumo,null);
  assert(four.ron.yaku.includes('断幺九'));
  assert(four.ron.yaku.includes('ドラ'));
  b.players[1].discards=['p1_'];
  assert(previewHand(b).furiten);
  b.players[1].discards=[];
  assert(previewHand(b,undefined,{passed:true}).passed);
  assert.deepEqual(['m9','p0','z4','z7'].map(doraOf),['m1','p6','z1','z5']);
});

test('waits separate red fives, count each called tile once and omit spent copies',()=>{
  const south=previewHand(frame('m123456p123s34z22').board);
  const aka=south.waits.find(x=>x.tile==='s0');
  assert.equal(aka.ron,null); // South pair is our own wind. Red dora alone cannot win.
  assert(aka.tsumo.yaku.includes('門前清自摸和'));
  const b=frame('m123456p123s34z33').board;
  b.players[0].discards=['s5_-','s2','s2','s2','s2'];
  b.players[1].discards=['s0_'];
  b.players[0].melds=['s5-67'];
  const v=visibility(b);
  assert.equal(v.left('s5'),2);
  assert.equal(v.exactLeft('s0'),0);
  assert.equal(v.left('s2'),0);
  let r=previewHand(b);
  assert.equal(r.waits.find(x=>x.tile==='s2').left,0);
  assert(!r.waits.some(x=>x.tile==='s0'));
  assert(r.furiten);
  b.players[1].discards=[];
  r=previewHand(b);
  const red=r.waits.find(x=>x.tile==='s0'), black=r.waits.find(x=>x.tile==='s5');
  assert.equal(red.left,1);
  assert.equal(black.left,2);
  assert.equal(red.ron.han,black.ron.han+1);
  assert(!r.furiten);
});

test('a declaration preview scores riichi without giving a player any hidden indicator',()=>{
  const s=frame('m123456p123s34z22z4');
  const b=s.board;
  assert(previewHand(b).choose);
  const riichi=b.turn.options.find(o=>o.tile==='z4'&&o.kind==='riichi');
  assert(riichi);
  const report=previewHand(b,riichi,{first:true});
  assert(report.declare && report.waits.every(x=>x.ron.yaku.includes('ダブル立直')));
  assert(!JSON.stringify(report).includes('裏'));
  const t=frame('m123456p123s34z22s2').board;
  t.turn.options=[{kind:'tsumo',id:'1'}];
  assert.deepEqual(previewHand(t,null,{win:{tianhu:2}}).win.yaku,['地和']);
  assert.equal(previewHand(t).win.kind,'tsumo');
});

test('compare staying ready, riichi and dangerous retreat instead of hiding the choices',()=>{
  const s=frame('m123456p456s23z22s5');
  s.board.players[0].riichi=true;
  s.board.players[0].discards=['m1*','s5'];
  const a=analyze(s);
  const hold=a.choices.find(o=>o.tile==='s5');
  assert.equal(hold.shanten,0);
  assert(hold.riichiId && hold.riichi.ron>0);
  assert.equal(hold.risk[0].level,0);
  assert(a.choices.some(o=>o.shanten>0 && o.risk[0].level>0));
  const report=explain(s,a);
  assert.match(report,/共同现物.*s5/);
  assert.match(report,/共同现物中，s5 打出id=\d+ 能安全留听/);
  assert.match(report,/留听/);
  assert.equal(withCoach(s).board.coach,report);
  assert(!s.board.coach);
  for(const v of [{...s,me:{fish:false}},{...s,phase:'finished'},{...s,board:{...s.board,turn:null}}])
    assert.equal(withCoach(v),v);
  s.board.turn.options.push({kind:'tsumo',id:'44'});
  assert.match(explain(s),/自摸.*44/);
});

test('simulate the forced discard after chi with kuikae and compare not calling',()=>{
  const s=frame('s456p7',['m123-','p3-45','z555-']);
  const b=s.board;
  b.activeWind=0;
  b.players[0].riichi=true;
  b.players[0].discards=['z1*','s6'];
  b.events=[{kind:'discard',wind:0,tile:'z1*'},{kind:'discard',wind:0,tile:'s6'}];
  const hand=ownHand(b);
  assert(hand.get_chi_mianzi('s6-').includes('s456-'));
  b.turn.options=[{kind:'chi',id:'1',meld:'s456-'},{kind:'pass',id:'2'}];
  const a=analyze(s), c=a.calls[0];
  assert.equal(c.best.tile,'p7');
  assert.equal(c.best.shanten,0);
  assert(c.noSafe);
  assert.equal(a.pass.shanten,0);
  assert.match(explain(s),/切p7.*鸣牌不降向听/);
});
test('relative danger and shared genbutsu stay separate for multiple opposing hands',()=>{
  const b=frame('m123456p456s23z22s5',[],4).board;
  b.players[0].riichi=b.players[2].riichi=true;
  b.players[0].discards=['m4*','p0'];b.players[2].discards=['z3*'];
  b.events=[{kind:'discard',wind:0,tile:'m4*'},{kind:'discard',wind:2,tile:'z3*'},
    {kind:'discard',wind:3,tile:'s1'}];
  const [east,west]=threats(b), v=visibility(b);
  assert.equal(assessDanger('p5',east,v).level,0);
  assert(assessDanger('p5',west,v).level>0);
  assert.equal(assessDanger('s1',west,v).level,0);
  assert(assessDanger('m1',east,v).level>0);
  assert.match(assessDanger('m1',east,v).why,/筋牌/);
});
test('one draw ahead separates raw progress, live wins, dama ron, and broad waits',()=>{
  const south=analyze(frame('m123456p23s34z22p5s7')).choices;
  const west=analyze(frame('m123456p23s34z33p5s7')).choices;
  assert.deepEqual(south.find(c=>c.tile==='s7').next,{live:16,ron:0,broad:16});
  assert.deepEqual(west.find(c=>c.tile==='s7').next,{live:16,ron:16,broad:16});
  assert.deepEqual(west.find(c=>c.tile==='p2').next,{live:12,ron:4,broad:4});
  const open=frame('p123s34z22p78z4z3',['m2-34']);
  const cut=analyze(open).choices.find(c=>c.tile==='z3');
  assert.equal(cut.unseen,16);
  assert.deepEqual(cut.next,{live:0,ron:0,broad:0});
  open.board.players[0].discards=['s2','s2','s2','s2'];
  assert.equal(analyze(open).choices.find(c=>c.tile==='z3').unseen,12);
});
test('only private views and public tiles affect analysis for either table size',()=>{
  for(const G of [Duel,Referee]){
    const game=G.start('east',0),seat=game.model.player_id[0];
    const b=game.view(seat);
    const s={me:{fish:true},phase:'playing',format:'east',board:b};
    const a=explain(s);
    assert.match(a,/切牌/);
    assert(a.length<2000);
    game.model.shoupai[1]=M.Shoupai.fromString('m1112223334445');
    game.model.shan._fubaopai=['z1'];
    assert.equal(explain({...s,board:game.view(seat)}),a);
  }
});
