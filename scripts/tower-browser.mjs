import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve, sep, extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
export const root = fileURLToPath(new URL('../',import.meta.url));
export const tower = resolve(root,'tainan-map/tower');
const types={'.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.html':'text/html','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.ico':'image/x-icon'};

export async function serve() {
  const server=createServer(async(req,res)=>{
    try {
      let name = decodeURIComponent(new URL(req.url,'http://localhost').pathname);
      if (name.endsWith('/')) name += 'index.html';
      const path=resolve(root,'.'+name);
      if(req.headers.host!=='127.0.0.1:'+server.address().port || !path.startsWith(resolve(root)+sep) || name.includes('/.') || name.includes('\\') ||
         (!name.startsWith('/tainan-map/') && name!=='/favicon.ico' && !name.startsWith('/assets/'))) throw Error('invalid');
      const data=await readFile(path);
      res.writeHead(200,{'Content-Type':types[extname(path)]||'application/octet-stream','Content-Length':data.length,'Cache-Control':'no-store'});
      res.end(data);
    } catch {res.writeHead(404);res.end();}
  });
  await new Promise((done,fail)=>server.once('error',fail).listen(0,'127.0.0.1',done));
  return {server,base:'http://127.0.0.1:'+server.address().port};
}
export async function run(test) {
  let library=process.env.PLAYWRIGHT_PATH;
  if(!library){
    try{library=require.resolve('playwright')}catch{
      library=resolve(process.env.USERPROFILE||process.env.HOME,'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
    }
  }
  const {chromium}=require(library);
  const {server,base}=await serve();
  let browser;
  try {
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,timeout:12000});
    await test({browser,base});
  } finally {await browser?.close();server.closeAllConnections();server.close()}
}
