import React, {useEffect, useRef, useState} from 'react';
import {addDays} from '../shared/domain.mjs';
import {store} from './client-store.js';
import {Card, Field} from './components/UI.jsx';
import {currentPlanLink, memoryLink, questionLink, planLink} from './study-plan-links.js';
import {EvidenceRecords} from './StudyMemory.jsx';
import StudyTiming from './StudyTiming.jsx';
import {ReadingEvidence, StudySourceLink} from './StudyReviewArchive.jsx';

const defaultSlot = (date, minutes = 15) => ({date,time:'19:00',minutes});
function blank(week,today) {
  const end=addDays(week,6);
  const start=today>=week && today<=end && today>addDays(week,1)?today:addDays(week,1);
  const next=start>=addDays(week,3)?addDays(start,1):addDays(week,3);
  const slots=[defaultSlot(start,10),next<=end?defaultSlot(next,20):{date:end,time:'20:00',minutes:20}];
  return {goal:'',slots,planId:'',expectedVersion:0,reviewId:'',taskId:'',memoryTaskId:'',preview:null};
}
const forEdit = plan => ({
  goal:plan.goal, slots:plan.slots, planId:plan.planId, expectedVersion:plan.version,
  reviewId:'', taskId:'', memoryTaskId:'', preview:null,
});
const dateLabel = new Intl.DateTimeFormat('zh-CN', {weekday:'short', timeZone:'UTC'});

function savedDraft(form) {
  const {preview,...fields}=form;
  const proposal=preview?{planId:preview.planId,basis:preview.basis,
    edits:preview.tasks.map(({taskId,title,minutes})=>({taskId,title,minutes}))}:null;
  return {...fields,proposal};
}

function DecisionEvidence({evidence,goal,confirmed=false,onOpen,hideHints=false}) {
  if (!evidence) return null;
  const review=evidence.reading && store.getSnapshot().state.collections.reviews.find(item=>item.id===evidence.reviewId && !item.deletedAt);
  const detail=<>
    {evidence.quote && <blockquote>{evidence.quote}</blockquote>}
    <p>{evidence.reason}</p>
    {evidence.invalidated && <p className="muted">已确认的日历保留，部分原依据已失效。</p>}
    <EvidenceRecords evidence={evidence} onOpen={onOpen}/>
    <ReadingEvidence reading={evidence.reading} question={review?.snapshot?.questionText || goal} reviewId={confirmed ? evidence.reviewId : null}/>
    {evidence.sources?.map(source => <p key={source.sourceId}>
      {source.title} · {source.author || '作者未提供'} {source.simulated && ' · 合成回放'} <StudySourceLink source={source}/>
    </p>)}
    {evidence.reviewId && <a href={planLink('reports',{reviewId:evidence.reviewId})}>查看本次作答和订正</a>}
  </>;
  const independent=hideHints||evidence.decision==='independent';
  return <div className="study-stage-result">
    <h3>这次调整的依据</h3>
    {independent?<><p>{evidence.invalidated?'先前依据已变化，已确认的日历保留。':
      evidence.decision==='independent'?'这次独立作答已能说明依据，下一题先独立完成。':'本次安排先独立作答。'}</p>
      <details key={(evidence.reviewId||'')+String(evidence.invalidated)}><summary>查看此前的作答、来源与判断</summary>{detail}</details></>:detail}
  </div>;
}

function PlanTasks({plans}) {
  const entries=plans.flatMap(plan=>plan.tasks.map(task=>({plan,task})));
  entries.sort((a,b)=>a.task.date.localeCompare(b.task.date)||a.task.time.localeCompare(b.task.time));
  if (!entries.length) return <p className="week-empty">这周还没有已确认的练习。填好目标和时段后，在预览中确认即可加入安排。</p>;
  const byDate=new Map();
  for (const entry of entries) {
    if (!byDate.has(entry.task.date)) byDate.set(entry.task.date,[]);
    byDate.get(entry.task.date).push(entry);
  }
  return <div className="week-agenda">{[...byDate].map(([date,day])=><section key={date} className="week-agenda-day">
    <h3><time dateTime={date}>{dateLabel.format(new Date(date+'T12:00:00Z'))} <span>{date.slice(5).replace('-', '/')}</span></time></h3>
    <ol className="plan-task-list">{day.map(({plan,task})=><li key={task.taskId}>
      <time dateTime={date+'T'+task.time}>{task.time}</time>
      <div><strong>{task.title}</strong><small>{task.minutes} 分钟</small></div>
      <a className="week-practice-link" href={questionLink(plan,task.taskId)}>去练习<span aria-hidden="true"> ›</span></a>
    </li>)}</ol>
  </section>)}</div>;
}

