import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import { createTableServer } from '../server/http.mjs';

async function open(t, options = {}) {
  const app = createTableServer({pollMs:2000, fetchAvatar:async()=>null, ...options});
  t.after(() => app.close());
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  const base = 'http://127.0.0.1:' + app.server.address().port;
  async function send(path, {body, token, headers, status = 200} = {}) {
    const result = await fetch(base + path, {
      method: body == null ? 'GET' : 'POST',
      headers: {...(body!=null && {'content-type':'application/json'}), ...(token && {authorization:'Bearer '+token}), ...headers},
      body: typeof body === 'string' ? body : JSON.stringify(body),
      signal:AbortSignal.timeout(8000),
    });
    assert.equal(result.status,status,path + ' status');
    assert.equal(result.headers.get('cache-control'),'no-store');
    assert.equal(result.headers.get('referrer-policy'),'no-referrer');
    if (result.headers.get('content-type').startsWith('application/json')) return result.json();
    return result.text();
  }
  const nextRequest = () => once(app.server,'request');
  return {app,base,send,nextRequest};
}

test('yaku reads only the current seat and a legal selection, without advancing the board',async t=>{
  const {send}=await open(t,{clock:()=>1000});
  const host=await send('/api/rooms',{body:{size:2,qq:'10001'},status:201});
  const room='/api/rooms/'+host.state.code;
  const cmd=(token,op,extra={})=>send(room+'/command',{token,body:{op,...extra}});
  const preview=(token,body,status=200)=>send(room+'/yaku',{token,body,status});
  const guest=await send(room+'/join',{body:{qq:'10002'},status:201});
  assert.equal((await preview(undefined,{},401)).error,'invalid_session');
  assert.equal((await preview(guest.token,{},403)).error,'not_seated');
  assert.equal((await preview(host.token,{},409)).error,'not_playing');
  await cmd(host.token,'accept',{id:guest.state.me.id});
  await cmd(guest.token,'ready',{ready:true});
  await cmd(host.token,'start');
  const seats=await Promise.all([host.token,guest.token].map(async token=>
    ({token,state:(await send(room,{token})).state})));
  const {token,state}=seats.find(x=>x.state.board.turn);
  const other=seats.find(x=>x.token!==token);
  const {serial,turn}=state.board;
  const {id:actionId,tile}=turn.options.find(o=>o.kind==='discard');
  assert.equal((await preview(token,{serial,wind:other.state.board.wind},400)).error,'invalid_request');
  assert.equal((await preview(other.token,{serial,actionId},409)).error,'invalid_action');
  assert.equal((await preview(token,{serial:serial+1},409)).error,'wrong_turn');
  assert.equal((await preview(token,{serial,actionId:'unknown'},409)).error,'invalid_action');
  const p=await preview(token,{serial,actionId});
  assert.equal(p.discard,tile);
  assert(p.shanten>=0 && p.closed);
  const their=await preview(other.token,{serial});
  assert(their.shanten>=0);
  for(const row of [their,p]){
    assert.equal(row.serial,serial);
    assert.doesNotMatch(JSON.stringify(row),/"(turn|tiles|players|events|wall|ura|token|coach|key|_pai)":/);
  }
  assert.deepEqual((await send(room,{token})).state,state);
  await cmd(token,'act',{turnId:turn.id,actionId,requestId:randomUUID()});
  assert.equal((await preview(token,{serial,actionId},409)).error,'wrong_turn');
  await cmd(host.token,'end');
  assert.equal((await preview(token,{serial},409)).error,'not_playing');
});

