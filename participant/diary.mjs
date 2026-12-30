// This module is local to the trusted participant. The table and QQ never
// exchange a group identifier, a player prompt, a hand or model internals.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {chmodSync} from 'node:fs';
import M from '@kobalab/majiang-core';

const day=86400_000;
const digest=s=>createHash('sha256').update(s).digest('hex');
const room=s=>typeof s==='string' && /^[1-9]\d{5}$/.test(s);
const scope=s=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s);
const ticket=s=>typeof s==='string' && /^[0-9a-f-]{36}$/.test(s);
const pairing=s=>typeof s==='string' && /^[\w-]{16}$/.test(s);
const validTile=s=>typeof s==='string' && /^(?:[mps]\d|z[1-7])$/.test(s);
const kinds={discard:'打出',riichi:'立直打出',chi:'申报吃',pon:'申报碰',kan:'申报大明杠',kakan:'加杠',ankan:'暗杠',
  tsumo:'自摸',ron:'申报荣和',pass:'过',nineTerminals:'九种九牌'};
const goals={speed:'加快进度',shape:'保留牌形变化',score:'争取打点',defend:'降低放铳风险',
  pressure:'给对手施压',ready:'争取或维持听牌',win:'和牌',wait:'保留门清或等待时机'};
const tileName=t=>!validTile(t)?'':t[0]==='z'?' 东南西北白发中'[+t[1]]:
  ('赤五 一 二 三 四 五 六 七 八 九'.split(' ')[+t[1]])+({m:'万',p:'筒',s:'索'})[t[0]];
const handName=b=>'东南西北'[b.round]+'一二三四'[b.hand]+'局'+(b.honba?' '+b.honba+' 本场':'');
const point=n=>(n>0?'+':'')+n;
const normalized=t=>t.slice(0,2).replace('0','5');
function shape(b,me,o) {
  // Compare the legal discards on the player's own pre-move view. Keep
  // counts only. Improvement types are theoretical, not unseen tile counts.
  const choices=new Set(b.turn.options.filter(v=>v.kind==='discard').map(v=>v.tile));
  const calc=t=>{
    const tiles=b.tiles.slice();
    const i=tiles.indexOf(t);
    if(i<0)throw Error('missing tile');
    tiles.splice(i,1);
    const h=M.Shoupai.fromString([tiles.join(''),...me.melds].join(','));
    return {h,n:M.Util.xiangting(h)};
  };
  const {h,n}=calc(o.tile);
  const best=Math.min(n,...Array.from(choices,t=>calc(t).n));
  return {shanten:n,best,improving:M.Util.tingpai(h)?.length??0};
}

export function describeMove(before,receipt) {
  const b=before?.board,turn=b?.turn;
  if(!before?.me?.fish||!turn||receipt?.turnId!==turn.id)return;
  const action=turn.options.find(o=>o.id===receipt.actionId);
  if(!action || !Object.hasOwn(kinds,action.kind))return;
  const me=b.players[b.wind];
  const threats=b.players.filter(p=>p.wind!==b.wind && p.riichi);
  const entry={serial:b.serial,round:b.round,hand:b.hand,honba:b.honba,
    step:me.discards.length+1,wind:b.wind,remaining:b.remaining,kind:action.kind,
    threats:threats.length};
  if(typeof receipt.goal==='string' && Object.hasOwn(goals,receipt.goal))entry.goal=receipt.goal;
  if(['discard','riichi'].includes(action.kind) && validTile(action.tile)){
    entry.tile=action.tile;
    entry.drawn=!!action.drawn;
    entry.safeAgainst=threats.filter(p=>p.discards.some(t=>normalized(t)===normalized(action.tile))).length;
    if(b.turn.options.some(o=>o.kind==='riichi' && o.tile===action.tile))entry.riichiPossible=true;
    Object.assign(entry,shape(b,me,action));
  }else if(action.kind==='pass'){
    entry.passed=turn.options.filter(o=>['chi','pon','kan','ron'].includes(o.kind)).map(o=>o.kind)
      .filter((v,i,all)=>all.indexOf(v)===i);
  }else if(typeof action.meld==='string' && /^[mpsz][0-9+=-]+$/.test(action.meld)){
    entry.tile=action.meld[0]+action.meld[1];
    if(action.kind==='chi')delete entry.tile;
  }
  const last=b.events?.at(-1);
  if(['pass','chi','pon','kan','ron'].includes(action.kind)&&last?.kind==='discard'&&validTile(last.tile.slice(0,2)))
    entry.tile=last.tile.slice(0,2);
  return entry;
}

