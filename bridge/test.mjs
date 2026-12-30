import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createTableServer } from '../server/http.mjs';

const generator = fileURLToPath(new URL('./dsh-overlay.mjs', import.meta.url));
const entrypoint = fileURLToPath(new URL('./stdio.mjs', import.meta.url));

function overlay(origin, path) {
  const output = execFileSync(process.execPath, [generator, origin, path], {encoding:'utf8'});
  const [{insert:[entry]}] = JSON.parse(output);
  assert.equal(entry.name, '@deepseek-ai/dsh-mcp-client');
  assert.equal(entry.config.serverName, 'fish_riichi');
  assert.equal(entry.config.transport, 'stdio');
  assert.deepEqual(entry.config.args, [entrypoint]);
  assert.equal(entry.config.command,process.execPath);
  assert.deepEqual(entry.config.env, {RIICHI_ORIGIN:origin, RIICHI_SESSION_FILE:path});
  return entry.config;
}

test('DSH overlay requires a table origin and a separate private seat file', () => {
  const file = join(tmpdir(),'fish-example.local.json');
  overlay('https://riichi.example',file);
  overlay('https://riichi.example/riichi/',file);
  for (const [origin,path] of [
    ['https://riichi.example/riichi/?room=123456',file], ['https://riichi.example//',file],
    ['http://riichi.example',file], ['https://riichi.example/api',file],
    ['https://riichi.example','relative.json'], ['https://riichi.example',entrypoint],
  ]) {
    const result = spawnSync(process.execPath,[generator,origin,path],{encoding:'utf8'});
    assert.notEqual(result.status,0);
    assert.equal(result.stdout,'');
  }
});

test('only the local DSH bridge augments turns of the ticketed fish seat',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'fish-coach-'));
  const file=join(dir,'seat.local.json');
  const fishKey=randomBytes(32).toString('base64url');
  const app=createTableServer({fishKey,fetchAvatar:async()=>null,clock:()=>10000,basePath:'/table/'});
  const client=new Client({name:'fish-test',version:'1.0.0'});
  t.after(async()=>{
    await client.close();
    await app.close();
    if(existsSync(file))unlinkSync(file);
    rmdirSync(dir);
  });
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  const origin='http://127.0.0.1:'+app.server.address().port+'/table/';
  async function api(path,token,body){
    const response=await fetch(origin+'api/'+path,{
      headers:{'content-type':'application/json',...(token&&{authorization:'Bearer '+token})},
      method:body?'POST':'GET',body:body&&JSON.stringify(body),
    });
    assert(response.ok);
    return response.json();
  }
  const host=await api('rooms',null,{size:2,qq:'10001'});
  const path='rooms/'+host.state.code;
  const act=body=>api(path+'/command',host.token,body);
  await api('fish',fishKey,{op:'poll'});
  await act({op:'inviteFish'});
  const {assignment:a}=await api('fish',fishKey,{op:'poll'});
  writeFileSync(file,JSON.stringify({origin,room:a.code,token:a.token,ticket:a.ticket}),{mode:0o600});
  const {command,args,env}=overlay(origin,file);
  await client.connect(new StdioClientTransport({command,args,env,stderr:'pipe'}));
  const call=async(name,args={})=>{
    const data=await client.callTool({name:'riichi_'+name,arguments:args});
    assert(!data.isError);
    return JSON.parse(data.content[0].text);
  };
  await call('ready',{ready:true});
  const {state}=await act({op:'start'});
  if(state.board.turn){
    const turn=state.board.turn;
    const move=turn.options.find(o=>o.kind==='discard' && o.drawn);
    await act({op:'act',turnId:turn.id,actionId:move.id,requestId:randomUUID()});
  }
  const fish=await call('state'),turn=fish.board.turn;
  assert.equal(fish.me.fish,true);
  assert(turn && fish.board.coach?.length>0);
  assert.equal((await call('wait_turn')).board.coach,fish.board.coach);
  for(const token of [host.token,a.token]){
    const view=await api(path,token);
    assert(!view.state.board.coach);
  }
  const selected=turn.options.find(o=>o.kind==='pass')??turn.options[0];
  const result=await call('act',{turnId:turn.id,actionId:selected.id,goal:'shape',requestId:randomUUID()});
  assert.equal(result.status,'accepted');
  if(result.state.board.turn && !result.state.board.outcome)assert(result.state.board.coach);
  await act({op:'end'});
  assert.equal((await call('state')).phase,'finished');
});

