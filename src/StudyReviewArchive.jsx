import React, {useEffect, useRef, useState} from 'react';
import {isOriginalStudyReview, originalStudyAnswerText} from '../shared/study-review.mjs';
import {store} from './client-store.js';
import {Field} from './components/UI.jsx';
import {currentPlanLink,planLink} from './study-plan-links.js';
import {isStudyEdition} from './edition.js';
import {readingRecommendation} from './study-reading.js';

function sourceUrl(source) {
  try {
    const url=new URL(source.canonicalUrl);
    if (url.username || url.password || url.search || url.hash) return null;
    if (source.simulated && ['http:','https:'].includes(url.protocol) && ['127.0.0.1','localhost','[::1]'].includes(url.hostname)) return url.href;
    if (url.protocol!=='https:' || url.port) return null;
    const question=url.hostname==='www.zhihu.com' && /^\/(?:question\/\d+(?:\/answer\/\d+)?|answer\/\d+)\/?$/.test(url.pathname);
    const article=url.hostname==='zhuanlan.zhihu.com' && /^\/p\/\d+\/?$/.test(url.pathname);
    if (question || article) {
      if (source.originalUrl) {
        const original=new URL(source.originalUrl);
        if (original.origin===url.origin && original.pathname===url.pathname && !original.username && !original.password &&
            !original.hash && [...original.searchParams.keys()].every(key=>['utm_source','utm_medium'].includes(key))) return original.href;
      }
      return url.href;
    }
  } catch { /* Render only an eligible link. */ }
  return null;
}

export function StudySourceLink({source,label='打开原文'}) {
  if (source.simulated && source.sourceId==='simulation:evidence-method') return <details>
    <summary>查看项目原创模拟材料</summary><p>{source.excerpt || '此处只保留了模拟材料的出处。'}</p>
  </details>;
  const href=sourceUrl(source);
  return href && <a className="text-button" data-testid="study-source-original" href={href} target="_blank" rel="noopener noreferrer">{label}</a>;
}

function OpenOriginalInBrowser({reviewId}) {
  const [status,setStatus]=useState('');
  const [error,setError]=useState('');
  const pending=useRef(false);
  const lastOpened=useRef(0);
  async function open() {
    if (pending.current || Date.now()-lastOpened.current<1500) return;
    pending.current=true;
    setError('');
    setStatus('pending');
    try {
      const result=await store.api('study/sources/open-original',{method:'POST',body:{reviewId}});
      if (!result?.opened) throw new Error('系统未确认打开请求，请重试。');
      lastOpened.current=Date.now();
      setStatus('opened');
    } catch (failure) {
      setError(failure.message);
      setStatus('');
    } finally {
      pending.current=false;
    }
  }
  return <div>
    <button type="button" className="button secondary" data-testid="study-source-open-default"
      disabled={status==='pending'} onClick={open}>{status==='pending'?'正在请求打开原文…':'用系统默认浏览器打开原文'}</button>
    {status==='opened' && <p role="status">已将这篇原文交给系统默认浏览器打开。</p>}
    {error && <p className="banner warning" role="alert">{error}</p>}
  </div>;
}

export function ReadingEvidence({reading,question,reviewId}) {
  if (!reading?.source) return null;
  const {source,label,action}=reading;
  const recommendation=readingRecommendation(question,source.title);
  const {online,paired,openStudyOriginal}=store.getSnapshot();
  return <section className="study-stage-result" data-testid="study-reading-evidence">
    <h3>这道题的阅读出处</h3>
    <p>《{source.title}》 · {source.author || '作者未提供'}　<StudySourceLink source={source} label="打开知乎原文"/></p>
    {reviewId && openStudyOriginal && paired && online && <OpenOriginalInBrowser key={reviewId} reviewId={reviewId}/>}
    {recommendation?.method===reading.method && <p data-testid="study-reading-reason">{recommendation.reason}</p>}
    <p>选用来练{label}。本题增加的作答要求是“{action}”</p>
  </section>;
}

function ArchivedSource({source}) {
  if (source.sourceKind==='local-original') return <li className="study-source">
    <strong>{source.title}</strong>
    <p className="muted">{source.author} · {source.resourceId} · 版本 {source.version}</p>
    <details><summary>打开留存原文</summary>
      <p className="study-reading-text">{source.excerpt}</p><small>{source.license}</small>
    </details>
  </li>;
  return <li className="study-source">
    <strong>{source.title}</strong>
    <p className="muted">{source.author || '作者未提供'} · {source.contentType==='full' ? '全文' : source.contentType==='metadata' ? '出处' : '摘要'}{source.simulated && ' · 模拟来源'}</p>
    {source.retrievedAt && <p className="muted">读取时刻 {new Date(source.retrievedAt).toLocaleString('zh-CN')}</p>}
    {source.excerpt && <p className="study-reading-text">{source.excerpt}</p>}
    <StudySourceLink source={source}/>
  </li>;
}

