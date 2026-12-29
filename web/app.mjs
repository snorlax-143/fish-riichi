import { label, tile, winds, meld } from './tiles.mjs';
import { seatStore } from './seat.mjs';

const el = id => document.getElementById(id);
const screen = el('screen');
const code = new URLSearchParams(location.search).get('room');
const invitation = /^[1-9]\d{5}$/.test(code) ? code : '';
const base = new URL('./', import.meta.url);
const prefix = base.pathname.slice(0, -1);
const seats = seatStore(prefix);
let session, state, poll, pending = false, selection, declaring = false;
let offset = 0, hideAlert, recovering = false, returnSeats=[], lastSave=0;
const messages = {
  invalid_name: '昵称需为 1 到 12 个字，请避开控制符和特殊符号。',
  invalid_timing:'请按提示填写各阶段的整数秒数。',
  invalid_session: '席位已失效，可能是申请被拒绝、房主移除了你或牌局已开始。',
  room_gone: '找不到这个房间，可能已经解散或过期。',
  fish_busy: '大肥鱼正在另一桌，请稍后再邀请。', fish_offline: '大肥鱼暂未上线，请稍后再邀请。',
  reserved_name:'这个昵称由大肥鱼专用，请换一个昵称。', need_two_ready:'两位玩家都准备好才能开局。',
  review_humans:'有真人正在等候，请先处理入座申请。',
  confirm_replacement:'席位已变化，请重新确认让座人选。', invalid_size:'请选择二人或四人。',
  name_taken: '桌上已有同名玩家，请换个昵称。',
  full: '该桌已经满员。', waiting_full: '申请人数较多，请稍后重试。',
  already_started: '这桌已经开局。', need_four_ready: '四位玩家全部准备后才能开始。',
  creation_limit: '开桌次数较多，请在 15 分钟后再试。',
  rate_limit: '操作太频繁，请稍候。', capacity: '当前可用牌桌已满，请稍后再试。',
  wrong_turn: '这个操作窗口已经结束。', invalid_action: '这项操作当前不可用。',
  no_request: '该申请已经撤回。', host_only: '只有房主能操作。', not_playing: '本场已结束。',
  invalid_origin: '请从牌桌原网址进入。', network: '暂时无法连接，正在核对最新状态。',
};
const tags = {chi:'吃', pon:'碰', kan:'大明杠', ankan:'暗杠', kakan:'加杠', ron:'荣和', tsumo:'自摸',
  pass:'过', nineTerminals:'九种九牌', continue:'继续', riichi:'立直'};
const translate = text => text.replaceAll('ダブル立直', '双立直').replaceAll('ドラ','宝牌')
  .replaceAll('一気通貫','一气通贯').replaceAll('裏','里').replaceAll('対々','对对').replaceAll('門','门')
  .replaceAll('場','场').replaceAll('発','发').replaceAll('發','发').replaceAll('風','风').replaceAll('東','东')
  .replaceAll('槓','杠').replaceAll('槍','抢').replaceAll('無','无').replaceAll('対','对').replaceAll('純','纯')
  .replaceAll('頭','头').replaceAll('順','顺').replaceAll('単騎','单骑').replaceAll('嶺','岭').replaceAll('開','开')
  .replaceAll('撈魚','捞鱼').replaceAll('緑','绿').replaceAll('帯','带').replaceAll('蓮','莲').replaceAll('燈','灯');
const escape = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replaceAll('"','&quot;').replaceAll("'",'&#39;');
const num = n => n.toLocaleString('zh-CN');
const format = s => (s.size === 2 ? '二人' : '四人') + (s.format === 'east' ? '东风' : '半庄');
const identity = p => escape(p.name) + (p.fish ? ' <small class="verified">已验证</small>' : p.kind === 'external' ? ' <small>外接</small>' : '');
const action = (op, text, theme='', disabled=false, id='') =>
  `<button type="button" class="${theme}" data-op="${op}" data-id="${escape(id)}" ${disabled?'disabled':''}>${text}</button>`;
