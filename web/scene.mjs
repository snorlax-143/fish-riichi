import { winds, meld } from './tiles.mjs';

let view, gpu, opening, portraits, failed=false, mode, quiet, plain, wideHand, motion;
const id=name=>document.getElementById(name);
const constrained=()=>navigator.connection?.saveData || navigator.deviceMemory<=2 || navigator.hardwareConcurrency<=2;
const light=()=>mode==='lite'||(mode==='auto'&&constrained());
const moving=()=>!(quiet??motion.matches) && !document.hidden;
function read(key) {
  try {return localStorage.getItem('fish-'+key+'-v1');} catch {return null;}
}
function save(key,value) {
  try {localStorage.setItem('fish-'+key+'-v1',value);} catch { /* Session-only settings. */ }
}
function rendererLabel() {
  const current=document.body.dataset.renderer=gpu?'webgl':'svg';
  id('paintState').textContent=failed?'当前环境无法使用三维渲染，已切换到矢量牌面。':
    light()?'轻量模式使用矢量牌面，省去三维画布。':
    current==='webgl'?'正在使用三维麻将牌和分段光照。':'进入牌桌后启用三维麻将牌，设备不支持时自动切换到矢量牌面。';
}
function dropGPU() {
  if (gpu) {gpu.dispose(); gpu=null;}
  view?.classList.remove('painted');
  rendererLabel();
}
function fallback() {
  failed=true;
  dropGPU();
}
// Warm the detailed portraits after entering play. The small seat sprite is
// always available, even if a slow connection misses the first declaration.
function preparePortraits() {
  if (!view || view.querySelector('.qqFace') || !moving() || light()) {
    portraits=null;
    document.body.classList.remove('portraitsReady');
  } else if (!portraits) {
    const image=portraits=new Image();
    image.fetchPriority='low';
    image.src=new URL('./portraits.webp',import.meta.url).href;
    image.decode().then(()=>{
      if (portraits===image) document.body.classList.add('portraitsReady');
    }).catch(()=>{ /* Retain the seat sprite. */ });
  }
}
function openGPU(dealing=false) {
  if (light()||gpu||opening||failed||!view) return;
  const target=view, started=performance.now();
  opening=Promise.all([import('./porcelain.mjs'),document.fonts.load('32px Brush','东萬中')])
    .then(([module])=>{
      if(!view || light() || failed) return;
      gpu=module.porcelain(fallback);
      const deal=dealing && view===target && moving() && performance.now()-started<500;
      gpu.mount(view,{deal});
      rendererLabel();
    }).catch(fallback).finally(()=>{opening=null;});
}
function update() {
  document.body.classList.toggle('quiet',quiet??motion.matches);
  document.body.classList.toggle('lite',!!light());
  document.body.classList.toggle('plain',plain);
  document.body.classList.toggle('wideHand',wideHand);
  id('quiet').checked=quiet??motion.matches;
  id('plain').checked=plain;
  id('wideHand').checked=wideHand;
  preparePortraits();
  if (!moving() || light()) {
    view?.querySelectorAll('.burst,.banner,.rings').forEach(node=>node.remove());
    gpu?.finish();
  }
  if (light()) dropGPU();
  else if (gpu) gpu.mount(view);
  else openGPU();
  rendererLabel();
}

export function setupScene() {
  motion=matchMedia('(prefers-reduced-motion: reduce)');
  const pref=read('paint');
  mode=['lite','fine'].includes(pref)?pref:'auto';
  const value=read('quiet');
  quiet=value===null?undefined:value==='1';
  plain=read('plain')==='1';
  wideHand=read('wide-hand')!=='0';
  for(const input of document.querySelectorAll('[name=paint]')){
    input.checked=input.value===mode;
    input.onchange=()=>{mode=input.value;failed=false;save('paint',mode);update();};
  }
  id('quiet').onchange=e=>{quiet=e.target.checked;save('quiet',quiet?'1':'0');update();};
  id('plain').onchange=e=>{plain=e.target.checked;save('plain',plain?'1':'0');update();};
  id('wideHand').onchange=e=>{wideHand=e.target.checked;save('wide-hand',wideHand?'1':'0');update();};
  id('settings').onclick=()=>id('preferences').showModal();
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('click',event=>{
      if (event.target!==dialog) return;
      const r=dialog.getBoundingClientRect();
      if (event.clientX<r.left || event.clientX>r.right || event.clientY<r.top || event.clientY>r.bottom)
        dialog.close();
    });
  }
  const full=id('fullscreen');
  if (document.fullscreenEnabled) {
    full.hidden=false;
    full.onclick=async()=>{
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch {full.hidden=true;}
    };
    document.addEventListener('fullscreenchange',()=>{
      const active=!!document.fullscreenElement;
      full.setAttribute('aria-label',full.title=active?'退出全屏':'全屏');
      full.querySelector('use').setAttribute('href',active?'#shrink':'#expand');
    });
  }
  // Small composited sprites, no full-screen animated canvas on the title screen.
  const world=id('world');
  for (let i=0;i<16;++i){
    const spark=document.createElement('i');
    spark.style.left=(3+i*37%95)+'%';
    spark.style.top=(18+i*67%86)+'%';
    spark.style.animationDelay=(-i*.83)+'s';
    spark.style.animationDuration=(6+i%6)+'s';
    world.append(spark);
  }
  motion.addEventListener?.('change',update);
  document.addEventListener('visibilitychange',()=>{
    document.body.classList.toggle('asleep',document.hidden);
    if(document.hidden) gpu?.finish();
    else {preparePortraits();gpu?.refresh();}
  });
  window.addEventListener('pageshow',()=>gpu?.refresh());
  update();
}

