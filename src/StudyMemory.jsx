import React, {useEffect, useRef, useState} from 'react';
import {store} from './client-store.js';
import {Field} from './components/UI.jsx';
import {planLink} from './study-plan-links.js';
import {StudySourceLink} from './StudyReviewArchive.jsx';

const kinds={independent:'无提示独立首答',prompted:'提示后补答',correction:'看过解析后的订正',author:'作者观点'};
const decisions={independent:'这次能独立说明依据','evidence-needed':'这次仍缺关键依据',uncertain:'现有证据不足',irrelevant:'与这项目标无关'};
const relations={support:'与原判断一致',counterexample:'出现反例，缩小原判断的范围',irrelevant:'与本次安排无关',insufficient:'还缺判断所需的依据'};
const sourceKey=source=>JSON.stringify([source.searchId,source.sourceId,source.version]);
const refOf=({searchId,sourceId,version})=>({searchId,sourceId,version});

export function memoryIntent(text){
  const value=text.trim();
  if(/^(你好[呀啊哇]?|您好|嗨|哈[啰喽]|早[安呀啊]?|下午好|晚上好|hello|hi)[！!。,.，～~？?\s]*$/i.test(value))return 'greet';
  if(/(?:调整|改改|修改|重排).{0,12}(?:下一|下次|练习)|(?:下一题|下次练习).{0,12}(?:调整|怎么安排|怎么改)/.test(value))return 'adjust';
  if(/上次.{0,16}(?:卡|难|错|怎么答|写了|作答|练了)|回顾.{0,10}(?:学习|作答|首答|上次)|回看.{0,8}(?:首答|作答|原句)/.test(value))return 'recall';
  return null;
}
function initialDraft(goal){return {requestId:crypto.randomUUID(),topic:goal,material:'',answer:'',kind:'independent',source:''};}
export const memoryDraftKey=(epoch,planId,taskId)=>'studyMemoryEntry:'+epoch+':'+planId+':'+taskId;
function shortRecord(record){return kinds[record.kind]||'作答记录';}

export function EvidenceRecords({evidence,onOpen}){
  if(!evidence?.records?.length)return null;
  return <ol className="memory-records">{evidence.records.map(record=><li key={record.id}>
    <strong>{shortRecord(record)} · {record.topic}</strong>
    {record.createdAt&&<small>　{new Date(record.createdAt).toLocaleString('zh-CN')}</small>}
    {(record.quote||record.answer)&&<blockquote>{record.quote||record.answer}</blockquote>}
    <button type="button" className="text-button" onClick={()=>onOpen(record.id)}>查看这条原件 · 第 {record.version} 版</button>
  </li>)}</ol>;
}

function RecordEditor({record,busy,onSave,onCancel}){
  const [decision,setDecision]=useState(record.decision||'uncertain');
  const [quote,setQuote]=useState(record.quote||'');
  const [reason,setReason]=useState('');
  return <form onSubmit={e=>{e.preventDefault();onSave({decision,quote:quote.trim(),reason:reason.trim()});}}>
    <fieldset disabled={busy}><legend>纠正对这一次表现的解释</legend>
      <Field label="修正后的判断"><select value={decision} onChange={e=>setDecision(e.target.value)}>
        {Object.entries(decisions).map(([key,label])=><option value={key} key={key}>{label}</option>)}</select></Field>
      <Field label="引用的作答原句"><textarea required={decision!=='uncertain'} maxLength={800} rows={2} value={quote} onChange={e=>setQuote(e.target.value)}/></Field>
      <Field label="为什么需要纠正"><textarea required rows={2} maxLength={800} value={reason} onChange={e=>setReason(e.target.value)}/></Field>
      <div className="card-links"><button className="button" disabled={!reason.trim()||(decision!=='uncertain'&&!quote.trim())}>保存纠正</button>
        <button type="button" className="button secondary" onClick={onCancel}>取消</button></div>
    </fieldset></form>;
}

