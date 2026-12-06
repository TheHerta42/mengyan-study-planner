import React,{useEffect,useRef,useState} from 'react';
import {Card,Field} from './components/UI.jsx';
import {explorationWindows,nextExplorationWindow,mergeBiliSettings,biliSettingsPatch,biliSections,needsBiliWindows,connectedBiliAccount,pendingBiliActions,BILI_LIMITS,moreBiliReading} from './bili-settings.mjs';

function Toggle({label,checked,onChange,id}){
  return <label className="beizhi-check"><input type="checkbox" checked={!!checked} data-testid={id} onChange={e=>onChange(e.target.checked)}/>{label}</label>;
}
function Fields({group,fields,value={},edit}){
  return <div className="beizhi-form-grid">{fields.map(([key,label,min,max,step])=><Field key={key} label={label}><input type="number" required min={min} max={max} step={step} data-testid={`bili-${group}-${key}`} value={value[key]??''} onChange={e=>edit(group+'.'+key,e.target.value===''?'':Number(e.target.value))}/></Field>)}</div>;
}
function Windows({windows,onChange,messageOnly=false,captionOnly=false}){
  return <div className="beizhi-bili-windows" data-testid="bili-windows">
    <div className="beizhi-bili-heading"><div><h3>{captionOnly?'可以继续本地课题的时段':messageOnly?'只在这些时段检查消息':'每天可以看视频的时段'}</h3><p className="muted">{messageOnly?'自动探索已关闭，这些时段只用于已开启的消息通道。':'每个时段分别安排，专注时会暂停。'}跨午夜的时段会标明“次日”。</p></div><button type="button" className="button secondary" data-testid="bili-window-add" disabled={windows.length>=BILI_LIMITS.windows} onClick={()=>onChange([...windows,nextExplorationWindow(windows)])}>＋ 添加时段</button></div>
    {windows.map((row,index)=><div className={'beizhi-bili-window'+(messageOnly?' is-message-window':'')} key={index} data-testid="bili-window-row">
      <strong>时段 {index+1}</strong><Field label="开始"><input type="time" required aria-label={`时段${index+1}开始`} value={row.start} onChange={e=>onChange(windows.map((w,i)=>i===index?{...w,start:e.target.value}:w))}/></Field>
      <span className="beizhi-bili-until">至</span><Field label="结束"><input type="time" required aria-label={`时段${index+1}结束`} value={row.end==='24:00'?'00:00':row.end} onChange={e=>onChange(windows.map((w,i)=>i===index?{...w,end:e.target.value}:w))}/></Field>
      {!messageOnly&&<Field label="最多探索"><select aria-label={`时段${index+1}次数`} value={row.wakes} onChange={e=>onChange(windows.map((w,i)=>i===index?{...w,wakes:Number(e.target.value)}:w))}>{Array.from({length:BILI_LIMITS.wakesPerWindow},(_,i)=>i+1).map(n=><option key={n} value={n}>{n} 次</option>)}</select></Field>}
      <span className="muted beizhi-bili-day">{row.end==='24:00'||row.end<row.start?'至次日':''}</span>
      <button type="button" className="text-button" aria-label={`删除时段${index+1}`} disabled={windows.length===1} onClick={()=>onChange(windows.filter((_,i)=>i!==index))}>删除</button>
    </div>)}
    <p className="muted">共 {windows.length} 个时段{messageOnly?'':` · 每天最多 ${windows.reduce((n,w)=>n+Number(w.wakes||0),0)} 次`}。时段不能重叠。</p>
  </div>;
}

const TOPIC_INITIATORS={beizhi:'北枳发起',user:'你发起',shared:'一起发起'};
const TOPIC_CHOICES={continue:'继续',broaden:'拓宽观察',switch:'换一个问题',pause:'暂停',drop:'放下'};
const TOPIC_STATUSES={active:'在追问',paused:'已暂停',dropped:'已放下'};
const MATERIAL_ORIGINS={autonomous:'北枳自主取得',delegated:'你提供或委托',shared:'共同经历',model:'模型生成',unknown:'出处待核对'};
const READING_KINDS={support:'支持',limit:'限制',irrelevant:'无关',unrelated:'无关',insufficient:'待判'};
const refKey=ref=>JSON.stringify([ref.topicId,ref.sourceInstance,ref.scopeId,ref.epoch,ref.grantVersion,ref.recordId,ref.revision]);
const topicAuthorizationVersion=snapshot=>snapshot.topicVersion??snapshot.version;

