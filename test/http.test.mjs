import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createTableServer } from '../server/http.mjs';

async function open(t, options = {}) {
  const app = createTableServer({pollMs:2000, ...options});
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
  assert.equal((await send(rooms,{body:{name:'X'},headers:{origin:'https://other.example'},status:403})).error,'invalid_origin');
  const data=await send(rooms,{body:{name:'X'},headers:{origin:base},status:201});
  const path=rooms+'/'+data.state.code;
  assert.equal((await send(path+'?token='+data.token,{status:401})).error,'invalid_session');
  assert.equal((await send(path,{token:'x'.repeat(43),status:401})).error,'invalid_session');
  assert.deepEqual((await send(path,{token:data.token})).state.seats, data.state.seats);
  assert.throws(()=>createTableServer({origin:'http://example.org'}),/HTTPS/);
  assert.throws(()=>createTableServer({origin:'https://example.org/play'}),/HTTPS/);
});

test('long polls wake on approval and recheck identity after revocation', async t => {
  const {send,nextRequest} = await open(t);
  const owner = await send('/api/rooms',{body:{name:'A'},status:201});
  const path = '/api/rooms/'+owner.state.code;
  const guest = await send(path+'/join',{body:{name:'B'},status:201});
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
  const {state,token}=await send('/api/rooms',{body:{name:'A'},status:201});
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
  const {state,token}=await send('/api/rooms',{body:{name:'A'},status:201});
  assert.equal((await send('/api/rooms',{body:{name:'B'},status:503})).error,'capacity');
  const path='/api/rooms/'+state.code;
  assert.equal((await send(path+'/command',{token,body:{op:'leave'}})).status,'left');
  assert.equal((await send(path,{token,status:404})).error,'room_gone');
  assert.equal((await send('/api/rooms',{body:{name:'B'},status:201})).state.phase,'lobby');
});

test('turn wait skips unrelated draws and returns only this participant’s options', async t => {
  const {send,nextRequest}=await open(t,{pollMs:5000,clock:()=>1000});
  const host=await send('/api/rooms',{body:{name:'owner'},status:201});
  const path='/api/rooms/'+host.state.code;
  const tokens=[host.token];
  const cmd=(token,body)=>send(path+'/command',{token,body});
  for (const name of ['A','B','C']) {
    const {state,token}=await send(path+'/join',{body:{name},status:201});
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
  const room=await send('/riichi/api/rooms',{body:{name:'Guest'},status:201,headers:{origin:base}});
  assert.equal((await send('/riichi/api/rooms/'+room.state.code,{token:room.token})).state.me.name,'Guest');
  const bad=await send('/riichi/api/rooms',{body:{name:'Guest'},headers:{origin:'https://other.example'},status:403});
  assert.equal(bad.error,'invalid_origin');
});

test('proxy lobby limit is per address; reject missing or chained addresses and expire creation quota',async t=>{
  let now=1000;
  const {send}=await open(t,{trustProxy:true,clock:()=>now});
  const create=(ip,status)=>send('/api/rooms',{body:{name:'owner'},status,headers:ip?{'x-real-ip':ip}:{}});
  assert.equal((await create('',403)).error,'invalid_proxy');
  assert.equal((await create('192.0.2.1, 192.0.2.5',403)).error,'invalid_proxy');
  const owner=await create('192.0.2.1',201);
  for (let i=0;i<3;i++) await create('192.0.2.1',201);
  assert.equal((await create('192.0.2.1',429)).error,'creation_limit');
  await create('192.0.2.2',201);
  await send('/api/rooms/'+owner.state.code+'/join',{body:{name:'peer'},headers:{'x-real-ip':'192.0.2.1'},status:201});
  now+=900001;
  await create('192.0.2.1',201);
});
