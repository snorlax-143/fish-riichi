// A fixed, illustrative series of public snapshots. Does not create players,
// read a live session, call the server, or provide advice on the current hand.
const seats=['灯里','白川','夏橙','紫苑'].map((name,id)=>({name,id:String(id)}));
const tiles='m2 m3 m4 p3 p4 p0 s4 s5 s6 s7 s8 z1 z1'.split(' ');
const rivers=[
  'z2 p8 p2 m9 s9 z6 s2 p9 p1 s1 m1',
  'p9 z5 s1 m3 s7 z3 p1 z7 m9 s3 s2',
  's1 z3 m9 z5 p3 p4 m1 z7 z5 s9 p8',
  'm1 z2 p9 s9 m2 m3 m8 z3 z6 m8 s6',
].map(row=>row.split(' '));
const actions=[
  {kind:'discard',wind:0,tile:'z4_'},
  {kind:'meld',wind:1,meld:'z444-'},
  {kind:'discard',wind:1,tile:'m8'},
  {kind:'discard',wind:2,tile:'m7_'},
  {kind:'discard',wind:3,tile:'s1'},
  {kind:'discard',wind:0,tile:'m9_*'},
  {kind:'discard',wind:1,tile:'p8_'},
  {kind:'discard',wind:2,tile:'s2_'},
  {kind:'discard',wind:3,tile:'p1_'},
];
const outcome={type:'tsumo',winner:0,tiles:[...tiles,'s9'],melds:[],fu:30,han:6,value:18000,
  delta:[19000,-6000,-6000,-6000],ura:['m1'],
  yaku:[{name:'立直',han:1},{name:'一发',han:1},{name:'门前清自摸和',han:1},
    {name:'宝牌',han:1},{name:'赤宝牌',han:1},{name:'里宝牌',han:1}]};
const scenes=[
  ['摸牌',2700],['出牌',1100],['碰',1540],['出牌',940],['摸切',970],['摸牌',1600],
  ['立直',2500],['一巡',1050],['一巡',1050],['听牌',1500],['自摸',0],
];
export function frame(n) {
  const players=rivers.map((row,i)=>({wind:i,seat:i,score:25000,riichi:false,discards:[...row],melds:[]}));
  const history=rivers[0].flatMap((_,j)=>players.map(p=>({kind:'discard',wind:p.wind,tile:p.discards[j]})));
  const events=history.concat(actions.slice(0,n));
  let activeWind=0, remaining=25;
  for (const action of actions.slice(0,n)) {
    const player=players[action.wind];
    if (action.kind==='meld') {
      player.melds.push(action.meld);
      players[0].discards[11]+='-';
      activeWind=action.wind;
    } else {
      player.discards.push(action.tile);
      if (action.tile.endsWith('*')) {
        player.score-=1000;
        player.riichi=true;
      }
      activeWind=(action.wind+1)%4;
      if (action!==actions[0]) --remaining;
    }
  }
  const draw=n===0?'z4':n===5?'m9':n>=9?'s9':null;
  return {phase:'playing',size:4,format:'east',seats,me:seats[0],board:{
    events,players,serial:n+1,activeWind,wind:0,hand:0,round:0,honba:0,sticks:n>=6?1:0,
    remaining,indicators:['p4'],draw,tiles:draw?[...tiles,draw]:tiles,outcome:n===10?outcome:null,
  }};
}
export function showcase(render,exit) {
  let index=0,playing=true,timer,snapshot;
  const button=(op,text)=>`<button type="button" data-op="${op}">${text}</button>`;
  function controls(){
    return `<div class="controls cinema">
      ${button('exitPreview','‹ 返回')}<span>${String(index+1).padStart(2,'0')} / ${scenes.length}　${scenes[index][0]}</span>
      ${index===scenes.length-1?button('replay','重播'):button('pause',playing?'暂停':'播放')+button('next','下一幕 ›')}
    </div>`;
  }
  function schedule() {
    clearTimeout(timer);
    if (playing && scenes[index][1] && !document.hidden && !document.querySelector('dialog[open]'))
      timer=setTimeout(()=>step(index+1),scenes[index][1]);
  }
  function step(n) {
    const previous=snapshot;
    snapshot=frame(index=n);
    render(snapshot,previous);
    schedule();
  }
  function command(op) {
    if (op==='exitPreview') {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange',schedule);
      document.removeEventListener('close',schedule,true);
      document.removeEventListener('toggle',schedule,true);
      exit();
    } else if (op==='pause') {
      playing=!playing;
      document.querySelector('.cinema').outerHTML=controls();
      schedule();
    } else if (op==='next' && index<scenes.length-1) step(index+1);
    else if (op==='replay') {playing=true;step(0);}
  }
  function start() {
    document.addEventListener('visibilitychange',schedule);
    document.addEventListener('close',schedule,true);
    document.addEventListener('toggle',schedule,true);
    step(0);
  }
  return {start,command,controls};
}
