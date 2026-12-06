import React, {useEffect, useRef, useState} from 'react';
import {store} from './client-store.js';
import {Card, Field} from './components/UI.jsx';
import StudyOriginalCase from './StudyOriginalCase.jsx';
import {StudySourceLink} from './StudyReviewArchive.jsx';
import {readingMethods} from '../shared/study-review.mjs';
import {adjustmentLink} from './study-plan-links.js';
import {bindPlan,sourceStatus,suggestedQuery} from './StudyTaskSources.jsx';
import {questionQuery,readingRecommendation} from './study-reading.js';
import './study-question.css';

const sourceKey = ({searchId, sourceId, version}) => JSON.stringify([searchId, sourceId, version]);
const selectionKey = (refs,reading) => JSON.stringify([
  ...refs.map(sourceKey).sort(), ...(reading ? [['reading',sourceKey(reading.ref),reading.method]] : []),
]);
const commandKey = (id, slot) => `studyCommand:${id}:${slot}`;
const newId = () => crypto.randomUUID();
const turnPath = ({turnId, serverEpoch}) => `ai/turns/${encodeURIComponent(turnId)}?epoch=${encodeURIComponent(serverEpoch)}`;
const emptyAnswer = {option:'',text:'',version:''};

function createDraft(day) {
  return {
    id:newId(), reviewId:newId(), reviewVersion:newId(), day, questionText:'', query:'', question:null,
    sourceRefs:[], sourceVersion:newId(), stages:{}, selections:{},
    manualAnswer:emptyAnswer, exerciseDrafts:{}, answerOption:'', answerText:'', answerVersion:newId(), reflection:'',
  };
}

function activeAnswer(draft) {
  const turn = draft.stages.exercise?.turnId;
  return (turn ? draft.exerciseDrafts?.[turn] : draft.manualAnswer) || emptyAnswer;
}

function answerFor(draft) {
  const {option,text} = activeAnswer(draft);
  return [option && `选择 ${option}`, text.trim()].filter(Boolean).join('。');
}

function prepareDraft(draft) {
  if (draft.exerciseDrafts) return;
  const prior = {option:draft.answerOption||'',text:draft.answerText||'',version:draft.answerVersion||newId()};
  // A legacy draft may have been written before the active exercise changed.
  if (draft.stages.exercise) draft.unassignedAnswer = prior;
  draft.manualAnswer = draft.stages.exercise ? emptyAnswer : prior;
  draft.exerciseDrafts = {};
}

function delay(signal) {
  return new Promise((resolve,reject) => {
    signal.throwIfAborted();
    const abort = () => {clearTimeout(timer); reject(signal.reason);};
    const timer = setTimeout(() => {signal.removeEventListener('abort',abort); resolve();}, 650);
    signal.addEventListener('abort',abort,{once:true});
  });
}

async function findTurn(request, signal) {
  try {return await store.api(turnPath(request),{signal});}
  catch (failure) {if (failure.status !== 404) throw failure; return undefined;}
}

async function runTurn(work, questionId, signal) {
  const {command, serverEpoch, context} = work;
  const request = {
    version:2, chatId:command.payload.chatId, turnId:command.opId, userMessageId:command.entityId,
    userMessageOpId:command.opId, serverEpoch, questionId, intent:'reading', scope:context,
  };
  let turn = await findTurn(request,signal);
  if (!turn || turn.retryable) {
    await store.executeStudyCommand(work,{signal});
    signal.throwIfAborted();
    turn = await store.api('ai/chat',{method:'POST',body:request,signal,timeout:110000});
  }
  while (turn?.status === 'processing' && !turn.retryable) {
    await delay(signal);
    turn = await findTurn(request,signal);
  }
  if (turn?.status !== 'completed' || turn.study?.questionId !== questionId || turn.study?.kind !== context.studyStep.kind) {
    throw new Error('本轮尚未完成。可以继续作答或稍后重试。');
  }
  if (turn.study.sourceStatus === 'revoked') throw new Error('来源的使用范围已变化，请重新选材。');
  const answer = context.studyStep.kind==='explain'
    ? {answerMessageId:request.userMessageId,answerMessageOpId:request.userMessageOpId} : {};
  return {reference:{turnId:request.turnId,serverEpoch,...answer},study:turn.study};
}

