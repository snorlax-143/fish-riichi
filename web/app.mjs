import { label, tile, winds, meld, markPublic } from './tiles.mjs';
import { setupScene, showTable, leaveTable, selectTile, callName, limitName, throwOrigin, faceClass, portraitPath } from './scene.mjs';
import { seatStore } from './seat.mjs';

const el = id => document.getElementById(id);
const screen = el('screen');
const icon = name => '<svg class="icon" aria-hidden="true"><use href="#'+name+'"/></svg>';
function portrait(person,seat,style='portrait') {
  const path=portraitPath(person);
  const tag=style==='shot'?'i':'span';
  return `<${tag} aria-hidden="true" class="${style} ${faceClass(person,seat)}${path?' qqFace':''}">${path?`<img src="${path}" alt="">`:''}</${tag}>`;
}
let cinema, entryDraft={};
const code = new URLSearchParams(location.search).get('room');
const invitation = /^[1-9]\d{5}$/.test(code) ? code : '';
const base = new URL('./', import.meta.url);
const prefix = base.pathname.slice(0, -1);
const seats = seatStore(prefix);
let session, state, poll, pending = false, selection, declaring = false;
let offset = 0, hideAlert, recovering = false, returnSeats=[], lastSave=0;
const messages = {
  invalid_qq:'请填写 5 到 12 位 QQ 号，首位不能为 0。',
  name_contains_qq:'为保护隐私，请不要将完整 QQ 号用作昵称。',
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
  .replaceAll('撈魚','捞鱼').replaceAll('緑','绿').replaceAll('帯','带').replaceAll('蓮','莲').replaceAll('燈','灯').replaceAll('盃','杯');
const escape = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replaceAll('"','&quot;').replaceAll("'",'&#39;');
const num = n => n.toLocaleString('zh-CN');
const format = s => (s.size === 2 ? '二人' : '四人') + (s.format === 'east' ? '东风' : '半庄');
const identity = p => escape(p.name) + (p.fish ? ' <small class="verified">已验证</small>' : p.kind === 'external' ? ' <small>外接</small>' : '');
const seatLabel = p => p.fish
  ? '大肥鱼 <small class="verified checkMark" aria-label="已验证" title="已验证的大肥鱼">✓</small>'
  : identity(p);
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
      ${Object.entries(clocks).map(([k,v])=>`<option value="${k}" ${mode===k?'selected':''}>${v.name}　出牌 ${v.move} · 应答 ${v.reaction} · 结算 ${v.settlement} 秒</option>`).join('')}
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
function applyPreset({form,value}) {
  const custom=value==='custom';
  form.querySelector('.seconds').hidden=!custom;
  for(const [k] of durations){
    const field=form.elements.namedItem(k);
    field.disabled=!custom;
    if(!custom)field.value=clocks[value][k];
  }
}
document.addEventListener('change',e=>{
  if(e.target.name==='preset')applyPreset(e.target);
});
function reviewControl(s){
  return s?.reviewCode? action('copyReview','复制 QQ 复盘关联语','link'):'';
}
function home(join = !!invitation) {
  leaveTable();
  el('endMatch').hidden=true;
  closeBook();
  if(el('endDialog').open)el('endDialog').close();
  document.body.dataset.phase='home';
  document.title='大肥鱼雀室 · 日式麻将';
  el('status').textContent='友人场';
  const choose=(key,v,content,checked)=>`<label><input type="radio" name="${key}" value="${v}" ${(entryDraft[key]?entryDraft[key]===v:checked)?'checked':''}><span>${content}</span></label>`;
  screen.innerHTML=`<section class="welcome">
    <div class="intro">
      <div class="strap"><i></i>日 式 立 直 麻 将<i></i></div>
      <h1>大肥鱼<span>雀室</span><em aria-hidden="true">友<br>人</em></h1>
      <div class="signature" aria-hidden="true">FISH <b>✦</b> RIICHI</div>
    </div>
    <form id="entry" class="paper">
      ${returnSeats.length?`<div class="resume"><b>继续未完牌桌</b>${returnSeats.map(r=>`<div class="row">${action('resume','返回 '+r.room,'',false,r.room)}${action('forget','忘记席位','link',false,r.room)}</div>`).join('')}</div>`:''}
      <div class="tabs">
        ${action('createTab','创建牌桌',join?'':'on')}
        ${action('joinTab','加入牌桌',join?'on':'')}
      </div>
      <div class="account">
        <label class="field">QQ 号登录<span>${icon('user')}<input name="qq" required inputmode="numeric" pattern="[1-9][0-9]{4,11}" title="请填写 5 到 12 位 QQ 号" maxlength="12" placeholder="输入 QQ 号" autocomplete="off" aria-describedby="accountHint"></span></label>
        <label class="field">昵称 <small>选填</small><span><input name="name" maxlength="24" placeholder="默认显示尾号" autocomplete="off"></span></label>
      </div>
      <p id="accountHint">使用 QQ 头像，不验证归属，无需密码。</p>
      ${join?`<label class="field">六位房间码<span>${icon('room')}<input name="room" required inputmode="numeric" pattern="[1-9][0-9]{5}" maxlength="6" placeholder="请输入房间码" autocomplete="off"></span></label>`
        : `<div class="matchOptions"><fieldset><legend>牌桌人数</legend><div class="formats">
          ${choose('size','4','<b>四人</b><small>经典场</small>',true)}
          ${choose('size','2','<b>二人</b><small>单挑场</small>')}
        </div></fieldset>
        <fieldset><legend>对局长度</legend><div class="formats">
          ${choose('format','east',icon('sun')+'<b>东风</b>',true)}
          ${choose('format','south',icon('moon')+'<b>半庄</b>')}
        </div></fieldset></div>${timingFields()}`}
      <label class="remember"><input type="checkbox" name="remember" checked>记住本机席位 <small>共用设备请关闭</small></label>
      ${join?'<p class="hint">提交申请后，等待房主确认。</p>':''}
      <button class="submit primary" type="submit">${join?'申请入座':'创建牌桌'}${icon('arrow')}</button>
      ${action('preview',icon('watch')+'演出预览','watch')}
    </form></section>`;
  const fields=el('entry').elements;
  fields.qq.value=entryDraft.qq??'';
  fields.name.value=entryDraft.name??'';
  fields.remember.checked=entryDraft.remember??true;
  if(join) fields.room.value=entryDraft.room??invitation;
  else if(entryDraft.preset) {
    fields.preset.value=entryDraft.preset;
    applyPreset(fields.preset);
    if(entryDraft.preset==='custom') {
      for(const [key] of durations) fields.namedItem(key).value=entryDraft[key];
    }
  }
  document.querySelector('.tabs .on').setAttribute('aria-pressed','true');
}
function rememberEntry() {
  const form=el('entry');
  // FormData omits unchecked checkboxes. Never re-enable storage on tab changes.
  Object.assign(entryDraft,Object.fromEntries(new FormData(form)),{remember:form.elements.remember.checked});
}

function lobby(s) {
  if (s.phase === 'pending') {
    return `<div class="wait panel">${portrait(s.me,0)}<p class="eyebrow">${format(s)} · ${s.code}</p>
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
      <div class="actions">${action('copy',icon('copy')+'复制邀请链接')}${action('copyCode','复制房号')}</div></div>
    <div class="row lobbyTiming"><span>${describeClock(s.timing)}</span>${s.host?action('editTiming','修改时限','link'):''}</div>
    <div class="row"><h2>已入座 ${seated} / ${s.size}</h2><span class="muted">开局时随机分配座风</span></div>
    <div class="seats">${Array.from({length:s.size},(_,i)=>{
      const p=s.seats[i];
      if (!p) return '<div class="vacancy"><span>＋</span>等待入座</div>';
      return `<div class="occupied ${p.ready?'ready':''}">${portrait(p,i)}
        <div><b>${identity(p)}</b><p>${i===0?'房主 · ':''}${p.id===s.me.id?'你 · ':''}${p.ready?'已准备':'未准备'}</p></div>
        ${s.host && i?action('remove','移出','link',false,p.id):''}</div>`;
    }).join('')}</div>
    ${fish?`<div class="inviteFish"><img src="./api/avatars/fish" alt=""><div><b>大肥鱼</b>
      <p class="muted">${reserve?'有真人正在申请，请优先处理。':'开局前可为真人让座。也可以在群里 @大肥鱼 邀请。'}</p></div>
      <div class="actions">${s.fish==='available' && !reserve?action('copyQQ','复制 QQ 邀请','link'):''}${fish}</div></div>`:''}
    ${s.reviewCode?`<div class="row reviewRow"><span>终局后可在关联群里问大肥鱼的打法。</span>${reviewControl(s)}</div>`:''}
    ${requests.length?`<h3>入座申请</h3>${requests.map(p=>`<div class="row request">
      <b>${portrait(p,0)}${identity(p)}</b><div class="actions">${action('reject','婉拒','link',false,p.id)}${action('accept',outgoing && p.kind==='human' ? '同意 · '+escape(outgoing.name)+' 让座':'同意入座',
        'primary',full && (!outgoing || p.kind!=='human'),p.id)}</div>
    </div>`).join('')}`:''}
    <p class="muted">${note}</p>
    <div class="row"><div class="actions">${action('ready',s.me.ready?'取消准备':'准备',s.me.ready?'':'primary')}
      ${s.host?action('start','开始对局','primary',!ready||review):''}</div>${action('leave',s.host?'解散牌桌':'退出房间','link')}</div>
  </div>`;
}

function recap(s) {
  return (s.final.hands??[]).map(h=>{
    const title=winds[h.round]+'一二三四'[h.hand]+'局'+(h.honba?' · '+h.honba+' 本场':'');
    const name=i=>s.seats[i].name;
    const result=h.type==='interrupted'?'未完局，未结算':h.type==='draw'?translate(h.reason):
      name(h.winner)+(h.type==='tsumo'?' 自摸':' 荣和，'+name(h.from)+' 放铳');
    const yaku=[...(h.yaku??[]).map(translate), h.han?h.han+' 番':'', h.fu?h.fu+' 符':''].filter(Boolean).join(' · ');
    const changes=h.delta?.map((n,i)=>name(i)+' '+(n>0?'+':'')+num(n)).join('　');
    const notes=h.counts.map((v,i)=>name(i)+' 出牌 '+v.discards+' 张'+
      (v.timeouts?'，超时 '+v.timeouts+' 张':'')+(v.riichiAuto?'，立直自动 '+v.riichiAuto+' 张':'')).join('　');
    return {title,result,detail:[yaku,changes,notes].filter(Boolean)};
  });
}

function finalNote(s) {
  if(!s.final.endedEarly)return '';
  return '房主提前结束，当前点数不计入战绩。'+(s.final.sticks?'桌面另有 '+s.final.sticks+' 根立直棒未分配。':'');
}

function finished(s) {
  const order = s.seats.map((p,i)=>({...p,seat:i,rank:s.final.rank[i], score:s.final.scores[i]})).sort((a,b)=>a.rank-b.rank);
  const hands=recap(s);
  return `<div class="panel end"><div class="eyebrow">${format(s)} · ${s.code}</div>
    <h1>${s.final.endedEarly?'对局已提前结束':'终局排名'}</h1>
    ${s.final.endedEarly?`<p class="muted">${finalNote(s)}</p>`:''}
    ${order.map(p=>`<div class="standing ${p.rank===1&&!s.final.endedEarly?'champion':''} ${p.id===s.me.id?'mine':''}">
      <span class="place">${p.rank}<small> 位</small></span>${portrait(p,p.seat)}
      <b>${identity(p)} ${p.id===s.me.id?'（你）':''}</b>
      <strong>${num(p.score)} <small>点</small></strong></div>`).join('')}
    <div class="actions">${action('result','复制战报')}${reviewControl(s)}${action('home','返回雀室','primary')}</div>
    ${hands.length?`<section class="recap"><h2>对局复盘</h2>
      ${s.final.truncated?'<p>仅保留最近 80 条记录。</p>':''}
      ${hands.map(({title,result,detail})=>`<details ${hands.length<=3?'open':''}>
        <summary><b>${escape(title)}</b> ${escape(result)}</summary>
        ${detail.map(line=>`<p>${escape(line)}</p>`).join('')}
      </details>`).join('')}</section>`:''}</div>`;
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

// Enlarge only the public row the player touched. The inspector never sees
// hands or legal moves and doesn't keep a second copy after it closes.
const inspection=el('inspection');
inspection.onclose=()=>{if(!inspection.open) inspection.replaceChildren();};
function inspectRiver(who,p,latest,duel) {
  if (el('controls')?.querySelector('.urgent')) return toast('本轮操作时间即将结束，请先完成选择。');
  inspection.innerHTML=`<div class="inspectionHead">
    ${portrait(who,p.seat)}<div><h2 id="riverTitle">${winds[p.wind]}家牌河 · ${p.discards.length} 张</h2>
    <p>${identity(who)}　${num(p.score)} 点</p></div>
    <form method="dialog"><button class="square" aria-label="关闭牌河">${icon('close')}</button></form>
    </div>
    <div class="inspected${duel?' paired':''}">
      ${river(p.discards,latest,duel?7:6)||'<p>还没有弃牌</p>'}
    </div>
    ${p.melds.length?`<div class="openSets">副露 ${p.melds.map(meld).join('')}</div>`:''}
    <p class="legend">横置为立直宣言，划线的牌已被鸣走。</p>
    ${el('controls')?.querySelector('.clock')?'<p class="reviewTime">对局仍在计时　<b class="clock"></b></p>':''}`;
  if (selection!=null) markPublic(inspection,state.board.tiles[selection]);
  tick();
  inspection.showModal();
}

function resultPanel(s) {
  const b=s.board, r=b.outcome, draw=r.type==='draw';
  const title=draw?translate(r.reason):tags[r.type];
  const winner=draw?null:b.players[r.winner];
  const who=draw?'':s.seats[winner.seat];
  const detail=draw?'':`<div class="victor">
    <div><b>${winds[r.winner]}家 · ${identity(who)}</b>
    <p>${r.yakuman?'':r.han+' 番 '+(r.fu?r.fu+' 符':'')}${r.type==='ron'?' '+winds[r.from]+'家放铳':''}</p></div>
    <strong>${num(r.value)}<small> 点</small></strong></div>
    <div class="winHand">${r.tiles.map((p,i)=>tile(p,i===r.tiles.length-1?'won':'')).join('')}${r.melds.map(meld).join('')}</div>
    <p class="yaku">${r.yaku.map(p=>'<span>'+translate(p.name)+' '+p.han+'</span>').join('')}</p>
    ${r.ura.length?'<div class="ura">里宝指示 '+r.ura.map(p=>tile(p)).join('')+'</div>':''}`;
  return `<section class="settle"><div class="scorePaper">
    <div class="resultHead ${r.type}">
      ${draw?'':portrait(who,winner.seat,'shot')}
      <h2>${title}</h2>${draw?'':'<span>'+limitName(r)+'</span>'}
    </div>${detail}
    <div class="deltas">${r.delta.map((n,i)=>`<div class="${i===b.wind?'mine':''}">${winds[i]}家${i===b.wind?' · 你':''}
      <b class="${n<0?'down':'up'}">${n>0?'+':''}${num(n)}</b>
      <small>${num(b.players[i].score+n)}</small></div>`).join('')}</div>
    <p class="hint">收支含本场及供托，底行为结算后点数。</p>
    ${cinema?'':b.turn?action('move','继续 · <span class="clock"></span>','primary',false,b.turn.options[0].id):'等待其他玩家确认'}
  </div></section>`;
}
function hand(b) {
  const options = b.turn?.options ?? [];
  const valid = options.filter(o=>o.kind===(declaring?'riichi':'discard'));
  const rack = b.tiles.map((p,i)=>{
    const drawn = b.draw && i===b.tiles.length-1;
    const move = valid.find(o=>o.tile===p && o.drawn===!!drawn);
    const cls = 'pick' + (drawn?' drawn':'') + (selection===i?' selected':'');
    return `<button type="button" aria-label="${drawn?'摸入':''}${label(p)}" class="${cls}" data-op="pick"
      aria-pressed="${selection===i}" data-index="${i}" data-id="${move?.id??''}" ${move?'':'disabled'}>${tile(p)}</button>`;
  }).join('');
  return '<div class="rack">'+rack+'</div>';
}

const confirmation = value => (declaring?'立直 · 打':'打出')+label(value);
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
    if (move) pieces.push(action('move',confirmation(move.tile),'primary confirm',false,move.id));
  } else if (opts.some(o=>o.kind==='discard')) {
    pieces.unshift('<span class="muted">'+(declaring?'请选择立直宣言牌':'点选手牌，再点一次打出')+'</span>');
  }
  return '<b class="clock"></b>'+pieces.join('');
}

function play(s) {
  const b=s.board;
  const size=s.size??b.players.length,duel=size===2;
  const directions=duel?['bottom','top']:['bottom','rightSeat','top','leftSeat'];
  const last=b.events.at(-1);
  const cue = last?.kind==='discard' ? winds[last.wind]+'家'+(last.tile.includes('*')?'立直 · ':last.autoRiichi?'摸切 ':'打出 ')+label(last.tile) :
    last?.kind==='meld' ? winds[last.wind]+'家'+callName(last.meld) : last?.kind==='indicator' ? '翻开杠宝牌' : '配牌完成';
  const chairs=b.players.map(p=>{
    const who=s.seats[p.seat];
    const dir=directions[(p.wind-b.wind+size)%size];
    const lastDiscard=last?.kind==='discard' && p.wind===last.wind;
    const density=p.discards.length>(duel?42:24)?' packed':p.discards.length>(duel?28:18)?' long':'';
    // A public count derived only from visible melds, never other hands.
    const backs=dir==='bottom'?'':'<div class="backs '+dir+'" aria-hidden="true">'
      + '<i></i>'.repeat(13 - 3*p.melds.length) + '</div>';
    return `${backs}<div data-wind="${p.wind}" class="chair ${dir} ${p.wind===b.activeWind?'active':''}">
      ${portrait(who,p.seat)}<b class="wind">${winds[p.wind]}</b><div class="player"><div title="${escape(who.name)}">${seatLabel(who)}</div>
      <strong>${num(p.score)}</strong>${p.riichi?' <small class="stick">立直</small>':''}</div>
      ${b.outcome?'':`<button type="button" class="inspectSeat" aria-haspopup="dialog" title="放大牌河" aria-label="查看${winds[p.wind]}家${escape(who.name)}的牌河"></button>`}</div>
      <div class="river ${dir}${density}" data-wind="${p.wind}">${river(p.discards,lastDiscard,duel?14:6)}</div>
      <div class="melds ${dir}">${p.melds.map(meld).join('')}</div>`;
  }).join('');
  return `<div class="tableView${duel?' duel':''}"><section class="felt" aria-label="麻将桌">
    <div class="wake" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
    <div class="tableName"><b>${format(s)}</b><br>${cinema?'演出预览':'房间 '+s.code}</div>
    <div class="indicator">宝牌指示<span>${b.indicators.map(p=>tile(p)).join('')}</span></div>
    <div class="center turn-${directions[(b.activeWind-b.wind+size)%size]}"><strong>${winds[b.round]}${'一二三四'[b.hand]}局</strong>
    <span>余 <b>${b.remaining}</b> 张</span><small><i class="ten"></i> ${b.honba} 本场 <i class="thousand"></i> ${b.sticks} 供托</small></div>
    ${chairs}
    <div class="current" role="status">${cue}</div>
    ${b.outcome?resultPanel(s):''}
  </section>
  ${cinema?cinema.controls():b.outcome?'':`<div id="controls" class="controls">${controls(b)}</div>`}
  ${b.outcome?'':hand(b)}
  </div>`;
}

function displayTable(snapshot, previous) {
  if (inspection.open) inspection.close();
  el('yaku').hidden=false;
  bookState=snapshot;
  const origin=throwOrigin(snapshot,previous);
  screen.innerHTML=play(snapshot);
  if (selection!=null) markPublic(screen.querySelector('.felt'),snapshot.board.tiles[selection]);
  const {seats,size,board:{players,events,outcome}}=snapshot;
  if (!outcome) screen.querySelector('.felt').onclick=event=>{
    const target=event.target.closest('.inspectSeat,.river .tile');
    if (!target) return;
    const player=players[Number(target.closest('[data-wind]').dataset.wind)];
    const last=events.at(-1);
    inspectRiver(seats[player.seat],player,last?.kind==='discard'&&last.wind===player.wind,size===2);
  };
  showTable(screen.firstElementChild,snapshot,previous,origin);
}

// Selecting a tile is local. Keep the river, portraits, canvas and focused
// buttons intact. Only a change of legal actions needs a new rack.
function refreshChoice(picked) {
  const b=state.board;
  if(!picked) screen.querySelector('.rack').outerHTML=hand(b);
  else {
    const prev=screen.querySelector('.pick.selected');
    prev?.classList.remove('selected');
    prev?.setAttribute('aria-pressed','false');
    picked.classList.add('selected');
    picked.setAttribute('aria-pressed','true');
  }
  // While choosing between legal tiles, keep the clock and unrelated actions
  // mounted. Both clicks and the confirmation must submit the same option ID.
  const confirm=el('controls').querySelector('.confirm');
  if (picked && confirm) {
    confirm.dataset.id=picked.dataset.id;
    confirm.textContent=confirmation(b.tiles[selection]);
  } else {
    el('controls').innerHTML=controls(b);
    tick();
  }
  markPublic(screen.querySelector('.felt'),b.tiles[selection]);
  selectTile(!picked);
}

const book=el('yakuGuide');
let bookState,guide,reading,closeAt;
function closeBook(){
  el('yaku').hidden=true;
  bookState=null;
  reading?.abort();
  if(book.open)book.close();
}
async function readBook(fresh=false){
  reading?.abort();
  const {signal}=reading=new AbortController();
  const s=bookState, b=s.board;
  const id=screen.querySelector('.pick.selected')?.dataset.id||undefined;
  const current=()=>!signal.aborted && book.open && bookState===s;
  const panel=el('yakuHand');
  panel.textContent=fresh?'正在打开役种速查…':'正在更新本手提示…';
  try {
    const {createGuide}=await import('./yaku.mjs');
    if(!current())return;
    guide??=createGuide(translate,escape);
    if(fresh)guide.open(s.size);
    const preview=!session || b.outcome ? null :
      await api('/api/rooms/'+session.room+'/yaku',{serial:b.serial,actionId:id},session.token,signal);
    if(current())guide.show(s,preview);
  } catch {
    if(current())panel.textContent=guide?'本手提示暂不可用，仍可查阅下方役种。':'役种速查暂未加载，请检查连接后重试。';
  }
}
book.onclose=()=>{
  if(book.open)return;
  reading?.abort();
  el('yakuHand').replaceChildren();
};
el('yaku').onclick=()=>{
  if(!bookState || book.open)return;
  el('yakuClock').textContent='对局继续计时';
  el('yakuClock').classList.remove('urgent');
  const turn=state?.board?.turn;
  closeAt=turn && turn.deadline-Date.now()-offset<=4000 ? 1 : 4;
  book.showModal();
  tick();
  void readBook(true);
};

function render(previous) {
  if (previous?.phase!==state.phase) el('toast').hidden=true;
  el('endMatch').hidden=!(state.phase==='playing' && state.host);
  if(el('endMatch').hidden && el('endDialog').open)el('endDialog').close();
  document.body.dataset.phase=state.phase;
  document.title='房间 '+state.code+' · 大肥鱼雀室';
  el('status').textContent='已连接';
  if (state.phase==='playing') {
    if (!previous?.board || previous.board.serial!==state.board.serial || previous.board.turn?.id!==state.board.turn?.id) {
      displayTable(state,previous);
      if(book.open){
        if(state.board.turn)book.close();
        else void readBook();
      }
    }
  }
  else {
    closeBook();
    if (inspection.open) inspection.close();
    leaveTable();
    screen.innerHTML=state.phase==='finished'?finished(state):lobby(state);
  }
  tick();
}
function tick() {
  const turn=state?.board?.turn;
  const clock=el('yakuClock');
  if (!turn) {
    if(book.open)clock.textContent=cinema?'牌桌预览':'对局继续计时';
    return;
  }
  const sec=Math.max(0,Math.ceil((turn.deadline-Date.now()-offset)/1000));
  if(book.open){
    clock.textContent='剩 '+sec+' 秒';
    clock.classList.toggle('urgent',sec<=4);
    if(sec<=closeAt)book.close();
  }
  if (sec<=4 && inspection.open) inspection.close();
  document.querySelectorAll('.clock').forEach(e=>{
    if (e.textContent===sec+' 秒') return;
    e.textContent=sec+' 秒';
    const phase=state.board.outcome?'settlement':turn.options.some(o=>o.kind==='pass')?'reaction':'move';
    const seconds=state.timing[phase];
    e.style.setProperty('--time',Math.min(1,sec/seconds)+'turn');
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
  const previous=state;
  state=next;
  render(previous);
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
    if(book.open)book.close();
    if(el('endDialog').open) el('endDialog').close();
    if(inspection.open) inspection.close();
    el('networkText').textContent=message;
    el('status').textContent='正在重连…';
    if(el('timerDialog').open) el('timerDialog').close();
  } else el('status').textContent=session?'已连接':'友人场';
}
function reset() {
  closeBook();
  if (inspection.open) inspection.close();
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
  const result=await api(url,{qq:fields.qq,name:fields.name,format:fields.format,size:fields.size?Number(fields.size):undefined,
    ...(!fields.room && {timing:readTiming(fields)})});
  returnSeats=[];
  entryDraft={remember:!!fields.remember};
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
    rememberEntry();
    home(op==='joinTab');
    return;
  }
  if (cinema) return cinema.command(op);
  if (op==='preview' && !state && !session) {
    rememberEntry();
    return preview();
  }
  if(op==='resume'||op==='forget'){
    const selected=returnSeats.find(s=>s.room===id);
    if(!selected)return;
    if(op==='resume')return resume(selected);
    if(!confirm('忘记本机席位后，无法再凭房号取回。确定忘记吗？'))return;
    await seats.forget(selected);
    returnSeats=returnSeats.filter(s=>s!==selected);
    const join=!!el('entry').elements.room;
    rememberEntry();
    return home(join);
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
    const record=recap(state).map(h=>[h.title,h.result,...h.detail].join('　'));
    return copy(['大肥鱼雀室 · '+format(state),finalNote(state),...lines,...record].filter(Boolean).join('\n'));
  }
  if (op==='leave' && state.host && !confirm('解散后所有人都将离开这张牌桌，确定解散吗？')) return;
  if (op==='move'||op==='pick') {
    const turn=state.board?.turn;
    if (!turn || !turn.options.some(o=>o.id===id)) return;
    return submit({op:'act', turnId:turn.id,actionId:id,requestId:crypto.randomUUID()});
  }
  if (op==='accept') return submit({op,id,replaceId:state.prioritySeat || undefined});
  return submit({op,id,ready:!state.me.ready});
}

async function preview() {
  const {showcase}=await import('./showcase.mjs');
  if(state||session||cinema) return;
  const join=!!el('entry')?.elements.room;
  cinema=showcase(displayTable,()=>{
    cinema=null;
    if (new URLSearchParams(location.search).has('preview')) history.replaceState(null,'',base.pathname);
    home(join);
  });
  document.body.dataset.phase='playing';
  el('status').textContent='本地预览';
  cinema.start();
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
  if(!btn || btn.disabled || pending || recovering) return;
  // A local selection must not put every control (and SVG descendant) in a
  // transient loading state. Only a second click sends the chosen option.
  const {op,index}=btn.dataset;
  if (op==='declare') {
    declaring=!declaring; selection=null; refreshChoice();
  } else if (op==='pick' && selection!==Number(index)) {
    selection=Number(index); refreshChoice(btn);
  } else exclusive(()=>click(btn));
});
setupScene();
el('endMatch').onclick=()=>{
  if(state?.host && state.phase==='playing' && !recovering && !pending) el('endDialog').showModal();
};
el('cancelEnd').onclick=()=>el('endDialog').close();
el('confirmEnd').onclick=()=>{
  el('endDialog').close();
  if(state?.host && state.phase==='playing' && !recovering) exclusive(()=>submit({op:'end'}));
};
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
else if (!invitation && new URLSearchParams(location.search).get('preview')==='1') {
  // A direct preview doesn't need to download or decode the title illustration.
  exclusive(async()=>{
    try { await preview(); }
    catch(error) { home(false); throw error; }
  });
} else home();
