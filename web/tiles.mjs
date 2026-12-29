// A single set of ink paths for the accessible SVG faces and the GPU atlas.
export const winds = ['东', '南', '西', '北'];
const honors = ' 东南西北白发中';
const red='#c52926', ink='#122849', jade='#007355', ivory='#fff9e8', gold='#dd9b33';
const cn=' 一二三四五六七八九';
const patterns = {
  1: [[0,0]],
  2: [[0,-.66],[0,.66]], 3: [[-.78,-1],[0,0],[.78,1]],
  4: [[-.74,-.83],[.74,-.83],[-.74,.83],[.74,.83]],
  5: [[-.83,-1],[.83,-1],[0,0],[-.83,1],[.83,1]],
  6: [-1,0,1].flatMap(y=>[[-.72,y],[.72,y]]),
  7: [[-.95,-1.1],[0,-.87],[.95,-.64],[-.71,.18],[.71,.18],[-.71,1.1],[.71,1.1]],
  8: [-1.13,-.38,.38,1.13].flatMap(y=>[[-.74,y],[.74,y]]),
  9: [-1,0,1].flatMap(y=>[[-1,y],[0,y],[1,y]]),
};
// The bamboo suit has its own silhouettes: a triangle, two rows of three,
// a single red stalk over six and a pair of mirrored chevrons.
const trio=y=>[[-1,y],[0,y],[1,y]];
const bamboo={
  2:patterns[2],3:[[0,-.68],[-.74,.65],[.74,.65]],
  4:[[-.74,-.68],[.74,-.68],[-.74,.68],[.74,.68]],
  5:patterns[5],6:[...trio(-.68),...trio(.68)],
  7:[[0,-1],...trio(0),...trio(1)],
  8:[-1,1].flatMap(d=>[[-1.16,d*.67,d],[-.44,d*.67,-1.7*d],[.44,d*.67,1.7*d],[1.16,d*.67,-d]]),
  9:patterns[9],
};
const round=x=>Math.round(100*x)/100;
const digit = value=>+value[1] || 5;
export function label(value) {
  if (value==='_') return '暗牌';
  if (value[0]==='z') return honors[digit(value)];
  return (value[1]==='0'?'赤':'') + cn[digit(value)] + ({m:'万',p:'筒',s:'条'})[value[0]];
}
function color(n,k) {
  if (n===9) return [jade,red,ink][Math.floor(k/3)];
  if (n===7) return k<3 ? jade:red;
  if (n===6) return k<2 ? jade:red;
  if (n===5) return k===2 ? red:ink;
  if (n===4) return k%3 ? jade:ink;
  if (n===3) return [ink,red,jade][k];
  return n===2 && k ? jade:ink;
}

function paint(t, path, glyph) {
  const n=digit(t), aka=t[1]==='0';
  const circle=(x,y,r)=>{
    r=round(r);
    const arc=`a${r} ${r} 0 1 0 `;
    return `M${round(x-r)} ${round(y)}${arc}${2*r} 0${arc}${-2*r} 0Z`;
  };
  if (t[0]==='m') {
    glyph(cn[n],21,24,aka?red:ink);
    glyph('萬',43.5,24,red);
  } else if(t[0]==='z') {
    if(n===5) {
      path(ink,'M5 5H31V44H5Z M9 9V40H27V9Z');
      path('#38759d','M5.6 5.6h24.8v1H6.6v36.8h-1Z M8 8h20v33H8V8M9 9v31h18V9Z');
      path(gold,'M18 5l3 2-3 2-3-2ZM18 40l3 2-3 2-3-2ZM5 24.5l2-3 2 3-2 3ZM27 24.5l2-3 2 3-2 3Z');
    } else glyph(n===6?'發':honors[n],36,32,n===6?jade:n===7?red:ink);
  } else if (t[0]==='p') {
    const r=[0,14.6,8.1,6.35,6.7,5.75,6.25,4.94,5.02,4.95][n];
    // Group non-overlapping rings by pigment, so a nine-pin needs just
    // four SVG paths instead of 36. Both renderers use even-odd filling.
    let ground='';
    const rings=new Map();
    patterns[n].forEach(([i,j],k)=>{
      const x=18+i*10.45,y=24.5+j*15, c=aka?red:color(n,k);
      ground+=circle(x,y,r*.79);
      rings.set(c,(rings.get(c)??'')+circle(x,y,r)+circle(x,y,r*.64)+circle(x,y,r*.47)+circle(x,y,r*.2));
    });
    path(ivory,ground);
    for(const [c,d] of rings) path(c,d);
    if(n===1){
      let pearls='';
      for(let a=0;a<12;a++){
        const f=a*Math.PI/6;
        pearls+=circle(18+11.8*Math.sin(f),24.5+11.8*Math.cos(f),a%3?.87:1.48);
      }
      path(gold,circle(18,24.5,13.7)+circle(18,24.5,13.1)+circle(18,24.5,8.4)+circle(18,24.5,7.7));
      path(ivory,pearls);
      path(red,circle(18,24.5,5.6));
      path(gold,'M18 20l1.5 3 3 1.5-3 1.5-1.5 3-1.5-3-3-1.5 3-1.5Z');
    }
  } else if (n===1) {
    // One bamboo, a kingfisher. All coordinates are in the 36 by 49 ink box.
    path(jade,'M4 43Q9 34 9 24Q10 17 19 14L14 9Q17 4 23 6Q28 7 28 12L33 15L26 16Q31 29 14 34L8 45L11 34Z');
    path(ink,'M6 40Q9 24 21 19Q17 29 6 40M12 43L15 34L18 33Z');
    path(ivory,'M22 15Q28 23 16 30L23 19L18 19Z M8 33Q12 23 19 22Q14 24 8 33Z');
    path('#38b598','M9 27Q11 17 19 16Q15 18 9 27M19 32Q26 27 27 19Q28 29 19 32Z');
    path(red,'M12 10Q16 5 24 6L20 10L22 13L18 14Z');
    path(gold,'M3 43Q15 40 30 42L31 44H3ZM21 34L18 41H16L18 35ZM27 13L33 15L27 15Z');
    path(ink,circle(24,11,1.7));path(ivory,circle(24.5,10.5,.57));
  } else {
    const radius=n===8?2.23:n<5?3.74:3.22,half=[5,7,9].includes(n)?6.26:8.45;
    let green='',scarlet='',glints='';
    bamboo[n].forEach(([i,j,lean=0],k)=>{
      const x=18+i*10.5,y=24.5+j*15;
      const at=(a,b)=>round(x+radius*a+b*lean)+' '+round(y+half*b);
      const stem='M'+[[-1,-1],[1,-1],[1,-.77],[.77,-.73],[.79,-.16],[1.13,-.13],[1.13,.13],[.79,.16],
        [.77,.73],[1,.77],[1,1],[-1,1],[-1,.77],[-.77,.73],[-.79,.16],[-1.13,.13],[-1.13,-.13],
        [-.79,-.16],[-.77,-.73],[-1,-.77]].map(([a,b])=>at(a,b)).join('L')+'Z';
      if(aka || (n===9 && i===0) || (n===7 && !k) || (n===5 && k===2)) scarlet+=stem;
      else green+=stem;
      glints+='M'+at(-.48,-.81)+'L'+at(-.13,-.81)+'L'+at(-.24,.72)+'L'+at(-.52,.72)+'Z';
    });
    if(green) path(jade,green);
    if(scarlet) path(red,scarlet);
    path(ivory,glints);
  }
  if (aka) path(red,t[0]==='m'?'M30 2.5L31 5L33.5 6L31 7L30 9.5L29 7L26.5 6L29 5Z':
    'M18 2.6l.9 2.6 2.1.9-2.1.9-.9 2.6-.9-2.6-2.1-.9 2.1-.9Z');
}
const types = ['m','p','s','z'].flatMap(s=>[...(s==='z'?'1234567':'1234567890')].map(n=>s+n));
export const faceIndex = new Map(types.map((t,i)=>[t,i]));

