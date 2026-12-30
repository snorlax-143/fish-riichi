import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { runBatch } from './timed-batch.mjs';
import { openDiary } from './diary.mjs';
import { decisionPrompt } from './course.mjs';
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
    let record='';
    try {record=diary?.history(ticket)??''}catch{}
    const result=await dsh(decisionPrompt(s,record),s);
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
