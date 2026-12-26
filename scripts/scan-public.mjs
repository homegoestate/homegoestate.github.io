import {readdirSync, readFileSync, existsSync} from 'node:fs';
import {resolve,relative,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {root} from './build-sitemap.mjs';
import {locations} from './public-files.mjs';

// Report locations and categories only. Exclude binary payloads, not whole source lines.
const patterns=[
 ['credential',/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{32,}|github_pat_[\w]{39,}|xox[baprs]-[\w-]{12,}|sk-(?:proj-)?[\w-]{20,}|sk_(?:live|test)_[a-zA-Z0-9]{12,}|sb_secret_[\w-]{10,}|AIza[\w-]{35}|ya29\.[\w.-]{25,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,})/g],
 ['assignment',/(?:^|[^\w])(?:api[_-]?key|client[_-]?secret|private[_-]?key|access[_-]?token|secret[_-]?key|service[_-]?role(?:[_-]?key)?|password|auth[_-]?token|secret)["']?\s*[:=]\s*['"`](?!sb_publishable_)[^\s'"`]{8,}/gi],
 ['publishable',/\bsb_publishable_[\w-]+/g],
 ['apps-script',/https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec/g],
 ['email',/\b[\w.+-]{1,64}@[\w.-]{1,120}\.[a-z]{2,20}\b/gi],
 ['phone',/(?<![\w.])(?:\+886[- ]?|0)(?:9\d{2}[- ]?\d{3}[- ]?\d{3}|[2-8]\d?[- )－]\d{3,4}[- －]?\d{4})\b|\(0[2-8]\d?\)\s*\d{3,4}[- ]?\d{4}\b/g],
 ['id',/(?<![a-zA-Z0-9])[A-Z][1289]\d{8}(?![a-zA-Z0-9])/g]
];
// Use the pre-existing office footer as the contact reference. Never log the matched text.
const footer=readFileSync(resolve(root,'app.js'),'utf8');
const normalPhone=s=>s.replace(/\D/g,'').replace(/^886/,'0');
const phones=new Set([...footer.matchAll(/tel:([+()0-9 -]+)/gi)].map(m=>normalPhone(m[1])));
const emails=new Set([...footer.matchAll(/mailto:([^"'?]+)/gi)].map(m=>m[1].toLowerCase()));
export function scanText(input,file,findings){
 const data=input.replace(/data:[^,\s"']{0,96};base64,[A-Za-z0-9+/=]+/gi,'[image]');
 for(const [kind,re] of patterns){
   if(kind==='email'&&!data.includes('@')) continue;
   if(kind==='phone'&&!data.includes('0'))continue;
   if(kind==='id'&&!/[A-Z][1289]/.test(data))continue;
   if(kind==='assignment'&&!/key|secret|token|role|password/i.test(data))continue;
   let last=0,line=1;
   for(const match of data.matchAll(re)){
     line+=(data.slice(last,match.index).match(/\n/g)||[]).length;last=match.index;
     const item={file,line,kind};
     if(kind==='phone'&&!phones.has(normalPhone(match[0])))item.kind='unknown-phone';
     if(kind==='email'&&!emails.has(match[0].toLowerCase()))item.kind='unknown-email';
     if(kind==='credential'&&match[0].startsWith('eyJ')){
       try{if(JSON.parse(Buffer.from(match[0].split('.')[1],'base64url')).role==='anon')item.kind='public-anon'}catch{}
     }
     findings.push(item);
   }
 }
}
export function scanPublic(includeSiblings=true){
 const findings=[];let files=0,bytes=0;
 const seen=new Set();
 function walk(dir,base,prefix){
  if(!existsSync(dir))return;
  for(const entry of readdirSync(dir,{withFileTypes:true})){
   if(entry.name.startsWith('.')||['node_modules','qa','test'].includes(entry.name))continue;
   const full=resolve(dir,entry.name);
   if(entry.isDirectory()){walk(full,base,prefix);continue}
   if(!entry.isFile()||!/[.](?:html?|js|css|mjs|cjs|py|svg|json|csv|xml|txt|md)$/i.test(entry.name)||/(?:credential|password|auth\.json)/i.test(entry.name)) continue;
   const name=prefix+relative(base,full).split(sep).join('/');
   if(seen.has(name))continue;
   seen.add(name);
   const data=readFileSync(full,'utf8');files++;bytes+=Buffer.byteLength(data);
   scanText(data,name,findings);
  }
 }
 walk(root,root,'/');
 if(includeSiblings)for(const [prefix,dirs] of Object.entries(locations))for(const dir of dirs) walk(dir,dir,prefix);
 const counts={};
 for(const {kind} of findings)counts[kind]=(counts[kind]||0)+1;
 return {files,bytes,counts,findings,privateKeys:findings.filter(x=>['credential','assignment'].includes(x.kind)).length};
}
if(resolve(process.argv[1]||'')===fileURLToPath(import.meta.url)){
 const report=scanPublic();
 console.log(JSON.stringify(report,null,2));if(report.privateKeys)process.exitCode=1;
}