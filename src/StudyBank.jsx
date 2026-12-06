import React,{useEffect,useRef,useState} from 'react';
import {ArrowRight,BookOpen,Check,Files,LibraryBig,NotebookPen,Plus,Sparkles,X} from 'lucide-react';
import {store} from './client-store.js';
import {Card,Field} from './components/UI.jsx';
import {ModelSettings} from './StudyChat.jsx';
import {memoryLink,planLink} from './study-plan-links.js';

const bankUrl=(fields={})=>Object.values(fields).some(Boolean)?planLink('practice',fields):'#practice';
const byRecent=(a,b)=>String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||''));
const markLabels={correct:'做对',wrong:'做错',unmarked:'未标记'};
const originLabels={generated:'北枳出题',reference:'参考题',chat:'学习聊天',legacy:'以往练习'};
const classified=value=>value && value!=='待分类';
const distinct=(rows,key)=>[...new Set(rows.map(row=>row[key]).filter(classified))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
const go=fields=>{location.hash=bankUrl(fields);};

export function BankNav({view='practice'}) {
  const tabs=[['practice','做题',BookOpen],['bank','题库',LibraryBig],['notes','笔记',NotebookPen]];
  return <nav className="bank-tabs" aria-label="练习与资料">{tabs.map(([key,label,Icon])=><a key={key}
    href={bankUrl(key==='practice'?{}:{view:key})} aria-current={view===key?'page':undefined}>
    <Icon size={16} aria-hidden="true"/>{label}</a>)}</nav>;
}

function useBank(online) {
  const [data,setData]=useState(null),[error,setError]=useState(''),[revision,setRevision]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    if(online){
      setError('');
      store.api('study/bank',{signal:controller.signal}).then(value=>{
        if(!controller.signal.aborted)setData(value);
      }).catch(failure=>{if(!controller.signal.aborted)setError(failure.message);});
    }
    return ()=>controller.abort();
  },[online,revision]);
  function receive(result) {
    const field=result.question?'questions':result.note?'notes':null;
    const item=result.question||result.note;
    if(field)setData(previous=>previous&&({...previous,[field]:[item,...previous[field].filter(row=>row.id!==item.id)]}));
  }
  return {data,error,receive,reload:()=>setRevision(v=>v+1)};
}

// Keep the operation identity on failures so a repeated click can reuse its receipt.
function useAction(bank) {
  const [busy,setBusy]=useState(''),[error,setError]=useState('');
  const request=useRef(null),working=useRef(false),live=useRef(true);
  useEffect(()=>{live.current=true;return ()=>{live.current=false;};},[]);
  async function run(name,fields,onDone) {
    if(working.current||!bank.data)return;
    working.current=true;setBusy(name);setError('');
    try {
      const signature=JSON.stringify([name,bank.data.serverEpoch,fields]);
      if(request.current?.signature!==signature)request.current={signature,id:crypto.randomUUID()};
      const result=await store.api('study/bank/'+name,{method:'POST',timeout:120000,
        body:{...fields,requestId:request.current.id,serverEpoch:bank.data.serverEpoch}});
      request.current=null;
      if(live.current){bank.receive(result);if(onDone)await onDone(result);}
    } catch(failure) {
      if(live.current){setError(failure.message);if(failure.status===409)bank.reload();}
    } finally {working.current=false;if(live.current)setBusy('');}
  }
  return {busy,error,run};
}

function Feedback({error}){
  return error?<p role="alert" className="banner warning bank-error">{error}</p>:null;
}
function Classification({rows,type,subject,change}){
  const typeList=React.useId(),subjectList=React.useId();
  return <div className="bank-classification">
    <Field label="题型"><input value={type} maxLength={64} list={typeList} placeholder="例如，实验分析"
      onChange={e=>change('type',e.target.value)}/></Field>
    <datalist id={typeList}>{distinct(rows,'type').map(x=><option key={x} value={x}/>)}</datalist>
    <Field label="科目"><input value={subject} maxLength={64} list={subjectList} placeholder="例如，物理"
      onChange={e=>change('subject',e.target.value)}/></Field>
    <datalist id={subjectList}>{distinct(rows,'subject').map(x=><option key={x} value={x}/>)}</datalist>
  </div>;
}

