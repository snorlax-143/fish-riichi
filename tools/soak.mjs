// Exercise the referee in isolation. No networking, seat credentials,
// production clients or model. The wall is independently shuffled each hand.
import { Referee } from '../server/referee.mjs';
import { Duel } from '../server/duel.mjs';
import assert from 'node:assert/strict';

let seed = 17499101;
function random(n) {
  seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
  return Math.floor((seed/4294967296) * n);
}
const stats = {games:96, windows:0, settlements:0, expirations:0, actions:{}};
for (let i=0; i<stats.games; i++) {
  const Game = i<64 ? Referee : Duel;
  let now=0, g=Game.start(i%2 ? 'east':'south',now);
  for (let step=0; !g.final && step<5000; ++step) {
    if (step%5 === 0) g=Game.restore(JSON.parse(JSON.stringify(g)));
    if (g.outcome) stats.settlements++;
    const serial=g.serial;
    const seats=g.pending.map((turn,s)=>turn?s:-1).filter(n=>n>=0);
    assert(seats.length);
    if (random(11)===0) {
      now=g.deadline;
      assert(g.expire(now));
      stats.expirations++;
    } else {
      ++now;
      while (seats.length) {
        const s=seats.splice(random(seats.length),1)[0];
        const {turn,tiles,draw}=g.view(s);
        if (draw) assert.equal(tiles.at(-1),draw);
        for (const opt of turn.options) {
          if (!opt.tile) continue;
          if (opt.drawn) assert.equal(opt.tile,draw);
          else assert((draw ? tiles.slice(0,-1):tiles).includes(opt.tile));
        }
        // Bias the test towards less frequent actions to cover the adapter.
        const opts=turn.options;
        const o=opts.find(o=>o.kind==='ron'||o.kind==='tsumo')
          ?? opts.find(o=>['ankan','kakan','kan','riichi','nineTerminals'].includes(o.kind))
          ?? (i%3===2 ? opts.find(o=>['pon','chi'].includes(o.kind)) : null)
          ?? opts[random(opts.length)];
        stats.actions[o.kind]=(stats.actions[o.kind] ?? 0)+1;
        assert.equal(g.submit(s,turn.id,o.id,now),'accepted');
      }
    }
    stats.windows++;
    assert.equal(g.serial,serial+1);
  }
  assert(g.final);
  assert.equal(g.final.scores.reduce((a,b)=>a+b),Game===Duel ? 50000 : 100000);
  assert.deepEqual(g.final.rank.slice().sort(), Game===Duel ? [1,2] : [1,2,3,4]);
}
console.log(JSON.stringify(stats,null,2));
