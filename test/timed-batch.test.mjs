import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {runBatch} from '../participant/timed-batch.mjs';

const state=ms=>({phase:'playing',now:1000000000,board:{
  turn:ms===null?null:{id:'current',deadline:1000000000+ms}
}});
const act=ms=>['act',{status:'accepted',state:state(ms)}];
function stub(sequence,hold=false,delay=0){
  const script=`
    const sequence=${JSON.stringify(sequence)};
    const emit=data=>console.log(JSON.stringify(data));
    function send(){
      for(const [tool,result] of sequence){
        emit({type:'tool_call',tool:'mcp__fish_riichi__riichi_'+tool,callId:'x'});
        emit({type:'tool_result',callId:'x',result:JSON.stringify(result),status:'completed'});
      }
      if(${hold})setInterval(()=>{},10000);
    }
    process.stdin.resume();
    process.stdin.on('end',()=>setTimeout(send,${delay}));
  `;
  return spawn(process.execPath,['-e',script],{windowsHide:true});
}
test('accepted actions and a new wait window rearm the timer',async()=>{
  const events=[];
  const r=await runBatch(stub([act(null),['wait_turn',state(8000)],act(30000)]),'',state(5000),(...v)=>events.push(v));
  assert.equal(r.rc,0);
  assert.equal(r.accepted,2);
  assert.equal(r.count,3);
  assert.equal(events.length,2);
});
test('only an accepted action carries a decision back to the private participant',async()=>{
  const receipt={turnId:'current',actionId:'2',goal:'shape'};
  const initial=state(110000);
  const calls=[];
  await runBatch(stub([['act',{status:'accepted',state:state(null),decision:receipt}],
    ['wait_turn',state(5000)],['act',{status:'duplicate',state:state(null),decision:receipt}]]),
    '',initial,()=>{},(...args)=>calls.push(args));
  assert.equal(calls[0][1],initial);
  assert.deepEqual(calls[0][2],receipt);
  assert.deepEqual(calls.slice(1).map(c=>c[2]),[undefined,undefined]);
});
test('do not wait on an old decision after its server window', {timeout:5000},async()=>{
  const r=await runBatch(stub([],true),'',state(70),()=>{});
  assert.equal(r.reason,'window_elapsed');assert.equal(r.accepted,0);
});
test('recheck the table instead of retrying a stale choice', {timeout:5000},async()=>{
  const r=await runBatch(stub([['act',{error:'wrong_turn'}]],true),'',state(30000),()=>{});
  assert.equal(r.reason,'stale_choice');assert.equal(r.accepted,0);
});
test('a successful move hands settlement back to the controller', {timeout:5000},async()=>{
  const last=state(18000);last.board.outcome={type:'draw'};
  const r=await runBatch(stub([['act',{status:'accepted',state:last}]],true),'',state(30000),()=>{});
  assert.equal(r.reason,'settlement');assert.equal(r.accepted,1);
});
test('the next short decision, not the original long one, expires', {timeout:5000},async()=>{
  const r=await runBatch(stub([act(55)],true),'',state(30000),()=>{});
  assert.equal(r.reason,'window_elapsed');assert.equal(r.accepted,1);
});