function toast(message) {
  clearTimeout(hideAlert);
  el('toast').textContent = message;
  el('toast').hidden = false;
  hideAlert = setTimeout(() => { el('toast').hidden = true; }, 3900);
}

const clocks = {
  fast:{name:'快打',move:10,reaction:5,settlement:10},
  standard:{name:'标准',move:30,reaction:8,settlement:18},
  relaxed:{name:'长考',move:60,reaction:15,settlement:25},
};
const durations = [['move','出牌',5,120],['reaction','应答',3,30],['settlement','结算',5,60]];
const presetFor = t=>Object.keys(clocks).find(k=>durations.every(([field])=>clocks[k][field]===t[field]))??'custom';
const describeClock = t=>durations.map(([k,n])=>n+' '+t[k]+' 秒').join(' · ');
function timingFields(t=clocks.standard) {
  const mode=presetFor(t);
  return `<fieldset class="timing"><legend>每次操作时限</legend>
    <select name="preset" aria-label="计时方案">
      ${Object.entries(clocks).map(([k,v])=>`<option value="${k}" ${mode===k?'selected':''}>${v.name}　${describeClock(v)}</option>`).join('')}
      <option value="custom" ${mode==='custom'?'selected':''}>自定义时限</option>
    </select>
    <div class="seconds" ${mode==='custom'?'':'hidden'}>
      ${durations.map(([k,n,min,max])=>`<label>${n}（秒）<input name="${k}" type="number" inputmode="numeric" required min="${min}" max="${max}" step="1" value="${t[k]}" ${mode==='custom'?'':'disabled'}><small>${min}–${max} 秒</small></label>`).join('')}
    </div></fieldset>`;
}
function readTiming(fields){
  const values=clocks[fields.preset]??fields;
  return Object.fromEntries(durations.map(([k])=>[k,Number(values[k])]));
}
document.addEventListener('change',e=>{
  if(e.target.name!=='preset')return;
  const {form,value}=e.target;
  const custom=value==='custom';
  form.querySelector('.seconds').hidden=!custom;
  for(const [k] of durations){
    const field=form.elements.namedItem(k);
    field.disabled=!custom;
    if(!custom)field.value=clocks[value][k];
  }
});
function reviewControl(s){
  return s?.reviewCode? action('copyReview','复制 QQ 复盘关联语','link'):'';
}
function home(join = !!invitation) {
  document.body.dataset.phase = 'home';
  document.title = '大肥鱼雀室 · 日式麻将';
  el('status').textContent = '友人场';
  screen.innerHTML = `<section class="welcome">
    <div class="intro">
      <div class="eyebrow"><span class="dot"></span>日式立直麻将</div>
      <h1>大肥鱼<span>雀室</span></h1>
      <p>两人对坐，或四人围一桌。<br>把房号发给朋友，也可以邀请大肥鱼。</p>
      <div class="still" aria-hidden="true">${['m7','m8','m9','p0','s1','z3','z3','z3'].map(p=>tile(p)).join('')}</div>
      <p class="footnote">友人对局　/　真人优先　/　仅计本场点数</p>
    </div>
    <form id="entry" class="paper">
      ${returnSeats.length?`<div class="resume"><b>继续未完牌桌</b>${returnSeats.map(r=>`<div class="row">${action('resume','返回 '+r.room,'',false,r.room)}${action('forget','忘记席位','link',false,r.room)}</div>`).join('')}</div>`:''}
      <div class="tabs">${action('createTab','创建牌桌',join?'':'on')}${action('joinTab','加入牌桌',join?'on':'')}</div>
      <label>你的昵称<input name="name" required maxlength="24" placeholder="输入桌上显示的名字" autocomplete="off"></label>
      ${join?`<label>六位房间码<input name="room" required inputmode="numeric" pattern="[1-9][0-9]{5}" maxlength="6" placeholder="请输入房间码" value="${invitation}" autocomplete="off"></label>`
        : `<fieldset><legend>牌桌人数</legend><div class="formats">
          <label><input type="radio" name="size" value="4" checked><span><b>四人</b><small>经典场</small></span></label>
          <label><input type="radio" name="size" value="2"><span><b>二人</b><small>单挑场</small></span></label>
        </div></fieldset>
        <fieldset><legend>对局长度</legend><div class="formats">
          <label><input type="radio" name="format" value="east" checked><span><b>东风</b><small>东场</small></span></label>
          <label><input type="radio" name="format" value="south"><span><b>半庄</b><small>东场、南场</small></span></label>
        </div></fieldset>${timingFields()}`}
      <label class="remember"><input type="checkbox" name="remember" checked>记住本机席位 <small>共用设备请关闭</small></label>
      ${join?'<p class="hint">提交申请后，等待房主确认。</p>':''}
      <button class="submit" type="submit">${join?'申请入座':'创建牌桌'} <span>→</span></button>
    </form></section>`;
}

