import assert from 'node:assert/strict';
import {access,copyFile,mkdir,mkdtemp,readFile,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import path from 'node:path';

const sourceTag=process.argv[2]||'desktop-030-20261103',targetTag=process.argv[3]||'share-030-20261103',reportTag=process.argv[4]||'month030-2';
for(const tag of [sourceTag,targetTag,reportTag])assert.match(tag,/^[a-z0-9-]+$/);
const root=process.cwd(),source=path.resolve('release',sourceTag),target=path.resolve('release',targetTag);
try{await access(target);throw Error('Share folder already exists; preserve the previous artifact.');}catch(e){if(e.code!=='ENOENT')throw e;}
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const reference=JSON.parse(await readFile('reports/desktop-package-'+reportTag+'.json','utf8')),version=reference.version;
assert.match(version,/^\d+\.\d+\.\d+$/);assert.equal(reference.ok,true);
const excluded=new Set(['桌面版使用说明.md','桌面版改造记录.md','server/README.md']);
const checks=[];await mkdir(target);
for(const [name,expected]of Object.entries(reference.hashes)){
  assert.ok(!path.isAbsolute(name)&&!name.split('/').includes('..'));
  const bytes=await readFile(path.join(source,name));assert.equal(sha(bytes),expected,'Source changed: '+name);
  if(excluded.has(name))continue;
  const destination=path.join(target,name);await mkdir(path.dirname(destination),{recursive:true});await copyFile(path.join(source,name),destination);
}
checks.push('Program bytes match the previously tested '+version+' release');
await copyFile('.build-deps/node_modules/lucide-react/LICENSE',path.join(target,'third-party/lucide-react-LICENSE.txt'));
await writeFile(path.join(target,'开始使用.txt'),'\ufeff'+`梦研 ${version} · 电脑版（无数据分享包）

开始使用
1. 完整解压这个压缩包到一个文件夹。
2. 双击“梦研.exe”。请保留同目录的 runtime、dist、server、shared、desktop 和 DLL 文件。
3. 在“个人设置”中填写昵称、目标日期等信息，然后开始记录。

适用于 Windows 64 位电脑。无需安装 Node.js，不用打开命令窗口或手填网址。
桌面显示使用 Microsoft Edge WebView2；如果电脑缺少该组件，可先用窗口里的“用本机浏览器打开”入口。

修改日程：在当天安排或未来日程的条目右侧点击“编辑”，修改后保存。

主要功能
我的一天与月日程、独立会议日程、自由任务分类、每周计划、专注计时、心情手记、学习报告、成长记录、完整备份。

记录与分享
本压缩包只包含程序、界面资源和许可文件，不包含任何人的任务、日程、学习记录、聊天记录、附件、账号配置或测试数据。
在没有使用过梦研的 Windows 用户下首次启动，会创建空记录库。
数据保存在当前 Windows 用户的 %LOCALAPPDATA%\\Mengyan\\data，可在“数据与备份”中打开数据文件夹。
如果这台电脑以前用过梦研，会继续读取该电脑已有的记录；这个分享包不会清空它们。
应用内记录保存在本机。使用外部 AI 功能时，请自己填写服务配置。

转发给别人时，直接发送这个原始压缩包。不要附带自己的 data、WebView2、附件、备份或 API 配置。
请定期在“数据与备份”中下载完整备份。
`, 'utf8');

async function scan(directory){const files=[];for(const item of await readdir(directory,{withFileTypes:true})){assert.equal(item.isSymbolicLink(),false);const full=path.join(directory,item.name);if(item.isDirectory())files.push(...await scan(full));else files.push(full);}return files;}
const files=await scan(target),relative=files.map(f=>path.relative(target,f).replaceAll('\\','/'));
const expected=[...new Set(Object.keys(reference.hashes).filter(f=>!excluded.has(f)).concat(['开始使用.txt','third-party/lucide-react-LICENSE.txt']))].sort();
assert.deepEqual([...relative].sort(),expected);
assert.ok(!relative.some(f=>/(^|\/)(data|WebView2|attachments|backups|logs|test-instance|tests|reports|certs|node_modules)(\/|$)|\.(sqlite(?:-wal|-shm)?|db|log|pem|key|pfx|env)$/i.test(f)||/验收|(?:^|\/)\.env|ai-config/i.test(f)));
const privateKeyOrToken = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bsk-(?:proj-)?[A-Za-z0-9_-]{30,}/;
const windowsUserPath = /\b[A-Z]:[\\/]+Users[\\/]+[^\\/\r\n"'<>|?*]+(?=[\\/"'<>|?*\r\n]|$)/i;
for(const file of files.filter(f=>/\.(mjs|js|css|html|json|config|txt)$/i.test(f))){
  const value=await readFile(file,'utf8');
  assert.ok(!privateKeyOrToken.test(value)&&!windowsUserPath.test(value),'Private material in '+path.basename(file));
}
checks.push('Exact file allowlist; no personal records, profiles, attachments, backups, logs, credentials or test files');
const testData=await mkdtemp(path.resolve('reports/'+targetTag+'-empty-'));
const child=spawn(path.join(target,'runtime/node.exe'),[path.join(target,'desktop/service.mjs'),'--data-dir',testData,'--port','0'],{cwd:target,windowsHide:true,stdio:['pipe','pipe','pipe']});
const exited=once(child,'exit');let counts,ready;
try{
 ready=await new Promise((resolve,reject)=>{let data='';const deadline=setTimeout(()=>reject(Error('Share service readiness timeout')),15000);child.stdout.on('data',b=>{data+=b;const line=data.split('\n').find(s=>s.startsWith('MENGYAN_READY '));if(line){clearTimeout(deadline);resolve(JSON.parse(line.slice(14)));}});child.on('error',e=>{clearTimeout(deadline);reject(e);});child.on('exit',code=>{clearTimeout(deadline);reject(Error('Share service exited '+code));});});
 const api=async(route,body,token)=>{const response=await fetch(ready.url+'/api/v1/'+route,{method:body===undefined?'GET':'POST',headers:{Origin:ready.url,...(body===undefined?{}:{'Content-Type':'application/json'}),...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});assert.equal(response.status,200);return response.json();};
 const auth=await api('pair/local',{}),snapshot=await api('bootstrap',undefined,auth.token);
 counts=Object.fromEntries(Object.entries(snapshot.state.collections).map(([name,rows])=>[name,rows.length]));assert.ok(Object.values(counts).every(n=>n===0));
 const backup=await api('backup',{},auth.token);assert.ok(Object.values(backup.manifest.counts).every(n=>n===0));assert.equal(backup.attachments.length,0);
 const response=await fetch(ready.url+'/pc/');assert.equal(response.status,200);const html=await response.text();for(const [,asset]of html.matchAll(/(?:src|href)="(\/pc\/[^"#]+)"/g))assert.equal((await fetch(ready.url+asset)).status,200);
 checks.push('Fresh isolated instance: all 16 record collections and backup empty; PC page/assets served');
 child.stdin.write('shutdown\n');assert.equal((await exited)[0],0);checks.push('Bundled service shuts down normally');
}finally{if(child.exitCode===null){child.stdin.end();await exited;}}
const hashes=Object.fromEntries(await Promise.all(files.map(async f=>[path.relative(target,f).replaceAll('\\','/'),sha(await readFile(f))])));
const result={version,target,files:files.length,checks,emptyCounts:counts,personalDataAccessed:false,hashes};
await writeFile('reports/'+targetTag+'-verification.json',JSON.stringify(result,null,2));console.log(JSON.stringify({...result,hashes:undefined}));
