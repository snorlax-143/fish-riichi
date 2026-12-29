// Reproducible visual profile. Local, synthetic view only. No production or saved seats.
import { chromium } from 'playwright-core';
import { once } from 'node:events';
import { createTableServer } from '../server/http.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const app = createTableServer({basePath:'/riichi/'});
app.server.listen(0,'127.0.0.1');
await once(app.server,'listening');
const url = `http://127.0.0.1:${app.server.address().port}/riichi/`;
const out = process.env.SCREENSHOTS;
if (out) mkdirSync(out, {recursive:true});
const seats = ['灯里','白川','夏橙','紫苑'].map((name,i)=>({name,id:String(i),ready:true}));
const tiles = 'm2 m3 m4 m5 m6 p0 p6 p7 s4 s5 s6 z1 z1 m7'.split(' ');
const rivers = [
  'z2 p8 p2 m9 s9 z6 s8 p9 p1 s1 m1 p3 z4',
  'p9 z5 s1 m3 s7 z3 p1 z7 m9 s3 s2 p2 s7',
  's1 z3 m9 z4 p3 p4 m1 z7 z5 s9 p8 z6 s3',
  'm1 z2 p9 s9 m2 m3 m8 z3 z6 m8 s6 p1 m4',
].map(s=>s.split(' '));
const players = seats.map((_,i)=>({seat:i,wind:i,score:25000,riichi:false,discards:rivers[i],melds:[]}));
const events=rivers[0].flatMap((_,j)=>players.map(p=>({kind:'discard',wind:p.wind,tile:p.discards[j]})));
const board={round:0,hand:1,honba:0,sticks:0,remaining:17,serial:53,activeWind:0,wind:0,
  tiles,draw:tiles.at(-1),indicators:['p4'],players,events,outcome:null,
  turn:{id:'profile',deadline:Date.now()+30000,options:tiles.map((tile,i)=>
    ({id:String(i),kind:'discard',tile,drawn:i===13}))}};
const state = {phase:'playing',revision:7,size:4,format:'east',me:seats[0],seats,seat:0,
  code:'135790',host:true,board,now:Date.now()};
let browser;
try {
  browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true});
  const errors=[];
  const page=await browser.newPage({viewport:{width:1320,height:850},locale:'zh-CN'});
  page.on('pageerror', e=>errors.push(e.message));
  page.on('console', m=>{if (m.type()==='error') errors.push(m.text());});
  await page.route('**/*', route=>{
    const path=route.request().url();
    if (!path.startsWith(url)) return route.abort();
    if (!path.includes('/api/')) return route.continue();
    if (path===url+'api/rooms/135790') return route.fulfill({json:{state}});
    if (path.includes('?since=')) return;
    errors.push('unexpected profile request');
    return route.abort();
  });
  await page.addInitScript(mode=>{
    sessionStorage.setItem('fish-riichi-seat-v1/riichi',JSON.stringify({room:'135790',token:'a'.repeat(43)}));
    if (mode) localStorage.setItem('fish-paint-v1',mode);
  },process.env.PAINT_MODE || '');
  await page.goto(url);
  // Only wait for visibility. A retained ElementHandle would keep an entire
  // detached board alive when measuring clients that rebuild after selection.
  await page.locator('.pick.drawn').waitFor();
  await page.evaluate(()=>document.fonts.ready);
  await page.waitForTimeout(950);
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const memory = async()=>{
    await cdp.send('HeapProfiler.collectGarbage');
    const {metrics}=await cdp.send('Performance.getMetrics');
    const m=Object.fromEntries(metrics.map(o=>[o.name,o.value]));
    return {elements:await page.locator('*').count(),nodes:m.Nodes,
      heapKiB:Math.round(m.JSHeapUsedSize/1024),layouts:m.LayoutCount};
  };
  const first=await memory();
  if (out) await page.screenshot({path:join(out,'profile.png')});
  const profile = await page.evaluate(async()=>{
    const costs=[],intervals=[];
    let last,confirm;
    let loading=false;
    const observer=new MutationObserver(()=>{loading=true;});
    observer.observe(document.getElementById('screen'),{attributeFilter:['aria-busy']});
    for(let i=0;i<72;i++){
      const frame=await new Promise(resolve=>requestAnimationFrame(resolve));
      const t=performance.now();
      document.querySelectorAll('.pick')[i%12].click();
      await Promise.resolve();
      const picked=document.querySelector('.pick.selected');
      if (!picked || picked.dataset.index!==String(i%12)) throw Error('selection did not stick');
      const action=document.querySelector('#controls .confirm');
      if(action && (action.dataset.id!==picked.dataset.id || (confirm && action!==confirm)))
        throw Error('changing selection lost the current action');
      confirm=action;
      picked.getBoundingClientRect();
      if(i>=8) {costs.push(performance.now()-t);intervals.push(frame-last);}
      last=frame;
    }
    observer.disconnect();
    if (loading) throw Error('local selection marked the whole table as loading');
    const q = (list,n)=>+list.sort((a,b)=>a-b)[Math.floor(n*list.length)].toFixed(2);
    return {renderer:document.body.dataset.renderer??'DOM', samples:costs.length,
      selectMedianMs:q(costs,.5),selectP95Ms:q(costs,.95),frameMedianMs:q(intervals,.5),frameP95Ms:q(intervals,.95),
      canvasPixels:Array.from(document.querySelectorAll('canvas')).reduce((n,c)=>n+c.width*c.height,0)};
  });
  await page.waitForTimeout(900);
  const last=await memory();
  const report={chromium:browser.version(),viewport:page.viewportSize(),...profile,first,last};
  console.log(JSON.stringify(report,null,2));
  if(out) writeFileSync(join(out,'profile.json'),JSON.stringify(report,null,2)+'\n');
  assert.deepEqual(errors,[]);
  assert(last.nodes < first.nodes+250, 'detached nodes retained after 72 selections');
  assert(last.heapKiB < first.heapKiB+3072, 'unexpected retained heap after 72 selections');
} finally {
  await browser?.close();
  await app.close();
}
