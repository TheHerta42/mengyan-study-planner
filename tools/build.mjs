import {dependency,reactAliases} from './dependencies.mjs';
import {readFile,writeFile,readdir,stat,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {editionAliases,editionDefinitions} from './editions.mjs';
import {buildEditions} from './build-editions.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const {build}=await dependency('vite'),{default:react}=await dependency('@vitejs/plugin-react');
if(process.argv.includes('--edition')){
  await buildEditions({root,args:process.argv.slice(2),build,react});
  process.exit(0);
}
const modes=process.argv.includes('--legacy-tablet')?['pc','tablet']:['pc'];
for(const mode of modes)await build({root,mode,configFile:false,base:`/${mode}/`,plugins:[react()],define:editionDefinitions('full'),resolve:{alias:[...editionAliases(root,'full'),...reactAliases()]},build:{outDir:`dist/${mode}`,emptyOutDir:true}});
await mkdir(path.join(root,'reports'),{recursive:true});
if(!modes.includes('tablet')){await writeFile(path.join(root,'reports/build.json'),JSON.stringify({createdAt:new Date().toISOString(),pc:'dist/pc',edition:'desktop',tablet:false},null,2));console.log('Built PC desktop pages.');process.exit(0);}
const dir=path.join(root,'dist/tablet');
async function files(folder,prefix=''){let out=[];for(const name of await readdir(folder)){const p=path.join(folder,name);if((await stat(p)).isDirectory())out.push(...await files(p,prefix+name+'/'));else out.push(prefix+name);}return out;}
const manifest={name:'梦研 · 每日记录',short_name:'梦研',description:'离线也能记录，重连后与 PC 同步',start_url:'/tablet/',scope:'/tablet/',display:'standalone',orientation:'any',theme_color:'#f4b7c7',background_color:'#fff8fa',icons:[{src:'/tablet/icon-192.png',sizes:'192x192',type:'image/png',purpose:'any maskable'},{src:'/tablet/icon-512.png',sizes:'512x512',type:'image/png',purpose:'any maskable'}]};
await writeFile(path.join(dir,'manifest.webmanifest'),JSON.stringify(manifest));
let html=await readFile(path.join(dir,'index.html'),'utf8');html=html.replace('</head>','<link rel="manifest" href="/tablet/manifest.webmanifest"></head>');await writeFile(path.join(dir,'index.html'),html);
const assets=(await files(dir)).filter(f=>f!=='sw.js').map(f=>'/tablet/'+f);assets.push('/tablet/');
const version=Date.now().toString(36);
const sw=`const CACHE='mengyan-tablet-${version}';const ASSETS=${JSON.stringify(assets)};self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS))));self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('mengyan-tablet-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));self.addEventListener('message',e=>{if(e.data?.type==='ACTIVATE_UPDATE')self.skipWaiting();});self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==self.location.origin||!u.pathname.startsWith('/tablet/'))return;if(e.request.mode==='navigate'){e.respondWith(caches.match('/tablet/index.html').then(r=>r||fetch(e.request)));return;}if(ASSETS.includes(u.pathname))e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request)));});`;
await writeFile(path.join(dir,'sw.js'),sw);await mkdir(path.join(root,'reports'),{recursive:true});
await writeFile(path.join(root,'reports/build.json'),JSON.stringify({version,createdAt:new Date().toISOString(),pc:'dist/pc',tablet:'dist/tablet',precache:assets},null,2));
console.log('Built PC and tablet, all tablet chunks listed for offline use.');