test('light QQ login is display-only, validation precedes lookup, the number is absent from room data',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'qq-portrait-'));
  const filename=join(dir,'test.sqlite');
  const image=readFileSync(new URL('../web/seats.webp',import.meta.url));
  const lookedUp=[];
  const {base,send,nextRequest}=await open(t,{filename,fishImage:image,
    fetchAvatar:async qq=>{lookedUp.push(qq);return image;}});
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const url='/api/rooms';
  for(const qq of [undefined,null,123456,'012345','1234','1234567890123','1234@x','12345&x=1','https://localhost/']){
    assert.equal((await send(url,{body:{qq,kind:'external'},status:400})).error,'invalid_qq');
  }
  const qq='876543210';
  assert.equal((await send(url,{body:{name:'user'+qq,qq},status:400})).error,'name_contains_qq');
  assert.deepEqual(lookedUp,[]);
  const host=await send(url,{body:{size:2,qq:' ８７６５４３２１０ '},status:201});
  assert.equal(host.state.me.name,'牌友·3210');
  assert(!JSON.stringify(host).includes(qq));
  assert.deepEqual(lookedUp,[qq]);
  for(const id of [host.state.me.id,'fish']){
    const response=await fetch(base+'/api/avatars/'+id);
    assert.equal(response.headers.get('content-type'),'image/webp');
    assert.match(response.headers.get('cache-control'),/private/);
    assert.equal(response.headers.get('cross-origin-resource-policy'),'same-origin');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),image);
  }
  await send('/api/avatars/'+qq,{status:404});
  const room=url+'/'+host.state.code;
  const cmd=(token,op,status=200,extra={})=>send(room+'/command',{token,body:{op,...extra},status});
  await send(room+'/join',{body:{name:'guest'},status:400});
  const guest=await send(room+'/join',{body:{name:'guest',qq},status:201});
  assert.notEqual(guest.token,host.token);
  assert.notEqual(guest.state.me.id,host.state.me.id);
  assert.equal(guest.state.phase,'pending');
  await cmd(host.token,'accept',200,{id:guest.state.me.id});
  await cmd(guest.token,'ready',200,{ready:true});
  const {state}=await cmd(host.token,'start');
  assert.equal((await cmd(guest.token,'end',403)).error,'host_only');
  const received=nextRequest();
  const poll=send(room+'?since='+state.revision,{token:guest.token});
  await received;
  const stop=await cmd(host.token,'end');
  assert.equal(stop.state.final.endedEarly,true);
  assert.deepEqual((await poll).state.final,stop.state.final);
  const db=new DatabaseSync(filename,{readOnly:true});
  try {
    assert(!db.prepare('SELECT body FROM rooms').get().body.includes(qq));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM portraits').get().n,2);
  } finally {db.close()}
});

test('images never block admission, non-images fall back locally, and rejected or expired photos disappear',async t=>{
  let resolve, now=1000;
  const blocked=new Promise(done=>resolve=done);
  const {base,send}=await open(t,{clock:()=>now,fetchAvatar:async qq=>{
    if(qq==='10101')return blocked;
    if(qq==='10102')throw Error('offline');
    return Buffer.from('<svg onload="unsafe">');
  }});
  const host=await send('/api/rooms',{body:{qq:'10101'},status:201});
  resolve(Buffer.alloc(65537));
  const room='/api/rooms/'+host.state.code;
  const photo=p=>'/api/avatars/'+p.state.me.id;
  const a=await send(room+'/join',{body:{qq:'10102'},status:201});
  const b=await send(room+'/join',{body:{qq:'10103'},status:201});
  for(const p of [host,a,b]){
    const res=await fetch(base+photo(p));
    assert.equal(res.headers.get('content-type'),'image/svg+xml');
    assert(!/unsafe/.test(await res.text()));
  }
  await send(room+'/command',{token:host.token,body:{op:'reject',id:a.state.me.id}});
  await send(photo(a),{status:404});
  await send(room+'/command',{token:b.token,body:{op:'leave'}});
  await send(photo(b),{status:404});
  now+=15*60_000;
  await send(photo(host),{status:404});
  await send(room,{token:host.token,status:404});
});

