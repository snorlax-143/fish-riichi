import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { callName, cueFor, limitName } from '../web/scene.mjs';
import { frame } from '../web/showcase.mjs';
import { faceIndex, label, matchingFaces } from '../web/tiles.mjs';
import { createTableServer } from '../server/http.mjs';

test('all 34 faces and three red fives have distinct atlas cells, including draw markers',()=>{
  assert.equal(faceIndex.size,37);
  assert.equal(new Set(faceIndex.values()).size,37);
  assert.equal(label('s0_*'),'赤五条');
  assert.equal(label('z4-'),'北');
  assert.equal(label('_'),'暗牌');
  for(const [key,index] of faceIndex){
    assert(index>=0 && index<40);
    assert(!label(key).includes('undefined'));
  }
});
test('public matches combine red fives without revealing backs or mixing suits',()=>{
  for(const suit of 'mps') for(const five of '05'){
    assert.deepEqual(matchingFaces(suit+five+'_*'),[suit+'5',suit+'0']);
  }
  assert.deepEqual(matchingFaces('z5'),['z5']);
  assert.deepEqual(matchingFaces('s3-'),['s3']);
  for(const v of ['_',undefined,'z0']) assert.deepEqual(matchingFaces(v),[]);
});
test('only new public events replay, including calls with red fives and double ron',()=>{
  assert.deepEqual(['p340-','p505+','z1111','m555-0','s5555='].map(callName),['吃','碰','杠','杠','杠']);
  const init={...frame(0),code:'135790'};
  assert.equal(cueFor(init,undefined),null);
  assert.deepEqual(cueFor(init,{phase:'lobby'}),{kind:'deal'});
  for(const [i,kind] of ['deal','discard','meld','discard','discard','discard','riichi','discard','discard','discard','tsumo'].entries()){
    const now=frame(i);
    assert.equal(cueFor(now,i?frame(i-1):undefined).kind,kind);
    assert.equal(cueFor(now,frame(i)),null);
  }
  assert.equal(cueFor(frame(8),frame(1)),null);
  const a=frame(10),b=frame(10);
  a.board.outcome={type:'ron',winner:1};
  b.board.outcome={type:'ron',winner:2};
  b.board.serial++;
  assert.deepEqual(cueFor(b,a),{kind:'ron',wind:2});
  assert.equal(cueFor(frame(0),b).kind,'deal');
});
test('forced draws land on the correct river without stealing a riichi announcement',()=>{
  const before=frame(5),now=frame(6);
  for(let wind=1;wind<4;wind++) now.board.events.push({kind:'discard',wind,tile:'p1_',autoRiichi:true});
  assert.deepEqual(cueFor(now,before),{kind:'discard',tile:'p1_',wind:3,autoRiichi:true,declaration:0});
  now.board.serial++;
  assert.equal(cueFor(now,before),null);
});
test('limit captions use base points and the actual dealer, never the collected deposits',()=>{
  const checks=[[7700,''],[8000,'满贯'],[12000,'跳满'],[16000,'倍满'],[24000,'三倍满'],[32000,'累计役满']];
  for(const [value,name] of checks) {
    assert.equal(limitName({winner:1,value}),name);
    assert.equal(limitName({winner:0,value:value*1.5}),name);
  }
  assert.equal(limitName({winner:0,yakuman:2,value:96000}),'2 倍役满');
  const end=frame(10).board;
  assert.equal(end.players.reduce((sum,p)=>sum+p.score+end.outcome.delta[p.wind],0),100000);
  assert.equal(end.outcome.han,end.outcome.yaku.reduce((n,y)=>n+y.han,0));
  assert.equal(limitName(end.outcome),'跳满');
});
test('the public bundle is bounded, self-hosted, revalidated and mounted under the same subpath',async t=>{
  const app=createTableServer({basePath:'/table/'});
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  t.after(()=>app.close());
  const base='http://127.0.0.1:'+app.server.address().port+'/table/';
  const dir=new URL('../web/',import.meta.url);
  let bytes=0,wire=0;
  const sizes={};
  for(const file of readdirSync(dir)) {
    const path=file==='index.html'?'':file;
    const res=await fetch(base+path,{headers:{'accept-encoding':'gzip'}});
    assert.equal(res.status,200,file);
    const data=Buffer.from(await res.arrayBuffer());
    assert(data.equals(readFileSync(new URL(file,dir))),file);
    bytes+=data.length;
    sizes[file]=Number(res.headers.get('content-length'));
    wire+=sizes[file];
    assert.match(res.headers.get('content-security-policy'),/font-src 'self'/);
    if (!path) {
      assert.equal(res.headers.get('cache-control'),'no-store');
      continue;
    }
    assert.equal(res.headers.get('cache-control'),'private, no-cache');
    if(file.endsWith('.webp')) {
      assert.equal(res.headers.get('content-type'),'image/webp');
      assert.equal(data.toString('ascii',8,12),'WEBP');
    }
    if(file.endsWith('.woff2')) assert.equal(data.toString('ascii',0,4),'wOF2');
    const tag=res.headers.get('etag');
    assert(tag);
    const unchanged=await fetch(base+path,{headers:{'if-none-match':tag}});
    assert.equal(unchanged.status,304);
    assert.equal((await unchanged.arrayBuffer()).byteLength,0);
  }
  const plain=await fetch(base+'table.css',{headers:{'accept-encoding':'gzip;q=0, identity'}});
  assert.equal(plain.headers.get('content-encoding'),null);
  assert((await plain.text()).includes('.tableView'));
  const entry=['index.html','table.css','yaku.css','app.mjs','seat.mjs','scene.mjs','tiles.mjs','brush.woff2','fish.svg','harbor.webp']
    .reduce((sum,f)=>sum+sizes[f],0);
  t.diagnostic(JSON.stringify({bytes,wire,entry}));
  assert(entry<300*1024,'home budget exceeded');
  assert(wire<600*1024,'transfer budget exceeded');
  assert(bytes<700*1024,'public assets budget exceeded');
  const health=await fetch(base+'healthz');
  assert.equal(health.headers.get('cache-control'),'no-store');
  assert.equal(health.headers.get('etag'),null);
  await health.json();
});
