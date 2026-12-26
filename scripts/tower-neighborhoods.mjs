// One-time import: supply the prepared extract directory explicitly. Subsequent
// rebuilds read the website's local archives only. No network requests.
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {gzipSync,gunzipSync} from 'node:zlib';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import api from './tower-around.cjs';
const input=fileURLToPath(new URL('tower-input/',import.meta.url));
const root=fileURLToPath(new URL('../tainan-map/tower/',import.meta.url));
const json=f=>JSON.parse(readFileSync(f));
const local=name=>json(resolve(root,name+'.json'));
const allowed=new Set('building height building:levels highway width width:carriageway lanes leisure landuse natural water waterway railway public_transport station amenity healthcare shop'.split(' '));
const names=new Set('name:zh name official_name brand:zh brand short_name short_name:zh'.split(' '));
const gzip=object=>gzipSync(JSON.stringify(object),{level:9});
const read=f=>JSON.parse(gunzipSync(readFileSync(f)));
const args=process.argv.slice(2),verify=args.includes('--check'),importDir=args[0]==='--import'?args[1]:null;
if(args.length&&!verify&&!importDir)throw Error('use --check or --import DIRECTORY');
const info={pages:0,inputs:0,bytes:0,max:0,removed:0,degenerate:0,buildings:0,roads:0,parks:0,water:0,channels:0,places:0,stations:0,pagesWithStation:0,withoutBuildings:[],dates:new Set()};
const stat={};
// Coordinates here are exactly the first converter's local metre grid, before
// simplification. Delta coding is reversible. Only mapped facility names survive.
function pack(c,source){
  const project=api.projector(c),elements=[];
  const line=geometry=>{
    let x=0,z=0;
    return geometry.flatMap(p=>{const [a,b]=project(p),v=[a-x,b-z];x=a;z=b;return v});
  };
  for(const e of source.elements){
    const tags=Object.fromEntries(Object.entries(e.tags||{}).filter(([k])=>allowed.has(k)));
    const type=api.placeType(tags);
    if(type)for(const [k,v] of Object.entries(e.tags))if(names.has(k)){
      assert(!/@|https?:|09\d{2}[ -]?\d{3}[ -]?\d{3}/.test(v),'review facility label');
      tags[k]=v;
    }
    if(!Object.keys(tags).length)continue;
    if(e.type==='node')elements.push([0,tags,project(e)]);
    if(e.type==='way'&&e.geometry?.length){
      const a=e.geometry[0],b=e.geometry.at(-1);
      elements.push([1,tags,line(e.geometry),a.lat===b.lat&&a.lon===b.lon?1:0]);
    }
    if(e.type==='relation')elements.push([2,tags,e.members.filter(m=>m.type==='way'&&m.geometry).map(m=>[m.role,line(m.geometry)])]);
  }
  return {origin:[c.lat,c.lon],osm3s:{timestamp_osm_base:source.osm3s.timestamp_osm_base,copyright:'© OpenStreetMap contributors, ODbL 1.0'},elements};
}
function unpack(c,archive){
  assert.deepEqual(archive.origin,[c.lat,c.lon],'Map centre changed. Refresh the corresponding OSM input.');
  function line(values){
    let x=0,z=0;const path=[];
    for(let i=0;i<values.length;i+=2)path.push({x:x+=values[i],z:z+=values[i+1]});
    return path;
  }
  const elements=archive.elements.map(([kind,tags,g,closed])=>{
    if(kind===0)return {type:'node',tags,x:g[0],z:g[1]};
    if(kind===1)return {type:'way',tags,geometry:line(g),closed:!!closed};
    return {type:'relation',tags,members:g.map(([role,path])=>({type:'way',role,geometry:line(path)}))};
  });
  return api.convert(c,{osm3s:archive.osm3s,elements},1,p=>[p.x,p.z]);
}
// The plinth is 25 x 19 m, larger than the tower itself. Clip every
// segment against that rectangle, then test for full enclosure.
function touches(p){
  let inside=false;
  for(let i=0,j=p.length-2;i<p.length;j=i,i+=2){
    const x=p[j],z=p[j+1],a=p[i],b=p[i+1];
    if((z>0)!==(b>0)&&x-z*(a-x)/(b-z)>0)inside=!inside;
    let lo=0,hi=1;
    for(const [v,d,h] of [[x,a-x,12.5],[z,b-z,9.5]]){
      if(!d){if(Math.abs(v)>h)hi=-1;continue}
      const t=(-h-v)/d,u=(h-v)/d;
      lo=Math.max(lo,Math.min(t,u));hi=Math.min(hi,Math.max(t,u));
    }
    if(lo<=hi)return true;
  }
  return inside;
}
const named=local('published');
assert.equal(named.length,76);assert.equal(new Set(named.map(r=>r.id)).size,76);
for(const {id} of named){
  assert(/^c\d+$/.test(id)&&id!=='c3156');
  const c=local('communities/'+id.slice(1)),file=resolve(input,id+'.json.gz'),out=resolve(root,'around',id+'.json.gz');
  if(importDir){
    const original=json(resolve(importDir,id+'.json')),archive=pack(c,original);
    assert(JSON.stringify(api.convert(c,original))===JSON.stringify(unpack(c,archive)),id+' projection changed conversion');
    writeFileSync(file,gzip(archive));
  }
  assert(existsSync(file),id+' missing input');
  const converted=unpack(c,read(file)),all=converted.buildings.length;
  converted.buildings=converted.buildings.filter(([,p])=>{
    let area=0;
    for(let i=0,j=p.length-2;i<p.length;j=i,i+=2)area+=p[j]*p[i+1]-p[i]*p[j+1];
    return p.length>=6&&area!==0;
  });
  const before=converted.buildings.length;
  info.degenerate+=all-before;
  converted.buildings=converted.buildings.filter(([,p])=>!touches(p));
  info.removed+=before-converted.buildings.length;
  api.validate(converted,id);
  assert(converted.roads.length+converted.buildings.length>0,id+' no street geometry');
  const bytes=gzip(converted);
  if(verify)assert.deepEqual(read(out),JSON.parse(JSON.stringify(converted)),id+' streets changed');
  else if(!importDir)writeFileSync(out,bytes);
  info.pages++;info.inputs+=readFileSync(file).length;info.bytes+=bytes.length;info.max=Math.max(info.max,bytes.length);
  for(const k of ['buildings','roads','water','channels','places','parks'])info[k]+=converted[k].length;
  for(const p of converted.places)stat[p.type]=(stat[p.type]||0)+1;
  if(!converted.buildings.length)info.withoutBuildings.push(id);
  const stations=converted.places.filter(p=>p.type==='車站');if(stations.length)info.pagesWithStation++;
  info.stations+=stations.length;info.dates.add(converted.asOf);
}
console.log(JSON.stringify({...info,dates:[...info.dates],stat}));