function NewExercise({bank,scope,goal,task,settings}) {
  const [topic,setTopic]=useState(''),[type,setType]=useState(''),[subject,setSubject]=useState('');
  const action=useAction(bank);
  const available=!!bank.data&&settings.snap.online;
  const rows=bank.data?.questions||[];
  return <section className="card bank-generate"><div className="bank-card-title">
    <div><h2>{task?'练这项任务':'让北枳出题'}</h2>
      <p>{task?task.title:'参考你的题库、错题和笔记。'}</p></div>
    <button type="button" className="button bank-primary" disabled={!available||!!action.busy}
      onClick={()=>action.run('generate',{...scope,topic:topic.trim(),type:type.trim(),subject:subject.trim()},
        ({question})=>go({view:'bank',bankId:question.id}))}>
      <Sparkles size={16} aria-hidden="true"/>{action.busy?'正在出题…':'出一道题'}</button></div>
    <details className="bank-options"><summary>指定练习范围</summary>
      <Field label="想练什么"><input value={topic} maxLength={300} onChange={e=>setTopic(e.target.value)}
        placeholder="例如，匀变速运动的图像题"/></Field>
      <Classification rows={rows} type={type} subject={subject}
        change={(key,value)=>key==='type'?setType(value):setSubject(value)}/>
    </details>
    <Feedback error={action.error}/>
    {action.error && settings.snap.mode==='pc' && <ModelSettings {...settings}/>}
  </section>;
}

function ReferenceForm({bank,scope={},onSaved}) {
  const [prompt,setPrompt]=useState(''),[type,setType]=useState(''),[subject,setSubject]=useState('');
  const action=useAction(bank);
  return <form className="bank-form" onSubmit={e=>{e.preventDefault();void action.run('reference',
    {...scope,prompt:prompt.trim(),type:type.trim(),subject:subject.trim()},
    ({question})=>onSaved?onSaved(question):go({view:'bank',bankId:question.id}));}}>
    <Field label="参考题"><textarea rows={4} maxLength={16000} required placeholder="粘贴一道你想让北枳参考的题" value={prompt} onChange={e=>setPrompt(e.target.value)}/></Field>
    <details className="bank-options"><summary>给参考题分类</summary><Classification rows={bank.data?.questions||[]} type={type} subject={subject}
      change={(key,value)=>key==='type'?setType(value):setSubject(value)}/></details>
    <Feedback error={action.error}/>
    <button type="submit" className="button secondary" disabled={!bank.data||!!action.busy||!prompt.trim()}>{action.busy?'正在保存…':'存入题库'}</button>
  </form>;
}

function SourceLinks({bank,ids=[]}){
  const sources=new Map([...bank.data.questions,...bank.data.notes].map(row=>[row.id,row]));
  return <div className="bank-note-links">{ids.map(id=>{
    const item=sources.get(id);
    if(!item)return null;
    return item.kind==='note'
      ?<a href={bankUrl({view:'notes',noteId:id})} key={id}>回看笔记 · {item.title}</a>
      :<a href={bankUrl({view:'bank',bankId:id})} key={id}>回看题目 · {item.prompt}</a>;
  })}</div>;
}

