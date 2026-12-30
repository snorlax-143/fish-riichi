import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {mkdtempSync,rmdirSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {Platform} from '../server/platform.mjs';
import {Duel} from '../server/duel.mjs';
import {timeoutChoice} from '../server/referee.mjs';
import {openDiary,describeMove} from '../participant/diary.mjs';

const group='a'.repeat(64), other='b'.repeat(64);
const key=()=>randomBytes(12).toString('base64url');
const id=()=>({ticket:randomUUID(),code:'234567',reviewCode:key()});
const game={code:'234567',me:{id:'fish',fish:true},seat:1,format:'east',size:2,phase:'playing',
  board:{serial:3,round:0,hand:0,honba:1,remaining:55,wind:1,
    players:[{wind:0,riichi:true,discards:['s0*']},{wind:1,discards:['s7'],melds:[]}],
    tiles:'m1 m2 m3 m4 m5 m6 p1 p2 p3 p6 p7 p8 s5 z1'.split(' '),
    turn:{id:'now',options:[{id:'0',kind:'discard',tile:'s5'},{id:'1',kind:'riichi',tile:'s5'}]}}};
const end={...game,phase:'finished',board:undefined,final:{rank:[2,1],scores:[17000,33000]}};
const decision={turnId:'now',actionId:'0',goal:'defend'};
test('early endings remain reviewable, recover missed results and never affect stats or history',t=>{
  const db=openDiary(':memory:');
  t.after(()=>db.close());
  const a=id();
  db.assign(a,group);
  db.observe(a.ticket,game);
  const final={...end.final,endedEarly:true,hands:[
    {serial:4,round:0,hand:0,honba:1,type:'ron',winner:0,from:1,delta:[12000,-12000]},
    {serial:6,round:0,hand:0,honba:2,type:'interrupted'}]};
  db.observe(a.ticket,{...end,final});
  const r=db.review(group);
  assert.equal(r.status,'finished');
  assert.match(r.text,/提前结束.*不计入战绩/);
  assert.match(r.text,/放铳.*-12000/);
  assert.doesNotMatch(r.text,/第1名|2 本场/);
  assert.equal(db.history(a.ticket),'');
  assert.equal(db.review(group,{stats:true}).status,'none');
  const b=id();
  db.assign(b,group);
  db.observe(b.ticket,end);
  assert.match(db.review(group,{stats:true}).text,/1 场/);
});
test('long poll recovers forced discards once, never turning them into strategic decisions',t=>{
  const db=openDiary(':memory:');
  t.after(()=>db.close());
  const a=id();db.assign(a,group);
  const duel=Duel.start('east',0);
  duel.expire(duel.deadline);
  assert(duel.view(0).events[0].autoTimeout);
  const events=[{kind:'discard',wind:0,tile:'s3_'},{kind:'discard',wind:1,tile:'p1_',autoRiichi:true},
    {kind:'discard',wind:0,tile:'s4_'},{kind:'discard',wind:1,tile:'p5_',autoTimeout:true}];
  const after={...game,board:{...game.board,events,serial:5,outcome:{type:'ron',from:1,winner:0,delta:[1000,-1000]}}};
  db.observe(a.ticket,after);
  db.observe(a.ticket,after);
  db.observe(a.ticket,end);
  const summary=db.review(group).text;
  assert.match(summary,/立直规则自动摸切 1 次，超时自动出牌 1 次/);
  assert.doesNotMatch(summary,/当时的目标/);
  assert.match(db.review(group,{kind:'dealIn'}).text,/超.*自动摸切五筒，这张放铳/);
  assert.match(db.review(group,{kind:'autoRiichi',tile:'p1'}).text,/只有摸切可选/);
});
test('an unclaimed call keeps the public offered tile for a later pass question',()=>{
  const before={...game,board:{...game.board,events:[{kind:'discard',wind:0,tile:'s3_'}],
    turn:{id:'now',options:[{id:'0',kind:'pass'},{id:'1',kind:'pon'}]}}};
  const m=describeMove(before,decision);
  assert.equal(m.tile,'s3');assert.deepEqual(m.passed,['pon']);
});
test('decision facts require a matching fish turn and never preserve arbitrary explanation text',()=>{
  const m=describeMove(game,decision);
  assert.equal(m.safeAgainst,1);
  assert.equal(m.shanten,0);
  assert.equal(m.improving,1);
  assert.equal(m.riichiPossible,true);
  assert.equal(describeMove(game,{...decision,goal:'private'}).goal,undefined);
  assert(!describeMove(game,{...decision,turnId:'old'}));
  assert(!describeMove(game,{...decision,actionId:'8'}));
  assert(!describeMove({...game,me:{fish:false}},decision));
});
test('web binding is single use, group scoped and short-lived, including after room code reuse',t=>{
  let now=0;
  const db=openDiary(':memory:',{clock:()=>now});
  t.after(()=>db.close());
  const a=id(),b=id();
  const cancelled=id();
  db.assign(cancelled);
  assert(db.cancel(cancelled.ticket));
  assert(!db.bind(cancelled.code,cancelled.reviewCode,other));
  db.assign(a);
  db.observe(a.ticket,game);
  assert(!db.cancel(a.ticket));
  assert.equal(db.review(group).status,'none');
  assert.equal(db.bind(a.code,b.reviewCode,other),false);
  assert.equal(db.bind(a.code,a.reviewCode,group),true);
  assert.equal(db.bind(a.code,a.reviewCode,other),false);
  assert.equal(db.review(group).status,'playing');
  assert.equal(db.review(other,{code:a.code}).status,'none');
  db.observe(a.ticket,end,game,decision);
  assert(!db.cancel(a.ticket));
  db.assign(b);
  db.observe(b.ticket,end);
  assert.equal(db.bind(b.code,b.reviewCode,other),true);
  assert.match(db.review(group).text,/降低放铳风险/);
  assert.doesNotMatch(db.review(other).text,/降低放铳风险/);
  const c=id();
  db.assign(c);db.observe(c.ticket,end);
  now+=31*60000;
  assert.equal(db.bind(c.code,c.reviewCode,group),false);
  now+=31*86400000;
  assert.equal(db.review(group).status,'none');
  assert.equal(db.history(a.ticket),'');
});
test('a late poll, an unconfirmed move or a second group cannot overwrite the first association',t=>{
  const db=openDiary(':memory:');
  t.after(()=>db.close());
  const a={ticket:randomUUID(),code:game.code};
  db.assign(a);db.assign(a,group);db.assign(a,other);
  db.observe(a.ticket,game,game,decision);
  db.observe(a.ticket,game,game,{...decision,goal:'shape'});
  assert.equal(db.review(other).status,'none');
  assert.equal(db.review(group).status,'playing');
  assert.doesNotMatch(db.review(group).text,/现物|防守|听牌|向听|五索|立直/);
  assert.equal(db.review(group,{stats:true}).status,'none');
  db.observe(a.ticket,end);
  assert.match(db.review(group,{tile:'s5',step:2}).text,/现物/);
  assert.doesNotMatch(db.review(group).text,/牌形变化/);
  assert.match(db.review(group,{hand:1}).text,/没有对应/);
  assert.match(db.review(group,{stats:true}).text,/1 次第一/);
  assert.match(db.history(a.ticket),/1 场/);
  const b=id();db.assign(b);
  assert.equal(db.history(b.ticket),'');
  assert.equal(db.review('invalid').status,'none');
});
test('a confirmed loss can teach a specific follow-up without recording hand analysis',t=>{
  const db=openDiary(':memory:');
  t.after(()=>db.close());
  const a=id(),b=id(),c=id();
  db.assign(a,group);
  const before=structuredClone(game);
  before.board.turn.options.push({id:'2',kind:'discard',tile:'m1'});
  before.board.coach='private hand feature';
  const move=describeMove(before,{...decision,actionId:'2'});
  assert(move.shanten>0 && move.best===0);
  const after=structuredClone(before);
  after.board.serial++;
  after.board.events=[{kind:'discard',wind:1,tile:'s7'},{kind:'discard',wind:1,tile:'m1'}];
  after.board.outcome={type:'ron',winner:0,from:1,delta:[8000,-8000]};
  db.observe(a.ticket,before);
  db.observe(a.ticket,after,before,{...decision,actionId:'2'});
  db.observe(a.ticket,end);
  db.assign(b,group);db.observe(b.ticket,game);
  db.assign(c,other);db.observe(c.ticket,game);
  const lesson=db.history(b.ticket);
  assert.match(lesson,/能留听却切非现物退听/);
  assert.match(lesson,/立直压力下放铳/);
  assert.doesNotMatch(lesson,/private hand feature|m1|s7|z1/);
  assert.equal(db.history(c.ticket),'');
});
test('expiry, capacity and table size limit the history returned to DSH',t=>{
  let now=0;
  const db=openDiary(':memory:',{clock:()=>now});
  t.after(()=>db.close());
  const oldest=id();
  db.assign(oldest,other);db.observe(oldest.ticket,end);
  for(let i=0;i<100;i++){
    now++;
    const a=id();db.assign(a,group);
    db.observe(a.ticket,{...end,size:i===0?2:4});
  }
  assert.equal(db.review(other).status,'none');
  assert.match(db.review(group,{stats:true}).text,/10 场/);
  const a=id();db.assign(a,group);db.observe(a.ticket,game);
  assert.equal(db.history(a.ticket),'');
  db.observe(a.ticket,end);
  const b=id();db.assign(b,group);db.observe(b.ticket,game);
  assert.match(db.history(b.ticket),/1 场已结束的二人/);
  now+=31*86400000;
  assert.equal(db.history(b.ticket),'');
});

test('complete live duel is readable after a local restart, with no credentials, names or hands in the record',t=>{
  const dir=mkdtempSync(join(tmpdir(),'riichi-diary-')),file=join(dir,'games.sqlite');
  const table=new Platform({fishKey:randomBytes(32).toString('base64url')});
  let db=openDiary(file);
  t.after(()=>{db.close();table.close();unlinkSync(file);rmdirSync(dir)});
  const host=table.create({size:2,name:'privateHuman'});
  const {code}=host.state;
  const poll=()=>table.fish.handle({op:'poll'}).assignment;
  poll();
  table.command(code,host.token,{op:'inviteFish'});
  const a=poll();
  db.assign(a);
  assert(db.bind(code,a.reviewCode,group));
  table.command(code,a.token,{op:'ready',ready:true});
  table.command(code,host.token,{op:'start'});
  const view=()=>table.state(code,a.token);
  let count=0,records=0;
  db.observe(a.ticket,view());
  while(view().phase!=='finished'){
    assert(++count<2400);
    const before=view();
    const own=!!before.board.turn;
    const turn=before.board.turn??table.state(code,host.token).board.turn;
    const option=turn.options.find(o=>['tsumo','ron'].includes(o.kind))??timeoutChoice(turn.options);
    const move={turnId:turn.id,actionId:option.id};
    const r=table.command(code,own?a.token:host.token,{op:'act',requestId:randomUUID(),...move});
    assert.equal(r.status,'accepted');
    const after=view();
    db.observe(a.ticket,after,before,own?{...move,goal:'speed'}:undefined);
    if(own&&option.kind!=='continue')records++;
    if(count===15){db.close();db=openDiary(file)}
  }
  assert.equal(view().final.endedEarly,undefined);
  assert(view().final.hands.length>0);
  assert(view().final.hands.every(h=>h.delta?.length===2 && h.counts.length===2));
  const result=db.review(group,{code});
  assert.equal(result.status,'finished');
  assert.match(result.text,/终局 \d+ 点/);
  assert.match(result.text,/加快进度/);
  assert.match(result.text,/结算/);
  assert.match(db.review(group,{stats:true}).text,/1 场/);
  assert.equal(db.review(other,{code}).status,'none');
  const r=new DatabaseSync(file,{readOnly:true});
  try{
    const row=r.prepare('SELECT * FROM matches').get();
    for(const x of [host.token,a.ticket,a.token,a.reviewCode,'privateHuman','"tiles"','"discards"','"players"'])
      assert(!JSON.stringify(row).includes(x));
    assert.equal(JSON.parse(row.data).moves.length,Math.min(records,640));
  }finally{r.close()}
});

test('four-player seats retain their own score across changes of wind and contested melds',t=>{
  const table=new Platform({fishKey:randomBytes(32).toString('base64url')});
  const db=openDiary(':memory:');
  t.after(()=>{db.close();table.close()});
  const host=table.create({size:4,name:'Host'}),code=host.state.code;
  const cmd=(token,op,fields={})=>table.command(code,token,{op,...fields}).state;
  const tokens=[host.token];
  for(const name of ['Guest1','Guest2']){
    const g=table.join(code,{name});
    cmd(host.token,'accept',{id:g.state.me.id});cmd(g.token,'ready',{ready:true});tokens.push(g.token);
  }
  const poll=()=>table.fish.handle({op:'poll'}).assignment;
  poll();cmd(host.token,'inviteFish');
  const a=poll();tokens.push(a.token);db.assign(a);
  assert(db.bind(code,a.reviewCode,group));
  cmd(a.token,'ready',{ready:true});cmd(host.token,'start');
  const view=()=>table.state(code,a.token);
  db.observe(a.ticket,view());
  let count=0;
  while(view().phase==='playing'){
    assert(++count<3400);
    const before=view();
    const token=tokens.find(t=>table.state(code,t).board.turn);
    const turn=table.state(code,token).board.turn;
    const action=turn.options.find(o=>['ron','tsumo'].includes(o.kind))
      ??turn.options.find(o=>['pon','kan','chi','riichi','ankan','kakan'].includes(o.kind))
      ??timeoutChoice(turn.options);
    const move={turnId:turn.id,actionId:action.id};
    cmd(token,'act',{...move,requestId:randomUUID()});
    db.observe(a.ticket,view(),before,token===a.token?{...move,goal:'speed'}:undefined);
  }
  const {seat,final}=view();
  const report=db.review(group).text;
  assert(report.includes('四人东风，鱼鱼第'+final.rank[seat]+'名，终局 '+final.scores[seat]+' 点。'));
  assert.match(report,/本次结算/);
  assert.equal(db.review(other).status,'none');
});
