// Run the server in its own process. Client allocations and test fixtures
// do not count against the table host's resident memory.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmdirSync, statSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTableServer } from '../server/http.mjs';

const rooms = 16;
const windows = 48;
const MiB = 1024 * 1024;
const mib = bytes => Number((bytes / MiB).toFixed(1));

async function host(dir) {
  let peak = 0;
  function sample() {
    peak = Math.max(peak, process.memoryUsage.rss(), process.resourceUsage().maxRSS * 1024);
  }
  const app = createTableServer({filename: join(dir, 'test.sqlite'), limit: rooms, fetchAvatar:async()=>null});
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  sample();
  const timer = setInterval(sample, 25);
  const startup = process.memoryUsage.rss();
  process.send({origin: 'http://127.0.0.1:' + app.server.address().port});
  process.once('message', async () => {
    sample();
    clearInterval(timer);
    const bytes = readdirSync(dir).reduce((a, name) => a + statSync(join(dir, name)).size, 0);
    await app.close();
    process.send({startupMiB: mib(startup), peakMiB: mib(peak), diskMiB: mib(bytes)});
    process.disconnect();
  });
}

async function drive(origin) {
  let moves = 0;
  async function http(path, token, body) {
    const response = await fetch(origin + '/api/rooms' + path, {
      method: body ? 'POST' : 'GET',
      headers: {'content-type': 'application/json', ...(token && {authorization: 'Bearer ' + token})},
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(25000),
    });
    assert(response.ok, 'HTTP ' + response.status);
    return response.json();
  }
  async function createRoom() {
    const owner = await http('', null, {name:'host',qq:'10101'});
    const path = '/' + owner.state.code;
    const clients = [owner.token];
    const cmd = (token, body) => http(path + '/command', token, body);
    for (const name of ['a','b','c']) {
      const guest = await http(path + '/join', null, {name,qq:'10202'});
      await cmd(owner.token, {op:'accept', id:guest.state.me.id});
      await cmd(guest.token, {op:'ready', ready:true});
      clients.push(guest.token);
    }
    await cmd(owner.token, {op:'start'});
    const read = async (token, query = '') => (await http(path + query, token)).state;
    let views = await Promise.all(clients.map(token => read(token)));
    return async () => {
      const revision = views[0].revision;
      const observations = clients.map(token => read(token, '?since=' + revision));
      const actions = views.map((state,i) => {
        const turn = state.board.turn;
        if (!turn) return;
        const choice = turn.options.find(o => o.kind === 'pass' || (o.kind === 'discard' && o.drawn)) ?? turn.options[0];
        moves++;
        return cmd(clients[i], {op:'act', turnId:turn.id, actionId:choice.id, requestId:randomUUID()});
      });
      views = (await Promise.all([...observations, ...actions])).slice(0,4);
      assert(views.every(v => v.revision === revision + 1));
    };
  }
  const tables = await Promise.all(Array.from({length:rooms}, createRoom));
  const start = performance.now();
  for (let step=0; step<windows; ++step) await Promise.all(tables.map(play => play()));
  return {rooms, clients: rooms*4, decisions: rooms*windows, moves, elapsedMs: Math.round(performance.now()-start)};
}

if (process.argv[2] === 'host') {
  await host(process.argv[3]);
} else {
  const dir = mkdtempSync(join(tmpdir(), 'fish-load-'));
  const child = fork(fileURLToPath(import.meta.url), ['host', dir], {execArgv:['--max-old-space-size=192']});
  const done = once(child, 'exit');
  const message = () => Promise.race([
    once(child, 'message').then(([msg]) => msg),
    done.then(() => { throw Error('benchmark host exited before sending measurements'); }),
  ]);
  try {
    const {origin} = await message();
    const load = await drive(origin);
    const stats = message();
    child.send('stop');
    const report = await stats;
    assert.equal((await done)[0], 0);
    console.log(JSON.stringify({...load, ...report}, null, 2));
    assert(report.peakMiB > 0 && report.peakMiB < 384, 'resident memory exceeds the test budget');
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await done;
    for (const name of readdirSync(dir)) {
      assert(/^test\.sqlite(-wal|-shm|-journal)?$/.test(name));
      unlinkSync(join(dir, name));
    }
    rmdirSync(dir);
  }
}
