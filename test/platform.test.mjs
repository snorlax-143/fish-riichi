import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Platform } from '../server/platform.mjs';

function opened(t, options={}) {
  const p=new Platform(options);
  t.after(()=>p.close());
  return p;
}
function sit(p, host, name) {
  const {code}=host.state;
  const guest=p.join(code,{name});
  p.command(code,host.token,{op:'accept',id:guest.state.me.id});
  p.command(code,guest.token,{op:'ready',ready:true});
  return guest;
}
function table(p, format='east') {
  const host=p.create({name:'发起人',format});
  const {code}=host.state;
  const tokens=[host,...['甲','乙','丙'].map(n=>sit(p,host,n))].map(h=>h.token);
  p.command(code, host.token, {op:'start'});
  return {code,tokens};
}
function current(p, {code,tokens}) {
  return tokens.map(token=>({token,state:p.state(code,token)})).find(s=>s.state.board.turn);
}
function arg(turn) {
  return {op:'act', requestId:randomUUID(),turnId:turn.id,actionId:turn.options[0].id};
}

for(const size of [2,4])test('only the host can end a live '+size+'-player table and the stop survives retries',t=>{
  let now=1000;
  const p=opened(t,{clock:()=>now});
  const host=p.create({name:'主',size});
  const {code}=host.state;
  const guests=Array.from({length:size-1},(_,i)=>sit(p,host,'客'+i));
  const end=who=>p.command(code,who.token,{op:'end'}).state;
  assert.throws(()=>end(host),/not_playing/);
  p.command(code,host.token,{op:'start'});
  assert.throws(()=>end(guests[0]),/host_only/);
  assert.throws(()=>end({...host,token:'x'.repeat(43)}),/invalid_session/);
  const {token,state}=current(p,{code,tokens:[host,...guests].map(x=>x.token)});
  const action=arg(state.board.turn);
  now=state.board.turn.deadline;
  p.tick();
  const result=end(host);
  assert.equal(result.phase,'finished');
  assert.equal(result.final.endedEarly,true);
  assert.deepEqual(result.final.scores,Array(size).fill(25000));
  assert.equal(result.final.hands.length,1);
  assert.equal(result.final.hands[0].type,'interrupted');
  assert.equal(result.final.hands[0].counts[state.seat].timeouts,1);
  for(const guest of guests)assert.deepEqual(p.state(code,guest.token).final,result.final);
  assert.deepEqual(end(host),result);
  assert.throws(()=>p.command(code,token,action),/not_playing/);
  const row=p.db.prepare('SELECT * FROM rooms WHERE code=?').get(code);
  assert.equal(row.next,null);
  assert(!('game' in JSON.parse(row.body)));
  assert.doesNotMatch(JSON.stringify(result.final),/tiles|baopai|_pai|turnId|reply|pending/);
  now+=30*60_000;
  assert.throws(()=>p.state(code,host.token),/room_gone/);
});

test('early end preserves a displayed win, rotating winds and unallocated riichi sticks',t=>{
  const p=opened(t,{clock:()=>100});
  for(const resolving of [true,false]){
    const host=p.create({name:'主',size:2});
    const {code}=host.state;
    sit(p,host,'客');
    p.command(code,host.token,{op:'start'});
    const room=p.load(code);
    const g=room.game;
    g.model.player_id=[1,0];
    g.model.lizhibang=1;
    g.model.defen=[24000,25000];
    if(resolving){
      g.outcome={type:'ron',winner:0,from:1,delta:[13000,-12000],yaku:[{name:'立直'}],han:4,fu:40};
      g.repeat=true;
    }
    p.persist(room);
    const {final}=p.command(code,host.token,{op:'end'}).state;
    assert.equal(final.hands.length,1);
    assert.equal(final.sticks,resolving?0:1);
    assert.deepEqual(final.scores,resolving?[12000,38000]:[24000,25000]);
    if(resolving){
      assert.equal(final.hands[0].winner,1);
      assert.equal(final.hands[0].from,0);
      assert.deepEqual(final.hands[0].delta,[-12000,13000]);
      assert.deepEqual(final.hands[0].yaku,['立直']);
    }
  }
});

