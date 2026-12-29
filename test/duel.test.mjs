import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Duel} from '../server/duel.mjs';
import {wall} from '../server/referee.mjs';

const scattered = 'm2468p2468s2468z1';
function deal(first, second, draws) {
  const g = new Duel('east');
  const shan = wall(g._rule);
  const tiles = [first,second].flatMap(hand=>[...hand.matchAll(/([mpsz])(\d+)/g)]
    .flatMap(([,s,n])=>[...n].map(d=>s+d)));
  assert.equal(tiles.length,26);
  tiles.push(...draws);
  for (const tile of tiles) {
    const i=shan._pai.indexOf(tile);
    assert(i>=0,'invalid fixture '+tile);
    shan._pai.splice(i,1);
  }
  shan._pai.push(...tiles.reverse());
  shan._baopai=[shan._pai[4]];
  shan._fubaopai=[shan._pai[9]];
  g.deal(shan);
  g.advance(10);
  return g;
}
function take(g,seat,kind,when=()=>true){
  const turn=g.view(seat).turn;
  const o=turn?.options.find(o=>o.kind===kind&&when(o));
  assert(o,'missing '+seat+' '+kind);
  assert.equal(g.submit(seat,turn.id,o.id,20),'accepted');
}
function roundtrip(g) {
  return Duel.restore(JSON.parse(JSON.stringify(g)));
}
test('the 136 tiles are shared between two hands and the wall, draws alternate in both directions',()=>{
  let g=deal(scattered,'m1357p1357s1357z2',['z7','z6','z5']);
  assert.equal(g.model.shoupai.length,2);
  assert.equal(g.model.he.length,2);
  assert.equal(g.model.shan._pai.length,109);
  assert.deepEqual(g.model.defen,[25000,25000]);
  assert.deepEqual([0,1].map(i=>g.view(i).tiles.length),[14,13]);
  assert.equal(g.view(1).remaining,95);
  assert.equal(g.view(1).turn,null);
  take(g,0,'discard',o=>o.drawn);
  assert.equal(g.view(1).draw,'z6');
  assert.equal(g.view(0).draw,null);
  g=roundtrip(g);
  take(g,1,'discard',o=>o.drawn);
  assert.equal(g.view(0).draw,'z5');
  assert.equal(g.view(0).players.length,2);
  assert.equal(g.view(0).remaining,93);
});
test('either wind may chi the other seat and must discard before drawing again',()=>{
  for(const [seat,g] of [[1,deal(scattered,'m12p1357s1357z234',['m3'])],
     [0,deal('m12p1357s1357z234',scattered,['z7','m3'])]]){
    if(seat===0)take(g,0,'discard',o=>o.drawn);
    take(g,1-seat,'discard',o=>o.drawn);
    const n=g.view(seat).remaining;
    take(g,seat,'chi');
    assert.equal(g.view(seat).draw,null);
    assert.equal(g.view(seat).remaining,n);
    assert.equal(g.view(seat).players[seat].melds.length,1);
    assert(g.view(seat).turn.options.every(o=>o.kind==='discard'));
  }
});
test('a concealed kan replaces one tile and flips a second indicator',()=>{
  const g=deal('m111p2468s2468z12','m2468p1357s1357z5',['m1']);
  take(g,0,'ankan');
  assert.equal(g.view(0).indicators.length,2);
  assert.equal(g.view(0).remaining,94);
  assert.equal(g.view(0).tiles.length,11);
  assert(g.view(0).turn);
});
test('two-way payments cover ron, tsumo and the ready pot without phantom scores',()=>{
  const tenpai='m12p123s123z55566';
  for(const ron of [true,false]){
    const g=deal(ron?scattered:tenpai,ron?tenpai:scattered,['m3']);
    if(ron)take(g,0,'discard',o=>o.drawn);
    take(g,Number(ron),ron?'ron':'tsumo');
    const {delta,value,from}=g.outcome;
    assert.equal(delta.length,2);
    assert(value>0);
    assert.equal(delta[Number(ron)],value);
    assert.equal(delta[1-Number(ron)],-value);
    assert.equal(from,ron?0:null);
    take(g,0,'continue');
    const h=roundtrip(g);
    assert.equal(h.view(0).turn,null);
    take(h,1,'continue');
    assert.equal((h.final?.scores??h.model.defen).reduce((a,b)=>a+b),50000);
  }
  const g=deal(tenpai,scattered,['z7','m3']);
  take(g,0,'riichi',o=>o.drawn);
  assert.equal(g.model.lizhibang,1);
  assert.equal(g.model.defen[0],24000);
  take(g,1,'discard',o=>o.drawn);
  take(g,0,'ron');
  assert.equal(g.outcome.delta.reduce((x,y)=>x+y),1000);
  take(g,1,'continue');take(g,0,'continue');
  assert.equal(g.model.lizhibang,0);
  assert.equal(g.model.defen.reduce((x,y)=>x+y),50000);
});
test('passing ron in riichi stays furiten after drawing',()=>{
  const g=deal('m12p123s123z55566',scattered,['z7','m3','z3','m3']);
  take(g,0,'riichi',o=>o.drawn);
  take(g,1,'discard',o=>o.drawn);
  assert(g.view(0).turn.options.some(o=>o.kind==='ron'));
  take(g,0,'pass');
  assert.equal(g.view(0).turn,null);
  assert.equal(g.view(0).events.at(-1).autoRiichi,true);
  take(g,1,'discard',o=>o.drawn);
  assert(!g.view(0).turn?.options.some(o=>o.kind==='ron'));
});
test('riichi draws are discarded without the client but tsumo, ron and legal ankan remain decisions',()=>{
  const ready='m12p123s123z55566';
  for (const drawn of ['p0','m3','z5']) {
    const g=deal(ready,scattered,['z7','z2',drawn,'z3']);
    take(g,0,'riichi',o=>o.drawn);
    const h=roundtrip(g);
    take(h,1,'discard',o=>o.drawn);
    if (drawn==='p0') {
      assert.equal(h.view(0).turn,null);
      assert.deepEqual(h.view(1).events.at(-1),{kind:'discard',wind:0,tile:'p0_',autoRiichi:true});
      assert(h.view(1).turn.options.some(o=>o.kind==='chi'));
      take(h,1,'pass');
      assert.equal(h.view(1).draw,'z3');
      assert.equal(h.view(0).tiles.length,13);
      assert.equal(h.view(0).sticks,1);
    } else {
      const kind=drawn==='m3'?'tsumo':'ankan';
      assert(h.view(0).turn?.options.some(o=>o.kind===kind));
      assert.equal(h.view(1).events.some(e=>e.autoRiichi),false);
    }
  }
  const h=deal(ready,'m78p456s456z22233',['z7','z4','m6']);
  take(h,0,'riichi',o=>o.drawn);
  take(h,1,'discard',o=>o.drawn);
  assert.equal(h.view(1).events.at(-1).autoRiichi,true);
  assert(h.view(1).turn.options.some(o=>o.kind==='ron'));
});