export default function StudyWeekPlan({week,today,online,navigation,children}) {
  const [plans,setPlans] = useState([]);
  const [form,setForm] = useState(null);
  const [epoch,setEpoch] = useState('');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState('');
  const [attempt,setAttempt] = useState(0);
  const working = useRef(false);
  const local = useRef('');
  const latest = useRef(null);
  const running = useRef(null);
  const linkedPlanRef=useRef(null);
  const link=currentPlanLink();
  const previewRef=useRef(null);
  const editorRef=useRef(null);
  const openRecord=(planId,id)=>{location.hash=memoryLink({week,planId},{recordId:id});};
  useEffect(()=>{
    if(form?.preview && previewRef.current){previewRef.current.focus({preventScroll:true});previewRef.current.scrollIntoView({block:'start'});}
  },[form?.preview?.basis]);

  useEffect(()=>{
    if (linkedPlanRef.current && !link.memoryIntent && !latest.current?.preview) {
      linkedPlanRef.current.focus({preventScroll:true});
      linkedPlanRef.current.scrollIntoView({block:'start'});
    }
  },[plans,link.planId,link.reviewId]);

  const edit = changes => {
    const next = {...latest.current,...changes};
    latest.current = next;
    setForm(next);
    if (local.current) {
      void store.setLocal(local.current,savedDraft(next)).catch(failure=>setError(failure.message));
    }
    setNotice('');
  };

  useEffect(()=>{
    const controller = new AbortController();
    const {signal} = controller;
    setError('');
    async function load() {
      const [health,{plans:loaded}] = await Promise.all([
        store.api('health',{signal}),store.api('study/plans?week='+encodeURIComponent(week),{signal}),
      ]);
      const key = 'weekPlanDraft:'+health.serverEpoch+':'+week;
      const saved = await store.getLocal(key);
      signal.throwIfAborted();
      const link = currentPlanLink();
      const linked = loaded.find(plan=>plan.planId===link.planId && plan.week===week);
      if (linked && link.memoryIntent) {
        location.replace(memoryLink(linked,{memoryIntent:link.memoryIntent,taskId:link.taskId}));
        return;
      }
      const savedPlan = saved?.planId && loaded.find(plan=>plan.planId===saved.planId);
      let draft = saved ? {...saved,preview:null} : blank(week,today);
      if (savedPlan && savedPlan.version!==saved.expectedVersion) draft = forEdit(savedPlan);
      if (linked && link.reviewId && link.taskId && linked.evidence?.reviewId!==link.reviewId &&
          (draft.planId!==linked.planId || draft.reviewId!==link.reviewId)) {
        draft = {...forEdit(linked),taskId:link.taskId,reviewId:link.reviewId};
      }
      if (linked && link.memoryTaskId && linked.tasks.some(task=>task.taskId===link.memoryTaskId)) {
        draft={...forEdit(linked),memoryTaskId:link.memoryTaskId};
        draft.preview=await store.api('study/plans/preview',{method:'POST',signal,body:{
          serverEpoch:health.serverEpoch,week,goal:linked.goal,slots:linked.slots,expectedVersion:linked.version,
          planId:linked.planId,memoryTaskId:link.memoryTaskId,
        }});
        draft.requestId=crypto.randomUUID();
        signal.throwIfAborted();
        await store.setLocal(key,savedDraft(draft));
        signal.throwIfAborted();
        history.replaceState(history.state,'',planLink('week',{week,planId:linked.planId}));
      } else if (draft.proposal) {
        const {proposal,goal,slots,expectedVersion,reviewId,taskId,memoryTaskId}=draft;
        try {
          const fresh=await store.api('study/plans/preview',{method:'POST',signal,body:{
            serverEpoch:health.serverEpoch,week,goal,slots,expectedVersion,planId:proposal.planId,
            ...(reviewId && {reviewId,taskId}),...(memoryTaskId && {memoryTaskId}),
          }});
          if (JSON.stringify(proposal.basis)===JSON.stringify(fresh.basis)) {
            draft.preview={...fresh,tasks:proposal.edits.flatMap(edit=>{
              const match=fresh.tasks.find(task=>task.taskId===edit.taskId);
              return match?[{...match,...edit}]:[];
            })};
          } else setNotice('已确认的任务有变化，请重新生成建议并核对。');
        } catch(failure) {
          signal.throwIfAborted();
          setNotice('需要重新核对上次的建议。'+failure.message);
          if (savedPlan) draft=forEdit(savedPlan);
        }
        delete draft.proposal;
      }
      signal.throwIfAborted();
      local.current = key;
      latest.current = draft;
      setForm(draft);
      setEpoch(health.serverEpoch);
      setPlans(loaded);
    }
    if (online) void load().catch(failure=>{if (!signal.aborted) setError(failure.message);});
    return ()=>{controller.abort();running.current?.abort();local.current='';};
  },[week,online,attempt]);

  const run = async action => {
    if (working.current) return;
    working.current=true;
    const controller = new AbortController();
    running.current=controller;
    setBusy(true);
    setError('');
    try {await action(controller.signal);}
    catch (failure) {if (!controller.signal.aborted) setError(failure.message);}
    finally {working.current=false;if (!controller.signal.aborted) setBusy(false);}
  };
  const request = () => {
    const {goal,slots,planId,expectedVersion,reviewId,taskId,memoryTaskId} = latest.current;
    return {serverEpoch:epoch,week,goal:goal.trim(),slots,expectedVersion,
      ...(planId && {planId}),...(reviewId && {reviewId,taskId}),...(memoryTaskId && {memoryTaskId})};
  };
  const preview = event => {
    event.preventDefault();
    void run(async signal=>{
      const value = await store.api('study/plans/preview',{method:'POST',body:request(),signal});
      edit({preview:value,requestId:crypto.randomUUID()});
    });
  };
  const applyTiming=()=>run(async signal=>{
    const slots=latest.current.slots;
    const times=await Promise.all(slots.map(slot=>store.api('study/memory/timing?date='+encodeURIComponent(slot.date),{signal})));
    if(times.some(row=>row.effectiveTime)){
      edit({slots:slots.map((slot,index)=>({...slot,time:times[index].effectiveTime||slot.time}))});
      setNotice('已按各自日期填入适用时段，确认建议后才写入日历。');
    }else setNotice('这些日期还没有记住的时段，可在时段与约定里新增。');
  });
  const confirm = () => run(async signal=>{
    const draft = latest.current;
    const body = {...request(),planId:draft.preview.planId,expectedVersion:draft.preview.version,basis:draft.preview.basis,
      tasks:draft.preview.tasks,requestId:draft.requestId};
    const confirmed = await store.api('study/plans/confirm',{method:'POST',body,signal});
    setPlans(previous=>[confirmed,...previous.filter(plan=>plan.planId!==confirmed.planId)]);
    edit(blank(week,today));
    setNotice('已确认，任务已写入日历。');
    await store.sync();
  });
  const slotChange = (i,changes) => edit({slots:form.slots.map((slot,j)=>j===i?{...slot,...changes}:slot)});
  const taskChange = (i,changes) => edit({preview:{...form.preview,tasks:form.preview.tasks.map((task,j)=>j===i?{...task,...changes}:task)},requestId:crypto.randomUUID()});
  const disabled = busy || !online;
  const missingAction=form?.preview?.evidence?.actionStatus==='needs-specific-step';

  const editPlan=plan=>{
    edit(forEdit(plan));
    requestAnimationFrame(()=>editorRef.current?.querySelector('textarea')?.focus());
  };
  return <div className="study-week-plan">
    {error && <div className="banner warning" role="alert">{error} <button className="text-button" onClick={()=>setAttempt(n=>n+1)}>重新读取</button></div>}
    {notice && <p className="banner success" role="status">{notice}</p>}
    <div className="week-workspace"><div className="week-overview">
    <Card title="本周安排" className="week-agenda-card" action={navigation}>
    {form || plans.length>0 ? <PlanTasks plans={plans}/> : <p role="status">{online?'正在读取本周计划…':'连接本机服务后可读取计划。'}</p>}
    {plans.map(plan=><article className="confirmed-study-plan" key={plan.planId}
      ref={plan.planId===link.planId && !link.reviewId ? linkedPlanRef : null} tabIndex={-1} aria-label={'已确认的计划 · '+plan.goal}>
      <div className="plan-heading"><h3>{plan.goal}</h3><span>已确认 · 第 {plan.version} 版</span></div>
      {plan.evidence && <details className="week-plan-evidence">
        <summary>查看调整依据与原文</summary>
        <DecisionEvidence evidence={plan.evidence} goal={plan.goal} confirmed hideHints={plan.tasks.some(task=>task.practiceMode==='independent-first')} onOpen={id=>openRecord(plan.planId,id)}/>
      </details>}
      <div className="week-plan-actions">
        <button type="button" className="text-button" disabled={disabled||!form} onClick={()=>editPlan(plan)}>更改时段或重排任务</button>
        <a href={memoryLink(plan)}>学习记忆与作答记录</a>
      </div>
    </article>)}
    </Card>
    </div>
    <div className="week-editor" ref={editorRef}>
    <Card title={form?.preview?'待确认的安排':form?.planId?'编辑安排':'安排学习时段'}>
    {!form ? <p className="muted">{online?'正在读取草稿…':'等待连接本机服务。'}</p> : form.preview ? <section ref={previewRef} tabIndex={-1} aria-label="待确认的任务">
      <h3 className="week-preview-title">{form.preview.goal}</h3>
      <form onSubmit={event=>{event.preventDefault();void confirm();}}><fieldset disabled={disabled}>
        <legend>{form.planId?'调整后的安排':'建议任务'}</legend>
        {form.preview.tasks.map((task,i)=><div className="plan-task-edit" key={task.taskId}>
          <small>{task.date}　{task.time}</small>
          <Field label={'任务 '+(i+1)} className="task-title-field"><textarea required rows={2} value={task.title} maxLength={1000} onChange={e=>taskChange(i,{title:e.target.value})}/></Field>
          <Field label="练习分钟"><input type="number" required min={1} max={form.slots.find(s=>s.date===task.date&&s.time===task.time)?.minutes || 1440}
            value={task.minutes} onChange={e=>taskChange(i,{minutes:Number(e.target.value)})}/></Field>
          <button type="button" className="text-button" onClick={()=>edit({preview:{...form.preview,tasks:form.preview.tasks.filter((_,j)=>j!==i)},requestId:crypto.randomUUID()})}>去掉这项</button>
        </div>)}
        <DecisionEvidence evidence={form.preview.evidence} goal={form.preview.goal} onOpen={id=>openRecord(form.planId,id)}/>
        <div className="form-actions"><button type="button" className="button secondary" onClick={()=>edit({preview:null})}>返回修改</button>
          <button type="button" className="button secondary" onClick={()=>{edit(blank(week,today));setNotice('已放下建议。');}}>拒绝这次建议</button>
          {missingAction&&<button type="button" className="button secondary" onClick={()=>{
            const href=memoryLink({week,planId:form.planId},{memoryIntent:'record',taskId:form.memoryTaskId||form.taskId});
            edit(blank(week,today));
            location.hash=href;
          }}>保留日历，补充作答</button>}
          <button className="button" disabled={missingAction||(!form.preview.tasks.length && !form.planId)}>确认写入日历</button></div>
      </fieldset></form>
    </section> : <form onSubmit={preview}><fieldset disabled={disabled}>
      {form.planId && <legend>{form.reviewId?'根据刚才的作答调整':'调整已确认的安排'}</legend>}
      <Field label="学习目标"><textarea required rows={2} maxLength={300} placeholder="例如，用三分钟向同学解释一组实验结果"
        value={form.goal} onChange={e=>edit({goal:e.target.value})}/></Field>
      {form.slots.map((slot,i)=><div className="plan-slot" key={i}>
        <Field label={'可用日期 '+(i+1)}><input type="date" required min={week} max={addDays(week,6)}
          value={slot.date} onChange={e=>slotChange(i,{date:e.target.value})}/></Field>
        <Field label="开始时间"><input type="time" required value={slot.time} onChange={e=>slotChange(i,{time:e.target.value})}/></Field>
        <Field label="可用分钟"><input type="number" required min={1} max={1440} value={slot.minutes}
          onChange={e=>slotChange(i,{minutes:Number(e.target.value)})}/></Field>
        <button type="button" className="week-remove-slot" aria-label={'移除时段 '+(i+1)} title={'移除时段 '+(i+1)}
          disabled={!form.planId&&form.slots.length===1} onClick={()=>edit({slots:form.slots.filter((_,j)=>i!==j)})}>×</button>
      </div>)}
      <div className="form-actions"><button type="button" className="button secondary" disabled={!form.slots.length||form.slots.some(slot=>!slot.date)}
          onClick={applyTiming}>采用记住的时段</button><button type="button" className="text-button" disabled={form.slots.length>=14} onClick={()=>edit({slots:[...form.slots,defaultSlot(week)]})}>＋ 添加时段</button>
        {form.planId && <button type="button" className="button secondary" onClick={()=>edit(blank(week,today))}>取消调整</button>}
        <button className="button">{form.reviewId?'查看作答后的安排建议':'生成任务建议'}</button></div>
    </fieldset></form>}
    </Card></div>
    <div className="week-secondary">
      <StudyTiming week={week} today={today} epoch={epoch} online={online}/>
      {children}
    </div></div>
  </div>;
}
