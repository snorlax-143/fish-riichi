// A single bevelled solid, instanced for all visible tiles. The DOM owns hit
// testing, orientation and layout. There is no scene graph or idle render loop.
import { faceIndex, makeAtlas, matchingFaces } from './tiles.mjs';

const vertex=`#version 300 es
precision highp float;
layout(location=0) in vec3 point;
layout(location=1) in vec3 normal;
layout(location=2) in float material;
layout(location=3) in vec4 box;
layout(location=4) in vec4 style;
layout(location=5) in vec4 flight;
uniform vec2 extent;
uniform float elapsed;
uniform ivec2 matching;
out vec2 uv;
out vec3 N;
flat out int face;
flat out int flags;
flat out int part;
out float progress;
void main() {
  float t=flight.w>0.?clamp((elapsed-flight.z)/max(1.,flight.w),0.,1.):1.;
  bool tossed=(int(style.z)&1)>0 && flight.w>0.;
  float u=tossed?min(1.,t*1.18):t;
  float q=1.-u;
  // A short ballistic hop with a small contact recoil; the shadow follows
  // the horizontal trajectory independently of the tile's height.
  float jump=4.*u*q;
  if(tossed) {
    float rebound=max(0.,t*1.18-1.)/.18;
    jump+=.32*rebound*(1.-rebound);
  }
  bool flip=(int(style.z)&128)>0;
  float a=style.y+(flip?0.:(tossed?jump:q)*(flight.x>0.?-.16:.16));
  // A declaration leaves the rack upright and lands sideways.
  if ((int(style.z)&256)>0) a-=1.57079633*(1.-smoothstep(.03,.93,u));
  mat2 R=mat2(cos(a),sin(a),-sin(a),cos(a));
  float pitch=flip?0.:q*(style.w<1.?1.04:tossed?0.:.39)+jump*(tossed?.41:.12);
  vec3 p=point*vec3(box.zw,box.z)*mix(1.,style.w,q*q);
  vec3 n=normal;
  vec2 shift=flight.xy*q*q;
  vec2 pixel=box.xy+shift;
  if (material<0.) {
    pixel+=R*p.xy*(1.+jump*.09)+vec2(.025,.15)*box.z;
  } else {
    mat2 tilt=mat2(cos(pitch),sin(pitch),-sin(pitch),cos(pitch));
    p.yz=tilt*p.yz;
    n.yz=tilt*n.yz;
    if (flip) {
      float angle=1.54*q*q;
      mat2 roll=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
      p.xz=roll*p.xz;
      n.xz=roll*n.xz;
    }
    p.xy=R*p.xy;
    n.xy=R*n.xy;
    // Shallow oblique camera. Most of the face stays square for small glyphs.
    vec2 view=vec2((.5-box.x/extent.x)*.23,box.y>extent.y*.82?.36:.245);
    pixel+=p.xy-view*p.z-vec2(0.,jump*box.z*(flip?.13:.60));
  }
  gl_Position=vec4(pixel/extent*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
  uv=point.xy+.5;
  N=n;
  face=int(style.x);
  flags=int(style.z);
  if ((flags&32)>0 && (face==matching.x || face==matching.y)) flags|=64;
  part=int(material);
  progress=t;
}`;

