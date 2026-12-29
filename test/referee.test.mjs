import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Referee, wall, rules, timeoutChoice } from '../server/referee.mjs';

function fixture(concealed, draw, later=[]) {
  const g = new Referee('east');
  g.kaiju(0);
  const shan = wall(g._rule);
  const prefix = [];
  for (const hand of concealed) {
    const tiles = [...hand.matchAll(/([mpsz])(\d+)/g)].flatMap(([,s,n]) => [...n].map(t => s+t));
    assert.equal(tiles.length, 13);
    prefix.push(...tiles);
  }
  assert.equal(prefix.length, 52);
  prefix.push(draw,...later);
  for (const tile of prefix) {
    const i = shan._pai.indexOf(tile);
    assert.notEqual(i, -1, 'invalid fixture ' + tile);
    shan._pai.splice(i, 1);
  }
  shan._pai.push(...prefix.reverse());
  shan._baopai = [shan._pai[4]];
  shan._fubaopai = [shan._pai[9]];
  g.qipai(shan);
  g.advance(0);
  return g;
}

function reaction() {
  return fixture(['m2468p2468s2468z1', 'm12p1357s1357z234', 'm33p2468s2468z567', 'm12p123s123z55566'], 'm3');
}

function choose(g, seat, kind, condition = () => true) {
  const turn = g.view(seat).turn;
  const option = turn?.options.find(o => o.kind === kind && condition(o));
  assert(option, 'missing ' + kind + ' for ' + seat);
  assert.equal(g.submit(seat, turn.id, option.id, 1), 'accepted');
}

test('standalone table depends only on the pinned rules engine', () => {
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url)));
  assert.deepEqual(Object.keys(lock.packages).sort(), ['', 'node_modules/@kobalab/majiang-core']);
  assert.equal(lock.packages['node_modules/@kobalab/majiang-core'].version, '1.4.1');
  for (const subtree of ['bridge','tools']) {
    const dev = JSON.parse(readFileSync(new URL('../' + subtree + '/package-lock.json', import.meta.url)));
    assert(!Object.keys(dev.packages).some(p => /majiang-ai/.test(p)));
  }
});

test('136 tiles, four copies per type, three red fives and correct indicators', () => {
  assert.equal(rules('east')['場数'], 1);
  assert.equal(rules('south')['場数'], 2);
  const shan = wall(rules('south'));
  assert.equal(shan._pai.length,136);
  assert.deepEqual(shan._pai.filter(t => t.endsWith('0')).sort(), ['m0','p0','s0']);
  const counts = Object.groupBy(shan._pai, p=>p.replace('0','5'));
  assert.equal(Object.keys(counts).length,34);
  assert(Object.values(counts).every(group => group.length === 4));
  assert.deepEqual(shan.baopai, [shan._pai[4]]);
  assert.deepEqual(shan._fubaopai, [shan._pai[9]]);
});

test('each view includes only its own tiles, public records and its private legal options', () => {
  const g = reaction();
  const seats = [0,1,2,3].map(i=>g.view(i));
  assert.deepEqual(seats.map(v=>v.tiles.length), [14,13,13,13]);
  assert.equal(seats[0].draw, 'm3');
  assert(seats.slice(1).every(v=>!v.turn && !v.draw));
  for (const v of seats) {
    assert.equal(v.indicators.length,1);
    assert.equal(v.remaining,69);
    assert.doesNotMatch(JSON.stringify(v), /"(shan|_pai|_paipu|_rule|shoupai|fubaopai|reply|pending)":/);
    for (const other of v.players) {
      assert.deepEqual(Object.keys(other).sort(), ['discards','melds','riichi','score','seat','wind']);
    }
  }
  assert.throws(()=>g.view(-1));
  choose(g,0,'discard', o=>o.drawn);
  const privateId = g.view(1).turn.id;
  assert(!JSON.stringify(g.view(2)).includes(privateId));
  assert.equal(g.submit(2, privateId, '1', 1), 'wrong_turn');
  assert.equal(g.view(1).turn.deadline,8001);
  assert.equal(g.submit(1, privateId, '1', 8001), 'wrong_turn');
});

test('a red five in hand and a normal five drawn are physically distinct choices', () => {
  const g = fixture(['m02468p2468s2468', 'm12p1357s1357z234', 'm33p2468s2468z567', 'm12p123s123z55566'], 'm5');
  const fives = g.view(0).turn.options.filter(o=>o.kind==='discard' && /^m[05]$/.test(o.tile));
  assert.deepEqual(fives.map(o=>[o.tile,o.drawn]), [['m0',false],['m5',true]]);
  choose(g,0,'discard',o=>o.drawn);
  assert(g.view(0).tiles.includes('m0'));
  assert(!g.view(0).tiles.includes('m5'));
});

test('multiple reactions survive serialization; ron overrides both pon and chi', () => {
  let g = reaction();
  choose(g,0,'discard',o=>o.drawn);
  assert.deepEqual(g.pending.map(p=>p?.options.map(o=>o.kind)), [undefined,['chi','pass'],['pon','pass'],['ron','pass']]);
  const early = JSON.stringify(g.view(2));
  choose(g,3,'ron');
  assert.equal(JSON.stringify(g.view(2)),early);
  assert(!g.outcome);
  g = Referee.restore(JSON.parse(JSON.stringify(g)));
  choose(g,2,'pon');
  choose(g,1,'chi');
  assert.equal(g.outcome.type,'ron');
  assert.equal(g.outcome.winner,3);
  assert.equal(g.outcome.from,0);
  assert.equal(g.outcome.delta.reduce((a,b)=>a+b),0);
  assert(g.outcome.yaku.length && g.outcome.delta[3] > 0);
  assert(g.pending.every(p=>p.options[0].kind==='continue'));
  assert.equal(g.deadline,18001);
});

