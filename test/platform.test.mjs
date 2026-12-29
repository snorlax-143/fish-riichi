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