const fragment=`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D ink;
in vec2 uv;
in vec3 N;
in float progress;
flat in int face;
flat in int flags;
flat in int part;
out vec4 outColor;
void main() {
  bool highlight=(flags&1)>0;
  bool selected=(flags&2)>0;
  bool same=(flags&64)>0;
  bool back=face<0;
  if (part<0) {
    vec2 d=abs(uv-.5)-vec2(.385,.39);
    float edge=length(max(d,0.))+min(max(d.x,d.y),0.);
    float ao=1.-smoothstep(.005,.211,edge);
    vec3 shadow=vec3(.012,.038,.083);
    if (highlight||selected) shadow=vec3(.99,.56,.095);
    if (same) shadow=vec3(.16,.96,.91);
    outColor=vec4(shadow,ao*((highlight||selected||same)?.94:.59)*(.6+.4*progress));
    return;
  }
  vec3 light=normalize(vec3(-.44,-.68,.72));
  float k=dot(normalize(N),light);
  float band=k>.70?1.:k>.27?.90:k>-.24?.77:.62;
  vec3 base=vec3(1.,.971,.895);
  vec3 gold=vec3(1.,.716,.275);
  vec3 border=vec3(.12,.64,.69);
  if ((flags&4)>0) base=vec3(1.,.916,.793);
  if (same) base=vec3(.58,1.,.91);
  if (highlight) base=vec3(1.,.855,.46);
  if (selected) base=vec3(1.,.936,.675);
  vec3 c=base;
  if (part==0) c=(back?base:(selected||highlight?gold:border))*band;
  if (part==1) c=(back?gold:mix(base,vec3(.68,.79,.90),.20))*(.20+.80*band);
  if (part==2) {
    c=(back?gold:base)*(.77+.23*band);
    if(k>.51) c=vec3(1.,1.,.983);
    else if(k<-.18) c*=vec3(.91,.86,.80);
    if(selected||highlight) c=gold;
    if(same) c=vec3(.04,.82,.79);
  }
  if (part==3) {
    if (back) {
      c=mix(vec3(.90,.41,.12),vec3(1.,.82,.40),1.-uv.y);
      if(uv.y+.55*uv.x<.58) c+=vec3(.04,.09,.13);
      vec2 p=abs(uv-.5);
      float frame=max(p.x,p.y);
      if(frame>.355 && frame<.41) c=vec3(.995,.934,.64);
      if(p.x*1.3+p.y<.214) c=vec3(1.,.96,.73);
      if(p.x+p.y<.077) c=vec3(.88,.36,.10);
    } else {
      vec2 cell=vec2(float(face%8),float(face/8));
      vec2 coord=(cell+clamp(uv,vec2(.025),vec2(.975)))/vec2(8.,5.);
      vec4 paint=texture(ink,coord,-.48);
      float facet=uv.y+uv.x*.49;
      c+=vec3(.008,.019,.045)*step(facet,.62);
      c-=vec3(.008,.023,.039)*step(1.19,facet);
      if (k<.54) c*=.94;
      c=mix(c,paint.rgb,paint.a);
      // A fine engraved lip on the player's large tiles. Use the gradient
      // of the existing ink sample, with no separate normal map or lookup.
      if ((flags&32)==0) {
        float pigment=paint.a*(1.-dot(paint.rgb,vec3(.25,.55,.20)));
        float rim=clamp(.55*dFdx(pigment)-dFdy(pigment),-.53,.53);
        c-=rim*vec3(.19,.21,.23);
      }
      if ((flags&128)>0 || (highlight && progress<1.)) {
        float d=abs(uv.x+.23*uv.y-2.2*progress+.52);
        float shine=.36*(1.-smoothstep(.025,.21,d))+.29*(1.-smoothstep(.018,.058,d));
        c=mix(c,vec3(1.,.95,.72),shine);
      }
      if ((flags&8)>0) {
        c=mix(c,vec3(.07,.23,.30),.39);
        if(abs(uv.y-.5)<.043) c=vec3(.52,.12,.085);
      }
      if((flags&16)>0) c*=vec3(.63,.67,.70);
    }
  }
  outColor=vec4(c,1.);
}`;

