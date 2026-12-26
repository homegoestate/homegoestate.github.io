// Rebuild in dependency order, abort at the first failed stage.
import {updateInventory} from './tower-outputs.mjs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const cwd=fileURLToPath(new URL('../',import.meta.url));
const steps=['data.cjs','communities.mjs','around.cjs','pages.mjs','neighborhoods.mjs',
  'og.mjs 0 24','og.mjs 24 50','og.mjs 50 75','og.mjs 75 100','check.mjs','static.mjs','meta.mjs','geometry.mjs'];
for(const step of steps){
  if(step==='check.mjs')updateInventory();
  const [file,...args]=step.split(' '),start=performance.now();
  const result=spawnSync(process.execPath,['scripts/tower-'+file,...args],{cwd,stdio:'inherit',windowsHide:true});
  if(result.error)throw result.error;
  if(result.status!==0)process.exit(result.status||1);
  console.log('OK '+step+' '+Math.round(performance.now()-start)+'ms');
}