function QuestionView({bank,q,settings}){
  const action=useAction(bank);
  const [draft,setDraft]=useState({answer:q.answer||'',remark:q.remark||'',type:classified(q.type)?q.type:'',subject:classified(q.subject)?q.subject:''});
  const [ready,setReady]=useState(false),[draftError,setDraftError]=useState('');
  const [base,setBase]=useState(q.version),[saved,setSaved]=useState('');
  const key='bankAnswerDraft:'+bank.data.serverEpoch+':'+q.id;
  const formRows=bank.data.questions;
  const current=useRef(draft);
  useEffect(()=>{
    let live=true;
    store.getLocal(key).then(local=>{
      if(!live)return;
      if(local?.version===q.version){current.current={...current.current,...local.fields};setDraft(current.current);}
      setReady(true);
    }).catch(err=>{if(live){setDraftError(err.message);setReady(true);}});
    return ()=>{live=false;};
  },[key]);
  function edit(field,value){
    const next={...current.current,[field]:value};
    current.current=next;setDraft(next);setSaved('');
    void store.setLocal(key,{version:base,fields:next}).catch(err=>setDraftError(err.message));
  }
  async function update(fields,message){
    setSaved('');
    await action.run('update',{id:q.id,version:base,...fields},async result=>{
      const row=result.question;
      const next={...current.current};
      for(const key of Object.keys(next))if(Object.hasOwn(fields,key))next[key]=row[key]==='待分类'?'':row[key]||'';
      current.current=next;setDraft(next);setBase(row.version);setSaved(message);
      await store.setLocal(key,{version:row.version,fields:next});
    });
  }
  const locked=!!action.busy||!ready||!settings.snap.online||base!==q.version;
  const mark=q.mark||'unmarked';
  const submitted=!!(q.revealedAt||q.answer||mark!=='unmarked');
  const hasDetails=!!(q.solution||q.explanation);
  const selectedNote=q.selectedNoteId&&bank.data.notes.find(note=>note.id===q.selectedNoteId);
  function grade(value){
    const fields={mark:value};
    if(draft.answer!==q.answer && draft.answer.trim())fields.answer=draft.answer.trim();
    void update(fields,'自评已保存');
  }
  function again(){
    const scope=q.planId&&q.taskId&&q.week?{planId:q.planId,taskId:q.taskId,week:q.week}:{};
    void action.run('generate',{...scope,...(classified(q.type)&&{type:q.type}),...(classified(q.subject)&&{subject:q.subject}),
      focusId:q.id,...(['reference','generated'].includes(q.origin)&&{reference:q.prompt})},({question})=>go({view:'bank',bankId:question.id}));
  }
  return <div className="bank-reading">
    <div className="bank-breadcrumb"><a href={bankUrl({view:'bank'})}>‹ 题库</a>
      {q.planId&&q.week&&<a href={planLink('week',{week:q.week,planId:q.planId})}>返回本周计划</a>}</div>
    <Card title={originLabels[q.origin]||'题目'} subtitle={[q.type,q.subject].filter(classified).join(' / ')} className="bank-question-card">
      {q.topic&&<p className="bank-practice-topic"><strong>这次想练</strong>　{q.topic}</p>}
      <p className="bank-prompt">{q.prompt}</p>
      {selectedNote&&<details className="bank-selected-material" open={selectedNote.text.length<=600}>
        <summary>本题材料 · {selectedNote.origin==='summary'?'已选题目总结':'已选笔记'}</summary>
        <strong>{selectedNote.title}</strong>
        <p className="bank-selected-text">{selectedNote.text}</p>
        <a href={bankUrl({view:'notes',noteId:selectedNote.id})}>打开所选笔记</a>
      </details>}
      <div className="bank-response">
        <div className="bank-answer-actions" role="group" aria-label="我的自评">
          {!submitted&&q.origin==='generated'&&<button type="button" className="button" disabled={locked}
            onClick={()=>update({reveal:true},'可以核对参考答案了')}>做完了，看解析</button>}
          <button type="button" className={'button secondary bank-grade'+(mark==='correct'?' selected':'')} aria-pressed={mark==='correct'}
            disabled={locked} onClick={()=>grade('correct')}><Check size={16}/>做对了</button>
          <button type="button" className={'button secondary bank-grade'+(mark==='wrong'?' selected':'')} aria-pressed={mark==='wrong'}
            disabled={locked} onClick={()=>grade('wrong')}><X size={16}/>做错了</button>
          {(mark!=='unmarked'||q.origin==='reference')&&<button type="button" className="text-button" disabled={locked}
            onClick={again}>{action.busy==='generate'?'正在出题…':'再出一道同类题'} <ArrowRight size={14}/></button>}
        </div></div>
      {submitted&&hasDetails&&<details className="bank-solution" open><summary>参考答案与解析</summary>
        {q.solution&&<p>{q.solution}</p>}{q.explanation&&<p>{q.explanation}</p>}</details>}
      <details className="bank-options"><summary>{q.answer?'查看我的作答':'写下作答（可选）'}</summary>
        <Field label="我的作答"><textarea rows={3} maxLength={16000} value={draft.answer} disabled={!ready}
          onChange={e=>edit('answer',e.target.value)}/></Field>
        <button type="button" className="button secondary" disabled={locked||!draft.answer.trim()||q.answer===draft.answer.trim()}
          onClick={()=>update({answer:draft.answer.trim()},'作答已保存')}>{q.answer?'保存作答':'提交作答'}</button>
      </details>
      <details className="bank-options"><summary>{q.remark?'查看备注与分类':'添加备注或分类'}</summary>
        <Field label="我的备注"><textarea rows={2} maxLength={8000} value={draft.remark} disabled={!ready} onChange={e=>edit('remark',e.target.value)}/></Field>
        <Classification rows={formRows} type={draft.type} subject={draft.subject} change={edit}/>
        <button className="button secondary" disabled={locked} onClick={()=>update({remark:draft.remark.trim(),type:draft.type.trim(),subject:draft.subject.trim()},'备注与分类已保存')}>保存备注与分类</button>
      </details>
      {submitted&&!!q.referenceIds?.length&&<details className="bank-options"><summary>这道题参考了什么</summary>
        <SourceLinks bank={bank} ids={q.referenceIds}/></details>}
      <Feedback error={action.error||draftError}/>
      {base!==q.version&&<p role="alert">这道题已有更新。请核对最新记录后再编辑。 <button type="button" className="text-button" onClick={()=>location.reload()}>读取最新记录</button></p>}
      {saved&&<p className="bank-status" role="status">{saved}</p>}
      {q.planId&&q.taskId&&q.week&&submitted&&<div className="practice-nav">
        <a className="text-button" href={bankUrl({week:q.week,planId:q.planId,taskId:q.taskId})}>查看本项练习记录</a>
        <a className="text-button" href={memoryLink({week:q.week,planId:q.planId},{taskId:q.taskId})}>打开任务复盘</a></div>}
    </Card>
  </div>;
}

