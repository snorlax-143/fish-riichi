// All scenes run on an ephemeral loopback origin. Synthetic preview frames
// never connect to a room or an external participant.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { once } from 'node:events';
import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createTableServer } from '../server/http.mjs';
import { frame } from '../web/showcase.mjs';
import { checkLayout } from './layout.mjs';

const out=process.env.SCREENSHOTS;
if (out) mkdirSync(out,{recursive:true});
const app=createTableServer({basePath:'/riichi/'});
app.server.listen(0,'127.0.0.1');
await once(app.server,'listening');
const base=`http://127.0.0.1:${app.server.address().port}/riichi/`;
const sizes=[[320,568],[360,780],[390,844],[430,932],[667,375],[844,390],[915,412],
  [768,1024],[820,1180],[1024,600],[1280,720],[1320,850],[1920,1080],[2560,1440]];
let browser, page;
const errors=[],requests=new Set();
const shot=async name=>{
  if(out) await page.screenshot({path:join(out,name+'.png'),fullPage:true});
};
const op=async name=>page.locator('[data-op="'+name+'"]').click();
// Pause through the real control as soon as the first scene is interactive.
// Waiting for a separate Playwright click can take longer than the opening
// scene on a machine compiling WebGL shaders in software.
function armPause() {
  const observer=new MutationObserver(()=>{
    const button=document.querySelector('.cinema [data-op=pause]');
    if (!button || button.closest('[aria-busy=true]')) return;
    observer.disconnect();
    if (button.textContent==='暂停') button.click();
  });
  observer.observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-busy']});
}
async function checkPaused(){
  await page.locator('.cinema [data-op=pause]').filter({hasText:'播放'}).waitFor();
  assert.match(await page.locator('.cinema span').innerText(),/^01 \/ 11/);
}
// The public call only lasts a second. Hold it at full size on both fast
// hardware and CI, then compare the displayed meld with the table below it.
async function watchCall(){
  await page.evaluate(()=>{
    const observer=new MutationObserver(()=>{
      const call=document.querySelector('.banner.call[data-cue=meld]');
      if(!call) return;
      observer.disconnect();
      for(const a of call.getAnimations({subtree:true})) {a.pause();a.currentTime=430;}
    });
    observer.observe(document.querySelector('#screen'),{childList:true,subtree:true});
  });
}
async function checkCall(portrait,name){
  const call=page.locator('.banner.call');
  assert.equal(await call.locator('.portrait.face'+portrait).count(),1);
  assert.equal(await call.locator('.meld').innerHTML(),await page.locator('.melds.rightSeat .meld').last().innerHTML());
  assert(await call.evaluate(el=>{
    const r=el.getBoundingClientRect();
    return el.scrollWidth<=el.clientWidth+1 && Array.from(document.querySelectorAll('.chair strong')).every(score=>{
      const s=score.getBoundingClientRect();
      return r.bottom<=s.top || s.bottom<=r.top || r.right<=s.left || s.right<=r.left;
    });
  }),'call covers scores or clips its meld');
  await shot(name);
  await call.evaluate(el=>el.getAnimations({subtree:true}).forEach(a=>a.play()));
}
async function checkInk(){
  // Render all faces, including ones missing from the sample hands. Leave
  // a clear band around the pip art for the bevel and the atlas mipmaps.
  const result=await page.evaluate(async()=>{
    const {makeAtlas,faceIndex,tile}=await import('./tiles.mjs');
    const atlas=makeAtlas();
    const {data,width,height}=atlas.getContext('2d').getImageData(0,0,atlas.width,atlas.height);
    const w=width/8,h=height/5,issues=[],art=new Set();
    for(const [key,index] of faceIndex){
      tile(key);
      const symbol=document.getElementById('ink-'+key);
      art.add(symbol.innerHTML);
      let margin=Infinity;
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const offset=(Math.floor(index/8)*h+y)*width+(index%8)*w+x;
        if(data[offset*4+3]>64)margin=Math.min(margin,x,y,w-1-x,h-1-y);
      }
      if(!isFinite(margin) || ('ps'.includes(key[0]) && margin<5)) issues.push(key);
    }
    return {distinct:art.size,issues,layers:document.querySelectorAll('symbol[id^="ink-"]>*').length};
  });
  assert.deepEqual(result.issues,[],'missing or clipped ink in the tile atlas');
  assert.equal(result.distinct,37);
  assert(result.layers<=150,'group repeated paths by color in the lightweight set');
}
const resize=async (width,height)=>{
  await page.setViewportSize({width,height});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
};
const settings=async action=>{
  await page.locator('#settings').click();
  await action();
  await page.locator('#preferences button').click();
};
async function checkHand(wide) {
  const {width,rows}=await page.evaluate(()=>{
    const rects=[...document.querySelectorAll('.pick')].map(el=>el.getBoundingClientRect());
    return {width:rects[0].width,rows:new Set(rects.map(r=>r.top)).size};
  });
  assert.equal(rows,wide?2:1);
  assert(wide?width>=40:width<30);
  await checkLayout(page);
}
async function checkReentry() {
  const cdp=await page.context().newCDPSession(page);
  const sample=async()=>{
    await cdp.send('HeapProfiler.collectGarbage');
    return cdp.send('Memory.getDOMCounters');
  };
  let first;
  for(let n=0;n<5;n++){
    await page.evaluate(armPause);
    await op('preview');
    await checkPaused();
    // Use locator waits so the test never pins the old table via an element handle.
    await page.locator('.painted').waitFor();
    await op('exitPreview');
    await page.locator('#entry').waitFor();
    assert.equal(await page.locator('canvas,.tableView,.portraitsReady').count(),0);
    if(n===1) first=await sample();
  }
  const last=await sample();
  await cdp.detach();
  assert(last.nodes<first.nodes+200,'retained table after leaving preview');
  assert(last.jsEventListeners<first.jsEventListeners+5,'retained listeners after leaving preview');
}
async function open(opts={}){
  page=await browser.newPage({viewport:{width:1320,height:850},locale:'zh-CN',...opts});
  await page.addInitScript(armPause);
  page.setDefaultTimeout(8000);
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',msg=>{if (msg.type()==='error') errors.push(msg.text());});
  page.on('response',response=>{if(response.status()>=400) errors.push('HTTP '+response.status());});
  await page.route('**/*',route=>{
    const url=route.request().url();
    if (!url.startsWith(base) || url.includes('/api/')) {
      errors.push('non-static request during preview');
      return route.abort();
    }
    requests.add(url.slice(base.length));
    return route.continue();
  });
}
try {
  // The software backend exercises the exact same shader in GPU-less CI.
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,
    args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
  await open();
  await page.addInitScript(()=>{
    const gl=WebGL2RenderingContext.prototype;
    const draw=gl.drawArraysInstanced;
    window.paints=0;
    gl.drawArraysInstanced=function(...args){
      window.paints++;
      window.lastPaint=performance.now();
      window.instances=args[3];
      return draw.apply(this,args);
    };
  });
  // Listen before navigation and include the CSS background which is only
  // requested after asynchronous seat recovery. Count repeated responses too.
  let homeBytes=0;
  const countBytes=r=>{homeBytes+=Number(r.headers()['content-length']);};
  page.on('response',countBytes);
  const backdrop=page.waitForResponse(base+'harbor.webp');
  await page.goto(base);
  await page.locator('#entry').waitFor();
  await page.evaluate(()=>document.fonts.ready);
  await (await backdrop).finished();
  page.off('response',countBytes);
  assert(homeBytes>0 && homeBytes<300*1024,'home transfer budget exceeded: '+homeBytes);
  assert(!requests.has('porcelain.mjs')&&!requests.has('pond.webp')&&!requests.has('portraits.webp')&&!requests.has('seats.webp'));
  // A two-core CI worker would otherwise pick the lightweight mode by design.
  await settings(async()=>page.locator('.quality label:has([value=fine])').click());
  for(const [width,height] of sizes){
    await resize(width,height);
    const issues=await page.evaluate(()=>{
      const submit=document.querySelector('.submit').getBoundingClientRect();
      const title=document.querySelector('.intro h1').getBoundingClientRect();
      const form=document.querySelector('.paper').getBoundingClientRect();
      return [
        document.documentElement.scrollWidth>innerWidth+1 && 'overflow',
        submit.bottom>innerHeight+1 && 'submit below fold',
        title.right>form.left && title.bottom>form.top+2 && 'title covered by form',
      ].filter(Boolean);
    });
    assert.deepEqual(issues,[],width+' home '+issues.join(', '));
    if([390,768,844,1320].includes(width)) await shot('harbor-'+width);
  }
  await resize(1320,850);
  await page.fill('[name=name]','海灯');
  await page.locator('label:has([name=size][value="2"])').click();
  await page.locator('label:has([name=format][value=south])').click();
  await page.uncheck('[name=remember]');
  await page.selectOption('[name=preset]','custom');
  await page.fill('[name=move]','67');
  await page.fill('[name=reaction]','16');
  await page.fill('[name=settlement]','28');
  await op('joinTab');
  assert.equal(await page.isChecked('[name=remember]'),false);
  await page.fill('[name=room]','123456');
  await op('createTab');
  await op('preview');
  await checkPaused();
  await page.locator('.painted').waitFor();
  await page.locator('.portraitsReady').waitFor();
  assert.equal(await page.locator('canvas').count(),1);
  await page.waitForFunction(()=>!document.querySelector('.banner'));
  // The CSS banner can finish before the asynchronous WebGL deal. Require
  // that animation to stop first, then measure five actual idle frames.
  await page.waitForFunction(()=>window.paints>0 && performance.now()-window.lastPaint>100);
  const paints=await page.evaluate(async()=>{
    const first=window.paints;
    for(let i=0;i<5;i++) await new Promise(resolve=>requestAnimationFrame(resolve));
    const idle=window.paints;
    window.dispatchEvent(new Event('pageshow'));
    return [idle-first,window.paints-idle];
  });
  assert.deepEqual(paints,[0,2],'no idle draws, one shadow pass and one solid pass per repaint');
  await shot('pond');
  // Compressed bytes alone cannot catch a very large, highly compressible
  // texture. Count one RGBA copy of each illustration after the lazy-load test.
  const art=readdirSync(new URL('../web/',import.meta.url)).filter(name=>name.endsWith('.webp'));
  const decoded=await page.evaluate(async files=>{
    let bytes=0;
    for(const src of files){
      const image=new Image();
      image.src=src;
      await image.decode();
      bytes+=image.naturalWidth*image.naturalHeight*4;
    }
    return bytes;
  },art);
  assert(decoded>0 && decoded<=14*1024*1024,'decoded illustrations exceed 14 MiB: '+decoded);
  console.log('Illustrations • '+art.length+' WebP, '+decoded+' B as RGBA');
  await op('next');
  await resize(390,844);
  await checkHand(true);
  const sideTile=await page.locator('.river.leftSeat .tile').first().boundingBox();
  assert(sideTile.height>=18,'side river is too small on a portrait phone');
  await settings(async()=>page.locator('#wideHand').uncheck());
  await checkHand(false);
  await settings(async()=>page.locator('#wideHand').check());
  await checkHand(true);
  await resize(1320,850);
  await watchCall();
  await op('next');
  assert.equal(await page.locator('.melds.rightSeat .tile').count(),3);
  await checkCall(1,'pon-call');
  assert.equal(await page.locator('.melds.rightSeat .sideways').count(),1);
  assert.equal(await page.locator('.river .called').count(),1);
  for(let i=0;i<3;i++) await op('next');
  // Capture the fully revealed cut-in at the same timestamp, even under
  // software rendering or a heavily loaded CI runner.
  const title=await page.evaluate(()=>{
    document.querySelector('[data-op=next]').click();
    // The renderer has no depth buffer. While a discard flies across the
    // rack it must be the very last solid drawn or the hand hides it.
    const gl=document.querySelector('canvas').getContext('webgl2');
    const last=new Float32Array(12);
    gl.getBufferSubData(gl.ARRAY_BUFFER,(window.instances-1)*last.byteLength,last);
    if(!(last[6]&1) || !last[11]) throw Error('flying discard is occluded by the hand');
    const cut=document.querySelector('.banner.cut');
    for(const anim of cut.getAnimations({subtree:true})) {
      anim.pause();
      anim.currentTime=440;
    }
    return cut.querySelector('strong').textContent;
  });
  assert.equal(title,'立直');
  await shot('riichi-call');
  await page.evaluate(()=>document.querySelector('.banner.cut').getAnimations({subtree:true}).forEach(a=>a.play()));
  await page.waitForFunction(()=>!document.querySelector('.banner'));
  assert.equal(await page.locator('.river .sideways').count(),1);
  for (const [width,height] of sizes) {
    await resize(width,height);
    await checkLayout(page);
    if(width===390){
      await page.locator('.river.bottom .latest').click();
      const modal=page.locator('#inspection[open]');
      assert.equal(await modal.locator('.inspected .tile').count(),13);
      assert.equal(await modal.locator('.called').count(),1);
      assert.equal(await modal.locator('.sideways.latest').count(),1);
      const enlarged=await modal.locator('.inspected .tile').first().boundingBox();
      assert(enlarged.width>=40);
      await shot('inspected-390');
      await page.keyboard.press('Escape');
      await page.waitForFunction(()=>!document.querySelector('#inspection .tile'));
      await page.locator('.chair.rightSeat .inspectSeat').click();
      assert.equal(await modal.locator('.openSets .tile').count(),3);
      await modal.locator('button').click();
    }
    if(width>=600 && height>width){
      const table=await page.locator('.tableView').boundingBox();
      assert(table.height>height*.82 && table.width>width*.82,'portrait tablet underfilled');
    }
    if([390,768,844,1320,1920].includes(width)) await shot('riichi-'+width);
  }
  // Finish the transition at the original viewport. Both layouts are
  // measured at every size above and below, including the 2560px display.
  await resize(1320,850);
  for(let i=0;i<4;i++) await op('next');
  await page.waitForFunction(()=>!document.querySelector('.banner'));
  assert.equal(await page.locator('.resultHead span').innerText(),'跳满');
  assert.equal(await page.locator('.winHand .tile').count(),14);
  assert.equal(await page.locator('.winHand .won').count(),1);
  for(const [width,height] of sizes) {
    await resize(width,height);
    const ok=await page.evaluate(()=>{
      const shot=document.querySelector('.resultHead .shot');
      const scroll=document.querySelector('.settle');
      return parseFloat(getComputedStyle(shot,'::before').left)===0 &&
        scroll.scrollWidth<=scroll.clientWidth+1 && scroll.scrollHeight<=scroll.clientHeight+1;
    });
    assert(ok,width+' settlement clipped');
    if ([390,844,1320].includes(width)) await shot('settlement-'+width);
  }
  await resize(1320,850);
  await page.evaluate(armPause);
  await op('replay');
  await checkPaused();
  await op('exitPreview');
  await checkReentry();
  await page.evaluate(armPause);
  await op('preview');
  await checkPaused();
  await page.locator('.painted').waitFor();
  await settings(async()=>{
    await page.locator('[for=quiet],.option:has(#quiet)').first().click();
    await page.locator('#plain').check();
    await page.locator('.quality label:has([value=lite])').click();
  });
  assert.equal(await page.locator('canvas').count(),0);
  assert.equal(await page.locator('body.lite.plain.quiet').count(),1);
  assert.equal(await page.locator('.portraitsReady').count(),0);
  for (let i=0;i<6;i++) await op('next');
  assert.equal(await page.locator('.cut,.burst,.land,.arrive').count(),0);
  await checkLayout(page);
  await shot('quiet');
  await settings(async()=>page.locator('.quality label:has([value=fine])').click());
  await page.locator('.painted').waitFor();
  await page.evaluate(()=>{
    const gpu=document.querySelector('canvas').getContext('webgl2');
    gpu.getExtension('WEBGL_lose_context').loseContext();
  });
  await page.waitForFunction(()=>document.body.dataset.renderer==='svg');
  assert.equal(await page.locator('.painted,canvas').count(),0);
  assert.equal(await page.locator('.rack .tile svg').count(),13);
  await op('exitPreview');
  assert.equal(await page.locator('[name=name]').inputValue(),'海灯');
  assert.equal(await page.locator('[name=size]:checked').inputValue(),'2');
  assert.equal(await page.locator('[name=format]:checked').inputValue(),'south');
  assert.equal(await page.isChecked('[name=remember]'),false);
  assert.equal(await page.locator('[name=preset]').inputValue(),'custom');
  assert.deepEqual(await page.locator('.seconds input:enabled').evaluateAll(fields=>fields.map(f=>f.value)),['67','16','28']);
  await page.locator('#rules').click();
  assert.match(await page.locator('#timerInfo').innerText(),/67 秒.*16 秒.*28 秒/);
  await page.locator('#dismiss').click();
  await op('joinTab');
  assert.equal(await page.locator('[name=room]').inputValue(),'123456');
  assert.equal(await page.evaluate(()=>sessionStorage.length),0);
  await page.close();
  requests.clear();
  await open({reducedMotion:'reduce',deviceScaleFactor:2,viewport:{width:390,height:844}});
  await page.addInitScript(()=>{
    localStorage.setItem('fish-paint-v1','fine');
    const get=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(kind,...args){return kind==='webgl2'?null:get.call(this,kind,...args);};
  });
  await page.goto(base+'?preview=1');
  await checkPaused();
  await page.waitForFunction(()=>document.querySelector('#paintState').textContent.includes('无法'));
  assert.equal(await page.locator('body.quiet').count(),1);
  assert(!requests.has('portraits.webp'));
  assert.equal(await page.locator('canvas').count(),0);
  await checkLayout(page);
  await op('exitPreview');
  assert.equal(page.url(),base);
  await page.goto(base+'?room=123456&preview=1');
  assert.equal(await page.locator('[name=room]').inputValue(),'123456');
  await page.close();
  requests.clear();
  await open({viewport:{width:390,height:844}});
  await page.addInitScript(()=>Object.defineProperty(navigator,'hardwareConcurrency',{value:2}));
  await page.goto(base+'?preview=1');
  await checkPaused();
  assert.equal(await page.locator('body.lite .rack .tile').count(),14);
  assert(!requests.has('portraits.webp')&&!requests.has('porcelain.mjs')&&!requests.has('harbor.webp'));
  await checkHand(true);
  // A full set of reactions can wrap onto a second line on a small phone.
  // Feed this tab an isolated fixture, never a real seat or a live API.
  const state=structuredClone(frame(5));
  Object.assign(state,{code:'135790',revision:7,now:Date.now(),timing:{move:67,reaction:16,settlement:28}});
  state.board.draw=null;
  state.board.tiles.pop();
  state.seats[2].name='友人场长昵称测试第十二位';
  // The server shuffles seats before dealing. Exercise a different portrait
  // for every seat, through inspection, calls, a win and the final ranking.
  state.seats.forEach((p,i)=>{p.portrait=[3,2,0,1][i];});
  state.board.players[2].riichi=true;
  state.board.indicators=['p1','z1','m4','s5','s8'];
  state.board.turn={id:'test',deadline:state.now+8000,options:[
    {kind:'ron'},{kind:'pon',meld:'p555+'},{kind:'chi',meld:'p345-'},{kind:'chi',meld:'p45-6'},{kind:'pass'},
  ].map((o,i)=>({...o,id:String(i)}))};
  await page.route(base+'api/rooms/135790*',route=>{
    if (route.request().url().includes('?since=')) return;
    return route.fulfill({json:{state}});
  });
  await page.evaluate(()=>sessionStorage.setItem('fish-riichi-seat-v1/riichi',
    JSON.stringify({room:'135790',token:'a'.repeat(43)})));
  await page.clock.install({time:new Date(state.now)});
  await page.goto(base);
  await page.locator('#controls').waitFor();
  assert.equal(await page.locator('#controls button').count(),5);
  const fraction=await page.locator('#controls .clock').evaluate(e=>parseFloat(e.style.getPropertyValue('--time')));
  assert(fraction<=.5 && fraction>.35,'clock must scale to the configured 16-second reaction limit');
  await page.locator('.chair.top .inspectSeat').click();
  assert.equal(await page.locator('#inspection[open] .clock').count(),1);
  assert.equal(await page.locator('#inspection .portrait.face0').count(),1);
  await page.clock.fastForward(5000);
  assert.equal(await page.locator('#inspection[open]').count(),0);
  assert.equal(await page.locator('#controls .clock.urgent').count(),1);
  for(const [width,height] of [[320,568],[350,700],[430,860],[600,800],[660,980]]){
    await resize(width,height);
    await checkLayout(page);
  }
  await resize(390,844);
  const b=state.board;
  b.players[2].discards[0]='s5';
  b.players[3].melds=['s45-6'];
  b.indicators=['p4'];
  for(const n of [11,10,7,8]) {
    b.players[0].melds=n>8?['z111+']:['z111+','m123-'];
    b.tiles='m3 m4 p4 p5 p6 s0 s6 s7 s8 z3 z3'.split(' ').slice(0,n);
    b.draw=n===11||n===8?b.tiles.at(-1):null;
    b.turn={id:'own',deadline:state.now+67000,options:b.tiles.map((tile,i)=>
      ({kind:'discard',tile,drawn:!!b.draw && i===n-1,id:String(i)}))};
    await page.goto(base);
    await page.locator('.pick:enabled').first().waitFor();
    const rows=await page.locator('.pick').evaluateAll(tiles=>{
      const counts=new Map();
      for(const tile of tiles) {
        const row=tile.getBoundingClientRect().top;
        counts.set(row,(counts.get(row)??0)+1);
      }
      return [...counts.values()];
    });
    assert.deepEqual(rows,[Math.ceil(n/2),Math.floor(n/2)],'unbalanced hand after a meld');
    await checkLayout(page);
  }
  await page.locator('.pick [data-face=s0]').click();
  assert.equal(await page.locator('.river .matching,.melds .matching').count(),2);
  assert.equal(await page.locator('.rack .matching,.backs .matching').count(),0);
  await shot('matching-lite');
  await page.locator('.chair.top .inspectSeat').click();
  assert.equal(await page.locator('#inspection .matching[data-face=s5]').count(),1);
  await page.locator('#inspection button').click();
  await settings(()=>page.locator('.quality label:has([value=fine])').click());
  await page.locator('.painted').waitFor();
  await shot('matching-webgl');
  await page.locator('.pick[data-index="2"]').click();
  assert.equal(await page.locator('.matching[data-face=s5]').count(),0);
  assert.equal(await page.locator('.indicator .matching[data-face=p4]').count(),1);
  assert.equal(await page.locator('.confirm').getAttribute('data-id'),'2');
  // Deliver the kan and indicator in one update as the referee does. The
  // shader must reveal the new face even while the banner announces the kan.
  state.revision++; b.serial++;
  b.events.push({kind:'meld',wind:1,meld:'z7777'},{kind:'indicator',tile:'m2'});
  b.players[1].melds.push('z7777');
  b.indicators.push('m2');
  b.turn=null; b.draw=null; b.tiles.pop();
  await watchCall();
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await page.locator('.painted .indicator.flip [data-face=m2]').waitFor({state:'attached'});
  assert.equal(await page.locator('.matching').count(),0);
  assert.equal(await page.locator('.melds .back').count(),2);
  await checkCall(2,'kan-call');
  await page.waitForFunction(()=>!document.querySelector('.banner'));
  await shot('kan');
  state.revision++; b.serial++;
  b.events.push({kind:'discard',wind:2,tile:'m7_*'},{kind:'discard',wind:3,tile:'p6_',autoRiichi:true});
  b.players[2].discards.push('m7_*');
  b.players[3].discards.push('p6_');
  await page.evaluate(()=>{
    const observer=new MutationObserver(()=>{
      const face=document.querySelector('.banner[data-cue=riichi] .shot');
      if(face){window.declaredBy=face.className;observer.disconnect();}
    });
    observer.observe(document.querySelector('#screen'),{subtree:true,childList:true});
  });
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await page.locator('.chair.top.declared').waitFor();
  assert.equal(await page.evaluate(()=>window.declaredBy),'shot face0');
  assert.equal(await page.locator('.river.leftSeat .latest[data-face=p6]').count(),1);
  assert.match(await page.locator('.current').innerText(),/北家摸切 六筒/);
  state.revision++; b.serial++;
  b.outcome=structuredClone(frame(10).board.outcome);
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await page.locator('.resultHead .shot.face3').waitFor();
  state.revision++; state.phase='finished'; state.expires=state.now+1800000;
  state.final={rank:[1,3,2,4],scores:[43000,18000,22000,17000]};
  delete state.board;
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await page.locator('.end .champion.mine .portrait.face3').waitFor();
  assert.deepEqual(await page.locator('.standing .portrait').evaluateAll(els=>els.map(el=>el.classList[1])),
    ['face3','face0','face2','face1']);
  assert.equal(await page.locator('canvas,.tableView').count(),0);
  await page.waitForFunction(()=>!document.querySelector('.end').getAnimations({subtree:true}).length);
  for(const [width,height] of [[320,568],[390,844],[768,1024],[1320,850]]) {
    await resize(width,height);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1 &&
      Array.from(document.querySelectorAll('.standing')).every(row=>row.scrollWidth<=row.clientWidth+1)),
      'final ranking overflows at '+width);
    await shot('ranking-'+width);
  }
  await checkInk();
  assert.deepEqual(errors,[]);
  console.log('PASS • '+sizes.length+' viewports, home '+homeBytes+' B, custom clocks, seat preference, hand visibility, isolated preview, WebGL, context loss, SVG and reduced motion');
} catch(error) {
  if(page&&!page.isClosed()) await shot('scene-failure').catch(()=>{});
  console.error(errors.slice(0,3));
  throw error;
} finally {
  await browser?.close();
  await app.close();
}
