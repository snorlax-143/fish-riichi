import {tile,label,winds} from './tiles.mjs';

// Han when concealed and open. Zero in the open column means menzen only.
// A negative value counts yakuman. Bonuses and draw settlements are separate.
export const entries=[
  ['立直',1,0,'门清听牌，缴 1,000 点并打出宣言牌。成立后通常只能摸切。',null,'日麻 riichi'],
  ['门前清自摸和',1,0,'门清时自己摸到和牌。即使没有立直也能成立。',null,'门清自摸 门前清自摸和'],
  ['断幺九',1,1,'只用万、筒、条的 2 到 8。不能有 1、9 或字牌。本桌允许吃碰后做断幺。','m234 p456 s567 m678 p22','食断 断么九'],
  ['役牌',1,1,'白、发、中、场风或自风的刻子或杠子，每组 1 番。场风和自风相同时，这组风牌算 2 番。','z555 z666 z777','翻牌 连风 三元牌'],
  ['平和',1,0,'四组顺子，雀头不是役牌，最后以两面和牌。例中 45 条可等三、六条，筒子作雀头。','m123 p345 m567 s45 p88','两面'],
  ['一杯口',1,0,'同花色、同数字的两组顺子。','m234 m234','一盃口'],
  ['一发',1,0,'立直成立后，到自己下一次摸牌为止和牌。中途有吃、碰、杠便会中断。'],
  ['岭上开花',1,1,'开杠后，从王牌补摸的岭上牌正好自摸和牌。'],
  ['抢杠',1,1,'别人给碰出的刻子加杠时，用那张牌荣和。不能抢普通暗杠。'],
  ['海底摸月',1,1,'摸到牌山最后一张正常摸牌并自摸。岭上牌不算海底。','', '海底捞月'],
  ['河底捞鱼',1,1,'荣和本局最后一张弃牌。'],
  ['双立直',2,0,'自己的第一次打牌就立直，之前无人吃、碰、杠。取代普通立直。'],
  ['七对子',2,0,'七种不同的对子，固定 25 符。四张相同牌不能当两对。','m11 m99 p22 p55 s33 s66 z77','七对'],
  ['对对和',2,2,'四组刻子或杠子，加一对雀头。可以碰。','m333 p111 s666 z555 z22','碰碰和'],
  ['三暗刻',2,2,'有三组自己摸成的刻子或暗杠。荣和补成的那一刻不算暗刻。','m222 p444 s666'],
  ['三杠子',2,2,'一人完成三组杠，明杠和暗杠均可。','m1111 p9999 z6666'],
  ['三色同刻',2,2,'万、筒、条各有同一数字的刻子或杠子。','m333 p333 s333'],
  ['小三元',2,2,'白、发、中里两种成刻或杠，另一种作雀头。另计两组役牌。','z555 z666 z77'],
  ['混老头',2,2,'全手只用 1、9 和字牌，能与七对子或对对和组合。','m111 p999 s111 z444 z55','幺九'],
  ['三色同顺',2,1,'万、筒、条各有一组相同数字的顺子。','m456 p456 s456'],
  ['一气通贯',2,1,'同一花色凑齐 123、456、789 三组顺子。','s123 s456 s789','一条龙 一通'],
  ['混全带幺九',2,1,'每组面子和雀头都带 1、9 或字牌，同时有顺子和字牌。','m123 p789 s111 z666 z22','混全带幺'],
  ['混一色',3,2,'一种数牌搭配字牌。','s234 s456 s789 z777 z11','混一 染手'],
  ['纯全带幺九',3,2,'每组面子和雀头都带 1 或 9。至少有一组顺子，不能用字牌。','m123 p789 s111 s789 p11','纯全带幺'],
  ['二杯口',3,0,'两组一杯口，加一对雀头。不再叠加一杯口或七对子。','m234 m234 p678 p678 z44','二盃口'],
  ['清一色',6,5,'所有牌都来自万、筒、条中的同一门，没有字牌。','p123 p345 p567 p789 p22','清一 染手'],
  ['国士无双',-1,0,'六种数牌幺九和七种字牌各一张，再重复其中任一张。','m19 p19 s19 z1234567 z7','十三幺'],
  ['四暗刻',-1,0,'四组暗刻或暗杠。双碰听牌时须自摸，荣和补出的刻子不算暗刻。','m333 p666 s222 z555 z44'],
  ['大三元',-1,-1,'白、发、中各有一组刻子或杠子。','z555 z666 z777'],
  ['小四喜',-1,-1,'三种风牌成刻或杠，第四种风牌作雀头。','z111 z222 z333 z44'],
  ['字一色',-1,-1,'只用东、南、西、北、白、发、中。也可做成七对子。','z11 z22 z33 z44 z55 z66 z77'],
  ['绿一色',-1,-1,'只能使用二、三、四、六、八条和发。可以没有发。','s234 s666 s888 z666 s22','索子'],
  ['清老头',-1,-1,'只用 1 和 9。没有字牌，也没有顺子。','m111 m999 p111 p999 s11'],
  ['四杠子',-1,-1,'一人完成四组杠，补足雀头和牌。四次杠本身还不够。'],
  ['九莲宝灯',-1,0,'同一门数牌构成 1112345678999，再加其中任意一张。不能开杠。','m1112345678999 m4'],
  ['天和',-1,0,'庄家起手第一次摸牌就自摸，之前没有开杠。'],
  ['地和',-1,0,'闲家第一次摸牌就自摸，此前无人吃、碰、杠。'],
  ['国士无双十三面',-2,0,'先集齐十三种幺九牌，再和其中任何一种。','m19 p19 s19 z1234567','十三幺'],
  ['四暗刻单骑',-2,0,'四组暗刻或暗杠都已完成，只等一张配成雀头。可荣和。','m333 p666 s222 z555 z4'],
  ['纯正九莲宝灯',-2,0,'和牌前恰好是同门的 1112345678999，九面听。','m1112345678999'],
  ['大四喜',-2,-2,'东、南、西、北四种风牌全部成刻或杠。','z111 z222 z333 z444'],
  ['宝牌',0,null,'每张加 1 番。指示牌的下一张才是宝牌。9 接 1，风牌按东南西北循环，三元牌按白发中循环。','m9 m1 z4 z1 z7 z5','dora 指示牌'],
  ['赤宝牌',0,null,'三门各有一张赤五，每张加 1 番。如果五也是宝牌，两个奖励都算。','m0 p0 s0','赤五 红五'],
  ['杠宝牌',0,null,'开杠后新增的指示牌也会指定宝牌，对所有人有效。同一牌可重复加番。'],
  ['里宝牌',0,null,'立直和牌后才翻开对应的里指示牌，按宝牌同样的方法加番。预览不计。'],
  ['累计役满',0,null,'普通役和宝牌合计达到 13 番，按一倍役满计。没有役时再多宝牌也不能和。',null,'数满 数え役満'],
  ['流局满贯',0,null,'只在四人桌荒牌时结算。自己的弃牌全是幺九牌或字牌，且没有一张被吃、碰、杠。无需听牌。',null,'流满'],
];

