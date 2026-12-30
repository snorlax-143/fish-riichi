// Four clean browser contexts connected only to an ephemeral loopback server.
// Set CHROMIUM_PATH for an installed Chromium; SCREENSHOTS is optional.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkLayout } from './layout.mjs';
import { chromium } from 'playwright-core';
import { createTableServer } from '../server/http.mjs';

const out = process.env.SCREENSHOTS;
if (out) mkdirSync(out, {recursive: true});
const mount = process.env.TEST_BASE_PATH || '/riichi/';
const fishKey = randomBytes(32).toString('base64url');
let skew=0;
const app = createTableServer({fetchAvatar:async()=>null, pollMs: 2200, basePath:mount, fishKey, clock:()=>Date.now()+skew});
app.server.listen(0, '127.0.0.1');
await once(app.server, 'listening');
const url = 'http://127.0.0.1:' + app.server.address().port + mount;
let browser;
const errors = [];
const shot = async (page, name) => {
  if (out) await page.screenshot({path: join(out, name + '.png'), fullPage: true});
};
const button = (page, op) => page.locator('[data-op="' + op + '"]').first();
const phase = (page, name) => page.locator('body[data-phase="' + name + '"]').waitFor();
const screens = [
  {width:1320,height:850}, {width:390,height:844},
  {width:844,height:390}, {width:360,height:780},
];
try {
  browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH, headless: true});
  const pages=[];
  for (const viewport of screens) {
    const ctx=await browser.newContext({viewport,locale:'zh-CN',hasTouch:viewport.width<900});
    await ctx.route('**/*', route => route.request().url().startsWith(url) ? route.continue() : route.abort());
    const p = await ctx.newPage();
    p.setDefaultTimeout(12000);
    p.on('pageerror', err=>errors.push(err.message));
    p.on('console', msg=>{ if (msg.type()==='error') errors.push(msg.text()); });
    pages.push(p);
  }
  const host=pages[0];
  await host.goto(url);
  await phase(host,'home');
  await shot(host,'home');
  await host.fill('[name=qq]','10101');
  await host.fill('[name=name]','房主');
  await host.click('[type=submit]');
  await phase(host,'lobby');
  assert(await button(host,'start').isDisabled());
  const invite=host.url();
  assert.equal(new URL(invite).pathname,mount);
  assert.match(invite,/\?room=[1-9]\d{5}$/);
  for (const [i, p] of pages.slice(1).entries()) {
    await p.goto(invite);
    await phase(p,'home');
    if(i===0) await shot(p,'join');
    await p.fill('[name=qq]',String(10102+i));
    await p.fill('[name=name]',['青松','河豚','南风'][i]);
    await p.click('[type=submit]');
    await phase(p,'pending');
    await button(host,'accept').click();
    await phase(p,'lobby');
    await button(p,'ready').click();
    await p.getByText('取消准备',{exact:true}).waitFor();
  }
  await host.locator('[data-op=start]:enabled').waitFor();
  const portraits=await host.locator('.occupied').evaluateAll(rows=>Object.fromEntries(rows.map(r=>
    [r.querySelector('b').textContent,r.querySelector('.portrait').className])));
  assert.equal(new Set(Object.values(portraits)).size,4);
  // Test the full host view. Other seats have fewer controls.
  for(const [width,height] of [[320,568],[390,844],[667,375],[844,390],[768,1024],[1024,600]]) {
    await host.setViewportSize({width,height});
    const view=await host.locator('.lobby').evaluate(panel=>({
      fits:document.documentElement.scrollWidth<=innerWidth+1 &&
        Array.from(panel.querySelectorAll('button,.occupied')).every(el=>{
          const r=el.getBoundingClientRect();
          return r.top>=0 && r.bottom<=innerHeight && el.scrollWidth<=el.clientWidth+1;
        }),
      panelTop:panel.getBoundingClientRect().top,
    }));
    assert(view.fits,'four ready seats and start button should fit at '+width+'x'+height);
    if(height>=800 && height>width) assert(view.panelTop>=height*.24,'lobby covers key art at '+width);
    await shot(host,'lobby-'+width);
  }
  await host.setViewportSize(screens[0]);
  await shot(host,'lobby');
  await button(host,'start').click();
  await Promise.all(pages.map(p=>phase(p,'playing')));
  const sizes = await Promise.all(pages.map(p=>p.locator('.rack .tile').count()));
  assert.deepEqual(sizes.slice().sort(),[13,13,13,14]);
  const dealer=pages[sizes.indexOf(14)];
  const before=await dealer.locator('.rack').innerHTML();
  await dealer.reload();
  await phase(dealer,'playing');
  assert.equal(await dealer.locator('.rack').innerHTML(), before);
  for (const p of pages) {
    assert.equal(await p.locator('.chair').count(),4);
    const after=await p.locator('.chair').evaluateAll(rows=>Object.fromEntries(rows.map(r=>
      [r.querySelector('.player>div').title,r.querySelector('.portrait').className])));
    assert.deepEqual(after,portraits,'starting or reconnecting changed a player portrait');
    await p.locator('.rack').waitFor();
    const overflow=await p.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth);
    assert(overflow<=1, 'page wider than viewport by '+overflow);
    await shot(p, 'board-'+p.viewportSize().width);
    await checkLayout(p);
  }
  const chosen=dealer.locator('.pick.drawn:enabled');
  const priorRiver=await dealer.locator('.river.bottom').elementHandle();
  await chosen.click();
  assert(await priorRiver.evaluate(r=>r.isConnected),'local selection rebuilt the table');
  await priorRiver.dispose();
  await dealer.locator('.pick.drawn.selected').waitFor();
  await dealer.click('#yaku');
  await dealer.locator('#yakuHand .bookPlan').waitFor();
  assert.match(await dealer.locator('#yakuHand').innerText(),/四人桌[\s\S]*打出[\s\S]*听/);
  assert.match(await dealer.locator('#yakuClock').innerText(),/剩 \d+ 秒/);
  assert.match(await dealer.locator('#yakuHand').innerText(),/本手役牌.*连风 2 番/);
  await dealer.click('#yakuHelp summary');
  assert.match(await dealer.locator('#yakuHelp').innerText(),/振听/);
  assert.match(await dealer.locator('#yakuList').innerText(),/流局满贯/);
  await dealer.keyboard.press('Escape');
  assert.equal(await dealer.locator('.pick.drawn.selected').count(),1);
  assert.equal(await dealer.locator('.riverRow .tile').count(),0);
  const alternative=dealer.locator('.pick:enabled:not(.drawn)').first();
  const confirm=dealer.locator('#controls .confirm');
  await alternative.click();
  assert.equal(await confirm.getAttribute('data-id'),await alternative.getAttribute('data-id'));
  await chosen.click();
  assert.equal(await confirm.getAttribute('data-id'),await chosen.getAttribute('data-id'));
  assert.equal(await dealer.locator('.pick[aria-pressed=true]').count(),1);
  await button(dealer,'move').last().waitFor();
  await dealer.locator('[data-op=move]').filter({hasText:'打出'}).click();
  await Promise.all(pages.map(p=>p.locator('.riverRow .tile').first().waitFor()));
  for (const p of pages) {
    const count=await p.locator('.riverRow .tile').count();
    assert.equal(count,1);
  }
  // Drive this same local game to a crowded board. Each context only
  // reads its own ephemeral seat. Credentials never leave the browser.
  const advance = (p, count=63) => p.evaluate(async count => {
    const prefix=location.pathname.slice(0,-1);
    const {room,token}=JSON.parse(sessionStorage.getItem('fish-riichi-seat-v1'+prefix));
    const path=prefix+'/api/rooms/'+room;
    const headers={authorization:'Bearer '+token,'content-type':'application/json'};
    const {state} = await (await fetch(path,{headers})).json();
    const {turn,events,players,wind,outcome}=state.board;
    const n=events.filter(e=>e.kind==='discard').length;
    if ((!outcome && n>=count) || !turn) return n;
    const taken = players[wind].melds.length;
    const call = taken<2 && turn.options.find(o=>o.kind==='pon'||o.kind==='chi');
    const choice = call || turn.options.find(o=>o.kind==='pass'||(o.kind==='discard' && o.drawn)) || turn.options[0];
    const res = await fetch(path+'/command',{method:'POST',headers,
      body:JSON.stringify({op:'act',turnId:turn.id,actionId:choice.id,requestId:crypto.randomUUID()})});
    if (!res.ok) throw Error('Failure advancing the shared table ' + res.status);
    return n;
  },count);
  for (let i=0;i<225;i++) {
    const counts=await Promise.all(pages.map(p=>advance(p)));
    if (Math.min(...counts)>=63) break;
  }
  for (const p of pages) {
    await p.waitForFunction(()=>document.querySelectorAll('.riverRow .tile').length>=63);
    await shot(p, 'mid-'+p.viewportSize().width);
    await checkLayout(p);
  }
  const rpc=async(path,token,body)=>{
    const res=await fetch(url+path,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
    assert.equal(res.status,200);
    return res.json();
  };
  const pair=[];
  for(const vp of screens.slice(0,2)){
    const ctx=await browser.newContext({viewport:vp,locale:'zh-CN'});
    const p=await ctx.newPage();
    p.on('pageerror', err=>errors.push(err.message));
    p.setDefaultTimeout(12000);
    pair.push(p);
  }
  const [a,b]=pair;
  await a.goto(url);
  assert.equal(await a.isVisible('#yaku'),false);
  await a.fill('[name=qq]','11111');
  await a.fill('[name=name]','房主');
  await a.locator('label:has([name=size][value="2"])').click();
  await a.selectOption('[name=preset]','relaxed');
  await a.click('[type=submit]');
  await phase(a,'lobby');
  assert.match(await a.locator('.lobbyTiming').innerText(),/60 秒.*15 秒.*25 秒/);
  assert.equal(await a.locator('.seats>div').count(),2);
  await a.evaluate(()=>Object.defineProperty(navigator,'clipboard',{
    value:{writeText:async value=>{window.inviteText=value}}
  }));
  await button(a,'copyQQ').click();
  assert.equal(await a.evaluate(()=>window.inviteText),'来打麻将，房号 '+new URL(a.url()).searchParams.get('room'));
  await rpc('api/fish',fishKey,{op:'poll'});
  await button(a,'inviteFish').click();
  await button(a,'cancelFish').waitFor();
  const {assignment}=await rpc('api/fish',fishKey,{op:'poll'});
  await rpc('api/rooms/'+assignment.code+'/command',assignment.token,{op:'ready',ready:true});
  await a.locator('[data-op=start]:enabled').waitFor();
  await a.locator('.verified').waitFor();
  await a.locator('.occupied img[src="./api/avatars/fish"]').waitFor();
  await button(a,'copyReview').click();
  assert.match(await a.evaluate(()=>window.inviteText),/^关联复盘 [1-9]\d{5} [\w-]{16}$/);
  await shot(a,'duel-invited');
  await b.goto(a.url());
  await b.fill('[name=qq]','11112');
  await b.fill('[name=name]','临时赶来的朋友');
  await b.click('[type=submit]');
  await phase(b,'pending');
  await a.locator('[data-op=start]:disabled').waitFor();
  assert.match(await button(a,'accept').innerText(),/大肥鱼.*让座/);
  await shot(a,'duel-priority');
  await button(a,'accept').click();
  await phase(b,'lobby');
  // Admission wakes the guest's long poll before the host's POST may
  // arrive. Confirm both independent views have applied the new revision.
  await a.locator('.seats').getByText('临时赶来的朋友').waitFor();
  assert.equal(await button(a,'copyReview').count(),0);
  assert.match(await a.locator('#toast').innerText(),/已离座/);
  await button(b,'ready').click();
  await a.locator('[data-op=start]:enabled').waitFor();
  await button(a,'editTiming').click();
  await a.selectOption('#timerForm [name=preset]','custom');
  for(const [field,value] of [['move','67'],['reaction','14'],['settlement','20']])
    await a.fill('#timerForm [name='+field+']',value);
  await shot(a,'edit-timing');
  await a.click('#timerForm [type=submit]');
  await a.locator('[data-op=start]:disabled').waitFor();
  await b.getByText('准备',{exact:true}).waitFor();
  assert.match(await b.locator('.lobbyTiming').innerText(),/67 秒.*14 秒.*20 秒/);
  await button(b,'ready').click();
  await a.locator('[data-op=start]:enabled').waitFor();
  await button(a,'start').click();
  await Promise.all(pair.map(p=>phase(p,'playing')));
  for(const p of pair){
    assert.equal(await p.locator('.chair').count(),2);
    assert.equal(await p.locator('.river').count(),2);
    assert.equal(await p.locator('.backs').count(),1);
    await checkLayout(p);
  }
  // A saved browser seat must work in a completely new tab, without
  // creating or re-joining the same table. Only the local credential works.
  const first=await b.locator('.rack').innerHTML();
  const ctx=b.context();
  await b.close();
  const reopened=await ctx.newPage();
  reopened.setDefaultTimeout(12000);
  reopened.on('pageerror',err=>errors.push(err.message));
  await reopened.goto(url);
  await phase(reopened,'playing');
  assert.equal(await reopened.locator('.rack').innerHTML(),first);
  assert.equal(reopened.url(),a.url());
  pair[1]=reopened;
  await ctx.setOffline(true);
  await reopened.locator('#network:visible').waitFor();
  assert.equal(await reopened.locator('main').evaluate(e=>e.inert),true);
  await shot(reopened,'reconnecting');
  await ctx.setOffline(false);
  await reopened.locator('#network').waitFor({state:'hidden'});
  assert.equal(await reopened.locator('main').evaluate(e=>e.inert),false);
  // Drop an action before sending it, then lose an acknowledgement after
  // the server commits it. The first must retry, the second must not.
  for(const applied of [false,true]){
    const turnPage=(await pair[0].locator('.pick.drawn:enabled').count())?pair[0]:pair[1];
    const before=await turnPage.locator('.riverRow .tile').count();
    let attempts=0,request;
    const intercept=async route=>{
      const body=route.request().postDataJSON();
      if(body.op!=='act')return route.continue();
      if(++attempts===1){
        request=body.requestId;
        if(applied)await route.fetch();
        return route.abort();
      }
      assert.equal(body.requestId,request);
      return route.continue();
    };
    const target='**/api/rooms/*/command';
    await turnPage.route(target,intercept);
    await turnPage.locator('.pick.drawn:enabled').click();
    await turnPage.locator('.pick.drawn:enabled').click();
    await Promise.all(pair.map(p=>p.waitForFunction(n=>document.querySelectorAll('.riverRow .tile').length===n+1,before)));
    await turnPage.locator('#network').waitFor({state:'hidden'});
    assert.equal(attempts,applied?1:2);
    await turnPage.unroute(target,intercept);
    for (const p of pair) {
      const pass=p.locator('[data-op=move]').filter({hasText:'过'});
      if(await pass.count())await pass.first().click();
    }
    await Promise.any(pair.map(p=>p.locator('.pick.drawn:enabled').waitFor()));
  }
  // A lost hand discard spanning the deadline must not be retried into
  // another decision. Only the server's timeout draw may appear.
  {
    const turnPage=(await pair[0].locator('.pick.drawn:enabled').count())?pair[0]:pair[1];
    const before=await turnPage.locator('.riverRow .tile').count();
    const target='**/api/rooms/*/command';
    let attempts=0;
    const interrupt=async route=>{
      attempts++;
      skew+=69000;
      return route.abort();
    };
    await turnPage.route(target,interrupt);
    const hand=turnPage.locator('.pick:not(.drawn):enabled').first();
    await hand.click();
    await hand.click();
    await Promise.all(pair.map(p=>p.waitForFunction(n=>document.querySelectorAll('.riverRow .tile').length===n+1,before)));
    await turnPage.locator('#network').waitFor({state:'hidden'});
    await turnPage.unroute(target,interrupt);
    assert.equal(attempts,1);
    assert.equal(await turnPage.evaluate(()=>{
      const saved=JSON.parse(sessionStorage.getItem('fish-riichi-seat-v1'+location.pathname.slice(0,-1)));
      return !!saved.action;
    }),false);
  }
  for(let i=0;i<215;i++) {
    const counts=await Promise.all(pair.map(p=>advance(p,93)));
    if(Math.min(...counts)>=93) break;
  }
  for(const p of pair){
    await p.waitForFunction(()=>document.querySelectorAll('.riverRow .tile').length>=93);
    for(const size of screens){
      await p.setViewportSize(size);
      await checkLayout(p);
      if(p===a)await shot(p,'duel-'+size.width);
      if (p===a && size.width===390) {
        const visible=await p.locator('.river.top .tile').count();
        await p.locator('.chair.top .inspectSeat').click();
        assert.equal(await p.locator('.inspected .tile').count(),visible);
        assert(await p.locator('#inspection').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
        await shot(p,'duel-inspected');
        await p.locator('#inspection button').click();
      }
    }
  }
  assert.equal(await reopened.locator('#endMatch').isVisible(),false);
  // Closing the host's tab must preserve both the live seat and its stop
  // control. Open a separate document with just the remembered credential.
  const hostContext=a.context();
  await a.close();
  const returned=pair[0]=await hostContext.newPage();
  returned.setDefaultTimeout(12000);
  returned.on('pageerror',err=>errors.push(err.message));
  await returned.goto(url);
  await phase(returned,'playing');
  assert.equal(returned.url(),reopened.url());
  assert(await reopened.isVisible('#yaku'));
  for(const size of [{width:320,height:568},...screens]){
    await returned.setViewportSize(size);
    assert(await returned.locator('header .brand span').evaluate(el=>
      el.offsetHeight<=parseFloat(getComputedStyle(el).lineHeight)+1 && document.documentElement.scrollWidth<=innerWidth));
    await returned.click('#yaku');
    await returned.locator('#yakuGuide[open] .bookWind').waitFor();
    assert.match(await returned.locator('#yakuHand').innerText(),/二人桌/);
    assert.doesNotMatch(await returned.locator('#yakuList').innerText(),/流局满贯/);
    await shot(returned,'book-'+size.width);
    await returned.click('#yakuFilters [data-filter="1"]');
    await returned.fill('#yakuQuery','平和');
    assert.equal(await returned.locator('#yakuList strong').count(),1);
    await returned.click('#yakuList summary');
    await returned.locator('.bookExample .tile').first().waitFor();
    assert.equal(await returned.locator('.bookExample .tile').count(),13);
    await shot(returned,'pinfu-'+size.width);
    assert(await returned.locator('#yakuPages').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    await returned.click('#yakuGuide form button');
    await returned.click('#endMatch');
    await returned.locator('#endDialog[open]').waitFor();
    assert.equal(await returned.locator('#endDialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    if(size.width===390)await shot(returned,'end-confirm');
    await returned.click('#cancelEnd');
    await phase(returned,'playing');
  }
  await returned.click('#endMatch');
  await returned.click('#confirmEnd');
  for(const p of pair){
    await phase(p,'finished');
    assert.equal(await p.isVisible('#yaku'),false);
    assert.match(await p.locator('.end').innerText(),/已提前结束/);
    assert.match(await p.locator('.recap').innerText(),/未完局/);
    assert.equal(await p.locator('.standing .qqFace img').count(),2);
  }
  await returned.evaluate(()=>Promise.all(Array.from(document.querySelectorAll('.standing'))
    .flatMap(el=>el.getAnimations().map(anim=>anim.finished))));
  await shot(returned,'end-mobile');
  const shared=await browser.newContext({viewport:screens[3],locale:'zh-CN'});
  const privateTab=await shared.newPage();
  privateTab.setDefaultTimeout(12000);
  await privateTab.goto(url);
  await privateTab.selectOption('[name=preset]','custom');
  await shot(privateTab,'mobile-timing');
  assert(await privateTab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await privateTab.fill('[name=qq]','123456789');
  await privateTab.uncheck('[name=remember]');
  await privateTab.click('[type=submit]');
  await phase(privateTab,'lobby');
  assert.match(await privateTab.locator('.occupied').innerText(),/牌友·6789/);
  assert(!privateTab.url().includes('123456789'));
  await privateTab.close();
  const clean=await shared.newPage();
  await clean.goto(url);
  await phase(clean,'home');
  await shared.close();
  assert.deepEqual(errors,[]);
  console.log('PASS • timing, recovery, dropped actions and acknowledgements, web invitations, priority and two/four-seat layouts');
} catch(err) {
  console.error('client errors',errors.slice(0,2));
  if (browser) for(const [i,c] of browser.contexts().entries()) {
    const p=c.pages()[0];
    if (p) await shot(p,'failure-'+i).catch(()=>{});
  }
  throw err;
} finally {
  await browser?.close();
  await app.close();
}
