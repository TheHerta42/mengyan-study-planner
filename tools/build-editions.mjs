import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {copyFile,lstat,mkdir,mkdtemp,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {dependency} from './dependencies.mjs';

const rendererEntry='src/judge/entry.js';
const rendererRoot='src/judge/index.html';
const browserAssets=[
  'icon.svg','icon-192.png','icon-512.png',
  'original/hero-bg-light.jpg','original/hero-bg-dark.jpg','original/avatar-default.png',
];
const licenses=['Node','react','react-dom','scheduler','lucide-react'].map(name=>`third-party/${name}-LICENSE.txt`);
const serviceFiles=[
  'desktop/service.mjs',
  'server/main.mjs','server/edition.mjs','server/repository.mjs','server/profile-writer.mjs','server/ai.mjs',
  'server/study-turns.mjs','server/proposals.mjs','server/ai-credentials.mjs','server/judge-seed.mjs',
  'server/study-sources.mjs','server/study-evidence.mjs','server/study-steps.mjs','server/study-reviews.mjs',
  'server/study-original.mjs','server/study-plans.mjs','server/study-memory.mjs','server/study-timing.mjs',
  'server/study-bank.mjs','server/study-bank-store.mjs','server/study-bank-source.mjs','server/study-bank-legacy.mjs',
  'shared/study-review.mjs',
  'shared/domain.mjs','shared/organization.mjs','shared/intent.mjs','shared/calendar.mjs','shared/migration.mjs',
];
const packageDocs=[
  'README.md','readme.txt',
  'docs/梦研学习规划-产品说明计划书.md','docs/梦研学习规划-项目阐述.md',
];
const runtimeFile='runtime/node.exe';
const webBuildMarker='.mengyan-study-web';

async function copyTo(source,destination){
  await mkdir(path.dirname(destination),{recursive:true});
  await copyFile(source,destination);
}

async function entries(directory){
  const list=await readdir(directory,{withFileTypes:true,recursive:true});
  return list.filter(entry=>entry.isFile()).map(entry=>{
    return path.relative(directory,path.join(entry.parentPath,entry.name)).split(path.sep).join('/');
  }).sort();
}

async function sha256(file){
  const hash=createHash('sha256');
  for await(const bytes of createReadStream(file))hash.update(bytes);
  return hash.digest('hex');
}

async function status(file){
  try{return await lstat(file);}
  catch(error){if(error.code!=='ENOENT')throw error;return null;}
}

async function buildRenderer(root,destination){
  const {build}=await dependency('vite');
  const chunks=[];
  await build({
    root:path.dirname(path.join(root,rendererRoot)),mode:'study',base:'/pc/',configFile:false,publicDir:false,
    plugins:[{
      name:'mengyan-study-renderer-graph',
      generateBundle(_options,bundle){
        for(const chunk of Object.values(bundle)){
          if(chunk.type!=='chunk')continue;
          chunks.push({
            file:chunk.fileName,entry:chunk.isEntry,imports:[...chunk.imports,...chunk.dynamicImports],
            modules:[...new Set(Object.keys(chunk.modules).map(id=>{
              const filename=id.replace(/^\0/,'').split('?')[0];
              return path.isAbsolute(filename)?path.relative(root,filename).split(path.sep).join('/'):filename;
            }))].sort(),
          });
        }
      },
    }],
    build:{outDir:destination,emptyOutDir:false},
  });
  for(const file of browserAssets)await copyTo(path.join(root,'public',file),path.join(destination,file));
  return {entry:rendererEntry,root:rendererRoot,chunks};
}

export async function buildStudyWeb({root,outputRoot='build/study-web'}){
  const output=path.resolve(root,outputRoot);
  const target=path.join(output,'pc');
  await mkdir(output,{recursive:true});
  const previous=await status(target);
  if(previous&&(!previous.isDirectory()||!(await status(path.join(target,webBuildMarker)))?.isFile())){
    throw new Error(`输出目录已存在且不是评委前端构建产物：${target}`);
  }

  const staging=await mkdtemp(path.join(output,'.study-web-'));
  const next=path.join(staging,'pc');
  const backup=path.join(staging,'previous');
  let keepBackup=false;
  try{
    await buildRenderer(root,next);
    await writeFile(path.join(next,webBuildMarker),'mengyan-study-web\n');
    if(previous)await rename(target,backup);
    try{await rename(next,target);}
    catch(error){
      if(previous){
        try{await rename(backup,target);}
        catch(restoreError){
          keepBackup=true;
          throw new AggregateError([error,restoreError],`未能恢复上一次评委前端，备份目录：${backup}`);
        }
      }
      throw error;
    }
  }finally{
    if(!keepBackup)await rm(staging,{recursive:true,force:true});
  }
  console.log(`评委前端：${target}`);
  return target;
}

// Detect omitted local server dependencies before creating a package.
async function serviceGraph(root){
  const selected=new Set(serviceFiles);
  const graph={};
  const localModule=/(?:\b(?:import|require)\s*\(\s*|\bfrom\s+|\bimport\s+)["'](\.[^"']+)["']/g;
  for(const file of serviceFiles){
    const source=await readFile(path.join(root,file),'utf8');
    const dependencies=[...source.matchAll(localModule)].map(match=>path.posix.normalize(path.posix.join(path.posix.dirname(file),match[1])));
    graph[file]=[...new Set(dependencies)].filter(module=>module!=='server/companion-routes.mjs');
    for(const dependency of graph[file]){
      if(!selected.has(dependency))throw new Error(`评委版服务依赖未打包：${file} → ${dependency}`);
    }
  }
  return graph;
}

export async function buildStudyPackage({
  root,outputRoot='build/packages',runtime=process.execPath,
  runId=`study-${new Date().toISOString().replace(/[:.]/g,'-')}`,
}){
  if(process.platform!=='win32'||process.arch!=='x64')throw new Error('Windows 便携包须在 Windows x64 上构建。');
  if(!/^[A-Za-z0-9_-]{1,80}$/.test(runId))throw new Error('构建编号只能包含字母、数字、下划线和连字符。');
  const sourceRuntime=path.resolve(runtime);
  if(await sha256(sourceRuntime)!==await sha256(process.execPath)){
    throw new Error('请用 --runtime 指向当前执行构建的 Node.js 二进制，确保随包运行时的版本正确。');
  }

  const output=path.resolve(root,outputRoot,runId);
  const target=path.join(output,'study');
  if(await status(target))throw new Error(`输出已存在，请修改构建编号：${target}`);
  await mkdir(output,{recursive:true});
  const staging=await mkdtemp(path.join(output,'.study-'));
  try{
    const services=await serviceGraph(root);
    const renderer=await buildRenderer(root,path.join(staging,'dist','pc'));
    for(const file of [...serviceFiles,...licenses,...packageDocs,'Start-Study.cmd','desktop/StudyLauncher.ps1','desktop/RuntimeGuard.exe']){
      await copyTo(path.join(root,file),path.join(staging,file));
    }
    await copyTo(sourceRuntime,path.join(staging,runtimeFile));
    await copyTo(path.join(root,'fixtures/judge/mengyan.sqlite'),path.join(staging,'profile/data/mengyan.sqlite'));

    const files={};
    for(const file of await entries(staging))files[file]=await sha256(path.join(staging,file));
    const buildId=`study-${createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0,24)}`;
    await writeFile(path.join(staging,'edition.json'),JSON.stringify({edition:'study',buildId},null,2)+'\n');
    files['edition.json']=await sha256(path.join(staging,'edition.json'));
    const manifest={
      edition:'study',buildId,runId,includesUserData:false,includesDemoData:true,
      entry:'Start-Study.cmd',
      runtime:{name:'Node.js',version:process.version,platform:`${process.platform}-${process.arch}`,file:runtimeFile},
      licenses,renderer,services,
      routes:{pc:'/pc/',health:'/api/v1/health',learningChat:'/api/v1/ai/chat',companion:false,desktopShutdown:true},
      files,
    };
    await writeFile(path.join(staging,'package-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
    await rename(staging,target);
    console.log(JSON.stringify({edition:'study',buildId,target,files:Object.keys(files).length}));
    return target;
  }finally{
    await rm(staging,{recursive:true,force:true});
  }
}
