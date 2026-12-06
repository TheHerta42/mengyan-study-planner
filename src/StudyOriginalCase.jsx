import React, {useEffect, useRef, useState} from 'react';
import {ORIGINAL_STUDY_REVIEW_KIND, originalStudyAnswerText} from '../shared/study-review.mjs';
import {store} from './client-store.js';
import {Card, Field} from './components/UI.jsx';
import StudyTaskSources, {bindPlan} from './StudyTaskSources.jsx';
import {adjustmentLink} from './study-plan-links.js';

const casePath = 'study/original-case';
const emptyAnswer = {option:'',reason:''};
const newId = () => crypto.randomUUID();
const ready = answer => !!answer.option && !!answer.reason.trim();

function AnswerFields({stage,name,choices,answer,locked,onChange}) {
  return <>
    <fieldset className="study-answer-options"><legend>我的选择</legend>
      {choices.map(choice=><label key={choice.id}>
        <input type="radio" name={name} data-testid={`original-${stage}-option`} value={choice.id}
          checked={answer.option===choice.id} disabled={locked} onChange={()=>onChange({...answer,option:choice.id})}/>
        <span>{choice.id}. {choice.text}</span>
      </label>)}
    </fieldset>
    <Field label="我的理由"><textarea rows={3} maxLength={8000} value={answer.reason} readOnly={locked}
      data-testid={`original-${stage}-reason`} onChange={event=>onChange({...answer,reason:event.target.value})}/></Field>
  </>;
}