function shape(){
  const data=[];
  const put=(p,n,m)=>data.push(...p,...n,m);
  const Z=[0,0,1];
  for(const [x,y] of [[-1,-1],[1,-1],[1,1],[-1,-1],[1,1],[-1,1]]) put([x*.62,y*.60,0],Z,-1);
  const ring=(inset,z)=>{
    const a=[];
    for(let corner=0;corner<4;++corner){
      const sx=(corner===0||corner===3)?1:-1, sy=corner<2?1:-1;
      for(let i=0;i<=4;i++){
        const angle=(corner+i/4)*Math.PI/2;
        const x=Math.cos(angle),y=Math.sin(angle);
        a.push({p:[sx*.393+x*(.107-inset),sy*.421+y*(.107-inset)*.74,z],x,y});
      }
    }
    return a;
  };
  const bands=[ring(.024,-.50),ring(0,-.31),ring(0,-.063),ring(.039,0)];
  // Shell rings are ordered back-to-front. Opaque cap covers the far rim.
  // No depth buffer, multisample attachments or per-tile textures are needed.
  for(let j=0;j<3;j++){
    const lower=bands[j],upper=bands[j+1];
    for(let i=0;i<lower.length;i++) {
      const k=(i+1)%lower.length;
      for(const v of [lower[i],lower[k],upper[i],upper[i],lower[k],upper[k]])
        put(v.p,[v.x,v.y,j===2?.87:0],j);
    }
  }
  const cap=bands[3];
  for(let i=0;i<cap.length;i++) {
    put([0,0,0],Z,3);put(cap[i].p,Z,3);put(cap[(i+1)%cap.length].p,Z,3);
  }
  return new Float32Array(data);
}
function program(gl) {
  const prog=gl.createProgram();
  for(const [type,src] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
    const shader=gl.createShader(type);
    gl.shaderSource(shader,src);
    gl.compileShader(shader);
    gl.attachShader(prog,shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  return prog;
}
const capacity=176, stride=12, pixelLimit=1800000;
export function porcelain(onFailure) {
  const canvas=document.createElement('canvas');
  canvas.className='porcelain';
  canvas.setAttribute('aria-hidden','true');
  const gl=canvas.getContext('webgl2',{alpha:true,premultipliedAlpha:true,antialias:false,
    stencil:false,depth:false,preserveDrawingBuffer:false,powerPreference:'low-power'});
  if (!gl) throw Error('WebGL 2 unavailable');
  const loss=gl.getExtension('WEBGL_lose_context');
  let prog,geometry,instances,texture;
  const mesh=shape(),data=new Float32Array(capacity*stride);
  const attrib=(loc,size,step,offset,divisor)=>{
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc,size,gl.FLOAT,false,step*4,offset*4);
    gl.vertexAttribDivisor(loc,divisor);
  };
  try {
    prog=program(gl);
    geometry=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,geometry);
    gl.bufferData(gl.ARRAY_BUFFER,mesh,gl.STATIC_DRAW);
    attrib(0,3,7,0,0);attrib(1,3,7,3,0);attrib(2,1,7,6,0);
    instances=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,instances);
    gl.bufferData(gl.ARRAY_BUFFER,data.byteLength,gl.DYNAMIC_DRAW);
    attrib(3,4,stride,0,1);attrib(4,4,stride,4,1);attrib(5,4,stride,8,1);
    texture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,texture);
    const atlas=makeAtlas();
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,atlas);
    atlas.width=atlas.height=1;
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    if (gl.getError()!==gl.NO_ERROR) throw Error('Cannot allocate tile atlas');
  } catch(error) {
    loss?.loseContext();
    throw error;
  }
  const extent=gl.getUniformLocation(prog,'extent'),elapsed=gl.getUniformLocation(prog,'elapsed');
  const matching=gl.getUniformLocation(prog,'matching');
  let view,count=0,handle=0,start=0,duration=0,disposed=false;
  let width=0,height=0,assets=[],handStart=0,handEnd=0;
  const changed=new ResizeObserver(()=> {
    if (view && !disposed && (view.offsetWidth!==Math.round(width) || view.offsetHeight!==Math.round(height))) refresh();
  });
  canvas.addEventListener('webglcontextlost',()=>{if(!disposed) onFailure();});
  function render(now) {
    handle=0;
    if(disposed || !view) return;
    const t=duration?Math.max(0,now-start):5000;
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(elapsed,t);
    gl.drawArraysInstanced(gl.TRIANGLES,0,6,count);
    gl.drawArraysInstanced(gl.TRIANGLES,6,mesh.length/7-6,count);
    if (t<duration) handle=requestAnimationFrame(render);
    else duration=0;
  }
  function finish(){
    if (handle) {
      cancelAnimationFrame(handle);duration=0;render(performance.now());
    }
  }
  function readNode(el) {
    const back=el.tagName==='I'||el.dataset.face==='_';
    const group=el.closest('.river,.melds,.backs');
    const seat=group?.classList;
    const dir=seat?.contains('leftSeat')?1:seat?.contains('top')?2:seat?.contains('rightSeat')?3:0;
    // Side melds are horizontal in their corner, unlike rivers. The angle
    // must follow the DOM transform, including a sideways called tile.
    const angle=seat?.contains('melds') && dir!==2 ? 0 : dir;
    const rotation=angle+Number(el.classList.contains('sideways'));
    const face=back?-1:faceIndex.get(el.dataset.face);
    const publicFace=!back && !el.closest('.rack');
    const flags=(el.classList.contains('latest')?1:0)|(el.classList.contains('aka')?4:0)|
      (el.classList.contains('called')?8:0)|(publicFace?32:0);
    return {el,rotation,face,flags,dir};
  }
  function refresh(handOnly=false,anim) {
    if (!view||disposed) return;
    const box=view.getBoundingClientRect();
    if(!box.width||!box.height) return;
    if(handOnly && (box.width!==width||box.height!==height)) handOnly=false;
    const rackLive=!!view.querySelector('.pick:enabled');
    // One uniform updates every visible copy, without re-reading river
    // geometry or uploading their instance buffers when changing selection.
    const ranks=matchingFaces(view.querySelector('.pick.selected .tile')?.dataset.face);
    gl.uniform2i(matching,faceIndex.get(ranks[0])??-2,faceIndex.get(ranks[1])??-2);
    if(!handOnly){
      width=box.width;height=box.height;
      const factor=Math.min(Math.max(devicePixelRatio||1,1.36),2,Math.sqrt(pixelLimit/(width*height)));
      const w=Math.floor(width*factor),h=Math.floor(height*factor);
      if(canvas.width!==w||canvas.height!==h){
        canvas.width=w;canvas.height=h;
        gl.viewport(0,0,w,h);
      }
      gl.uniform2f(extent,width,height);
    }
    const from=handOnly?handStart:0, end=handOnly?handEnd:count;
    const reveal=anim?.flip?view.querySelector('.indicator .tile:last-child'):null;
    if(anim) {start=performance.now();duration=0;}
    for(let i=from;i<end;i++) {
      const {el,rotation,face,flags,dir}=assets[i],rect=el.getBoundingClientRect();
      const pick=el.parentElement,hand=i>=handStart && i<handEnd;
      const selected=hand && pick.classList.contains('selected');
      const dim=hand && rackLive && pick.disabled;
      const pos=i*stride;
      data[pos]=rect.left-box.left+rect.width*.5;
      data[pos+1]=rect.top-box.top+rect.height*.5;
      data[pos+2]=rotation%2?rect.height:rect.width;
      data[pos+3]=rotation%2?rect.width:rect.height;
      data[pos+4]=face;data[pos+5]=rotation*Math.PI/2;
      data[pos+6]=flags|(selected?2:0)|(dim?16:0);
      let dx=0,dy=0,delay=0,ms=0,scale=1;
      if (el===reveal) {
        data[pos+6]+=128;
        ms=365;
      } else if (anim?.toss && flags&1) {
        const distance=Math.min(width*.23,180);
        dx=[0,-1,0,1][dir]*distance;
        dy=[1,0,-1,0][dir]*distance*.74;
        if (anim.origin) {
          dx=anim.origin.x-rect.left-rect.width*.5;
          dy=anim.origin.y-rect.top-rect.height*.5;
          scale=anim.origin.width?Math.min(2.6,anim.origin.width/data[pos+2]):.84;
        }
        if (rotation!==dir) data[pos+6]|=256;
        ms=316;
      } else if (hand && anim?.deal) {
        dy=rect.height*.76;delay=(i-handStart)*19;ms=215;
      } else if(hand && anim?.incoming && pick.classList.contains('drawn')) {
        dx=rect.width*.84;dy=-rect.height*.44;ms=215;
      }
      data[pos+7]=scale;data[pos+8]=dx;data[pos+9]=dy;data[pos+10]=delay;data[pos+11]=ms;
      duration=Math.max(duration,delay+ms);
    }
    gl.bufferSubData(gl.ARRAY_BUFFER,from*stride*4,data,from*stride,(end-from)*stride);
    if(handle) cancelAnimationFrame(handle);
    render(performance.now());
  }
  function mount(next,anim) {
    changed.disconnect();
    if(handle) cancelAnimationFrame(handle);
    duration=0;handle=0;
    view=next;
    assets=[];
    if(view.querySelector('.settle')){
      canvas.remove();
      view.classList.remove('painted');
      view=null;
      return;
    }
    view.append(canvas);
    view.classList.add('painted');
    // Painter's order keeps the airborne tile above the hand without a
    // depth attachment or an extra draw. Hand-only uploads skip that tile.
    let airborne;
    for(const el of view.querySelectorAll('.river .tile,.indicator .tile,.melds .tile,.backs i')){
      const item=readNode(el);
      if (anim?.toss && (item.flags&1)) airborne=item;
      else assets.push(item);
    }
    handStart=assets.length;
    for(const el of view.querySelectorAll('.rack .tile')) assets.push(readNode(el));
    handEnd=assets.length;
    if(airborne) assets.push(airborne);
    count=assets.length;
    if (count>capacity || assets.some(a=>a.face===undefined)) {onFailure();return;}
    changed.observe(view);
    refresh(false,anim);
  }
  function dispose() {
    disposed=true;
    changed.disconnect();
    if(handle) cancelAnimationFrame(handle);
    canvas.remove();
    view?.classList.remove('painted');
    assets=[];view=null;
    if(!gl.isContextLost()) {
      gl.deleteBuffer(geometry);gl.deleteBuffer(instances);gl.deleteTexture(texture);gl.deleteProgram(prog);
      loss?.loseContext();
    }
  }
  return {mount,refresh,finish,dispose};
}
