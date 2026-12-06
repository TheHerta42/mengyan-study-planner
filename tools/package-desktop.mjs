import {cp,mkdir,readFile,writeFile,access} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {dependencyRequire} from './dependencies.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),tag=process.argv[2]||'desktop-dev';if(!/^[a-z0-9-]+$/.test(tag))throw new Error('Invalid desktop release folder name');
const target=path.join(root,'release',tag);await mkdir(target,{recursive:true});await access(path.join(root,'dist/pc/index.html'));
for(const name of ['server','shared'])await cp(path.join(root,name),path.join(target,name),{recursive:true});await mkdir(path.join(target,'dist'),{recursive:true});await cp(path.join(root,'dist/pc'),path.join(target,'dist/pc'),{recursive:true});
await mkdir(path.join(target,'runtime'),{recursive:true});await cp(process.execPath,path.join(target,'runtime/node.exe'));await mkdir(path.join(target,'third-party'),{recursive:true});await cp(path.join(root,'third-party/Node-LICENSE.txt'),path.join(target,'third-party/Node-LICENSE.txt'));
for(const name of ['react','react-dom','scheduler','lucide-react'])await cp(path.join(path.dirname(dependencyRequire.resolve(name+'/package.json')),'LICENSE'),path.join(target,'third-party',name+'-LICENSE.txt'));
await writeFile(path.join(target,'third-party/WebView2-NOTICE.txt'),'Microsoft Edge WebView2 SDK assemblies and loader, version 1.0.3179.45, Microsoft Corporation.\nReused from the Microsoft-signed SDK components already installed on this development computer.\nSDK package and license: https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3179.45\nRuntime distribution: https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution\nThe WebView2 Runtime is provided by Windows/Microsoft Edge; it is not modified or included in this package.\n');
const powershell=process.env.MENGYAN_PWSH||'pwsh';const compiled=spawnSync(powershell,['-NoProfile','-File',path.join(root,'tools/build-desktop.ps1'),'-OutputDirectory','release/'+tag],{cwd:root,encoding:'utf8',windowsHide:true});if(compiled.status!==0)throw new Error(compiled.stdout+'\n'+compiled.stderr);
for(const name of ['桌面版使用说明.md','桌面版改造记录.md'])try{await cp(path.join(root,name),path.join(target,name));}catch(error){if(error.code!=='ENOENT')throw error;}
const version=JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version;await writeFile(path.join(target,'version.json'),JSON.stringify({version,platform:'windows-x64',edition:'desktop',builtAt:new Date().toISOString(),localOnly:true,includesUserData:false},null,2));console.log(JSON.stringify({target,version,executable:path.join(target,'梦研.exe')}));