// Red and ordinary fives are the same rank. Never equate a concealed tile
// with a face or treat the white dragon (z5) as a suited five.
export function matchingFaces(value) {
  const face=value?.slice(0,2);
  if(!faceIndex.has(face)) return [];
  return face[0]!=='z' && digit(face)===5 ? [face[0]+'5',face[0]+'0'] : [face];
}

export function markPublic(root,value) {
  for (const old of root.querySelectorAll('.tile.matching')) old.classList.remove('matching');
  for (const face of matchingFaces(value)) {
    for (const el of root.querySelectorAll(`.tile[data-face="${face}"]`)) el.classList.add('matching');
  }
}

export function makeAtlas() {
  const canvas=document.createElement('canvas');
  canvas.width=768; canvas.height=640;
  const ctx=canvas.getContext('2d');
  ctx.textAlign='center';
  for(const [t,index] of faceIndex){
    ctx.setTransform(96/36,0,0,128/49,index%8*96,Math.floor(index/8)*128);
    paint(t,(c,d)=>{
      ctx.fillStyle=c; ctx.fill(new Path2D(d),'evenodd');
    },(letter,y,size,c)=>{
      ctx.fillStyle=ctx.strokeStyle=c;
      ctx.font=`${size}px Brush, "Kaiti SC", KaiTi, serif`;
      ctx.lineWidth=.38;
      ctx.strokeText(letter,18,y); ctx.fillText(letter,18,y);
    });
  }
  return canvas;
}

// Install each face once when it first occurs on a table. Subsequent copies use
// one SVG reference, including on devices with no graphics context.
const installed=new Set();
function install(t) {
  if (installed.has(t)) return;
  let art='';
  paint(t,(c,d)=>{art+=`<path d="${d}" fill="${c}" fill-rule="evenodd"/>`;},
    (letter,y,size,c)=>{art+=`<text x="18" y="${y}" text-anchor="middle" font-size="${size}" stroke-width=".38" stroke="${c}" fill="${c}">${letter}</text>`;});
  document.querySelector('.symbols').insertAdjacentHTML('beforeend',`<symbol id="ink-${t}" viewBox="0 0 36 49">${art}</symbol>`);
  installed.add(t);
}
export function tile(value,extra='') {
  const t=value.slice(0,2);
  if (t==='_') return '<span class="tile back" role="img" data-face="_" aria-label="暗牌"></span>';
  if (!faceIndex.has(t)) throw Error('Unknown tile');
  install(t);
  return `<span class="tile ${extra}${t[1]==='0'?' aka':''}" data-face="${t}" role="img" aria-label="${label(t)}" title="${label(t)}"><svg aria-hidden="true" viewBox="0 0 36 49"><use href="#ink-${t}"/></svg></span>`;
}
export function meld(group) {
  const parts=[...group.slice(1).matchAll(/(\d)([+=-]?)/g)];
  const concealed=parts.length===4 && !parts.some(x=>x[2]);
  return '<span class="meld">'+parts.map(([,n,direction],i)=>
    tile(concealed && (i===0 || i===3)?'_':group[0]+n,direction?'sideways':'')
  ).join('')+'</span>';
}
