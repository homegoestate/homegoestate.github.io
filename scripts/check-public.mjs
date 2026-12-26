import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {once} from 'node:events';
import {origin,root,sitemap,related} from './build-sitemap.mjs';
import {pathOf,sibling,mime} from './public-files.mjs';
import {scanPublic} from './scan-public.mjs';
const ci=process.argv.includes('--ci'), candidate=process.argv.includes('--candidate');
const mode=ci?'ci':candidate?'candidate':'full';
const json=process.argv.includes('--json');
const xml=readFileSync(root+'/sitemap.xml','utf8').replace(/\r\n/g,'\n');
if(xml!==sitemap())throw Error('Sitemap out of date or contains unexpected links. Run build-sitemap.mjs');
const inventory=[...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>new URL(m[1]).pathname);
// CI measures this site's own pages only; candidate mode keeps the complete
// sitemap in scope so B1's owned pages are never dropped from a review.
const relatedPath=path=>Boolean(sibling(path));
const included=path=>mode==='ci'?!relatedPath(path):true;
const pages=inventory.filter(included);
const seen={title:new Map(),description:new Map()};
const result=[],pending=new Set();
const getAttr=(tag,attr)=>tag?.match(new RegExp('(?:^|\\s)'+attr+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))','i'))?.slice(1).find(x=>x!==undefined)?.replaceAll('&amp;','&');
const sha=text=>"'sha256-"+createHash('sha256').update(text.replace(/\r\n?/g,'\n')).digest('base64')+"'";
function dimensions(b){
 if(b.length<26)return [];
 if(b.toString('ascii',1,4)==='PNG')return [b.readUInt32BE(16),b.readUInt32BE(20)];
 if(b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP'){
  const type=b.toString('ascii',12,16);
  if(type==='VP8X'&&b.length>=30)return [1+b.readUIntLE(24,3),1+b.readUIntLE(27,3)];
  if(type==='VP8 '&&b.length>=30)return [b.readUInt16LE(26)&16383,b.readUInt16LE(28)&16383];
  if(type==='VP8L')return [1+(b.readUInt32LE(21)&16383),1+((b.readUInt32LE(21)>>14)&16383)];
 }
 if(b.readUInt16BE(0)!==0xffd8)return [];
 for(let i=2;i+9<b.length;){
   if(b[i]!==255)break;
   const tag=b[i+1],length=b.readUInt16BE(i+2);
   if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(tag))return [b.readUInt16BE(i+7),b.readUInt16BE(i+5)];
   if(length<2||tag===218)break;
   i+=2+length;
 }
 return [];
}
// Serve exactly the static review files, bound to loopback. Never query LINE, forms or remote APIs.
const server=createServer((req,res)=>{
 try{
  const path=new URL(req.url,'http://localhost').pathname, file=pathOf(path);
  if(!file||ci&&sibling(path))return res.writeHead(404).end();
  res.writeHead(200,{'Content-Type':mime(file)}).end(readFileSync(file));
 }catch{res.writeHead(400).end()}
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const local='http://127.0.0.1:'+server.address().port;
const get=path=>fetch(local+path,{redirect:'error',signal:AbortSignal.timeout(5000)});
const pinned=u=>/(?:[@/=-]|^v?)v?\d+\.\d+\.\d+(?:[/.?#-]|$)|\b[a-f0-9]{40}\b/i.test(u);
const norm=s=>(s||'').replace(/\s+/g,' ').trim();
async function check(path){
 const row={path,status:null,seo:[],checks:[],links:0,externalLinks:0,externalScripts:0,unpinned:0};
 result.push(row);
 const resp=await get(path); row.status=resp.status;
 if(!resp.ok){row.seo.push('HTTP '+resp.status);return}
 const html=await resp.text(),head=html.match(/<head\b[^>]*>([^]*?)<\/head>/i)?.[1]||'';
 const tags=head.match(/<meta\b[^>]*>/gi)||[];
 const meta=name=>tags.filter(t=>['name','property','http-equiv'].some(k=>getAttr(t,k)?.toLowerCase()===name)).map(t=>getAttr(t,'content'));
 const canonical=(head.match(/<link\b[^>]*>/gi)||[]).filter(t=>getAttr(t,'rel')==='canonical');
 const listed=inventory.includes(path);
 const here=origin+path;
 const isTower=path.startsWith('/tainan-map/tower/');
 // A's CI contract checks the OG response and dimensions. Keep additional
 // B-only requirements visible as warnings there, and as errors in a full audit.
 const towerCI=ci&&isTower;
 const optionalCheck=kind=>towerCI?(row.warnings??=[]).push(kind):row.checks.push(kind);
 // Keep the existing inline script/style hash gate for B and line booking;
 // only the Anxin package retains its own inline policy exception.
 const strictHashes=!path.startsWith('/anxin-city/');
 if(listed){
  const titles=[...head.matchAll(/<title>([^<]*)<\/title>/gi)].map(m=>m[1]);
  for(const [name,values] of Object.entries({title:titles,description:meta('description')})){
   const value=norm(values[0]);
   if(values.length!==1||!value)row.seo.push(name+' missing or multiple');
   else if(seen[name].has(value)){
    const dupe=seen[name].get(value);
    row.seo.push(name+' duplicate '+dupe.path);dupe.seo.push(name+' duplicate '+path);
   }else seen[name].set(value,row);
  }
  if(canonical.length!==1||getAttr(canonical[0],'href')!==here)row.seo.push('canonical');
  if(meta('robots').some(value=>/noindex/i.test(value)))row.seo.push('noindex');
  const images=meta('og:image'),url=images[0];
  if(images.length!==1||!url?.startsWith(origin+'/'))row.seo.push('og:image');
  else{
   const image=await get(new URL(url).pathname);
   const b=Buffer.from(await image.arrayBuffer());
   const [width,height]=dimensions(b);
   row.image={width,height,bytes:b.length};
   if(!image.ok||width!==1200||height!==630)row.seo.push('image size/response');
   if(b.length>200000){if(towerCI)optionalCheck('over 200 KB');else row.seo.push('image size/response')}
  }
  for(const name of ['og:title','og:description','og:type','og:url','twitter:card','twitter:image','twitter:title','twitter:description']){
   if(meta(name).length===1&&norm(meta(name)[0]))continue;
   if(name.startsWith('twitter:'))optionalCheck(name);else row.checks.push(name);
  }
  if(meta('og:url')[0]!==here||(meta('twitter:image').length&&meta('twitter:image')[0]!==url))row.checks.push('sharing URL mismatch');
  try{
   const match=head.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([^]*?)<\/script>/i);
   const data=JSON.parse(match?.[1]||'');
   const documents=Array.isArray(data)?data:[data];
   const nodes=documents.flatMap(document=>{
    if(!document||typeof document!=='object'||!document['@context'])return [];
    const graph=document['@graph'];
    return graph===undefined?[document]:Array.isArray(graph)?graph:[graph];
   });
   if(!documents.length||nodes.length===0||!nodes.some(item=>item&&typeof item==='object'&&item['@type']))throw Error();
  }catch{optionalCheck('JSON-LD')}
 }
 const csp=meta('content-security-policy')[0]||'';
 if(!csp||!/(^|;\s*)default-src\s/.test(csp))row.checks.push('CSP');
 if(!['no-referrer','same-origin','strict-origin-when-cross-origin','strict-origin'].includes(meta('referrer')[0]))row.checks.push('referrer');
 const policy=name=>csp.split(';').map(s=>s.trim().split(/\s+/)).find(([k])=>k===name)?.slice(1);
 const scripts=policy('script-src')||policy('default-src')||[];
 if(!related.includes(path)&&(!scripts.includes("'self'")||scripts.some(t=>["'unsafe-inline'",'*','https:','data:','blob:'].includes(t))||!policy('object-src')?.includes("'none'")||!policy('base-uri')))row.checks.push('script/object/base policy');
 const resources=[];
 const linkedScriptText=[];
 const hashRoutes=new Set();
 const linkChecks=html.match(/<script\b[^>]*\bsrc\s*=[^>]*>/gi)||[];
 for(const tag of linkChecks){
  const src=getAttr(tag,'src');if(!src)continue;
  const u=new URL(src,here); if(u.origin!==origin)continue;
  const f=pathOf(u.pathname); if(!f)continue;
  const body=readFileSync(f,'utf8');
  linkedScriptText.push(body);
  if(body.includes('location.hash')&&body.includes('hashchange')){
    for(const m of body.matchAll(/['"]#([a-zA-Z0-9_-]+)['"]|(?:id|route)\s*===\s*['"]([a-zA-Z0-9_-]+)['"]/g))hashRoutes.add(m[1]||m[2]);
  }
 }
 // Absolute module import paths in application source are executable dependencies as well.
 for(const source of [html,...linkedScriptText]){
  for(const m of source.matchAll(/(?:import\s*(?:\(\s*)?|from\s+|\.src\s*=\s*)["'](https?:\/\/[^"']+?\.(?:m?js)(?:\?[^"']*)?)["']/gi)){
   const u=new URL(m[1]);
   if(u.origin===origin)continue;
   row.externalScripts++;
   if(!pinned(m[1])){row.unpinned++;row.checks.push('unpinned import: '+u.host)}
   if(!scripts.includes(u.origin))row.checks.push('unexpected script origin: '+u.host);
  }
 }
 for(const [,attrs,code] of html.matchAll(/<script\b([^>]*)>([^]*?)<\/script>/gi)){
  const src=getAttr(attrs,'src');
  if(src){
   const u=new URL(src,here);
   if(u.origin!==origin){
    row.externalScripts++;if(!pinned(src)){row.unpinned++;row.checks.push('unpinned: '+u.host)}
    if(!scripts.includes(u.origin))row.checks.push('unexpected script origin: '+u.host);
   }else resources.push(src);
  }else if(strictHashes&&code.trim()&&!/application\/ld\+json/i.test(attrs)&&!scripts.includes(sha(code)))row.checks.push('script hash mismatch');
 }
 const styles=policy('style-src')||[];
 if(strictHashes&&!styles.includes("'unsafe-inline'"))for(const [,style] of head.matchAll(/<style\b[^>]*>([^]*?)<\/style>/gi))
   if(!styles.includes(sha(style)))row.checks.push('style hash mismatch');
 const markup=html.replace(/<!--[^]*?-->|<script\b[^>]*>[^]*?<\/script>|<style\b[^>]*>[^]*?<\/style>/gi,'');
 for(const [tag] of markup.matchAll(/<(?:a|link|img|source|iframe)\s[^>]+>/gi)){
  if(getAttr(tag,'target')==='_blank'&&!getAttr(tag,'rel')?.split(/\s+/).includes('noopener'))row.checks.push('noopener');
  const url=getAttr(tag,'href')||getAttr(tag,'src');
  if(url&&getAttr(tag,'rel')!=='canonical')resources.push(url);
 }
 for(const ref of new Set(resources)){
  if(!ref||ref==='#'||/^(?:tel:|mailto:|data:|blob:)/i.test(ref)||ref.includes('${'))continue;
  let u;
  try{u=new URL(ref,here)}catch{row.checks.push('invalid link');continue}
  if(!/^https?:$/.test(u.protocol)){row.checks.push('unexpected link scheme');continue}
  if(u.origin!==origin){row.externalLinks++;continue}
  if(ci&&sibling(u.pathname)){pending.add(sibling(u.pathname));continue}
  row.links++;
  const target=pathOf(u.pathname);
  if(!target)row.checks.push('missing '+u.pathname);
  else if(u.hash&&target.endsWith('.html')&&!/[=?]/.test(u.hash)){
   const fragment=decodeURIComponent(u.hash.slice(1));
   const text=readFileSync(target,'utf8');
   if(path===u.pathname&&hashRoutes.has(fragment))continue;
   if(!['"',"'"].some(q=>text.includes('id='+q+fragment+q)||text.includes('name='+q+fragment+q)))row.checks.push('anchor '+u.pathname+u.hash);
  }
 }
}
try{for(const path of [...pages,'/404.html','/loan-forecast.html'])await check(path)}
finally{server.close();server.closeAllConnections()}
const scan=scanPublic(!ci);
const listed=result.filter(x=>inventory.includes(x.path));
const summary={
 sitemap:inventory.length,measured:listed.length,http200:listed.filter(x=>x.status===200).length,
 missingOrFailed:listed.filter(x=>x.seo.length).length,seoDefects:listed.reduce((n,x)=>n+x.seo.length,0),
 otherFailures:result.filter(x=>x.checks.length).length,links:result.reduce((n,x)=>n+x.links,0),
 unpinned:result.reduce((n,x)=>n+x.unpinned,0),privateKeys:scan.privateKeys,scanned:scan.files,
 towerWarnings:Object.fromEntries([...new Set(listed.flatMap(r=>r.warnings||[]))].map(w=>[w,listed.filter(r=>r.warnings?.includes(w)).length])),
 notMeasured:inventory.filter(p=>!included(p)),crossProjectLinksDeferred:[...pending]};
if(json)console.log(JSON.stringify({summary,result,scan},null,2));
else {
 for(const r of result)console.log(r.path,r.status,r.image?.bytes||'-',...r.seo,...r.checks,...(r.warnings||[]).map(x=>'warning: '+x));
 console.log(summary,scan.counts);
 for(const f of scan.findings)if(['credential','assignment','id','unknown-phone','unknown-email'].includes(f.kind))console.log(f.file+':'+f.line,f.kind);
}
if(summary.missingOrFailed||summary.otherFailures||summary.privateKeys||scan.counts.id||scan.counts['unknown-phone']||scan.counts['unknown-email'])process.exitCode=1;