function SourceChoices({result,draft,onChoose,onRead,disabled}) {
  if (!result) return draft.sourceRefs.length ? <p className="muted">已选 {draft.sourceRefs.length} 份解释。再次检索可浏览新出处。</p> : null;
  const history=result.provider==='official-history';
  if (history && result.status==='empty') return <p role="status" className="muted">本任务还没有可复用的知乎出处。</p>;
  if (result.status !== 'ok') return <p role="status" className="muted">{sourceStatus(result)}</p>;
  const available = result.items.filter(item=>item.selectable && !history).length;
  return <>
    {history && <p role="status" className="muted">本任务此前的知乎检索记录</p>}
    {available === 1 && <p role="status" className="muted">仅找到一份独立解释。</p>}
    {!history && available === 0 && <p role="status" className="muted">当前许可可展示题名、作者和原文链接。打开原文后，可以把合适的出处用于本题。</p>}
    <ul className="study-source-list" aria-label="知乎来源">
      {result.items.map(item=>{
        const ref = {searchId:item.searchId || result.searchId,sourceId:item.sourceId,version:item.version};
        const checked = draft.sourceRefs.some(source=>sourceKey(source)===sourceKey(ref));
        const readingSelected=draft.reading && sourceKey(draft.reading.ref)===sourceKey(ref);
        const recommendation=item.readingSelectable && readingRecommendation(draft.questionText,item.title);
        return <li key={sourceKey(ref)} className="study-source">
          {item.selectable && !history ? <label className="study-source-choice">
            <input type="checkbox" data-testid="study-source-option" checked={checked}
              disabled={disabled||!item.selectable||(!checked&&draft.sourceRefs.length>=3)} onChange={()=>onChoose(ref,checked)}/>
            <strong>{item.title}</strong>
          </label> : <strong>{item.title}</strong>}
          <p className="muted">{item.author || '作者未提供'} · {item.contentType==='full' ? '全文' : item.contentType==='metadata' ? '出处' : '摘要'}{item.simulated && ' · 模拟来源'}</p>
          {item.excerpt && item.permissions?.display && <p className="study-reading-text">{item.excerpt}</p>}
          {recommendation && <p data-testid="study-reading-recommendation"><strong>北枳推荐</strong>　{recommendation.reason}</p>}
          <div className="card-links"><StudySourceLink source={item}/>
            {item.readingSelectable && <button type="button" className="button secondary" data-testid="study-reading-select"
              disabled={disabled||readingSelected} onClick={()=>onRead(ref,item)}>{readingSelected?'已选为阅读出处':'选为阅读出处'}</button>}
          </div>
        </li>;
      })}
    </ul>
  </>;
}

