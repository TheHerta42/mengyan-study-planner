import React,{useCallback,useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react';
import {Flower2,MessageCircle,BookHeart,Sprout,Bookmark,PlayCircle,SlidersHorizontal,Moon,Send,ArrowRight,ImagePlus,Scissors,X} from 'lucide-react';
import {Card,Empty,Field} from './components/UI.jsx';
import Select from './components/Select.jsx';
import {createCompanionStore,companionSettingsPayload,dailyWorkspaceSummary,validateChatImageFile,parseMessageAttachments,homeChatPreview} from './companion-state.mjs';
import './companion.css';
import BiliPanel from './BiliPanel.jsx';

const bridge=window.beizhiHost;
const companion=bridge?.call?createCompanionStore(bridge):null;
const call=(method,params={})=>bridge.call(method,params);
const TABS=[['chat','聊聊天',MessageCircle],['growth','慢慢懂你',Sprout],['diary','两本日记',BookHeart],['memory','记得的事',Bookmark],['bili','一起看看',PlayCircle],['settings','相处设置',SlidersHorizontal]];
const SOURCE_NAMES={chat:'我们的对话',study:'学习记录',notes:'学习随记',mengyan:'梦研日常',chatgpt:'ChatGPT 对话',bili_owner:'你的 B 站',bili_beizhi:'北枳的见闻',bili_feedback:'视频反馈',legacy_diary:'旧日记',manual:'你告诉我的事'};
const cleanError=e=>String(e?.message||e).replace(/^Error invoking remote method '[^']+': Error: /,'');
const fieldValues=form=>Object.fromEntries(new FormData(form));
const evidenceText=item=>[SOURCE_NAMES[item.source]||item.title,item.occurred_at?.slice(0,10),{explicit:'你明确说过',observed:'来自日常记录',inferred:'还在了解'}[item.basis]].filter(Boolean).join(' · ');

function Action({children,onClick,className='button secondary',...props}){
  const [busy,setBusy]=useState(false),lock=useRef(false);
  return <button type="button" {...props} className={className} disabled={busy||props.disabled} onClick={async()=>{if(lock.current)return;lock.current=true;setBusy(true);try{await onClick?.();}finally{lock.current=false;setBusy(false);}}}>{busy?'稍等…':children}</button>;
}
function Dialog({value,onClose,run}){
  const ref=useRef(null),[edit,setEdit]=useState(value.value||'');
  useEffect(()=>{ref.current?.showModal();return()=>ref.current?.close();},[]);
  return <dialog className="beizhi-dialog" ref={ref} onCancel={e=>{e.preventDefault();onClose();}} onClose={onClose} aria-label={value.title}>
    <header><h2>{value.title}</h2><button type="button" className="icon-button" onClick={onClose} aria-label="关闭">×</button></header>
    {value.body&&<p className="beizhi-prose">{value.body}</p>}{value.content}
    {value.edit&&<Field label="希望北枳怎样记住"><textarea autoFocus rows={5} value={edit} maxLength={1000} onChange={e=>setEdit(e.target.value)}/></Field>}
    {value.confirm&&<div className="card-links"><Action className="button" disabled={value.edit&&!edit.trim()} onClick={()=>run(async()=>{await value.confirm(edit);onClose();})}>确认{value.edit?'保存':''}</Action><button type="button" className="button secondary" onClick={onClose}>取消</button></div>}
  </dialog>;
}
function Evidence({ids,open,run}){return ids?.length?<Action className="text-button" onClick={()=>run(async()=>{const rows=await call('memory.evidence',{ids});open({title:'当时的记录',content:<div>{rows.map(item=><article className="beizhi-entry" key={item.id}><small>{evidenceText(item)}</small><p className="beizhi-prose">{item.text}</p></article>)}</div>});})}>看看来自哪段经历</Action>:null;}

function MemoryActions({item,open,afterChange}){
  return <div className="card-links">
    {item.record_type!=='event'&&<button type="button" className="text-button" data-testid="beizhi-correct-memory" onClick={()=>open({title:'重新记住你的意思',edit:true,value:item.text,confirm:async value=>{await call('memory.correct',{item_id:item.id,text:value.trim(),record_type:item.record_type||'memory',...(item.record_type==='experience'?{expected_version:item.version}:{})});await afterChange?.();}})}>不是这样，改一下</button>}
    <button type="button" className="text-button" data-testid="beizhi-forget-memory" onClick={()=>open({title:'让北枳忘记这件事？',body:['event','experience'].includes(item.record_type)?'会清除北枳保存的这段经历、相关理解与日记；原本的梦研记录仍保留。':'会忘掉这项理解，之后不再沿用。你原本的梦研日常记录仍保留。',confirm:async()=>{await call('memory.forget',{item_id:item.id,record_type:item.record_type||'memory'});await afterChange?.();}})}>这件事就忘了吧</button>
  </div>;
}

function Understanding({item,open,run}){
  return <article className="beizhi-understanding" data-memory-id={item.id}>
    <small>{[item.scope,item.situation,item.status==='tentative'?'暂时的理解':'有经历可回看',item.basis==='explicit'?'你明确说过':'',item.valid_until?'暂时适用至 '+item.valid_until.slice(0,10):''].filter(Boolean).join(' · ')}</small>
    <p className="beizhi-prose">{item.text||item.summary}</p>
    {(item.next_action||item.adjustment)&&<p className="beizhi-adjustment">以后陪你的时候：{item.next_action||item.adjustment}</p>}
    <Evidence ids={item.evidence_ids} open={open} run={run}/><MemoryActions item={item} open={open}/>
  </article>;
}

// Only the currently visible understanding is loaded. Cleanup ignores older
// responses when a correction, source update or route change starts a new read.
function useLearningRows(active,version,loader){
  const [state,setState]=useState({rows:null,error:'',loading:false}),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if(!active)return;
    let current=true;
    setState({rows:null,error:'',loading:true});
    Promise.resolve().then(loader).then(value=>{if(current)setState({rows:Array.isArray(value)?value:value.items||[],error:'',loading:false});})
      .catch(error=>{if(current)setState({rows:null,error:cleanError(error),loading:false});});
    return()=>{current=false;};
  },[active,version,loader,attempt]);
  return {...state,retry:()=>setAttempt(value=>value+1)};
}