test('static whitelist, local origin, private data and request size checks', async t => {
  const {base, send} = await open(t);
  assert.match(await send('/?room=123456'),/大肥鱼雀室/);
  assert.deepEqual(await send('/healthz'),{ok:true});
  for (const path of ['/server/platform.mjs','/.git/config','/.data/rooms.sqlite','/bridge/stdio.mjs','/api/rooms']) {
    assert.deepEqual(await send(path,{status:404}),{error:'not_found'});
  }
  const rooms='/api/rooms';
  for (const [body,status,expected] of [['[1]',400,'invalid_request'],['null',400,'invalid_request'],
    ['{',400,'invalid_json'],['a'.repeat(2049),413,'too_large']]) {
    assert.equal((await send(rooms,{body,status})).error,expected);
  }
  assert.equal((await send(rooms,{body:'{}',headers:{'content-type':'text/plain'},status:415})).error,'json_required');
  assert.equal((await send(rooms,{body:{qq:'10101',name:'X'},headers:{origin:'https://other.example'},status:403})).error,'invalid_origin');
  const data=await send(rooms,{body:{qq:'10101',name:'X'},headers:{origin:base},status:201});
  const path=rooms+'/'+data.state.code;
  assert.equal((await send(path+'?token='+data.token,{status:401})).error,'invalid_session');
  assert.equal((await send(path,{token:'x'.repeat(43),status:401})).error,'invalid_session');
  assert.deepEqual((await send(path,{token:data.token})).state.seats, data.state.seats);
  assert.throws(()=>createTableServer({origin:'http://example.org'}),/HTTPS/);
  assert.throws(()=>createTableServer({origin:'https://example.org/play'}),/HTTPS/);
});

test('long polls wake on approval and recheck identity after revocation', async t => {
  const {send,nextRequest} = await open(t);
  const owner = await send('/api/rooms',{body:{qq:'10101',name:'A'},status:201});
  const path = '/api/rooms/'+owner.state.code;
  const guest = await send(path+'/join',{body:{qq:'10101',name:'B'},status:201});
  const id = guest.state.me.id;
  const cmd = op=>send(path+'/command',{token:owner.token,body:{op,id}});
  const wait = (state,status=200)=>send(path+'?since='+state.revision,{token:guest.token,status});
  const first=nextRequest();
  const pending=wait(guest.state);
  await first;
  await cmd('accept');
  const {state}=await pending;
  assert.equal(state.phase,'lobby');
  assert.equal(state.seat,1);
  assert(!state.requests);
  const second=nextRequest();
  const revoked=wait(state,401);
  await second;
  await cmd('remove');
  assert.deepEqual(await revoked,{error:'invalid_session'});
});

test('per-seat wait limit and graceful shutdown release every open poll', async t => {
  const {app,send,nextRequest}=await open(t);
  const {state,token}=await send('/api/rooms',{body:{qq:'10101',name:'A'},status:201});
  const path='/api/rooms/'+state.code+'?since='+state.revision;
  const polls=[];
  for (let i=0;i<2;++i) {
    const incoming=nextRequest();
    polls.push(send(path,{token,status:503}));
    await incoming;
  }
  assert.equal((await send(path,{token,status:429})).error,'too_many_waits');
  await app.close();
  for(const p of polls) assert.deepEqual(await p,{error:'restarting'});
});

test('room capacity applies before an extra owner can join and is freed on dissolution', async t => {
  const {send}=await open(t,{limit:1});
  const {state,token}=await send('/api/rooms',{body:{qq:'10101',name:'A'},status:201});
  assert.equal((await send('/api/rooms',{body:{qq:'10101',name:'B'},status:503})).error,'capacity');
  const path='/api/rooms/'+state.code;
  assert.equal((await send(path+'/command',{token,body:{op:'leave'}})).status,'left');
  assert.equal((await send(path,{token,status:404})).error,'room_gone');
  assert.equal((await send('/api/rooms',{body:{qq:'10101',name:'B'},status:201})).state.phase,'lobby');
});