function ArchivedChoices({choices}) {
  return choices?.length>0 && <ul>{choices.map(choice=><li key={choice.id}>{choice.id}. {choice.text}</li>)}</ul>;
}

export default function StudyReviewArchive({review,online,remove}) {
  const focusReview=currentPlanLink().reviewId===review.id;
  const [expanded,setExpanded]=useState(focusReview);
  const detailsRef=useRef(null);
  useEffect(()=>{
    if (!focusReview) return;
    const details=detailsRef.current;
    details.open=true;
    const frame=requestAnimationFrame(()=>{
      details.querySelector('summary').focus({preventScroll:true});
      details.scrollIntoView({block:'start'});
    });
    return ()=>cancelAnimationFrame(frame);
  },[focusReview]);
  const [edit,setEdit]=useState(null);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [conflicting,setConflicting]=useState(null);
  const [checked,setChecked]=useState(false);
  const [activePlan,setActivePlan]=useState(null);
  const recovered=useRef(null);
  const running=useRef(null);
  const localKey=`studyArchiveEdit:${review.id}`;
  const snapshot=review.snapshot;
  const original=isOriginalStudyReview(snapshot);
  const plannedFirst=!original && snapshot.exerciseTurnId && snapshot.answerMessageId==='study:independent:'+snapshot.exerciseTurnId;
  const followup=plannedFirst && store.getSnapshot().state.collections.messages.find(message=>
    message.id==='study:followup:'+snapshot.exerciseTurnId && message.chatId===snapshot.chatId && !message.deletedAt);
  const showEvidence=original || !online || checked;

  useEffect(()=>{
    if (!isStudyEdition || !online || !expanded) return;
    const controller=new AbortController();
    store.api('study/plans/for-review/'+encodeURIComponent(review.id),{signal:controller.signal}).then(plan=>{
      if (!controller.signal.aborted) setActivePlan(plan);
    }).catch(failure=>{if (!controller.signal.aborted && failure.status!==404) setError(failure.message);});
    return ()=>controller.abort();
  },[online,expanded,review.id]);

  useEffect(()=>{
    if (!expanded) return;
    let current=true;
    store.getLocal(localKey).then(saved=>{if (current) setEdit(saved||null);})
      .catch(failure=>{if (current) setError(failure.message);});
    return ()=>{current=false; running.current?.abort();};
  },[expanded,localKey]);

  useEffect(()=>{
    if (!online || !expanded) {setChecked(false);return;}
    const controller=new AbortController();
    const {signal}=controller;
    store.refreshStudyReview(review.id,signal).then(()=>{if (!signal.aborted) setChecked(true);})
      .catch(failure=>{if (!signal.aborted) setError(failure.message);});
    return ()=>controller.abort();
  },[expanded,online,review.id]);

  const editDraft = async next => {
    setEdit(next);
    await store.setLocal(localKey,next || undefined);
  };
  const update = next => void editDraft(next).catch(failure=>setError(failure.message));

  const save = async (draft,retry=false) => {
    if (!draft || running.current) return;
    const controller=new AbortController();
    const {signal}=controller;
    running.current=controller;
    const key=`${localKey}:${draft.id}`;
    setSaving(true);
    setError('');
    try {
      const work=await store.freezeStudyCommand(key,{
        type:'reviews',action:'patch',payload:{title:draft.title.trim(),text:draft.text.trim()},id:review.id,expectedRevision:draft.revision,
      });
      recovered.current=draft.id;
      await editDraft({...draft,submitted:true});
      await store.executeStudyCommand(work,{recover:retry,signal});
      await editDraft(null);
      await store.setLocal(key,undefined);
      setConflicting(null);
    } catch(failure) {
      if (!signal.aborted) {
        setError(failure.message);
        if (failure.receipt) {
          setConflicting(failure.receipt.conflict?.serverRecord || null);
          await editDraft({...draft,submitted:true,blocked:true});
        }
      }
    } finally {
      running.current=null;
      setSaving(false);
    }
  };

  useEffect(()=>{
    if (expanded && online && edit?.submitted && !edit.blocked && recovered.current!==edit.id) {
      recovered.current=edit.id;
      void save(edit,true);
    }
  },[expanded,online,edit?.id,edit?.submitted]);

  const chooseServer = () => {
    if (edit) void store.setLocal(`${localKey}:${edit.id}`,undefined).catch(failure=>setError(failure.message));
    setConflicting(null);
    setError('');
    update(null);
  };

  return <details ref={detailsRef} className="review-entry study-review-entry" data-testid="study-review-entry" onToggle={event=>setExpanded(event.currentTarget.open)}>
    <summary>{review.title}<small>{review.periodStart || review.createdAt?.slice(0,10)}</small></summary>
    {expanded && <div className="study-review-fields">
      {activePlan && <a href={planLink('week',{week:activePlan.week,planId:activePlan.planId})}>
        返回已确认的周计划 · 第 {activePlan.version} 版</a>}
      <section><h3>原题</h3><p data-testid="study-review-question" className="study-reading-text">{snapshot.questionText}</p>
        <ArchivedChoices choices={snapshot.questionChoices}/>
      </section>
      <section><h3>{plannedFirst?'我的短练习独立首答':'我的原题初答'}</h3><p data-testid="study-review-initial-answer" className="study-reading-text">
        {original ? originalStudyAnswerText(snapshot.initialAnswer.option,snapshot.initialAnswer.reason) :
          plannedFirst ? snapshot.userAnswer : '当时未记录'}
      </p></section>
      {plannedFirst && <section><h3>解析前追问</h3><p className="study-reading-text">{followup?.content || '当时未记录'}</p></section>}
      {!original && !plannedFirst && <section><h3>我的作答</h3><p data-testid="study-review-own-answer" className="study-reading-text">{snapshot.userAnswer || '未作答'}</p></section>}
      {original && snapshot.schemaVersion===3 && <>
        <section><h3>解析前的追问与补答</h3><p>题干里哪一处变化支持你的判断？它怎样支持？</p>
          <p data-testid="study-review-followup" className="study-reading-text">
            {snapshot.followup.decision==='skipped'?'已跳过':snapshot.followup.text}
          </p></section>
        <section><h3>看过解析后，我对原题理由的订正或保留</h3>
          <p data-testid="study-review-correction" className="study-reading-text">{snapshot.correctionAfterAnalysis}</p></section>
      </>}
      {(!original || snapshot.schemaVersion!==3 || review.text!==snapshot.correctionAfterAnalysis) &&
        <section><h3>{snapshot.schemaVersion===3?'之后编辑的反思':plannedFirst?'我的订正或保留意见':'我错在哪里'}</h3><p data-testid="study-review-reflection" className="study-reading-text">{review.text}</p></section>}
      {showEvidence ? <>
      {snapshot.sourceStatus==='revoked' && <p className="muted">来源的使用范围已更新。</p>}
      <section><h3>短练习</h3><p data-testid="study-review-exercise" className="study-reading-text">{snapshot.exercise?.prompt || '未生成'}</p>
        <ArchivedChoices choices={snapshot.exercise?.choices}/>
      </section>
      <ReadingEvidence reading={snapshot.reading} question={snapshot.questionText} reviewId={checked && online ? review.id : null}/>
      {original ? <>
        <section data-testid="study-review-own-answer"><h3>我的迁移作答</h3>
          <p data-testid="study-review-practice-answer" className="study-reading-text">{originalStudyAnswerText(snapshot.exerciseAnswer.option,snapshot.exerciseAnswer.reason)}</p>
        </section>
        <section data-testid="study-review-author-analysis"><h3>作者解析</h3><p className="muted">{snapshot.analysisAuthor} · 原创参考</p>
          <p className="study-reading-text">{snapshot.authorAnalysis}</p>
        </section>
      </> : <section><h3>AI 解析</h3>{snapshot.aiAnalysis && <p className="muted">模型生成</p>}
        <p data-testid="study-review-analysis" className="study-reading-text">{snapshot.aiAnalysis || '未生成'}</p>
      </section>}
      {(!snapshot.reading || snapshot.sources?.length>0) && <section><h3>当时使用的来源</h3>
        {snapshot.sources?.length ? <ul className="study-source-list" data-testid="study-review-sources">
          {snapshot.sources.map(source=><ArchivedSource key={`${source.resourceId||source.sourceId}:${source.version}`} source={source}/>)}
        </ul> : <p className="muted">本次没有可留存的引用。</p>}
      </section>}
      </> : <p className="muted" role="status">正在核对本机归档来源…</p>}
      {error && <p className="banner warning" role="alert">{error}</p>}
      {conflicting && <section><h3>另一端已保存的反思</h3><p className="study-reading-text">{conflicting.text}</p></section>}
      {edit ? <form onSubmit={event=>{event.preventDefault();void save(edit,edit.submitted);}}>
        <Field label="复盘标题"><input maxLength={120} value={edit.title} readOnly={edit.submitted||saving}
          onChange={event=>update({...edit,title:event.target.value})}/></Field>
        <Field label="我的反思草稿"><textarea maxLength={10000} rows={4} value={edit.text} readOnly={edit.submitted||saving}
          onChange={event=>update({...edit,text:event.target.value})}/></Field>
        <div className="form-actions">
          {(!edit.submitted||edit.blocked) && <button type="button" className="button secondary" onClick={chooseServer}>放下这次编辑</button>}
          {!edit.blocked && <button className="button" data-testid="study-review-edit-save" disabled={saving||!edit.title.trim()||!edit.text.trim()}>{edit.submitted?'核对并继续保存':'保存编辑'}</button>}
        </div>
      </form> : <div className="toolbar">
        <button type="button" className="button secondary" data-testid="study-review-edit" onClick={()=>update({id:crypto.randomUUID(),revision:review.revision,title:review.title,text:review.text})}>编辑我的反思</button>
        {remove && <button type="button" className="text-button" onClick={()=>remove('reviews',review,'复盘')}>删除这份复盘</button>}
      </div>}
    </div>}
  </details>;
}
