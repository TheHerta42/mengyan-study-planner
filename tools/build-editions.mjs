import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {access,copyFile,mkdir,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {editionAliases,editionDefinitions} from './editions.mjs';
import {reactAliases} from './dependencies.mjs';

const commonFiles=[
  'desktop/service.mjs',
  'server/main.mjs','server/edition.mjs','server/repository.mjs','server/profile-writer.mjs','server/ai.mjs',
  'server/study-turns.mjs','server/proposals.mjs','server/ai-credentials.mjs',
  'server/study-sources.mjs','server/study-evidence.mjs','server/study-steps.mjs','server/study-reviews.mjs',
  'server/study-original.mjs','server/study-plans.mjs','server/study-memory.mjs','server/study-timing.mjs',
  'server/study-bank.mjs','server/study-bank-store.mjs','server/study-bank-source.mjs','server/study-bank-legacy.mjs',
  'shared/study-review.mjs',
  'shared/domain.mjs','shared/organization.mjs','shared/intent.mjs','shared/calendar.mjs','shared/migration.mjs',
];
const fullFiles=['server/companion-routes.mjs','server/companion-context.mjs','server/companion-daily.mjs'];
const browserAssets=['icon.svg','icon-192.png','icon-512.png','original/hero-bg-light.jpg','original/hero-bg-dark.jpg','original/avatar-default.png'];
const licenses=['Node','react','react-dom','scheduler','lucide-react'].map(name=>`third-party/${name}-LICENSE.txt`);
const companionModule=/(?:^|\/)(?:Companion\.jsx|BiliPanel\.jsx|companion-context\.js|companion-state\.mjs|companion\.css|bili-settings\.mjs)$/i;

function parseArgs(args) {
  const values=new Map();
  for(let index=0;index<args.length;index+=2){
    const flag=args[index];
    const value=args[index+1];
    if(!['--edition','--run-id','--desktop-build-info','--output-root'].includes(flag)||values.has(flag)||!value)throw new Error(`Invalid build option: ${flag}`);
    values.set(flag,value);
  }
  const edition=values.get('--edition');
  if(!['study','full','all'].includes(edition))throw new Error('Use --edition study, full, or all.');
  const runId=values.get('--run-id')||`v3-${new Date().toISOString().replace(/[:.]/g,'-')}`;
  if(!/^[0-9A-Za-z_-]{1,80}$/.test(runId))throw new Error('Invalid --run-id.');
  const buildInfo=values.get('--desktop-build-info');
  if(buildInfo!==undefined&&(edition!=='full'||!['on','off'].includes(buildInfo)))throw new Error('--desktop-build-info accepts on or off for --edition full.');
  return {editions:edition==='all'?['study','full']:[edition],runId,desktopBuildInfo:buildInfo!=='off',outputDirectory:values.get('--output-root')};
}

const unix=relative=>relative.split(path.sep).join('/');
function sourceName(root,id) {
  if(id.startsWith('\0')){
    const name=id.slice(1);
    return path.isAbsolute(name)?unix(path.relative(root,name)):name;
  }
  return unix(path.relative(root,id.split('?')[0]));
}

function graphPlugin(root,chunks) {
  return {
    name:'mengyan-renderer-graph',
    generateBundle(_options,bundle){
      for(const chunk of Object.values(bundle)){
        if(chunk.type!=='chunk')continue;
        chunks.push({
          file:chunk.fileName,
          entry:chunk.isEntry,
          imports:[...chunk.imports,...chunk.dynamicImports],
          modules:Object.keys(chunk.modules).map(id=>sourceName(root,id)).sort(),
        });
      }
    },
  };
}

async function fileList(directory,prefix='') {
  const entries=await readdir(directory,{withFileTypes:true});
  const files=[];
  for(const entry of entries){
    const relative=prefix+entry.name;
    if(entry.isDirectory())files.push(...await fileList(path.join(directory,entry.name),relative+'/'));
    else if(entry.isFile())files.push(relative);
    else throw new Error(`Unexpected package entry: ${relative}`);
  }
  return files.sort();
}

async function sha256(file) {
  const hash=createHash('sha256');
  for await(const bytes of createReadStream(file))hash.update(bytes);
  return hash.digest('hex');
}

function inside(parent,target) {
  const relative=path.relative(parent,target);
  return relative!==''&&!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative);
}

async function copy(root,target,relative,destination=relative) {
  const file=path.join(target,destination);
  await mkdir(path.dirname(file),{recursive:true});
  await copyFile(path.join(root,relative),file);
}

async function publish(stage,target) {
  // A Windows scanner may hold a newly copied executable briefly.
  for(let attempt=0;;attempt++){
    try{await rename(stage,target);return;}
    catch(error){
      if(attempt===5||!['EPERM','EACCES','EBUSY'].includes(error.code))throw error;
      await delay(150*2**attempt);
    }
  }
}

