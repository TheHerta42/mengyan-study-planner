// Shared for the lifetime of the DreamResearch page, including route changes.
export const initialCompanionState = () => ({data:null,turn:null,stream:'',error:'',notice:'',available:true,version:0,workspaceVersion:0,experienceVersion:0,biliVersion:0,topicVersion:0,biliAccounts:null,proposals:[],videos:[],login:null,folders:null,listener:null});
// The home card is outside the permission to quote an original in a local chat.
function isLocalTopicChat(value){
  return value?.kind==='topic-open'||String(value?.sources||'').split(',').includes('topic-chat-local');
}
export function homeChatPreview(messages=[]){
  return messages.findLast(message=>message.role==='assistant'&&!isLocalTopicChat(message))?.text;
}
export function companionSettingsPayload(values,changedFields){
  const edited=changedFields==null?null:new Set(changedFields);
  // Model settings are validated together; an unrelated form save must not
  // replay an older connection switch captured before a background refresh.
  if(edited&&['remote','base_url','model','api_key'].some(key=>edited.has(key)))
    for(const key of ['remote','base_url','model','api_key'])edited.add(key);
  return Object.fromEntries(['name','tone','about','persona','remote','base_url','model','api_key','vision_model','proactive','sharing','diary_time','memory_pipeline']
    .filter(key=>Object.hasOwn(values,key)&&(!edited||edited.has(key))).map(key=>[key,values[key]]));
}
export function dailyWorkspaceSummary(value){
  const totalsReady=value?.totals_ready!==false&&Number.isFinite(value?.recordedSeconds)&&value.recordedSeconds>=0;
  const unknowns=Array.isArray(value?.unknowns)?value.unknowns:[];
  return {totalsReady,label:totalsReady?Math.round(value.recordedSeconds/60)+' 分钟':'正在核对',
    description:totalsReady?'已保存的专注':'完整时长与科目分布暂时未知',
    bySubject:totalsReady&&Array.isArray(value?.bySubject)?value.bySubject:[],
    unknowns:!totalsReady&&!unknowns.length?['记录尚未核对完整，完成后再显示专注合计。']:unknowns};
}
export function validateChatImageFile(file, existingCount = 0) {
  if (existingCount >= 3) return { ok: false, error: '单轮最多附上 3 张图片。' };
  if (!['image/png', 'image/jpeg'].includes(file?.type)) return { ok: false, error: '目前仅支持 PNG 和 JPEG 图片。' };
  if (!(file?.size > 0 && file.size <= 2_800_000)) return { ok: false, error: '单张图片大小需在 2.8 MB 以内。' };
  return { ok: true };
}
export function parseMessageAttachments(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try { const parsed = JSON.parse(raw); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
}
export function reduceCompanionEvent(state, method, p = {}) {
  if(method==='turn.started'){
    const turn={turnId:p.turnId,text:p.text,...(p.kind==='topic-open'?{kind:p.kind}:{}),...(isLocalTopicChat(p)?{sources:'topic-chat-local'}:{}),...(typeof p.stage==='number'||typeof p.seq==='number'?{stage:p.stage??1,seq:p.seq??0}:{}),...(Array.isArray(p.attachments)&&p.attachments.length?{attachments:p.attachments}:{})};
    return {...state,turn,stream:'',error:''};
  }
  if(method==='turn.reset') {
    if(state.turn?.turnId!==p.turnId)return state;
    const curStage=state.turn.stage??1,curSeq=state.turn.seq??-1;
    const nextStage=p.stage??curStage,nextSeq=p.seq??curSeq+1;
    if(nextStage<curStage||(nextStage===curStage&&nextSeq<=curSeq))return state;
    return {...state,turn:{...state.turn,stage:nextStage,seq:nextSeq},stream:''};
  }
  if(method==='turn.delta') {
    if(state.turn?.turnId!==p.turnId)return state;
    if(typeof p.stage==='number'){
      const curStage=state.turn.stage??1,curSeq=state.turn.seq??-1;
      if(p.stage<curStage)return state;
      if(p.stage===curStage){
        if(typeof p.seq==='number'&&p.seq<=curSeq)return state;
        return {...state,turn:{...state.turn,seq:p.seq??curSeq},stream:state.stream+p.text};
      }
      return {...state,turn:{...state.turn,stage:p.stage,seq:p.seq??0},stream:p.text};
    }
    return {...state,stream:state.stream+p.text};
  }
  if(method==='turn.completed'||method==='turn.failed') {
    if(state.turn?.turnId!==p.turnId)return state;
    const messages=[...(state.data?.messages||[])];
    const topicOpening=state.turn.kind==='topic-open'||p.kind==='topic-open';
    if(method==='turn.completed'){
      const scope=isLocalTopicChat(p)||isLocalTopicChat(state.turn)?{sources:'topic-chat-local'}:{};
      if(!topicOpening&&(messages.at(-1)?.role!=='user'||messages.at(-1)?.text!==state.turn.text))messages.push({id:'user-'+p.turnId,role:'user',text:state.turn.text,...scope,...(state.turn.attachments?.length?{attachments:state.turn.attachments}:{})});
      messages.push({id:'reply-'+p.turnId,role:'assistant',text:p.text,...scope,evidence:p.evidence||[]});
    }
    const nextProposals=method==='turn.completed'&&Array.isArray(p.proposals)&&p.proposals.length
      ?[...state.proposals.filter(x=>!p.proposals.some(np=>np.id===x.id)),...p.proposals]
      :state.proposals;
    return {...state,data:state.data?{...state.data,messages}:null,turn:null,stream:'',proposals:nextProposals,error:method==='turn.failed'&&!topicOpening?p.message:'',version:state.version+1};
  }
  if(method==='app.failed')return {...state,error:p.message,available:false,turn:null,stream:'',version:state.version+1,topicVersion:state.topicVersion+1};
  if(method==='app.ready')return {...state,error:'',available:true,turn:null,stream:'',version:state.version+1,topicVersion:state.topicVersion+1};
  if(method==='job.failed')return {...state,error:p.message};
  if(method==='workspace.updated')return {...state,workspaceVersion:state.workspaceVersion+1};
  if(method==='experience.updated')return {...state,experienceVersion:(state.experienceVersion||0)+1};
  if(method==='initiative.ready')return {...state,notice:p.text};
  if(method==='mengyan.context')return {...state,data:state.data?{...state.data,mengyan:{...state.data.mengyan,context:p}}:null};
  if(method==='tools.proposed')return {...state,proposals:p.items||[],notice:p.items?.length?'安排已想好，看看是否合适。':'这次没有形成具体安排，可以补充日期和目标。'};
  if(method==='tools.proposalsUpdated')return {...state,proposals:p.items||[]};
  if(method==='bili.video')return {...state,videos:[p,...state.videos.filter(v=>v.bvid!==p.bvid)]};
  if(method==='bili.candidates')return {...state,videos:p.rows||[]};
  if(method==='bili.login'){
    const role=p.role||state.login?.role;
    return {...state,login:['starting','waiting','scanned'].includes(p.status)?{...state.login,...p}:null,
      biliAccounts:p.status==='success'&&p.account&&role?{...state.biliAccounts,[role]:p.account}:state.biliAccounts,
      biliVersion:state.biliVersion+(p.status==='success'?1:0),
      folders:p.status==='success'&&role==='owner'?null:state.folders,
      listener:p.status==='success'&&role==='owner'?null:state.listener,
      notice:p.status==='success'?'B 站账号已连接，UID已自动带入。':!['starting','waiting','scanned'].includes(p.status)?p.message||'扫码已结束。':state.notice};
  }
  if(method==='bili.accountsChanged')return {...state,biliAccounts:p.accounts,biliVersion:state.biliVersion+1,
    folders:state.biliAccounts?.owner?.id!==p.accounts?.owner?.id?null:state.folders,
    listener:state.biliAccounts?.owner?.id!==p.accounts?.owner?.id?null:state.listener};
  if(method==='bili.folders')return {...state,folders:p};
  if(method==='bili.messages')return {...state,listener:p};
  if(method==='bili.action')return {...state,biliVersion:state.biliVersion+1};
  if(method==='topic.updated')return {...state,topicVersion:state.topicVersion+1,version:state.version+1};
  if(['learning.updated','diary.ready','source.syncCompleted'].includes(method))return {...state,version:state.version+1};
  return state;
}
export function createCompanionStore(bridge) {
  let snapshot=initialCompanionState(),started=false,inflight=null,turnSequence=0,refreshAgain=false;
  const listeners=new Set();
  const publish=next=>{snapshot=next;listeners.forEach(fn=>fn());};
  const refresh=()=>{
    if(inflight)return inflight;
    const version=snapshot.version,sequence=turnSequence;
    inflight=bridge.call('app.state',{}).then(data=>{
      // A response from before a completed turn must not erase the new reply.
      if(version!==snapshot.version){refreshAgain=true;return;}
      const recovery=data.activeTurn;
      let turn=snapshot.turn,stream=snapshot.stream;
      if(sequence===turnSequence){
        if(!recovery?.turnId){
          turn=null;stream='';
        }else{
          const hasMeta=typeof recovery.stage==='number'||typeof recovery.seq==='number';
          const makeTurn=(stage,seq)=>({turnId:recovery.turnId,text:recovery.userText||'',...(recovery.kind==='topic-open'?{kind:recovery.kind}:{}),...(isLocalTopicChat(recovery)?{sources:'topic-chat-local'}:{}),...(hasMeta||typeof stage==='number'?{stage,seq}:{})});
          if(snapshot.turn?.turnId===recovery.turnId){
            const curStage=snapshot.turn.stage??1,curSeq=snapshot.turn.seq??0;
            const recStage=recovery.stage??1,recSeq=recovery.seq??0;
            if(recStage>curStage){
              turn=makeTurn(recStage,recSeq);
              stream=recovery.partialText||'';
            }else if(recStage===curStage){
              turn=hasMeta||typeof snapshot.turn.stage==='number'?makeTurn(curStage,Math.max(curSeq,recSeq)):makeTurn();
              stream=recSeq>curSeq?(recovery.partialText||''):(snapshot.stream||recovery.partialText||'');
            }
          }else{
            turn=hasMeta?makeTurn(recovery.stage??1,recovery.seq??0):makeTurn();
            stream=recovery.partialText||'';
          }
        }
      }
      const proposals=Array.isArray(data.proposals)?data.proposals:snapshot.proposals;
      publish({...snapshot,data,available:true,turn,stream:turn?stream:'',proposals});
    }).catch(error=>{publish({...snapshot,error:error.message,available:false});throw error;})
      .finally(()=>{inflight=null;if(refreshAgain){refreshAgain=false;refresh().catch(()=>{});}});
    return inflight;
  };
  return {
    getSnapshot:()=>snapshot,
    subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);},
    start(){if(started)return;started=true;bridge.onEvent((method,p)=>{if(method.startsWith('turn.')||method==='app.ready'||method==='app.failed')turnSequence++;publish(reduceCompanionEvent(snapshot,method,p));if(['turn.completed','turn.failed','source.syncCompleted','learning.updated','topic.updated','app.ready'].includes(method))refresh().catch(()=>{});});refresh().catch(error=>publish({...snapshot,error:error.message,available:false}));},
    refresh,
    clearNotice(){publish({...snapshot,notice:'',error:''});},
    dismissProposal(id){publish({...snapshot,proposals:snapshot.proposals.filter(x=>x.id!==id)});},
    cancelLogin(){publish({...snapshot,login:null});},
    setBiliAccounts(accounts){publish({...snapshot,biliAccounts:accounts});},
    dismissVideo(id){publish({...snapshot,videos:snapshot.videos.filter(x=>x.bvid!==id)});},
  };
}
