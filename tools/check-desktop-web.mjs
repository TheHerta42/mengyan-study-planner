// Isolated engineering browser test; never attaches to a user's browser/profile.
import {dependency} from './dependencies.mjs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApp} from '../server/main.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const folder=path.join(root,'reports','desktop-browser-'+Date.now());await mkdir(folder,{recursive:true});
let app,browser;
try{
  app=createApp({dataDir:path.join(folder,'data')});const {url}=await app.listen(0,'127.0.0.1');
  const playwright=await dependency('playwright'),chromium=playwright.chromium||playwright.default.chromium;
  browser=await chromium.launchPersistentContext(path.join(folder,'profile'),{channel:'msedge',headless:true,chromiumSandbox:true,viewport:{width:1280,height:860}});
  const page=browser.pages()[0]||await browser.newPage();let finished;const result=new Promise(r=>finished=r);
  await page.exposeFunction('desktopTestMessage',async message=>{
    if(message.type==='test-screenshot'){await page.screenshot({path:path.join(folder,message.name+'.png')});await page.evaluate(name=>window.__desktopListeners.forEach(fn=>fn({data:{screenshotDone:name}})),message.name);}
    if(message.type==='test-result'){message.realWindowsHost=false;message.inputMethod='isolated Edge DOM integration';await writeFile(path.join(folder,'ui-results.json'),JSON.stringify(message,null,2));finished(message);}
  });
  await page.addInitScript(()=>{window.__desktopListeners=[];window.chrome=window.chrome||{};window.chrome.webview={postMessage:m=>window.desktopTestMessage(m),addEventListener:(type,fn)=>window.__desktopListeners.push(fn),removeEventListener:(type,fn)=>window.__desktopListeners=window.__desktopListeners.filter(f=>f!==fn)};});
  await page.goto(url+'/pc/');await page.evaluate(await readFile(path.join(root,'tests/desktop-checks.js'),'utf8'));
  const outcome=await Promise.race([result,new Promise((_,reject)=>setTimeout(()=>reject(Error('Browser checks timed out')),90000))]);
  console.log(JSON.stringify({folder,...outcome}));process.exitCode=outcome.ok?0:1;
}catch(error){await writeFile(path.join(folder,'environment-error.txt'),String(error));console.error(String(error));process.exitCode=1;}
finally{await browser?.close();await app?.close();}
