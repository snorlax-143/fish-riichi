import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import {existsSync, mkdtempSync, readFileSync, rmdirSync, statSync, unlinkSync, writeFileSync} from 'node:fs';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Platform} from '../server/platform.mjs';
import {createTableServer} from '../server/http.mjs';
import {connector,inviteLocal,localInviteServer} from '../participant/connector.mjs';
import {openDiary} from '../participant/diary.mjs';

const key=()=>randomBytes(32).toString('base64url');
function setup(t,size=2){
  let now=0;
  const fishKey=key();
  const table=new Platform({fishKey,clock:()=>now});
  t.after(()=>table.close());
  const host=table.create({name:'房主',size});
  const code=host.state.code;
  const command=(op,fields={},token=host.token)=>table.command(code,token,{op,...fields}).state;
  const view=(token=host.token)=>table.state(code,token);
  const poll=fields=>table.fish.handle({op:'poll',...fields}).assignment;
  const qq=()=>table.fish.handle({op:'invite',code});
  return {table,code,command,view,poll,qq,fishKey,advance:ms=>{now+=ms;table.tick()}};
}

test('a host stop releases the verified participant and keeps the pairing private',t=>{
  const {table,command,view,poll}=setup(t);
  poll();
  command('inviteFish');
  const fish=poll();
  command('ready',{ready:true},fish.token);
  command('start');
  assert.throws(()=>command('end',{},fish.token),/host_only/);
  const end=command('end');
  assert.equal(end.reviewCode,fish.reviewCode);
  const participant=view(fish.token);
  assert.equal(participant.phase,'finished');
  assert.equal(participant.reviewCode,undefined);
  assert.equal(participant.final.endedEarly,true);
  assert.equal(poll(),undefined);
  const other=table.create({name:'新房主',size:2});
  table.command(other.state.code,other.token,{op:'inviteFish'});
  assert.equal(poll().code,other.state.code);
});