export function CompanionRecordNote(props){
  return companion?<CompanionRecordNoteContent {...props}/>:null;
}
function CompanionRecordNoteContent({entityType,record,notice}){
  const snap=useSyncExternalStore(companion.subscribe,companion.getSnapshot,companion.getSnapshot);
  const [expanded,setExpanded]=useState(false),[dialog,setDialog]=useState(null);
  const load=useCallback(()=>call('learning.forRecord',{entity_type:entityType,entity_id:record.id}),[entityType,record.id,record.updatedAt]);
  const {rows,error,loading,retry}=useLearningRows(expanded,snap.version,load);
  const run=useCallback(async fn=>{try{return await fn();}catch(e){notice(cleanError(e),true);return undefined;}},[notice]);
  const open=useCallback(value=>setDialog({...value,key:Date.now()}),[]);
  return <>
    <details className="beizhi-record-note" data-testid="beizhi-record-note" data-record-id={record.id} onToggle={e=>setExpanded(e.currentTarget.open)}>
      <summary><Flower2 size={15}/><span>北枳从这段日常记下的事</span></summary>
      {expanded&&<div data-testid="beizhi-record-understanding" aria-busy={loading}>
        {loading?<p className="muted" role="status">正在翻看这段日常…</p>:error?<p className="beizhi-record-error" role="alert">暂时没能翻开：{error} <button type="button" className="text-button" onClick={retry}>再试一次</button></p>:rows?.length?rows.map(item=><Understanding key={item.id} item={item} open={open} run={run}/>):<p className="muted">这段日常没有正在沿用的理解。新的日常会继续自动整理，原手记一直在这里。</p>}
      </div>}
    </details>
    {dialog&&<Dialog key={dialog.key} value={dialog} onClose={()=>setDialog(null)} run={run}/>}
  </>;
}

export default function Companion({active=true,notice,go,prefs}){
  if(!companion)return <Card title="北枳正在准备"><p>请使用梦研桌面版打开陪伴页面。</p></Card>;
  return <CompanionContent active={active} notice={notice} go={go} prefs={prefs}/>;
}
function CompanionContent({active,notice,go,prefs}){
  const snap=useSyncExternalStore(companion.subscribe,companion.getSnapshot,companion.getSnapshot);
  const [tab,setTab]=useState('chat'),[dialog,setDialog]=useState(null);
  const run=useCallback(async fn=>{try{return await fn();}catch(e){notice(cleanError(e),true);return undefined;}},[notice]);
  useEffect(()=>{companion.start();const id=setInterval(()=>companion.refresh().catch(()=>{}),10000);return()=>clearInterval(id);},[]);
  useEffect(()=>{if(active)companion.refresh().catch(()=>{});},[active]);
  useEffect(()=>{if(!active&&snap.notice&&snap.data?.mengyan?.context?.status!=='running'&&!snap.data?.settings.quiet)notice(snap.notice);},[active,snap.notice,notice]);
  const open=useCallback(value=>setDialog({...value,key:Date.now()}),[]);
  const data=snap.data,context=data?.mengyan?.context||{};
  const navigate=id=>{setTab(id);companion.clearNotice();};
  return <section className="beizhi-page" data-testid="beizhi-page" data-tab={tab} aria-label="北枳陪伴" hidden={!active}>
    <div className="beizhi-intro"><span className="beizhi-flower"><Flower2 size={32} strokeWidth={1.4}/></span><div><p className="eyebrow">把日子过成我们的小故事</p><h2>北枳，陪你一会儿</h2><p>{context.status==='running'?`你在学${context.subject||'习'}，我安静陪着。想说话时，随时来。`:context.status==='paused'?'歇一会儿也好。刚才的进度还在，不用急着继续。':'学习的片刻、随手写下的心情，都在这里慢慢相连。'}</p></div><Action className={'button secondary beizhi-quiet'+(data?.settings.quiet?' is-on':'')} aria-pressed={!!data?.settings.quiet} aria-label="切换北枳勿扰" onClick={()=>run(async()=>{await call('settings.save',{values:{quiet:!data?.settings.quiet}});await companion.refresh();})}><Moon size={15}/>{data?.settings.quiet?'安静陪着':'开启勿扰'}</Action></div>
    <nav className="beizhi-tabs" aria-label="北枳的陪伴空间">{TABS.map(([key,label,Icon])=><button key={key} type="button" data-beizhi-tab={key} aria-current={key===tab?'page':undefined} onClick={()=>navigate(key)}><Icon size={17}/>{label}</button>)}</nav>
    {(snap.error||snap.notice)&&<div className={'banner '+(snap.error?'warning':'')} role={snap.error?'alert':'status'}>{snap.error||snap.notice}{!snap.available&&<Action className="text-button" onClick={()=>run(async()=>{await bridge.retry();await companion.refresh();companion.clearNotice();})}>重新连接</Action>}<button type="button" onClick={()=>companion.clearNotice()} aria-label="关闭北枳提示">×</button></div>}
    {!data?<Card><Empty title="北枳正在整理我们的空间" action={<Action onClick={()=>run(companion.refresh)}>再试一次</Action>}>你的梦研记录还在原来的地方。</Empty></Card>:<>
      <div className="beizhi-tab-content beizhi-chat-content" hidden={tab!=='chat'}><Conversation active={active&&tab==='chat'} dialogOpen={!!dialog} snap={snap} run={run} notice={notice} open={open} go={go} settings={()=>navigate('settings')}/></div>
      <div className="beizhi-tab-content" hidden={tab!=='growth'}><Growth active={active&&tab==='growth'} version={snap.version} workspaceVersion={snap.workspaceVersion} experienceVersion={snap.experienceVersion} mode={data.settings.memory_pipeline} run={run} open={open} settings={()=>navigate('settings')}/></div>
      <div className="beizhi-tab-content" hidden={tab!=='diary'}><Diaries active={active&&tab==='diary'} version={snap.version} run={run} open={open}/></div>
      <div className="beizhi-tab-content" hidden={tab!=='memory'}><Memories active={active&&tab==='memory'} version={snap.version} run={run} open={open}/></div>
      <div className="beizhi-tab-content" hidden={tab!=='bili'}><Bili active={active&&tab==='bili'} snap={snap} run={run} open={open}/></div>
      <div className="beizhi-tab-content" hidden={tab!=='settings'}><Settings data={data} run={run} open={open} notice={notice} setTab={navigate}/></div>
    </>}
    {dialog&&<Dialog key={dialog.key} value={dialog} onClose={()=>setDialog(null)} run={run}/>}
  </section>;
}
const proposalMeta=item=>{
  const actionLabel=item.summary?.actionLabel||{create:'新增',patch:'修改',setCompleted:'更新状态'}[item.action]||'调整';
  const entityLabel=item.summary?.entityLabel||{tasks:'任务',schedules:'日程',weekGoals:'周目标'}[item.entity_type]||'计划';
  const targetTitle=item.summary?.targetTitle||item.payload?.title||'未命名事项';
  const targetDate=item.payload?.scheduledDate||item.payload?.dueDate||item.payload?.weekStartDate||item.summary?.targetDate||'';
  const targetTime=item.payload?.time||item.summary?.targetTime||'';
  const changes=[];
  if(item.payload?.title&&item.payload.title!==item.summary?.targetTitle)changes.push(`标题：${item.payload.title}`);
  if(typeof item.payload?.completed==='boolean'&&item.action==='setCompleted')changes.push(item.payload.completed?'标记为已完成':'标记为未完成');
  if(item.payload?.subject)changes.push(`科目：${item.payload.subject}`);
  if(item.payload?.priority)changes.push(`优先级：${item.payload.priority}`);
  if(item.payload?.description||item.payload?.note)changes.push(item.payload.description||item.payload.note);
  return {actionLabel,entityLabel,targetTitle,targetDate,targetTime,changes};
};