test('one external stdio participant, three web seats, reconnect and finish an east match', {timeout: 120000}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'fish-stdio-'));
  const file = join(dir, 'seat.local.json');
  const app = createTableServer({fetchAvatar:async()=>null,clock: () => 10000, pollMs: 2500, basePath:'/riichi/'});
  let client;
  t.after(async () => {
    await client?.close();
    await app.close();
    if (existsSync(file)) unlinkSync(file);
    rmdirSync(dir);
  });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = 'http://127.0.0.1:' + app.server.address().port + '/riichi/';
  const {command:executable,args,env} = overlay(origin,file);
  async function connect() {
    const transport = new StdioClientTransport({
      command: executable, args, env, stderr: 'pipe',
    });
    client = new Client({name: 'riichi-integration', version: '1.0.0'});
    await client.connect(transport);
  }
  async function call(name, args = {}, error = '') {
    const answer = await client.callTool({name: 'riichi_' + name, arguments: args});
    const data = answer.content[0].text;
    assert.doesNotMatch(data, /"(token|reply|receipts|_pai|_paipu|key)":/);
    if (error) {
      assert(answer.isError);
      assert.equal(JSON.parse(data).error, error);
    } else assert(!answer.isError, data.slice(0, 80));
    return JSON.parse(data);
  }
  async function http(path, token, body) {
    const response = await fetch(origin + 'api/rooms' + path, {
      method: body ? 'POST' : 'GET',
      headers: {'content-type': 'application/json', ...(token && {authorization: 'Bearer ' + token})},
      body: body && JSON.stringify(body),
    });
    assert(response.ok, 'HTTP ' + response.status);
    return response.json();
  }
  const host = await http('', null, {name: 'Host',qq:'10101'});
  const room = host.state.code;
  const web = [host.token];
  const command = (token, body) => http('/' + room + '/command', token, body);
  const approve = id => command(host.token, {op: 'accept', id});
  await connect();
  const names = (await client.listTools()).tools.map(t => t.name).sort();
  assert.deepEqual(names, ['act','join','leave','ready','result','state','wait_turn'].map(n => 'riichi_' + n));
  await call('state', {}, 'not_joined');
  const pending = await call('join', {room, name: 'Guest'});
  assert.equal(pending.phase, 'pending');
  assert.equal(pending.me.kind, 'external');
  assert(!pending.board && !pending.seats);
  await call('ready', {ready: true}, 'not_seated');
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o077, 0);
  const wake = call('wait_turn');
  await approve(pending.me.id);
  assert.equal((await wake).phase, 'lobby');
  assert.equal((await call('ready', {ready: true})).me.ready, true);

  for (const name of ['One','Two']) {
    const guest = await http('/' + room + '/join', null, {name,qq:'10202'});
    await approve(guest.state.me.id);
    await command(guest.token, {op: 'ready', ready: true});
    web.push(guest.token);
  }
  await command(host.token, {op: 'start'});
  const before = await call('state');
  assert.equal(before.phase, 'playing');
  await call('leave', {}, 'already_started');
  await client.close();
  await connect();
  assert.deepEqual(await call('state'), before);
  let moves = 0, windows = 0;
  const read = async token => (await http('/' + room, token)).state;
  for (; windows < 4000; windows++) {
    const [external, ...players] = await Promise.all([call('state'), ...web.map(read)]);
    if (external.phase === 'finished') {
      const report = await call('result');
      assert.deepEqual(report.final, players[0].final);
      assert.deepEqual(report.final.rank.slice().sort(), [1,2,3,4]);
      assert.equal(report.final.scores.reduce((a,b) => a+b), 100000);
      break;
    }
    assert([external,...players].some(p => p.board.turn));
    for (const [i, state] of [external,...players].entries()) {
      const turn = state.board.turn;
      if (!turn) continue;
      // Exercise the protocol, without a strategy or a production autoplayer.
      const action = turn.options.find(o => o.kind === 'pass' || (o.kind === 'discard' && o.drawn)) ?? turn.options[0];
      const args = {turnId: turn.id, actionId: action.id, requestId: randomUUID()};
      if (i === 0) {
        if (!moves) {
          assert.equal((await call('wait_turn')).board.turn.id, turn.id);
          await call('act', {...args, actionId:'999'}, 'invalid_action');
        }
        const result=await call('act', {...args,goal:'speed'});
        assert.equal(result.status, 'accepted');
        assert.deepEqual(result.decision,{turnId:turn.id,actionId:action.id,goal:'speed'});
        if (!moves) {
          const replay=await call('act',{...args,goal:'defend'});
          assert.equal(replay.status,'duplicate');
          assert(!replay.decision);
        }
        moves++;
      } else {
        assert.equal((await command(web[i-1], {op: 'act', ...args})).status, 'accepted');
      }
    }
  }
  assert(windows < 4000 && moves > 0);
  t.diagnostic('decision windows ' + windows + ', external moves ' + moves);
  await call('leave');
  await call('state', {}, 'not_joined');
  assert.deepEqual(readdirSync(dir), []);
});