// Local showcase snapshots and older servers only provide a seat number.
export function faceClass(person,seat) {
  const id=person?.portrait;
  return 'face'+(Number.isInteger(id) && id>=0 && id<4 ? id : seat);
}

// A real portrait follows the player through seat shuffles and all cut-ins.
// The offline animation preview has no participant identifiers.
export function portraitPath(person) {
  if (person?.fish) return './api/avatars/fish';
  if (/^[a-f0-9-]{36}$/.test(person?.id)) return './api/avatars/'+person.id;
  return '';
}

export function callName(meld) {
  const ranks=meld.match(/\d/g).map(x=>+x||5);
  return ranks.length===4?'杠':ranks.every(v=>v===ranks[0])?'碰':'吃';
}

// Label only the awarded base points. Honba and deposits belong to the
// displayed deltas, and must never lift a hand into a higher tier.
export function limitName(result) {
  if (result.yakuman) return (result.yakuman>1?result.yakuman+' 倍':'')+'役满';
  const share=result.value/(result.winner===0?6:4);
  return share>=8000?'累计役满':share>=6000?'三倍满':share>=4000?'倍满':
    share>=3000?'跳满':share>=2000?'满贯':'';
}

// A revision may just acknowledge a reaction. Reconnect, duplicate states and
// local selections must not replay a call or reveal anyone's concealed tiles.
export function cueFor(s,prev) {
  const b=s.board, earlier=prev?.board;
  if(!earlier) return prev?.phase==='lobby'||!s.code?{kind:'deal'}:null;
  if (earlier.serial===b.serial) return null;
  if (b.outcome) return {kind:b.outcome.type,wind:b.outcome.winner};
  if (earlier.outcome || b.events.length<earlier.events.length || b.hand!==earlier.hand || b.round!==earlier.round)
    return {kind:'deal'};
  const fresh=b.events.slice(earlier.events.length);
  const last=fresh.at(-1);
  // A single server transition can now contain several forced tsumogiri.
  // Land the final discard, but credit an intervening declaration to its
  // actual player. Do not replay a backlog across missed snapshots.
  if (last?.autoRiichi && b.serial===earlier.serial+1) {
    const declaration=fresh.find(e=>e.kind==='discard' && e.tile.includes('*'));
    if (declaration) return {...last,declaration:declaration.wind};
  }
  if (fresh.length>3) return null;
  const meld=fresh.find(e=>e.kind==='meld');
  if (meld) return {...meld,title:callName(meld.meld)};
  if (last?.kind==='discard' && last.tile.includes('*')) return {...last,kind:'riichi'};
  if (last) return last;
  return b.draw && !earlier.draw?{kind:'drawTile'}:null;
}
function blossom(target,large) {
  const rect=target.getBoundingClientRect(), root=view.getBoundingClientRect();
  const item=document.createElement('div');
  item.setAttribute('aria-hidden','true');
  item.className='burst'+(large?' bright':'');
  item.style.left=100*(rect.left+rect.width/2-root.left)/root.width+'%';
  item.style.top=100*(rect.top+rect.height/2-root.top)/root.height+'%';
  const count=large?16:7;
  for(let i=0;i<count;i++){
    const ray=document.createElement('i');
    ray.style.setProperty('--angle',i*360/count+'deg');
    ray.style.setProperty('--reach',((large?6:2.5)+(i%4)*.85)+'cqw');
    item.append(ray);
  }
  item.addEventListener('animationend',e=>{if(e.target===item)item.remove();});
  view.append(item);
}
function banner(cue,s,compact) {
  const b=s.board, player=b.players[cue.wind];
  const title=cue.title??({deal:winds[b.round]+'一二三四'[b.hand]+'局',riichi:'立直',
    ron:'荣和',tsumo:'自摸',draw:'流局',indicator:'宝牌'})[cue.kind];
  if(!title) return;
  const tag=document.createElement('div');
  const big=['riichi','ron','tsumo'].includes(cue.kind);
  tag.className='banner '+(compact?'calm':big?'cut':cue.kind==='deal'?'deal':'call');
  tag.dataset.cue=cue.kind;
  tag.setAttribute('aria-hidden','true');
  const showMeld=cue.kind==='meld' && !compact;
  if((big && !compact) || showMeld) {
    const face=document.createElement('i');
    face.className=(big?'shot ':'portrait ')+faceClass(s.seats[player.seat],player.seat);
    const src=portraitPath(s.seats[player.seat]);
    if(src) {
      const img=new Image();
      img.alt='';
      img.src=src;
      face.classList.add('qqFace');
      face.append(img);
    }
    tag.append(face);
  }
  if(big && !compact) {
    const crest=document.createElement('i');
    crest.className='crest';
    tag.append(crest);
    if (b.outcome) view.classList.add('victory');
  }
  const text=document.createElement('strong');
  text.textContent=title;
  tag.append(text);
  if (player) {
    const caption=document.createElement('small');
    caption.textContent=winds[cue.wind]+'家  ·  '+s.seats[player.seat].name;
    tag.append(caption);
  }
  // Reuse the public meld renderer, including red fives, sideways calls
  // and both concealed ends of an ankan. Never read another hand here.
  if(showMeld) tag.insertAdjacentHTML('beforeend',meld(cue.meld));
  tag.addEventListener('animationend',e=>{if(e.target===tag)tag.remove();});
  view.append(tag);
}
// Capture only the visible origin in the outgoing view, before replacing it.
// An opponent's throw always starts at their public row of backs.
export function throwOrigin(s,previous) {
  if (!view || !gpu || !moving()) return;
  const cue=cueFor(s,previous);
  if(!cue || !['riichi','discard'].includes(cue.kind)) return;
  const me=cue.wind===s.board.wind;
  const pos=(cue.wind-s.board.wind+s.size)%s.size;
  let el;
  if (me) {
    // A timeout can discard a different tile from the one still selected.
    const held=cue.tile.includes('_')?'.pick.drawn':'.pick:not(.drawn)';
    const candidates=[...view.querySelectorAll(held+' .tile')].filter(t=>t.dataset.face===cue.tile.slice(0,2));
    el=candidates.find(t=>t.parentElement.classList.contains('selected'))??candidates[0]??view.querySelector('.rack');
  } else {
    const dir=s.size===2?'top':['bottom','rightSeat','top','leftSeat'][pos];
    el=view.querySelector('.backs.'+dir)??view.querySelector('.chair.'+dir);
  }
  if(!el) return;
  const r=el.getBoundingClientRect();
  return {x:r.left+r.width/2,y:r.top+r.height/2,width:el.classList.contains('tile')?r.width:0};
}