export default function StudyOriginalCase({chatId,today,online,onBack,plan=null,taskId=null}) {
  const localKey = `studyOriginalCase:${chatId}`;
  const [draft,setDraft] = useState(null);
  const [error,setError] = useState('');
  const [pending,setPending] = useState('');
  const [confirming,setConfirming] = useState(false);
  const [opened,setOpened] = useState({});
  const [loadAttempt,setLoadAttempt] = useState(0);
  const [modelFeedback,setModelFeedback] = useState(null);
  const latest = useRef(null);
  const active = useRef(null);
  const recovered = useRef(null);
  const mounted = useRef(false);

  useEffect(()=>{
    mounted.current = true;
    const controller = new AbortController();
    const {signal} = controller;
    async function load() {
      let saved = await store.getLocal(localKey);
      signal.throwIfAborted();
      if (!saved) {
        const material = await store.api(casePath,{signal});
        saved = {id:newId(),day:today,reviewId:newId(),reviewAttempt:newId(),material,
          first:{...emptyAnswer},practices:{},localSources:{},reflection:''};
        await store.setLocal(localKey,saved);
      }
      if (!signal.aborted) {latest.current=saved; setDraft(saved);}
    }
    void load().catch(failure=>{if (!signal.aborted) setError(failure.message);});
    return ()=>{mounted.current=false; controller.abort(); active.current?.abort();};
  },[localKey,loadAttempt]);

  useEffect(()=>{
    if (!draft?.feedbackTurnId || !online) return;
    const controller=new AbortController();
    store.api('ai/turns/'+encodeURIComponent(draft.feedbackTurnId)+'?epoch='+encodeURIComponent(draft.firstProof.serverEpoch),{signal:controller.signal})
      .then(turn=>{if (!controller.signal.aborted) setModelFeedback(turn.study);})
      .catch(failure=>{if (!controller.signal.aborted) setError(failure.message);});
    return ()=>controller.abort();
  },[draft?.feedbackTurnId,online]);

  const update = changes => {
    const updated={...changes,editedAt:Date.now()};
    latest.current = {...latest.current,...updated};
    if (mounted.current) setDraft(latest.current);
    return store.patchLocal(localKey,updated);
  };
  const edit = changes => void update(changes).catch(failure=>setError(failure.message));
  const commandKey = slot => `${localKey}:${latest.current.id}:${slot}`;

  async function run(label,action) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(label);
    setError('');
    try {await action(controller.signal);}
    catch (failure) {if (!controller.signal.aborted) setError(failure.message);}
    finally {
      if (active.current===controller) active.current=null;
      if (mounted.current) setPending('');
    }
  }

  function requestStage(stage,fields,signal) {
    return store.api(casePath,{method:'POST',signal,body:{stage,...latest.current.firstProof,...fields}});
  }

  async function sendAnswer(slot,id,answer,signal) {
    const work = await store.freezeStudyCommand(commandKey(slot),{
      type:'messages',action:'create',id,
      payload:{chatId,role:'user',status:'sent',content:originalStudyAnswerText(answer.option,answer.reason)},
    });
    await store.executeStudyCommand(work,{signal});
    return work.command.opId;
  }

  const submitFirst = () => run('正在核对初答回执…',async signal=>{
    const {id,first,material} = latest.current;
    if (!ready(first)) return;
    await update({firstFrozen:true});
    if (!latest.current.firstProof) {
      const question = await store.freezeStudyCommand(commandKey('question'),{
        type:'messages',action:'create',id,payload:{chatId,role:'user',status:'sent',content:material.questionText},
      });
      await store.executeStudyCommand(question,{signal});
      await store.api('study/questions/bind',{method:'POST',signal,body:{
        chatId,questionId:id,userMessageOpId:question.command.opId,serverEpoch:question.serverEpoch,
      }});
      if (plan) await bindPlan(plan,taskId,{chatId,questionId:id,serverEpoch:question.serverEpoch},{},signal);
      const firstAnswerMessageId = `study:first:${id}`;
      const firstAnswerMessageOpId = await sendAnswer('first',firstAnswerMessageId,first,signal);
      await update({firstProof:{chatId,questionId:id,serverEpoch:question.serverEpoch,caseId:material.caseId,
        caseVersion:material.caseVersion,firstAnswerMessageId,firstAnswerMessageOpId}});
    }
    if (material.caseVersion==='2') return;
    const {sources} = await requestStage('sources',{},signal);
    await update({sources});
  });

  const submitFollowup = decision => run('正在保存追问记录…',async signal=>{
    const current = latest.current;
    const choice = current.followupPending || {decision,text:decision==='skipped'?'':current.followupDraft || ''};
    if (choice.decision==='answered' && !choice.text.trim()) return;
    await update({followupPending:choice});
    const {followup,sources} = await requestStage('followup',choice,signal);
    await update({followup,sources,followupPending:null,followupDraft:''});
  });

  const openResource = resourceId => {
    if (latest.current.localSources[resourceId]) {
      setOpened(current=>({...current,[resourceId]:!current[resourceId]}));
      return;
    }
    return run('正在打开本地原文…',async signal=>{
      const source = await requestStage('resource',{resourceId},signal);
      await update({localSources:{...latest.current.localSources,[resourceId]:source}});
      if (!signal.aborted) setOpened(current=>({...current,[resourceId]:true}));
    });
  };

  const openExercise = () => run('正在打开迁移练习…',async signal=>{
    const {exerciseTurnId,exercise} = await requestStage('exercise',{},signal);
    await update({exerciseTurnId,exercise});
  });

  const editPractice = answer => {
    const {exerciseTurnId,practices} = latest.current;
    edit({practices:{...practices,[exerciseTurnId]:answer}});
  };

  const requestFeedback = () => run('正在请模型阅读本次首答与补答…',async signal=>{
    const {firstProof:proof,sourceRefs=[]}=latest.current;
    const turnId=latest.current.feedbackRequestId || newId();
    await update({feedbackRequestId:turnId});
    const turn=await store.api('ai/chat',{method:'POST',timeout:110000,signal,body:{
      version:2,chatId,questionId:proof.questionId,turnId,userMessageId:proof.firstAnswerMessageId,
      userMessageOpId:proof.firstAnswerMessageOpId,serverEpoch:proof.serverEpoch,intent:'reading',
      scope:{sourceRefs,studyStep:{kind:'first-feedback',caseId:proof.caseId,caseVersion:proof.caseVersion}},
    }});
    if (turn.status!=='completed' || turn.study?.kind!=='first-feedback') throw new Error('本次模型解析尚未完成，可稍后核对。');
    await bindPlan(plan,taskId,proof,{feedbackTurnId:turnId},signal);
    if (!signal.aborted) setModelFeedback(turn.study);
    await update({feedbackTurnId:turnId});
  });

  const submitPractice = () => run('正在核对迁移作答回执…',async signal=>{
    const {exerciseTurnId,practices} = latest.current;
    const answer = practices[exerciseTurnId];
    if (!ready(answer)) return;
    await update({practices:{...practices,[exerciseTurnId]:{...answer,frozen:true}}});
    const answerMessageId = `study:practice:${exerciseTurnId}`;
    const answerMessageOpId = await sendAnswer(`exercise:${exerciseTurnId}`,answerMessageId,answer,signal);
    const practiceProof = {exerciseTurnId,answerMessageId,answerMessageOpId};
    const analysis = await requestStage('analysis',practiceProof,signal);
    await update({practiceProof,analysis});
  });

  const save = (recover = true) => run('正在核对复盘保存回执…',async signal=>{
    const current = latest.current;
    const {serverEpoch,...firstProof} = current.firstProof;
    const key = commandKey(`review:${current.reviewAttempt}`);
    setConfirming(false);
    const work = await store.freezeStudyCommand(key,{
      type:'reviews',action:'create',id:current.reviewId,
      payload:{title:`单题复盘 · ${current.material.title}`,text:current.reflection.trim(),
        periodStart:current.day,periodEnd:current.day,snapshot:{
          kind:ORIGINAL_STUDY_REVIEW_KIND,schemaVersion:current.material.caseVersion==='2'?3:2,...firstProof,...current.practiceProof,
        }},
    });
    await update({reviewPending:true});
    recovered.current = current.reviewAttempt;
    try {
      const saved = await store.executeStudyCommand(work,{recover,signal});
      await update({reviewPending:false,savedReviewId:saved.id});
    } catch (failure) {
      if (failure.receipt) await update({reviewBlocked:true});
      throw failure;
    }
  });

  useEffect(()=>{
    if (online && draft?.reviewPending && !draft.reviewBlocked && recovered.current!==draft.reviewAttempt) {
      void save();
    }
  },[online,draft?.reviewAttempt,draft?.reviewPending]);

  const locked = !!pending;
  const practice = draft?.practices[draft.exerciseTurnId] || emptyAnswer;
  return <section className="study-question-workspace" aria-label="原创单题体验">
    <div className="toolbar">
      <button type="button" className="button secondary" onClick={onBack} disabled={locked}>返回自选题目</button>
      <a className="text-button" data-testid="study-review-history" href="#reports">查看报告归档</a>
    </div>
    {error && <p className="banner warning" role="alert">{error}</p>}
    {pending && <p role="status" className="muted">{pending}</p>}
    {!draft ? (error ? <button type="button" className="button" onClick={()=>{setError('');setLoadAttempt(loadAttempt+1);}}>重试读取案例</button> :
      <p role="status">正在读取原创案例…</p>) : <>
      <Card title={draft.material.title} subtitle={`本机原创案例 · ${draft.material.author}`}>
        <p className="study-reading-text">{draft.material.questionText}</p>
        <AnswerFields stage="first" name={`original-first-${draft.id}`} choices={draft.material.choices}
          answer={draft.first} locked={locked||draft.firstFrozen} onChange={first=>edit({first})}/>
        {draft.sources || (draft.material.caseVersion==='2' && draft.firstProof) ? <p role="status">初答已锁定。</p> :
          <button type="button" className="button" data-testid="original-first-submit"
            disabled={!online||locked||!ready(draft.first)} onClick={submitFirst}>
            {draft.firstFrozen?'核对初答回执':'提交初答'}
          </button>}
      </Card>
      {draft.material.caseVersion==='2' && draft.firstProof && !draft.sources && <Card title="补充你的依据">
        <Field label="题干里哪一处变化支持你的判断？它怎样支持？"><textarea rows={3} maxLength={8000}
          data-testid="original-followup-text" value={draft.followupDraft||''} readOnly={locked||!!draft.followupPending}
          onChange={event=>edit({followupDraft:event.target.value})}/></Field>
        <div className="form-actions">
          {draft.followupPending ? <button type="button" className="button" disabled={!online||locked}
            onClick={()=>submitFollowup(draft.followupPending.decision)}>核对并继续</button> : <>
            <button type="button" className="button" data-testid="original-followup-submit" disabled={!online||locked||!draft.followupDraft?.trim()}
              onClick={()=>submitFollowup('answered')}>保存补答并看解释</button>
            <button type="button" className="button secondary" data-testid="original-followup-skip" disabled={!online||locked}
              onClick={()=>submitFollowup('skipped')}>跳过并看解释</button>
          </>}
        </div>
      </Card>}
      {draft.followup && <p className="study-reading-text" data-testid="original-followup-locked">
        {draft.followup.decision==='skipped'?'已跳过解析前追问。':`我在看解释前补充的依据：${draft.followup.text}`}
      </p>}
      {plan && draft.followup && <><StudyTaskSources plan={plan} taskId={taskId} context={draft.firstProof}
        selected={draft.sourceRefs||[]} priorSources={plan.bindings?.find(b=>b.questionId===draft.id)?.sources}
        locked={locked||!online||!!draft.feedbackTurnId||!!draft.exercise}
        onSelect={sourceRefs=>update({sourceRefs,feedbackRequestId:null})}/>
        <Card title="模型怎样读这次回答">
          {modelFeedback?.sourceStatus==='revoked' ? <p>选材许可已变更，本次解析已收起。</p> :
            modelFeedback?.text ? <p className="study-reading-text">{modelFeedback.text}</p> :
            <><p>模型将读取这道原创题、你的首答、补答和已获准发送的选材。</p>
              <button type="button" className="button" data-testid="original-model-feedback" disabled={locked||!online}
                onClick={requestFeedback}>请模型解析本次首答</button></>}
        </Card></>}
      {draft.sources && <Card title="对照两份解释" subtitle="找出每种解释依赖的事实。">
        <ul className="study-source-list">
          {draft.sources.map(source=><li className="study-source" key={source.resourceId}>
            <strong>{source.title}</strong>
            <p className="muted">{source.author} · {source.resourceId} · 版本 {source.version}</p>
            <button type="button" className="text-button" data-testid="original-source-open"
              aria-expanded={!!opened[source.resourceId]} disabled={locked||(!online&&!draft.localSources[source.resourceId])}
              onClick={()=>openResource(source.resourceId)}>{opened[source.resourceId]?'收起本地原文':'打开本地原文'}</button>
            {opened[source.resourceId] && <div>
              <p data-testid="original-source-text" className="study-reading-text">{draft.localSources[source.resourceId]?.excerpt}</p>
              <small>{source.license}</small>
            </div>}
          </li>)}
        </ul>
        {!draft.exercise && <button type="button" className="button" data-testid="original-exercise-open"
          disabled={!online||locked} onClick={openExercise}>打开迁移练习</button>}
      </Card>}
      {draft.exercise && <Card title="试一道同误区短题">
        <p className="study-reading-text">{draft.exercise.prompt}</p>
        <AnswerFields stage="practice" name={`original-practice-${draft.exerciseTurnId}`} choices={draft.exercise.choices}
          answer={practice} locked={locked||practice.frozen} onChange={editPractice}/>
        {!draft.analysis && <button type="button" className="button" data-testid="original-practice-submit"
          disabled={!online||locked||!ready(practice)} onClick={submitPractice}>
          {practice.frozen?'核对迁移作答回执':'提交练习并看作者解析'}
        </button>}
        {draft.analysis && <div className="study-stage-result" data-testid="original-author-analysis">
          <h3>作者解析</h3><p className="muted">{draft.analysis.analysisAuthor} · 原创参考</p>
          <p className="study-reading-text">{draft.analysis.authorAnalysis}</p>
        </div>}
      </Card>}
      {draft.analysis && <Card title="留给下次的复盘">
        {draft.sourceRefs?.length>0 && <p>对照刚才选的材料，补写一条可以检验另一种解释的条件，并说明它怎样改变你的理由。</p>}
        <Field label={draft.material.caseVersion==='2'?'看过解析后，我会怎样保留或订正原题的理由？':'我错在哪里'}><textarea data-testid="original-reflection" rows={4} maxLength={10000}
          value={draft.reflection} readOnly={locked||draft.reviewPending||!!draft.savedReviewId}
          onChange={event=>edit({reflection:event.target.value})}/></Field>
        {draft.savedReviewId ? <p role="status" data-testid="original-saved">已保存，可在报告归档重新阅读。{plan && <a className="button" href={adjustmentLink(plan,taskId,draft.savedReviewId)}>根据本次作答调整下一项</a>}</p> :
          draft.reviewPending ? (draft.reviewBlocked ?
            <button type="button" className="button secondary" disabled={locked}
              onClick={()=>edit({reviewPending:false,reviewBlocked:false,reviewAttempt:newId()})}>返回草稿核对</button> :
            <button type="button" className="button" disabled={!online||locked} onClick={()=>save()}>核对并继续保存</button>) :
          confirming ? <div className="form-actions" role="group" aria-label="确认保存复盘">
            <button type="button" className="button secondary" onClick={()=>setConfirming(false)}>取消</button>
            <button type="button" className="button" data-testid="original-confirm" disabled={!online||locked}
              onClick={()=>save(false)}>确认保存</button>
          </div> : <button type="button" className="button" data-testid="original-save" disabled={!online||locked||!draft.reflection.trim()}
            onClick={()=>setConfirming(true)}>保存本题复盘</button>}
      </Card>}
    </>}
  </section>;
}