function TopicCaptionForm({topic,run,call,reload}){
  const [open,setOpen]=useState(false);
  const [submitting,setSubmitting]=useState(false);
  const submit=event=>{
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    const material={title:data.get('title').trim(),caption:data.get('caption').trim()};
    const target=topic?{topicId:topic.topicId}:{question:data.get('question').trim(),subject:data.get('subject').trim()};
    setSubmitting(true);
    run(async()=>{
      try{
        await call('topic.addLocal',{...target,...material});
        setOpen(false);
        await reload();
      }finally{setSubmitting(false);}
    });
  };
  if(!open)return <button type="button" className="text-button" data-testid={topic?'beizhi-topic-add-material':'beizhi-topic-create'}
    onClick={()=>setOpen(true)}>{topic?'添加一份字幕':'发起一个问题'}</button>;
  return <form onSubmit={submit} data-testid="beizhi-topic-form">
    {!topic&&<>
      <Field label="想追的问题"><input name="question" required maxLength={300}/></Field>
      <Field label="具体主题"><input name="subject" required maxLength={80}/></Field>
    </>}
    <Field label="原件标题"><input name="title" required maxLength={160}/></Field>
    <Field label="你有权使用的字幕"><textarea name="caption" rows={4} required maxLength={4000}/></Field>
    <p className="muted">保存即授权北枳在本机读取这份字幕。你可以随时撤回。</p>
    <div className="card-links">
      <button type="submit" className="button secondary" disabled={submitting}>{topic?'保存这份字幕':'保存问题与字幕'}</button>
      <button type="button" className="text-button" disabled={submitting} onClick={()=>setOpen(false)}>取消</button>
    </div>
  </form>;
}