function ProposalCard({item,run,open,onRevise}){
  const meta=proposalMeta(item);
  return <div className="beizhi-proposal-card" data-testid="beizhi-proposal-card" data-proposal-id={item.id}>
    <div className="beizhi-proposal-head">
      <span className="beizhi-proposal-badge">{meta.actionLabel}{meta.entityLabel}</span>
      <span className="beizhi-proposal-status">待确认</span>
    </div>
    <strong>{meta.targetTitle}</strong>
    {(meta.targetDate||meta.targetTime)&&<small>目标时间：{[meta.targetDate,meta.targetTime].filter(Boolean).join(' ')}</small>}
    {meta.changes.length>0&&<p>{meta.changes.join(' · ')}</p>}
    <div className="card-links">
      <Action className="button" data-testid="beizhi-proposal-confirm" onClick={()=>run(async()=>{
        try{
          const receipt=await call('tools.execute',{proposal_id:item.id,confirmed:true});
          if(!['applied','committed','duplicate'].includes(receipt.status))throw Error('这项安排没有保存：'+receipt.status);
          companion.dismissProposal(item.id);
          open({title:'安排好了',body:receipt.alreadyApplied?'这项安排已经保存过了。':'已经放进你的梦研日程清单。'});
        }catch(err){
          await companion.refresh().catch(()=>{});
          throw err;
        }
      })}>确认执行</Action>
      <Action className="button secondary" data-testid="beizhi-proposal-reject" onClick={()=>run(async()=>{
        await call('tools.reject',{proposal_id:item.id});
        companion.dismissProposal(item.id);
      })}>拒绝</Action>
      {onRevise&&<button type="button" className="text-button" data-testid="beizhi-proposal-revise" onClick={()=>onRevise(meta.targetTitle)}>要求修改</button>}
    </div>
  </div>;
}

const readImageAttachment=file=>new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onerror=()=>reject(new Error('读取图片失败。'));
  reader.onload=()=>{
    const dataUrl=String(reader.result||'');
    const img=new Image();
    img.onload=()=>resolve({id:Date.now()+'-'+Math.random().toString(36).slice(2),dataUrl,name:file.name||'image',mime:file.type,width:img.naturalWidth,height:img.naturalHeight});
    img.onerror=()=>reject(new Error('图片已损坏或格式不支持。'));
    img.src=dataUrl;
  };
  reader.readAsDataURL(file);
});

// Each visit gets one opportunity. Clearing a draft or returning focus cannot start another.
function useTopicChatOpening(active,blocked){
  const pending=useRef(null);
  const cancel=useCallback(()=>{
    const visit=pending.current;
    if(!visit)return;
    visit.cancelled=true;
    clearTimeout(visit.timer);
    const turn=companion.getSnapshot().turn;
    const turnId=visit.turnId||(visit.requested&&turn?.kind==='topic-open'?turn.turnId:null);
    if(turnId&&visit.cancelledTurn!==turnId){
      visit.cancelledTurn=turnId;
      call('companion.cancelTurn',{turn_id:turnId}).catch(()=>{});
    }
  },[]);
  useLayoutEffect(()=>{
    if(!active)return;
    const visit={cancelled:false,requested:false,turnId:null,cancelledTurn:null,timer:null};
    pending.current=visit;
    const background=()=>{if(document.hidden)cancel();};
    const navigating=()=>{if(location.hash.split('?')[0]!=='#chat')cancel();};
    window.addEventListener('blur',cancel);
    window.addEventListener('pagehide',cancel);
    window.addEventListener('hashchange',navigating);
    document.addEventListener('visibilitychange',background);
    visit.timer=setTimeout(async()=>{
      if(visit.cancelled||document.hidden||!document.hasFocus()||location.hash.split('?')[0]!=='#chat')return;
      try{
        visit.requested=true;
        const result=await call('topic.openChat',{});
        if(!result?.turnId)return;
        if(visit.cancelled&&visit.cancelledTurn!==result.turnId)await call('companion.cancelTurn',{turn_id:result.turnId});
        else visit.turnId=result.turnId;
      }catch{ /* A discretionary greeting must not interrupt ordinary chat. */ }
    },600);
    return ()=>{
      cancel();
      pending.current=null;
      window.removeEventListener('blur',cancel);
      window.removeEventListener('pagehide',cancel);
      window.removeEventListener('hashchange',navigating);
      document.removeEventListener('visibilitychange',background);
    };
  },[active,cancel]);
  useLayoutEffect(()=>{if(blocked)cancel();},[active,blocked,cancel]);
  return cancel;
}

