// Runs with the participant's unprivileged Linux account, never on the table.
// Only outbound HTTPS and a user-private Unix socket. No shell, model or
// remote-supplied command lines. Shared credentials never enter CLI args.
import {createServer,request} from 'node:http';
import {chmodSync, existsSync, lstatSync, readFileSync, unlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {pathToFileURL} from 'node:url';
import {openDiary} from './diary.mjs';

const execute = promisify(execFile);
const pattern = /^[1-9]\d{5}$/;
const validToken = /^[\w-]{43}$/;
const safe = x => typeof x==='string' && pattern.test(x);
const failure = code => Object.assign(new Error('participant request failed'),{reason:code});
const publicErrors = new Set(['room_gone','already_started','full','waiting_full','fish_busy','fish_offline','review_humans','invalid_room','name_taken']);

export function transport(base, key) {
  const url = new URL('api/fish',base);
  if (url.protocol !== 'https:' || url.username || url.password || !validToken.test(key)) throw Error('bad connector configuration');
  return async body=>{
    const res=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(7000),
      headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify(body)});
    const answer=await res.json();
    if(!res.ok)throw failure(publicErrors.has(answer.error)?answer.error:'fish_offline');
    return answer;
  };
}

// A ticket identifies a single invitation across retries and process restarts.
// A manually controlled seat is never overwritten, even when the room matches.
export function connector({api, file, origin, running, start, reconcile, diary, clock=Date.now}) {
  let last, retries=0, next=0, current, stableSince;
  function readSeat(){
    if(!existsSync(file))return;
    const stat=lstatSync(file);
    if(!stat.isFile()||stat.size>1024||(process.platform!=='win32' && stat.mode&0o077))throw failure('private_seat_required');
    return JSON.parse(readFileSync(file,'utf8'));
  }
  async function once(){
    let seat=readSeat();
    const active=await running();
    if(seat&&!active){
      // The CLI verifies the token with the table and releases it only if invalid.
      await reconcile();
      seat=readSeat();
    }
    const {assignment:a}=await api({op:'poll',busy:!!seat||active,ticket:seat?.ticket});
    // After a confirmed lobby cancellation the old pairing text must stop
    // working, including when the host immediately invites another seat.
    if(last && !seat && !active && last!==a?.ticket){
      diary?.cancel?.(last);
      last=undefined;
    }
    if(!a)return;
    if(!safe(a.code)||typeof a.ticket!=='string'||!/^[0-9a-f-]{36}$/.test(a.ticket)||
        typeof a.token!=='string'||!validToken.test(a.token))throw failure('bad_offer');
    if(seat&&(seat.ticket!==a.ticket||seat.token!==a.token||seat.room!==a.code||seat.origin!==origin))return;
    if(last!==a.ticket){
      diary?.assign(a);
      last=a.ticket;retries=0;next=0;stableSince=undefined;
    }
    if(active){
      stableSince??=clock();
      if(clock()-stableSince>=30000){retries=0;next=0}
      return;
    }
    stableSince=undefined;
    if(clock()<next)return;
    if(!seat)writeFileSync(file,JSON.stringify({room:a.code,origin,token:a.token,ticket:a.ticket}),{flag:'wx',mode:0o600});
    next=clock()+Math.min(120000,15000*2**Math.min(retries++,3));
    await start(a.code);
  }
  function poll(){
    current??=once().finally(()=>{current=undefined});
    return current;
  }
  async function invite(code,scope){
    if(!safe(code))throw failure('invalid_room');
    await poll();
    const res=await api({op:'invite',code});
    const linked=scope&&res.createdTicket&&diary?.assign({ticket:res.createdTicket,code},scope);
    await poll();
    return {status:res.status==='seated'?'seated':'requested',...(linked&&{linked:true})};
  }
  return {poll,invite};
}