function TopicEntry({topic,scheduledTopicId,authorizationVersion,run,call,reload}){
  const [material,setMaterial]=useState(null);
  const {topicId,status,decision,checkpoint,interest}=topic;
  const materials=topic.materials||[];
  const current=material?.version===authorizationVersion&&
    materials.some(item=>refKey(item.ref)===refKey(material.value.ref))?material.value:null;
  useEffect(()=>{if(material&&!current)setMaterial(null);},[material,current]);
  const scheduled=scheduledTopicId===topicId;
  const localRef=materials.some(item=>item.ref.sourceInstance==='local-caption');
  const chatRef=topic.chatConsent?.enabled ? topic.chatConsent.ref : null;
  const chatMaterial=chatRef&&materials.find(item=>refKey(item.ref)===refKey(chatRef));
  const selectedForChat=Boolean(current&&chatRef&&refKey(current.ref)===refKey(chatRef));
  const [savingConsent,setSavingConsent]=useState(false);
  const [readingBusy,setReadingBusy]=useState(false);
  const basis=new Set([...(decision?.evidenceRefs||[]),...(topic.checkpointRefs||[]),
    ...(interest?.evidenceRefs||[]),...(topic.questionRefs||[])].map(refKey));
  const readings=new Map((interest?.readings||[]).map(row=>[refKey(row.ref),row.kind]));
  const change=(method,values)=>run(async()=>{await call(method,{topicId,...values});await reload();});
  const inspect=ref=>run(async()=>{
    const value=await call('topic.material',{topicId,ref});
    setMaterial({value,version:authorizationVersion});
  });
  const setChatConsent=(ref,enabled)=>run(async()=>{
    setSavingConsent(true);
    try { await call('topic.chatConsent',{topicId,ref,enabled});await reload(); }
    finally { setSavingConsent(false); }
  });
  const fields=current?.fields;
  const connection=topic.readingModel;
  const selectedItem=current&&materials.find(item=>refKey(item.ref)===refKey(current.ref));
  const consent=selectedItem?.readingConsent;
  const permitted=Boolean(connection?.configured&&consent?.online&&consent.model===connection.model&&consent.endpoint===connection.endpoint);
  const readingOps=topic.readings||[];
  const selectedOp=current&&readingOps.find(row=>row.ref&&refKey(row.ref)===refKey(current.ref));
  const readingAction=(method,params)=>run(async()=>{
    setReadingBusy(true);
    try{await call(method,{topicId,ref:current.ref,...params});await reload();}
    finally{setReadingBusy(false);}
  });
  const chatEligible=status==='active'&&current?.ref.sourceInstance==='local-caption'
    &&['shared','delegated'].includes(current.origin)&&['original','caption'].includes(current.evidenceKind)
    &&fields?.title?.trim()&&fields?.caption?.trim()
    &&(topic.questionRefs||[]).every(ref=>refKey(ref)===refKey(current.ref));

  return <article className="beizhi-entry" data-testid="beizhi-topic-row">
    <h3>{topic.question||'原问题的依据已撤回'}</h3>
    <small>{[TOPIC_INITIATORS[topic.initiator],topic.subject,TOPIC_STATUSES[status]].filter(Boolean).join(' · ')}</small>
    {readingOps.map(row=>{
      const source=row.ref&&materials.find(item=>refKey(item.ref)===refKey(row.ref));
      if(!source)return null;
      return <section key={row.operationId} className="beizhi-entry" data-testid="beizhi-online-result">
        <strong>{row.state==='complete'?(READING_KINDS[row.kind]||'已判读'):row.state==='running'?'正在判读':'待判'}</strong>
        <button type="button" className="text-button" onClick={()=>inspect(source.ref)}>《{source.title||'原件'}》 · 第 {source.ref.revision} 版</button>
        {row.reason&&<p>{row.reason}</p>}
        {row.quote&&<blockquote>{row.quote}</blockquote>}
        {row.condition&&<p className="muted">适用条件 · {row.condition}</p>}
        {row.actualModel&&<small>服务回报模型 · {row.actualModel}</small>}
      </section>;
    })}
    {decision&&<div data-testid="beizhi-topic-decision">
      <p><strong>{TOPIC_CHOICES[decision.choice]}</strong> · {decision.redacted?'原依据已撤回。':decision.reason}</p>
      {decision.limitation&&<p className="muted">{decision.limitation}</p>}
    </div>}
    {topic.lastWake?.reason&&<p className="muted">{topic.lastWake.reason}</p>}
    {checkpoint?.redacted?<p className="muted">这次交回的见闻已有依据撤回。</p>:checkpoint&&<div data-testid="beizhi-topic-checkpoint">
      {checkpoint.finding&&<p className="beizhi-prose">{checkpoint.finding}</p>}
      {checkpoint.uncertainty&&<p className="muted">{checkpoint.uncertainty}</p>}
    </div>}
    {topic.nextQuestion&&<p className="beizhi-prose" data-testid="beizhi-topic-next"><strong>下一问</strong> · {topic.nextQuestion}</p>}
    {interest&&<div data-testid="beizhi-topic-interest">
      {['recent','revised'].includes(interest.status)&&<p className="beizhi-prose">
        <strong>{interest.status==='revised'?'近期兴趣已修订':'近期兴趣'}</strong> · {interest.futureUse}
      </p>}
      {interest.status==='archived'&&<p className="muted">
        {interest.archivedFor==='age'?'近期兴趣已归档，原件已超出近期时段。':'近期兴趣已归档，当前依据不足。'}
      </p>}
      <small>独立支持原件 {interest.supportCount} 份 · {interest.days.length} 个本地日期</small>
    </div>}
    {materials.length>0&&<div className="card-links">
      {materials.map(item=><button key={refKey(item.ref)} type="button" className="text-button" data-testid="beizhi-topic-material"
        onClick={()=>inspect(item.ref)}>{({support:'支持 · ',limit:'限制 · ',unrelated:'无关 · ',insufficient:'待核 · '})[readings.get(refKey(item.ref))]||
          (basis.has(refKey(item.ref))?'依据 · ':'')}{item.title||'核对原件'}</button>)}
    </div>}
    {chatRef&&<div className="card-links">
      <span>已允许北枳下次在本机聊天中接着谈《{chatMaterial?.title||'所选原件'}》。</span>
      <button type="button" className="text-button" disabled={savingConsent} data-testid="beizhi-topic-chat-revoke"
        onClick={()=>setChatConsent(chatRef,false)}>撤销聊天许可</button>
    </div>}
    {fields&&<section className="beizhi-entry" data-testid="beizhi-topic-material-preview">
      <strong>{fields.title||'原件'}</strong>
      <small>{MATERIAL_ORIGINS[current.origin]} · {current.localDay}</small>
      <p className="beizhi-prose">{fields.caption||fields.transcript||fields.text||fields.excerpt}</p>
      {fields.url&&<a href={fields.url} target="_blank" rel="noreferrer">打开原件</a>}
      {connection&&status==='active'&&<div className="beizhi-entry" data-testid="beizhi-online-consent">
        <strong>在线判读</strong>
        {connection.configured?<><p className="muted">允许后，北枳可把当前问题和这版原件的选中片段发给 {connection.model}（{connection.endpoint}）判读。</p>
          <div className="card-links">
            <button type="button" className="text-button" disabled={readingBusy}
              onClick={()=>readingAction('topic.readingConsent',{purpose:'online',enabled:!permitted,model:connection.model,endpoint:connection.endpoint})}>
              {permitted?'撤销这份原件的联网许可':'允许这个模型判读这份原件'}
            </button>
            {permitted&&selectedOp?.state!=='complete'&&<button type="button" className="button secondary"
              disabled={readingBusy||selectedOp?.state==='running'} onClick={()=>readingAction('topic.readOnline',{})}>
              {selectedOp?.state==='running'?'正在判读':selectedOp?'继续这次判读':'判读这份原件'}
            </button>}
          </div></>:<p className="muted">待判。可在北枳的模型设置中接通在线模型。</p>}
      </div>}
      <div className="card-links">
        {chatEligible&&!selectedForChat&&<button type="button" className="button secondary" disabled={savingConsent}
          data-testid="beizhi-topic-chat-consent" onClick={()=>setChatConsent(current.ref,true)}>
          {chatRef?'改用这份原件，从明天起在本机聊天时接着谈':'允许从明天起在本机聊天时接着谈这份原件'}
        </button>}
        {current.ref.sourceInstance==='local-caption'&&<button type="button" className="text-button" data-testid="beizhi-topic-revoke"
          onClick={()=>change('topic.revokeLocal',{ref:current.ref})}>撤回这份字幕</button>}
        <button type="button" className="text-button" onClick={()=>setMaterial(null)}>收起原件</button>
      </div>
    </section>}
    <div className="card-links">
      {status!=='dropped'&&<button type="button" className="text-button" data-testid="beizhi-topic-toggle"
        onClick={()=>change('topic.pause',{paused:status==='active'})}>{status==='active'?'暂停追问':'恢复追问'}</button>}
      {(scheduled||(status==='active'&&localRef))&&<button type="button" className="text-button" data-testid="beizhi-topic-schedule"
        aria-pressed={scheduled} onClick={()=>change('topic.schedule',{enabled:!scheduled})}>
        {scheduled?'停用空闲追问':'交给北枳在空闲时继续'}
      </button>}
    </div>
    {status==='active'&&<TopicCaptionForm topic={topic} run={run} call={call} reload={reload}/>}
  </article>;
}