function lobby(s) {
  if (s.phase === 'pending') {
    return `<div class="wait panel"><img src="./fish.svg" alt=""><p class="eyebrow">${format(s)} · ${s.code}</p>
      <h1>等待房主确认</h1><p>已用「${escape(s.me.name)}」申请入座。</p><p class="muted">${describeClock(s.timing)}</p>
      ${action('leave','撤回申请')}</div>`;
  }
  const requests = s.requests ?? [];
  const seated = s.seats.length;
  const full = seated === s.size;
  const outgoing = s.seats.find(p=>p.id===s.prioritySeat);
  const review = outgoing && requests.some(p=>p.kind==='human');
  const ready = full && s.seats.every(p=>p.ready);
  const reserve = seated + requests.filter(p=>p.kind==='human').length >= s.size;
  const fish = s.fish==='inviting'
    ? '正在联系大肥鱼… '+action('cancelFish','取消邀请','link')
    : s.fish==='available' && !full
      ? action('inviteFish','邀请大肥鱼','accent',reserve) : '';
  const note = review ? '真人优先，请先处理入座申请。你确认后，外接牌手才会让座。'
    : ready ? '全员已准备，等待房主开局。'
    : '全员准备后由房主开局。不会自动补位。';
  return `<div class="lobby panel">
    <div class="row lobbyTop"><div><p class="eyebrow">${format(s)} · 房间码</p><h1 class="code">${s.code}</h1></div>
      <div class="actions">${action('copy','复制邀请链接')}${action('copyCode','复制房号')}</div></div>
    <div class="row lobbyTiming"><span>${describeClock(s.timing)}</span>${s.host?action('editTiming','修改时限','link'):''}</div>
    <div class="row"><h2>已入座 ${seated} / ${s.size}</h2><span class="muted">开局时随机分配座风</span></div>
    <div class="seats">${Array.from({length:s.size},(_,i)=>{
      const p=s.seats[i];
      if (!p) return '<div class="vacancy"><span>＋</span>等待入座</div>';
      return `<div class="occupied"><span class="seatIcon">${i+1}</span>
        <div><b>${identity(p)}</b><p>${i===0?'房主 · ':''}${p.id===s.me.id?'你 · ':''}${p.ready?'已准备':'未准备'}</p></div>
        ${s.host && i?action('remove','移出','link',false,p.id):''}</div>`;
    }).join('')}</div>
    ${fish?`<div class="inviteFish"><img src="./fish.svg" alt=""><div><b>大肥鱼</b>
      <p class="muted">${reserve?'有真人正在申请，请优先处理。':'开局前可为真人让座。也可以在群里 @大肥鱼 邀请。'}</p></div>
      <div class="actions">${s.fish==='available' && !reserve?action('copyQQ','复制 QQ 邀请','link'):''}${fish}</div></div>`:''}
    ${s.reviewCode?`<div class="row reviewRow"><span>终局后可在关联群里问大肥鱼的打法。</span>${reviewControl(s)}</div>`:''}
    ${requests.length?`<h3>入座申请</h3>${requests.map(p=>`<div class="row request">
      <b>${identity(p)}</b><div class="actions">${action('reject','婉拒','link',false,p.id)}${action('accept',outgoing && p.kind==='human' ? '同意 · '+escape(outgoing.name)+' 让座':'同意入座',
        'primary',full && (!outgoing || p.kind!=='human'),p.id)}</div>
    </div>`).join('')}`:''}
    <p class="muted">${note}</p>
    <div class="row"><div class="actions">${action('ready',s.me.ready?'取消准备':'准备',s.me.ready?'':'primary')}
      ${s.host?action('start','开始对局','primary',!ready||review):''}</div>${action('leave',s.host?'解散牌桌':'退出房间','link')}</div>
  </div>`;
}