test('a chain of two riichi players advances past forced draws to a real decision',()=>{
  const g=deal('m12p123s123z55566','m78p456s456z44433',['z7','z2','p9','s9','p8','s8','m3']);
  take(g,0,'riichi',o=>o.drawn);
  take(g,1,'riichi',o=>o.drawn);
  assert.deepEqual(g.view(0).events.filter(e=>e.autoRiichi).map(e=>e.tile),['p9_','s9_','p8_','s8_']);
  assert(g.view(0).turn.options.some(o=>o.kind==='tsumo'));
  assert.equal(g.view(0).sticks,2);
});

test('exhaustion pays the sole tenpai seat and repeats only for dealer tenpai',()=>{
  const g=deal(scattered,'m12p123s123z55566',['z7']);
  g.model.shan._pai.length=14;
  take(g,0,'discard',o=>o.drawn);
  assert.deepEqual(g.outcome.delta,[-1500,1500]);
  take(g,0,'continue');take(g,1,'continue');
  assert.deepEqual(g.model.defen,[23500,26500]);
  assert.equal(g.model.jushu,1);
  assert.equal(g.model.changbang,1);
  assert.equal(g.view(1).wind,0);
});
for(const format of ['east','south'])test('timeout-only '+format+' duel restores through the final ranking',()=>{
  let g=Duel.start(format,0);
  const rounds=new Set();
  for(let i=0;i<1600&&!g.final;i++){
    rounds.add(g.model.zhuangfeng+'-'+g.model.jushu);
    g=roundtrip(g);
    assert.equal(g.model.defen[0]+g.model.defen[1]+g.model.lizhibang*1000,50000);
    assert(g.expire(g.deadline));
  }
  assert.equal(rounds.size,format==='east'?2:4);
  assert.deepEqual(g.final.rank.slice().sort(),[1,2]);
  assert.equal(g.final.scores.reduce((a,b)=>a+b),50000);
});
test('the winner receives the remainder of the pot on a tied final draw',()=>{
  const g=deal(scattered,'m1357p1357s1357z2',['z7']);
  g.model.jushu=1;
  g.model.defen=[24000,24000];
  g.model.lizhibang=2;
  g.model.shan._pai.length=14;
  take(g,0,'discard',o=>o.drawn);
  take(g,0,'continue');take(g,1,'continue');
  assert.deepEqual(g.final,{rank:[1,2],scores:[26000,24000]});
});
