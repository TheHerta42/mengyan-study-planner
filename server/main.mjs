import http from 'node:http';
import https from 'node:https';
import { readFileSync, existsSync, statSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Repository, ServiceError } from './repository.mjs';
import { statistics } from '../shared/domain.mjs';
import { serviceIdentity } from './edition.mjs';
import { StudyEvidenceError } from './study-evidence.mjs';
import { isStudyQuestionReview } from '../shared/study-review.mjs';
import { ensureJudgeDeviceSeeded } from './judge-seed.mjs';

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const PACKAGE_IDENTITY=serviceIdentity(new URL('../',import.meta.url));
const require=createRequire(import.meta.url);
const SHUTDOWN_GRACE_MS=3000;
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.webmanifest':'application/manifest+json','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.svg':'image/svg+xml','.webp':'image/webp','.ico':'image/x-icon','.woff2':'font/woff2','.mp3':'audio/mpeg','.wav':'audio/wav'};
const loopback=address=>['127.0.0.1','::1','::ffff:127.0.0.1'].includes(address);

function json(response,status,data) {
  const buffer=Buffer.from(JSON.stringify(data));
  response.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Content-Length':buffer.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});response.end(buffer);
}
function body(request,limit=2*1024*1024) {
  return new Promise((resolve,reject)=>{
    const aborted=()=>reject(new ServiceError('请求已中断。','ABORTED',400));
    if(request.destroyed||request.aborted){aborted();return;}
    let bytes=0;const chunks=[];
    request.on('data',chunk=>{bytes+=chunk.length;if(bytes>limit){reject(new ServiceError('提交内容过大。','BODY_TOO_LARGE',413));request.resume();}else chunks.push(chunk);});
    request.on('end',()=>resolve(Buffer.concat(chunks)));request.on('error',reject);request.on('aborted',aborted);
  });
}
async function jsonBody(request,limit) {
  const bytes=await body(request,limit);
  try { const result=bytes.length?JSON.parse(bytes.toString('utf8')):{};if(!result||typeof result!=='object'||Array.isArray(result))throw new Error();return result; }
  catch { throw new ServiceError('提交的 JSON 无法读取。','INVALID_JSON',400); }
}