function finished(s) {
  const order = s.seats.map((p,i)=>({...p,rank:s.final.rank[i], score:s.final.scores[i]})).sort((a,b)=>a.rank-b.rank);
  return `<div class="panel end"><div class="eyebrow">${format(s)} · ${s.code}</div>
    <h1>终局排名</h1>${order.map(p=>`<div class="row request ${p.id===s.me.id?'mine':''}">
    <b>${p.rank} 位　${identity(p)} ${p.id===s.me.id?'（你）':''}</b>
    <strong>${num(p.score)} 点</strong></div>`).join('')}
    <div class="actions">${action('result','复制战报')}${reviewControl(s)}${action('home','返回雀室','primary')}</div></div>`;
}

function river(tiles, latest, columns) {
  let rows = '';
  for(let n=0; n<tiles.length; n+=columns) {
    const row = tiles.slice(n,n+columns).map((p,i)=>tile(p,
      (p.includes('*')?'sideways ':'') + (/[+=-]$/.test(p)?'called ':'')
      + (latest && n+i===tiles.length-1 ? 'latest' : ''))).join('');
    rows += '<div class="riverRow">'+row+'</div>';
  }
  return rows;
}

function resultPanel(b) {
  const r = b.outcome;
  const label = r.type === 'draw' ? translate(r.reason) :
    winds[r.winner]+'家'+tags[r.type]+'　'+num(r.value)+' 点';
  const detail = r.type === 'draw' ? '' :
    `<p>${r.yakuman?r.yakuman+' 倍役满':r.han+' 番 '+(r.fu?r.fu+' 符':'')}${r.type==='ron'?' · '+winds[r.from]+'家放铳':''}</p>
     <div class="winHand">${r.tiles.map(p=>tile(p)).join('')}${r.melds.map(meld).join('')}</div>
     <p>${r.yaku.map(p=>translate(p.name)+' '+p.han).join(' · ')}</p>
     ${r.ura.length?'<div class="ura">里宝指示 '+r.ura.map(p=>tile(p)).join('')+'</div>':''}`;
  return `<section class="settle"><h2>${label}</h2>${detail}
    <div class="deltas">${r.delta.map((n,i)=>`<div>${winds[i]}家
      <b class="${n<0?'down':'up'}">${n>0?'+':''}${num(n)}</b>
      <small>${num(b.players[i].score+n)}</small></div>`).join('')}</div>
    <p class="hint">收支含本场及供托。下方为结算后点数。</p>
    ${b.turn?action('move','继续 · <span class="clock"></span>','primary',false,b.turn.options[0].id):'等待其他玩家确认'}
  </section>`;
}
function hand(b) {
  const options = b.turn?.options ?? [];
  const valid = options.filter(o=>o.kind===(declaring?'riichi':'discard'));
  const rack = b.tiles.map((p,i)=>{
    const drawn = b.draw && i===b.tiles.length-1;
    const move = valid.find(o=>o.tile===p && o.drawn===!!drawn);
    const cls = 'pick' + (drawn?' drawn':'') + (selection===i?' selected':'');
    return `<button type="button" aria-label="${drawn?'摸入':''}${label(p)}" class="${cls}" data-op="pick"
      data-index="${i}" data-id="${move?.id??''}" ${move?'':'disabled'}>${tile(p)}</button>`;
  }).join('');
  return '<div class="rack">'+rack+'</div>';
}

