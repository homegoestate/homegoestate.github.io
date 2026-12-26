import {existsSync,statSync,realpathSync} from 'node:fs';
import {resolve,sep,extname} from 'node:path';
import {root} from './build-sitemap.mjs';

// In the review workspace, overlay only edited files for the three sibling projects.
export const locations = {
  '/test-Property-tax/':[resolve(root,'../other/test-Property-tax'),resolve(root,'../../../src/test-Property-tax')],
  '/anxin-city/':[resolve(root,'../other/anxin-city'),resolve(root,'../../../src/anxin-city')],
  '/line-member-booking/':[resolve(root,'../other/line-member-booking'),resolve(root,'../../../src/line-member-booking')]
};
export const sibling=path=>Object.keys(locations).find(prefix=>path.startsWith(prefix));
export function pathOf(path){
 const prefix=sibling(path);
 let file=decodeURIComponent(path.slice(prefix?.length||1));
 if(file.includes('\\') || file.includes(':') || file.includes('\0') || file.split('/').some(p=>p.startsWith('.')))return null;
 if(!file||file.endsWith('/'))file+='index.html';
 if(!/\.(?:html|css|png|jpeg|jpg|svg|ico|webp|woff2?|ttf|js|mjs|json|gz|bin|wasm|txt|xml|pdf|mp4|webm|avif)$/i.test(file))return null;
 for(const base of locations[prefix]||[root]){
   const full=resolve(base,file);
   if(!full.startsWith(base+sep)||!existsSync(full)||!statSync(full).isFile())continue;
   if(!realpathSync(full).startsWith(realpathSync(base)+sep)) continue;
   return full;
 }
 return null;
}
export function mime(file){
 const type=extname(file).slice(1);
 return ({html:'text/html; charset=utf-8',js:'text/javascript',mjs:'text/javascript',css:'text/css',svg:'image/svg+xml',json:'application/json',gz:'application/gzip',woff2:'font/woff2',jpg:'image/jpeg',ico:'image/x-icon'})[type]||'image/'+type;
}