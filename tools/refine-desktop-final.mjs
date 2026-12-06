import {readFile,writeFile} from 'node:fs/promises';
const replace=(s,a,b)=>{if(!s.includes(a))throw Error('Missing edit anchor: '+a.slice(0,80));return s.replace(a,b);};
let app=await readFile('src/App.jsx','utf8');
app=replace(app,"  const phases = list(state, 'phases');\n  if (!tasks.length)","  const phases = list(state, 'phases'),categoryColors = new Map(categoryCatalog(state,{includeArchived:true}).map(c=>[c.name,c.color]));\n  if (!tasks.length)");
app=app.replaceAll("categoryCatalog(state,{includeArchived:true}).find(c=>c.name===task.subject)?.color","categoryColors.get(task.subject)");
app=replace(app,'完整备份包含记录、附件与平板尚未发送的内容','完整备份包含任务、计划、心情、成长记录与附件');
app=replace(app,'修改站点地址、重新安装或清理浏览器前，先下载一份完整备份。导入前会展示记录数量。','换电脑或升级前，先下载一份完整备份。导入前会展示记录数量。');
app=replace(app,'密钥只保存在 PC，不加入普通备份或平板同步','密钥只保存在这台电脑，不加入普通数据备份');
app=replace(app,'平板未同步的记录只在当前设备。清理浏览器站点数据前，请先同步或导出完整备份。','任务和记录保存在本机数据文件夹中；这里显示的是界面缓存。重要记录请在“数据与备份”另存一份。');
app=app.replaceAll('PC 自动备份','自动保留备份');
await writeFile('src/App.jsx',app);
let recovery=await readFile('src/RecoveryControls.jsx','utf8');
recovery="import Select from './components/Select.jsx';\n"+recovery.replaceAll('<select ','<Select ').replaceAll('</select>','</Select>');
recovery=recovery.replaceAll("subject:'科目'","subject:'分类'").replaceAll('；恢复前强制保存当前完整副本，其他设备之后需要对账。','；恢复前会先保存当前完整副本。').replaceAll('配对和模型连接设置保留。其他设备仍保留自己的副本，之后须重新核对，避免旧记录意外回流。','模型连接设置保留。恢复前请先下载一份完整备份。');
await writeFile('src/RecoveryControls.jsx',recovery);
for(const file of ['package.json','package-lock.json']){const json=JSON.parse(await readFile(file,'utf8'));json.version='0.2.0';if(json.packages?.[''])json.packages[''].version='0.2.0';if(file==='package.json'){json.scripts['build:desktop']='node tools/build.mjs && node tools/package-desktop.mjs';}await writeFile(file,JSON.stringify(json,null,2)+'\n');}
let repo=await readFile('server/repository.mjs','utf8');repo=replace(repo,"version:'0.1.1'","version:'0.2.0'");await writeFile('server/repository.mjs',repo);
await writeFile('.gitignore',(await readFile('.gitignore','utf8'))+'\n.desktop-deps/\n');