test('the host sets clocks before start, changing them requires renewed consent and survives reload',t=>{
  const p=opened(t,{clock:()=>5000});
  const timing={move:90,reaction:16,settlement:22};
  for (const invalid of [null,false,[],{},'fast',{...timing,move:'20'},{...timing,move:121},
      {...timing,move:4},{...timing,reaction:2},{...timing,reaction:31},{...timing,settlement:1},
      {...timing,settlement:61},{...timing,move:12.5},{...timing,more:15}]) {
    assert.throws(()=>p.create({name:'A',timing:invalid}),/invalid_timing/);
  }
  for (const size of [2,4]) {
    const host=p.create({name:'主',size,timing});
    const {code}=host.state, update=(v,t=host.token)=>p.command(code,t,{op:'timing',timing:v});
    const guests=Array.from({length:size-1},(_,i)=>sit(p,host,'客'+i));
    assert.deepEqual(guests[0].state.timing,timing);
    assert.throws(()=>update(timing,guests[0].token),/host_only/);
    assert.throws(()=>update(),/invalid_timing/);
    assert(update(timing).state.seats.every(p=>p.ready));
    const next={move:113,reaction:3,settlement:5};
    const seats=update(next).state.seats;
    assert(seats[0].ready && seats.slice(1).every(p=>!p.ready));
    for (const g of guests) p.command(code,g.token,{op:'ready',ready:true});
    p.command(code,host.token,{op:'start'});
    assert.throws(()=>update(timing),/already_started/);
    const {state}=current(p,{code,tokens:[host,...guests].map(p=>p.token)});
    assert.deepEqual(state.timing,next);
    assert.equal(state.board.turn.deadline,118000);
    const room=p.load(code);
    assert.deepEqual(room.game.timing,next);
  }
});

test('portraits stay with the same participant through departure, admission, shuffle and reload',t=>{
  const p=opened(t), h=p.create({name:'灯里',portrait:3});
  const {code}=h.state;
  const faces=state=>Object.fromEntries(state.seats.map(s=>[s.name,s.portrait]));
  const view=()=>p.state(code,h.token);
  const first=sit(p,h,'白川');
  const second=sit(p,h,'夏橙');
  sit(p,h,'紫苑');
  const original={灯里:0,白川:1,夏橙:2,紫苑:3};
  assert.deepEqual(faces(view()),original);
  // Simulate a lobby created before portraits were assigned by the server.
  const legacy=p.load(code);
  for(const seat of legacy.seats)delete seat.portrait;
  p.db.prepare('UPDATE rooms SET body=? WHERE code=?').run(JSON.stringify(legacy),code);
  p.command(code,first.token,{op:'leave'});
  assert.deepEqual(faces(view()),{灯里:0,夏橙:2,紫苑:3});
  const replacement=sit(p,h,'海灯');
  const ready={灯里:0,海灯:1,夏橙:2,紫苑:3};
  assert.deepEqual(faces(view()),ready);
  const started=p.command(code,h.token,{op:'start'}).state;
  assert.deepEqual(faces(started),ready);
  assert.deepEqual(faces(p.state(code,second.token)),ready);
  assert.deepEqual(faces(p.state(code,replacement.token)),ready);
});

test('no automatic players, host approval required, four distinct ready seats',t=>{
  let now=0;
  const p=opened(t,{clock:()=>now});
  const host=p.create({name:'主'});
  const {code}=host.state;
  assert.equal(host.state.seats.length,1);
  assert.equal(host.state.seats[0].kind,'human');
  now=300000;
  p.tick();
  assert.equal(p.state(code,host.token).seats.length,1);
  const g=p.join(code,{name:'外接',kind:'external'});
  assert.equal(g.state.phase,'pending');
  assert(!g.state.seats && !g.state.board);
  assert.throws(()=>p.command(code,g.token,{op:'start'}),/host_only/);
  assert.throws(()=>p.command(code,g.token,{op:'ready',ready:true}),/not_seated/);
  p.command(code,host.token,{op:'accept',id:g.state.me.id});
  assert.throws(()=>p.command(code,host.token,{op:'start'}),/need_four_ready/);
  sit(p,host,'甲'); sit(p,host,'乙');
  assert.throws(()=>p.join(code,{name:'第五人',kind:'external'}),/full/);
  assert.throws(()=>p.command(code,host.token,{op:'start'}),/need_four_ready/);
  p.command(code,g.token,{op:'ready',ready:true});
  assert.equal(p.command(code,host.token,{op:'start'}).state.phase,'playing');
  assert.throws(()=>p.command(code,host.token,{op:'leave'}),/already_started/);
  assert.throws(()=>p.command(code,host.token,{op:'remove',id:g.state.me.id}),/already_started/);
  assert.throws(()=>p.join(code,{name:'替补'}),/already_started/);
});

test('reject, revoke and cancel invalidate credentials, room code is not a token',t=>{
  const p=opened(t), h=p.create({name:'房主'}), code=h.state.code;
  const g=p.join(code,{name:'玩家'});
  assert.throws(()=>p.state(code,code),/invalid_session/);
  assert.throws(()=>p.join(code,{name:'玩家'}),/name_taken/);
  p.command(code,h.token,{op:'reject',id:g.state.me.id});
  assert.throws(()=>p.state(code,g.token),/invalid_session/);
  const again=sit(p,h,'玩家');
  assert.throws(()=>p.command(code,again.token,{op:'remove',id:h.state.me.id}),/host_only/);
  p.command(code,h.token,{op:'remove',id:again.state.me.id});
  assert.throws(()=>p.state(code,again.token),/invalid_session/);
  p.command(code,h.token,{op:'leave'});
  assert.throws(()=>p.state(code,h.token),/room_gone/);
});