test('pon beats chi, no discard swap, timeout forces a legal discard only', () => {
  const g = reaction();
  choose(g,0,'discard', o=>o.drawn);
  choose(g,1,'chi');
  choose(g,2,'pon');
  assert.equal(g.expire(8000),false);
  assert.equal(g.expire(8001),true);
  const v = g.view(2);
  assert(v.turn && v.turn.options.every(o=>o.kind==='discard' && o.tile !== 'm3'));
  assert.equal(v.players[2].melds.length,1);
  assert.equal(v.players[1].melds.length,0);
  assert.equal(v.tiles.length,11);
  assert.equal(g.expire(g.deadline),true);
  assert.equal(g.view(2).players[2].discards.length,1);
  assert.equal(g.view(2).tiles.length,10);
});

test('declaring riichi, menzen tsumo and nine terminals require an explicit choice', () => {
  const hands = ['m12p123s123z55566','m2468p2468s2468z1','m12p1357s1357z234','m33p2468s2468z567'];
  const g = fixture(hands,'m3');
  assert(g.view(0).turn.options.some(o=>o.kind==='tsumo'));
  assert.equal(timeoutChoice(g.pending[0].options).kind,'discard');
  choose(g,0,'tsumo');
  assert.equal(g.outcome.type,'tsumo');
  assert.equal(g.outcome.winner,0);
  const riichi = fixture(hands,'z7');
  choose(riichi,0,'riichi',o=>o.drawn);
  assert(riichi.view(1).players[0].riichi);
  assert.match(riichi.view(1).players[0].discards[0],/\*$/);
  assert.equal(riichi.view(0).sticks,1);
  assert.equal(riichi.view(0).players[0].score,24000);
  const nine = fixture(['m19p19s19z1234567',...hands.slice(1)],'m2');
  choose(nine,0,'nineTerminals');
  assert.equal(nine.outcome.type,'draw');
});

test('four-player riichi auto-discard opens the ordinary reaction window after a restart',()=>{
  const g=fixture(['m12p123s123z55566','m2468p2468s2468z1','m12p1357s1357z234','m33p2468s2468z567'],
    'z7',['z2','z4','z1','m0']);
  choose(g,0,'riichi',o=>o.drawn);
  choose(g,1,'discard',o=>o.drawn);
  choose(g,2,'discard',o=>o.drawn);
  const resumed=Referee.restore(JSON.parse(JSON.stringify(g)));
  choose(resumed,3,'discard',o=>o.drawn);
  assert.equal(resumed.view(0).turn,null);
  assert.equal(resumed.view(0).players[0].discards.at(-1),'m0_');
  assert.equal(resumed.view(1).events.at(-1).autoRiichi,true);
  assert(resumed.view(1).turn.options.some(o=>o.kind==='chi'));
});

test('reaction and settlement clocks use separate room rules',()=>{
  const g=reaction();
  g.timing={move:53,reaction:16,settlement:24};
  choose(g,0,'discard',o=>o.drawn);
  assert.equal(g.deadline,16001);
  choose(g,1,'pass'); choose(g,2,'pass'); choose(g,3,'ron');
  assert.equal(g.deadline,24001);
});

test('concealed kan draws a replacement, exposes a new indicator and keeps the hand legal', () => {
  const g = fixture(['m111p2468s2468z12','m24p1357s1357z234','m33p2468s2468z567','m24p123s123z55566'], 'm1');
  choose(g,0,'ankan');
  const board = g.view(0);
  assert.deepEqual(board.players[0].melds,['m1111']);
  assert.equal(board.indicators.length,2);
  assert.equal(board.remaining,68);
  assert.equal(board.tiles.length,11);
  assert(board.turn.options.some(o=>o.kind==='discard' && o.drawn));
});

for (const format of ['east','south']) {
  test(format + ' from first draw to final rank, restoring every window', t => {
    let g = Referee.start(format,0);
    let windows=0, results=0;
    while (!g.final && windows<5000) {
      g = Referee.restore(JSON.parse(JSON.stringify(g)));
      assert(g.pending.some(Boolean));
      if (g.outcome) results++;
      const serial = g.serial;
      for (let seat=0;seat<4 && g.serial===serial;seat++) {
        const view = g.view(seat);
        if (view.draw) assert.equal(view.tiles.at(-1), view.draw);
        if (!view.turn) continue;
        const {options,id} = view.turn;
        for (const o of options.filter(o=>o.tile)) {
          if (o.drawn) assert.equal(o.tile,view.draw);
          else assert((view.draw ? view.tiles.slice(0,-1) : view.tiles).includes(o.tile));
        }
        const chosen = options.find(o=>o.kind==='ron'||o.kind==='tsumo')
          ?? options.find(o=>['pon','chi','kan','ankan','kakan','riichi'].includes(o.kind)) ?? options[0];
        assert.equal(g.submit(seat,id,chosen.id,windows),'accepted');
      }
      assert.equal(g.serial,serial+1);
      windows++;
    }
    assert(g.final && results>0);
    assert.deepEqual(g.final.rank.slice().sort(), [1,2,3,4]);
    assert.equal(g.final.scores.reduce((a,b)=>a+b),100000);
    assert.deepEqual(g.view(0),{final:g.final});
    t.diagnostic(format + ' windows ' + windows + ', settlements ' + results);
  });
}