export function createApp(options={}) {
  if(!!options.tlsKey!==!!options.tlsCert)throw new ServiceError('HTTPS 必须同时提供证书与私钥。');
  const edition=options.edition||PACKAGE_IDENTITY.edition;
  if(!['study','full'].includes(edition))throw new ServiceError('版本标识无效。','INVALID_EDITION');
  const buildId=options.buildId||PACKAGE_IDENTITY.buildId;
  const instanceId=options.instanceId||randomUUID();
  const canOpenOriginal=edition==='study' && (process.platform==='win32' || typeof options.openStudyOriginal==='function');
  const features={studyChat:2,studyQuestionReview:1,...(canOpenOriginal ? {openStudyOriginal:1} : {}),...(edition==='full'?{companionContext:true,nativeCompanion:true,companionDaily:1}:{}),...(edition==='study'&&options.requestShutdown?{desktopShutdown:1}:{})};
  const companionRoutes=edition==='full'?require('./companion-routes.mjs').createCompanionRoutes():null;
  const dataDir=options.dataDir||path.join(ROOT,'data');
  const repository=new Repository(dataDir);
  if(edition==='study')require('./study-bank-store.mjs').setupBankStore(repository);
  const studyTiming=edition==='study' ? require('./study-timing.mjs').createStudyTiming(repository,options.studyClock) : null;
  const timingTimer=studyTiming ? setInterval(()=>{
    try { studyTiming.sweep(); }
    catch(error) { console.error('[mengyan] 时效约定将在下一次启动或空闲时重查。',error.code||error.name); }
  },options.studyTimingIntervalMs??60000) : null;
  timingTimer?.unref();
  let launchIdentity;
  if(options.launchIdentity){
    const actualDataDir=realpathSync.native(dataDir);
    const canonical=process.platform==='win32'?actualDataDir.toLowerCase():actualDataDir;
    launchIdentity={releaseId:options.launchIdentity.releaseId,profileId:options.launchIdentity.profileId,
      dataIdentity:createHash('sha256').update(canonical,'utf8').digest('hex')};
  }
  const staticDir=path.resolve(options.staticDir||path.join(ROOT,'dist'));
  const allowedOrigins=new Set(options.allowedOrigins||[]);
  const activeRequests=new Set();
  const sockets=new Set();
  let server,backupTimer,closing=false,closePromise;
  function health(){return {...repository.health(),edition,buildId,instanceId,closing,features,...launchIdentity};}
  function flushBackup(){try{repository.automaticBackup();}catch(error){console.error('[mengyan] 自动备份失败，数据库记录仍已保存。',error.code||error.name);}}
  function scheduleBackup(){if(backupTimer)clearTimeout(backupTimer);backupTimer=setTimeout(flushBackup,2000);backupTimer.unref();}
  const periodicBackup=setInterval(flushBackup,15*60_000);periodicBackup.unref();
  function origin(request,required=false) {
    const incoming=request.headers.origin;
    if(!incoming) { if(required)throw new ServiceError('此操作必须来自本机应用页面。','ORIGIN_REQUIRED',403);return; }
    let candidate;
    try { candidate=new URL(incoming); }
    catch {throw new ServiceError('请求来源无效。','ORIGIN_DENIED',403);}
    const scheme=request.socket.encrypted?'https:':'http:';
    if(candidate.origin!==`${scheme}//${request.headers.host}`&&!allowedOrigins.has(candidate.origin))throw new ServiceError('拒绝其他网站发起的数据修改。','ORIGIN_DENIED',403);
  }
  function local(request,device) {
    if(!loopback(request.socket.remoteAddress)||!device.isLocal)throw new ServiceError('请在 PC 本机打开此操作。','LOCAL_ONLY',403);
  }
  async function handle(request,response) {
    response.setHeader('X-Content-Type-Options','nosniff');
    response.setHeader('Referrer-Policy','same-origin');
    try {
      let url;
      try {url=new URL(request.url,`${request.socket.encrypted?'https':'http'}://${request.headers.host||'localhost'}`);}
      catch {throw new ServiceError('地址无效。');}
      let pathname;try{pathname=decodeURIComponent(url.pathname);}catch{throw new ServiceError('地址编码无效。');}
      if(edition==='study'&&request.headers.host!==`127.0.0.1:${request.socket.localPort}`)throw new ServiceError('请从学习版的本机启动地址打开。','LOCAL_ONLY',403);
      if(pathname.startsWith('/api/')) {
        if(!['GET','HEAD','POST','PUT','DELETE'].includes(request.method))throw new ServiceError('不支持此请求方法。','METHOD_NOT_ALLOWED',405);
        if(!['GET','HEAD'].includes(request.method))origin(request,true);
        const route=pathname.slice('/api/v1'.length);
        if(!pathname.startsWith('/api/v1/'))throw new ServiceError('接口不存在。','NOT_FOUND',404);
        if(route==='/health'&&request.method==='GET')return json(response,200,health());
        if(edition==='study'&&route.startsWith('/companion/'))throw new ServiceError('接口不存在。','NOT_FOUND',404);
        if(route==='/pair/local'&&request.method==='POST') {
          origin(request,true);
          const incoming=new URL(request.headers.origin);
          if(!loopback(request.socket.remoteAddress)||!['localhost','127.0.0.1','[::1]'].includes(incoming.hostname))throw new ServiceError('仅能在 PC 本机完成本机授权。','LOCAL_ONLY',403);
          const created=repository.createDevice('本机 PC',true);
          if(edition==='study')ensureJudgeDeviceSeeded(repository,created.deviceId);
          return json(response,200,created);
        }
        if(route==='/pair'&&request.method==='POST') {
          const input=await jsonBody(request);
          return json(response,200,repository.pair(input.code,input.name,request.socket.remoteAddress));
        }
        const token=request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1];
        const device=repository.authenticate(token);
        if(route.startsWith('/companion/')&&companionRoutes&&await companionRoutes({route,request,response,repository,device,url,local,json,jsonBody}))return;
        if(route==='/desktop/shutdown'&&request.method==='POST'&&edition==='study'&&options.requestShutdown){
          local(request,device);
          if(!closing){
            closing=true;
            const notify=()=>{
              response.off('finish',notify);
              response.off('close',notify);
              options.requestShutdown();
            };
            response.once('finish',notify);
            response.once('close',notify);
          }
          return json(response,202,{status:'closing',instanceId});
        }
        if(route==='/pair/code'&&request.method==='GET'){local(request,device);return json(response,200,repository.pairCode());}
        if(route==='/devices'&&request.method==='GET'){local(request,device);return json(response,200,{devices:repository.devices()});}
        if(route==='/settings/server'&&request.method==='GET'){local(request,device);return json(response,200,repository.serverSettings());}
        if(route==='/settings/server'&&request.method==='PUT'){local(request,device);const result=repository.saveServerSettings(await jsonBody(request));scheduleBackup();return json(response,200,result);}
        if(route.startsWith('/devices/')&&request.method==='DELETE'){local(request,device);return json(response,200,repository.revokeDevice(route.slice('/devices/'.length)));}
        if(route==='/bootstrap'&&request.method==='GET')return json(response,200,repository.bootstrap(device.deviceId));
        if((route==='/commands'||route==='/sync/push')&&request.method==='POST') {
          const input=await jsonBody(request,8*1024*1024);
          const result=repository.push(input.commands,device.deviceId,input.serverEpoch);scheduleBackup();return json(response,200,result);
        }
        if(route==='/sync/pull'&&request.method==='GET') {
          repository.assertEpoch(url.searchParams.get('epoch'));
          return json(response,200,repository.pull(Number(url.searchParams.get('after')||0),Number(url.searchParams.get('limit')||300),device.deviceId));
        }
        if(route==='/sync/ack'&&request.method==='POST') {
          const input=await jsonBody(request);repository.assertEpoch(input.serverEpoch);
          return json(response,200,repository.ack(device.deviceId,input.seq));
        }
        if(route.startsWith('/operations/')&&request.method==='GET') {
          const id=route.slice('/operations/'.length),receipt=repository.operation(id);
          if(!receipt||repository.operationOwner(id)!==device.deviceId)throw new ServiceError('找不到操作回执。','NOT_FOUND',404);
          return json(response,200,repository.publicReceipt(receipt,device.deviceId));
        }
        if(route==='/conflicts'&&request.method==='GET')return json(response,200,{conflicts:repository.conflicts(device.deviceId)});
        const resolution=route.match(/^\/conflicts\/([a-zA-Z0-9:_-]+)\/resolve$/);
        if(resolution&&request.method==='POST'){const result=repository.resolveConflict(resolution[1],await jsonBody(request),device.deviceId);scheduleBackup();return json(response,200,result);}
        if(route==='/stats'&&request.method==='GET')return json(response,200,{...statistics(repository.snapshot(),{start:url.searchParams.get('start')||undefined,end:url.searchParams.get('end')||undefined,timezone:url.searchParams.get('timezone')||undefined}),asOfSeq:repository.seq(),statsVersion:1});
        const attachment=route.match(/^\/attachments\/([a-f0-9]{64})$/);
        if(attachment&&request.method==='PUT')return json(response,200,repository.putAttachment(attachment[1],await body(request,100*1024*1024),request.headers['content-type']));
        if(attachment&&request.method==='GET') {
          const content=repository.attachment(attachment[1]);
          const safeInline=/^(image\/(png|jpeg|gif|webp|avif)|audio\/(mpeg|wav|ogg|webm|mp4))$/.test(content.mime);
          response.writeHead(200,{'Content-Type':content.mime,'Content-Length':content.buffer.length,'Cache-Control':'private, max-age=86400','Content-Disposition':`${safeInline?'inline':'attachment'}; filename="${attachment[1]}"`,'Content-Security-Policy':"sandbox; default-src 'none'"});return response.end(content.buffer);
        }
        if(route==='/backup'&&request.method==='POST')return json(response,200,repository.backup(edition==='study'?device.deviceId:undefined));
        if(route==='/reset'&&request.method==='POST'){local(request,device);const input=await jsonBody(request);return json(response,200,repository.resetAll(input.confirmation));}
        if(route==='/recovery/preview'&&request.method==='POST'){
          const input=await jsonBody(request,250*1024*1024),backup=input.backup||input;
          if(edition==='study'&&backup.studyBank?.rows?.length)local(request,device);
          return json(response,200,repository.previewRecovery(backup,device.deviceId));
        }
        if(route==='/recovery/commit'&&request.method==='POST'){const result=repository.commitRecovery(await jsonBody(request,4*1024*1024),device.deviceId);scheduleBackup();return json(response,200,result);}
        if(route==='/import/preview'&&request.method==='POST'){local(request,device);const input=await jsonBody(request,250*1024*1024);return json(response,200,repository.previewImport(input.backup||input,device.deviceId));}
        if(route==='/import/commit'&&request.method==='POST'){local(request,device);const result=repository.commitImport(await jsonBody(request),device.deviceId,true);scheduleBackup();return json(response,200,result);}
        if(edition==='study' && (route==='/study/bank'||route.startsWith('/study/bank/'))){
          local(request,device);
          ensureJudgeDeviceSeeded(repository,device.deviceId);
          const {handleStudyBank}=await import('./study-bank.mjs');
          const requestModel=async payload=>{
            const {requestStudyMemoryModel}=await import('./ai.mjs');
            return requestStudyMemoryModel(repository,payload,response);
          };
          return await handleStudyBank({route,request,response,repository,device,json,jsonBody,scheduleBackup,
            requestModel:options.studyBankModel||requestModel,readLink:options.studyBankReadLink});
        }
        if(edition==='study' && route==='/study/memory/timing'){
          local(request,device);
          return await studyTiming.handle({request,response,device,url,json,jsonBody});
        }
        if(edition==='study' && route.startsWith('/study/memory/')){
          local(request,device);
          const {handleStudyMemory}=await import('./study-memory.mjs');
          const requestModel=async payload=>{
            const {requestStudyMemoryModel}=await import('./ai.mjs');
            return requestStudyMemoryModel(repository,payload,response);
          };
          return await handleStudyMemory({route,request,response,repository,device,url,json,jsonBody,scheduleBackup,requestModel});
        }
        if(edition==='study'&&(route==='/study/plans'||route.startsWith('/study/plans/'))){
          ensureJudgeDeviceSeeded(repository,device.deviceId);
          const {handleStudyPlans}=await import('./study-plans.mjs');
          return await handleStudyPlans({route,request,response,repository,device,url,json,jsonBody,scheduleBackup});
        }
        const studyReview=route.match(/^\/study\/reviews\/([a-zA-Z0-9:_-]{1,160})$/);
        if(studyReview&&request.method==='GET'){
          const review=repository.record('reviews',studyReview[1]);
          if(!review||review.deletedAt||!isStudyQuestionReview(review.snapshot)||(edition==='study'&&repository.isForeignStudyRecord('reviews',review,device.deviceId)))throw new ServiceError('题目复盘不存在。','NOT_FOUND',404);
          return json(response,200,repository.publicRecord('reviews',review,device.deviceId));
        }
        if(canOpenOriginal && route==='/study/sources/open-original' && request.method==='POST'){
          local(request,device);
          const {openArchivedOriginal}=await import('./study-sources.mjs');
          return json(response,200,await openArchivedOriginal(repository,device.deviceId,await jsonBody(request,512),options.openStudyOriginal));
        }
        if(route==='/study/questions/bind'||route==='/study/sources/search'||route==='/study/sources/history'){
          const {handleStudySources}=await import('./study-sources.mjs');
          return await handleStudySources({route,request,response,repository,device,json,jsonBody,studySourceProvider:options.studySourceProvider});
        }
        if(route==='/study/original-case'){
          const {handleStudyOriginalCase}=await import('./study-original.mjs');
          return await handleStudyOriginalCase({route,request,response,repository,device,json,jsonBody});
        }
        if(route==='/ai/proposals'||route.startsWith('/ai/proposals/')){
          const {handleAIProposals}=await import('./proposals.mjs');
          return await handleAIProposals({route,request,response,repository,device,url,json,jsonBody,scheduleBackup,proposalHooks:options.proposalHooks});
        }
        if(route.startsWith('/ai/')) {
          const {handleAI}=await import('./ai.mjs');
          return await handleAI({route,request,response,repository,device,local,json,jsonBody,edition,url});
        }
        throw new ServiceError('接口不存在。','NOT_FOUND',404);
      }
      if(!['GET','HEAD'].includes(request.method))throw new ServiceError('不支持此请求方法。','METHOD_NOT_ALLOWED',405);
      if(pathname==='/'){response.writeHead(302,{Location:'/pc/','Cache-Control':'no-store'});return response.end();}
      if(!pathname.startsWith('/pc/')&&!(edition==='full'&&pathname.startsWith('/tablet/')))throw new ServiceError('页面不存在。','NOT_FOUND',404);
      const target=path.resolve(staticDir,`.${pathname}`);
      if(!target.startsWith(staticDir+path.sep))throw new ServiceError('文件路径无效。','FORBIDDEN',403);
      let file=target;
      if(pathname.endsWith('/'))file=path.join(file,'index.html');
      if(!existsSync(file)||!statSync(file).isFile())throw new ServiceError('页面尚未构建或资源不存在。','NOT_FOUND',404);
      const extension=path.extname(file),buffer=readFileSync(file),isSW=path.basename(file)==='sw.js';
      response.writeHead(200,{'Content-Type':MIME[extension]||'application/octet-stream','Content-Length':buffer.length,'Cache-Control':extension==='.html'||isSW?'no-cache':'public, max-age=3600',...(isSW?{'Service-Worker-Allowed':'/tablet/'}:{})});
      response.end(request.method==='HEAD'?undefined:buffer);
    }catch(error) {
      if(response.destroyed)return;
      if(response.headersSent){response.destroy();return;}
      const expected=error instanceof ServiceError||error instanceof StudyEvidenceError||error.code==='VALIDATION',status=error.status||(expected?422:500);
      json(response,status,{code:error.code||'SERVER_ERROR',message:expected?error.message:'服务器处理失败，请重试并查看本机日志。',retryable:status>=500,details:error.details});
      if(status>=500)console.error('[mengyan]',error.code||error.name);
    }
  }
  function serve(request,response){
    const pending=handle(request,response);
    activeRequests.add(pending);
    const finished=()=>activeRequests.delete(pending);
    void pending.then(finished,error=>{
      finished();
      response.destroy();
      console.error('[mengyan]',error.code||error.name);
    });
  }
  server=options.tlsKey&&options.tlsCert?https.createServer({key:readFileSync(options.tlsKey),cert:readFileSync(options.tlsCert)},serve):http.createServer(serve);
  server.on('connection',socket=>{
    sockets.add(socket);
    socket.once('close',()=>sockets.delete(socket));
  });
  server.requestTimeout=120_000;server.headersTimeout=30_000;
  function drainServer(){
    if(!server.listening)return Promise.resolve();
    return new Promise((resolve,reject)=>{
      const force=setTimeout(()=>{
        server.closeAllConnections();
        // A browser can keep a TCP socket open before sending an HTTP request.
        for(const socket of sockets)socket.destroy();
      },SHUTDOWN_GRACE_MS);
      server.close(error=>{
        clearTimeout(force);
        if(error)reject(error);
        else resolve();
      });
      server.closeIdleConnections();
    });
  }
  return {
    server,repository,health,
    listen(port=options.port??4318,host=options.host||'127.0.0.1') {return new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,()=>{server.off('error',reject);const address=server.address();resolve({port:address.port,url:`${options.tlsKey?'https':'http'}://${host.includes(':')?`[${host}]`:host}:${address.port}`});});});},
    close() {
      closing=true;
      return closePromise??=(async()=>{
        clearInterval(periodicBackup);
        clearInterval(timingTimer);
        clearTimeout(backupTimer);
        try{await drainServer();}
        finally{
          // Closing a response aborts a provider call, whose handler may still update its turn receipt.
          await Promise.allSettled(activeRequests);
          clearTimeout(backupTimer);
          flushBackup();
          repository.close();
        }
      })();
    },
  };
}

if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url) {
  const args=process.argv.slice(2),get=(name,fallback)=>{const index=args.indexOf(`--${name}`);return index<0?fallback:args[index+1];};
  const app=createApp({dataDir:get('data-dir',path.join(ROOT,'data')),staticDir:get('static-dir',path.join(ROOT,'dist')),port:Number(get('port','4318')),host:get('host','127.0.0.1'),tlsKey:get('tls-key'),tlsCert:get('tls-cert'),allowedOrigins:args.flatMap((v,i)=>v==='--allowed-origin'?[args[i+1]]:[])});
  try {const address=await app.listen();console.log(`梦研服务已启动：${address.url}/pc/`);console.log(`平板入口：${address.url}/tablet/`);}
  catch(error){console.error(`启动失败：${error.message}`);process.exitCode=1;app.repository.close();}
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{await app.close();process.exit(0);});
}