test('turn wait skips unrelated draws and returns only this participant’s options', async t => {
  const {send,nextRequest}=await open(t,{pollMs:5000,clock:()=>1000});
  const host=await send('/api/rooms',{body:{qq:'10101',name:'owner'},status:201});
  const path='/api/rooms/'+host.state.code;
  const tokens=[host.token];
  const cmd=(token,body)=>send(path+'/command',{token,body});
  for (const name of ['A','B','C']) {
    const {state,token}=await send(path+'/join',{body:{name,qq:'10202'},status:201});
    tokens.push(token);
    await cmd(host.token,{op:'accept',id:state.me.id});
    await cmd(token,{op:'ready',ready:true});
  }
  await cmd(host.token,{op:'start'});
  const read=async()=>Promise.all(tokens.map(async token=>({token,view:(await send(path,{token})).state})));
  const move=async ({token,view})=>{
    const {turn}=view.board;
    const opt=turn.options.find(o=>o.kind==='pass'||(o.kind==='discard'&&o.drawn))??turn.options[0];
    return cmd(token,{op:'act',turnId:turn.id,actionId:opt.id,requestId:randomUUID()});
  };
  const dealer=(await read()).find(c=>c.view.board.turn);
  const wait=()=>send(path+'?until=turn',{token:dealer.token});
  assert.equal((await wait()).state.board.turn.id,dealer.view.board.turn.id);
  await move(dealer);
  const incoming=nextRequest();
  const answer=wait();
  await incoming;
  let next;
  for(let i=0;i<10;i++) {
    const players=await read();
    next=players.find(p=>p.token===dealer.token).view;
    if(next.board.turn) break;
    for (const p of players.filter(p=>p.view.board.turn)) await move(p);
  }
  assert(next.board.turn);
  assert.deepEqual((await answer).state,next);
});

test('isolated subpath serves assets and APIs, preserves invite, rejects aliases and cross-site access', async t => {
  const {base,send}=await open(t,{basePath:'/riichi/'});
  const r=await fetch(base+'/riichi?room=123456&ignored=1',{redirect:'manual'});
  assert.equal(r.status,308);
  assert.equal(r.headers.get('location'),'/riichi/?room=123456');
  const html=await send('/riichi/');
  assert.match(html,/src="\.\/app\.mjs"/);
  assert.match(html,/href="\.\/table\.css"/);
  assert.doesNotMatch(html,/(src|href)="\//);
  assert.deepEqual(await send('/riichi/healthz'),{ok:true});
  for (const other of ['/','/healthz','/riichi-other/','/riichi/../api/rooms','/riichi//healthz']) {
    assert.equal((await send(other,{status:404})).error,'not_found');
  }
  assert.throws(()=>createTableServer({basePath:'//other/'}), /BASE_PATH/);
  assert.throws(()=>createTableServer({basePath:'/../'}), /BASE_PATH/);
  const room=await send('/riichi/api/rooms',{body:{qq:'10101',name:'Guest'},status:201,headers:{origin:base}});
  assert.equal((await send('/riichi/api/rooms/'+room.state.code,{token:room.token})).state.me.name,'Guest');
  const bad=await send('/riichi/api/rooms',{body:{qq:'10101',name:'Guest'},headers:{origin:'https://other.example'},status:403});
  assert.equal(bad.error,'invalid_origin');
});

test('proxy lobby limit is per address; reject missing or chained addresses and expire creation quota',async t=>{
  let now=1000;
  const {send}=await open(t,{trustProxy:true,clock:()=>now});
  const create=(ip,status)=>send('/api/rooms',{body:{qq:'10101',name:'owner'},status,headers:ip?{'x-real-ip':ip}:{}});
  assert.equal((await create('',403)).error,'invalid_proxy');
  assert.equal((await create('192.0.2.1, 192.0.2.5',403)).error,'invalid_proxy');
  const owner=await create('192.0.2.1',201);
  for (let i=0;i<3;i++) await create('192.0.2.1',201);
  assert.equal((await create('192.0.2.1',429)).error,'creation_limit');
  await create('192.0.2.2',201);
  await send('/api/rooms/'+owner.state.code+'/join',{body:{qq:'10101',name:'peer'},headers:{'x-real-ip':'192.0.2.1'},status:201});
  now+=900001;
  await create('192.0.2.1',201);
});