function TopicBoard({value,authorizationVersion,run,call,reload}){
  const topics=value.topics||[];
  return <section data-testid="beizhi-topic-board">
    <Card title="北枳在追的问题" subtitle="空闲追问使用下方的探索时段，专注时暂停。">
      {topics.map(topic=><TopicEntry key={topic.topicId} topic={topic} scheduledTopicId={value.scheduledTopicId} authorizationVersion={authorizationVersion}
        run={run} call={call} reload={reload}/>)}
      <TopicCaptionForm run={run} call={call} reload={reload}/>
    </Card>
  </section>;
}

export default function BiliPanel({active,snap,run,open,bridge,call,companion,Action}){
  const [status,setStatus]=useState(null),[config,setConfig]=useState(null),[saving,setSaving]=useState(false),[connecting,setConnecting]=useState(''),[folderIds,setFolderIds]=useState(null);
  const [topics,setTopics]=useState(null);
  const authorizationVersion=topicAuthorizationVersion(snap);
  const edits=useRef(new Map()),editSequence=useRef(0),loadSequence=useRef(0),draft=useRef(null),folderDirty=useRef(false);
  const topicLoadSequence=useRef(0);
  const loadTopics=async()=>{
    const version=topicAuthorizationVersion(companion.getSnapshot());
    const request=++topicLoadSequence.current;
    const value=await call('topic.list');
    if(request!==topicLoadSequence.current||version!==topicAuthorizationVersion(companion.getSnapshot()))return;
    setTopics(value?{...(Array.isArray(value)?{topics:value}:value),authorizationVersion:version}:null);
  };
  const load=async()=>{
    const request=++loadSequence.current;
    const [value,accounts]=await Promise.all([call('bili.status'),call('bili.accounts')]);
    if(request!==loadSequence.current)return;
    setStatus(value);companion.setBiliAccounts(accounts);
    setConfig(current=>{const next=mergeBiliSettings(value.config,current,edits.current.keys());draft.current=next;return next;});
  };
  const loadRef=useRef(load);loadRef.current=load;
  useEffect(()=>{if(active)run(()=>loadRef.current());return()=>{loadSequence.current++;};},[active,snap.version,snap.biliVersion,run]);
  const loadTopicsRef=useRef(loadTopics);loadTopicsRef.current=loadTopics;
  useEffect(()=>{
    if(active)loadTopicsRef.current().catch(()=>{});
    return()=>{topicLoadSequence.current++;};
  },[active,authorizationVersion]);
  useEffect(()=>{if(!active||!snap.login)return;setConnecting('');const timer=setTimeout(()=>run(()=>call('bili.pollLogin',{challenge_id:snap.login.id})),2600);return()=>clearTimeout(timer);},[active,snap.login,run]);
  useEffect(()=>{if(snap.error||snap.biliVersion)setConnecting('');},[snap.error,snap.biliVersion]);
  useEffect(()=>{if(snap.folders&&!folderDirty.current)setFolderIds(snap.folders.filter(x=>x.selected).map(x=>String(x.id)));},[snap.folders]);
  const editMany=patch=>{
    for(const key of Object.keys(patch))edits.current.set(key,++editSequence.current);
    setConfig(current=>{const next=mergeBiliSettings(current,current,[]);for(const [path,value] of Object.entries(patch)){const [group,key]=path.split('.');if(key)next[group][key]=value;else next[group]=value;}draft.current=next;return next;});
  };
  const edit=(path,value)=>editMany({[path]:value});
  const save=async()=>{
    const pending=new Map(edits.current),values=biliSettingsPatch(draft.current,pending.keys());
    if(!Object.keys(values).length)return;
    setSaving(true);
    try{
      await call('bili.configure',{values});
      for(const [key,sequence] of pending)if(edits.current.get(key)===sequence)edits.current.delete(key);
      await loadRef.current();
      open({title:'B站设置已保存',body:'之后会按这些时段和开关运行。'});
    }finally{setSaving(false);}
  };
  const accounts=snap.biliAccounts||{},owner=connectedBiliAccount(accounts,'owner'),sections=biliSections(config||{});
  useEffect(()=>{folderDirty.current=false;setFolderIds(null);},[owner.uid]);
  const pending=pendingBiliActions(status?.drafts),sharing=!!(config?.share.enabled&&config.share.via!=='app');
  const anySend=config&&(config.social.dm||config.social.comment||config.social.live);
  const localSchedule=!!topics?.scheduledTopicId;
  return <div className="beizhi-reading beizhi-bili-panel">
    {topics?.authorizationVersion===authorizationVersion&&<TopicBoard value={topics} authorizationVersion={authorizationVersion}
      run={run} call={call} reload={()=>loadTopicsRef.current()}/>}
    <Card title="B站连接" subtitle="连接好以后，账号信息会自动带入。日常交流留在B站，这里只调整连接和运行方式。">
      <div className="beizhi-account-grid">{['owner','beizhi'].map(role=>{const account=connectedBiliAccount(accounts,role);return <article className="beizhi-bili-account" key={role} data-testid={`bili-account-${role}`}>
        <div className="beizhi-bili-heading"><strong>{role==='owner'?'你的B站账号':'北枳的B站账号'}</strong><span className={'beizhi-bili-badge'+(account.connected?' is-connected':'')}>{account.connected?'已连接':'未连接'}</span></div>
        <p className="beizhi-bili-account-name">{account.name}</p><p className="muted" data-testid={`bili-uid-${role}`}>{account.connected?'UID '+account.uid+' · 已自动带入':'扫码后自动识别昵称和UID，无需填写'}</p>
        <small>{role==='owner'?'用于同步你允许的观看记录与收藏':'用于北枳的探索和已开启的B站互动'}{account.temporary?' · 仅本次运行有效':''}</small>
        <div className="card-links"><Action disabled={!!connecting||!!snap.login} data-testid={`bili-connect-${role}`} onClick={()=>run(async()=>{setConnecting(role);try{await call('bili.beginLogin',{role});}catch(e){setConnecting('');throw e;}})}>{connecting===role?'正在准备二维码…':account.connected?'更换账号':'扫码连接'}</Action>
        {account.connected&&<Action className="text-button" onClick={()=>run(async()=>{await call('bili.disconnect',{role});await load();})}>断开连接</Action>}</div>
      </article>;})}</div>
      {snap.login&&<div className="beizhi-login" role="status"><strong>{snap.login.role==='owner'?'连接你的账号':'连接北枳的账号'}</strong>{snap.login.qr_png?<><img alt="B站登录二维码" src={'data:image/png;base64,'+snap.login.qr_png}/><p>{snap.login.status==='scanned'?'已扫码，等待手机确认':'请用B站手机App扫码确认'}</p></>:<p>二维码正在准备。</p>}<Action onClick={()=>run(async()=>{await call('bili.cancelLogin',{challenge_id:snap.login.id});companion.cancelLogin();setConnecting('');})}>取消扫码</Action></div>}
    </Card>
    {config&&<form onSubmit={e=>{e.preventDefault();run(save);}}>
      <Card title="自动同步与探索" subtitle="平时自动进行，不需要在这里手动找视频或再次分享。">
        <Toggle id="bili-activity-sync" label="同步我的观看与收藏" checked={config.activitySync} onChange={v=>edit('activitySync',v)}/>
        {sections.sync&&<div className="beizhi-bili-section"><Fields group="root" fields={[["syncMinutes","更新间隔（分钟）",1,10080]]} value={config} edit={(_path,v)=>edit('syncMinutes',v)}/>
          <details className="beizhi-details"><summary>选择参与同步的收藏夹</summary><p className="muted">{owner.connected?'已连接你的账号，可选择需要同步的收藏夹。':'先连接你的B站账号，之后会自动同步。'}</p><Action disabled={!owner.connected} onClick={()=>run(()=>call('bili.folders'))}>读取收藏夹</Action>{snap.folders?.map(x=><Toggle key={x.id} label={x.title} checked={folderIds?.includes(String(x.id))} onChange={v=>{folderDirty.current=true;setFolderIds(ids=>v?[...(ids||[]),String(x.id)]:(ids||[]).filter(id=>id!==String(x.id)));}}/>)}{snap.folders&&<Action disabled={!owner.connected} onClick={()=>run(async()=>{await call('bili.syncAccount',{folder_ids:folderIds||[]});folderDirty.current=false;})}>保存收藏夹并同步</Action>}</details>
        </div>}
        <Toggle id="bili-exploration-enabled" label="让北枳按时段自己探索" checked={config.enabled} onChange={v=>edit('enabled',v)}/>
        {needsBiliWindows(config)||localSchedule?<div className="beizhi-bili-section"><Windows messageOnly={!sections.exploration&&!localSchedule}
          captionOnly={localSchedule&&!sections.exploration} windows={explorationWindows(config)} onChange={v=>edit('exploration.windows',v)}/>
          {sections.exploration&&<><div className="beizhi-form-grid">{[['topics','一起关心的话题'],['ownInterests','北枳自己的兴趣']].map(([key,label])=><Field key={key} label={label} hint="多个话题用顿号分开"><input value={(config[key]||[]).join('、')} onChange={e=>edit(key,e.target.value.split(/[、,，]/).map(v=>v.trim()).filter(Boolean))}/></Field>)}</div>
          <details className="beizhi-details"><summary>探索频率与阅读方式</summary><button type="button" className="button secondary" data-testid="bili-more-reading" onClick={()=>editMany(moreBiliReading(config))}>多看一些</button><p className="muted">提高到每次30条候选、认真读10条，每段至少6次。先调整到表单，保存后生效；不会开启发送通道。阅读是读取资料与可用画面，不等于完整播放。</p><Fields group="exploration" fields={[["minGapMin","两次探索至少相隔（分钟）",1,10080],["skipChance","偶尔跳过的概率",0,1,.01],["maxVideos","每次最多候选视频",1,BILI_LIMITS.maxVideos],["deepRead","每次认真读几条",1,BILI_LIMITS.deepRead]]} value={config.exploration} edit={edit}/>
            {[['comments','读取部分热评'],['danmaku','读取弹幕热点'],['frames','尝试读取画面']].map(([key,label])=><Toggle key={key} label={label} checked={config.read[key]} onChange={v=>edit('read.'+key,v)}/>)}
            {config.read.frames&&<p className="muted">{status?.capabilities?.frameExtraction?'画面抽取可用':'画面抽取需要ffmpeg'} · {status?.capabilities?.visionAnalysis?'已验证画面理解':status?.capabilities?.visionConfigured?'视觉模型待阅读时验证':'尚未配置视觉模型'}</p>}
          </details></>}
        </div>:<p className="muted">自动探索已关闭，相关时段和阅读选项已收起。</p>}
      </Card>
      <Card title="在B站交流" subtitle="你可以直接在B站给北枳发私信、分享视频，不用在梦研里另写一份草稿。">
        <div className="beizhi-bili-channel"><Toggle id="bili-dm-enabled" label="启用B站私信通道" checked={sections.dm} onChange={v=>v?edit('listeners.dm',true):editMany({'listeners.dm':false,'social.dm':false})}/>
          {sections.dm&&<div className="beizhi-bili-section" data-testid="bili-dm-options"><Field label="你的B站UID" hint={owner.connected?'来自已连接账号，无需手动填写。':'扫码连接你的账号后会自动带入。'}><input readOnly value={owner.uid} placeholder="扫码后自动填写" data-testid="bili-owner-id"/></Field>
            <Toggle label="留意你发来的私信" checked={config.listeners.dm} onChange={v=>edit('listeners.dm',v)}/><Toggle label="允许向你发送私信" checked={config.social.dm} onChange={v=>edit('social.dm',v)}/><p className="muted">只面向你的已连接账号；发送需要互相关注。开启通道不会跳过每条内容的发送确认。</p>
          </div>}</div>
        <div className="beizhi-bili-channel"><Toggle id="bili-comments-enabled" label="启用评论互动" checked={config.listeners.comments||config.social.comment} onChange={v=>v?edit('listeners.comments',true):editMany({'listeners.comments':false,'social.comment':false})}/>
          {(config.listeners.comments||config.social.comment)&&<div className="beizhi-bili-section"><Toggle label="留意评论回复" checked={config.listeners.comments} onChange={v=>edit('listeners.comments',v)}/><Toggle label="允许发送评论" checked={config.social.comment} onChange={v=>edit('social.comment',v)}/></div>}</div>
        <div className="beizhi-bili-channel"><Toggle id="bili-live-enabled" label="启用直播互动" checked={sections.live} onChange={v=>v?edit('listeners.live',true):editMany({'listeners.live':false,'social.live':false})}/>
          {sections.live&&<div className="beizhi-bili-section" data-testid="bili-live-options"><Field label="直播间编号"><input required inputMode="numeric" pattern="[1-9][0-9]{0,19}" value={config.social.roomId} data-testid="bili-room-id" onChange={e=>edit('social.roomId',e.target.value)}/></Field><Toggle label="留意直播弹幕" checked={config.listeners.live} onChange={v=>edit('listeners.live',v)}/><Toggle label="只留意你的弹幕" checked={config.listeners.ownerOnly} onChange={v=>edit('listeners.ownerOnly',v)}/><Toggle label="允许发送直播弹幕" checked={config.social.live} onChange={v=>edit('social.live',v)}/></div>}</div>
        <div className="beizhi-bili-channel"><Toggle id="bili-share-enabled" label="通过B站分享视频给你" checked={sharing} onChange={v=>editMany({'share.enabled':v,...(v&&config.share.via==='app'?{'share.via':'dm'}:{})})}/>
          {sharing&&<div className="beizhi-bili-section" data-testid="bili-share-options"><Field label="分享去哪里"><select value={config.share.via} onChange={e=>edit('share.via',e.target.value)}><option value="dm">B站私信</option><option value="comment">视频评论区</option></select></Field><Fields group="share" fields={[["dailyLimit","每天最多分享几条",1,BILI_LIMITS.shareDaily],["repeatDays","相同视频多少天内不再分享",1,3650],["minScore","分享最低评分",1,20]]} value={config.share} edit={edit}/><p className="muted">只整理有理由的分享，再由你确认发送。所选私信或评论发送通道也需要开启。</p></div>}</div>
        {sections.listeners&&<details className="beizhi-details"><summary>消息检查频率</summary><Fields group="listeners" fields={[["intervalSeconds","检查间隔（秒）",10,86400]]} value={config.listeners} edit={edit}/><Toggle id="bili-listeners-allDay" label="探索时段之外也留意消息" checked={config.listeners.allDay} onChange={v=>edit('listeners.allDay',v)}/></details>}
      </Card>
      <details className="beizhi-details"><summary>高级请求限制</summary><p className="muted">读取次数是接口请求数，一条视频可能需要多次。这里放宽本机额度；平台要求暂停时仍会停止，发送仍需逐条确认。</p><Fields group="risk" fields={[["minGapMs","请求至少相隔（毫秒）",500,60000],["readHourly","每小时最多读取",1,BILI_LIMITS.readHourly],["readDaily","每天最多读取",1,BILI_LIMITS.readDaily],...(anySend?[["writeHourly","每小时最多发送",1,BILI_LIMITS.writeHourly],["writeDaily","每天最多发送",1,BILI_LIMITS.writeDaily]]:[]),...(config.social.comment||config.social.live?[["writeGapSec","评论／弹幕发送冷却（秒）",10,604800]]:[]),...(config.social.dm?[["dmGapSec","私信发送冷却（秒）",5,604800]]:[])]} value={config.risk} edit={edit}/></details>
      <div className="beizhi-bili-save"><button className="button" data-testid="bili-save" disabled={saving||!edits.current.size}>{saving?'正在保存…':'保存B站设置'}</button><span className="muted">{edits.current.size?'有尚未保存的调整':'设置已保存'}</span></div>
    </form>}
    {!!pending.length&&<Card title="待确认发送" subtitle="只有确实准备好的内容才会出现在这里，无需你手写消息。">{pending.map(item=><article className="beizhi-entry" key={item.id}><strong>{({share_dm:'视频分享 · B站私信',share_comment:'视频分享 · 评论',owner_dm:'B站私信',reply_comment:'评论回复',live_danmaku:'直播弹幕'})[item.kind]||'B站发送'}</strong><p className="beizhi-prose">{item.text}</p>{['unknown','sending'].includes(item.status)?<p className="muted">发送结果待核实，暂不允许重复发送。</p>:<Action onClick={()=>open({title:'确认发送到B站？',body:item.text,confirm:async()=>{await call('bili.executeDraft',{draft_id:item.id,confirmed:true});await load();}})}>确认发送</Action>}</article>)}</Card>}
    <details className="beizhi-details"><summary>运行情况{(config?.enabled||localSchedule)&&status?.plan?.atText?' · 下次 '+status.plan.atText:''}</summary><p className="muted">{localSchedule?'按保存的时段继续本地课题。':config?.enabled?'按保存的时段自动安排探索。':'自动探索已暂停。'}</p>{status?.lastError&&<p className="banner warning">{status.lastError}</p>}<ul>{status?.prohibitions?.map(x=><li key={x}>{x}</li>)}</ul></details>
    {!!snap.videos.length&&<details className="beizhi-details"><summary>最近的见闻 · {snap.videos.length}</summary>{snap.videos.map((v,i)=><article className="beizhi-entry" key={v.bvid||i}><strong>{v.title}</strong><p className="beizhi-prose">{v.understanding||v.text}</p><Action className="text-button" onClick={()=>run(()=>bridge.openVideo(v.bvid))}>在B站打开</Action></article>)}</details>}
  </div>;
}
