// Original vector tile faces. All geometry is local, including the one bamboo.
export const winds = ['东', '南', '西', '北'];
const honors = ' 东南西北白发中';
const red = '#b63429', ink = '#152f4b', jade = '#137452';
const cn = ' 一二三四五六七八九';
const patterns = {
  1: [[0, 0]],
  2: [[0,-.7],[0,.7]], 3: [[-.82,-1],[0,0],[.82,1]],
  4: [[-.77,-.86],[.77,-.86],[-.77,.86],[.77,.86]],
  5: [[-.9,-1],[.9,-1],[0,0],[-.9,1],[.9,1]],
  6: [-1,0,1].flatMap(y=>[[-.72,y],[.72,y]]),
  7: [[-.95,-1.09],[0,-.82],[.95,-.55],[-.71,.22],[.71,.22],[-.71,1.1],[.71,1.1]],
  8: [-1.16,-.39,.39,1.16].flatMap(y=>[[-.74,y],[.74,y]]),
  9: [-1,0,1].flatMap(y=>[[-1,y],[0,y],[1,y]]),
};
const digit = value => +value[1] || 5;
export function label(value) {
  if (value === '_') return '暗牌';
  if (value[0] === 'z') return honors[digit(value)];
  return (value[1] === '0' ? '赤' : '') + cn[digit(value)] + ({m:'万',p:'筒',s:'条'})[value[0]];
}
function glyph(text, y, size, fill) {
  return `<text x="18" y="${y}" text-anchor="middle" font-size="${size}" fill="${fill}">${text}</text>`;
}
function color(n, k) {
  if (n === 9) return [jade,red,ink][Math.floor(k/3)];
  if (n === 7) return k < 3 ? jade : red;
  if (n === 5) return k === 2 ? red : ink;
  if (n === 4) return k%3 ? jade : ink;
  if (n === 3) return [ink,red,jade][k];
  return n === 2 && k ? jade : ink;
}
function dots(n, aka) {
  const r = [0,13,8,6.1,6.5,5.4,5.7,4.7,4.9,4.64][n];
  return patterns[n].map(([i,j],k) =>
    `<g transform="translate(${18+i*10.6} ${24.5+j*14.9})">
      <circle r="${r}" fill="${aka?red:color(n,k)}"/>
      <circle fill="none" stroke="#fff5dc" stroke-width="1.2" r="${r*.55}"/>
      <circle r="${r*.3}" fill="${n===1?red:'#f5ddb1'}"/>
    </g>`).join('');
}
function bamboo(n, aka) {
  if (n === 1) return '<path d="M7 37Q9 22 20 13L16 6Q26 3 26 12L33 16L24 17Q30 27 13 35L9 44Z" fill="#147353"/><path d="M5 39Q18 16 22 22Q20 29 5 39" fill="#1c3652"/><path d="M17 7L22 10L19 14L14 10Z" fill="#b63429"/><circle cx="23" cy="11" r="1.4"/>';
  const h = n<5 ? 16 : n===8 ? 9.5 : 12;
  return patterns[n].map(([i,j],k) => {
    const c = aka || (n===9 && i===0) || (n===7 && k<3) ? red : jade;
    return `<g transform="translate(${18+i*10.5} ${24.5+j*15})">
      <rect x="-3" y="${-h/2}" width="6" height="${h}" rx="1.8" fill="${c}"/>
      <path stroke="${c}" stroke-width="2" d="M-4 0H4"/>
      <path stroke="#ecf4de" d="M-1 ${-h/2+1}v${h-2}"/>
    </g>`;
  }).join('');
}
const faces = new Map();
export function tile(value, extra = '') {
  if (value === '_') return '<span class="tile back" aria-label="暗牌"></span>';
  const t = value.slice(0,2);
  if (!faces.has(t)) {
    const n = digit(t), aka = t[1] === '0';
    let art;
    if (t[0] === 'm') art = glyph(cn[n],21,23,aka?red:ink) + glyph('萬',43,22,red);
    if (t[0] === 'p') art = dots(n,aka);
    if (t[0] === 's') art = bamboo(n,aka);
    if (t[0] === 'z') art = n===5
      ? '<rect x="5" y="6" width="26" height="37" rx="1" fill="none" stroke="#2c4672" stroke-width="2.6"/>'
      : glyph(honors[n],35,29,n===6?jade:n===7?red:ink);
    faces.set(t, `<svg viewBox="0 0 36 49" aria-hidden="true">${art}</svg>`);
  }
  return `<span class="tile ${extra}${t[1]==='0'?' aka':''}" role="img" aria-label="${label(t)}" title="${label(t)}">${faces.get(t)}</span>`;
}
export function meld(group) {
  const parts = [...group.slice(1).matchAll(/(\d)([+=-]?)/g)];
  const concealed = parts.length === 4 && !parts.some(x => x[2]);
  return '<span class="meld">' + parts.map(([, n, direction], i) =>
    tile(concealed && (i===0 || i===3) ? '_' : group[0]+n, direction?'sideways':'')
  ).join('') + '</span>';
}