test('web invitation needs the host, one online participant and no public claim data',t=>{
  const {table,code,command,view,poll,fishKey,advance}=setup(t);
  for(const size of ['2',3,0,null])assert.throws(()=>table.create({name:'主',size}),/invalid_size/);
  assert.throws(()=>command('inviteFish'),/fish_offline/);
  assert.throws(()=>table.join(code,{name:'大肥鱼·143',kind:'external'}),/reserved_name/);
  assert(!poll());
  const other=table.create({name:'另一桌'});
  const someone=table.join(code,{name:'客人',fish:true});
  assert(!someone.state.me.fish);
  assert.throws(()=>command('inviteFish',{},someone.token),/host_only/);
  assert.throws(()=>command('inviteFish'),/review_humans/);
  command('reject',{id:someone.state.me.id});
  command('inviteFish');command('inviteFish');
  assert.equal(view().fish,'inviting');
  assert.throws(()=>table.command(other.state.code,other.token,{op:'inviteFish'}),/fish_busy/);
  const a=poll();
  assert.deepEqual(poll(),a);
  assert.match(view().reviewCode,/^[\w-]{16}$/);
  assert.equal(view().reviewCode,a.reviewCode);
  assert(!JSON.stringify(view(a.token)).includes(a.reviewCode));
  assert(!table.fish.handle({op:'invite',code}).createdTicket);
  assert.throws(()=>view(a.reviewCode),/invalid_session/);
  assert.equal(view().fish,'seated');
  assert.equal(view(a.token).me.fish,true);
  assert.equal(view(a.token).me.kind,'external');
  for(const val of [a.ticket,a.token,fishKey])assert(!JSON.stringify(view()).includes(val));
  assert.throws(()=>command('start'),/need_two_ready/);
  advance(46000);
  assert.equal(view().seats.length,1);
  assert(!view().reviewCode);
  assert.throws(()=>view(a.token),/invalid_session/);
  assert(!poll());
  command('inviteFish');
  command('cancelFish');
  assert(!poll());
});
test('QQ consent, cancellation, retry and pre-game priority are bound to the precise seat',t=>{
  const {code,view,command,qq,poll,table}=setup(t);
  poll();
  const invitation=qq();
  assert.equal(invitation.status,'requested');
  const a=poll();
  assert.equal(invitation.createdTicket,a.ticket);
  assert(!qq().createdTicket);
  assert(!a.reviewCode);
  assert.equal(view(a.token).phase,'pending');
  assert(!view(a.token).seats);
  assert.throws(()=>command('ready',{ready:true},a.token),/not_seated/);
  command('reject',{id:view().requests[0].id});
  assert.throws(()=>view(a.token),/invalid_session/);
  assert(!poll());
  qq();const b=poll();
  assert.notEqual(a.token,b.token);
  command('accept',{id:view().requests[0].id});
  command('ready',{ready:true},b.token);
  assert.equal(qq().status,'seated');
  const human=table.join(code,{name:'新朋友'});
  const id=human.state.me.id;
  assert.equal(view().seats[1].fish,true);
  assert.throws(()=>command('start'),/review_humans/);
  assert.throws(()=>command('accept',{id}),/confirm_replacement/);
  assert.throws(()=>command('accept',{id,replaceId:randomUUID()}),/confirm_replacement/);
  command('accept',{id,replaceId:view().prioritySeat});
  assert.throws(()=>view(b.token),/invalid_session/);
  assert.equal(view(human.token).me.ready,false);
  assert(!poll());
  assert.throws(()=>table.join(code,{name:'三'}),/full/);
  command('ready',{ready:true},human.token);
  const game=command('start');
  assert.equal(game.board.players.length,2);
  assert.equal(view(human.token).board.wind,1-game.board.wind);
  assert.throws(()=>qq(),/already_started/);
  assert.throws(()=>command('remove',{id}),/already_started/);
});
test('four seats replace the verified guest first, never the host or a live seat',t=>{
  const {code,command,view,poll,table,advance}=setup(t,4);
  for(const name of ['外接一','外接二']){
    const g=table.join(code,{name,kind:'external'});
    command('accept',{id:g.state.me.id});command('ready',{ready:true},g.token);
  }
  poll();command('inviteFish');const a=poll();
  command('ready',{ready:true},a.token);
  const human=table.join(code,{name:'真人甲'});
  assert.equal(view().prioritySeat,view(a.token).me.id);
  command('reject',{id:human.state.me.id});
  command('start');
  advance(50000);
  assert.equal(view(a.token).phase,'playing');
  assert.deepEqual(poll(),a);
  assert.throws(()=>table.join(code,{name:'真人乙'}),/already_started/);
});
test('authenticated connector, local QQ call, duplicate polls and a lost runner',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'riichi-bridge-'));
  const file=join(dir,'seat.local.json'), fishKey=key();
  t.after(async()=>{
    if(ipc.listening)await new Promise(resolve=>ipc.close(resolve));
    if(existsSync(file))unlinkSync(file);
    rmdirSync(dir);
  });
  const app=createTableServer({fishKey,basePath:'/test/',fetchAvatar:async()=>null});
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  t.after(()=>app.close());
  const origin='http://127.0.0.1:'+app.server.address().port+'/test/';
  async function post(path,body,token=fishKey,status=200){
    const res=await fetch(origin+path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},
      body:JSON.stringify(body)});
    assert.equal(res.status,status);
    return res.json();
  }
  const h=await post('api/rooms',{size:2,name:'host',qq:'10101'},'',201);
  const code=h.state.code, path='api/rooms/'+code+'/command';
  for(const tok of [h.token,key(),''])assert.equal((await post('api/fish',{op:'poll'},tok,401)).error,'unauthorized');
  let now=0,starts=0,active=false;
  const local=connector({file,origin,clock:()=>now,running:async()=>active,reconcile:async()=>{},
    start:async c=>{assert.equal(c,code);starts++;active=true},api:body=>post('api/fish',body)});
  const socket=process.platform==='win32'?'\\\\.\\pipe\\fish-riichi-'+randomUUID():join(dir,'s');
  const ipc=localInviteServer(local.invite);
  ipc.listen(socket);await once(ipc,'listening');
  assert.throws(()=>inviteLocal(socket,'1;whoami'),/participant request failed/);
  assert.equal(await inviteLocal(socket,code),'requested');
  const seat=JSON.parse(readFileSync(file));
  assert.equal(seat.room,code);
  if(process.platform!=='win32')assert.equal(statSync(file).mode&0o077,0);
  const acceptId=(await post('api/fish',{op:'poll'})).assignment.ticket;
  assert.equal(acceptId,seat.ticket);
  await Promise.all([local.poll(),local.poll(),local.poll()]);
  assert.equal(starts,1);
  active=false;now+=16000;
  await local.poll();assert.equal(starts,2);
  const state=await (await fetch(origin+'api/rooms/'+code,{headers:{authorization:'Bearer '+h.token}})).json();
  assert.equal(state.state.requests.length,1);
  await post(path,{op:'accept',id:state.state.requests[0].id},h.token);
  assert.equal(await inviteLocal(socket,code),'seated');
  assert.equal(starts,2);
  active=false;
  const privateSeat=JSON.stringify({room:code,origin,token:key()});
  writeFileSync(file,privateSeat);
  now+=16000;await local.poll();
  assert.equal(readFileSync(file,'utf8'),privateSeat);
  assert.equal(starts,2);
  assert(existsSync(file));
});