const filters=['全部','门清限定','可鸣牌','役满','其他'];
const hanText=h=>h===-2?'双倍役满':h===-1?'役满':h+' 番';
const isBonus=n=>n.endsWith('宝牌');
function badge([n,h,open]){
  if(!h)return isBonus(n)?'只加番':'特殊结算';
  return hanText(h)+(open===0?' · 门清':h===open?' · 可鸣':' · 鸣后 '+open+' 番');
}
export function lookup(size,filter=0,query=''){
  const key=query.trim().replace(/\s/g,'').toLowerCase().replaceAll('翻','番').replaceAll('么','幺');
  return entries.filter(e=>{
    const [n,h,open,rule,,alias]=e;
    if(size===2 && n==='流局满贯')return false;
    if(![true,open===0,!!open,h<0,!h][filter])return false;
    return [n,badge(e),rule,alias].join('').replace(/\s/g,'').toLowerCase().replaceAll('翻','番').includes(key);
  });
}

function illustration(example){
  const groups=example.split(' ');
  return groups.map(g=>'<span>'+[...g.slice(1)].map(d=>tile(g[0]+d)).join('')+'</span>').join('');
}

function ruleRow(e,size){
  const [name,h,,text,example]=e;
  const limit=name==='立直'?' 本桌牌山至少还剩 '+(size===2?2:4)+' 张才可宣言。':'';
  const extra=name==='宝牌'?'循环示例':name==='平和'?'听牌示例':'牌例';
  const heading='<span class="bookLine"><strong>'+name+'</strong><span class="yakuHan">'+badge(e)+'</span></span>';
  const rule='<span class="bookRule">'+text+limit+'</span>';
  const cls=h<0?' class="yakuman"':'';
  if(!example)return '<article'+cls+'>'+heading+rule+'</article>';
  return '<details'+cls+' data-key="'+entries.indexOf(e)+'"><summary>'+heading+rule+'<span class="bookHint">'+extra+'</span></summary><div class="bookExample"></div></details>';
}

function names(list,translate,escape){
  return list?.map(y=>escape(translate(y.name??y))).join('、')||'';
}

