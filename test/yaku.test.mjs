import test from 'node:test';
import assert from 'node:assert/strict';
import M from '@kobalab/majiang-core';
import {entries,lookup,handContent} from '../web/yaku.mjs';
import {previewHand,score} from '../server/hand.mjs';
import {withCoach} from '../participant/strategy.mjs';
import {decisionPrompt} from '../participant/course.mjs';
import {practice} from '../tools/drills.mjs';

test('catalogue separates closed yaku, reduced open han, limits and bonuses',()=>{
  const all=new Map(entries.map(e=>[e[0],e]));
  assert.equal(all.size,47);
  assert.equal(entries.filter(e=>e[1]).length,41);
  for(const [name,closed,open,rule,example] of entries){
    assert(name && rule);
    if(closed<0)assert([0,closed].includes(open));
    if(closed>0)assert(open===0 || open===closed || open===closed-1);
    if(example)for(const group of example.split(' '))assert.match(group,/^(?:[mps]\d+|z[1-7]+)$/);
  }
  const names=(filter,query='',size=2)=>lookup(size,filter,query).map(e=>e[0]);
  assert.deepEqual(names(0,'平和'),['平和']);
  assert(names(0,'食断').includes('断幺九'));
  assert(!names(2).includes('七对子'));
  assert(names(1).includes('一杯口'));
  assert(!names(1).includes('断幺九'));
  assert.equal(names(3).length,15);
  assert(!names(3).includes('累计役满'));
  assert(!names(4).includes('流局满贯'));
  assert(names(4,'',4).includes('流局满贯'));
  assert.deepEqual(names(0,'6翻'),['清一色']);
  for(const [name,hand,open,raw] of [
    ['三色同顺','m234p234s234p666z33','p234s234p666z33,m2-34','三色同順'],
    ['一气通贯','s123456789m666z33','s456789m666z33,s1-23','一気通貫'],
    ['混一色','s123456789z555z33','s456789z555z33,s1-23','混一色'],
    ['清一色','s123456789s555s33','s456789s555s33,s1-23','清一色'],
    ['混全带幺九','s123p789m111z555z33','p789m111z555z33,s1-23','混全帯幺九'],
    ['纯全带幺九','s123p789m111s999p11','p789m111s999p11,s1-23','純全帯幺九'],
  ]){
    for(const [i,text] of [hand,open].entries()){
      const result=M.Util.hule(M.Shoupai.fromString(text),null,M.Util.hule_param());
      assert.equal(result.hupai.find(y=>y.name===raw)?.fanshu,all.get(name)[i+1],name);
    }
  }
});

test('actual win preview includes only known yaku and handles kan, ron and stacked limits',t=>{
  const backup=globalThis.document;
  t.after(()=>{if(backup)globalThis.document=backup;else delete globalThis.document});
  globalThis.document={querySelector:()=>({insertAdjacentHTML(){}})};
  const samples=practice();
  const ron=samples.find(e=>e[0]==='take-ron')[1];
  const b=ron.board;
  const p=previewHand(b,null,{win:{haidi:2}});
  assert.equal(p.win.kind,'ron');
  assert.equal(p.win.tile,'s5');
  assert(p.win.yaku.includes('河底撈魚'));
  b.events=[{kind:'meld',wind:0,meld:'s555-5'}];
  assert(previewHand(b,null,{win:{qianggang:true}}).win.yaku.includes('槍槓'));
  const tsumo=samples.find(e=>e[0]==='take-tsumo')[1];
  const z=previewHand(tsumo.board,null,{win:{lingshang:true}});
  assert(z.win.yaku.includes('嶺上開花'));
  const hand=M.Shoupai.fromString('z11122233344455');
  const result=score(b,hand);
  assert(result.yakuman>=3);
  const text=handContent(ron,{...p,win:{...result,tile:'z5',kind:'tsumo'}},v=>v,v=>v);
  assert(text.includes(result.yakuman+' 倍役满'));
  assert(!text.includes('裏ドラ'));
  const both={...p,win:null,shanten:0,furiten:true,waits:[{tile:'s5',left:1,ron:p.win,tsumo:null}]};
  const preview=handContent(ron,both,v=>v,v=>v);
  assert.match(preview,/振听.*不能荣和/);
  assert.match(preview,/自摸.*无役/);
  assert(!preview.includes('河底撈魚'));
});

test('practice sends only the current position and coaching, with distinct legal IDs on both sets',()=>{
  for(const [name,s,ok] of [...practice(),...practice(true)]){
    const b=s.board;
    assert(b.turn.options.some(ok),name);
    assert.equal(new Set(b.turn.options.map(o=>o.id)).size,b.turn.options.length);
    const input=withCoach(s);
    assert(input.board.coach,name);
    const prompt=decisionPrompt(input);
    assert(prompt.includes(JSON.stringify(input.board.coach)));
    assert(!prompt.includes(name));
    assert(!prompt.includes('"events":'));
    assert(!s.board.coach);
    if(name==='riichi-to-ron')assert.match(input.board.coach,/默听无役.*立直id=/);
    if(name==='chiitoi-dora')assert.match(input.board.coach,/死听/);
    if(name==='double-threat')assert.match(input.board.coach,/共同现物.*即使是宝牌/);
    if(name==='safe-tenpai')assert.match(input.board.coach,/安全留听/);
  }
});