export function localInviteServer(invite,diary) {
  return createServer({maxHeaderSize:2048,requestTimeout:5000,headersTimeout:4000},async(req,res)=>{
    const reply=(status,body)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(body))};
    if(req.method!=='POST'||!['/invite','/review','/bind'].includes(req.url)||req.headers['content-type']!=='application/json')
      return reply(404,{error:'not_found'});
    try{
      let data='';
      for await(const chunk of req){
        if(data.length+chunk.length>512)return reply(413,{error:'invalid_room'});
        data+=chunk;
      }
      const {code,scope,reviewCode,query}=JSON.parse(data);
      if((req.url!=='/invite'||scope!==undefined) && (typeof scope!=='string'||!/^[0-9a-f]{64}$/.test(scope)))
        return reply(400,{error:'invalid_group'});
      if(req.url==='/review')return reply(200,diary?.review(scope,query)??{status:'none'});
      if(!safe(code))return reply(400,{error:'invalid_room'});
      if(req.url==='/bind')return reply(200,{status:diary?.bind(code,reviewCode,scope)?'bound':'unavailable'});
      reply(200,await invite(code,scope));
    }catch(err){reply(409,{error:publicErrors.has(err.reason)?err.reason:'fish_offline'})}
  });
}

export function inviteLocal(socketPath,code){
  if(!safe(code))throw failure('invalid_room');
  return new Promise((resolve,reject)=>{
    const req=request({socketPath,method:'POST',path:'/invite',headers:{'content-type':'application/json'},
      signal:AbortSignal.timeout(15000)},res=>{
      let data='';
      res.setEncoding('utf8');
      res.on('error',reject);
      res.on('data',s=>{data+=s;if(data.length>512)req.destroy(failure('invalid_response'))});
      res.on('end',()=>{
        try{
          const result=JSON.parse(data);
          if(!['seated','requested'].includes(result.status))throw failure('not_available');
          resolve(result.status);
        }catch(err){reject(err)}
      });
    });
    req.on('error',reject);
    req.end(JSON.stringify({code}));
  });
}

async function main(){
  process.umask(0o077);
  const base=homedir(), config=join(base,'.config/fish-riichi'), state=join(base,'.local/state/fish-riichi');
  const file=join(state,'seat.local.json');
  const socket=join(state,'invites.sock');
  if(process.argv[2]==='--invite'){
    const answer=await inviteLocal(socket,process.argv[3]);
    console.log(answer==='requested'?'已申请加入，请房主同意。':'已入座。');
    return;
  }
  if(process.argv.length!==2)throw failure('invalid_request');
  const cli=join(base,'.local/bin/dsh-riichi');
  const opts=JSON.parse(readFileSync(join(config,'participant.cordis.yml'),'utf8'))[0].insert[0].config.env;
  const origin=opts.RIICHI_ORIGIN;
  if(opts.RIICHI_SESSION_FILE!==file||!origin.endsWith('/')||(lstatSync(state).mode&0o077))throw Error('wrong participant configuration');
  const api=transport(origin,readFileSync(join(config,'connector.key'),'utf8').trim());
  const diary=openDiary(join(state,'matches.sqlite'));
  const service=connector({api,file,origin,diary,
    running:()=>execute('/usr/bin/systemctl',['--user','is-active','--quiet','dsh-riichi.service'],{timeout:3500})
      .then(()=>true,e=>{if(e.code===3||e.code===4)return false;throw e}),
    start:code=>execute(cli,[code],{timeout:25000}),
    reconcile:()=>execute(process.execPath,[join(base,'.local/lib/fish-riichi/player.mjs'),'--recover'],{timeout:30000}),
  });
  if(existsSync(socket)){
    if(!lstatSync(socket).isSocket())throw Error('unexpected socket path');
    unlinkSync(socket);
  }
  const server=localInviteServer(service.invite,diary);
  server.listen(socket,()=>chmodSync(socket,0o600));
  let failures=0;
  const tick=async()=>{
    try{
      await service.poll();
      diary.prune();
      if(failures)console.log('connection restored');
      failures=0;
    }catch{
      if(++failures===1)console.warn('participant connection unavailable');
    }
    setTimeout(tick,failures?Math.min(30000,3000*failures):3000);
  };
  await tick();
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  main().catch(()=>{console.error(process.argv[2]==='--invite'?'未能申请入座，请检查牌桌和参赛进程。':'participant configuration failed');process.exitCode=1});