export function handContent(s,preview,translate,escape){
  const b=s.board,w=b.wind;
  const line=['<strong>'+winds[b.round]+'一二三四'[b.hand]+'局 · '+winds[w]+'家</strong>',s.size===2?'二人桌':'四人桌'];
  if(preview){
    line.push(preview.closed?' · 门清':' · 已副露');
    line.push('<span>宝牌 '+preview.dora.map(t=>tile(t)).join(' ')+'</span>');
  }
  const head='<div class="bookWind">'+line.join('')+'</div>';
  const note=text=>'<p class="bookNote">'+text+'</p>';
  if(b.outcome){
    const list=names(b.outcome.yaku,translate,escape);
    return head+note(list?'本局和牌　'+list:'本局已流局，可查阅下方役种。');
  }
  if(!preview)return head+note('正式对局可在此查看自己手牌的和牌条件。');
  const fmt=r=>(r.yakuman?(r.yakuman>1?r.yakuman+' 倍役满':'役满'):r.han+' 番')+' · '+names(r.yaku,translate,escape);
  const valueWind=b.round===w?winds[w]+'（连风 2 番）':winds[b.round]+'、'+winds[w];
  let content=head+note('本手役牌　'+valueWind+'、白、发、中');
  if(preview.win){
    const win=preview.win;
    content+='<p class="bookWin">可'+(win.kind==='ron'?'荣和':'自摸')+' '+tile(win.tile)+'　'+fmt(win)+'</p>';
  }
  if(preview.choose)return content+note('点选一张可打的手牌，再打开这里，查看打出后的听牌和番数。');
  if(!Number.isInteger(preview.shanten))return content+note('仅计已知的役与宝牌，实际得分以结算为准。');
  const plan=preview.discard?(preview.declare?'立直打出 ':'打出 ')+tile(preview.discard)+' 后':'当前';
  const result=preview.shanten===0?'听牌':preview.shanten+' 向听';
  content+='<p class="bookPlan">'+plan+'　<b>'+result+'</b></p>';
  if(preview.shanten>0)return content+note('还需 '+preview.shanten+' 次有效进张才能听牌。听牌后会逐张显示荣和与自摸条件。');
  const blocked=preview.furiten||preview.passed;
  if(blocked)content+='<p class="bookWarn">'+(preview.furiten?
    '振听 · 听牌中有自己打过的牌，所有待牌均不能荣和。':
    '过和振听 · 目前不能荣和，立直后过和会延续到本局结束。')+'仍可有役自摸。</p>';
  for(const item of preview.waits){
    const detail=r=>r?fmt(r):'无役';
    const t=item.tile;
    content+='<div class="bookWait"><span>'+tile(t)+' '+label(t)+'<small>未见 '+item.left+' 张</small></span>'+
      '<div><p>荣和　'+(blocked?'振听':detail(item.ron))+'</p><p>自摸　'+detail(item.tsumo)+'</p></div></div>';
  }
  return content+note('未见数含对手手牌和王牌，并非可摸数。按通常和牌计算，不预加一发、里宝牌等。以桌上实际和牌按钮为准。');
}

export function createGuide(translate,escape){
  const el=id=>document.getElementById(id);
  const list=el('yakuList'),input=el('yakuQuery'),tabs=el('yakuFilters');
  let size,filter;
  tabs.innerHTML=filters.map((f,i)=>'<button type="button" data-filter="'+i+'">'+f+'</button>').join('');
  function render(){
    for(const button of tabs.children)button.setAttribute('aria-pressed',Number(button.dataset.filter)===filter);
    const rows=lookup(size,filter,input.value);
    list.innerHTML=rows.map(e=>ruleRow(e,size)).join('')||'<p class="bookEmpty">没有匹配的役种，请换个关键词或选「全部」。</p>';
    if(el('yakuPages').scrollTop>el('yakuHand').offsetHeight)el('yakuPages').scrollTop=el('yakuHand').offsetHeight;
  }
  list.addEventListener('toggle',event=>{
    const d=event.target;
    if(d.tagName==='DETAILS' && d.open && !d.lastElementChild.childElementCount)
      d.lastElementChild.innerHTML=illustration(entries[Number(d.dataset.key)][4]);
  },true);
  tabs.onclick=e=>{
    const button=e.target.closest('button');
    if(!button)return;
    filter=Number(button.dataset.filter);
    render();
  };
  input.oninput=render;
  return {
    open(n){
      size=n;
      el('yakuHelp').open=false;
      input.value='';
      filter=0;
      render();
      el('yakuPages').scrollTop=0;
    },
    show(s,preview){
      el('yakuHand').innerHTML=handContent(s,preview,translate,escape);
    },
  };
}
