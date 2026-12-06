import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline';
import {randomUUID} from 'node:crypto';
import {copyFile,rename,rm,stat} from 'node:fs/promises';
import {createApp} from '../server/main.mjs';
import {serviceIdentity} from '../server/edition.mjs';
import {acquireProfileWriter} from '../server/profile-writer.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),args=process.argv.slice(2);
const arg=(name,fallback)=>{const i=args.indexOf('--'+name);return i<0?fallback:args[i+1];};
const identity=serviceIdentity(new URL('../',import.meta.url));
const instanceId=arg('instance-id');
const releaseId=arg('release-id'),profileId=arg('profile-id');
if((releaseId||profileId)&& (identity.edition!=='full'||!instanceId||!(/^[A-Za-z0-9_-]{1,80}$/).test(releaseId||'')||!(/^[A-Fa-f0-9]{64}$/).test(profileId||''))) {
  console.error('MENGYAN_ERROR INVALID_RELEASE_IDENTITY');
  process.exit(1);
}
// Formal test launches can preload a provider from outside the packaged tree.
const studySourceProvider=process.env.NODE_ENV==='test'?globalThis[Symbol.for('mengyan.study.test.source')]:undefined;
let writer,app;
let stopping=false;
async function initializeStudyDatabase(seed,directory){
  const database=path.join(directory,'mengyan.sqlite');
  try{await stat(database);return;}
  catch(error){if(error.code!=='ENOENT')throw error;}
  const staged=path.join(directory,`mengyan-seed-${randomUUID()}.tmp`);
  try{
    await copyFile(seed,staged);
    await rename(staged,database);
  }finally{await rm(staged,{force:true});}
}
const stop=async(code=0)=>{
  if(stopping)return;
  stopping=true;
  try{await app?.close();}catch(error){console.error('MENGYAN_ERROR '+(error.code||error.name));code=1;}
  try{writer?.close();}catch(error){console.error('MENGYAN_ERROR '+(error.code||error.name));code=1;}
  process.exit(code);
};
try{
  writer=acquireProfileWriter(arg('data-dir',path.join(root,'data')));
  const seed=arg('seed-db');
  if(seed&&identity.edition==='study')await initializeStudyDatabase(seed,writer.directory);
  app=createApp({
    ...identity,instanceId,dataDir:writer.directory,staticDir:arg('static-dir',path.join(root,'dist')),
    ...(releaseId?{launchIdentity:{releaseId,profileId}}:{}),
    studySourceProvider,
    requestShutdown:identity.edition==='study'&&instanceId?()=>console.log('MENGYAN_SHUTDOWN '+instanceId):undefined,
  });
  const address=await app.listen(Number(arg('port',identity.edition==='study'?'4339':'4319')),'127.0.0.1');
  console.log('MENGYAN_READY '+JSON.stringify({...address,...app.health(),pid:process.pid}));
}
catch(error){console.error('MENGYAN_ERROR '+(error.code||error.message));await stop(1);}
const input=createInterface({input:process.stdin});input.on('line',line=>{if(line.trim()==='shutdown')void stop();});input.on('close',()=>void stop());
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>void stop());
