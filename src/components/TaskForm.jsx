import React,{useEffect,useRef,useState} from 'react';
import {categoryCatalog,list} from '../../shared/domain.mjs';
import {store} from '../client-store.js';
import Select from './Select.jsx';
import {createCategory} from './Categories.jsx';
import {Field,FormActions} from './UI.jsx';
export default function TaskForm({task,date,state,busy,onSave,onCancel}){
  const [value,setValue]=useState({title:'',subject:'',scheduledDate:date,dueDate:'',priority:'medium',description:'',tags:[],phaseId:'',weekGoalId:'',subtasks:[],completed:false,...task});
  const [subTitle,setSubTitle]=useState(''),[tagsText,setTagsText]=useState((task?.tags||[]).join('，'));const touched=useRef(false),categories=categoryCatalog(state),change=(key,val)=>setValue(v=>({...v,[key]:val}));
  useEffect(()=>{if(task)return;let alive=true;store.getLocal('lastTaskCategory').then(name=>{if(alive&&!touched.current&&categoryCatalog(store.getSnapshot().state).some(c=>c.name===name))change('subject',name);}).catch(()=>{});return()=>{alive=false;};},[]);
  const chooseCategory=name=>{touched.current=true;change('subject',name);store.setLocal('lastTaskCategory',name).catch(()=>{});};
  return <form className="task-compose" onSubmit={e=>{e.preventDefault();const {title,subject,scheduledDate,dueDate,priority,description,phaseId,weekGoalId,subtasks,completed}=value;onSave({title:title.trim(),subject:subject.trim(),scheduledDate,dueDate:dueDate||null,priority,description,tags:tagsText.split(/[,，]/).map(s=>s.trim()).filter(Boolean),phaseId:phaseId||null,weekGoalId:weekGoalId||null,subtasks,completed,...(!task?{sortOrder:Date.now()}:{})});}}>
    <p className="compose-note">✦ 先写下一件想做的事，就足够了。</p>
    <Field label="想完成什么"><input autoFocus required maxLength={1000} value={value.title} placeholder="读一篇文献、准备组会，或练习一项新技能…" onChange={e=>change('title',e.target.value)}/></Field>
    <div className="task-basics"><Field label="任务分类" hint="也可以在列表里搜索并直接新建分类。"><Select value={value.subject} searchable onCreate={createCategory} onChange={e=>chooseCategory(e.target.value)}><option value="">暂不分类</option>{categories.map(c=><option key={c.id} value={c.name} data-color={c.color}>{c.name}</option>)}{value.subject&&!categories.some(c=>c.name===value.subject)&&<option value={value.subject}>{value.subject}（已停用）</option>}</Select></Field>
    <Field label="安排日期"><input required type="date" value={value.scheduledDate||''} onInput={e=>change('scheduledDate',e.target.value)} onChange={e=>change('scheduledDate',e.target.value)}/></Field></div>
    <details className="more-arrangements" open={task?true:undefined}><summary><span>更多安排</span><small>优先级、备注与小步骤</small><i>⌄</i></summary><div>
      <div className="form-grid"><Field label="优先级"><Select value={value.priority} onChange={e=>change('priority',e.target.value)}><option value="high">✦ 重要</option><option value="medium">普通</option><option value="low">从容</option></Select></Field><Field label="截止日期（可选）"><input type="date" value={value.dueDate||''} onInput={e=>change('dueDate',e.target.value)} onChange={e=>change('dueDate',e.target.value)}/></Field><Field label="关联阶段"><Select value={value.phaseId||''} onChange={e=>change('phaseId',e.target.value)}><option value="">不关联</option>{list(state,'phases').map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field></div>
      <Field label="关联周目标"><Select value={value.weekGoalId||''} onChange={e=>change('weekGoalId',e.target.value)}><option value="">不关联</option>{list(state,'weekGoals').map(g=><option key={g.id} value={g.id}>{g.weekStartDate} · {g.title}</option>)}</Select></Field>
      <Field label="补充说明"><textarea rows={3} value={value.description||''} onChange={e=>change('description',e.target.value)}/></Field><Field label="标签（用逗号分隔）"><input value={tagsText} onChange={e=>setTagsText(e.target.value)}/></Field>
      <div className="field"><span>拆成更小的步骤</span>{value.subtasks.map((s,index)=><div className="subtask-edit" key={s.id}><input aria-label={'步骤 '+(index+1)} required value={s.title} onChange={e=>change('subtasks',value.subtasks.map(x=>x.id===s.id?{...x,title:e.target.value}:x))}/><button type="button" className="icon-button danger" aria-label={'移除步骤 '+(index+1)} onClick={()=>change('subtasks',value.subtasks.filter(x=>x.id!==s.id))}>×</button></div>)}<div className="inline-controls"><input aria-label="新的步骤" placeholder="例如：先找到参考资料" value={subTitle} onChange={e=>setSubTitle(e.target.value)}/><button type="button" className="button secondary" onClick={()=>{if(subTitle.trim()){change('subtasks',[...value.subtasks,{id:crypto.randomUUID(),title:subTitle.trim(),completed:false}]);setSubTitle('');}}}>添加步骤</button></div></div>
    </div></details><FormActions busy={busy} onCancel={onCancel} label={task?'保存修改':'收进任务清单'}/>
  </form>;
}
export function ManualSessionForm({today,state,busy,onSave,onCancel}){
  const [v,setV]=useState({localDate:today,minutes:25,subject:'',taskId:'',note:''});
  return <form onSubmit={e=>{e.preventDefault();onSave({localDate:v.localDate,seconds:Math.round(Number(v.minutes)*60),subject:v.subject,taskId:v.taskId||null,source:'manual',note:v.note,segments:[]});}}><div className="form-grid short-fields"><Field label="学习日期"><input required type="date" value={v.localDate} onInput={e=>setV({...v,localDate:e.target.value})} onChange={e=>setV({...v,localDate:e.target.value})}/></Field><Field label="实际学习分钟"><input required type="number" min="1" max="1440" value={v.minutes} onChange={e=>setV({...v,minutes:e.target.value})}/></Field></div><Field label="记录分类"><Select value={v.subject} searchable onCreate={createCategory} onChange={e=>setV({...v,subject:e.target.value})}><option value="">暂不分类</option>{categoryCatalog(state).map(c=><option key={c.id} value={c.name} data-color={c.color}>{c.name}</option>)}</Select></Field><Field label="关联任务"><Select value={v.taskId} onChange={e=>{const task=list(state,'tasks').find(t=>t.id===e.target.value);setV({...v,taskId:e.target.value,subject:task?.subject||v.subject});}}><option value="">不关联</option>{list(state,'tasks').map(t=><option key={t.id} value={t.id}>{t.title}</option>)}</Select></Field><Field label="补记说明"><textarea value={v.note} onChange={e=>setV({...v,note:e.target.value})}/></Field><FormActions busy={busy} onCancel={onCancel}/></form>;
}

export function SessionNoteForm({session,busy,onSave,onCancel,afterFinish=false}){
  const system='用户核对离开期间实际时长后保存';
  const [note,setNote]=useState(session.note===system?'':session.note||'');
  return <form onSubmit={e=>{e.preventDefault();onSave({note});}}>
    <p className="muted">{afterFinish?'时长已保存，可以先不写。':'只修改这段学习的备注，原时长和日期保持。'}</p>
    <Field label="这段具体做了什么" hint="几个字也可以；没有记录的部分，北枳会保留未知。"><textarea data-testid="session-note-input" rows={4} maxLength={20000} value={note} onChange={e=>setNote(e.target.value)} placeholder="例如：重做了两道极限题，复述条件后发现漏了一个假设…"/></Field>
    <div className="form-actions"><button type="button" className="button secondary" disabled={busy} onClick={onCancel}>{afterFinish?'先不写':'取消'}</button><button data-testid="session-note-save" className="button" disabled={busy}>{busy?'正在保存…':'保存备注'}</button></div>
  </form>;
}
