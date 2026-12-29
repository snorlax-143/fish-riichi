// Bound a single DSH batch by the current server decision window.
// DSH alone selects moves. The table remains authoritative on timeouts.
import {createInterface} from 'node:readline';

export async function runBatch(proc, task, initial, log=console.log, observe=()=>{}) {
  proc.stderr.resume();
  const exited=new Promise((resolve,reject)=>{
    proc.once('error',reject);
    proc.once('close',resolve);
  });
  let shortTimer,force,reason;
  function stop(why){
    if(reason || proc.exitCode!==null || proc.signalCode!==null)return;
    reason=why;
    proc.kill('SIGTERM');
    force=setTimeout(()=>{
      if(proc.exitCode===null && proc.signalCode===null)proc.kill('SIGKILL');
    },1200);
  }
  const timer=setTimeout(()=>stop('batch_limit'),Math.max(120000,(initial?.timing?.move??30)*1000+5000));
  function watch(view){
    if(!view || !Number.isFinite(view.now))return;
    clearTimeout(shortTimer);
    const next=view.board?.turn;
    // The server supplies both timestamps, so local clock skew cannot
    // lengthen a response. A wait without a decision can take up to 18s.
    const remaining=Number.isFinite(next?.deadline)
      ? Math.max(0,Math.min(120000,next.deadline-view.now))+120
      : 23000;
    shortTimer=setTimeout(()=>stop(next?'window_elapsed':'wait_elapsed'),remaining);
  }
  watch(initial);
  let before=initial;
  const calls=new Map();
  let count=0,accepted=0;
  proc.stdin.on('error',()=>{});
  proc.stdin.end(task+'\n');
  try {
    for await(const line of createInterface({input:proc.stdout})){
      let e;
      try{e=JSON.parse(line)}catch{continue}
      if(e.type==='tool_call')calls.set(e.callId,e.tool);
      if(e.type!=='tool_result')continue;
      const tool=calls.get(e.callId);
      calls.delete(e.callId);
      if(!/^mcp__fish_riichi__riichi_(state|wait_turn|act)$/.test(tool))continue;
      let result;
      try{result=JSON.parse(e.result)}catch{}
      const action=tool.endsWith('_act');
      const applied=action && result?.status==='accepted';
      if(applied)accepted++;
      if(action)log('DSH',tool,applied?'accepted':result?.status==='duplicate'?'duplicate':'error');
      if(reason)continue;
      const view=action?result?.state:result;
      if(!view?.phase || e.status==='error' || result.error){
        stop(result?.error==='wrong_turn'?'stale_choice':'refresh');
        continue;
      }
      observe(view,before,applied?result.decision:undefined);
      before=view;
      if(++count>36){stop('call_limit');continue}
      if(view.phase!=='playing'||view.board?.outcome){
        stop('settlement');
        continue;
      }
      watch(view);
    }
    const rc=await exited;
    if(reason&&reason!=='settlement')log('batch',reason);
    return {rc,count,accepted,reason};
  }finally{
    clearTimeout(timer);
    clearTimeout(shortTimer);
    clearTimeout(force);
  }
}