function controls(b) {
  if (!b.turn) return b.outcome ? '' : '<span class="muted">'+(b.players[b.wind].riichi?'立直中 · 自动摸切，和牌或暗杠时等你决定':'等待其他玩家操作')+'</span>';
  const opts = b.turn.options;
  const pieces = [];
  if (b.outcome) return '';
  if (!declaring) {
    for (const o of opts.filter(o=>!['discard','riichi'].includes(o.kind))) {
      const win = ['tsumo','ron'].includes(o.kind);
      const caption = tags[o.kind] + (o.meld ? meld(o.meld) : '');
      pieces.push(action('move',caption,win?'primary':'',false,o.id));
    }
  }
  if (opts.some(o=>o.kind==='riichi')) pieces.push(action('declare',declaring?'取消立直':'立直',declaring?'':'accent'));
  if (selection!=null) {
    const move = opts.find(o=>o.kind===(declaring?'riichi':'discard') && o.tile===b.tiles[selection]
        && o.drawn===!!(b.draw && selection===b.tiles.length-1));
    if (move) pieces.push(action('move',(declaring?'立直 · 打':'打出')+label(move.tile),'primary',false,move.id));
  } else if (opts.some(o=>o.kind==='discard')) {
    pieces.unshift('<span class="muted">'+(declaring?'请选择立直宣言牌':'点选手牌，再点一次打出')+'</span>');
  }
  return '<b class="clock"></b>'+pieces.join('');
}

function play(s) {
  const b=s.board;
  const duel=s.size===2;
  const directions=duel?['bottom','top']:['bottom','rightSeat','top','leftSeat'];
  const last=b.events.at(-1);
  const cue = last?.kind==='discard' ? winds[last.wind]+'家'+(last.autoRiichi?'摸切 ':'打出 ')+label(last.tile) :
    last?.kind==='meld' ? winds[last.wind]+'家鸣牌' : last?.kind==='indicator' ? '翻开杠宝牌' : '配牌完成';
  const chairs=b.players.map(p=>{
    const who=s.seats[p.seat];
    const dir=directions[(p.wind-b.wind+s.size)%s.size];
    const lastDiscard=last?.kind==='discard' && p.wind===last.wind;
    const density=p.discards.length>(duel?42:24)?' packed':p.discards.length>(duel?28:18)?' long':'';
    // A public count derived only from visible melds, never other hands.
    const backs=dir==='bottom'?'':'<div class="backs '+dir+'" aria-hidden="true">'
      + '<i></i>'.repeat(13 - 3*p.melds.length) + '</div>';
    return `${backs}<div class="chair ${dir} ${p.wind===b.activeWind?'active':''}">
      <b class="wind">${winds[p.wind]}</b><div class="player"><div>${identity(who)}</div>
      <strong>${num(p.score)}</strong>${p.riichi?' <small class="stick">立直</small>':''}</div></div>
      <div class="river ${dir}${density}">${river(p.discards,lastDiscard,duel?14:6)}</div>
      <div class="melds ${dir}">${p.melds.map(meld).join('')}</div>`;
  }).join('');
  return `<div class="tableView${duel?' duel':''}"><section class="felt">
    <div class="tableName"><b>${format(s)}</b><br>房间 ${s.code}</div>
    <div class="indicator">宝牌指示<span>${b.indicators.map(p=>tile(p)).join('')}</span></div>
    <div class="center"><strong>${winds[b.round]}${'一二三四'[b.hand]}局</strong>
    <span>余 ${b.remaining} 张</span><small>${b.honba} 本场 · ${b.sticks} 供托</small></div>
    ${chairs}
    <div class="current">${cue}</div>
    ${b.outcome?resultPanel(b):''}
  </section>
  ${b.outcome?'':`<div id="controls" class="controls">${controls(b)}</div>${hand(b)}`}
  </div>`;
}

