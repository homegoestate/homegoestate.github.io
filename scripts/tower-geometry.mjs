// Independent rectangle/footprint test: vertices, segment crossings, winding number.
import {gunzipSync} from 'node:zlib';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {blocks} from '../tainan-map/tower/sun.js';
const root=new URL('../tainan-map/tower/',import.meta.url);
const read=f=>readFileSync(new URL(f,root));
const rect=[[-12.5,-9.5],[12.5,-9.5],[12.5,9.5],[-12.5,9.5]];
function cross(a,b,c){return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])}
function intersects(p){
  let angle=0;
  for(let i=0,j=p.length-2;i<p.length;j=i,i+=2){
    const a=[p[i],p[i+1]],b=[p[j],p[j+1]];
    if(Math.abs(a[0])<=12.5&&Math.abs(a[1])<=9.5)return true;
    angle+=Math.atan2(a[0]*b[1]-a[1]*b[0],a[0]*b[0]+a[1]*b[1]);
    for(let k=0;k<4;k++){
      const c=rect[k],d=rect[(k+1)%4];
      if(cross(a,b,c)*cross(a,b,d)<=0&&cross(c,d,a)*cross(c,d,b)<=0&&
        [0,1].every(n=>Math.max(a[n],b[n])>=Math.min(c[n],d[n])&&Math.max(c[n],d[n])>=Math.min(a[n],b[n])))return true;
    }
  }
  return Math.abs(angle)>Math.PI;
}
assert(intersects([-40,1,40,5,40,6,-40,2]));
assert(intersects([-40,-40,-40,40,40,40,40,-40]));
assert(intersects([0,0,1,0,1,1]));
assert(!intersects([20,0,20,20,30,0]));
const pages=JSON.parse(read('published.json'));
const s={pages:pages.length,buildings:0,overlap:0,discardedAtRuntime:0,badDistances:0,facilities:0,stationPages:0,noBuildingOutlines:[],dates:{}};
assert.equal(pages.length,76);
for(const {id} of pages){
  const city=JSON.parse(gunzipSync(read('around/'+id+'.json.gz')));
  s.dates[city.asOf]=(s.dates[city.asOf]||0)+1;
  assert(city.roads.length+city.buildings.length>0);
  if(!city.buildings.length)s.noBuildingOutlines.push(id);
  s.buildings+=city.buildings.length;s.discardedAtRuntime+=city.buildings.length-blocks(city).length;
  for(const [,p] of city.buildings)if(intersects(p))s.overlap++;
  if(city.places.some(p=>p.type==='車站'))s.stationPages++;
  for(const p of city.places){s.facilities++;if(Math.round(Math.sqrt(p.x**2+p.z**2))!==p.distance||p.distance>650)s.badDistances++}
}
console.log(JSON.stringify(s));assert.equal(s.overlap+s.badDistances+s.discardedAtRuntime,0);
