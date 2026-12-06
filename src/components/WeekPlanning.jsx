import React,{useState} from 'react';
import {addDays,list,statistics,validDate,weekStart,weeklyPlan,profile} from '../../shared/domain.mjs';
import {store} from '../client-store.js';
import {saveProfileFields} from './Categories.jsx';
import Select from './Select.jsx';
import {Card,Empty,Field,FormActions} from './UI.jsx';
import StudyWeekPlan from '../StudyWeekPlan.jsx';
import {currentPlanLink} from '../study-plan-links.js';
import {isStudyEdition} from '../edition.js';
const days=['周一','周二','周三','周四','周五','周六','周日'];
const hoursText=minutes=>Number((minutes/60).toFixed(1))+' 小时';
function DailySchedule({state,week,today,busy,act,onDirty}){
  const plan=weeklyPlan(state,week),initial=plan.minutes.map(n=>Math.min(24,Math.round(n/30)/2));
  const [hours,setHours]=useState(initial),[saved,setSaved]=useState(()=>plan.configured?JSON.stringify(initial):null);
  const changed=JSON.stringify(hours)!==saved,total=hours.reduce((n,x)=>n+Number(x||0),0);
  React.useEffect(()=>{onDirty(changed&&JSON.stringify(hours)!==JSON.stringify(initial));},[JSON.stringify(hours),saved]);
  const save=async e=>{e.preventDefault();const values=hours.map(n=>Math.round(Number(n)*60));const ok=await act(async()=>{const p=profile(store.getSnapshot().state);await saveProfileFields({weeklySchedules:{...(p.weeklySchedules||{}),[week]:values}});},'每天的时间安排已保存');if(ok)setSaved(JSON.stringify(hours));};
  return <Card title="每天，留一点时间" subtitle="只安排一天的总量。半小时一格，留白也没关系。" className="schedule-card" action={<button type="button" className="text-button" disabled={busy} onClick={()=>setHours(weeklyPlan(store.getSnapshot().state,addDays(week,-7)).minutes.map(n=>Math.min(24,Math.round(n/30)/2)))}>沿用上周 ↗</button>}>
    <form onSubmit={save}><div className="simple-week-schedule">{hours.map((value,i)=>{const date=addDays(week,i);return <label key={date} className={'schedule-day '+(date===today?'is-today':'')}><span><b>{days[i]}</b><small>{date.slice(5)}{date===today?' · 今天':''}</small></span><div className="hour-stepper"><button type="button" disabled={busy||Number(value)<=0} aria-label={days[i]+'减少半小时'} onClick={()=>setHours(rows=>rows.map((v,j)=>j===i?Math.max(0,Number(v)-.5):v))}>−</button><input required type="number" min="0" max="24" step="0.5" aria-label={days[i]+'学习小时'} value={value} onChange={e=>setHours(rows=>rows.map((v,j)=>j===i?e.target.value:v))}/><span>小时</span><button type="button" disabled={busy||Number(value)>=24} aria-label={days[i]+'增加半小时'} onClick={()=>setHours(rows=>rows.map((v,j)=>j===i?Math.min(24,Number(v||0)+.5):v))}>＋</button></div></label>;})}</div>
    <div className="schedule-footer"><span>这一周，共留出 <b>{Number(total.toFixed(1))}</b> 小时</span><button className={'button '+(!changed?'secondary':'')} disabled={busy||!changed}>{busy?'正在保存…':changed?'保存时间安排':'✓ 已保存'}</button></div>{plan.legacy&&!plan.configured&&<p className="footnote">旧版安排已汇总到这里；保存后按每天的一份总量计算。</p>}</form>
  </Card>;
}
export function WeekPage({state,snap,today,timezone,setDialog,act,busy}){
  const [week,setWeek]=useState(()=>{
    const linked=currentPlanLink().week;
    if (validDate(linked)) return weekStart(linked);
    const start=weekStart(today);
    return isStudyEdition && today>addDays(start,4)?addDays(start,7):start;
  }),[dirty,setDirty]=useState(false),end=addDays(week,6),goals=list(state,'weekGoals').filter(g=>g.weekStartDate===week),stats=statistics(state,{start:week,end,timezone});
  const changeWeek=next=>{if(next===week)return;if(dirty){setDialog({type:'confirm',title:'这周的时间安排还没保存',text:'先留在这周保存，再切换到其他周；也可以放弃这次尚未保存的调整。',confirmLabel:'放弃调整并切周',onConfirm:()=>{setDirty(false);setWeek(next);setDialog(null);}});return;}setWeek(next);};
  const navigation=<div className="date-controls" role="group" aria-label="切换周次"><button aria-label="上一周" onClick={()=>changeWeek(addDays(week,-7))}>‹</button><strong>{week.slice(5)} — {end.slice(5)}</strong><button aria-label="下一周" onClick={()=>changeWeek(addDays(week,7))}>›</button><button className="text-button" onClick={()=>changeWeek(weekStart(today))}>本周</button></div>;
  const extras=<div className="gentle-week-layout"><div><Card title="这周想完成的事" subtitle="几件就好，完成一件就点亮一颗星。" className="weekly-goal-card" action={<button className="text-button" onClick={()=>setDialog({type:'weekGoal',week})}>＋ 写个目标</button>}>
      {goals.length?<div className="weekly-goals">{goals.map(g=><article className={'weekly-goal '+(g.completed?'is-complete':'')} key={g.id}><button className="goal-star" aria-label={(g.completed?'取消完成 ':'完成周目标 ')+g.title} aria-pressed={g.completed} disabled={busy} onClick={()=>act(()=>store.command('weekGoals','patch',{completed:!g.completed},g.id))}>{g.completed?'★':'☆'}</button><div><strong>{g.title}</strong>{g.phaseId&&<small>{list(state,'phases').find(p=>p.id===g.phaseId)?.name||'关联阶段'}</small>}</div><button className="icon-button" aria-label={'编辑 '+g.title} onClick={()=>setDialog({type:'weekGoal',goal:g,week})}>✎</button><button className="icon-button danger" aria-label={'删除 '+g.title} onClick={()=>setDialog({type:'confirm',title:'删除这个周目标？',text:g.title,onConfirm:async()=>{if(await act(()=>store.command('weekGoals','delete',{},g.id),'周目标已删除'))setDialog(null);}})}>×</button></article>)}</div>:<Empty icon="✧" title="这一周，想向哪里走一点？" action={<button className="button secondary" onClick={()=>setDialog({type:'weekGoal',week})}>写下第一个小目标</button>}/>}
    </Card><section className="week-little-summary"><span>本周已经留下的脚印</span><div><p><b>{stats.completedCount}</b>件任务完成</p><p><b>{hoursText(stats.actualMinutes)}</b>实际专注</p></div><small>投入来自真实记录，不需要再分配给每一科。</small></section></div><DailySchedule key={week} state={state} week={week} today={today} busy={busy} act={act} onDirty={setDirty}/></div>;
  if (isStudyEdition) return <StudyWeekPlan key={week} week={week} today={today} online={snap.online} navigation={navigation}>
    <details className="week-extras"><summary>周目标、每日总时长与统计</summary>{extras}</details>
  </StudyWeekPlan>;
  return <><div className="week-intro"><div><span className="pill">✧ 给一周，留一个轻轻的方向</span><p>写几件重要的事，再给每天留一点时间。计划就到这里。</p></div>{navigation}</div>
    {extras}<p className="footnote">每天的具体事情放在任务清单。周总结与实际投入可以在学习报告中查看、保存。</p>
  </>;
}
export function WeekGoalForm({goal,week,state,busy,onSave,onCancel}){
  const [value,setValue]=useState({title:'',weekStartDate:week,phaseId:'',completed:false,...goal});
  return <form onSubmit={e=>{e.preventDefault();onSave({title:value.title.trim(),weekStartDate:value.weekStartDate,phaseId:value.phaseId||null,completed:!!value.completed,dailyMinutes:goal?.dailyMinutes||Array(7).fill(0),subjectMinutes:goal?.subjectMinutes||{}});}}><p className="compose-note">✧ 只写方向，不用把一周安排到每一分钟。</p><Field label="这个星期，想推进什么？"><input required maxLength={1000} value={value.title} placeholder="例如：读完两篇论文，准备好一次组会" onChange={e=>setValue({...value,title:e.target.value})}/></Field><details className="more-arrangements"><summary><span>关联与日期</span><small>可选</small><i>⌄</i></summary><div><Field label="所属周"><input type="date" required value={value.weekStartDate} onChange={e=>{if(validDate(e.target.value))setValue({...value,weekStartDate:weekStart(e.target.value)});}}/></Field><Field label="关联阶段"><Select value={value.phaseId||''} onChange={e=>setValue({...value,phaseId:e.target.value})}><option value="">不关联</option>{list(state,'phases').map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field></div></details><FormActions busy={busy} onCancel={onCancel} label="保存小目标"/></form>;
}