export default function StudyQuestion({chatId,today,snap,plan=null,taskId=null,independentRound=false,questionId,onOpenOriginal,onSelectQuestion}) {
  const [showOriginal,setShowOriginal] = useState(false);
  const [workspace,setWorkspace] = useState(null);
  const [results,setResults] = useState({});
  const [searchResult,setSearchResult] = useState(null);
  const [readingSource,setReadingSource] = useState(null);
  const [operation,setOperation] = useState(null);
  const [error,setError] = useState('');
  const [confirming,setConfirming] = useState(false);
  const running = useRef(null);
  const activeId = useRef(null);
  const selectionVersion = useRef(null);
  const recovered = useRef(null);
  const mounted = useRef(false);
  const draft = workspace?.drafts[workspace.activeId];

  useEffect(()=>{
    mounted.current = true;
    store.editStudyWorkspace(chatId, local=>{
      if (questionId && local.drafts[questionId]) local.activeId=questionId;
      if (!local.activeId) {
        const fresh = createDraft(today);
        if (plan) {
          fresh.questionText=independentRound?plan.goal:plan.goal+'。本次练习：'+(plan.tasks.find(t=>t.taskId===taskId)?.title || plan.goal);
          fresh.query=suggestedQuery(plan.goal);
        }
        local.drafts[fresh.id] = fresh;
        local.activeId = fresh.id;
      }
      Object.values(local.drafts).forEach(prepareDraft);
      return local;
    }).then(local=>{
      if (mounted.current) {
        activeId.current=local.activeId;
        selectionVersion.current=local.drafts[local.activeId]?.sourceVersion;
        setWorkspace(local);
      }
    }).catch(failure=>{if (mounted.current) setError(failure.message);});
    return ()=>{
      mounted.current=false;
      activeId.current=null;
      if (running.current?.kind!=='save') running.current?.controller.abort();
      running.current=null;
    };
  },[chatId,questionId]);

  const patchDraft = (id,changes) => {
    const updated={...changes,editedAt:Date.now()};
    if (mounted.current) setWorkspace(current=>current?.drafts[id] ? {
      ...current, drafts:{...current.drafts,[id]:{...current.drafts[id],...updated}},
    } : current);
    return store.editStudyWorkspace(chatId,local=>{if (local.drafts[id]) Object.assign(local.drafts[id],updated);});
  };
  const changeDraft = changes => {
    const id = draft.id;
    void patchDraft(id,changes).catch(failure=>{if (activeId.current===id) setError(failure.message);});
  };

  const run = async (kind, task) => {
    if (running.current || !draft || activeId.current!==draft.id) return;
    const job = {id:draft.id, kind, controller:new AbortController()};
    running.current = job;
    const {signal} = job.controller;
    const current = () => activeId.current===job.id && running.current===job && !signal.aborted;
    setOperation(kind);
    setError('');
    try {await task(signal,current);}
    catch(failure) {if (current()) setError(failure.message);}
    finally {if (running.current===job) {running.current=null; setOperation(null);}}
  };

  const switchQuestion = async id => {
    if (running.current?.kind!=='save') running.current?.controller.abort();
    running.current = null;
    activeId.current = null;
    recovered.current = null;
    setOperation(null);
    setConfirming(false);
    setResults({});
    setSearchResult(null);
    setReadingSource(null);
    setError('');
    try {
      const next = await store.editStudyWorkspace(chatId,local=>{
        if (id && local.drafts[id]) local.activeId=id;
        else {const fresh=createDraft(today); local.drafts[fresh.id]=fresh; local.activeId=fresh.id;}
        return local;
      });
      if (mounted.current) {
        activeId.current=next.activeId;
        selectionVersion.current=next.drafts[next.activeId]?.sourceVersion;
        setWorkspace(next);
        onSelectQuestion?.(next.activeId);
      }
    } catch(failure) {
      if (mounted.current) {activeId.current=draft.id; setError(failure.message);}
    }
  };

  const bindQuestion = async (signal,current)=>{
    const work = await store.freezeStudyCommand(commandKey(draft.id,'question'),{
      type:'messages',action:'create',payload:{chatId,role:'user',status:'sent',content:draft.questionText.trim()},id:draft.id,
    });
    await patchDraft(draft.id,{questionPending:true});
    const message = await store.executeStudyCommand(work,{signal});
    const root = await store.api('study/questions/bind',{method:'POST',signal,body:{
      chatId,questionId:message.id,userMessageOpId:work.command.opId,serverEpoch:work.serverEpoch,
    }});
    if (plan) await bindPlan(plan,taskId,{chatId,questionId:root.questionId,serverEpoch:work.serverEpoch},{},signal);
    if (current()) await patchDraft(draft.id,{question:{id:root.questionId, serverEpoch:work.serverEpoch},questionPending:false,questionText:root.questionText,
      query:questionQuery(root.questionText,draft.query || root.questionText.slice(0,400))});
    return root.questionId;
  };
  const bind = () => run('bind',bindQuestion);

  const search = (event,mode='official') => {
    event.preventDefault();
    void run('search',async(signal,current)=>{
      setResults({});
      const context={chatId,questionId:draft.question.id,serverEpoch:draft.question.serverEpoch};
      const result = mode==='history' ? await store.api('study/sources/history',{method:'POST',signal,body:context}) :
        await store.api('study/sources/search',{method:'POST',signal,body:{
          ...context,query:draft.query.trim(),limit:6,...(mode==='simulation'&&{mode}),
        }});
      if (!current()) return;
      setSearchResult(result);
      await restoreStages(draft,signal,current);
    });
  };

  const choose = async (ref,checked) => {
    const sourceRefs = checked ? draft.sourceRefs.filter(item=>sourceKey(item)!==sourceKey(ref)) : [...draft.sourceRefs,ref];
    if (!plan) {changeSelection(sourceRefs);return;}
    void run('选材',async(signal,current)=>{
      await bindPlan(plan,taskId,{chatId,questionId:draft.question.id,serverEpoch:draft.question.serverEpoch},{sourceRefs},signal);
      if (current()) changeSelection(sourceRefs);
    });
  };

  const changeSelection = (sourceRefs,reading=draft.reading) => {
    const before = selectionKey(draft.sourceRefs,draft.reading);
    const after = selectionKey(sourceRefs,reading);
    if (before===after) return;
    const selections = {...draft.selections,[before]:{sourceVersion:draft.sourceVersion,stages:draft.stages}};
    const selected = selections[after] || {sourceVersion:newId(),stages:{}};
    selectionVersion.current=selected.sourceVersion;
    setResults({});
    changeDraft({sourceRefs,reading:reading || null,selections,...selected});
  };

  const chooseReading = (ref,source) => {
    setReadingSource({...ref,title:source.title,author:source.author,canonicalUrl:source.canonicalUrl,originalUrl:source.originalUrl});
    changeSelection(draft.sourceRefs,{ref,method:readingRecommendation(draft.questionText,source.title)?.method || ''});
  };

  const editAnswer = changes => {
    const answer = {...activeAnswer(draft),...changes,version:newId()};
    const turn = draft.stages.exercise?.turnId;
    if (turn) changeDraft({exerciseDrafts:{...draft.exerciseDrafts,[turn]:answer}});
    else changeDraft({manualAnswer:answer});
  };

  const lockPlannedAnswer = () => run('first',async(signal,current)=>{
    const exerciseTurnId=draft.stages.exercise.turnId;
    const work=await store.freezeStudyCommand(commandKey(draft.id,'independent:'+exerciseTurnId),{
      type:'messages',action:'create',id:'study:independent:'+exerciseTurnId,
      payload:{chatId,role:'user',status:'sent',content:answerFor(draft)},
      context:{sourceRefs:draft.sourceRefs,studyStep:{kind:'explain',exerciseTurnId}},
    });
    await patchDraft(draft.id,{independent:{...draft.independent,[exerciseTurnId]:{pending:true}}});
    await store.executeStudyCommand(work,{signal});
    if (current()) await patchDraft(draft.id,{independent:{...draft.independent,[exerciseTurnId]:{locked:true,answerOpId:work.command.opId}}});
  });
  const followPlannedAnswer = skipped => run('followup',async(signal,current)=>{
    const turn=draft.stages.exercise.turnId;
    const recorded=draft.independent[turn];
    const content=skipped?'已跳过追问。':recorded.draft.trim();
    const work=await store.freezeStudyCommand(commandKey(draft.id,'followup:'+turn),{
      type:'messages',action:'create',id:'study:followup:'+turn,
      payload:{chatId,role:'user',status:'sent',content},
    });
    await store.executeStudyCommand(work,{signal});
    if (current()) await patchDraft(draft.id,{independent:{...draft.independent,[turn]:{
      ...recorded,locked:true,followup:work.command.payload.content,
    }}});
  });

  const executeStage = kind => run(kind,async(signal,current)=>{
    const questionId=draft.question?.id || await bindQuestion(signal,current);
    if(!current())return;
    const conversation = {compare:'请对照我选择的解释。',exercise:independentRound?'请按本次学习目标出一道未见题，只给原创材料和一道开放问题。':'请给一道考查相同误区的短练习。',explain:answerFor(draft)};
    const slot = kind==='explain' ? `${kind}:${draft.sourceVersion}:${draft.stages.exercise.turnId}:${activeAnswer(draft).version}`
      : `${independentRound && kind==='exercise' ? 'open-exercise' : kind}:${draft.sourceVersion}`;
    const key=(plan || draft.reading) && kind==='explain' ? commandKey(draft.id,'independent:'+draft.stages.exercise.turnId) : commandKey(draft.id,slot);
    const work = await store.freezeStudyCommand(key,{
      type:'messages',action:'create',payload:{chatId,role:'user',status:'sent',content:conversation[kind]},id:newId(),
      context:{sourceRefs:draft.sourceRefs,studyStep:{kind,...(kind==='explain'?{exerciseTurnId:draft.stages.exercise.turnId}:{}),
        ...(kind==='exercise' && draft.reading && {reading:draft.reading})}},
    });
    const completed = await runTurn(work,questionId,signal);
    if (!current()) return;
    setResults(previous=>({...previous,[kind]:completed.study}));
    await patchDraft(draft.id,{stages:{...draft.stages,[kind]:completed.reference}});
  });

  const reviewPayload = () => {
    const explanation = draft.stages.explain;
    const manualAnswer = answerFor(draft);
    const turn=draft.stages.exercise?.turnId;
    const lockedOpen=results.exercise?.exercise?.format==='open-response' && draft.independent?.[turn];
    return {
      title:`单题复盘 · ${draft.questionText.slice(0,60)}`,text:draft.reflection.trim(),periodStart:draft.day,periodEnd:draft.day,
      snapshot:{kind:'study-question',schemaVersion:1,chatId,questionId:draft.question.id,sourceRefs:draft.sourceRefs,
        ...(draft.stages.exercise && {exerciseTurnId:draft.stages.exercise.turnId}),
        ...(explanation ? {explanationTurnId:explanation.turnId,answerMessageId:explanation.answerMessageId,
          answerMessageOpId:explanation.answerMessageOpId} : lockedOpen?.answerOpId ?
          {answerMessageId:'study:independent:'+turn,answerMessageOpId:lockedOpen.answerOpId} : manualAnswer ? {manualAnswer} : {}),
      },
    };
  };

  const saveReview = (retry=false) => run('save',async signal=>{
    setConfirming(false);
    const work = await store.freezeStudyCommand(commandKey(draft.id,`review:${draft.reviewVersion||draft.id}`),{
      type:'reviews',action:'create',payload:reviewPayload(),id:draft.reviewId,
    });
    await patchDraft(draft.id,{submitting:true});
    recovered.current = draft.id;
    try {
      const saved = await store.executeStudyCommand(work,{recover:retry,signal});
      await patchDraft(draft.id,{submitting:false,savedReviewId:saved.id});
    } catch(failure) {
      if (failure.receipt) await patchDraft(draft.id,{submissionBlocked:true});
      throw failure;
    }
  });

  async function restoreStages(active,signal,current) {
    await Promise.allSettled(Object.entries(active.stages).map(async([kind,ref])=>{
      const turn = await findTurn(ref,signal);
      if (turn?.study?.questionId!==active.question.id || signal.aborted || !current()) return;
      if (turn.study.sourceStatus==='revoked') setError('来源的使用范围已变化。可重新选材或保留自己的反思。');
      setResults(previous=>({...previous,[kind]:turn.study}));
    }));
  }

  useEffect(()=>{
    if (!draft?.question || !snap.online) return;
    if (draft.submitting && !draft.submissionBlocked && recovered.current!==draft.id) {
      recovered.current = draft.id;
      void saveReview(true);
    }
    const controller = new AbortController();
    const {signal} = controller;
    const forId = draft.id;
    const version = draft.sourceVersion;
    void restoreStages(draft,signal,()=>activeId.current===forId&&selectionVersion.current===version);
    return ()=>controller.abort();
  },[draft?.id,draft?.sourceVersion,snap.online]);

  const selectedRef=draft?.reading?.ref;
  useEffect(()=>{
    if (!selectedRef || !snap.online || (readingSource && sourceKey(readingSource)===sourceKey(selectedRef))) return;
    const controller=new AbortController();
    store.api('study/sources/history',{method:'POST',signal:controller.signal,body:{
      chatId,questionId:draft.question.id,serverEpoch:draft.question.serverEpoch,
    }}).then(result=>{
      const found=result.items.find(item=>sourceKey(item)===sourceKey(selectedRef));
      if (!controller.signal.aborted) setReadingSource(found || null);
    }).catch(failure=>{if (!controller.signal.aborted) setError(failure.message);});
    return ()=>controller.abort();
  },[draft?.id,selectedRef?.searchId,selectedRef?.sourceId,selectedRef?.version,snap.online]);

  if (showOriginal) return <StudyOriginalCase chatId={chatId} today={today} online={snap.online} plan={plan} taskId={taskId} onBack={()=>setShowOriginal(false)}/>;
  if(workspace&&questionId&&!workspace.drafts[questionId])return <Card title="找不到这道练习">
    <p>这道题在当前体验档中已不可用。</p>
    <button className="button secondary" onClick={()=>onSelectQuestion?.(workspace.activeId)}>回到当前题目</button>
  </Card>;
  if (!draft) return <Card title="按题学习"><p role="status">{error || '正在读取本题草稿…'}</p></Card>;
  const attending = !!operation;
  const locked = attending || draft.submitting || !!draft.savedReviewId;
  const usable = !!draft.question && snap.online && !locked;
  const savedExercise = results.exercise?.sourceStatus==='revoked' ? null : results.exercise?.exercise;
  const answer = activeAnswer(draft);
  const ownAnswer = answerFor(draft);
  const distinctSources = new Set(draft.sourceRefs.map(source=>source.sourceId)).size;
  const recoveredReview = draft.submitting && !draft.savedReviewId;
  const ownFirst=draft.independent?.[draft.stages.exercise?.turnId];
  const needsIndependent=!!(plan || draft.reading);
  const firstLocked=!!(needsIndependent && (ownFirst?.locked || ownFirst?.pending));
  // Only submitted answers keep the choices from an earlier independent round.
  const openResponse=savedExercise?.format==='open-response';
  const replaceLegacy=!!(independentRound && savedExercise && !openResponse && !firstLocked && !draft.savedReviewId && !draft.stages.explain);
  const exercise=replaceLegacy ? null : savedExercise;
  const readingMethod=readingMethods.find(item=>item.method===draft.reading?.method);
  const displayedSource=(selectedRef && readingSource && sourceKey(readingSource)===sourceKey(selectedRef)) ? readingSource : results.exercise?.reading?.source;
  const selectedRecommendation=readingRecommendation(draft.questionText,displayedSource?.title);

  return <section className="study-question-workspace" aria-label="按题学习">
    {!independentRound&&<div className="toolbar">
      <Field label="切换题目"><select data-testid="study-question-picker" value={draft.id} onChange={event=>switchQuestion(event.target.value)}>
        {Object.values(workspace.drafts).map(item=><option key={item.id} value={item.id}>{item.questionText.slice(0,45)||'未录入题目'}{item.savedReviewId?' · 已复盘':''}</option>)}
      </select></Field>
      <button type="button" className="button secondary" data-testid="study-question-new" onClick={()=>switchQuestion()}>新题</button>
      <button type="button" className="button" data-testid="original-case-open" disabled={attending}
        onClick={onOpenOriginal||(()=>setShowOriginal(true))}>{plan?'练原创案例 · 独立作答与调整':'体验一题'}</button>
      <a className="text-button" data-testid="study-review-history" href="#reports">查看报告归档</a>
    </div>}
    {error && <p className="banner warning" role="alert">{error}</p>}
    {attending && <div className="toolbar"><p role="status" className="muted">{operation==='search'?'正在检索解释…':operation==='save'?'正在核对保存回执…':'正在处理本题…'}</p>
      {['search','compare','exercise','explain'].includes(operation) && <button type="button" className="button secondary" data-testid="study-request-cancel"
        onClick={()=>running.current?.controller.abort()}>停止等待</button>}</div>}
    {!independentRound&&<Card title="本题">
      <Field label="题目"><textarea rows={3} data-testid="study-question-text" value={draft.questionText} maxLength={20000}
        readOnly={!!draft.question||draft.questionPending||attending} onChange={event=>changeDraft({questionText:event.target.value})}/></Field>
      {!draft.question && <button type="button" className="button" data-testid="study-question-bind"
        disabled={attending||!snap.online||!draft.questionText.trim()} onClick={bind}>打开本题</button>}
    </Card>}
    {(draft.question||independentRound) && <>
      {!independentRound&&<Card title="对照解释">
        <form className="study-source-search" onSubmit={search}>
          <Field label="检索词"><input data-testid="study-source-query" value={draft.query} maxLength={400} disabled={locked}
            onChange={event=>changeDraft({query:event.target.value})}/></Field>
          <button className="button" data-testid="study-source-search" disabled={!usable||!draft.query.trim()}>看看知乎上的解法</button>
          <button className="button secondary" type="button" disabled={!snap.online||attending} data-testid="study-source-history"
            onClick={e=>search(e,'history')}>查看本任务已检索的知乎出处</button>
          <button className="button secondary" type="button" disabled={!usable||!draft.query.trim()} onClick={e=>search(e,'simulation')}>使用合成回放</button>
        </form>
        <SourceChoices result={searchResult} draft={draft} onChoose={choose} onRead={chooseReading} disabled={!usable}/>
        {draft.reading && <div className="study-stage-result" data-testid="study-reading-selection">
          <h3>这份阅读怎样改变练习</h3>
          {displayedSource && <p>《{displayedSource.title}》 · {displayedSource.author || '作者未提供'}　<StudySourceLink source={displayedSource}/></p>}
          {selectedRecommendation?.method===draft.reading.method && <p>{selectedRecommendation.reason}</p>}
          <Field label="读这份材料时，我想练什么"><select value={draft.reading.method} disabled={!usable}
            data-testid="study-reading-method" onChange={event=>changeSelection(draft.sourceRefs,{ref:selectedRef,method:event.target.value})}>
            <option value="">选择练习方法</option>
            {readingMethods.map(item=><option key={item.method} value={item.method}>{item.label}</option>)}
          </select></Field>
          {readingMethod && <p>原要求是选择并说明理由。本题会增加一项要求：“{readingMethod.action}”</p>}
          <p className="muted">这项要求由梦研编写。知乎原文可在原站阅读。</p>
          <button type="button" className="text-button" disabled={!usable} onClick={()=>changeSelection(draft.sourceRefs,null)}>取消阅读出处</button>
        </div>}
        <div className="card-links">
          <button type="button" className="button secondary" data-testid="study-compare" disabled={!usable||distinctSources<2}
            onClick={()=>executeStage('compare')}>对照已选解释</button>
          {!!draft.sourceRefs.length && <button type="button" className="text-button" disabled={locked} onClick={()=>plan?run('选材',async(signal,current)=>{
            await bindPlan(plan,taskId,{chatId,questionId:draft.question.id,serverEpoch:draft.question.serverEpoch},{sourceRefs:[]},signal);
            if(current()) changeSelection([]);
          }):changeSelection([])}>清除已选解释</button>}
        </div>
        {results.compare && <div className="study-stage-result" data-testid="study-compare-result">
          <p className="study-reading-text">{results.compare.sourceStatus==='revoked'?'已保存的出处使用范围有变化。':results.compare.text}</p>
          <ul>{(results.compare.sources || []).map(source=><li key={sourceKey(source)}><StudySourceLink source={source}
            label={source.modelLabel ? `${source.modelLabel} · ${source.title}` : source.title}/></li>)}</ul>
        </div>}
      </Card>}
      <Card title={independentRound?"这次的独立新题":"试一道同误区短题"}>
        <button type="button" className="button secondary" data-testid="study-exercise" disabled={(independentRound?!snap.online||locked:!usable)||(!!draft.stages.exercise&&!replaceLegacy)||!!(draft.reading&&!readingMethod)}
          onClick={()=>executeStage('exercise')}>{replaceLegacy?'换一道开放题':independentRound?'按学习目标出一道新题':draft.reading?'按所选方法出一道短练习':'出一道短练习'}</button>
        {replaceLegacy && <p role="status">此前的选择题尚未锁定。换一道开放题后，可以写下自己的判断及依据。</p>}
        {exercise && results.exercise?.reading && <p className="muted">{results.exercise.exerciseOrigin==='project-original'?'梦研原创题':'模型出题'} · {results.exercise.reading.label}</p>}
        {exercise && <fieldset className="study-answer-options" data-testid="study-exercise-result"><legend>{exercise.prompt}</legend>
          {!openResponse && exercise.choices.map(choice=><label key={choice.id}><input type="radio" name={`answer-${draft.stages.exercise?.turnId}`} data-testid="study-answer-option"
            value={choice.id} checked={answer.option===choice.id} disabled={locked||!!draft.stages.explain||firstLocked}
            onChange={()=>editAnswer({option:choice.id})}/><span>{choice.id}. {choice.text}</span></label>)}
        </fieldset>}
        {(!independentRound||exercise)&&<Field label={openResponse?'我的判断及依据':exercise?'我的理由':'我的作答'}><textarea rows={3} data-testid="study-answer-text" value={answer.text} maxLength={8000}
          readOnly={locked||!!draft.stages.explain||firstLocked||(!exercise&&!!draft.stages.exercise)} onChange={event=>editAnswer({text:event.target.value})}/></Field>}
        {!independentRound && draft.unassignedAnswer?.text && <details><summary>查看早期作答草稿</summary>
          <p className="muted">这份早期草稿缺少练习轮次。核对题目后，可以把需要的文字复制到当前作答。</p>
          <p className="study-reading-text">{draft.unassignedAnswer.text}</p>
        </details>}
        {exercise && needsIndependent && !draft.stages.explain && !ownFirst?.locked && <button type="button" className="button"
          disabled={!usable||(!openResponse&&!answer.option)||!answer.text.trim()} onClick={lockPlannedAnswer}>{ownFirst?.pending?'核对独立首答':'锁定独立首答'}</button>}
        {needsIndependent && ownFirst?.locked && !ownFirst.followup && <div className="study-stage-result">
          <Field label="题干的哪条事实支持你的判断？"><textarea value={ownFirst.draft || ''} maxLength={8000} rows={3} readOnly={locked}
            onChange={event=>changeDraft({independent:{...draft.independent,[draft.stages.exercise.turnId]:{...ownFirst,draft:event.target.value}}})}/></Field>
          <div className="card-links"><button type="button" className="button" disabled={!usable||!ownFirst.draft?.trim()}
            onClick={()=>followPlannedAnswer(false)}>保存补答</button>
            <button type="button" className="button secondary" disabled={!usable} onClick={()=>followPlannedAnswer(true)}>跳过追问</button></div>
        </div>}
        {needsIndependent && ownFirst?.followup && <p className="study-reading-text">解析前追问 · {ownFirst.followup}</p>}
        {exercise && !draft.stages.explain && (!needsIndependent||!!ownFirst?.followup) && <button type="button" className="button" data-testid="study-explain"
          disabled={!usable||!ownAnswer} onClick={()=>executeStage('explain')}>{needsIndependent?'请模型解析独立首答':'提交答案并看解析'}</button>}
        {results.explain && <div className="study-stage-result" data-testid="study-explain-result"><h3>AI 解析</h3><p className="muted">模型生成</p>
          <p className="study-reading-text">{results.explain.sourceStatus==='revoked'?'来源许可已更新，请重新选材。':results.explain.text}</p></div>}
      </Card>
      {(!independentRound||ownFirst?.locked)&&<Card title="留给下次的复盘">
        <Field label={needsIndependent?'我的订正或保留意见':'我错在哪里'}><textarea rows={4} data-testid="study-reflection" value={draft.reflection} maxLength={10000}
          readOnly={locked} onChange={event=>changeDraft({reflection:event.target.value})}/></Field>
        {draft.savedReviewId ? <p role="status" data-testid="study-review-saved">已保存。{plan ? <a className="button" href={adjustmentLink(plan,taskId,draft.savedReviewId)}>根据本次作答调整下一项</a> : '次日可从报告归档打开这道题。'}</p> :
          recoveredReview ? <div className="toolbar"><p role="status">{draft.submissionBlocked?'保存需要核对。你的文字仍在草稿。':'已保留原提交，连接后核对回执。'}</p>
            {draft.submissionBlocked ? <button type="button" className="button secondary" disabled={attending}
              onClick={()=>changeDraft({submissionBlocked:false,submitting:false,reviewVersion:newId()})}>返回草稿核对</button> :
              <button type="button" className="button" data-testid="study-review-retry" disabled={attending||!snap.online}
                onClick={()=>saveReview(true)}>核对并继续保存</button>}</div> :
            confirming ? <div className="form-actions" role="group" aria-label="确认保存复盘">
              <button type="button" className="button secondary" data-testid="study-review-cancel" onClick={()=>setConfirming(false)}>取消</button>
              <button type="button" className="button" data-testid="study-review-confirm" disabled={attending} onClick={()=>saveReview()}>确认保存</button>
            </div> : <button type="button" className="button" data-testid="study-review-save" disabled={attending||!draft.reflection.trim()||!!(draft.reading&&!draft.stages.explain)}
              onClick={()=>setConfirming(true)}>保存本题复盘</button>}
      </Card>}
    </>}
  </section>;
}