function SummaryButton({bank,type,subject,wrong}){
  const action=useAction(bank);
  const rows=(bank.data?.questions||[]).filter(q=>(!type||q.type===type)&&(!subject||q.subject===subject)&&(!wrong||q.mark==='wrong')).sort(byRecent);
  return <div className="bank-summary"><button type="button" className="button secondary" disabled={!rows.length||!!action.busy}
    onClick={()=>action.run('summary',{...(type&&{type}),...(subject&&{subject}),...(wrong&&{questionIds:rows.slice(0,12).map(q=>q.id)})},
    ({note})=>go({view:'notes',noteId:note.id}))}><NotebookPen size={15}/>{action.busy?'正在整理…':wrong?(rows.length>12?'总结最近 12 道错题':'总结错题'):'总结题型'}</button>
    <Feedback error={action.error}/></div>;
}

function Library({bank}){
  const [type,setType]=useState(''),[subject,setSubject]=useState(''),[wrong,setWrong]=useState(false);
  const rows=bank.data?.questions||[];
  const typed=rows.filter(q=>!type||q.type===type);
  const visible=typed.filter(q=>(!subject||q.subject===subject)&&(!wrong||q.mark==='wrong'));
  const groups=new Map();
  for(const q of [...visible].sort(byRecent)){
    const type=q.type||'待分类',subject=q.subject||'待分类';
    if(!groups.has(type))groups.set(type,new Map());
    const subs=groups.get(type);
    if(!subs.has(subject))subs.set(subject,[]);
    subs.get(subject).push(q);
  }
  const options=(items,col)=>[...new Set(items.map(item=>item[col]||'待分类'))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
  return <div className="bank-library">
    <Card title="我的题库" className="bank-list-card" action={<SummaryButton bank={bank} type={type} subject={subject} wrong={wrong}/>}>
      {!!rows.length&&<div className="bank-filters"><select aria-label="筛选题型" value={type} onChange={e=>{setType(e.target.value);setSubject('');}}>
        <option value="">全部题型</option>{options(rows,'type').map(value=><option key={value}>{value}</option>)}</select>
        <select aria-label="筛选科目" value={subject} onChange={e=>setSubject(e.target.value)}><option value="">全部科目</option>
        {options(typed,'subject').map(value=><option key={value}>{value}</option>)}</select>
        <label><input type="checkbox" checked={wrong} onChange={e=>setWrong(e.target.checked)}/>只看错题</label></div>}
      {!visible.length&&<p className="muted">{rows.length?'没有符合筛选条件的题。':'出过的题、参考题和学习聊天中问过的题会记在这里。'}</p>}
      {[...groups].map(([type,subjects])=><section className="bank-type-group" key={type}><h3>{type}</h3>
        {[...subjects].map(([subject,qs])=><div className="bank-subject-group" key={subject}><h4>{subject}</h4>
          <ul>{qs.map(q=><li key={q.id}><a href={bankUrl({view:'bank',bankId:q.id})}><span>{q.prompt}</span>
            <small>{originLabels[q.origin]||'练习记录'} · {markLabels[q.mark]||'未标记'}</small></a></li>)}</ul>
        </div>)}</section>)}
    </Card>
    <details className="bank-reference"><summary><Plus size={16}/>加入参考题</summary><ReferenceForm bank={bank}/></details>
  </div>;
}

function NoteForm({bank}) {
  const [url,setUrl]=useState(''),[text,setText]=useState(''),[more,setMore]=useState(false);
  const action=useAction(bank);
  return <form className="bank-form" onSubmit={e=>{e.preventDefault();void action.run('notes',
    {...(url.trim()&&{url:url.trim()}),...(text.trim()&&{text:text.trim()})},({note})=>go({view:'notes',noteId:note.id}));}}>
    <Field label="资料链接"><input type="url" value={url} maxLength={2048} placeholder="粘贴要学习的网页链接" onChange={e=>setUrl(e.target.value)}/></Field>
    <details className="bank-options" open={more} onToggle={e=>setMore(e.currentTarget.open)}>
      <summary>贴自己的学习摘记</summary>
      <Field label="我的学习摘记"><textarea value={text} maxLength={20000} rows={4} onChange={e=>setText(e.target.value)}
        placeholder="也可以直接整理自己的文字。"/></Field>
    </details>
    <button className="button" disabled={!bank.data||!!action.busy||!(url.trim()||text.trim())}>
      <Sparkles size={16}/>{action.busy?'正在整理…':'生成笔记'}</button>
    <Feedback error={action.error}/>
  </form>;
}

function Materials({bank,scope}) {
  const [tab,setTab]=useState('reference');
  return <details className="bank-reference"><summary><Files size={16}/>提供参考材料</summary>
    <div className="bank-material-choices" role="group" aria-label="材料种类">
      <button type="button" aria-pressed={tab==='reference'} onClick={()=>setTab('reference')}>参考题</button>
      <button type="button" aria-pressed={tab==='link'} onClick={()=>setTab('link')}>资料链接或摘记</button></div>
    <div hidden={tab!=='reference'}><ReferenceForm bank={bank} scope={scope}/></div>
    <div hidden={tab!=='link'}><NoteForm bank={bank}/></div>
  </details>;
}

function Notes({bank,noteId}){
  const notes=bank.data?.notes||[];
  const action=useAction(bank);
  if(noteId){
    const note=notes.find(n=>n.id===noteId);
    if(!note)return <p role="alert">这份笔记已不在当前题库。 <a href={bankUrl({view:'notes'})}>返回笔记</a></p>;
    return <div className="bank-reading"><a className="text-button" href={bankUrl({view:'notes'})}>‹ 我的笔记</a>
      <Card title={note.title} className="bank-note-text"><p>{note.text}</p>
        {note.sourceUrl&&/^https?:\/\//i.test(note.sourceUrl)&&<a href={note.sourceUrl} target="_blank" rel="noreferrer">{
          note.sourceKind==='bili-description'?'查看视频来源（仅根据公开简介整理）':note.sourceKind==='bili-article'?'查看 B 站专栏原文':
          note.origin==='text'?'摘记附带的链接':'查看来源原文'} ↗</a>}
        {note.sourceTruncated&&<p className="muted">本笔记根据已读取的部分正文整理。</p>}
        {!!note.referenceIds?.length&&<SourceLinks bank={bank} ids={note.referenceIds}/>}
        <div className="bank-answer-actions"><button type="button" className="button" disabled={!!action.busy}
          onClick={()=>action.run('generate',{focusId:note.id},({question})=>go({view:'bank',bankId:question.id}))}>
          <Sparkles size={16}/>{action.busy?'正在出题…':'用这份笔记出题'}</button></div>
        <Feedback error={action.error}/>
      </Card></div>;
  }
  return <div className="bank-notes">
    <Card title="让北枳整理笔记" className="bank-note-compose"><NoteForm bank={bank}/></Card>
    <Card title="我的笔记" className="bank-list-card">{notes.length?<ul className="bank-note-list">
      {[...notes].sort(byRecent).map(n=><li key={n.id}><a href={bankUrl({view:'notes',noteId:n.id})}>{n.title}<ArrowRight size={16}/></a></li>)}</ul>:
      <p className="muted">整理过的资料和题型总结会保存在这里。</p>}</Card>
  </div>;
}

