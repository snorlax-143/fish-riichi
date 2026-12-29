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
  const circle=(x,y,r)=>`M${x-r} ${y}a${r} ${r} 0 1 0 ${2*r} 0a${r} ${r} 0 1 0 ${-2*r} 0`;
  if (t[0]==='m') {
    glyph(cn[n],21,24,aka?red:ink);
    glyph('萬',43.5,24,red);
  } else if(t[0]==='z') {
    if(n===5) {
      path(ink,'M5 6H31V43H5Z M8 9V40H28V9Z');
      path('#3676a7','M5.5 6.4h25v1h-25ZM5.5 8h1v34h-1Z');
      path(gold,'M18 6l2 1.5-2 1.5-2-1.5ZM18 40l2 1.5-2 1.5-2-1.5Z');
    } else glyph(n===6?'發':honors[n],36,32,n===6?jade:n===7?red:ink);
  } else if (t[0]==='p') {
    const r=[0,14,8.1,6.35,6.7,5.75,6.25,4.94,5.02,4.95][n];
    patterns[n].forEach(([i,j],k)=>{
      const x=18+i*10.45,y=24.5+j*15, c=aka?red:color(n,k);
      path(c,circle(x,y,r));
      path(ivory,circle(x,y,r*.64));
      path(c,circle(x,y,r*.47));
      path(n===1?red:ivory,circle(x,y,r*.2));
      if(n===1){
        for(let a=0;a<8;a++){
          const f=a*Math.PI/4;
          path(ivory,circle(x+11.5*Math.sin(f),y+11.5*Math.cos(f),1.05));
        }
        path(red,circle(x,y,5));path(gold,circle(x,y,2.1));
      }
    });
  } else if (n===1) {
    // One bamboo, a kingfisher. All coordinates are in the 36 by 49 ink box.
    path(jade,'M4 43Q9 34 9 24Q10 17 19 14L14 9Q17 4 23 6Q28 7 28 12L33 15L26 16Q31 29 14 34L8 45L11 34Z');
    path(ink,'M6 40Q9 24 21 19Q17 29 6 40M12 43L15 34L18 33Z');
    path(ivory,'M22 15Q28 23 16 30L23 19L18 19Z');
    path(red,'M12 10Q16 5 24 6L20 10L22 13L18 14Z');
    path(gold,'M3 43Q15 40 30 42L31 44H3Z');
    path(ink,circle(24,11,1.7));path(ivory,circle(24.5,10.5,.57));
  } else {
    const h=n<5 ? 16:n===8?9.1:12.4;
    patterns[n].forEach(([i,j],k)=>{
      const x=18+i*10.6,y=24.5+j*15-h/2;
      const c=aka || (n===9 && i===0) || (n===7 && k<3) || (n===5 && k===2)?red:jade;
      path(c,`M${x-3.2} ${y}h6.4v2h-.65v${h/2-3}h1.4v2h-1.4v${h/2-3}h.65v2h-6.4v-2h.65v${3-h/2}h-1.4v-2h1.4v${3-h/2}h-.65Z`);
      path(ivory,`M${x-1.4} ${y+1.6}h.95v${h-3.2}h-.95Z`);
    });
  }
  if (aka) path(red,'M30 2.5L31 5L33.5 6L31 7L30 9.5L29 7L26.5 6L29 5Z');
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
