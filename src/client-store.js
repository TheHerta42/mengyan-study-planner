import {emptyState,applyCommand,getRecord,TABLES,validateState,normalizeState} from '../shared/domain.mjs';
import {previewLegacy} from '../shared/migration.mjs';
import {intentKey,sameCreateIntent} from '../shared/intent.mjs';
import {isStudyQuestionReview} from '../shared/study-review.mjs';
import {createStoreContextReporter} from '#mengyan-context-reporter';
import {freezeFocusFinish} from './focus-finish.mjs';
import {isStudyEdition} from './edition.js';

const mode=!isStudyEdition && (location.pathname.startsWith('/tablet')||new URLSearchParams(location.search).has('tablet'))?'tablet':'pc';
let storageNamespace=isStudyEdition?'study':mode;
const companionReporting=!isStudyEdition&&mode==='pc';
const studyPendingKey=chatId=>`studyTurn:${chatId}`;
const studyDraftKey=chatId=>`chatDraft:${chatId}`;
const studyWorkspaceKey=chatId=>`studyWorkspace:${chatId}`;
const emptyStudyWorkspace=()=>({activeId:null,drafts:{}});
const clone=value=>structuredClone(value);
const initial=()=>({base:emptyState(),outbox:[],local:{},auth:null,serverId:null,epoch:null,lastSeq:0,nextClientSeq:1,lastSync:null,uncertain:{}});
let db,bundle=initial(),started,channel,timer,syncPromise,swRegistration,retryTimer,contextTimer,disposed=false;
const listeners=new Set();
const reportContext=companionReporting?createStoreContextReporter({api,getBundle:()=>bundle}):null;
let flags={ready:false,mode,online:false,syncing:false,error:null,offlineReady:false,updateAvailable:false,needsReconcile:false};
let snapshot={...flags,state:emptyState(),pending:0,conflicts:[],paired:false,deviceId:null,lastSync:null};
function view(data){let state=clone(normalizeState(data.base));for(const item of data.outbox){if(['pending','conflict','blocked','rejected'].includes(item.status)){try{state=applyCommand(state,item.command,{now:item.command.occurredAt}).state;}catch{/* Preserve invalid command in outbox for recovery rather than delete it. */}}}return state;}
function publish(){snapshot={...flags,state:view(bundle),pending:bundle.outbox.filter(o=>o.status==='pending'||o.status==='blocked').length+Object.values(bundle.local.attachments||{}).filter(a=>!a.uploaded).length,conflicts:bundle.outbox.filter(o=>['conflict','rejected','blocked'].includes(o.status)).map(o=>({...o.conflict,id:o.conflict?.id||o.command.opId,command:o.command,status:o.status,error:o.error})),paired:!!bundle.auth,deviceId:bundle.auth?.deviceId||bundle.local.deviceId,lastSync:bundle.lastSync};for(const fn of listeners)fn();if(flags.ready)void reportContext?.();}
function openDB(namespace=storageNamespace){return new Promise((resolve,reject)=>{const r=indexedDB.open(`MengyanNext_${namespace}`,1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>{r.result.onversionchange=()=>r.result.close();resolve(r.result);};r.onerror=()=>reject(new Error('无法打开本地记录库：'+r.error?.message));r.onblocked=()=>reject(new Error('请关闭其他旧版梦研页面后重试'));});}
async function openProfileCache(){
  if(!isStudyEdition)return openDB();
  const health=await api('health');
  if(health.edition!=='study'||!health.serverId)throw new Error('无法识别当前学习档，请从学习版启动入口重开。');
  flags.openStudyOriginal=health.features?.openStudyOriginal===1;
  storageNamespace='study_'+health.serverId;
  const scoped=await openDB();
  // Earlier study builds shared one browser cache per port. Only its owning profile may inherit drafts.
  if(indexedDB.databases && (await indexedDB.databases()).some(row=>row.name==='MengyanNext_study')){
    const legacy=await openDB('study');
    try{
      const previous=await new Promise((resolve,reject)=>{
        const request=legacy.transaction('kv','readonly').objectStore('kv').get('bundle');
        request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
      });
      if(previous?.serverId===health.serverId && previous.epoch===health.serverEpoch){
        await new Promise((resolve,reject)=>{
          const tx=scoped.transaction('kv','readwrite'),records=tx.objectStore('kv');
          const current=records.getKey('bundle');
          current.onsuccess=()=>{if(current.result===undefined)records.put(previous,'bundle');};
          tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(tx.error);
        });
      }
    }finally{legacy.close();}
  }
  return scoped;
}
function read(){return new Promise((resolve,reject)=>{const tx=db.transaction('kv','readonly');let result;const r=tx.objectStore('kv').get('bundle');r.onsuccess=()=>{result=r.result||initial();};tx.oncomplete=()=>resolve(result);tx.onerror=tx.onabort=()=>reject(tx.error||new Error('读取失败'));});}
function mutate(fn){return new Promise((resolve,reject)=>{const tx=db.transaction('kv','readwrite');let next,result,error;const store=tx.objectStore('kv'),r=store.get('bundle');r.onsuccess=()=>{try{next=r.result||initial();next.base=normalizeState(next.base);result=fn(next);if(result?.then)throw new Error('本地事务不能包含网络等待');store.put(next,'bundle');}catch(e){error=e;tx.abort();}};tx.oncomplete=()=>{bundle=next;publish();channel?.postMessage('updated');resolve(result);};tx.onerror=tx.onabort=()=>reject(error||tx.error||new Error('本地保存失败，请检查剩余空间'));});}
async function api(path,options={}) {
  const abort=new AbortController(),timeout=setTimeout(()=>abort.abort(),options.timeout||15000);
  const headers=new Headers(options.headers||{});if(bundle.auth?.token)headers.set('Authorization',`Bearer ${bundle.auth.token}`);
  let body=options.body;if(body!==undefined&&!(body instanceof Blob)&&!(body instanceof ArrayBuffer)&&!(body instanceof Uint8Array)&&typeof body!=='string'){headers.set('Content-Type','application/json');body=JSON.stringify(body);}
  try {
    const signal=options.signal?AbortSignal.any([options.signal,abort.signal]):abort.signal;
    const response=await fetch('/api/v1/'+path,{...options,headers,body,signal,cache:'no-store'});
    if(!response.ok){let data;try{data=await response.json();}catch{data={message:`请求失败 (${response.status})`};}const error=new Error(data.message||data.error?.message||data.error||'请求失败');error.code=data.code||data.error?.code;error.status=response.status;error.details=data.details;throw error;}
    if(options.raw)return response;
    return await response.json();
  } catch(error){if(error.name==='AbortError'){const failure=new Error('连接超时，内容仍保留，请稍后重试');failure.code='TIMEOUT';throw failure;}if(error instanceof TypeError){const failure=new Error(mode==='tablet'?'暂时无法连接 PC，记录仍保存在平板，连接恢复后会继续同步。':'暂时无法连接本机服务，请启动服务后重试。');failure.code='NETWORK_UNREACHABLE';throw failure;}throw error;}
  finally{clearTimeout(timeout);}
}
function mergeChanges(state,changes){for(const c of changes){if(!TABLES.includes(c.entityType))throw new Error('服务器返回了未知数据表');const rows=state.collections[c.entityType],i=rows.findIndex(r=>r.id===c.record.id);if(i<0)rows.push(c.record);else if(c.record.revision>=rows[i].revision)rows[i]=c.record;}}
function makeCommand(data,type,action,payload,id,options={}){const target=id||crypto.randomUUID();const current=getRecord(view(data),type,target);const previous=[...data.outbox].reverse().find(o=>o.command.entityType===type&&o.command.entityId===target);const dependencies=previous?[previous.command.opId]:[];for(const[field,table]of [['phaseId','phases'],['weekGoalId','weekGoals'],['taskId','tasks']])if(payload[field]){const related=[...data.outbox].reverse().find(o=>o.command.entityType===table&&o.command.entityId===payload[field]);if(related)dependencies.push(related.command.opId);}const opId=options.fixedOpId||crypto.randomUUID();return {opId,deviceId:data.auth?.deviceId||data.local.deviceId,clientSeq:data.nextClientSeq++,entityType:type,entityId:target,action,baseRevision:options.expectedRevision??(current?.revision||0),dependsOn:[...new Set(dependencies)],changedFields:Object.keys(payload),payload,occurredAt:new Date().toISOString()};}
function reidentifyOutbox(data){const ids=new Map(data.outbox.map(o=>[o.command.opId,crypto.randomUUID()]));for(const o of data.outbox){const oldDependencies=o.command.dependsOn||[];if(oldDependencies.some(d=>!ids.has(d)))o.command.baseRevision=getRecord(data.base,o.command.entityType,o.command.entityId)?.revision||0;o.command.opId=ids.get(o.command.opId);o.command.deviceId=data.auth?.deviceId||data.local.deviceId;o.command.dependsOn=oldDependencies.filter(d=>ids.has(d)).map(d=>ids.get(d));o.status='pending';delete o.conflict;delete o.error;}}
function discardReviewDrafts(data,reviewId){
  const original=data.base.collections.reviews.find(row=>row.id===reviewId)?.snapshot;
  const questionIds=new Set([original?.questionId].filter(Boolean));
  for(const [key,value] of Object.entries(data.local)){
    if(key.startsWith('studyWorkspace:')&&value?.drafts){
      for(const [id,draft] of Object.entries(value.drafts)){
        if(draft.reviewId===reviewId||draft.savedReviewId===reviewId||questionIds.has(id)){
          questionIds.add(id);delete value.drafts[id];
          if(value.activeId===id)value.activeId=Object.keys(value.drafts)[0]||null;
        }
      }
    }
    if(key.startsWith('studyOriginalCase:')&&(value?.reviewId===reviewId||value?.savedReviewId===reviewId)){
      if(value.id)questionIds.add(value.id);
      delete data.local[key];
    }
  }
  for(const [key,value] of Object.entries(data.local)){
    if(key==='studyArchiveEdit:'+reviewId||key.startsWith('studyArchiveEdit:'+reviewId+':')||
      [...questionIds].some(id=>key.startsWith('studyCommand:'+id+':')||
        key.startsWith('studyOriginalCase:')&&key.includes(':'+id+':'))||
      key.startsWith('weekPlanDraft:')&&value?.reviewId===reviewId)delete data.local[key];
  }
}
function purgeForgottenDrafts(data,reviews){
  if(!isStudyEdition)return;
  for(const record of reviews){
    if(record.deletedAt && record.snapshot===null && record.title==='已忘掉的复盘')discardReviewDrafts(data,record.id);
  }
}
async function bootstrap(){const data=await api('bootstrap');validateState(data.state);await mutate(b=>{purgeForgottenDrafts(b,data.state.collections.reviews);b.base=data.state;b.lastSeq=data.snapshotSeq;b.serverId=data.serverId;b.epoch=data.serverEpoch;});}
async function receipts(received){await mutate(b=>{for(const receipt of received){const item=b.outbox.find(o=>o.command.opId===receipt.opId);if(receipt.status==='applied'||receipt.status==='duplicate'){mergeChanges(b.base,receipt.changed||[]);b.outbox=b.outbox.filter(o=>o.command.opId!==receipt.opId);}else if(item){item.status=receipt.status;item.conflict=receipt.conflict;item.error=typeof receipt.error==='string'?receipt.error:receipt.error?.message;}}});}
function nextBatch(){
  const queued=new Set(bundle.outbox.map(o=>o.command.opId)),selected=new Set(),commands=[];let bytes=1024;
  for(const item of bundle.outbox){
    if(!['pending','blocked'].includes(item.status)||(item.command.dependsOn||[]).some(id=>queued.has(id)&&!selected.has(id)))continue;
    const size=new TextEncoder().encode(JSON.stringify(item.command)).length+1;
    if(bytes+size>7*1024*1024)continue;
    commands.push(item.command);selected.add(item.command.opId);bytes+=size;if(commands.length===200)break;
  }
  return commands;
}
async function syncInternal(){
  flags={...flags,syncing:true,error:null};publish();
  try {
    const health=await api('health');flags.online=true;if(health.protocolVersion!==1)throw new Error('PC 与平板协议版本不同，请先导出本地备份并更新应用');
    if(!bundle.auth){if(mode==='pc'){const auth=await api('pair/local',{method:'POST',body:{name:'本机 PC'}});await mutate(b=>{b.auth=auth;});}else{publish();return;}}
    if(bundle.epoch&&(bundle.serverId!==health.serverId||bundle.epoch!==health.serverEpoch)){
      flags.needsReconcile=true;
      await mutate(b=>{if(!b.local.recovery)b.local.recovery={createdAt:new Date().toISOString(),state:view(b),outbox:clone(b.outbox),serverId:b.serverId,epoch:b.epoch};});
      const error=new Error('PC 数据库身份或恢复版本已变化。平板记录已保留，请先导出救援备份，再在同步中心重新对账。');error.code='EPOCH_CHANGED';throw error;
    }
    if(!bundle.epoch)await bootstrap();
    flags.needsReconcile=false;
    let attachmentError=null;for(const attachment of Object.values(bundle.local.attachments||{}).filter(a=>!a.uploaded)){try{await api(`attachments/${attachment.hash}`,{method:'PUT',body:await attachment.blob.arrayBuffer(),headers:{'Content-Type':attachment.mime||'application/octet-stream'}});await mutate(b=>{b.local.attachments[attachment.hash].uploaded=true;});}catch(error){attachmentError='附件仍待上传：'+error.message;}}
    const pending=nextBatch();
    if(pending.length){const pushed=await api('sync/push',{method:'POST',body:{commands:pending,serverEpoch:bundle.epoch}});await receipts(pushed.receipts);}
    let more=true;while(more){const pull=await api(`sync/pull?after=${bundle.lastSeq}&limit=500&epoch=${encodeURIComponent(bundle.epoch)}`);if(pull.serverEpoch!==bundle.epoch)throw new Error('服务器恢复版本在同步中改变，请重新检查');await mutate(b=>{purgeForgottenDrafts(b,pull.changes.filter(c=>c.entityType==='reviews').map(c=>c.record));mergeChanges(b.base,pull.changes);b.lastSeq=pull.nextSeq;});more=pull.hasMore;}
    if(mode==='tablet')for(const meta of bundle.base.collections.attachments.filter(a=>!a.deletedAt&&!bundle.local.attachments?.[a.hash])){try{const response=await api(`attachments/${meta.hash}`,{raw:true});const blob=await response.blob();await mutate(b=>{b.local.attachments ||= {};b.local.attachments[meta.hash]={...meta,blob,uploaded:true};});}catch(error){attachmentError='部分附件尚未缓存到平板：'+error.message;}}
    await api('sync/ack',{method:'POST',body:{seq:bundle.lastSeq,serverEpoch:bundle.epoch}});
    // Receipt baselines can become stale after a pull; keep only replayable local edits.
    await mutate(b=>{b.lastSync=new Date().toISOString();});
    flags.error=attachmentError;
    if(nextBatch().length)retryTimer=setTimeout(()=>store.sync(),100);
  }catch(error){flags.error=error.message;if(['NETWORK_UNREACHABLE','TIMEOUT'].includes(error.code)||(!error.code&&!error.message?.includes('版本')))flags.online=false;}
  finally{flags.syncing=false;publish();}
}
let lastStudyEvidenceNotice=null;
async function receiveStudyEvidence(force=false){
  const notice=bundle.local.studyEvidenceNotice;
  if(!isStudyEdition||!notice||notice.epoch!==bundle.epoch||notice.device!==bundle.auth?.deviceId)return;
  if(notice.id===lastStudyEvidenceNotice && !(force&&flags.studyEvidenceRefresh==='failed'))return;
  lastStudyEvidenceNotice=notice.id;
  flags.studyEvidenceRevision=notice.id;
  flags.studyEvidenceRefresh='pending';
  publish();
  try{
    await bootstrap();
    if(lastStudyEvidenceNotice===notice.id)flags.studyEvidenceRefresh=null;
  }catch{
    if(lastStudyEvidenceNotice===notice.id)flags.studyEvidenceRefresh='failed';
  }
  publish();
}
async function readPeerState(force=false){
  bundle=await read();
  if(isStudyEdition)await receiveStudyEvidence(force);
  publish();
}
async function init(){
  if(started)return started;
  started=(async()=>{db=await openProfileCache();bundle=await read();await mutate(b=>{b.local.deviceId ||= crypto.randomUUID();b.uncertain ||= {};if(b.local.activeTimer&&!b.local.activeTimer.finishDraft)b.local.activeTimer.needsReview=true;});
    lastStudyEvidenceNotice=bundle.local.studyEvidenceNotice?.id||null;
    channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel(`mengyan-${storageNamespace}`):null;
    if(channel)channel.onmessage=()=>void readPeerState().catch(()=>{});
    if(isStudyEdition){
      const checkNotice=()=>{if(!document.hidden)void readPeerState(true).catch(()=>{});};
      window.addEventListener('focus',checkNotice);
      document.addEventListener('visibilitychange',checkNotice);
    }
    flags.ready=true;publish();
    if(mode==='tablet'&&'serviceWorker'in navigator&&location.pathname.startsWith('/tablet/')&&import.meta.env.PROD){
      void (async()=>{let deadline;try{swRegistration=await navigator.serviceWorker.register('/tablet/sw.js',{scope:'/tablet/',updateViaCache:'none'});const check=()=>{flags.updateAvailable=!!swRegistration.waiting;publish();};check();swRegistration.addEventListener('updatefound',()=>{swRegistration.installing?.addEventListener('statechange',check);});const registration=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>{deadline=setTimeout(()=>reject(new Error('资源准备超时，请保持联网后重试')),15000);})]);flags.offlineReady=!!registration.active;publish();}catch(error){flags.error='离线安装尚未完成：'+error.message;publish();}finally{clearTimeout(deadline);}})();
      navigator.storage?.persist?.().catch(()=>{});
    }
    window.addEventListener('online',()=>store.sync());document.addEventListener('visibilitychange',()=>{if(!document.hidden)store.sync();});timer=setInterval(()=>store.sync(),30000);if(reportContext){contextTimer=setInterval(()=>reportContext(),5000);window.addEventListener('hashchange',()=>reportContext(true));document.addEventListener('visibilitychange',()=>reportContext(true));}await store.sync();
  })();return started;
}
export const store={
  init,subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);},getSnapshot:()=>snapshot,api,
  async command(type,action,payload={},id,options={}){
    if(options.expectedRevision!==undefined&&(!Number.isSafeInteger(options.expectedRevision)||options.expectedRevision<0))throw new Error('记录版本无效');
    await init();
    if(options.expectedEpoch&&options.expectedEpoch!==bundle.epoch)throw new Error('记录库已恢复。原输入仍保留，请核对后重新发送。');
    if(action==='create'&&id){const existing=getRecord(snapshot.state,type,id);if(existing&&!existing.deletedAt&&sameCreateIntent(type,payload,Object.fromEntries(Object.keys(payload).map(k=>[k,existing[k]])))){await mutate(b=>{for(const[key,value]of Object.entries(b.uncertain))if(value.entityType===type&&value.entityId===id&&value.action==='create')delete b.uncertain[key];});return existing;}}
    if(mode==='tablet'&&!options.fixedOpId){
      let cmd;await mutate(b=>{cmd=makeCommand(b,type,action,payload,id,options);applyCommand(view(b),cmd);b.outbox.push({command:cmd,status:'pending'});});
      void store.sync();return getRecord(snapshot.state,type,cmd.entityId);
    }
    if(!bundle.auth)await store.sync();if(!bundle.auth)throw new Error('PC 服务尚未连接，输入仍保留，请启动服务后重试');
    const key=intentKey(type,action,payload,id);let cmd,alreadySaved;
    await mutate(b=>{
      const existing=options.fixedOpId&&action==='create'&&getRecord(b.base,type,id);
      if(existing&&!existing.deletedAt&&sameCreateIntent(type,payload,Object.fromEntries(Object.keys(payload).map(k=>[k,existing[k]])))){alreadySaved=existing;return;}
      cmd=b.uncertain[key];if(!cmd){cmd=makeCommand(b,type,action,payload,id,options);applyCommand(b.base,cmd);}b.uncertain[key]=cmd;
    });
    if(alreadySaved)return alreadySaved;
    try{const data=await api('commands',{method:'POST',body:{commands:[cmd],serverEpoch:options.expectedEpoch||bundle.epoch}});const r=data.receipts[0];
      if(!['applied','duplicate'].includes(r.status)){await mutate(b=>{if(b.uncertain[key]?.opId===cmd.opId)delete b.uncertain[key];if(r.status==='conflict')b.outbox.push({command:cmd,status:'conflict',conflict:r.conflict});});throw new Error(r.error?.message||r.error||'保存有冲突，请到同步中心处理');}
      await mutate(b=>{mergeChanges(b.base,r.changed||[]);if(b.uncertain[key]?.opId===cmd.opId)delete b.uncertain[key];});flags.online=true;flags.error=null;publish();
      const revised=action==='create'?!sameCreateIntent(type,payload,cmd.payload):JSON.stringify(payload)!==JSON.stringify(cmd.payload);
      if(revised&&['create','patch'].includes(action))return store.command(type,'patch',payload,cmd.entityId,options.expectedRevision===undefined?{}:{expectedRevision:r.revision});
      return getRecord(snapshot.state,type,cmd.entityId);
    }catch(error){if(error.status>=400&&error.status<500)await mutate(b=>{if(b.uncertain[key]?.opId===cmd.opId)delete b.uncertain[key];});flags.error=error.message;publish();throw error;}
  },
  async sync(){if(!db||disposed)return;if(syncPromise)return syncPromise;syncPromise=(navigator.locks?navigator.locks.request(`mengyan-sync-${storageNamespace}`,{ifAvailable:true},lock=>lock?syncInternal():undefined):syncInternal()).finally(()=>{syncPromise=null;});return syncPromise;},
  async activateUpdate(){if(bundle.local.activeTimer)throw new Error('请先暂停并保存当前专注记录，再更新应用');if(!swRegistration?.waiting)throw new Error('暂无已准备好的更新');navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload(),{once:true});swRegistration.waiting.postMessage({type:'ACTIVATE_UPDATE'});},
  async resetAll(confirmation){if(mode!=='pc')throw new Error('全部重置请在 PC 本机进行');if(syncPromise)await syncPromise;const result=await api('reset',{method:'POST',body:{confirmation}});await mutate(b=>{b.base=emptyState();b.outbox=[];b.uncertain={};b.epoch=result.serverEpoch;b.lastSeq=0;delete b.local.activeTimer;});await bootstrap();return result;},
  async restoreBackup(preview){if(mode!=='pc')throw new Error('完整恢复请在 PC 本机进行');if(syncPromise)await syncPromise;const result=await api('import/commit',{method:'POST',body:{previewId:preview.previewId,hash:preview.hash,opId:preview.opId,strategy:'restore'},timeout:60000});await mutate(b=>{b.local.lastRecovery={at:new Date().toISOString(),oldBase:b.base,oldOutbox:clone(b.outbox),oldEpoch:b.epoch,activeTimer:b.local.activeTimer};b.outbox=[];b.uncertain={};b.epoch=result.serverEpoch;b.lastSeq=0;delete b.local.activeTimer;if(preview.devicePreferences&&typeof preview.devicePreferences==='object'&&!Array.isArray(preview.devicePreferences))b.local.preferences=clone(preview.devicePreferences);});await bootstrap();return result;},
  async previewReconcile(){await init();if(syncPromise)await syncPromise;const backup=await store.exportBackup();backup.state=clone(snapshot.state);backup.manifest={counts:Object.fromEntries(TABLES.map(t=>[t,backup.state.collections[t].length]))};const preview=await api('recovery/preview',{method:'POST',body:{backup},timeout:60000});preview.opId=crypto.randomUUID();preview.includedOpIds=bundle.outbox.map(o=>o.command.opId);await mutate(b=>{b.local.reconcilePreview=clone(preview);b.local.recovery ||= {createdAt:new Date().toISOString(),state:clone(backup.state),outbox:clone(b.outbox),serverId:b.serverId,epoch:b.epoch};});return preview;},
  async commitReconcile(preview,choices,currentPhaseId){if(!preview?.previewId)throw new Error('请先预览对账差异');const result=await api('recovery/commit',{method:'POST',body:{previewId:preview.previewId,hash:preview.hash,opId:preview.opId,choices,currentPhaseId,confirmation:'合并并恢复同步'},timeout:60000});validateState(result.state);await mutate(b=>{const included=new Set(preview.includedOpIds);b.local.lastRecovery={at:new Date().toISOString(),oldBase:b.base,oldOutbox:clone(b.outbox),oldEpoch:b.epoch};b.base=result.state;b.outbox=b.outbox.filter(o=>!included.has(o.command.opId));b.serverId=result.serverId;b.epoch=result.serverEpoch;b.lastSeq=result.snapshotSeq;b.uncertain={};for(const o of b.outbox){if(o.command.dependsOn?.some(d=>included.has(d))){o.command.dependsOn=o.command.dependsOn.filter(d=>!included.has(d));o.command.baseRevision=getRecord(b.base,o.command.entityType,o.command.entityId)?.revision||0;}}delete b.local.reconcilePreview;});flags.needsReconcile=false;flags.error=null;await store.sync();return result;},
  async pair(code){const auth=await api('pair',{method:'POST',body:{code,name:'安卓平板'}});await mutate(b=>{b.local.previousOutbox=clone(b.outbox);b.auth=auth;reidentifyOutbox(b);});await store.sync();if(flags.error)throw new Error(flags.error);},
  async resolveConflict(id,choice){const item=bundle.outbox.find(o=>(o.conflict?.id||o.command.opId)===id);if(!item)throw new Error('未找到冲突');
    if(!item.conflict){if(choice==='server'){await mutate(b=>{const dependents=b.outbox.filter(o=>o.command.dependsOn?.includes(item.command.opId));if(dependents.length)throw new Error('还有依赖此记录的修改，请先导出备份再处理');b.outbox=b.outbox.filter(o=>o.command.opId!==item.command.opId);});return;}throw new Error('这项操作需要修正内容后重新保存；请先导出备份保留原输入');}
    const resolution=item.resolution||{choice,opId:crypto.randomUUID(),expectedRevision:item.conflict.serverRecord?.revision||0};await mutate(b=>{const target=b.outbox.find(o=>o.command.opId===item.command.opId);target.resolution=resolution;});
    let result;try{result=await api(`conflicts/${id}/resolve`,{method:'POST',body:{...resolution,...(resolution.choice==='restoreLocal'?{confirmation:'恢复并采用本地修改'}:{})}});}catch(error){if(!['NETWORK_UNREACHABLE','TIMEOUT'].includes(error.code))await mutate(b=>{const target=b.outbox.find(o=>o.command.opId===item.command.opId);if(target){delete target.resolution;if(error.details?.serverRecord)target.conflict.serverRecord=error.details.serverRecord;}});throw error;}
    if(!['applied','duplicate'].includes(result.status)){await mutate(b=>{const target=b.outbox.find(o=>o.command.opId===item.command.opId);if(target){delete target.resolution;target.error=result.error?.message||result.error||'修改尚未保存';}});throw new Error(result.error?.message||result.error||'修改尚未保存，请核对内容后重试');}
    await mutate(b=>{mergeChanges(b.base,result.changed||[]);b.outbox=b.outbox.filter(o=>o.command.opId!==item.command.opId);for(const o of b.outbox)if(o.status==='blocked')o.status='pending';});await store.sync();if(resolution.choice!==choice)throw new Error('上一次选择已经完成处理。记录已保留；如需再次修改，请进入对应记录编辑。');
  },
  async freezeFocusFinish(options={}){await init();return mutate(b=>{if(!b.local.activeTimer)return null;if(options.timerId&&b.local.activeTimer.id!==options.timerId)throw new Error('专注记录已在另一窗口更新，请重新查看');b.local.activeTimer=freezeFocusFinish(b.local.activeTimer,options);return clone(b.local.activeTimer);});},
  async completeFocusFinish(id){await init();return mutate(b=>{if(b.local.activeTimer?.id===id)b.local.activeTimer=null;return clone(b.local.activeTimer||null);});},
  async freezeStudyTurn(chatId,{content,intent,scope}){
    await init();
    return mutate(b=>{
      if(!b.auth||!b.epoch)throw new Error('请连接本机记录后发送，输入仍已保留。');
      if(b.local[studyPendingKey(chatId)])return clone(b.local[studyPendingKey(chatId)]);
      const userMessageId=crypto.randomUUID();
      const request={version:2,chatId,turnId:crypto.randomUUID(),userMessageId,userMessageOpId:crypto.randomUUID(),serverEpoch:b.epoch,intent,scope:clone(scope)};
      if(intent==='reading')request.questionId=userMessageId;
      const pending={request,content,deviceId:b.auth.deviceId};
      b.local[studyPendingKey(chatId)]=pending;
      return clone(pending);
    });
  },
  async persistStudyTurn(pending){
    const {chatId,userMessageId,userMessageOpId,serverEpoch}=pending.request;
    if(pending.deviceId!==bundle.auth?.deviceId)throw new Error('此轮消息属于原配对设备，输入仍已保留。');
    if(!getRecord(bundle.base,'chats',chatId))await store.command('chats','create',{title:'和小梦的对话'},chatId,{expectedEpoch:serverEpoch,fixedOpId:crypto.randomUUID()});
    await store.command('messages','create',{chatId,role:'user',content:pending.content,status:'sent'},userMessageId,{expectedEpoch:serverEpoch,fixedOpId:userMessageOpId});
  },
  async completeStudyTurn(pending,answer){
    await init();
    const {chatId,turnId,serverEpoch}=pending.request;
    await mutate(b=>{
      if(b.local[studyPendingKey(chatId)]?.request.turnId!==turnId)return;
      if(answer){
        if(b.epoch!==serverEpoch)throw new Error('记录库已恢复，请重新核对本轮。');
        mergeChanges(b.base,[{entityType:'messages',record:answer}]);
      }
      delete b.local[studyPendingKey(chatId)];
      const draft=b.local[studyDraftKey(chatId)];
      if(answer&&(typeof draft==='string'?draft:draft?.text)?.trim()===pending.content)delete b.local[studyDraftKey(chatId)];
    });
  },
  async studyWorkspace(chatId){
    await init();
    return clone(bundle.local[studyWorkspaceKey(chatId)] || emptyStudyWorkspace());
  },
  async editStudyWorkspace(chatId,change){
    await init();
    return mutate(data=>{
      const key=studyWorkspaceKey(chatId);
      data.local[key] ||= emptyStudyWorkspace();
      return clone(change(data.local[key]));
    });
  },
  async freezeStudyCommand(key,{type,action,payload,id,expectedRevision,context}){
    await init();
    return mutate(data=>{
      if(data.local[key])return clone(data.local[key]);
      if(!data.auth||!data.epoch)throw new Error('连接本机记录后可继续，文字仍在草稿里。');
      const command=makeCommand(data,type,action,clone(payload),id,{expectedRevision});
      const work={command,serverEpoch:data.epoch,serverId:data.serverId,context:clone(context)};
      data.local[key]=work;
      return clone(work);
    });
  },
  async executeStudyCommand(work,{recover=true,signal}={}){
    await init();
    const {command,serverEpoch,serverId}=work;
    if(command.deviceId!==bundle.auth?.deviceId||serverEpoch!==bundle.epoch||serverId!==bundle.serverId||flags.needsReconcile){
      throw new Error('原设备或资料版本已变化。已保留这份提交与本人输入，请先核对资料档。');
    }
    if(recover){
      const health=await api('health',{signal});
      if(health.serverId!==serverId||health.serverEpoch!==serverEpoch)throw new Error('资料档已变更，请先核对原提交。');
    }
    if(command.entityType==='messages'&&!getRecord(bundle.base,'chats',command.payload.chatId)){
      await store.command('chats','create',{title:'和小梦的对话'},command.payload.chatId,{expectedEpoch:serverEpoch});
    }
    let receipt;
    if(recover){
      try{receipt=await api(`operations/${encodeURIComponent(command.opId)}`,{signal});}
      catch(error){if(error.status!==404)throw error;}
    }
    if(!receipt){
      signal?.throwIfAborted();
      const result=await api('commands',{method:'POST',body:{serverEpoch,commands:[command]},signal});
      receipt=result.receipts?.find(item=>item.opId===command.opId);
    }
    if(!receipt)throw new Error('未收到可核对的操作回执，原提交仍保留。');
    if(!['applied','duplicate'].includes(receipt.status)){
      const error=new Error(receipt.error?.message||receipt.error||'本次保存需要核对');
      error.code=receipt.error?.code;
      error.receipt=receipt;
      throw error;
    }
    await mutate(data=>{
      if(data.epoch!==serverEpoch||data.auth?.deviceId!==command.deviceId)throw new Error('资料档已变更，请核对原回执。');
      mergeChanges(data.base,receipt.changed||[]);
    });
    const record=getRecord(bundle.base,command.entityType,command.entityId);
    if(!record||record.deletedAt)throw new Error('已核对原回执，请到资料档查看当前记录。');
    return record;
  },
  async notifyStudyEvidenceChange(){
    if(!isStudyEdition)return;
    const id=crypto.randomUUID();
    lastStudyEvidenceNotice=id;
    await mutate(data=>{data.local.studyEvidenceNotice={id,epoch:data.epoch,device:data.auth?.deviceId};});
  },
  retryStudyEvidence:()=>readPeerState(true),
  async discardStudyReviewDrafts(reviewId){
    await init();
    await mutate(data=>discardReviewDrafts(data,reviewId));
    await bootstrap();
  },
  async refreshStudyReview(id,signal){
    await init();
    const epoch=bundle.epoch;
    const record=await api(`study/reviews/${encodeURIComponent(id)}`,{signal});
    if(record.id!==id||!isStudyQuestionReview(record.snapshot))throw new Error('本题复盘返回了未知记录。');
    await mutate(data=>{
      if(data.epoch!==epoch)throw new Error('资料已变更，请重新打开报告归档。');
      mergeChanges(data.base,[{entityType:'reviews',record}]);
    });
    return getRecord(bundle.base,'reviews',id);
  },
  async getLocal(key){await init();return clone(bundle.local[key]);},
  async setLocal(key,value){await init();await mutate(b=>{if(value===undefined)delete b.local[key];else b.local[key]=clone(value);});},
  async pauseForSuspend(){await init();await mutate(b=>{const active=b.local.activeTimer;if(active?.status!=='running')return;const end=Date.now();active.seconds=Number(active.seconds||0)+Math.max(0,(end-active.anchor)/1000);active.segments=[...(active.segments||[]),{start:new Date(active.anchor).toISOString(),end:new Date(end).toISOString()}];active.anchor=null;active.status='paused';active.needsReview=true;});return clone(bundle.local.activeTimer);},
  async patchLocal(key,patch){await init();return mutate(b=>{const next={...(b.local[key]||{}),...clone(patch)};b.local[key]=next;return clone(next);});},
  async putAttachment(file,purpose='file'){
    const bytes=await file.arrayBuffer();if(bytes.byteLength>100*1024*1024)throw new Error('附件请控制在 100 MB 以内');
    const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
    const existing=getRecord(snapshot.state,'attachments',hash);
    await mutate(b=>{b.local.attachments ||= {};b.local.attachments[hash]={hash,mime:file.type||'application/octet-stream',name:file.name||purpose,blob:new Blob([bytes],{type:file.type}),uploaded:!!b.local.attachments[hash]?.uploaded};});
    if(mode==='pc'){await api(`attachments/${hash}`,{method:'PUT',body:bytes,headers:{'Content-Type':file.type||'application/octet-stream'}});await mutate(b=>{b.local.attachments[hash].uploaded=true;});}
    if(!existing||existing.deletedAt)await store.command('attachments',existing?.deletedAt?'restore':'create',existing?.deletedAt?{}:{hash,name:file.name||purpose,mime:file.type||'application/octet-stream',size:bytes.byteLength,purpose},hash);else void store.sync();return hash;
  },
  async attachmentUrl(hash){if(!hash)return '';await init();let item=bundle.local.attachments?.[hash];if(item?.blob)return URL.createObjectURL(item.blob);try{const response=await api(`attachments/${hash}`,{raw:true});const blob=await response.blob();await mutate(b=>{b.local.attachments ||= {};b.local.attachments[hash]={hash,blob,uploaded:true,mime:blob.type};});return URL.createObjectURL(blob);}catch{return ''; }},
  async exportBackup(){await init();const attachments=[];const records=Object.values(bundle.local.attachments||{});for(const meta of snapshot.state.collections.attachments){if(!records.some(r=>r.hash===meta.hash)){const response=await api(`attachments/${meta.hash}`,{raw:true});records.push({...meta,blob:await response.blob()});}}
    for(const r of records){const bytes=new Uint8Array(await r.blob.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));attachments.push({hash:r.hash,mime:r.mime,name:r.name,data:btoa(binary)});}
    const canonical=mode==='pc'?await api('backup',{method:'POST',body:{}}):null;const state=canonical?.state||clone(snapshot.state);const byHash=new Map((canonical?.attachments||[]).map(a=>[a.hash,a]));for(const a of attachments)byHash.set(a.hash,a);
    return {format:'mengyan-backup',version:1,schemaVersion:1,createdAt:new Date().toISOString(),state,attachments:[...byHash.values()],...(canonical?.studyBank&&{studyBank:canonical.studyBank}),manifest:{counts:Object.fromEntries(TABLES.map(t=>[t,state.collections[t].length]))},recovery:{deviceId:snapshot.deviceId,serverId:bundle.serverId,serverEpoch:bundle.epoch,lastSeq:bundle.lastSeq,outbox:clone(bundle.outbox),base:clone(bundle.base),local:Object.fromEntries(Object.entries(bundle.local).filter(([k])=>!['attachments','recovery'].includes(k)))}};
  },
  async importBackup(input){let data=input;if(input.format==='mengyan-legacy-rescue'||!input.state)data=(await previewLegacy(input)).backup;validateState(data.state);
    if(mode==='pc'){const preview=await api('import/preview',{method:'POST',body:{backup:data}});if(preview.conflicts?.length)throw new Error(`有 ${preview.conflicts.length} 项同编号记录不同，请先在空环境恢复，避免覆盖现有内容`);return api('import/commit',{method:'POST',body:{previewId:preview.previewId,hash:preview.hash,opId:crypto.randomUUID(),strategy:'merge'}}).then(async result=>{await bootstrap();const preferences=data.recovery?.local?.preferences;if(preferences&&typeof preferences==='object'&&!Array.isArray(preferences))await store.setLocal('preferences',preferences);return result;});}
    // Offline rescue restores both the confirmed baseline and unconfirmed commands; no statistics are re-awarded.
    if(TABLES.some(t=>bundle.base.collections[t].length)||bundle.outbox.length)throw new Error('请先导出当前平板记录。离线恢复需要空记录库，合并导入请连接 PC 后进行');
    if(!data.recovery?.base||!Array.isArray(data.recovery.outbox))throw new Error('这是服务器或旧版备份，请在 PC 端导入后同步。平板离线恢复请使用平板导出的完整救援备份');
    validateState(data.recovery.base);
    const restoredAttachments=[];for(const a of data.attachments||[]){const binary=atob(a.data),bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');if(hash!==a.hash)throw new Error('备份附件校验失败，未修改当前数据');restoredAttachments.push({...a,blob:new Blob([bytes],{type:a.mime}),uploaded:false});}
    await mutate(b=>{b.base=normalizeState(data.recovery.base);b.outbox=clone(data.recovery.outbox);b.serverId=data.recovery.serverId;b.epoch=data.recovery.serverEpoch;b.lastSeq=data.recovery.lastSeq||0;for(const key of ['preferences','activeTimer'])if(data.recovery.local?.[key]!==undefined)b.local[key]=clone(data.recovery.local[key]);reidentifyOutbox(b);let verified=b.base;for(const o of b.outbox)verified=applyCommand(verified,o.command).state;validateState(verified);for(const a of restoredAttachments){b.local.attachments ||= {};b.local.attachments[a.hash]=a;}});return {ok:true};
  },
  async dispose(){disposed=true;clearInterval(timer);clearInterval(contextTimer);clearTimeout(retryTimer);if(syncPromise)await syncPromise;channel?.close();db?.close();},
};