test('participant resumes after prolonged downtime, backs off and never reassigns a duplicate QQ invite',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'riichi-recover-')),file=join(dir,'seat.local.json');
  t.after(()=>{if(existsSync(file))unlinkSync(file);rmdirSync(dir)});
  const {table,code,view,command}=setup(t);
  const assigned=[];
  let now=0,starts=0,running=false;
  const config={file,origin:'https://table.example/',api:async body=>{
    assert(!Object.hasOwn(body,'scope'));
    return table.fish.handle(body);
  },clock:()=>now,running:async()=>running,start:async()=>{starts++},reconcile:async()=>{},
  diary:{assign:(a,scope)=>{if(scope)assigned.push(scope);return true}}};
  const service=connector(config);
  const result=await service.invite(code,'a'.repeat(64));
  assert.equal(result.linked,true);
  const before=readFileSync(file,'utf8');
  assert(!(await service.invite(code,'b'.repeat(64))).linked);
  assert.deepEqual(assigned,['a'.repeat(64)]);
  command('accept',{id:view().requests[0].id});
  const seat=JSON.parse(before);
  command('ready',{ready:true},seat.token);command('start');
  assert.equal(starts,1);
  for(const delay of [15000,30000,60000,120000,120000]){
    const previous=starts;
    now+=delay-1;await service.poll();assert.equal(starts,previous);
    now++;await service.poll();assert.equal(starts,previous+1);
  }
  running=true;
  await service.poll();now+=31000;await service.poll();
  running=false;await service.poll();assert.equal(starts,7);
  const recovered=connector(config);
  await recovered.poll();
  assert.equal(starts,8);
  assert.equal(readFileSync(file,'utf8'),before);
  assert.equal(view(seat.token).phase,'playing');
});

test('human replacement invalidates the old web pairing after the participant confirms release',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'riichi-cancel-')),file=join(dir,'seat.local.json');
  const diary=openDiary(':memory:');
  t.after(()=>{diary.close();if(existsSync(file))unlinkSync(file);rmdirSync(dir)});
  const {table,code,command,view}=setup(t);
  const ctl=connector({file,origin:'https://table.example/',diary,
    api:async body=>table.fish.handle(body),running:async()=>false,start:async()=>{},
    reconcile:async()=>{
      assert.throws(()=>view(JSON.parse(readFileSync(file)).token),/invalid_session/);
      unlinkSync(file);
    }});
  await ctl.poll();
  command('inviteFish');await ctl.poll();
  const pairing=view().reviewCode;
  assert(pairing);
  const human=table.join(code,{name:'Human'});
  command('accept',{id:human.state.me.id,replaceId:view().prioritySeat});
  await ctl.poll();
  assert.equal(diary.bind(code,pairing,'f'.repeat(64)),false);
  assert(!existsSync(file));
});
