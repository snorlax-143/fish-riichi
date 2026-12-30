// Synthetic rehearsal, completely separate from a real table, invitations,
// diaries and QQ. By default only check the local analysis. --dsh uses
// the configured model on the participant host, in groups of four turns.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtempSync,writeFileSync,rmSync,readFileSync,existsSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {execFileSync,spawn} from 'node:child_process';
import {withCoach} from '../participant/strategy.mjs';
import {decisionPrompt} from '../participant/course.mjs';
import {runBatch} from '../participant/timed-batch.mjs';
import {practice} from './drills.mjs';

const args=process.argv.slice(2);
if(args.some(v=>!['--dsh','--variant'].includes(v)))throw Error('Expected --dsh or --variant');
const drills=practice(args.includes('--variant'));
const assisted=args.includes('--dsh');
for(const [name,s,check] of drills){
  const start=performance.now();
  const b=withCoach(s).board;
  assert(b.coach && b.turn.options.some(check),name);
  assert(!s.board.coach);
  if(!assisted)console.log(name,(performance.now()-start).toFixed(1)+' ms');
}
if(assisted)await rehearse();

async function rehearse(){
  const cfg=join(homedir(),'.config/fish-riichi/dsh-only.cordis.yml');
  const dsh=join(homedir(),'.local/bin/dsh');
  assert(existsSync(dsh));
  const patch=JSON.parse(readFileSync(cfg,'utf8'));
  for(const key of ['tool-bash','tool-fs','tool-web','tool-subagent','session-persistence-jsonl'])
    assert(patch.some(x=>x.id===key && x.disabled===true),'Expected the isolated participant profile');
  const folder=mkdtempSync(join(tmpdir(),'riichi-practice-'));
  const file=join(folder,'seat.local.json'), overlay=join(folder,'local.cordis.yml');
  const token=randomBytes(32).toString('base64url'),room='555555';
  let i=0,end=0,view,passed=0,started;
  function refresh(){
    if(i>=end){view={phase:'finished',code:room,now:Date.now()};return}
    started=Date.now();
    view={...drills[i][1],code:room,now:started,timing:{move:30,reaction:8,settlement:18}};
    view.board.turn.deadline=started+30000;
  }
  const server=createServer(async(req,res)=>{
    const reply=(data,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(data))};
    const prefix='/api/rooms/'+room;
    if(req.headers.authorization!=='Bearer '+token)return reply({error:'invalid_session'},401);
    if(req.method==='GET' && req.url===prefix)return reply({state:view});
    if(req.method!=='POST'||req.url!==prefix+'/command')return reply({error:'unknown'},404);
    let data='';
    for await(const chunk of req){data+=chunk;if(data.length>4096)return reply({error:'too_long'},400)}
    let body;
    try{body=JSON.parse(data)}catch{return reply({error:'invalid_request'},400)}
    const turn=view.board?.turn;
    const choice=turn?.options.find(o=>o.id===body.actionId);
    if(!choice || body.op!=='act' || body.turnId!==turn.id)return reply({error:'wrong_turn'},409);
    const [name,,check]=drills[i++];
    const ok=check(choice);
    if(ok)passed++;
    console.log(name,choice.kind,choice.tile??'',ok?'ok':'review',Date.now()-started+' ms');
    refresh();
    reply({status:'accepted',state:view});
  });
  try{
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const origin='http://127.0.0.1:'+server.address().port;
    writeFileSync(file,JSON.stringify({token,room,origin,ticket:'practice'}),{mode:0o600});
    const generator=fileURLToPath(new URL('../bridge/dsh-overlay.mjs',import.meta.url));
    writeFileSync(overlay,execFileSync(process.execPath,[generator,origin,file]),{mode:0o600});
    while(i<drills.length){
      const before=i;
      end=Math.min(i+4,drills.length);
      refresh();
      const proc=spawn(dsh,['headless','--patch',cfg,'--patch',overlay,'--json'],{
        cwd:folder,stdio:['pipe','pipe','pipe'],env:{...process.env,DSH_TOOLS_MODE:'native'}});
      const task='这是若干独立的模拟牌局练习，每题以新牌面为准。只调用本地模拟牌桌。\n'+decisionPrompt(withCoach(view));
      const {reason,rc}=await runBatch(proc,task,view,()=>{});
      if(i===before){
        console.log('No simulated move',reason??rc);
        process.exitCode=1;
        break;
      }
    }
    console.log('Practice targets',passed,'/',i);
  }finally{
    server.close();
    server.closeAllConnections();
    rmSync(folder,{recursive:true,force:true});
  }
}
