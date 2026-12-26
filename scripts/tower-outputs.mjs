// Inventory only the generated files that can disappear after an atlas refresh.
// Leave unrelated paths, manually revised files and symbolic links untouched.
import {readFileSync,writeFileSync,existsSync,lstatSync,unlinkSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const root=new URL('../tainan-map/tower/',import.meta.url);
const state=new URL('tower-outputs.json',import.meta.url);
const read=path=>JSON.parse(readFileSync(new URL(path,root)));
const generated=/^(?:communities\/\d{1,7}\.json|c\d{1,7}\/index\.html|og\/c\d{1,7}\.jpg|around\/c\d{1,7}\.json\.gz)$/;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function local(name){
  assert(generated.test(name));
  const file=new URL(name,root);
  assert(!lstatSync(new URL('.',file)).isSymbolicLink());
  assert(lstatSync(file).isFile());
  return file;
}
export function updateInventory(){
  const old=existsSync(state)?JSON.parse(readFileSync(state)):{};
  const expected=Object.values(read('communities/entry.json')).map(i=>'communities/'+i+'.json');
  for(const {slug} of read('published.json'))expected.push(slug+'/index.html','og/'+slug+'.jpg','around/'+slug+'.json.gz');
  const current=Object.fromEntries(expected.map(f=>[f,hash(readFileSync(local(f)))]));
  const obsolete=[];
  for(const [name,digest] of Object.entries(old)){
    if(Object.hasOwn(current,name))continue;
    assert(generated.test(name));
    if(!existsSync(new URL(name,root)))continue;
    const file=local(name);
    assert.equal(hash(readFileSync(file)),digest,'有手動變更，保留舊檔 '+name);
    obsolete.push(file);
  }
  for(const file of obsolete)unlinkSync(file);
  writeFileSync(state,JSON.stringify(current)+'\n');
  console.log('Managed outputs '+expected.length+', retired '+obsolete.length);
}
export function checkInventory(readOutput){
  const items=JSON.parse(readFileSync(state));
  for(const [name,digest] of Object.entries(items)){
    assert(generated.test(name));
    assert.equal(hash(readOutput('tower/'+name)),digest,'stale output '+name);
  }
  return Object.keys(items).length;
}
