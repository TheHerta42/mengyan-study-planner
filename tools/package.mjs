import {cp,mkdir,writeFile,readFile,access} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {dependencyRequire} from './dependencies.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),tag=process.argv[2]||'';
if(tag&&!/^[a-z0-9-]+$/.test(tag))throw new Error('Release folder name must use lowercase letters, numbers and hyphens.');
const release=path.join(root,'release',tag),version=JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version;
const pc=path.join(release,`mengyan-pc-${version}`),tablet=path.join(release,`mengyan-tablet-${version}`);
await access(path.join(root,'dist/tablet/sw.js'));await mkdir(pc,{recursive:true});await mkdir(tablet,{recursive:true});
for(const name of ['server','shared','dist'])await cp(path.join(root,name),path.join(pc,name),{recursive:true});
await mkdir(path.join(pc,'tools'),{recursive:true});for(const name of ['setup-https.ps1','launch.mjs','legacy-rescue.js'])await cp(path.join(root,'tools',name),path.join(pc,'tools',name));
await mkdir(path.join(pc,'runtime'),{recursive:true});await cp(process.execPath,path.join(pc,'runtime/node.exe'));
for(const target of [pc,tablet]){await mkdir(path.join(target,'third-party'),{recursive:true});for(const name of ['react','react-dom','scheduler']){const license=path.join(path.dirname(dependencyRequire.resolve(name+'/package.json')),'LICENSE');await cp(license,path.join(target,'third-party',name+'-LICENSE.txt'));}}
await cp(path.join(root,'third-party/Node-LICENSE.txt'),path.join(pc,'third-party/Node-LICENSE.txt'));
await cp(path.join(root,'使用说明.md'),path.join(pc,'使用说明.md'));await cp(path.join(root,'使用说明.md'),path.join(tablet,'使用说明.md'));
for(const target of [pc,tablet])await cp(path.join(root,'验收记录.md'),path.join(target,'验收记录.md'));
await writeFile(path.join(pc,'启动梦研.cmd'),'@echo off\r\ncd /d "%~dp0"\r\n"%~dp0runtime\\node.exe" "%~dp0tools\\launch.mjs"\r\npause\r\n');
await cp(path.join(root,'dist/tablet'),path.join(tablet,'web'),{recursive:true});
await writeFile(path.join(tablet,'先读我.txt'),'这是 Android 平板浏览器版的离线资源包。首次安装需由 PC 的 /tablet/ 入口通过受信任 HTTPS 分发；不要直接双击 HTML 代替安装。平板安装完成后，PC 关闭时仍可本地使用。请阅读使用说明。\n');
await writeFile(path.join(release,'manifest.json'),JSON.stringify({version,createdAt:new Date().toISOString(),pc:pc,tablet:tablet,includesUserData:false,status:'browser-validated-android-device-test-deferred'},null,2));
console.log(JSON.stringify({pc,tablet}));

