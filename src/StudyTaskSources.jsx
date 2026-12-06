import React, {useState} from 'react';
import {store} from './client-store.js';
import {Card, Field} from './components/UI.jsx';
import {StudySourceLink} from './StudyReviewArchive.jsx';

export function suggestedQuery(goal, difficulty='') {
  const topic = String(goal).replace(/[\r\n]+/g,' ').trim().slice(0,120);
  const focus = String(difficulty).trim().slice(0,90);
  return [topic,focus || '如何用事实解释判断 练习方法'].filter(Boolean).join(' ');
}

export function sourceStatus(result) {
  if (!result) return '';
  if (result.status==='empty') return '没有找到可展示的材料。可以换检索词或继续原创练习。';
  if (result.status==='rate_limited') return '知乎查询已达限额。'+(result.retryAfter?'约 '+result.retryAfter+' 秒后可重试。':'请稍后重试。');
  if (result.reason==='missing_access_secret') return '尚未配置本届知乎赛事 Access Secret。开通并配置后可在此重试。';
  if (result.reason==='auth_failed') return '知乎未接受本次赛事授权，请检查赛事连接后重试。';
  if (result.reason==='network') return '暂时无法连接知乎服务。请检查连接后重试。';
  return '知乎暂时未能返回可用材料。可以换词、使用合成回放或继续原创练习。';
}

export function bindPlan(plan,taskId,context,fields={},signal) {
  return store.api('study/plans/bind',{method:'POST',signal,body:{
    planId:plan.planId,taskId,chatId:context.chatId,questionId:context.questionId,serverEpoch:context.serverEpoch,...fields,
  }});
}

export default function StudyTaskSources({plan,taskId,context,selected,locked,onSelect,priorSources=[]}) {
  const [query,setQuery]=useState(()=>suggestedQuery(plan.goal,'对比观察 如何用不变条件检验另一种解释'));
  const [result,setResult]=useState(null);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState('');
  const [selectedItem,setSelectedItem]=useState(null);
  async function search(simulate=false) {
    setPending(true);setError('');setResult(null);
    try {
      const value=await store.api('study/sources/search',{method:'POST',body:{
        chatId:context.chatId,questionId:context.questionId,serverEpoch:context.serverEpoch,
        query:query.trim(),limit:5,...(simulate && {mode:'simulation'}),
      }});
      setResult(value);
    } catch(failure){setError(failure.message);}
    finally {setPending(false);}
  }
  async function choose(item) {
    setPending(true);setError('');
    try {
      const refs=item?[{searchId:result.searchId,sourceId:item.sourceId,version:item.version}]:[];
      await bindPlan(plan,taskId,context,{sourceRefs:refs});
      await onSelect(refs);
      setSelectedItem(item);
    } catch(failure){setError(failure.message);}
    finally {setPending(false);}
  }
  const chosen=selected?.length && (selectedItem || priorSources.find(item=>item.sourceId===selected[0].sourceId));
  return <Card title="给这项练习找材料" subtitle="北枳依据本次目标和题目的困难拟了检索词。只将你核对后的检索词发给知乎。">
    <form className="study-source-search" onSubmit={event=>{event.preventDefault();void search();}}>
      <Field label="公开检索词"><input value={query} maxLength={400} onChange={event=>setQuery(event.target.value)}/></Field>
      <button className="button" disabled={pending||locked||!query.trim()}>搜索知乎</button>
      <button type="button" className="button secondary" disabled={pending||locked||!query.trim()} onClick={()=>search(true)}>使用合成回放</button>
    </form>
    {pending && <p role="status">正在读取材料…</p>}
    {error && <p className="banner warning" role="alert">{error}</p>}
    {result && result.status!=='ok' && <p className="banner warning" role="status">{sourceStatus(result)}</p>}
    {result?.status==='ok' && <ul className="study-source-list">{result.items.map(item=><li className="study-source" key={item.sourceId}>
      <strong>{item.title}</strong><p>{item.author || '作者未提供'} · {item.simulated?'合成回放':'知乎站内搜索'}</p>
      {item.permissions?.display && item.excerpt && <p>{item.excerpt}</p>}
      <StudySourceLink source={item}/>
      {item.selectable && <button className="button secondary" disabled={locked||pending} type="button" onClick={()=>choose(item)}>用于下一道练习</button>}
    </li>)}</ul>}
    {selected?.length>0 && <div className="study-stage-result"><h3>下一道练习怎样使用这份材料</h3>
      <p>{chosen?.title || '本题已选择的材料'}{chosen?.author && ' · '+chosen.author}{chosen?.simulated && ' · 合成回放'}</p>
      <p>这题要比较两种解释。请先独立写出你的判断和理由，再对照选材，补写一条可以检验另一种解释的条件。</p>
      {chosen && <StudySourceLink source={chosen}/>}
      <button type="button" className="text-button" disabled={locked||pending} onClick={()=>choose(null)}>取消选材</button>
    </div>}
  </Card>;
}