function render() {
  document.body.dataset.phase=state.phase;
  document.title='房间 '+state.code+' · 大肥鱼雀室';
  el('status').textContent='已连接';
  if (state.phase==='playing') screen.innerHTML=play(state);
  else if (state.phase==='finished') screen.innerHTML=finished(state);
  else screen.innerHTML=lobby(state);
  tick();
}
function tick() {
  const turn=state?.board?.turn;
  if (!turn) return;
  const sec=Math.max(0,Math.ceil((turn.deadline-Date.now()-offset)/1000));
  document.querySelectorAll('.clock').forEach(e=>{
    e.textContent=sec+' 秒';
    e.classList.toggle('urgent', sec<=4);
  });
}
setInterval(tick, 250);

function accept(next, force=false) {
  if (state && next.revision < state.revision) return;
  offset=next.now-Date.now();
  connection(false);
  next.timing??=clocks.standard;
  if(state?.timing && describeClock(state.timing)!==describeClock(next.timing))
    toast('时限已调整'+(next.host?'':'，请重新准备'));
  if(state?.reviewCode && state.reviewCode!==next.reviewCode)
    toast('大肥鱼已离座，这次邀请不会生成复盘。');
  if(el('guide').open){
    el('timerInfo').textContent=describeClock(next.timing);
    el('reviewControls').innerHTML=reviewControl(next);
  }
  if(next.phase!=='lobby' && el('timerDialog').open)el('timerDialog').close();
  // The host can still return to copy the pairing text after a reload.
  if(next.phase==='finished')void seats.save(session,false,Math.max(0,next.expires-next.now));
  else if(Date.now()-lastSave>60000){lastSave=Date.now();void seats.save(session);}
  if (!force && next.revision === state?.revision) return;
  if (state?.board?.turn?.id!==next.board?.turn?.id) { selection=null; declaring=false; }
  state=next;
  render();
}

async function api(path, body, token, signal) {
  // Android WebViews may have AbortController without AbortSignal.any.
  const request=new AbortController();
  const abort=()=>request.abort();
  const timer=setTimeout(abort, body?10000:26000);
  if(signal?.aborted) abort();
  signal?.addEventListener('abort',abort,{once:true});
  try {
    const result=await fetch(prefix + path,{
      method:body?'POST':'GET',
      headers:{...(body && {'Content-Type':'application/json'}),...(token && {Authorization:'Bearer '+token})},
      body:body && JSON.stringify(body), credentials:'omit', redirect:'error',signal:request.signal,
    });
    const data=await result.json();
    if(!result.ok) throw Object.assign(Error(data.error || 'network'),{http:result.status});
    return data;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort',abort);
  }
}

