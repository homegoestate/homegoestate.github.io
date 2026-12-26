import {city,towerMesh} from './model.js';
import {rise,halfX,halfZ,rad,vector} from './sun.js';
const vtx=`#version 300 es
layout(location=0) in vec3 point;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 pigment;
layout(location=3) in vec2 tag;
uniform vec3 eye,right,up,ahead,light,lx,ly;
uniform vec2 proj;
uniform bool depthPass;
out vec3 color,n,p,shadow;
out vec2 code;
void main(){
  vec3 d=point-eye;
  float w=dot(d,ahead);
  vec3 q=vec3(dot(lx,point)/180.,dot(ly,point)/180.,-dot(light,point)/600.);
  gl_Position=depthPass ? vec4(q,1.) : vec4(dot(d,right)*proj.x,dot(d,up)*proj.y,1.0004*w-.60012,w);
  shadow=q*.5+.5; color=pigment; n=normal; p=point; code=tag;
}`;
const frag=`#version 300 es
precision highp float;
uniform highp sampler2DShadow shade;
uniform vec3 eye,light,fog;
uniform float day,warm,chosen;
in vec3 color,n,p,shadow;
in vec2 code;
out vec4 outColor;
float hash(vec2 v){return fract(52.982*fract(dot(v,vec2(.06711056,.00583715))));}
void main(){
  vec3 c=color;
  float d=length(eye-p);
  float lightness=max(0.,dot(n,light));
  float occ=1.;
  if(light.y>.006 && lightness>0. && all(lessThan(abs(shadow.xy-.5),vec2(.499)))){
    vec3 s=shadow-vec3(0.,0.,.00018+.00052*(1.-lightness));
    occ=.25*(textureOffset(shade,s,ivec2(-1,0))+textureOffset(shade,s,ivec2(1,0))+textureOffset(shade,s,ivec2(0,1))+textureOffset(shade,s,ivec2(0,-1)));
  }
  float bounce=.5+.5*n.y;
  vec3 ambient=mix(vec3(.14,.23,.36),vec3(.61,.71,.81),day)*(.78+.23*bounce);
  vec3 sun=mix(vec3(.59,.51,.40),vec3(.82,.34,.11),warm);
  vec3 lit=ambient+sun*lightness*occ*smoothstep(-.01,.13,light.y);
  bool glass=code.x==1.||code.x==3.;
  if(glass&&n.y==0.){
    vec2 uv=vec2(dot(p.xz,vec2(-n.z,n.x)),p.y);
    vec2 cell=uv/vec2(code.x==1.?1.52:3.75,3.3);
    vec2 f=fract(cell);
    float r=hash(floor(cell)+floor(p.xz*.01));
    if(code.x==1.){
      c+=vec3(.10,.16,.17)*(.4+r*.5+f.y*.32);
      if(f.x<.065||f.y>.94)c*=.42;
      if(f.y>.84)c*=.72;
    }
    bool windowArea=code.x==1.?f.x>.065&&f.y<.88:f.x>.18&&f.x<.72&&f.y>.32&&f.y<.78;
    if(windowArea){
      if(code.x==3.)c*=1.-(.22+r*.06)*(1.-smoothstep(100.,400.,d));
      if(r>.57)c=mix(c,vec3(1.,.78,.42)/max(lit,vec3(.04)),(1.-day)*(.46+.51*r));
    }
  }
  if(code.x==4.){
    vec2 grid=abs(fract(p.xz*.1)-.5)/max(fwidth(p.xz*.1),vec2(.0001));
    c*=.95+.05*min(min(grid.x,grid.y),1.);
    c*=1.-.24*exp(-length(max(abs(p.xz)-vec2(11.5,8.5),vec2(0.)))*.27);
  }
  if(code.x==5.)c+=.028*sin(p.z*3.+sin(p.x*.4));
  vec3 result=c*lit;
  if(code.x==2.)result=c*(.5+.44*day+.19*lightness*occ)+vec3(.03,.04,.04);
  if(code.x==3.)result*=.8+.2*smoothstep(0.,5.,p.y);
  if(code.y==chosen&&chosen>0.){
    if(code.x==6.)result=vec3(1.,.85,.38);
    else result+=vec3(.12,.09,.02);
  }
  if(code.y==0.)result=mix(result,fog,mix(smoothstep(75.,660.,d)*.96,smoothstep(145.,765.,d)*.84,day));
  outColor=vec4(result,1.);
}`;
const skyV=`#version 300 es
out vec2 pos;
void main(){pos=vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.;gl_Position=vec4(pos,.99999,1.);}`;
const skyF=`#version 300 es
precision highp float;
in vec2 pos;
uniform vec3 light,fog,right,up,ahead;
uniform vec2 proj;
uniform float day,warm;
out vec4 outColor;
void main(){
  vec3 ray=normalize(ahead+right*pos.x/proj.x+up*pos.y/proj.y);
  vec3 top=mix(vec3(.028,.068,.16),vec3(.21,.58,.91),day);
  vec3 color=mix(fog,top,smoothstep(-.05,.54,ray.y));
  float disc=max(0.,dot(ray,light));
  color+=vec3(1.,.74,.4)*(pow(disc,18.)*.38+pow(disc,900.)*.38+smoothstep(.99982,.99991,disc))*(day+warm);
  outColor=vec4(color,1.);
}`;
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
const unit=a=>a.map(x=>x/Math.hypot(...a));
const vertical=[0,1,0];
// Prefer an unobstructed oblique angle. Project nearby footprints across
// the viewing corridor and estimate how much of the facade they would hide.
function initialYaw(buildings,H){
  const distance=Math.max(H*1.69+13,49)*Math.cos(.34);
  const eyeY=H*.48+2+distance*Math.tan(.34);
  let best=Infinity,yaw=-.59;
  for(const a of [-.59,.59,-2.55,2.55,-1.02,1.02,-2.12,2.12,-.32,.32,2.82,-2.82]){
    const sin=Math.sin(a),cos=Math.cos(a);
    let score=0;
    for(const [h,p] of buildings){
      let left=Infinity,right=-Infinity,near=Infinity,far=-Infinity;
      for(let i=0;i<p.length;i+=2){
        const u=p[i]*cos+p[i+1]*sin,v=p[i+1]*cos-p[i]*sin;
        left=Math.min(left,u);right=Math.max(right,u);near=Math.min(near,v);far=Math.max(far,v);
      }
      if(far<4||near>distance||left>16||right< -16)continue;
      const t=Math.max(0,near)/distance;
      score+=Math.max(0,Math.min(1,(h-t*eyeY)/((1-t)*H)))*(Math.min(right,16)-Math.max(left,-16));
    }
    if(score<best){best=score;yaw=a}
    if(!score)break;
  }
  return yaw;
}
export function createView(canvas,b,around,buildings,scale,onPick,onCamera,onLoss){
  const g=canvas.getContext('webgl2',{alpha:false,antialias:true,preserveDrawingBuffer:false});
  if(!g)throw Error('WebGL2');
  const release=[],events=new AbortController(),motion=matchMedia('(prefers-reduced-motion: reduce)');
  function program(v,f){
    const pr=g.createProgram();
    for(const [type,source] of [[g.VERTEX_SHADER,v],[g.FRAGMENT_SHADER,f]]){
      const shader=g.createShader(type);g.shaderSource(shader,source);g.compileShader(shader);
      if(!g.getShaderParameter(shader,g.COMPILE_STATUS))throw Error(g.getShaderInfoLog(shader));
      g.attachShader(pr,shader);g.deleteShader(shader);
    }
    g.linkProgram(pr);
    if(!g.getProgramParameter(pr,g.LINK_STATUS))throw Error(g.getProgramInfoLog(pr));
    release.push(()=>g.deleteProgram(pr));
    const loc={};
    return params=>{
      g.useProgram(pr);
      for(const [key,v] of Object.entries(params)){
        if(!(key in loc))loc[key]=g.getUniformLocation(pr,key);
        if(loc[key]==null)continue;
        if(typeof v==='boolean')g.uniform1i(loc[key],+v);
        else if(typeof v==='number')g.uniform1f(loc[key],v);
        else if(v.length===2)g.uniform2fv(loc[key],v);
        else g.uniform3fv(loc[key],v);
      }
    };
  }
  const body=program(vtx,frag),sky=program(skyV,skyF),depth=program(vtx,'#version 300 es\nprecision highp float;\nvoid main(){}');
  function buffer(data){
    const vao=g.createVertexArray(),buf=g.createBuffer();
    g.bindVertexArray(vao);g.bindBuffer(g.ARRAY_BUFFER,buf);g.bufferData(g.ARRAY_BUFFER,data,g.STATIC_DRAW);
    for(let i=0;i<4;i++){g.enableVertexAttribArray(i);g.vertexAttribPointer(i,i===3?2:3,g.FLOAT,false,44,i*12)}
    const count=data.length/11;
    release.push(()=>{g.deleteBuffer(buf);g.deleteVertexArray(vao)});
    return ()=>{g.bindVertexArray(vao);g.drawArrays(g.TRIANGLES,0,count)};
  }
  const drawCity=buffer(city(around,buildings)),drawMain=buffer(towerMesh(b.height,scale));
  const size=1536,fb=g.createFramebuffer(),tex=g.createTexture();
  g.bindTexture(g.TEXTURE_2D,tex);g.texStorage2D(g.TEXTURE_2D,1,g.DEPTH_COMPONENT24,size,size);
  for(const [key,val] of [[g.TEXTURE_MIN_FILTER,g.LINEAR],[g.TEXTURE_MAG_FILTER,g.LINEAR],[g.TEXTURE_WRAP_S,g.CLAMP_TO_EDGE],[g.TEXTURE_WRAP_T,g.CLAMP_TO_EDGE],[g.TEXTURE_COMPARE_MODE,g.COMPARE_REF_TO_TEXTURE]])g.texParameteri(g.TEXTURE_2D,key,val);
  g.bindFramebuffer(g.FRAMEBUFFER,fb);
  g.framebufferTexture2D(g.FRAMEBUFFER,g.DEPTH_ATTACHMENT,g.TEXTURE_2D,tex,0);
  g.drawBuffers([g.NONE]);g.readBuffer(g.NONE);
  if(g.checkFramebufferStatus(g.FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE)throw Error('depth');
  g.bindFramebuffer(g.FRAMEBUFFER,null);
  const H=b.height*rise, focus=[0,H*.48+2,0];
  const startYaw=initialYaw(buildings,H);
  let yaw=startYaw,pitch=.34,zoom=1,level=1,point=null,inside=false,spin=!motion.matches,drag=false,dirty=true;
  let light=[.45,.86,.24],eye,right,up,ahead,proj,frame=0,last=0,active=true,dead=false;
  function camera(){
    const aspect=canvas.width/canvas.height;
    const f=inside?1.44:2.48;
    proj=[f/aspect,f];
    const tilt=inside?-.115:-pitch;
    ahead=[Math.sin(yaw)*Math.cos(tilt),Math.sin(tilt),-Math.cos(yaw)*Math.cos(tilt)];
    right=unit(cross(ahead,vertical));up=cross(right,ahead);
    const dist=point?112:Math.max(H*1.69+13,49,48/aspect);
    const center=point?[point.x,2,point.z]:focus;
    eye=inside?[0,(level-.5)*rise,0]:center.map((v,i)=>v-ahead[i]*dist/zoom);
    const delta=[-eye[0],(level-.5)*rise-eye[1],-eye[2]];
    const marker=inside||point?50:(1-dot(delta,up)*proj[1]/dot(delta,ahead))*50;
    onCamera({bearing:Math.round((yaw/rad%360+360)%360)%360,marker,inside,point,spin});
  }
  function draw(){
    if(dead||g.isContextLost())return;
    camera();
    const day=clamp((light[1]+.105)/.24,0,1),warm=clamp(1-Math.abs(light[1]-.08)*3.3,0,1);
    const fog=mix(mix([.07,.15,.25],[.78,.90,.97],day),[1,.66,.41],warm*.72);
    const lx=unit(cross(light,vertical)),ly=cross(lx,light);
    const params={eye,up,right,ahead,proj,light,lx,ly,day,warm,fog,chosen:level,depthPass:false};
    if(dirty){
      g.bindFramebuffer(g.FRAMEBUFFER,fb);g.viewport(0,0,size,size);
      g.enable(g.DEPTH_TEST);g.clear(g.DEPTH_BUFFER_BIT);
      depth({...params,depthPass:true});drawCity();drawMain();
      g.bindFramebuffer(g.FRAMEBUFFER,null);dirty=false;
    }
    g.viewport(0,0,canvas.width,canvas.height);
    g.clear(g.DEPTH_BUFFER_BIT);
    g.disable(g.DEPTH_TEST);sky(params);g.bindVertexArray(null);g.drawArrays(g.TRIANGLES,0,3);
    g.enable(g.DEPTH_TEST);body(params);drawCity();
    // Keep every floor selectable through foreground blocks in orbit mode.
    // Street visits and floor views retain normal depth and all obstructions.
    if(!inside){if(!point)g.clear(g.DEPTH_BUFFER_BIT);drawMain()}
    frames++;
  }
  let frames=0;
  function update(now){
    frame=0;
    if(spin&&last)yaw+=Math.min(50,now-last)*.000058;
    last=now;draw();
    if(spin)request();
  }
  function request(){if(!frame&&active&&!dead)frame=requestAnimationFrame(update)}
  function stop(){spin=false;request()}
  function resize(){
    const r=canvas.getBoundingClientRect(),d=Math.min(2,devicePixelRatio,1660/r.width,1380/r.height);
    if(!r.width||!r.height)return;
    canvas.width=Math.round(r.width*d);canvas.height=Math.round(r.height*d);request();
  }
  function pick(e){
    const r=canvas.getBoundingClientRect(),x=((e.clientX-r.left)/r.width*2-1)/proj[0],y=(1-(e.clientY-r.top)/r.height*2)/proj[1];
    const v=ahead.map((a,i)=>a+right[i]*x+up[i]*y);
    let near=0,far=Infinity;
    for(const [i,lo,hi] of [[0,-halfX,halfX],[1,0,H],[2,-halfZ,halfZ]]){
      const a=(lo-eye[i])/v[i],b=(hi-eye[i])/v[i];near=Math.max(near,Math.min(a,b));far=Math.min(far,Math.max(a,b));
    }
    if(near<=far)onPick(clamp(1+Math.floor((eye[1]+v[1]*near)/rise),1,b.height));
  }
  const pointers=new Map();
  const listen=(target,type,fn)=>target.addEventListener(type,fn,{signal:events.signal});
  listen(canvas,'pointerdown',e=>{
    stop();canvas.setPointerCapture(e.pointerId);pointers.set(e.pointerId,e);drag=pointers.size>1;
  });
  const span=()=>{const [a,b]=pointers.values();return Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)};
  listen(canvas,'pointermove',e=>{
    const prev=pointers.get(e.pointerId);if(!prev)return;
    const dx=e.clientX-prev.clientX,dy=e.clientY-prev.clientY;
    if(!drag&&Math.hypot(dx,dy)<4)return;
    drag=true;
    const before=pointers.size>1?span():0;
    pointers.set(e.pointerId,e);
    if(before)zoom=clamp(zoom*span()/before,.42,2.25);
    else{yaw-=dx*.008;pitch=clamp(pitch+dy*.005,.05,1.22)}
    request();
  });
  listen(canvas,'pointerup',e=>{if(!drag&&!inside&&!point&&pointers.has(e.pointerId))pick(e);pointers.delete(e.pointerId)});
  for(const kind of ['pointercancel','lostpointercapture'])listen(canvas,kind,e=>pointers.delete(e.pointerId));
  listen(canvas,'webglcontextlost',()=>{destroy();onLoss()});
  listen(motion,'change',()=>{if(motion.matches)stop()});
  const resizeWatch=new ResizeObserver(resize),visibility=new IntersectionObserver(([entry])=>{active=entry.isIntersecting;if(active)request()});
  resizeWatch.observe(canvas);visibility.observe(canvas);resize();
  function destroy(){
    if(dead)return;dead=true;cancelAnimationFrame(frame);resizeWatch.disconnect();visibility.disconnect();events.abort();
    for(const fn of release)fn();
    g.deleteTexture(tex);g.deleteFramebuffer(fb);
  }
  return {stop,destroy,draw,get frames(){return frames},
    sun(pos){light=vector(pos);dirty=true;request()},
    orbit(){spin=!spin;last=0;request()},
    select(n){level=n;if(n<0)inside=false;request()},
    look(){stop();point=null;inside=true;yaw=-Math.PI/2},
    visit(p){stop();point=p;inside=false;pitch=.68;zoom=1},
    reset(){stop();inside=false;point=null;yaw=startYaw;pitch=.34;zoom=1},
    turn(d){stop();yaw+=d*rad},
    zoom(d){stop();zoom=clamp(zoom*d,.42,2.25)},
    snapshot(w,h){
      const [ow,oh]=[canvas.width,canvas.height];
      const out=document.createElement('canvas');out.width=w;out.height=h;
      try{canvas.width=w;canvas.height=h;draw();out.getContext('2d').drawImage(canvas,0,0)}
      finally{canvas.width=ow;canvas.height=oh;draw()}
      return out;
    }
  };
}
