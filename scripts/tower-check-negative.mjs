// Simulate stale output only in the child's read buffer, never on disk.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
for(const [file,change,message] of [
  ['communities/stats.json',"data.asOf='2000-01-01'",'date mismatch'],
  ['communities/stats.json','data.total++','row count mismatch'],
  ['data/search.json','data[0].count++','row count mismatch'],
  ['published.json','data[0].count++','row count mismatch']
]){
  const setup=`import fs from 'node:fs';
    import {syncBuiltinESMExports} from 'node:module';
    const read=fs.readFileSync;
    fs.readFileSync=function(path,...args){
      const buf=read.call(this,path,...args);
      if(!String(path).endsWith('/tower/${file}'))return buf;
      const data=JSON.parse(buf);${change};return Buffer.from(JSON.stringify(data));
    };
    syncBuiltinESMExports();`;
  const result=spawnSync(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(setup),
    fileURLToPath(new URL('tower-check.mjs',import.meta.url))],{windowsHide:true,encoding:'utf8'});
  assert.equal(result.status,1);assert(result.stderr.includes(message),result.stderr);
  console.log(JSON.stringify({file,message,status:result.status}));
}