const sameHand=(a,b)=>a?.round===b.round && a.hand===b.hand && a.honba===b.honba;
function append(data,entry){
  data.moves.push(entry);
  if(data.moves.length>640){data.moves.shift();data.movesTruncated=true}
}

// A long poll can skip several forced draws. Only the referee's explicit
// flags establish that a discard was automatic. Do not infer intent.
function publicDiscards(data,b){
  const seen=sameHand(data.current,b)?data.current.eventCount??0:0;
  let step=0;
  const events=b.events??[];
  for(const [i,e] of events.entries()){
    if(e.kind!=='discard'||e.wind!==b.wind)continue;
    step++;
    if(i<seen||!(e.autoRiichi||e.autoTimeout))continue;
    const tile=e.tile.slice(0,2);
    if(!validTile(tile))continue;
    append(data,{serial:b.serial,round:b.round,hand:b.hand,honba:b.honba,wind:b.wind,step,
      kind:e.autoRiichi?'autoRiichi':'timeout',automatic:true,tile,drawn:e.tile.includes('_')});
  }
  if(b.outcome?.type==='ron' && b.outcome.from===b.wind){
    const last=events.at(-1);
    if(last?.kind==='discard'&&last.wind===b.wind){
      const hit=data.moves.findLast(m=>sameHand(m,b)&&m.step===step&&m.tile===last.tile.slice(0,2)
        &&(m.automatic||m.kind==='discard'||m.kind==='riichi'));
      if(hit)hit.dealIn=true;
    }
  }
  return events.length;
}

function moveText(m) {
  if(m.automatic)return handName(m)+'，'+('东南西北'[m.wind])+'家第'+m.step+'巡，'+
      (m.kind==='autoRiichi'?'立直后只有摸切可选，裁判自动摸切':'超过出牌时限，裁判自动'+(m.drawn?'摸切':'打出'))+
      tileName(m.tile)+(m.dealIn?'，这张放铳':'')+'。';
  const details=[handName(m)+'，'+('东南西北'[m.wind])+'家第'+m.step+'巡，'+
    (m.drawn&&m.kind==='discard'?'摸切':kinds[m.kind])+tileName(m.tile)];
  if(m.goal)details.push('当时的目标是'+goals[m.goal]);
  if(m.passed?.length)details.push('放弃了'+m.passed.map(k=>({chi:'吃',pon:'碰',kan:'杠',ron:'荣和'})[k]).join('、'));
  if(m.shanten!==undefined){
    details.push((m.shanten?'打后'+m.shanten+'向听':'打后听牌')+
      '，理论'+(m.shanten?'进张':'和牌')+'有'+m.improving+'种（未扣已见牌）');
    if(m.best<m.shanten)details.push('其他合法切法最低为'+m.best+'向听');
    if(m.riichiPossible&&m.kind==='discard')details.push('这张可以宣立直，当时选择了默听');
    if(m.threats)details.push(m.threats+'家已立直，这张是其中'+m.safeAgainst+'家的现物');
  }
  if(!m.goal)details.push('这手没有记录当时的目标');
  if(m.dealIn)details.push('这张放铳');
  return details.join('，')+'。';
}

function matchesKind(m,kind) {
  if(kind==='silent')return m.kind==='discard'&&m.riichiPossible;
  if(kind==='underRiichi')return m.tile&&m.threats>0;
  if(kind==='dealIn')return !!m.dealIn;
  return kind==null||m.kind===kind;
}