function connection(lost, message='正在重连，倒计时仍会继续') {
  recovering=lost;
  el('network').hidden=!lost;
  document.body.classList.toggle('disconnected',lost);
  screen.inert=lost;
  if(lost) {
    el('networkText').textContent=message;
    el('status').textContent='正在重连…';
    if(el('timerDialog').open) el('timerDialog').close();
  } else el('status').textContent=session?'已连接':'友人场';
}
function reset() {
  poll?.abort();
  if(session)void seats.forget(session);
  poll=session=state=null;
  selection=null;
  declaring=false;
  lastSave=0;
  if(el('timerDialog').open)el('timerDialog').close();
  if(el('guide').open)el('guide').close();
  connection(false);
  history.replaceState(null,'',base.pathname);
  home(false);
}
function problem(error) {
  const reason=error?.message;
  if (session && (reason==='invalid_session'||reason==='room_gone')) reset();
  toast(messages[reason] || '网络或操作异常，请检查连接后重试。');
}
function pause(ms,signal) {
  return new Promise(resolve=>{
    const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',done);resolve()};
    const timer=setTimeout(done,ms);
    signal.addEventListener('abort',done,{once:true});
  });
}
function saveAction(body) {
  if(body)session.action=body;
  else delete session.action;
  seats.tab(session);
}
async function sync(immediate=true) {
  poll?.abort();
  const control=poll=new AbortController();
  let tries=0;
  while (session && !control.signal.aborted && state?.phase!=='finished') {
    const current=session, {room,token}=current;
    const path='/api/rooms/'+room;
    const fresh=immediate||tries>0||!state||!!current.action;
    try {
      const result=await api(path+(fresh?'':'?since='+state.revision),null,token,control.signal);
      if (control.signal.aborted || session!==current) return;
      const queued=current.action;
      const turn=result.state.board?.turn;
      // An interrupted POST may have succeeded. Replay only the same request
      // for a still-live turn; no queued click can target a later draw.
      if(queued) {
        if(queued.op==='act' && turn && turn.id===queued.turnId && turn.deadline>result.state.now &&
           turn.options.some(o=>o.id===queued.actionId)) {
          try {
            const sent=await api(path+'/command',queued,token,control.signal);
            if(control.signal.aborted || session!==current)return;
            result.state=sent.state;
          } catch (err) {
            if(control.signal.aborted || session!==current)return;
            if(['wrong_turn','invalid_action','not_playing','conflict','invalid_request'].includes(err.message)){
              saveAction(null);
              immediate=true;
              continue;
            }
            throw err;
          }
        }
        saveAction(null);
      }
      accept(result.state,fresh);
      tries=0;
      immediate=false;
    } catch(error) {
      if (control.signal.aborted || session!==current) return;
      if (['invalid_session','room_gone'].includes(error.message)) { problem(error);return; }
      connection(true);
      await pause(Math.min(8000,650*2**Math.min(4,tries++)),control.signal);
    }
  }
}
function resume(saved){
  returnSeats=[];
  session=saved;
  seats.tab(session);
  history.replaceState(null,'',base.pathname+'?room='+session.room);
  screen.innerHTML='<div class="wait"><h2>正在返回牌桌…</h2><p class="muted">核对原席位与最新进度</p></div>';
  connection(true,'正在恢复席位…');
  sync();
}
async function join(form) {
  const fields=Object.fromEntries(new FormData(form));
  const url=fields.room?'/api/rooms/'+fields.room+'/join':'/api/rooms';
  const result=await api(url,{name:fields.name,format:fields.format,size:fields.size?Number(fields.size):undefined,
    ...(!fields.room && {timing:readTiming(fields)})});
  returnSeats=[];
  session={token:result.token,room:result.state.code,remember:!!fields.remember};
  const stored=await seats.save(session,true);
  if(stored==='none') toast('浏览器禁用了存储，请勿关闭或刷新页面。');
  else if(session.remember && stored!=='device')toast('本机存储不可用，请保留当前标签页。');
  history.replaceState(null,'',base.pathname+'?room='+session.room);
  accept(result.state,true);
  sync(false);
}
async function submit(body) {
  const current=session;
  if(!current||recovering)return;
  poll?.abort();
  if(body.op==='act')saveAction(body);
  let refresh=false;
  try {
    const answer=await api('/api/rooms/'+current.room+'/command',body,current.token);
    if (current!==session) return;
    if (body.op==='act')saveAction(null);
    if (answer.status==='left') reset();
    else accept(answer.state,true);
  } catch(error) {
    if(current!==session)return;
    refresh=true;
    if(error.http>=400 && error.http<500){
      if(body.op==='act')saveAction(null);
      throw error;
    }
    connection(true,'连接中断，正在核对最新操作…');
  } finally {
    if (session===current) sync(refresh||recovering);
  }
}

async function copy(value,message='已复制') {
  try { await navigator.clipboard.writeText(value); toast(message); }
  catch { window.prompt('请复制下面的内容',value); }
}