function Conversation({active,dialogOpen,snap,run,notice,open,go,settings}){
  const [input,setInput]=useState(''),[images,setImages]=useState([]),[sending,setSending]=useState(false),[plan,setPlan]=useState(''),[planningOpen,setPlanningOpen]=useState(false),[dragging,setDragging]=useState(false);
  const lock=useRef(false),bottom=useRef(null),list=useRef(null),inputRef=useRef(null),fileRef=useRef(null),follow=useRef(true);
  const {data,stream}=snap;
  const turn=snap.turn?.kind==='topic-open'?null:snap.turn;
  const cancelOpening=useTopicChatOpening(active,Boolean(input||images.length||turn||sending||dialogOpen||!snap.available));
  const visionReady=Boolean(data.settings.remote&&data.settings.hasKey&&data.settings.vision_model);
  useEffect(()=>{if(follow.current&&list.current)list.current.scrollTop=list.current.scrollHeight;},[data.messages,stream,turn,snap.proposals.length,images.length]);
  const addImageFiles=async fileList=>{
    const files=[...(fileList||[])].filter(Boolean);
    if(!files.length)return;
    cancelOpening();
    if(!visionReady){notice?.('还没有配置视觉模型，请在「相处设置 → 可选的画面理解」中填写视觉模型名称。',true);return;}
    let count=images.length;
    const accepted=[];
    for(const file of files){
      const check=validateChatImageFile(file,count);
      if(!check.ok){notice?.(check.error,true);break;}
      try{
        const loaded=await readImageAttachment(file);
        accepted.push(loaded);
        count++;
      }catch(err){
        notice?.(cleanError(err),true);
      }
    }
    if(accepted.length)setImages(prev=>[...prev,...accepted].slice(0,3));
  };
  const captureScreen=()=>run(async()=>{
    cancelOpening();
    if(!visionReady){notice?.('还没有配置视觉模型，请在「相处设置 → 可选的画面理解」中填写视觉模型名称。',true);return;}
    if(images.length>=3){notice?.('单轮最多附上 3 张图片。',true);return;}
    const res=await bridge.captureRegion();
    if(!res||res.canceled||!res.dataUrl)return;
    setImages(prev=>[...prev,{id:Date.now()+'-'+Math.random().toString(36).slice(2),dataUrl:res.dataUrl,name:res.name||'screenshot.png',mime:res.mime||'image/png',width:res.width,height:res.height}].slice(0,3));
  });
  const send=async value=>{
    cancelOpening();
    const text=(value??input).trim();
    const attach=(value!==undefined?[]:images);
    if((!text&&!attach.length)||turn||lock.current)return;
    if(attach.length&&!visionReady){notice?.('还没有配置视觉模型，请在「相处设置 → 可选的画面理解」中填写视觉模型名称。',true);return;}
    lock.current=true;setSending(true);
    try{
      await call('companion.startTurn',{text,images:attach.map(({dataUrl,name})=>({dataUrl,name}))});
      if(value===undefined){setInput(current=>current.trim()===text?'':current);setImages([]);}
    }catch(e){throw e;}finally{lock.current=false;setSending(false);}
  };
  const reviseProposal=title=>{setInput(`关于「${title}」的安排，我想调整一下：`);inputRef.current?.focus();};
  const messages=data.messages||[],pendingUser=turn&&!(messages.at(-1)?.role==='user'&&messages.at(-1)?.text===turn.text);
  return <div className={'beizhi-chat-layout'+(dragging?' is-dragging':'')} onDragOver={e=>{if(e.dataTransfer?.types?.includes('Files')){e.preventDefault();setDragging(true);}}} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget))setDragging(false);}} onDrop={e=>{e.preventDefault();setDragging(false);if(e.dataTransfer?.files?.length)addImageFiles(e.dataTransfer.files);}}><section className="beizhi-conversation" aria-label="和北枳聊天">
    <div className="beizhi-chat-heading"><span><span className={'status-dot '+(snap.available?'online':'')}/>{snap.available?'北枳在这里':'北枳暂时断开'}</span><small>{data.settings.remote&&data.settings.hasKey?'记住相处，也慢慢了解你':'离线陪伴'}{(!data.settings.remote||!data.settings.hasKey)&&<button className="text-button" onClick={settings}>设置模型</button>}</small><button type="button" className="text-button beizhi-planning-toggle" aria-expanded={planningOpen} onClick={()=>setPlanningOpen(value=>!value)}>一起安排{snap.proposals.length?` · ${snap.proposals.length}`:''}</button></div>
    <div className="beizhi-messages" ref={list} role="log" aria-label="聊天记录" aria-live="polite" onScroll={()=>{const el=list.current;follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<100;}}>
      {!messages.length&&!turn&&<div className="beizhi-welcome"><Flower2 size={68} strokeWidth={1}/><h3>我在，慢慢说。</h3><p>可以聊今天，也可以只坐一会儿。<br/>不需要每次来，都带着一个要完成的目标。</p></div>}
      {messages.map((m,i)=><ChatMessage key={m.id||i} role={m.role} text={m.text} evidence={m.evidence} attachments={m.attachments} open={open}/>)}
      {pendingUser&&<ChatMessage role="user" text={turn.text} attachments={turn.attachments}/>}
      {turn&&<ChatMessage role="assistant" text={stream||'在听，也在想…'} pending={!stream}/>}
      {snap.proposals.length>0&&<div className="beizhi-chat-proposals" data-testid="beizhi-chat-proposals">{snap.proposals.filter(item=>item.source!=='panel').map(item=><ProposalCard key={item.id} item={item} run={run} open={open} onRevise={reviseProposal}/>)}</div>}
      <div ref={bottom}/>
    </div>
    <div className="beizhi-chat-prompts">{['今天有点累，想和你待一会儿','看看今天的任务','你最近对我有什么新的了解？'].map(text=><button type="button" key={text} disabled={!!turn||sending} onClick={()=>run(()=>send(text))}>{text}</button>)}</div>
    <form className="beizhi-composer" onBeforeInputCapture={cancelOpening} onCompositionStartCapture={cancelOpening}
      onInputCapture={cancelOpening} onPasteCapture={cancelOpening} onSubmit={e=>{e.preventDefault();follow.current=true;run(()=>send());}}>
      <input ref={fileRef} type="file" accept="image/png,image/jpeg" multiple hidden data-testid="beizhi-image-input" onChange={e=>{addImageFiles(e.target.files);e.target.value='';}}/>
      {images.length>0&&<div className="beizhi-image-previews" data-testid="beizhi-image-previews">{images.map(img=><div className="beizhi-image-chip" key={img.id}><img src={img.dataUrl} alt={img.name}/><span>{img.width}×{img.height}</span><button type="button" data-testid="beizhi-remove-image" aria-label="移除图片" onClick={()=>setImages(prev=>prev.filter(x=>x.id!==img.id))}><X size={13}/></button></div>)}</div>}
      <textarea ref={inputRef} data-testid="beizhi-chat-input" aria-label="对北枳说的话" value={input} maxLength={8000} rows={3} placeholder="想说什么，都可以写在这里…（支持粘贴或拖入 PNG/JPEG）" onChange={e=>setInput(e.target.value)} onPaste={e=>{const files=[...(e.clipboardData?.items||[])].filter(item=>item.kind==='file'&&item.type.startsWith('image/')).map(item=>item.getAsFile()).filter(Boolean);if(files.length){e.preventDefault();addImageFiles(files);}}} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();follow.current=true;run(()=>send());}}}/>
      <div><div className="beizhi-composer-actions"><button type="button" className="button secondary" data-testid="beizhi-pick-image" disabled={!!turn||sending||images.length>=3} onClick={()=>fileRef.current?.click()}><ImagePlus size={14}/>图片</button>{bridge?.captureRegion&&<button type="button" className="button secondary" data-testid="beizhi-capture-region" disabled={!!turn||sending||images.length>=3} onClick={captureScreen}><Scissors size={14}/>截图</button>}<small>Enter 发送</small></div>{turn?<Action data-testid="beizhi-stop-turn" onClick={()=>run(()=>call('companion.cancelTurn',{turn_id:turn.turnId}))}>停止回复</Action>:<button data-testid="beizhi-send" className="button" disabled={sending||(!input.trim()&&!images.length)||!snap.available}><Send size={15}/>{sending?'发送中':'发送'}</button>}</div>
    </form>
    {(!data.settings.remote||!data.settings.hasKey)&&<p className="beizhi-offline">现在可以记录心情和安排任务；更自由的交流需要在相处设置中连接模型。</p>}
  </section><aside className={'beizhi-side-notes'+(planningOpen?' is-open':'')} aria-label="一起安排"><button type="button" className="text-button beizhi-planning-close" onClick={()=>setPlanningOpen(false)}>收起安排 ×</button><Card title={<><Sprout size={18}/>日常就在这里</>}><p>完成一项任务、写下心情、暂停专注，北枳会跟着这些记录了解你的日常。</p><div className="beizhi-small-links"><button onClick={()=>go('moods')}>写下此刻的心情 <ArrowRight size={14}/></button><button onClick={()=>go('focus')}>回到专注时光 <ArrowRight size={14}/></button></div></Card>
    <Card title="一起想想怎么安排" subtitle="先看看她的建议，合适再放进任务清单。"><form onSubmit={e=>{e.preventDefault();run(()=>call('tools.propose',{text:plan}));}}><Field label="想做的事"><textarea rows={3} value={plan} maxLength={4000} onChange={e=>setPlan(e.target.value)} placeholder="例如：明天复习数学，拆成两项任务"/></Field><button className="button secondary" disabled={!plan.trim()}>帮我想个安排</button></form>{snap.proposals.filter(item=>item.source==='panel'||!item.source).map(item=><div className="beizhi-proposal" key={item.id}><strong>{item.summary?.targetTitle||item.payload.title||'调整计划'}</strong><p>{[item.summary?.targetDate||item.payload.scheduledDate||item.payload.weekStartDate,item.summary?.targetTime||item.payload.time,item.payload.subject,item.payload.description||item.payload.note].filter(Boolean).join(' · ')}</p><Action onClick={()=>run(async()=>{const receipt=await call('tools.execute',{proposal_id:item.id,confirmed:true});if(!['applied','committed','duplicate'].includes(receipt.status))throw Error('这项安排没有保存：'+receipt.status);companion.dismissProposal(item.id);open({title:'安排好了',body:'已经放进你的任务清单。'});})}>确认加入</Action><button className="text-button" onClick={()=>run(async()=>{await call('tools.reject',{proposal_id:item.id});companion.dismissProposal(item.id);})}>先不安排</button></div>)}</Card></aside></div>;
}
function ChatMessage({role,text,evidence,attachments,open,pending}){
  const imgs=parseMessageAttachments(attachments).filter(a=>a?.kind==='image');
  return <article className={'beizhi-message '+role+(pending?' is-pending':'')}><span className="beizhi-message-avatar">{role==='user'?'我':<Flower2 size={19}/>}</span><div><small>{role==='user'?'你':'北枳'}</small><p>{text}</p>{imgs.length>0&&<small className="beizhi-message-attachments" data-testid="beizhi-message-attachments">{`附图 ${imgs.length} 张（仅当轮识别，不保留原图）`}</small>}{evidence?.length>0&&<button className="text-button" onClick={()=>open({title:'这次想起的事',content:evidence.map((x,i)=><p key={i} className="beizhi-prose">{x.text}</p>)})}>她想起了这些经历</button>}</div></article>;
}
function useLoad(active,version,loader,run){const loaderRef=useRef(loader);loaderRef.current=loader;useEffect(()=>{if(active)run(()=>loaderRef.current());},[active,version,run]);}
function DailyWorkspace({active,version,open,run,mode}){
  const [day,setDay]=useState(''),[attempt,setAttempt]=useState(0),[state,setState]=useState({value:null,error:'',loading:true});
  useEffect(()=>{
    if(!active)return;
    let current=true;
    setState({value:null,error:'',loading:true});
    call('learning.workspace',day?{day}:{}).then(value=>{if(current)setState({value,error:'',loading:false});}).catch(error=>{if(current)setState({value:null,error:cleanError(error),loading:false});});
    return()=>{current=false;};
  },[active,version,day,attempt]);
  const value=state.value,items=value?.items||[],details=items.filter(item=>item.kind!=='focus_duration'),summary=dailyWorkspaceSummary(value);
  const stateText=mode==='safe'?'自动整理暂缓，已有的理解仍可查看。':!summary.totalsReady||value?.status==='dirty'||value?.status==='pending'?'记录还在更新，完整后再整理。':value?.result_state==='done'?'这一天已整理；普通的一天也可以没有新增理解。':'今天先如实记下，第二天再挑少量值得留下的内容。';
  return <Card title="今天的日子，先放在这里" subtitle="时长是时长，计划是计划；没写下的部分，就留作未知。" className="beizhi-workspace">
    <div className="beizhi-workspace-date"><Field label="查看哪一天"><input data-testid="beizhi-workspace-day" type="date" value={day} onChange={e=>setDay(e.target.value)}/></Field>{day&&<button type="button" className="text-button" onClick={()=>setDay('')}>回到今天</button>}</div>
    {state.loading?<p className="muted" role="status">正在核对这一天的记录…</p>:state.error?<p role="alert">暂时没能翻开：{state.error} <button type="button" className="text-button" onClick={()=>setAttempt(n=>n+1)}>再试一次</button></p>:<div data-testid="beizhi-workspace">
      <div className="beizhi-workspace-summary" role={summary.totalsReady?undefined:'status'}><strong>{summary.label}</strong><span>{value?.day||'今天'} · {summary.description}</span></div>
      {summary.bySubject.length>0&&<p className="beizhi-workspace-subjects">{summary.bySubject.map(row=><span key={row.subject}>{row.subject} {Math.round(row.seconds/60)} 分钟</span>)}</p>}
      {summary.unknowns.map((text,i)=><p className="muted" key={i}>{text}</p>)}<p className="beizhi-workspace-state">{stateText}</p>
      {details.length>0&&<details className="beizhi-workspace-details"><summary>这一天已经记录的片段 · {details.length}</summary>{details.map(item=><article className="beizhi-entry" key={item.item_key}><small>{({focus_note:'学习备注',task_planned:'计划任务',task_completed:'已完成任务',schedule:'日程',mood_note:'心情手记',review:'复盘',conversation:'对话',observation:'随记与见闻'})[item.kind]||'记录'}{item.cross_day?' · 覆盖整段跨日专注':''}</small><p className="beizhi-prose">{item.text}</p><Evidence ids={item.evidence_ids} open={open} run={run}/></article>)}</details>}
    </div>}
  </Card>;
}
function ExperienceBuffer({stage,active,version,open,run}){
  const [snapshot,setSnapshot]=useState(null),[error,setError]=useState('');
  const [limitsByStage,setLimitsByStage]=useState({});
  useEffect(()=>{
    if(!active)return;
    let alive=true;
    setSnapshot(null);
    setError('');
    call('learning.experiences',{stage}).then(value=>{
      if(!alive)return;
      setSnapshot(value);
      setLimitsByStage(previous=>({...previous,[stage]:{charLimit:value.charLimit,itemLimit:value.itemLimit}}));
    }).catch(e=>{if(alive)setError(cleanError(e));});
    return()=>{alive=false;};
  },[stage,active,version]);
  const buffer=snapshot?.stage===stage?snapshot:null;
  const limits=limitsByStage[stage];
  return <div data-testid="beizhi-experience-buffer"><Card title={stage==='current'?'现在经历':'近期经历'} subtitle={stage==='current'?'最近两个有效片段，后续经历到来时逐步替换。':'从现在经历中压缩留下，超过14天或容量后逐步淘汰。'}>
    <p className="muted">{buffer?`${buffer.characters} / ${buffer.charLimit} 字 · ${buffer.items.length} / ${buffer.itemLimit} 个片段`:limits?`正在翻看… 最多 ${limits.charLimit} 字、${limits.itemLimit} 个片段`:'正在翻看…'}。这里是暂存的经历，不代表重点，也不会每次聊天都带入。</p>
    {error&&<p role="alert">{error}</p>}{buffer?.items.map(item=><article key={item.id} className="beizhi-entry" data-experience-id={item.id}><small>{item.day||'日期待核对'} · {item.actor==='beizhi'?'北枳的见闻':'相处片段'}{item.overwritable?' · 后续可替换':''}</small><p className="beizhi-prose">{item.text}</p><Evidence ids={item.evidence_ids} open={open} run={run}/><MemoryActions item={item} open={open}/></article>)}
    {buffer&&!buffer.items.length&&<p className="muted">还没有需要暂存的片段，普通时长与任务仍保留在当天工作区。</p>}
  </Card></div>;
}
function Growth({active,version,workspaceVersion,experienceVersion,mode,run,open,settings}){
  const [layer,setLayer]=useState('recent');
  const load=useCallback(()=>call('learning.growth',{layer}),[layer]);
  const experience=['current','experiences'].includes(layer);
  const {rows,error,retry}=useLearningRows(active&&!experience,version,load);
  const labels={current:'现在经历',experiences:'近期经历',recent:'近期重点',long:'长期精华',core:'共同相处核心',archive:'归档理解'};
  return <div className="beizhi-reading"><DailyWorkspace active={active} version={workspaceVersion} mode={mode} open={open} run={run}/><p className="beizhi-section-note">留下的是从相处中提炼的理解。日常不需要全部变成记忆，知道一件事，也不必每次提起。</p>
    <nav className="beizhi-layer-tabs" aria-label="记忆的层次">{Object.entries(labels).map(([key,label])=><button key={key} type="button" data-memory-layer={key} aria-pressed={layer===key} onClick={()=>setLayer(key)}>{label}</button>)}</nav>
    {experience&&<ExperienceBuffer stage={layer==='current'?'current':'recent'} active={active} version={version+':'+experienceVersion} open={open} run={run}/>}
    {layer==='core'&&<Card title="慢慢形成的相处方式"><p className="beizhi-prose">北枳稳定的底色，与相处中形成的陪伴方式，共同留在这里。普通的学习日不会直接改写她的性格。</p><div className="card-links"><Action className="text-button" onClick={()=>run(async()=>{const doc=await call('memory.document',{name:'共同相处核心.md'});open({title:'共同相处核心',body:doc.text||doc.content||''});})}>阅读共同相处核心</Action><button type="button" className="text-button" onClick={settings}>调整基础设定</button></div></Card>}
    {!experience&&(error?<Card><p role="alert">暂时没能翻开：{error}</p><button type="button" className="text-button" onClick={retry}>再试一次</button></Card>:rows?.length?rows.map(item=><Card key={item.id} title={item.title||labels[layer]}><Understanding item={item} open={open} run={run}/></Card>):<Card><Empty title={rows?'这里暂时没有需要留下的理解':'正在翻看相处的片段'}>{layer==='archive'?'归档只是退出日常背景，原有依据仍可定向回看。':'照常过日子就好。有值得留下的理解时，再慢慢沉淀。'}</Empty></Card>)}
  </div>;
}
function Diaries({active,version,run,open}){
  const [kind,setKind]=useState('letter'),[rows,setRows]=useState(null),[status,setStatus]=useState({});
  const load=async()=>{const [items,info]=await Promise.all([call(kind==='legacy'?'diary.legacy':'diary.list'),call('diary.status')]);setRows(items.filter(x=>kind==='legacy'||x.kind===kind));setStatus(info);};
  useLoad(active,version+kind,load,run);
  return <div className="beizhi-reading"><div className="beizhi-book-tabs">{[['letter','相处日记','一起聊过的事，慢慢记下来'],['reflection','私人日记','自己的见闻和想法'],['legacy','从前的日记','保留从前写下的原文']].map(([key,title,subtitle])=><button key={key} aria-pressed={kind===key} onClick={()=>{setKind(key);setRows(null);}}><BookHeart size={24}/><strong>{title}</strong><small>{subtitle}</small></button>)}</div><div className="beizhi-diary-note"><p>每天 {status.time||'21:30'} 自动写。有值得记的事就多写两句，平淡的日子也可以很短。{status.running?.length?' 正在写了…':''}</p><Action className="text-button" onClick={()=>run(async()=>{await call('diary.compose');open({title:'北枳开始写了',body:'写好后会出现在这本日记里。'});})}>写下今天</Action></div>{status.lastError&&<p className="banner warning">今天的日记还没写好：{status.lastError}</p>}{rows?.length?rows.map((item,i)=><Card className="beizhi-diary-entry" key={item.id||i} title={kind==='legacy'?item.title||'这一天':item.day||'这一天'} subtitle={kind==='legacy'?(item.day||item.occurred_at||'').slice(0,10):item.status==='local_draft'?'简短记录 · 待整理':''}><p className="beizhi-prose">{item.body||item.text}</p>{item.status==='local_draft'&&<p className="muted">{item.draft_reason||'这篇还没完成整理，先留下一点简短记录。'}</p>}<div className="card-links"><Evidence ids={item.evidence_ids} run={run} open={open}/>{kind!=='legacy'&&<Action className="text-button" data-testid="diary-rewrite" onClick={()=>run(async()=>{await call('diary.compose',{date_text:item.day});open({title:'正在重写这一天',body:'会依据当天的原始内容重新写，完成后更新在这里。'});})}>重新写这一天</Action>}</div></Card>):<Card><Empty title={rows?'这一天，还没有想写的事':'正在翻开日记'}>{kind==='legacy'?'可以在相处设置里预览从前的日记，再决定是否接续。':'不必每天写满，想记的时候再留在这里。'}</Empty></Card>}</div>;
}
function Memories({active,version,run,open}){
  const [rows,setRows]=useState(null),[documents,setDocuments]=useState([]),[query,setQuery]=useState(''),[text,setText]=useState('');
  const load=async()=>{const [items,docs]=await Promise.all([call('memory.search',{query}),call('memory.documents')]);setRows(items);setDocuments(docs);};
  useLoad(active,version,load,run);
  return <div className="beizhi-reading"><p className="beizhi-section-note">有些是你亲口告诉她的，有些是她暂时的理解。记错了，可以纠正；不想留了，也能忘记。</p><form className="beizhi-search" onSubmit={e=>{e.preventDefault();run(load);}}><input aria-label="寻找一段记忆" value={query} maxLength={1000} onChange={e=>setQuery(e.target.value)} placeholder="找找某件事、某个科目或那天的心情"/><button className="button secondary">找一找</button></form><details className="beizhi-details"><summary>她的记忆册 · {documents.length} 本</summary><div className="beizhi-document-grid">{documents.map(item=>{const name=typeof item==='string'?item:item.name;return <Action key={name} onClick={()=>run(async()=>{const result=await call('memory.document',{name});open({title:name,body:typeof result==='string'?result:result.content||result.text});})}><Bookmark size={16}/>{name}</Action>;})}</div></details>{rows?.length?rows.map(item=><Card key={item.record_type+item.id}><p className="beizhi-prose">{item.text}</p><details className="beizhi-memory-meta"><summary>关于这段记忆</summary><p>{evidenceText(item)}{item.scope?' · '+item.scope:''}</p><Evidence ids={item.evidence_ids} run={run} open={open}/></details><div className="card-links">{item.record_type==='memory'&&<button className="text-button" onClick={()=>open({title:'重新记住你的意思',edit:true,value:item.text,confirm:async value=>{await call('memory.correct',{item_id:item.id,text:value});await load();}})}>不是这样，改一下</button>}<button className="text-button" onClick={()=>open({title:'让北枳忘记这件事？',body:item.record_type==='memory'?'会忘掉这项理解。你原本的梦研日常记录仍保留。':'会清除北枳保存的这段经历、相关理解与日记；原本的梦研记录仍保留。',confirm:async()=>{await call('memory.forget',{item_id:item.id,record_type:item.record_type});await load();await companion.refresh();}})}>这件事就忘了吧</button></div></Card>):<Card><Empty title={rows?'还没有找到相关的记忆':'正在翻看记忆'}>慢慢相处，不着急把你概括成几个标签。</Empty></Card>}<details className="beizhi-details"><summary>有件事，我希望你记住</summary><form onSubmit={e=>{e.preventDefault();run(async()=>{await call('memory.add',{text});setText('');await load();});}}><Field label="想告诉北枳的事"><textarea rows={3} value={text} maxLength={1000} onChange={e=>setText(e.target.value)}/></Field><button className="button" disabled={!text.trim()}>记住这件事</button></form></details></div>;
}

