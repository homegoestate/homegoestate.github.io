import earcut from './earcut.js';
import {rise,contains,halfX,halfZ} from './sun.js';

// One interleaved mesh for the district, another for the focus building.
// Surface codes: 1 glass, 2 balcony, 3 city wall, 4 pavement, 5 water, 6 trim.
const rgb=hex=>[hex>>16,(hex>>8)&255,hex&255].map(n=>n/255);
export const ramp=[0x19778a,0x34bda9,0xead781,0xe79550,0xcd5341],blank=0xb8c5ca;
export const hex=color=>'#'+color.toString(16).padStart(6,'0');
export function colors(b){
  const latest=new Map();
  for(const r of b.rows)if(r.unit&&r.level>0&&!latest.has(r.level))latest.set(r.level,r.unit);
  const min=Math.min(...latest.values()),max=Math.max(...latest.values());
  const color=n=>!latest.has(n)?blank:ramp[max===min?1:Math.round((latest.get(n)-min)/(max-min)*4)];
  return {min,max,color,latest};
}
class Mesh {
  data=new Float32Array(32768);
  end=0;
  style(c,k=0,f=0){this.c=rgb(c);this.kind=k;this.floor=f}
  vertex(p,n){
    if(this.end+11>this.data.length){
      const tmp=new Float32Array(this.data.length*2); tmp.set(this.data);this.data=tmp;
    }
    const a=this.data,i=this.end;
    a[i]=p[0];a[i+1]=p[1];a[i+2]=p[2];a[i+3]=n[0];a[i+4]=n[1];a[i+5]=n[2];
    a[i+6]=this.c[0];a[i+7]=this.c[1];a[i+8]=this.c[2];a[i+9]=this.kind;a[i+10]=this.floor;this.end+=11;
  }
  face(a,b,c,d,n){
    this.vertex(a,n);this.vertex(b,n);this.vertex(c,n);
    this.vertex(a,n);this.vertex(c,n);this.vertex(d,n);
  }
  box(x,y,z,w,h,d,c,k=0,f=0,bottom=false){
    this.style(c,k,f);
    const l=x-w/2,r=x+w/2,s=z-d/2,t=z+d/2,u=y+h;
    const a=[l,y,s],b=[r,y,s],e=[r,y,t],g=[l,y,t],A=[l,u,s],B=[r,u,s],E=[r,u,t],G=[l,u,t];
    this.face(A,B,E,G,[0,1,0]);
    this.face(a,A,B,b,[0,0,-1]);this.face(b,B,E,e,[1,0,0]);this.face(e,E,G,g,[0,0,1]);this.face(g,G,A,a,[-1,0,0]);
    if(bottom)this.face(a,b,e,g,[0,-1,0]);
  }
  polygon(p,h,c,k=0) {
    this.style(c,k);
    for(const i of earcut(p)) this.vertex([p[i*2],h,p[i*2+1]],[0,1,0]);
  }
  strip(x,z,X,Z,w,h,c,k=0){
    const l=Math.hypot(X-x,Z-z);if(l<.01)return;
    const dx=(Z-z)*w/(l*2),dz=(x-X)*w/(l*2);
    this.style(c,k);this.face([x+dx,h,z+dz],[x-dx,h,z-dz],[X-dx,h,Z-dz],[X+dx,h,Z+dz],[0,1,0]);
  }
  finish(){return this.data.subarray(0,this.end)}
}
export function city(around,buildings) {
  const m=new Mesh();
  m.style(around?0xc7cfbb:0xd0e0d7,4);m.face([-1700,0,-1700],[1700,0,-1700],[1700,0,1700],[-1700,0,1700],[0,1,0]);
  if(!around)return m.finish();
  for(const p of around.water)m.polygon(p,.06,0x408ee0,5);
  for(const p of around.channels||[])for(let j=2;j<p.length;j+=2)
    m.strip(p[j-2],p[j-1],p[j],p[j+1],1.5,.065,0x408ee0,5);
  for(const p of around.parks){
    m.polygon(p,.08,0x76c258);
    // Decorative canopies confined to mapped green space.
    let seed=13;
    const rnd=()=>((seed=seed*16807%2147483647)/2147483647);
    const xs=p.filter((_,i)=>i%2===0),zs=p.filter((_,i)=>i%2);
    const l=Math.min(...xs),s=Math.min(...zs),w=Math.max(...xs)-l,d=Math.max(...zs)-s;
    for(let i=0;i<Math.min(65,w*d/170);i++){
      const x=l+w*rnd(),z=s+d*rnd(),h=2+rnd()*2.5;
      if(!contains(p,x,z))continue;
      m.box(x,0,z,.45,h,.45,0x827761);
      m.box(x,h*.4,z,h,h*.9,h,0x38865b);
      m.box(x,h,z,h*.7,h*.5,h*.7,0x52a559);
    }
  }
  for(const [w,p] of around.roads)for(let j=2;j<p.length;j+=2){
    const x=p[j-2],z=p[j-1],X=p[j],Z=p[j+1];
    m.strip(x,z,X,Z,w+1.7,.11,0xf0ede1);
    m.strip(x,z,X,Z,w,.14,w>=7?0x788799:0x97a2ac);
    if(w>=7){
      const d=Math.hypot(X-x,Z-z);
      for(let a=1;a<d-1;a+=6){
        const b=Math.min(a+3,d);
        m.strip(x+(X-x)*a/d,z+(Z-z)*a/d,x+(X-x)*b/d,z+(Z-z)*b/d,.22,.164,0xfff3cb);
      }
    }
  }
  let idx=0;
  for(const [h,p] of buildings){
    const c=[0xe5e5dc,0xe1e5e5,0xeae5d9,0xcdd9da,0xf3eadc][idx++%5];
    m.polygon(p,h,0xf2eee3);
    let area=0;
    for(let i=0,j=p.length-2;i<p.length;j=i,i+=2)area+=p[j]*p[i+1]-p[i]*p[j+1];
    m.style(c,3);
    for(let i=0,j=p.length-2;i<p.length;j=i,i+=2){
      const x=p[j],z=p[j+1],X=p[i],Z=p[i+1],l=Math.hypot(X-x,Z-z)*Math.sign(area);
      if(!l)continue;
      m.face([x,0,z],[X,0,Z],[X,h,Z],[x,h,z],[(Z-z)/l,0,(x-X)/l]);
    }
  }
  return m.finish();
}
export function towerMesh(height,scale) {
  const m=new Mesh(),H=height*rise;
  const stone=0xfff8e8,frame=0x31515c,glass=0x26556a;
  m.box(0,.18,0,25,.15,19,0xc4c9bd);
  m.box(0,.33,0,24,.24,18,0xf3e8d0);
  // Recessed glazing, wide wrap-around sunshades and split loggias.
  for(let i=1;i<=height;i++){
    const y=(i-1)*rise,c=scale.color(i);
    m.box(0,y+.22,0,20.25,rise-.22,14.55,glass,1,i);
    m.box(0,y,0,23,.29,17,stone,6,i,true);
    m.box(0,y+.29,0,22.95,.19,16.96,frame,0,i);
    for(const a of [-1,1]){
      for(const side of [-1,1]){
        m.box(a*6.35,y+.47,side*8.32,10.05,1.12,.32,c,2,i,true);
        m.box(a*6.35,y+1.59,side*8.32,10.12,.095,.34,stone,6,i,true);
        m.box(a*11.3,y+.47,side*4.7,.33,1.12,7.3,c,2,i,true);
        m.box(a*11.3,y+1.59,side*4.7,.34,.095,7.36,stone,6,i,true);
      }
      m.box(a*11.36,y+.48,0,.18,2.78,2.18,frame);
      m.box(0,y+.42,a*8.13,2.55,2.88,.6,c,2,i);
    }
  }
  for(const a of [-1,1]){
    for(const x of [-10.1,-5.5,-1.38,1.38,5.5,10.1])m.box(x,0,a*7.7,.35,H+.4,1.2,stone);
    for(const z of [-7,-1.16,1.16,7])m.box(a*10.8,0,z,1.3,H+.4,.35,stone);
    for(const x of [-1.44,1.44])m.box(x,0,a*8.47,.29,H+1.5,.25,stone);
  }
  m.box(0,H,0,23.3,.42,17.35,stone,0,0,true);
  m.box(0,H+.42,0,22.9,.45,16.9,frame);
  m.box(0,H+.87,0,22.7,.23,16.7,stone);m.box(0,H+1.1,0,21.9,.13,15.9,0xb0bdb6);
  m.box(-1,H+1.23,-1,10,2.7,7,0xe8e1cf);m.box(-1,H+3.93,-1,10.6,.28,7.7,stone);
  for(let i=0;i<3;i++)m.box(6,H+1.23,-4+i*2.6,2.2,1.45,2,0x7f9798);
  return m.finish();
}
