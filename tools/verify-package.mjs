import {spawn} from 'node:child_process';
import {readFile,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';
import https from 'node:https';
import assert from 'node:assert/strict';
import {X509Certificate} from 'node:crypto';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const version=JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version;
const tag=process.argv[2]||'';if(tag&&!/^[a-z0-9-]+$/.test(tag))throw new Error('Invalid release folder name.');
const pc=path.join(root,'release',tag,`mengyan-pc-${version}`),temporary=await mkdtemp(path.join(tmpdir(),'mengyan-package-'));
const results=[];
async function run(secure){
  const args=['server/main.mjs','--host','127.0.0.1','--port','0','--data-dir',path.join(temporary,secure?'https':'http')];
  if(secure)args.push('--tls-key',path.join(root,'reports/tls-fixture/certs/server-key.pem'),'--tls-cert',path.join(root,'reports/tls-fixture/certs/server-cert.pem'));
  const child=spawn(path.join(pc,'runtime/node.exe'),args,{cwd:pc,windowsHide:true,stdio:['ignore','pipe','pipe']});let errors='';child.stderr.on('data',c=>{errors+=c;});
  try{
    const url=await new Promise((resolve,reject)=>{let text='';const deadline=setTimeout(()=>reject(new Error('Packaged server startup timed out: '+errors)),15000);child.once('error',e=>{clearTimeout(deadline);reject(e);});child.once('exit',code=>{clearTimeout(deadline);reject(new Error('Packaged server exited '+code+': '+errors));});child.stdout.on('data',c=>{text+=c;const m=text.match(/https?:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(deadline);resolve(m[0]);}});});
    const ca=secure?new X509Certificate(await readFile(path.join(root,'reports/tls-fixture/certs/mengyan-root.cer'))).toString():null;
    const request=async route=>{if(!secure){const r=await fetch(url+route);return {status:r.status,body:await r.text()};}return new Promise((resolve,reject)=>{const r=https.get(url+route,{ca},res=>{let body='';res.on('data',c=>body+=c);res.on('end',()=>resolve({status:res.statusCode,body}));});r.on('error',reject);});};
    const health=await request('/api/v1/health');assert.equal(health.status,200);assert.equal(JSON.parse(health.body).version,version);
    for(const route of ['/pc/','/tablet/','/tablet/manifest.webmanifest'])assert.equal((await request(route)).status,200,route);
    const sw=await request('/tablet/sw.js');assert.equal(sw.status,200);const assets=JSON.parse(sw.body.match(/const ASSETS=(\[[\s\S]*?\]);/)[1]);
    for(const route of assets)assert.equal((await request(route)).status,200,'Offline asset '+route);
    const manifest=JSON.parse((await request('/tablet/manifest.webmanifest')).body);assert.ok(manifest.icons.some(i=>i.sizes==='192x192'));assert.ok(manifest.icons.some(i=>i.sizes==='512x512'));
    if(!secure){const headers={Origin:url,'Content-Type':'application/json'};const auth=await(await fetch(url+'/api/v1/pair/local',{method:'POST',headers})).json();headers.Authorization='Bearer '+auth.token;const command={opId:'package-test',deviceId:auth.deviceId,clientSeq:1,entityType:'tasks',entityId:'package-task',action:'create',baseRevision:0,changedFields:['title','scheduledDate','completed'],payload:{title:'打包验证记录',scheduledDate:'2026-10-28',completed:true},occurredAt:'2026-10-28T04:00:00Z'};const response=await(await fetch(url+'/api/v1/commands',{method:'POST',headers,body:JSON.stringify({commands:[command],serverEpoch:auth.serverEpoch})})).json();assert.ok(Array.isArray(response.receipts),JSON.stringify(response));assert.equal(response.receipts[0].status,'applied');const backup=await(await fetch(url+'/api/v1/backup',{method:'POST',headers})).json();assert.equal(backup.state.collections.tasks.length,1);assert.equal(backup.state.collections.rewards.reduce((n,r)=>n+r.delta,0),30);}
    results.push({protocol:secure?'https-with-generated-trusted-ca':'http',health:true,pc:true,tablet:true,offlineAssets:assets.length,writeAndBackup:!secure});
  }finally{if(child.exitCode===null){const exit=once(child,'exit');child.kill();await exit;}}
}
try{await run(false);await run(true);await readFile(path.join(pc,'third-party/Node-LICENSE.txt'));const result={createdAt:new Date().toISOString(),version,results,isolatedData:true,actualAndroidDevice:false};await writeFile(path.join(root,'reports/package-smoke.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));}
finally{const resolved=path.resolve(temporary);assert.ok(resolved.startsWith(path.resolve(tmpdir())+path.sep)&&path.basename(resolved).startsWith('mengyan-package-'));await rm(resolved,{recursive:true,force:true});}