function summarize(row,query) {
  const d=JSON.parse(row.data);
  const title=(d.size===2?'二人':'四人')+(d.format==='east'?'东风':'半庄');
  if(!d.final)return {status:'playing',text:'本群这桌'+title+'还在进行，已到'+handName(d.current)+'。终局后再聊打法。'};
  const result=d.final.endedEarly
    ?title+'，房主提前结束，鱼鱼当时 '+d.final.score+' 点，不计入战绩。'
    :title+'，鱼鱼第'+d.final.rank+'名，终局 '+d.final.score+' 点。';
  const hands=d.hands.filter(h=>(query.round==null||query.round===h.round)&&(query.hand==null||query.hand===h.hand)
    &&(query.honba==null||query.honba===h.honba));
  const ends=hands.slice(-4).map(h=>handName(h)+' '+h.type+'，鱼鱼本次结算 '+point(h.delta)+' 点。');
  const selected=d.moves.filter(m=>['round','hand','honba','step','tile'].every(k=>query[k]==null||m[k]===query[k])
    &&matchesKind(m,query.kind));
  const important=selected.filter(m=>m.dealIn||(!m.automatic&&m.kind!=='pass'&&(m.kind!=='discard'||m.riichiPossible||m.threats||m.shanten>m.best)));
  const choices=selected.filter(m=>!m.automatic);
  const focus=[...new Set([...important.slice(-4),...(choices.length?choices:selected).slice(-3)])].sort((a,b)=>a.serial-b.serial);
  const text=[result,...ends,...focus.map(moveText)];
  if(choices.length!==selected.length){
    const riichi=selected.filter(m=>m.kind==='autoRiichi').length;
    text.push('记录范围内，立直规则自动摸切 '+riichi+' 次，超时自动出牌 '+(selected.length-choices.length-riichi)+' 次。');
  }
  if(d.movesTruncated||d.handsTruncated)text.push('这场记录较长，仅保留后段。');
  if(!selected.length)text.push('这次查询没有对应的已确认决策，不能据此推断原因。');
  return {status:'finished',text:text.join('\n')};
}

function stats(rows){
  const games=rows.map(r=>JSON.parse(r.data));
  const rank=games.reduce((acc,g)=>acc+g.final.rank,0);
  const hands=games.flatMap(g=>g.hands);
  const win=hands.filter(h=>h.type==='自摸'||h.type==='荣和').length;
  const lost=hands.filter(h=>h.type==='放铳').length;
  const moves=games.flatMap(g=>g.moves).filter(m=>m.shanten!=null);
  const pressure=moves.filter(m=>m.threats);
  const unpressured=moves.filter(m=>!m.threats);
  const label=games.every(g=>g.size===games[0].size)?(games[0].size===2?'二人':'四人'):'二人和四人';
  const places=games.every(g=>g.size===games[0].size)?'平均顺位 '+(rank/games.length).toFixed(2):
    [2,4].map(n=>{
      const subset=games.filter(g=>g.size===n);
      return n+'人桌平均顺位 '+(subset.reduce((s,g)=>s+g.final.rank,0)/subset.length).toFixed(2);
    }).join('，');
  return '本群最近 '+games.length+' 场已结束的'+label+'对局，鱼鱼拿过 '+games.filter(g=>g.final.rank===1).length+
    ' 次第一，'+places+'。记录到 '+hands.length+' 次结算，其中和牌 '+win+' 次、放铳 '+lost+' 次。'+
    (pressure.length?'面对立直的 '+pressure.length+' 次自主切牌，有 '+pressure.filter(m=>m.safeAgainst===m.threats).length+' 次是所有立直家的现物。':'')+
    (unpressured.length?'无人立直时 '+unpressured.length+' 次自主切牌中，有 '+unpressured.filter(m=>m.shanten>m.best).length+' 次打后向听数高于可选最低值。':'');
}