export default function StudyMemory({plan,epoch,online,onPreview,onInvalidate,onBack,initialIntent,openRequest,initialTaskId,onSelectTask}){
  const [taskId,setTaskId]=useState(()=>plan.tasks.some(t=>t.taskId===initialTaskId)?initialTaskId:plan.tasks[0]?.taskId||'');
  const [draft,setDraft]=useState(()=>initialDraft(plan.goal));
  const [entry,setEntry]=useState(initialIntent==='record');
  const [draftReady,setDraftReady]=useState(false);
  const [result,setResult]=useState(null);
  const [record,setRecord]=useState(null);
  const [editing,setEditing]=useState(false);
  const [confirm,setConfirm]=useState('');
  const [sourceView,setSourceView]=useState(false);
  const [lookup,setLookup]=useState('');
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const requests=useRef(null);
  const section=useRef(null);
  const reference=useRef(null);
  const sourceMap=new Map();
  for(const binding of plan.bindings||[])for(const source of binding.sources||[])sourceMap.set(sourceKey(source),source);
  for(const source of [...(plan.evidence?.sources||[]),...(record?.sources||[])])sourceMap.set(sourceKey(source),source);
  const sources=[...sourceMap.values()];
  const disabled=busy||!online||!epoch;
  const entryKey=memoryDraftKey(epoch,plan.planId,taskId);
  useEffect(()=>{
    let current=true;
    setDraftReady(false);
    store.getLocal(entryKey).then(saved=>{
      if(current){setDraft(saved||initialDraft(plan.goal));setDraftReady(true);}
    }).catch(failure=>{if(current)setError(failure.message);});
    return ()=>{current=false;};
  },[entryKey,plan.goal]);
  const api=(path,body,signal)=>store.api('study/memory/'+path,{method:'POST',body:{planId:plan.planId,serverEpoch:epoch,...body},signal,timeout:path==='assess'?110000:15000});
  useEffect(()=>()=>requests.current?.abort(),[]);
  useEffect(()=>{section.current?.focus({preventScroll:true});section.current?.scrollIntoView({block:'nearest'});},[]);
  useEffect(()=>{if(record){reference.current?.focus({preventScroll:true});reference.current?.scrollIntoView({block:'nearest'});}},[record?.id]);
  async function run(action){
    if(requests.current||!online||!epoch)return;
    const controller=new AbortController();
    requests.current=controller;setBusy(true);setError('');setNotice('');
    try{await action(controller.signal);}
    catch(failure){if(!controller.signal.aborted)setError(failure.message);}
    finally{if(requests.current===controller)requests.current=null;if(!controller.signal.aborted)setBusy(false);}
  }
  function clearSelection(){setRecord(null);setEditing(false);setConfirm('');}
  function query(intent,source){
    return run(async signal=>{
      clearSelection();setResult(null);setEntry(false);setSourceView(intent==='source');
      const data=await api('query',{intent,...(taskId&&{taskId}),...(source&&{ref:refOf(source)})},signal);
      if(signal.aborted)return;
      setResult({...data,intent});
    });
  }
  function open(id){
    return run(async signal=>{
      clearSelection();setEntry(false);
      const {record:current}=await api('open',{id},signal);
      if(!signal.aborted)setRecord(current);
    });
  }
  useEffect(()=>{
    if(!epoch||!online)return;
    if(openRequest?.id)void open(openRequest.id);
    else if(['recall','adjust','greet','source'].includes(initialIntent))void query(initialIntent);
  },[openRequest?.id,initialIntent,epoch,online]);
  async function updateRecord(path,body){
    return run(async signal=>{
      const previous=record;
      const data=await api(path,body,signal);
      if(signal.aborted)return;
      clearSelection();setResult(null);setEntry(false);
      if(['correct','forget','withdraw-source'].includes(path))await store.notifyStudyEvidenceChange();
      if(path==='forget'&&previous?.reviewId)await store.discardStudyReviewDrafts(previous.reviewId);
      await onInvalidate(plan.planId);
      if(signal.aborted)return;
      if(path==='forget'){setNotice('已忘掉这次作答，安排依据已重新核对。');return;}
      if(path==='withdraw-source'){setNotice('已撤回所选来源，保留的依据已重新核对。');return;}
      if(data.record)setRecord(data.record);
      if(path==='record'){await store.setLocal(entryKey,undefined);setDraft(initialDraft(plan.goal));setNotice(data.record.kind==='independent'?'已锁定独立首答。可以请模型判读本次练习。':'已按作答条件保存原文。');}
      else if(path==='correct')setNotice('已保存纠正，可重新查看下次练习建议。');
      else if(path==='assess')setNotice('本次判读已保存。');
    });
  }
  function changeTask(id){
    if(onSelectTask){onSelectTask(id,entry?'record':'overview');return;}
    setTaskId(id);clearSelection();setResult(null);setNotice('');setEntry(false);
  }
  function changeDraft(patch){
    const next={...draft,...patch,requestId:crypto.randomUUID(),editedAt:Date.now()};
    setDraft(next);
    void store.setLocal(entryKey,next).catch(failure=>setError(failure.message));
  }
  function submitRecord(e){
    e.preventDefault();
    const source=sourceMap.get(draft.source);
    void updateRecord('record',{requestId:draft.requestId,taskId,topic:draft.topic.trim(),material:draft.material.trim(),answer:draft.answer.trim(),
      kind:draft.kind,...(source&&{sourceRef:refOf(source)})});
  }
  const identity=record&&{id:record.id,version:record.version};
  return <section className="study-memory" aria-label="学习记忆" ref={section} tabIndex={-1}>
    <div className="plan-heading"><h3>学习记忆</h3><button type="button" className="text-button" onClick={onBack}>返回周计划</button></div>
    <Field label="本次练习所属任务"><select value={taskId} disabled={disabled} onChange={e=>changeTask(e.target.value)}>
      {plan.tasks.map(task=><option value={task.taskId} key={task.taskId}>{task.date}　{task.title}</option>)}</select></Field>
    <div className="card-links memory-actions">
      <button type="button" className="button secondary" disabled={disabled||!taskId} onClick={()=>{clearSelection();setSourceView(false);setResult(null);setEntry(true);setNotice('');}}>记录一次作答</button>
      <button type="button" className="button secondary" disabled={disabled} onClick={()=>query('recall')}>按学习主题回看</button>
      <button type="button" className="button secondary" disabled={disabled} onClick={()=>{clearSelection();setEntry(false);setResult(null);setSourceView(true);setNotice('');}}>按来源回看</button>
      <button type="button" className="button secondary" disabled={disabled||!taskId} onClick={()=>query('adjust')}>调整下一题</button>
    </div>
    <form className="memory-question" onSubmit={e=>{e.preventDefault();const intent=memoryIntent(lookup);
      if(intent){void query(intent);setLookup('');}else setNotice('可以问“上次卡在哪里”，或说“调整下一题”。');}}>
      <Field label="问北枳"><input value={lookup} maxLength={300} placeholder="上次卡在哪里？" onChange={e=>setLookup(e.target.value)}/></Field>
      <button className="button secondary" disabled={disabled||!lookup.trim()}>发送</button></form>
    {busy&&<p role="status" className="muted">正在处理…</p>}
    {error&&<p role="alert" className="banner warning">{error}</p>}
    {notice&&<p role="status" className="banner success">{notice}</p>}
    {sourceView&&<section aria-label="本计划的来源"><h4>本计划引用的来源</h4>
      {!sources.length&&<p>从本计划的「按题学习」选定一份来源后，可在这里回看相关原件。</p>}
      <ul className="memory-records">{sources.map(source=><li key={sourceKey(source)}><strong>{source.title}</strong> · {source.author||'作者未提供'}
        <div className="card-links"><StudySourceLink source={source}/>
          <button type="button" className="text-button" disabled={disabled} onClick={()=>query('source',source)}>查看关联原件</button>
          <button type="button" className="text-button" disabled={disabled} onClick={()=>setConfirm(sourceKey(source))}>撤回此来源</button></div>
        {confirm===sourceKey(source)&&<div className="memory-confirm"><p>撤回后将重算依赖这份来源的解释。已确认的日历保留。</p>
          <button type="button" className="button" disabled={disabled} onClick={()=>updateRecord('withdraw-source',{ref:refOf(source)})}>确认撤回来源</button>
          <button type="button" className="text-button" onClick={()=>setConfirm('')}>保留来源</button></div>}
        </li>)}</ul></section>}
    {entry&&<form className="memory-entry" onSubmit={submitRecord}><fieldset disabled={disabled||!draftReady}><legend>新的练习记录</legend>
      <Field label="学习主题"><input required maxLength={300} value={draft.topic} onChange={e=>changeDraft({topic:e.target.value})}/></Field>
      <Field label="作答条件"><select value={draft.kind} onChange={e=>changeDraft({kind:e.target.value})}>
        {Object.entries(kinds).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></Field>
      <Field label="本题材料和问题"><textarea required rows={3} maxLength={6000} value={draft.material} onChange={e=>changeDraft({material:e.target.value})}/></Field>
      <Field label={draft.kind==='author'?'作者的原话':'我的作答原文'}><textarea required rows={3} maxLength={8000} value={draft.answer} onChange={e=>changeDraft({answer:e.target.value})}/></Field>
      {!!sources.length&&<Field label="关联本计划的来源（可选）"><select value={draft.source} onChange={e=>changeDraft({source:e.target.value})}>
        <option value="">仅保存本次练习</option>{sources.map(source=><option key={sourceKey(source)} value={sourceKey(source)}>{source.title}</option>)}</select></Field>}
      <div className="card-links"><button className="button" disabled={!draft.topic.trim()||!draft.material.trim()||!draft.answer.trim()}>锁定并保存原文</button>
        <button type="button" className="text-button" onClick={()=>setEntry(false)}>收起草稿</button></div></fieldset></form>}
    {result&&<section className="study-stage-result" aria-label="回顾结果">
      <h4>{{greet:'北枳',recall:'这个主题的作答',source:'与来源关联的作答',adjust:'下次练习的依据'}[result.intent]}</h4>
      <p>{result.intent==='greet'?'你好，今天想从哪一步开始？':result.reason}</p>
      {result.intent!=='greet'&&result.intent!=='source'&&result.relation&&<p className="muted">{relations[result.relation]||result.relation}</p>}
      {result.currentReason&&['irrelevant','insufficient'].includes(result.relation)&&result.intent!=='greet'&&<p>{result.currentReason}</p>}
      <EvidenceRecords evidence={result} onOpen={open}/>
      {!result.records?.length&&result.intent!=='greet'&&<p>这次没有找到可引用的作答。</p>}
      {result.trace&&<details><summary>这次取了哪些依据</summary><p>{result.trace.stop}</p>
        {result.trace.steps?.length?<ul>{result.trace.steps.map(step=><li key={step.id}>{step.why} · 第 {step.version} 版 · {step.id}</li>)}</ul>:
          <p>{result.trace.ids?.length?result.trace.ids.join('、'):'读取原件 0 条'}</p>}</details>}
      {result.intent==='adjust'&&taskId&&<button type="button" className="button" disabled={disabled}
        onClick={()=>onPreview(plan,taskId)}>预览下一项安排</button>}
    </section>}
    {record&&<article className="memory-original" aria-label="学习原件" tabIndex={-1} ref={reference}>
      <h4>{shortRecord(record)} · 第 {record.version} 版</h4><p className="muted">{record.topic} · {record.kind==='author'?'来源作者':'学习者本人'}</p>
      {record.material&&<><h5>当时的材料和问题</h5><p>{record.material}</p></>}
      <h5>{record.kind==='author'?'作者原话':'作答原句'}</h5><blockquote>{record.answer}</blockquote>
      {record.decision&&<><h5>对这一次的判断</h5><p>{decisions[record.decision]||record.decision}</p>{record.reason&&<p>{record.reason}</p>}</>}
      {record.origin&&<p className="muted">{record.origin==='learner-correction'?'学习者已纠正这条解释':record.origin==='model'?'模型对本次作答的判读':record.origin}</p>}
      {record.sources?.map(source=><p key={sourceKey(source)}>{source.title} · {source.author||'作者未提供'}　<StudySourceLink source={source}/></p>)}
      {record.reviewId&&<a href={planLink('reports',{reviewId:record.reviewId})}>打开完整复盘和订正</a>}
      <details><summary>原件编号</summary><code>{record.id}</code></details>
      <div className="card-links memory-actions">
        {!record.reviewId&&record.kind==='independent'&&!record.assessed&&record.origin!=='learner-correction'&&!record.sourceInvalid&&<button type="button" className="button secondary" disabled={disabled}
          onClick={()=>setConfirm('assess')}>请模型判读这次作答</button>}
        <button type="button" className="button secondary" disabled={disabled||record.sourceInvalid} onClick={()=>{setConfirm('');setEditing(true);}}>纠正这条解释</button>
        <button type="button" className="text-button" disabled={disabled} onClick={()=>{setEditing(false);setConfirm('forget');}}>忘掉这次作答</button>
      </div>
      {editing&&<RecordEditor key={record.id+':'+record.version} record={record} busy={disabled} onCancel={()=>setEditing(false)}
        onSave={body=>updateRecord('correct',{...identity,...body})}/>}
      {confirm==='assess'&&<div className="memory-confirm"><p>本次会把学习目标、本题材料和这份作答发给已配置的模型服务。</p>
        <button type="button" className="button" disabled={disabled} onClick={()=>updateRecord('assess',identity)}>发送本次材料并判读</button>
        <button type="button" className="text-button" onClick={()=>setConfirm('')}>取消</button></div>}
      {confirm==='forget'&&<div className="memory-confirm"><p>将移除这次作答原文及依赖它的引文，重新核对安排；已确认的日历保留。</p>
        <button type="button" className="button" disabled={disabled} onClick={()=>updateRecord('forget',identity)}>确认忘掉这次作答</button>
        <button type="button" className="text-button" onClick={()=>setConfirm('')}>保留作答</button></div>}
      <button type="button" className="text-button" onClick={onBack}>返回这份计划</button>
    </article>}
  </section>;
}