test('pending guest cannot see table and is revoked at start',t=>{
  const p=opened(t), host=p.create({name:'发起人'}), {code}=host.state;
  const outsider=p.join(code,{name:'观众'});
  for(const n of ['甲','乙','丙']) sit(p,host,n);
  p.command(code,host.token,{op:'start'});
  assert.throws(()=>p.state(code,outsider.token),/invalid_session/);
});

test('credentials isolate rooms and never appear in a view or raw SQLite row',t=>{
  const p=opened(t);
  const {code,tokens}=table(p);
  const b=table(p);
  assert.throws(()=>p.state(code,b.tokens[0]),/invalid_session/);
  const row=p.db.prepare('SELECT body FROM rooms WHERE code=?').get(code);
  for(const token of tokens) {
    assert(!row.body.includes(token));
    const state=p.state(code,token);
    const json=JSON.stringify(state);
    for(const privateKey of ['"key"', '"token"', '"reply"', '"log"', '"pending"', '"_pai"', '"requests"', '"_model"', '"_paipu"']) {
      assert(!json.includes(privateKey));
    }
    assert(!tokens.some(tok=>json.includes(tok)));
    assert(state.board.players.every(player=>!('tiles' in player)));
    assert.equal(state.board.players[state.board.wind].seat,state.seat);
  }
});

test('only current seat can act; retries, mismatched request IDs and stale moves never advance twice',t=>{
  const p=opened(t);
  const match=table(p), {code,tokens}=match;
  const {state,token}=current(p,match);
  const cmd=arg(state.board.turn);
  assert.throws(()=>p.command(code,tokens.find(other=>other!==token),cmd),/wrong_turn/);
  assert.throws(()=>p.command(code,token,{...cmd,actionId:'0'}),/invalid_action/);
  const one=p.command(code,token,cmd);
  assert.equal(one.status,'accepted');
  const retry=p.command(code,token,cmd);
  assert.equal(retry.status,'duplicate');
  assert.equal(retry.state.revision,one.state.revision);
  assert.throws(()=>p.command(code,token,{...cmd,actionId:'0'}),/conflict/);
  assert.throws(()=>p.command(code,token,{...cmd,requestId:randomUUID()}),/wrong_turn/);
  assert.equal(p.state(code,token).board.events.length,1);
});

test('SQLite restart preserves private wall, current decisions, deadline and completed receipts',t=>{
  const dir=mkdtempSync(join(tmpdir(),'fish-riichi-test-'));
  const opts={filename:join(dir,'room.sqlite'),clock:()=>10000};
  let p=new Platform(opts);
  t.after(()=>{ p.close(); rmSync(dir,{force:true,recursive:true}); });
  const match=table(p), {code,tokens}=match;
  const {state,token}=current(p,match);
  const cmd=arg(state.board.turn);
  p.command(code,token,cmd);
  const snapshots=tokens.map(key=>p.state(code,key));
  const wall=p.load(code).game.model.shan._pai.slice();
  p.close(); p=new Platform(opts);
  assert.deepEqual(tokens.map(key=>p.state(code,key)), snapshots);
  assert.deepEqual(p.load(code).game.model.shan._pai,wall);
  assert.equal(p.command(code,token,cmd).status,'duplicate');
  const active=current(p,match);
  assert.equal(p.command(code,active.token,arg(active.state.board.turn)).status,'accepted');
});

test('deadline never chooses a win or a call, expired room is deleted and releases capacity',t=>{
  let clock=1000;
  const p=opened(t,{limit:1,clock:()=>clock});
  const match=table(p), {code}=match;
  assert.throws(()=>p.create({name:'新桌'}),/capacity/);
  const {token,state}=current(p,match);
  const {turn,draw}=state.board;
  clock=turn.deadline;
  assert.throws(()=>p.command(code,token,arg(turn)),/wrong_turn/);
  const next=p.state(code,token).board;
  assert.equal(next.events[0].tile,draw+'_');
  clock+=91*60_000;
  p.tick();
  assert.throws(()=>p.state(code,token),/room_gone/);
  assert.equal(p.count.get().n,0);
  assert.equal(p.create({name:'新桌'}).state.phase,'lobby');
});

test('reject bogus formats, fake roles, unsafe names and duplicate normalized labels',t=>{
  const p=opened(t);
  for (const name of ['','   ','隐\u200b名','<img>', 'a'.repeat(13),'＠所有人']) assert.throws(()=>p.create({name}),/invalid_name/);
  assert.throws(()=>p.create({name:'甲',format:'custom'}),/invalid_format/);
  const {code}=p.create({name:'Ａ'}).state;
  assert.throws(()=>p.join(code,{name:'A'}),/name_taken/);
  assert.throws(()=>p.join(code,{name:'B',kind:'host'}),/invalid_kind/);
});
