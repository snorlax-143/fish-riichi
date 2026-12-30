import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { runBatch } from './timed-batch.mjs';
import { openDiary } from './diary.mjs';
import { randomUUID } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
const home = homedir(), cfg = join(home,'.config/fish-riichi');
const state = join(home,'.local/state/fish-riichi');
const patch = join(cfg,'participant.cordis.yml');
const opts = JSON.parse(readFileSync(patch,'utf8'))[0].insert[0].config;
const {RIICHI_SESSION_FILE:file, RIICHI_ORIGIN:origin} = opts.env;
const site=new URL(origin);
if(site.protocol!=='https:' || site.username || site.password || site.search || site.hash ||
    !site.pathname.endsWith('/') || file!==join(state,'seat.local.json'))throw Error('unexpected config');
const require = createRequire(opts.args[0]);
const {Client}=require('@modelcontextprotocol/sdk/client/index.js');
const {StdioClientTransport}=require('@modelcontextprotocol/sdk/client/stdio.js');
const [cmd,arg] = process.argv.slice(2);
const nickname='大肥鱼·143';
const label={pending:'等待房主批准', lobby:'已入座', playing:'对局中', finished:'已结算'};
const seatExists=()=>existsSync(file);
let client,diary,ticket;
function observe(view,previous,decision){
  try{diary?.observe(ticket,view,previous,decision)}
  catch{console.warn('diary update unavailable')}
}
const fail = code=>Object.assign(new Error('participant'),{reason:code});
async function open(){
  client=new Client({name:'dsh-143-table-control',version:'1.0.0'});
  await client.connect(new StdioClientTransport({command:opts.command,args:opts.args,env:opts.env,stderr:'ignore'}));
}
async function call(tool,args={}){
  if(!client)await open();
  const response=await client.callTool({name:'riichi_'+tool,arguments:args});
  const obj=JSON.parse(response.content[0].text);
  if(response.isError)throw fail(/^[a-z_]{1,50}$/.test(obj.error)?obj.error:'tool_error');
  return obj;
}
async function previous(){
  if(!seatExists())return;
  try{return await call('state')}catch(e){if(seatExists())throw e}
}
function show(s){
  if(!s){console.log('143 未入座');return}
  console.log('143',s.code,label[s.phase]??'未知',s.me.ready?'已准备':'');
}
function checkRoom(s,room){
  if(s && (s.code!==room || s.me.kind!=='external' || s.me.name!==nickname))throw fail('other_seat');
}
async function dsh(task, view){
  const proc=spawn(join(home,'.local/bin/dsh'),['headless','--patch',join(cfg,'dsh-only.cordis.yml'),'--patch',patch,'--json'],{
    cwd:state,stdio:['pipe','pipe','pipe'],env:{...process.env,DSH_TOOLS_MODE:'native'}});
  return runBatch(proc,task,view,console.log,observe);
}
async function play(room, s){
  // Only the authenticated connector may claim a seat. A cancellation
  // during launch must not make the model try to join again.
  if(!s)return show();
  checkRoom(s,room);
  if(s.me.fish){
    ticket=JSON.parse(readFileSync(file,'utf8')).ticket;
    try { diary=openDiary(join(state,'matches.sqlite')); }
    catch { console.warn('diary unavailable') }
  }
  let last='',stuck=0;
  const lobbyLimit=Date.now()+15*60*1000;
  for(;;){
    checkRoom(s,room);
    observe(s);
    if(last!==s.phase){last=s.phase;console.log('143', label[s.phase]);}
    if(s.phase==='finished'){
      const r=await call('result');
      if(r.final.endedEarly)console.log('房主提前结束，点数',r.final.scores[r.seat]);
      else console.log('终局名次',r.final.rank[r.seat],'点数',r.final.scores[r.seat]);
      await call('leave');return;
    }
    if(s.phase==='pending'||s.phase==='lobby'){
      if(Date.now()>lobbyLimit){await call('leave');return}
      if(s.phase==='lobby'&&!s.me.ready){s=await call('ready',{ready:true});console.log('143 已准备');continue}
      s=await call('wait_turn');continue;
    }
    if(s.phase!=='playing')throw fail('bad_state');
    const turn=s.board.turn;
    if(!turn){s=await call('wait_turn');continue}
    if(turn.options.length===1 && turn.options[0].kind==='continue'){
      try{s=(await call('act',{turnId:turn.id,actionId:turn.options[0].id,requestId:randomUUID()})).state}
      catch(e){if(!['wrong_turn','not_playing'].includes(e.reason))throw e;s=await call('state')}
      continue;
    }
    const {events, ...board}=s.board;
    const task='你已作为大肥鱼入座，这桌有'+board.players.length+'人。自己的牌及公开牌面如下。只参与当前牌桌。先直接调用 mcp__fish_riichi__riichi_act 做出首个决策。turnId 用 turn.id，actionId 必须是对应的 options 项的字符串 id，requestId 每次新动作使用新的 8 至 40 位字母数字组合，重试同一动作才复用。时间紧张，立刻行动，不要解说。m/p/s 是万筒索，0 赤五，z1至7 东南西北白发中。之后看返回的 state，如果还在 playing 且 board.turn 非空就继续操作，空时可用 riichi_wait_turn 等待。完成最多四次出牌或鸣牌决策，或出现结算、等待超时、过期、报错就立即停下，交还控制。仅能使用 riichi_act、riichi_state 和 riichi_wait_turn，不要入座、退出或准备。\n'+JSON.stringify(board);
    let record='';
    try {record=diary?.history(ticket)??''}catch{}
    const result=await dsh((record?'同群已结束牌局的概况（不代表当前对手）'+record+'\n':'')+
      '每次提交 riichi_act 时用 goal 标记这手的主要公开目标，供终局复盘。speed 加快进度、shape 牌形、score 打点、defend 防守、pressure 施压、ready 听牌、win 和牌、wait 等待。只传一个英文枚举，无需解释。\n'+task,s);
    s=await call('state');
    if(result.accepted || s.board?.turn?.id!==turn.id)stuck=0;
    else if(++stuck>=3)throw fail('no_progress');
    if(stuck)await delay(900);
  }
}
async function main(){
  const s=await previous();
  if(cmd==='--status')return show(s);
  if(cmd==='--recover'){
    // A restart after the last acknowledgement can strand a completed seat.
    // Only the verified participant can release it and save its own result.
    if(s?.phase==='finished'&&s.me.fish&&JSON.parse(readFileSync(file,'utf8')).ticket)
      await play(s.code,s);
    return;
  }
  if(cmd==='--leave'){
    if(!s)return show();
    if(s.phase==='playing')throw fail('live_seat');
    await call('leave');console.log('已离开');return;
  }
  const room=cmd==='--check'?arg:cmd;
  if(!/^[1-9][0-9]{5}$/.test(room))throw fail('invalid_room');
  checkRoom(s,room);
  if(cmd==='--check')return;
  await play(room,s);
}
try{await main()}catch(e){
  if(['room_gone','invalid_session'].includes(e.reason)&&!seatExists())console.log('房间已关闭或席位已释放');
  else {console.error('参赛进程退出',e.reason??'connection_error');process.exitCode=1;}
}finally{diary?.close();await client?.close()}