export default function StudyBank({view='practice',bankId,noteId,scope={},goal,task,settings,children,legacyRecent}){
  const bank=useBank(settings.snap.online);
  const navView=bankId?'bank':noteId?'notes':view;
  let body;
  if(bankId){
    const q=bank.data?.questions.find(row=>row.id===bankId);
    body=q?<QuestionView key={q.id} bank={bank} q={q} settings={settings}/>:bank.data&&<p role="alert">这道题已不在当前题库。 <a href={bankUrl({view:'bank'})}>返回题库</a></p>;
  }else if(view==='bank')body=bank.data&&<Library bank={bank}/>;
  else if(view==='notes')body=bank.data&&<Notes bank={bank} noteId={noteId}/>;
  else {
    const questions=(bank.data?.questions||[]).filter(q=>!task||q.planId===scope.planId&&q.taskId===scope.taskId).sort(byRecent);
    const pending=questions.find(q=>q.origin==='generated'&&!q.revealedAt&&!q.answer&&(!q.mark||q.mark==='unmarked'));
    const useLegacy=legacyRecent&&(!pending||legacyRecent.at>new Date(pending.updatedAt||pending.createdAt).getTime());
    const headline=useLegacy?legacyRecent.title:pending?.prompt;
    const href=useLegacy?bankUrl(legacyRecent.fields):pending?bankUrl({view:'bank',bankId:pending.id}):null;
    body=<><NewExercise bank={bank} scope={scope} goal={goal} task={task} settings={settings}/>
      {href&&<section className="card practice-recent"><div><h2>上次未完成</h2><p>{headline}</p></div>
        <a className="button secondary" href={href}>继续练习</a></section>}
      {task&&questions.length>0&&<details className="practice-plan-links"><summary>本项练习记录 · {questions.length} 道</summary>
        <ul className="bank-note-list">{questions.map(q=><li key={q.id}><a href={bankUrl({view:'bank',bankId:q.id})}>
          <span>{q.prompt}</span><small>{markLabels[q.mark]||'未标记'}</small></a></li>)}</ul></details>}
      {children}
      <Materials bank={bank} scope={scope}/>
    </>;
  }
  return <div className="bank-workspace"><BankNav view={navView}/>
    {(!settings.snap.online||bank.error)&&<p className="banner warning" role="alert">{bank.error||'连接本机学习版后可以打开题库。'}
      {settings.snap.online&&<button type="button" className="text-button" onClick={bank.reload}>重新读取</button>}</p>}
    {bank.data||view==='practice'&&!bankId?body:settings.snap.online&&!bank.error&&<p role="status">正在读取题库…</p>}
  </div>;
}