function accounting(b) {
  const r=b.outcome,w=b.wind;
  const type=r.type==='draw'?'流局':r.winner===w?(r.type==='ron'?'荣和':'自摸'):
    r.from===w?'放铳':r.type==='tsumo'?'他家自摸':'他家荣和';
  return {serial:b.serial,round:b.round,hand:b.hand,honba:b.honba,type,delta:r.delta[w]};
}

// The connector binds a group when receiving an invitation. The player
// writes outcomes through another connection. Separate columns prevent an
// in-flight observation from undoing a one-time binding.
export function openDiary(filename,{clock=Date.now}={}) {
  const db=new DatabaseSync(filename);
  if(filename!==':memory:')chmodSync(filename,0o600);
  db.exec('PRAGMA busy_timeout=600; PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON;');
  db.exec('CREATE TABLE IF NOT EXISTS matches (id TEXT PRIMARY KEY, code TEXT NOT NULL, bucket TEXT, pairing TEXT, updated INTEGER NOT NULL, phase INTEGER NOT NULL, data TEXT NOT NULL) STRICT');
  db.exec('CREATE INDEX IF NOT EXISTS recent_group ON matches(bucket,phase,updated DESC)');
  const add=db.prepare('INSERT OR IGNORE INTO matches VALUES (?,?,?,?,?,0,?)');
  const read=db.prepare('SELECT * FROM matches WHERE id=?');
  const link=db.prepare('UPDATE matches SET bucket=?,pairing=NULL WHERE bucket IS NULL AND code=? AND pairing=? AND updated>=?');
  const put=db.prepare('UPDATE matches SET data=?,updated=?,phase=? WHERE id=? AND phase<2');
  const recent=db.prepare("SELECT data,code FROM matches WHERE bucket=? AND phase=2 AND updated>=? AND json_extract(data,'$.final.endedEarly') IS NOT 1 ORDER BY updated DESC,rowid DESC LIMIT 10");
  const latest=db.prepare('SELECT data FROM matches WHERE bucket=? AND (? IS NULL OR code=?) AND phase>0 AND updated>=? AND (phase=2 OR updated>=?) ORDER BY updated DESC,rowid DESC LIMIT 1');
  const purge=db.prepare('DELETE FROM matches WHERE updated<? OR (phase<2 AND updated<?) OR (phase=2 AND bucket IS NULL AND updated<?) OR id IN (SELECT id FROM matches ORDER BY updated DESC,rowid DESC LIMIT -1 OFFSET 100)');
  let lastClean=-Infinity;
  function prune(force=false){
    const now=clock();
    if(!force && now-lastClean<60*60_000)return;
    purge.run(now-30*day,now-4*60*60_000,now-30*60_000);
    lastClean=now;
  }
  prune();
  function assign({ticket:id,code,reviewCode},bucket){
    if(!ticket(id)||!room(code)|| (bucket!=null && !scope(bucket)))return false;
    prune();
    const codeHash=!bucket&&pairing(reviewCode)?digest(reviewCode):null;
    const changed=add.run(digest(id),code,bucket??null,codeHash,clock(),JSON.stringify({moves:[],hands:[]})).changes;
    // The periodic poll may have observed the ticket before the local
    // /invite call returned. Only the initial QQ creator knows that ticket.
    if(!changed && bucket)db.prepare('UPDATE matches SET bucket=? WHERE id=? AND code=? AND bucket IS NULL AND pairing IS NULL AND phase=0')
      .run(bucket,digest(id),code);
    if(changed)prune(true);
    return !bucket || read.get(digest(id))?.bucket===bucket;
  }
  function bind(code,key,bucket){
    if(!room(code)||!pairing(key)||!scope(bucket))return false;
    return link.run(bucket,code,digest(key),clock()-30*60_000).changes===1;
  }
  function cancel(id){
    if(!ticket(id))return false;
    return db.prepare('DELETE FROM matches WHERE id=? AND phase=0').run(digest(id)).changes===1;
  }
  function observe(id,state,previous,receipt){
    if(!ticket(id)||!state?.me?.fish||!['playing','finished'].includes(state.phase))return;
    const row=read.get(digest(id));
    if(!row||row.phase===2||row.code!==state.code)return;
    const data=JSON.parse(row.data);
    data.size=state.size;
    data.format=state.format;
    if(receipt && previous?.code===state.code && previous.me?.id===state.me.id){
      const entry=describeMove(previous,receipt);
      if(entry&&!data.moves.some(m=>!m.automatic&&m.serial===entry.serial))append(data,entry);
    }
    if(state.phase==='finished'){
      const result=state.final;
      if(!result || !Number.isSafeInteger(result.rank[state.seat])||!Number.isSafeInteger(result.scores[state.seat]))return;
      data.final={score:result.scores[state.seat],rank:result.rank[state.seat],
        ...(result.endedEarly===true && {endedEarly:true})};
      // A reconnect or an early stop may skip the last settlement window.
      // The table recap uses fixed seat indexes even when the dealer rotates.
      for(const h of result.hands??[]){
        if(h.type==='interrupted'||data.hands.some(v=>v.serial===h.serial))continue;
        const fact=accounting({...h,wind:state.seat,outcome:h});
        if(Number.isSafeInteger(fact.delta))data.hands.push(fact);
      }
      data.hands.sort((a,b)=>a.serial-b.serial);
      if(result.truncated||data.hands.length>80){data.hands=data.hands.slice(-80);data.handsTruncated=true}
    }else{
      const b=state.board;
      if(!b||b.serial<(data.current?.serial??-1))return;
      const eventCount=publicDiscards(data,b);
      data.current={round:b.round,hand:b.hand,honba:b.honba,serial:b.serial,eventCount};
      if(b.outcome && !data.hands.some(h=>h.serial===b.serial)){
        data.hands.push(accounting(b));
        if(data.hands.length>80){data.hands.shift();data.handsTruncated=true}
      }
    }
    put.run(JSON.stringify(data),clock(),data.final?2:1,row.id);
  }
  function review(bucket,query={}){
    const none={status:'none'};
    if(!scope(bucket)||!query||typeof query!=='object'||Array.isArray(query) ||
       (query.code!=null&&!room(query.code)))return none;
    prune();
    if(query.stats){
      const rows=recent.all(bucket,clock()-30*day);
      return rows.length?{status:'stats',text:stats(rows)}:none;
    }
    const code=query.code??null;
    const row=latest.get(bucket,code,code,clock()-30*day,clock()-90*60_000);
    return row?summarize(row,query):none;
  }
  function history(id){
    if(!ticket(id))return '';
    const row=read.get(digest(id));
    if(!row?.bucket)return '';
    const size=JSON.parse(row.data).size;
    const rows=recent.all(row.bucket,clock()-30*day).filter(r=>!size||JSON.parse(r.data).size===size);
    if(!rows.length)return '';
    const sample=rows.slice(0,3);
    const moves=sample.flatMap(r=>JSON.parse(r.data).moves).filter(m=>m.shanten!=null);
    const slips=moves.filter(m=>!m.threats && m.shanten>m.best);
    const lostReady=moves.filter(m=>m.best===0 && m.shanten>0 && m.threats && !m.safeAgainst);
    const dealt=moves.filter(m=>m.dealIn && m.threats);
    return stats(sample)+[
      slips.length?'本次练习先比较最低向听与进张，避免无威胁时无收益退向。':'',
      lostReady.length?'此前有 '+lostReady.length+' 次面对立直能留听却切非现物退听，改打前先确认能否换到更安全的牌。':'',
      dealt.length?'此前有 '+dealt.length+' 次在立直压力下放铳，吃碰之前先看必切牌的风险。':'',
    ].join('');
  }
  return {assign,bind,cancel,review,observe,history,prune,close:()=>db.close()};
}