function Bili(props){return <BiliPanel {...props} bridge={bridge} call={call} companion={companion} Action={Action}/>;}

function DesktopAppearance({run,notice}){
  const [appearance,setAppearance]=useState(null);
  useEffect(()=>{
    if(!bridge?.appearance)return;
    let alive=true;
    bridge.appearance().then(value=>{if(alive)setAppearance(value);}).catch(()=>{});
    const stop=bridge.onEvent((method,value)=>{
      if(alive&&['desktop.avatarChanged','desktop.appearanceChanged'].includes(method))setAppearance(value);
    });
    return()=>{alive=false;stop?.();};
  },[]);
  if(!bridge?.appearance)return null;
  return <Card title="北枳的桌面形象" subtitle="换成你喜欢的角色，桌面上只留一个北枳。">
    <p className="muted">支持 PNG、JPG、WebP、GIF 动图，以及 WebM、MP4 动画，单个文件不超过24 MB。透明背景的图片更适合悬浮显示；文件只复制到这台电脑，不会发送给模型。</p>
    <p role="status" data-testid="beizhi-avatar-status">{appearance?.custom?(appearance.kind==='video'?'正在使用你选择的角色动画':'正在使用你选择的角色图片或动图'):'还没有选择自己的角色形象'}</p>
    <div className="card-links"><Action data-testid="beizhi-avatar-choose" onClick={()=>run(async()=>{
      const value=await bridge.chooseAvatar();
      if(value){setAppearance(value);notice('北枳的形象换好了。');}
    })}>更换北枳形象</Action>
    {appearance?.custom&&<Action className="text-button" onClick={()=>run(async()=>{setAppearance(await bridge.resetAvatar());notice('已恢复默认形象。');})}>恢复默认形象</Action>}</div>
    <label className="beizhi-check"><input type="checkbox" data-testid="beizhi-pet-visible" checked={appearance?.visible??true} disabled={!appearance} onChange={e=>{const visible=e.target.checked;run(async()=>setAppearance(await bridge.setPetVisible(visible)));}}/>显示桌面北枳</label>
    <p className="muted">隐藏后仍可从原导航聊天，也能在这里或托盘菜单重新显示。</p>
  </Card>;
}

