import React, {useEffect, useRef, useState} from 'react';
import {addDays} from '../shared/domain.mjs';
import {Field} from './components/UI.jsx';
import {store} from './client-store.js';

const labels={deadline:'临时考试或截止事项',once:'仅这一天改时段',regular:'今后学习时段',pinned:'固定学习约定'};
const blank=(today)=>({id:crypto.randomUUID(),kind:'deadline',text:'',date:today,time:'19:00'});
const hasDate=kind=>kind==='deadline'||kind==='once'||kind==='regular';
const hasTime=kind=>kind==='once'||kind==='regular';

export default function StudyTiming({week,today,epoch,online}) {
  const [items,setItems]=useState([]);
  const [draft,setDraft]=useState(()=>blank(today));
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const [archived,setArchived]=useState(false);
  const operation=useRef(null);

  useEffect(()=>{
    if (!epoch||!online) return;
    const controller=new AbortController();
    const load=()=>store.api('study/memory/timing',{signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted)setItems(value.items);})
      .catch(failure=>{if(!controller.signal.aborted)setError(failure.message);});
    void load();
    const refresh=()=>{if(!document.hidden)void load();};
    document.addEventListener('visibilitychange',refresh);
    const timer=setInterval(refresh,60000);
    return ()=>{controller.abort();operation.current?.abort();clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};
  },[epoch,online]);

  async function save(body,message){
    if(operation.current)return;
    const controller=new AbortController();
    operation.current=controller;
    setBusy(true);setError('');setNotice('');
    try{
      const value=await store.api('study/memory/timing',{method:'POST',signal:controller.signal,body:{serverEpoch:epoch,...body}});
      if(controller.signal.aborted)return;
      setItems(value.items);setDraft(blank(today));setNotice(message);
    }catch(failure){if(!controller.signal.aborted)setError(failure.message);}
    finally{operation.current=null;if(!controller.signal.aborted)setBusy(false);}
  }
  const reminders=items.filter(item=>!item.archived && item.kind==='deadline' && item.date>=week && item.date<=addDays(week,6));
  return <section className="study-timing">
    {reminders.length>0 && <div className="study-stage-result"><h3>本周到期提醒</h3>
      <ul>{reminders.map(item=><li key={item.id}>{item.date}　{item.text}</li>)}</ul></div>}
    <details><summary>管理时段、考试提醒和固定约定</summary>
      {error&&<p role="alert" className="banner warning">{error}</p>}
      {notice&&<p role="status" className="banner success">{notice}</p>}
      <form onSubmit={event=>{event.preventDefault();void save({id:draft.id,kind:draft.kind,text:draft.text.trim(),
        ...(hasDate(draft.kind)&&{date:draft.date}),...(hasTime(draft.kind)&&{time:draft.time})},'学习约定已保存。');}}>
        <fieldset disabled={busy||!online||!epoch}><div className="plan-slot">
          <Field label="适用范围"><select value={draft.kind} onChange={e=>setDraft({...draft,kind:e.target.value})}>
            {Object.entries(labels).map(([kind,label])=><option key={kind} value={kind}>{label}</option>)}</select></Field>
          {hasDate(draft.kind)&&<Field label={draft.kind==='once'?'例外日期':draft.kind==='regular'?'从哪天开始':'截止日期'}><input required type="date" value={draft.date} onChange={e=>setDraft({...draft,date:e.target.value})}/></Field>}
          {hasTime(draft.kind)&&<Field label="记住的开始时间"><input required type="time" value={draft.time} onChange={e=>setDraft({...draft,time:e.target.value})}/></Field>}
        </div><Field label="约定内容"><input required maxLength={180} value={draft.text} onChange={e=>setDraft({...draft,text:e.target.value})}/></Field>
        <button className="button secondary" disabled={!draft.text.trim()}>保存学习约定</button></fieldset>
      </form>
      <ul className="memory-timing-list">{items.filter(item=>!item.archived).map(item=><li key={item.id}>
        <div><strong>{item.text}</strong><small>{[labels[item.kind],item.date,item.time].filter(Boolean).join(' · ')}</small></div>
        <button type="button" className="text-button" disabled={busy||!online} onClick={()=>void save({id:item.id,remove:true},'已取消这条约定。')}>取消约定</button>
      </li>)}</ul>
      {items.some(item=>item.archived)&&<><button type="button" className="text-button" aria-expanded={archived} onClick={()=>setArchived(!archived)}>查看已到期或已替换的约定</button>
        {archived&&<ul>{items.filter(item=>item.archived).map(item=><li key={item.id}>{item.date}　{item.text}</li>)}</ul>}</>}
    </details>
  </section>;
}