async function click(btn) {
  const {op,id}=btn.dataset;
  if (op==='joinTab'||op==='createTab') {
    const value=el('entry').elements.name.value;
    const remember=el('entry').elements.remember.checked;
    home(op==='joinTab');
    el('entry').elements.remember.checked=remember;
    el('entry').elements.name.value=value;
    return;
  }
  if(op==='resume'||op==='forget'){
    const selected=returnSeats.find(s=>s.room===id);
    if(!selected)return;
    if(op==='resume')return resume(selected);
    if(!confirm('忘记本机席位后，无法再凭房号取回。确定忘记吗？'))return;
    await seats.forget(selected);
    returnSeats=returnSeats.filter(s=>s!==selected);
    return home();
  }
  if (op==='home') return reset();
  if (!state) return;
  if(op==='editTiming' && state.host && state.phase==='lobby'){
    el('timerFields').innerHTML=timingFields(state.timing);
    el('timerDialog').showModal();
    return;
  }
  if(op==='copyReview'){
    if(state.host&&state.reviewCode)
      return copy('关联复盘 '+state.code+' '+state.reviewCode,'只可关联一个群。在目标 QQ 群 @大肥鱼 后粘贴');
    return;
  }
  if (op==='copyCode') return copy(state.code);
  if (op==='copyQQ') return copy('来打麻将，房号 '+state.code,'已复制。在 QQ 群里 @大肥鱼 后粘贴');
  if (op==='copy') return copy(base.href+'?room='+state.code);
  if (op==='result') {
    const lines=state.seats.map((p,i)=>({rank:state.final.rank[i],text:p.name+' '+num(state.final.scores[i])+' 点'}))
      .sort((a,b)=>a.rank-b.rank).map(p=>p.rank+' 位　'+p.text);
    return copy(['大肥鱼雀室 · '+format(state), ...lines].join('\n'));
  }
  if (op==='leave' && state.host && !confirm('解散后所有人都将离开这张牌桌，确定解散吗？')) return;
  if (op==='declare') { declaring=!declaring; selection=null; render(); return; }
  if (op==='pick' && selection!==Number(btn.dataset.index)) {
    selection=Number(btn.dataset.index); render(); return;
  }
  if (op==='move'||op==='pick') {
    const turn=state.board?.turn;
    if (!turn || !turn.options.some(o=>o.id===id)) return;
    return submit({op:'act', turnId:turn.id,actionId:id,requestId:crypto.randomUUID()});
  }
  if (op==='accept') return submit({op,id,replaceId:state.prioritySeat || undefined});
  return submit({op,id,ready:!state.me.ready});
}

async function exclusive(run) {
  if (pending) return;
  pending=true;
  screen.setAttribute('aria-busy','true');
  try { await run(); } catch (error) { problem(error); }
  finally { pending=false; screen.removeAttribute('aria-busy'); }
}
screen.addEventListener('submit',event=>{event.preventDefault();exclusive(()=>join(event.target));});
screen.addEventListener('click',event=>{
  const btn=event.target.closest('button[data-op]');
  if(btn && !btn.disabled) exclusive(()=>click(btn));
});
el('rules').onclick=()=>{
  const t=state?.timing??(el('entry')?.elements.namedItem('preset')
    ?readTiming(Object.fromEntries(new FormData(el('entry')))):clocks.standard);
  el('timerInfo').textContent=describeClock(t);
  el('reviewControls').innerHTML=reviewControl(state);
  el('guide').showModal();
};
el('reviewControls').onclick=e=>{
  const button=e.target.closest('button[data-op]');
  if(button)exclusive(()=>click(button));
};
el('dismiss').onclick=()=>el('guide').close();
el('guide').onclose=()=>{el('reviewControls').replaceChildren()};
el('closeTimer').onclick=()=>el('timerDialog').close();
el('timerForm').onsubmit=e=>{
  e.preventDefault();
  const timing=readTiming(Object.fromEntries(new FormData(e.target)));
  el('timerDialog').close();
  exclusive(()=>submit({op:'timing',timing}));
};
function reconnect(){
  if(!session || state?.phase==='finished' || pending)return;
  sync(true);
}
window.addEventListener('offline',()=>{
  if(session && state?.phase!=='finished'){
    poll?.abort();
    connection(true,'网络已断开，牌桌仍在计时');
    if(!pending)sync();
  }
});
el('retry').onclick=reconnect;
window.addEventListener('online',reconnect);
window.addEventListener('pageshow',e=>{if(e.persisted)reconnect()});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)reconnect()});
returnSeats=await seats.recover(invitation);
if(returnSeats.length===1)resume(returnSeats[0]);
else home();