export function showTable(element,s,previous,origin) {
  view=element;
  preparePortraits();
  const cue=cueFor(s,previous);
  const anim=moving() && !light();
  const reacting=s.board.turn?.options.some(o=>o.kind==='pass');
  const target=view.querySelector('.latest');
  const toss=cue && (cue.kind==='riichi'||cue.kind==='discard');
  // A kan and its new indicator can arrive together under a single revision.
  const before=previous?.board;
  const flip=anim && cue && cue.kind!=='deal' && !s.board.outcome && before &&
    s.board.serial===before.serial+1 && s.board.indicators.length>before.indicators.length;
  const incoming=!!s.board.draw && (!previous?.board?.draw||previous.board.serial!==s.board.serial);
  if (gpu) gpu.mount(view,anim?{toss,origin,deal:cue?.kind==='deal',incoming,flip}:undefined);
  else if (!s.board.outcome) openGPU(anim && cue?.kind==='deal');
  if(!cue||document.hidden) return;
  if (target && toss && anim) {
    if(!gpu) target.classList.add('land');
    blossom(target,cue.kind==='riichi');
  }
  if (!gpu && anim && incoming) view.classList.add('arrive');
  if (flip) view.querySelector('.indicator').classList.add('flip');
  const announcement=cue.declaration!=null?{kind:'riichi',wind:cue.declaration}:cue;
  if (announcement.kind==='riichi' && anim)
    view.querySelector(`.chair[data-wind="${announcement.wind}"]`)?.classList.add('declared');
  if (announcement.kind!=='discard' && announcement.kind!=='drawTile') banner(announcement,s,!anim||reacting);
}
export function selectTile(rebuild) {
  if(!gpu) return;
  if(rebuild) gpu.mount(view);
  else gpu.refresh(true);
}
export function leaveTable() {
  if (!view) return;
  dropGPU();
  view=null;
  preparePortraits();
}