// All local service dependencies must be listed. An omitted dynamic import would otherwise
// only fail after packaging, when the user first calls the affected route.
async function serviceGraph(root,files,edition) {
  const selected=new Set(files);
  const graph={};
  const localModule=/(?:\b(?:import|require)\s*\(\s*|\bfrom\s+|\bimport\s+)["'](\.[^"']+)["']/g;
  for(const file of files){
    const source=await readFile(path.join(root,file),'utf8');
    const dependencies=[...source.matchAll(localModule)].map(match=>path.posix.normalize(path.posix.join(path.posix.dirname(file),match[1])));
    graph[file]=[...new Set(dependencies)].filter(module=>edition!=='study'||module!=='server/companion-routes.mjs');
    for(const dependency of graph[file])if(!selected.has(dependency))throw new Error(`Runtime module is missing from the ${edition} allowlist: ${file} → ${dependency}`);
  }
  return graph;
}

export async function buildEditions({root,args,build,react}) {
  if(process.platform!=='win32'||process.arch!=='x64')throw new Error('The V3 package build requires Windows x64.');
  const {editions,runId,desktopBuildInfo,outputDirectory}=parseArgs(args);
  const runtimeFile='runtime/node.exe';
  const runtimeHash=await sha256(path.join(root,runtimeFile));
  if(runtimeHash!==await sha256(process.execPath))throw new Error('Build with the same Node binary as runtime/node.exe so its measured version is valid.');
  const outputRoot=path.resolve(root,outputDirectory || '../build/v3',runId);
  await mkdir(outputRoot,{recursive:true});
  for(const edition of editions){
    const target=path.join(outputRoot,edition);
    const stage=path.join(outputRoot,`.${edition}-${randomUUID()}`);
    if(!inside(outputRoot,target)||!inside(outputRoot,stage))throw new Error('Unsafe build destination.');
    try{await access(target);throw new Error(`Choose a new --run-id. Target exists: ${target}`);}
    catch(error){if(error.code!=='ENOENT')throw error;}
    await mkdir(stage);
    try {
      const full=edition==='full';
      const serviceFiles=full?[...commonFiles,...fullFiles]:commonFiles;
      const services=await serviceGraph(root,serviceFiles,edition);
      const chunks=[];
      // Keep the native renderer's larger entry below the Windows esbuild temp-file threshold.
      const rollupOptions=full?{output:{manualChunks:{react:['react','react-dom/client']}}}:undefined;
      await build({
        root,mode:full?'pc':'study',base:'/pc/',configFile:false,publicDir:false,
        plugins:[react(),graphPlugin(root,chunks)],define:editionDefinitions(edition,{desktopBuildInfo:full&&desktopBuildInfo}),
        resolve:{alias:[...editionAliases(root,edition),...reactAliases()]},
        build:{outDir:path.join(stage,'dist','pc'),emptyOutDir:false,rollupOptions},
      });
      if(!full&&chunks.some(chunk=>chunk.modules.some(name=>companionModule.test(name))))throw new Error('Study build contains a companion or Bilibili renderer module.');
      for(const file of browserAssets)await copy(root,stage,`public/${file}`,`dist/pc/${file}`);
      for(const file of [...serviceFiles,...licenses])await copy(root,stage,file);
      await copy(root,stage,runtimeFile);
      if(!full){
        await copy(root,stage,'desktop/Start-Study.cmd','Start-Study.cmd');
        const guard=process.env.MENGYAN_BUILD_RUNTIME_GUARD||path.resolve(root,'desktop/RuntimeGuard.exe');
        await copyFile(path.resolve(guard),path.join(stage,'desktop','RuntimeGuard.exe'));
        const launcher=await readFile(path.join(root,'desktop','StudyLauncher.ps1'),'utf8');
        // Windows PowerShell 5.1 needs a BOM for the Chinese launch diagnostics.
        await writeFile(path.join(stage,'desktop','StudyLauncher.ps1'),'\ufeff'+launcher);
      }
      const files={};
      for(const file of await fileList(stage))files[file]=await sha256(path.join(stage,file));
      const buildId=`${edition}-${createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0,24)}`;
      await writeFile(path.join(stage,'edition.json'),JSON.stringify({edition,buildId},null,2)+'\n');
      files['edition.json']=await sha256(path.join(stage,'edition.json'));
      const manifest={
        edition,buildId,runId,includesUserData:false,
        entry:full?'梦研.cmd (existing Electron host, MENGYAN_FULL_PACKAGE points here)':'Start-Study.cmd',
        existingHost:full?{
          runtime:['runtime/electron','runtime/python','runtime/dependencies','runtime/ffmpeg','runtime/models'],
          notices:['runtime/electron/LICENSE','runtime/electron/LICENSES.chromium.html','runtime/python/LICENSE.txt','runtime/dependencies/*dist-info/licenses'],
          integration:['desktop','backend','integrations','vendor/dsh-bili-whale'],
        }:null,
        runtime:{name:'Node.js',version:process.version,platform:`${process.platform}-${process.arch}`,file:runtimeFile},
        licenses,
        renderer:{entry:'src/main.jsx',root:'src/App.jsx',chunks},
        services,
        routes:{pc:'/pc/',health:'/api/v1/health',learningChat:'/api/v1/ai/chat',companion:full,desktopShutdown:!full},
        files,
      };
      await writeFile(path.join(stage,'package-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
      await publish(stage,target);
      console.log(JSON.stringify({edition,buildId,target,files:Object.keys(files).length}));
    } catch(error) {
      await rm(stage,{recursive:true,force:true,maxRetries:4,retryDelay:150});
      throw error;
    }
  }
}
