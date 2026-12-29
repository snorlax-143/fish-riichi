// Four clean browser contexts connected only to an ephemeral loopback server.
// Set CHROMIUM_PATH for an installed Chromium; SCREENSHOTS is optional.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createTableServer } from '../server/http.mjs';

const out = process.env.SCREENSHOTS;
if (out) mkdirSync(out, {recursive: true});
const mount = process.env.TEST_BASE_PATH || '/riichi/';
const fishKey = randomBytes(32).toString('base64url');
const app = createTableServer({pollMs: 2200, basePath:mount, fishKey});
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
async function checkLayout(page) {
  const conflicts = await page.evaluate(() => {
    const items = [];
    const issues = [];
    const area = document.querySelector('.felt').getBoundingClientRect();
    for (const node of document.querySelectorAll('.chair,.backs,.center,.tableName,.current,.indicator,.river .tile,.melds .meld')) {
      const parent = node.closest('.river,.melds') ?? node;
      const rect = node.getBoundingClientRect();
      if (rect.left < area.left-1 || rect.top < area.top-1 || rect.bottom>area.bottom+1 || rect.right>area.right+1) {
        issues.push(parent.className + ' is clipped');
      }
      for (const [group,previous] of items) {
        if (group===parent) continue;
        if (Math.min(previous.right,rect.right)-Math.max(previous.left,rect.left)>1
          && Math.min(previous.bottom,rect.bottom)-Math.max(previous.top,rect.top)>1) {
          issues.push(group.className + ' overlaps ' + parent.className);
        }
      }
      items.push([parent,rect]);
    }
    return [...new Set(issues)];
  });
  assert.deepEqual(conflicts, [], page.viewportSize().width + 'px: ' + conflicts.join(', '));
}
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
    await p.fill('[name=name]',['青松','河豚','南风'][i]);
    await p.click('[type=submit]');
    await phase(p,'pending');
    await button(host,'accept').click();
    await phase(p,'lobby');
    await button(p,'ready').click();
    await p.getByText('取消准备',{exact:true}).waitFor();
  }
  await host.locator('[data-op=start]:enabled').waitFor();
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
    await p.locator('.rack').waitFor();
    const overflow=await p.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth);
    assert(overflow<=1, 'page wider than viewport by '+overflow);
    await shot(p, 'board-'+p.viewportSize().width);
    await checkLayout(p);
  }
  const chosen=dealer.locator('.pick.drawn:enabled');
  await chosen.click();
  await dealer.locator('.pick.drawn.selected').waitFor();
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
  await a.fill('[name=name]','房主');
  await a.locator('label:has([name=size][value="2"])').click();
  await a.click('[type=submit]');
  await phase(a,'lobby');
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
  await shot(a,'duel-invited');
  await b.goto(a.url());
  await b.fill('[name=name]','临时赶来的朋友');
  await b.click('[type=submit]');
  await phase(b,'pending');
  await a.locator('[data-op=start]:disabled').waitFor();
  assert.match(await button(a,'accept').innerText(),/大肥鱼.*让座/);
  await shot(a,'duel-priority');
  await button(a,'accept').click();
  await phase(b,'lobby');
  await button(b,'ready').click();
  await button(a,'start').click();
  await Promise.all(pair.map(p=>phase(p,'playing')));
  for(const p of pair){
    assert.equal(await p.locator('.chair').count(),2);
    assert.equal(await p.locator('.river').count(),2);
    assert.equal(await p.locator('.backs').count(),1);
    await checkLayout(p);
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
    }
  }
  assert.deepEqual(errors,[]);
  console.log('PASS • live invitation, priority replacement, two/four distinct seats, reload and dense boards on four viewports');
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