function Settings({data,run,open,notice,setTab}){
  const [values,setValues]=useState(()=>({...data.settings,api_key:'',diary_time:data.diaryStatus?.time||'21:30'}));
  const edits=useRef(new Map()),editSequence=useRef(0);
  const edit=(key,value)=>{edits.current.set(key,++editSequence.current);setValues(v=>({...v,[key]:value}));};
  const save=()=>run(async()=>{
    const pending=new Map(edits.current),payload=companionSettingsPayload(values,pending.keys());
    if(!Object.keys(payload).length)return;
    await call('settings.save',{values:payload});
    for(const [key,sequence] of pending)if(edits.current.get(key)===sequence)edits.current.delete(key);
    // Typing while a save is in flight remains an unsaved edit.
    if(Object.hasOwn(payload,'api_key')&&!edits.current.has('api_key'))setValues(v=>({...v,api_key:''}));
    await companion.refresh();notice('相处的方式，记下了。');
  });
  return <div className="beizhi-reading"><DesktopAppearance run={run} notice={notice}/><form onSubmit={e=>{e.preventDefault();save();}}><Card title="我们怎样相处" subtitle="你可以直接告诉她，也可以在这里慢慢调整。"><div className="beizhi-form-grid"><Field label="希望怎么称呼你" hint="留空时跟随梦研的昵称"><input name="beizhi-name" value={values.name||''} placeholder={data.settings.mengyanName||data.settings.effectiveName||'跟随梦研昵称'} maxLength={60} onChange={e=>edit('name',e.target.value)}/></Field><Field label="日记写在几点"><input type="time" value={values.diary_time||'21:30'} required onChange={e=>edit('diary_time',e.target.value)}/></Field></div><Field label="你喜欢的语气"><input value={values.tone||''} maxLength={300} onChange={e=>edit('tone',e.target.value)} placeholder="比如：自然一点，别总是鼓励我，也会和我开玩笑"/></Field><Field label="想让她知道的事"><textarea rows={3} value={values.about||''} maxLength={1800} onChange={e=>edit('about',e.target.value)}/></Field><Field label="日常理解"><Select data-testid="beizhi-memory-pipeline" value={values.memory_pipeline||'layered'} onChange={e=>edit('memory_pipeline',e.target.value)}><option value="layered">日常理解 · 自动整理少量重点</option><option value="safe">暂缓自动整理</option></Select></Field><p className="muted">暂缓时保留已有理解，你仍可以明确告诉她要记住、纠正或忘记什么。</p><label className="beizhi-check"><input type="checkbox" checked={!!values.proactive} onChange={e=>edit('proactive',e.target.checked)}/>允许北枳适时来找我</label><p className="muted">专注与勿扰时保持安静，不会因为没有回复而催促。</p><details className="beizhi-details"><summary>北枳的性格与来历</summary><Field label="希望她是怎样的陪伴者"><textarea rows={7} value={values.persona||''} maxLength={20000} onChange={e=>edit('persona',e.target.value)}/></Field></details><button className="button">保存相处设置</button></Card>
    <Card title="让聊天更自由" subtitle="连接你自己的模型服务，北枳会带着相关记忆与你交流。"><label className="beizhi-check"><input type="checkbox" checked={!!values.remote} onChange={e=>edit('remote',e.target.checked)}/>启用模型聊天</label><div className="beizhi-form-grid"><Field label="服务地址"><input type="url" value={values.base_url||''} onChange={e=>edit('base_url',e.target.value)} placeholder="https://example.com/v1"/></Field><Field label="模型名称"><input value={values.model||''} onChange={e=>edit('model',e.target.value)}/></Field></div><Field label={data.settings.hasKey?'密钥（留空保留已保存密钥）':'模型密钥'} hint={data.settings.hasKey?(data.settings.keyPersisted?'已加密保存在这台电脑。':'本次有效，退出后需重新填写。'):'尚未配置模型密钥。'}><input type="password" autoComplete="new-password" value={values.api_key} onChange={e=>edit('api_key',e.target.value)}/></Field><details className="beizhi-details"><summary>可选的画面理解</summary><Field label="视觉模型名称" hint="与当前服务使用同一个地址和密钥，留空只读文字资料"><input value={values.vision_model||''} onChange={e=>edit('vision_model',e.target.value)}/></Field></details><div className="card-links"><button className="button">保存模型设置</button><button type="button" className="text-button" onClick={()=>open({title:'移除已保存的密钥？',body:'北枳将切换为离线陪伴，已经留下的记忆会保留。',confirm:async()=>{await call('settings.save',{values:{remote:false,remove_key:true,base_url:values.base_url,model:values.model}});setValues(v=>({...v,remote:false,api_key:''}));await companion.refresh();}})}>移除密钥</button></div></Card>
    <Card title="哪些日常可以带进聊天" subtitle="这些资料会随相关问题发送给你选择的模型服务。可随时调整。"><div className="beizhi-form-grid">{Object.entries(values.sharing||{}).map(([key,checked])=><label className="beizhi-check" key={key}><input type="checkbox" checked={checked} onChange={e=>edit('sharing',{...values.sharing,[key]:e.target.checked})}/>{SOURCE_NAMES[key]||key}</label>)}</div><button className="button secondary">保存资料范围</button></Card></form>
    <details className="beizhi-details"><summary>接续从前的北枳与其他记录</summary><p>梦研的任务、心情和专注会自动相连。这里用于接续已有资料。</p><div className="card-links"><Action onClick={()=>run(async()=>{const legacy=await call('source.previewLegacy');open({title:'接续从前的北枳',body:Object.entries(legacy.counts).map(([key,count])=>`${({letter:'来信',reflection:'随记',activity:'活动',favorites:'收藏',feedback:'反馈'})[key]||key} ${count} 条`).join(' · '),confirm:()=>call('source.importLegacy')});})}>预览旧北枳资料</Action><Action onClick={()=>run(()=>bridge.chooseSource('chatgpt'))}>读取 ChatGPT 导出</Action></div>{data.sources.map(item=><div className="beizhi-source-row" key={item.source}><div><strong>{SOURCE_NAMES[item.source]||item.source}</strong><small>{item.source==='mengyan'?'随日常自动更新':`${item.count||0} 条记录`}</small></div>{item.source==='bili_owner'&&<button className="text-button" onClick={()=>setTab('bili')}>连接 B 站</button>}{item.source!=='mengyan'&&(item.count||item.path)?<button className="text-button" onClick={()=>open({title:'清除这份本地副本？',body:'北枳的相关记忆会一并更新，原始资料仍保留。',confirm:async()=>{await call('source.disconnect',{source:item.source});await companion.refresh();}})}>清除副本</button>:null}</div>)}</details>
  </div>;
}

export function CompanionHome({go}){
  if(!companion)return null;
  return <CompanionHomeContent go={go}/>;
}
function CompanionHomeContent({go}){
  const snap=useSyncExternalStore(companion.subscribe,companion.getSnapshot,companion.getSnapshot);
  const context=snap.data?.mengyan?.context;
  const recent=homeChatPreview(snap.data?.messages);
  const text=context?.status==='running'?`你在学${context.subject||'习'}，北枳安静陪着。`:recent||'想说说今天的小事，或者只是待一会儿，都可以。';
  return <button className="beizhi-home" onClick={()=>go('chat')}><span><Flower2 size={26}/></span><div><strong>北枳在这里</strong><p>{text}</p></div><ArrowRight size={18}/></button>;
}
