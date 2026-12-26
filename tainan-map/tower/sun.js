// Coordinates in metres: x east, y up, z south. The same envelope is used
// for modelling, obstruction tests, picking and the floor-level camera.
export const rise=3.3, halfX=11.5, halfZ=8.5;
export const rad=Math.PI/180;
export const minutes=s=>Number(s.slice(0,2))*60+Number(s.slice(3));
export const clock=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
export function vector({azimuth:a,elevation:e}) {
  const h=Math.cos(e*rad);
  return [h*Math.sin(a*rad),Math.sin(e*rad),-h*Math.cos(a*rad)];
}
// Find local date of maximum/minimum solar declination in the given year.
// Recover declination from the local up/north components of MapSun's vector.
export function seasons({lat,lng},today=MapSun.today()) {
  const result=[today];
  for(const month of ['06','12']){
    let best=-Infinity,date;
    for(let d=19;d<=23;d++){
      const iso=today.slice(0,4)+'-'+month+'-'+d;
      for(let hour=0;hour<24;hour++){
        const [,u,z]=vector(MapSun.position(lat,lng,iso,clock(hour*60+30)));
        const value=(u*Math.sin(lat*rad)-z*Math.cos(lat*rad))*(month==='06'?1:-1);
        if(value>best){best=value;date=iso}
      }
    }
    result.push(date);
  }
  return result;
}
export function contains(p,x,z) {
  let inside=false;
  for(let i=0,j=p.length-2;i<p.length;j=i,i+=2){
    if((p[i+1]>z)!==(p[j+1]>z) && x<(p[j]-p[i])*(z-p[i+1])/(p[j+1]-p[i+1])+p[i]) inside=!inside;
  }
  return inside;
}
export function blocks(around) {
  return (around?.buildings||[]).filter(([,p])=>{
    for(const x of [-halfX,0,halfX]) for(const z of [-halfZ,0,halfZ]) if(contains(p,x,z))return false;
    for(let i=0;i<p.length;i+=2) if(Math.abs(p[i])<halfX&&Math.abs(p[i+1])<halfZ)return false;
    return true;
  });
}
// Cache the height needed to clear all intervening walls for each sun ray.
// One ray per five-minute sample, shared by all floors. West-facing plane.
export function exposure(b,buildings,date){
  const {lat,lng}=b;
  const day=MapSun.day(lat,lng,date),samples=[];
  const walls=[];
  for(const [h,p] of buildings){
    for(let i=0,j=p.length-2;i<p.length;j=i,i+=2){
      if(Math.min(p[j],p[i])>=-halfX)continue;
      walls.push([p[j]+halfX,p[j+1],p[i]-p[j],p[i+1]-p[j+1],h]);
    }
  }
  const end=minutes(day.sunset);
  for(let t=minutes(day.sunrise);t<end;t+=5){
    const dt=Math.min(end-t,5);
    const [x,y,z]=vector(MapSun.position(lat,lng,date,clock(t+Math.floor(dt/2))));
    if(x>=0||y<=0)continue;
    let minHeight=0;
    for(const [ox,oz,dx,dz,h] of walls){
      if(h<=minHeight)continue;
      const det=x*dz-z*dx;
      if(Math.abs(det)<1e-8)continue;
      const u=(ox*z-oz*x)/det;
      if(u<0||u>1)continue;
      const distance=(ox*dz-oz*dx)/det;
      if(distance>0)minHeight=Math.max(minHeight,h-distance*y);
    }
    samples.push([minHeight,dt,t]);
  }
  return level=>{
    if(level<=0)return null;
    const lit=samples.filter(([h])=>h<(level-.5)*rise);
    const sum=arr=>arr.reduce((n,s)=>n+s[1],0);
    return {hours:(sum(lit)/60).toFixed(1),afternoon:sum(lit.filter(s=>s[2]>=720)),day};
  };
}
