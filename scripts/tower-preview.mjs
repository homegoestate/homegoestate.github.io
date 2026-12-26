import {serve} from './tower-browser.mjs';
import {execFile} from 'node:child_process';
import assert from 'node:assert/strict';
const {base,server}=await serve();
const url=base+'/tainan-map/tower/';
function stop(){
  server.closeAllConnections();
  server.close();
  process.stdin.pause();
}
if(process.argv.includes('--check')){
  try{
    for(const path of ['','tb3a7b10c/','app.js','examples.json','../','../environment-sun.js','around/door-b3a7b10c75452ee6.json']){
      assert.equal((await fetch(new URL(path,url))).status,200,path);
    }
    assert.equal((await fetch(base+'/scripts/tower-preview.mjs')).status,404);
    console.log('Local preview OK');
  }finally{stop()}
}else{
  console.log('本機候選版，尚未上線。請保持此視窗開啟。\n'+url+'\n按 Enter 結束預覽。');
  if(process.platform==='win32')execFile('explorer.exe',[url],{windowsHide:true},()=>{});
  process.stdin.resume();
  process.stdin.once('data',stop);
  process.once('SIGINT',stop);
}
