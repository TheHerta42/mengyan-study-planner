import React, {useEffect, useRef, useState} from 'react';
import {list, validDate, weekStart} from '../shared/domain.mjs';
import {store} from './client-store.js';
import {Card, Field} from './components/UI.jsx';
import {StudyProposals} from './StudyProposals.jsx';
import {memoryIntent} from './StudyMemory.jsx';
import {isStudyEdition} from './edition.js';
import StudyQuestion from './StudyQuestion.jsx';
import {memoryLink,planLink} from './study-plan-links.js';
import {chatLinkNote} from './study-chat-link.js';
import './study-chat.css';

const defaultDraft = {text:'', intent:'reading', date:'', materialMessageId:''};
const modeLabels = {reading:'阅读解题', plan:'查询某日计划', 'plan-proposal':'提出计划修改', casual:'闲聊'};
const activeChatKey = 'activeChatId';
const turnEndpoint = ({turnId, serverEpoch}) => 'ai/turns/' + encodeURIComponent(turnId) + '?epoch=' + encodeURIComponent(serverEpoch);

function messagesForChat(state, chatId) {
  return list(state, 'messages').filter(message => message.chatId === chatId)
    .sort((a,b) => a.createdAt.localeCompare(b.createdAt));
}

function downloadChat(messages, today) {
  const name = {user:'我', assistant:'小梦', tool:'工具结果', system:'系统'};
  const content = messages.map(message => name[message.role] + '：' + message.content).join('\n\n');
  const url = URL.createObjectURL(new Blob([content], {type:'text/plain;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = '梦研学习聊天-' + today + '.txt';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ModelSettings({busy, act, notice, snap}) {
  const [visible, setVisible] = useState(false);
  const [config, setConfig] = useState({baseURL:'', model:'', apiKey:'', hasKey:false});
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  useEffect(() => {
    if (!visible) return;
    if (!snap.online) {setLoading(false); return;}
    const controller = new AbortController();
    const {signal} = controller;
    setLoading(true);
    setLoadError('');
    store.api('ai/config', {signal}).then(value => {
      if (!signal.aborted) setConfig({...value, apiKey:''});
    }).catch(error => {
      if (!signal.aborted) setLoadError(error.message);
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [visible, snap.online]);

  const toggle = () => {
    if (!visible) setLoading(snap.online);
    setVisible(!visible);
  };
  const save = event => {
    event.preventDefault();
    if (loading) return;
    void act(async () => {
      const {baseURL, model, apiKey} = config;
      const result = await store.api('ai/config', {method:'PUT', body:{baseURL, model, ...(apiKey ? {apiKey} : {})}});
      setConfig({...result, apiKey:''});
    }, '助手连接设置已保存');
  };
  return <div className="study-model-settings">
    <button type="button" className="button secondary" onClick={toggle} aria-expanded={visible}>助手连接设置</button>
    {visible && <Card title="连接你的模型服务"><form onSubmit={save} aria-busy={loading}>
      {loadError && <p className="banner warning" role="alert">{loadError}</p>}
      <div className="form-grid">
        <Field label="服务地址"><input required disabled={loading} type="url" placeholder="https://example.com/v1" value={config.baseURL}
          onChange={event => setConfig({...config, baseURL:event.target.value})}/></Field>
        <Field label="模型名称"><input required disabled={loading} value={config.model}
          onChange={event => setConfig({...config, model:event.target.value})}/></Field>
      </div>
      <Field label="API 密钥" hint={config.hasKey ? '留空保留已保存的密钥' : undefined}>
        <input type="password" disabled={loading} autoComplete="new-password" value={config.apiKey}
          onChange={event => setConfig({...config, apiKey:event.target.value})}/>
      </Field>
      <div className="card-links">
        <button className="button" disabled={loading || busy || !snap.online}>保存设置</button>
        <button type="button" className="button secondary" disabled={loading || busy || !snap.online} onClick={() => act(async () => {
          const result = await store.api('ai/test', {method:'POST', body:{}});
          notice(result.message);
        })}>测试已保存连接</button>
      </div>
    </form></Card>}
  </div>;
}

function retryDelay(signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const onAbort = () => {clearTimeout(timer); reject(signal.reason);};
    const timer = setTimeout(() => {signal.removeEventListener('abort', onAbort); resolve();}, 650);
    signal.addEventListener('abort', onAbort, {once:true});
  });
}

function StudyConversation({chatId, messages, today, snap, compact, onNavigate}) {
  const [draft, setDraft] = useState(defaultDraft);
  const [pending, setPending] = useState(null);
  const [ready, setReady] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const controllerRef = useRef(null);
  const recoveredTurn = useRef(null);
  const [memoryReply,setMemoryReply]=useState(null);
  const [noteReply,setNoteReply]=useState(null);
  const [linkBusy,setLinkBusy]=useState(false);
  const bottom = useRef(null);
  const draftKey = 'chatDraft:' + chatId;
  const pendingKey = 'studyTurn:' + chatId;

  const run = async (work, submit) => {
    if (controllerRef.current) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    const {signal} = controller;
    setSending(true);
    setError('');
    try {
      const check = () => store.api(turnEndpoint(work.request), {signal});
      let turn;
      try {turn = await check();}
      catch (error) {if (error.status !== 404) throw error;}
      if (submit && (!turn || turn.retryable)) {
        await store.persistStudyTurn(work);
        signal.throwIfAborted();
        turn = await store.api('ai/chat', {method:'POST', body:work.request, signal, timeout:110_000});
      }
      while (turn?.status === 'processing' && !turn.retryable) {
        await retryDelay(signal);
        turn = await check();
      }
      if (turn?.status !== 'completed') {
        setError('本轮仍可重试。');
        return;
      }
      await store.completeStudyTurn(work, turn.messageRecord);
      setPending(null);
      const currentDraft = await store.getLocal(draftKey);
      setDraft({...defaultDraft, ...(typeof currentDraft === 'string' ? {text:currentDraft} : currentDraft)});
    } catch (failure) {
      if (controllerRef.current === controller) setError(signal.aborted ? '已停止等待，可以继续本轮。' : failure.message);
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setSending(false);
      }
    }
  };

  useEffect(() => {
    let current = true;
    Promise.all([store.getLocal(draftKey), store.getLocal(pendingKey)]).then(([savedDraft, work]) => {
      if (!current) return;
      setDraft({...defaultDraft, ...(typeof savedDraft === 'string' ? {text:savedDraft} : savedDraft)});
      setPending(work || null);
      setReady(true);
    }).catch(failure => {if (current) setError(failure.message);});
    return () => {
      current = false;
      const own = controllerRef.current;
      controllerRef.current = null;
      own?.abort();
    };
  }, [chatId]);

  useEffect(() => {
    if (!ready || !snap.online || !pending || recoveredTurn.current === pending.request.turnId) return;
    recoveredTurn.current = pending.request.turnId;
    void run(pending, false);
  }, [ready, snap.online, pending]);

  useEffect(() => {
    bottom.current?.scrollIntoView({block:'nearest'});
  }, [chatId, messages.length, sending]);

  const updateDraft = patch => {
    const next = {...draft, ...patch};
    setDraft(next);
    void store.setLocal(draftKey, next).catch(failure => setError(failure.message));
  };

  const date = draft.date || today;
  const plan = draft.intent === 'plan' || draft.intent === 'plan-proposal';
  const selected = messages.filter(message => ['user','assistant'].includes(message.role) &&
    message.status !== 'draft' && !message.toolCalls?.length && message.content?.trim());
  const latestAssistant = messages.findLast(message => message.role === 'assistant')?.id;

  const send = async event => {
    event?.preventDefault();
    if (!ready || !snap.online || sending || pending || !draft.text.trim() || (plan && !validDate(date))) return;
    setSending(true);
    setError('');
    try {
      const material=isStudyEdition && !plan && !draft.materialMessageId && chatLinkNote(draft.text);
      if(material) {
        const controller=new AbortController();
        controllerRef.current=controller;
        setLinkBusy(true);
        setNoteReply(null);
        setMemoryReply(null);
        try {
          const {serverEpoch}=await store.api('health',{signal:controller.signal});
          const retry=draft.noteRequest?.input===draft.text && draft.noteRequest.epoch===serverEpoch;
          const requestId=retry?draft.noteRequest.id:crypto.randomUUID();
          const next={...draft,noteRequest:{input:draft.text,id:requestId,epoch:serverEpoch}};
          await store.setLocal(draftKey,next);
          setDraft(next);
          const {note}=await store.api('study/bank/notes',{method:'POST',body:{serverEpoch,requestId,...material},
            signal:controller.signal,timeout:110_000});
          await store.setLocal(draftKey,{...defaultDraft,intent:draft.intent});
          setDraft({...defaultDraft,intent:draft.intent});
          setNoteReply({id:note.id,title:note.title,text:note.text,sourceKind:note.sourceKind});
        } catch(failure) {
          if(!controller.signal.aborted) {
            const supplement=['STUDY_LINK_UNAVAILABLE','STUDY_LINK_NETWORK'].includes(failure.code);
            setError(failure.message+(supplement?'　可在链接下一行写「我的笔记：」并附上自己的文字。':''));
          }
        } finally {
          if(controllerRef.current===controller)controllerRef.current=null;
          setLinkBusy(false); setSending(false);
        }
        return;
      }
      setNoteReply(null);
      const remembered=isStudyEdition && !plan && !draft.materialMessageId && memoryIntent(draft.text);
      if(remembered){
        const text=draft.text.trim();
        const lookupWeek=weekStart(today);
        const selector=remembered==='greet'?[]:(await store.api('study/plans/choices')).plans;
        setMemoryReply({text,intent:remembered,plans:selector,week:lookupWeek});
        updateDraft({text:''});
        setSending(false);
        return;
      }
      setMemoryReply(null);
      const scope = plan ? {date} : draft.intent === 'reading' && draft.materialMessageId ?
        {materialMessageIds:[draft.materialMessageId]} : {};
      const work = await store.freezeStudyTurn(chatId, {content:draft.text.trim(), intent:draft.intent, scope});
      recoveredTurn.current = work.request.turnId;
      setPending(work);
      await run(work, true);
    } catch (failure) {
      setError(failure.message);
      setSending(false);
    }
  };

  const dismiss = async () => {
    try {
      await store.completeStudyTurn(pending);
      setPending(null);
      const currentDraft = await store.getLocal(draftKey);
      setDraft({...defaultDraft, ...(typeof currentDraft === 'string' ? {text:currentDraft} : currentDraft)});
      setError('');
    } catch (failure) {setError(failure.message);}
  };

  return <section className={'chat-panel study-chat-panel' + (compact ? ' compact-chat' : '')}>
    <div className="chat-messages" aria-live="polite">
      {!messages.length && <div className="chat-welcome"><p>{isStudyEdition?'可以直接问题，也可以贴一个公开链接，让北枳整理学习笔记。':'写下阅读题，或选择一个日期查询学习计划。'}</p></div>}
      {messages.filter(message => message.role === 'user' || message.role === 'assistant').map(message =>
        <article className={'chat-message ' + message.role} key={message.id} data-message-id={message.id}>
          <span className="message-avatar" aria-hidden="true">{message.role === 'user' ? '我' : '✿'}</span>
          <div><span className="message-name">{message.role === 'user' ? '我' : '小梦'}
            <small>{new Date(message.createdAt).toLocaleTimeString('zh-CN', {hour:'2-digit', minute:'2-digit'})}</small>
          </span>{message.content && <p>{message.content}</p>}</div>
        </article>
      )}
      {memoryReply&&<div className="study-stage-result" role="status">
        <p><strong>我</strong>　{memoryReply.text}</p>
        {memoryReply.intent==='greet'?<p><strong>北枳</strong>　你好，今天想学点什么？</p>:<>
          <p><strong>北枳</strong>　{memoryReply.plans.length?'选择要回顾的学习目标。':'这个体验档还没有可回顾的目标，可以从周计划开始。'}</p>
          <div className="card-links">{memoryReply.plans.map(p=><a className="button secondary" key={p.planId}
            href={memoryLink(p,{memoryIntent:memoryReply.intent})}>{p.goal} · {p.week} 起</a>)}
            {!memoryReply.plans.length&&<a href={planLink('week',{week:memoryReply.week})}>打开周计划</a>}</div>
        </>}
      </div>}
      {noteReply&&<div className="study-stage-result" role="status"><h3>{noteReply.title}</h3>
        {noteReply.sourceKind==='bili-description'&&<p className="muted">根据 B 站视频的公开简介整理</p>}
        {noteReply.sourceKind==='bili-article'&&<p className="muted">根据 B 站公开文章正文整理</p>}
        <p className="study-reading-text">{noteReply.text}</p>
        <a href={planLink('practice',{view:'notes',noteId:noteReply.id})} onClick={onNavigate}>查看保存的笔记和出处</a></div>}
      <StudyProposals chatId={chatId} enabled={snap.online} refreshKey={latestAssistant}/>
      {sending && <p className="muted typing" role="status">{linkBusy?'北枳正在整理笔记…':'正在等待小梦回复…'}</p>}
      {error && <p className="banner warning" role="alert">{error}</p>}
      <div ref={bottom}/>
    </div>
    <form className="chat-composer" onSubmit={send}>
      <div className="study-chat-scope">
        <Field label="问题类型"><select aria-label="问题类型" value={draft.intent} disabled={!!pending || !ready} onChange={event => updateDraft({intent:event.target.value})}>
          {Object.entries(modeLabels).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
        </select></Field>
        {plan && <Field label="计划日期"><input aria-label="计划日期" type="date" value={date} required disabled={!!pending || !ready}
          onInput={event => updateDraft({date:event.currentTarget.value})}
          onChange={event => updateDraft({date:event.currentTarget.value})}/></Field>}
        {draft.intent === 'reading' && selected.length > 0 &&
          <Field label="引用本会话消息（可选）"><select value={draft.materialMessageId} disabled={!!pending || !ready}
            onChange={event => updateDraft({materialMessageId:event.target.value})}>
            <option value="">仅使用当前题目</option>
            {selected.map(message => <option key={message.id} value={message.id}>{(message.role === 'user' ? '我：' : '小梦：') + message.content.slice(0, 100)}</option>)}
          </select></Field>}
      </div>
      {isStudyEdition && !plan && <small className="muted">学习问题会记入<a href={planLink('practice',{view:'bank'})} onClick={onNavigate}>本档题库</a>。模型答过的自写题可用于以后出题和总结。</small>}
      <textarea aria-label="学习聊天消息" value={pending?.content ?? draft.text} maxLength={20000} rows={3}
        onChange={event => updateDraft({text:event.target.value,noteRequest:undefined})} readOnly={!!pending || !ready || linkBusy}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && !pending && !sending) {
            event.preventDefault();
            void send();
          }
        }}/>
      <div>
        <span>{snap.online ? 'Enter 发送 · Shift + Enter 换行' : '连接本机后可继续发送，草稿仍在。'}</span>
        {sending ? <button type="button" className="button secondary" onClick={() => controllerRef.current?.abort()}>停止等待</button> :
          pending ? <div className="card-links">
            <button type="button" className="button secondary" onClick={dismiss}>放下本轮</button>
            <button type="button" className="button" disabled={!snap.online} onClick={() => run(pending, true)}>继续本轮</button>
          </div> : <button className="button" disabled={!ready || !snap.online || !draft.text.trim() || (plan && !validDate(date))}>发送</button>}
      </div>
    </form>
  </section>;
}

export default function StudyChat({state, snap, today, act, notice, busy, compact = false, onExpand, closeDialog}) {
  const [chatId, setChatId] = useState('main');
  const [questionWorkspace, setQuestionWorkspace] = useState(false);
  useEffect(() => {
    let current = true;
    store.getLocal(activeChatKey).then(value => {if (current && value) setChatId(value);})
      .catch(error => {if (current) notice(error.message, true);});
    return () => {current = false;};
  }, [notice]);

  const selectChat = id => {
    setChatId(id);
    void store.setLocal(activeChatKey, id).catch(error => notice(error.message, true));
  };

  useEffect(() => {
    if (isStudyEdition) return;
    let current = true;
    const key = `openStudyQuestion:${chatId}`;
    store.getLocal(key).then(value => {if (current) setQuestionWorkspace(value === true);})
      .catch(error => {if (current) notice(error.message,true);});
    return () => {current = false;};
  },[chatId]);

  const toggleQuestionWorkspace = () => {
    const open = !questionWorkspace;
    setQuestionWorkspace(open);
    void store.setLocal(`openStudyQuestion:${chatId}`,open).catch(error => notice(error.message,true));
  };

  const messages = messagesForChat(state, chatId);
  return <>
    <div className="toolbar">
      <label>会话 <select aria-label="选择学习会话" value={chatId} onChange={event => selectChat(event.target.value)}>
        <option value="main">和小梦的对话</option>
        {list(state,'chats').filter(chat => chat.id !== 'main').map(chat => <option key={chat.id} value={chat.id}>{chat.title || '新的对话'}</option>)}
      </select></label>
      {isStudyEdition ? <a className="button secondary" data-testid="study-question-open"
        href={planLink('practice',{chatId})} onClick={()=>{if(compact)closeDialog?.();}}>去练习</a> :
        <button className="button secondary" type="button" data-testid="study-question-open" aria-expanded={questionWorkspace}
          onClick={toggleQuestionWorkspace}>{questionWorkspace?'返回学习聊天':'按题学习'}</button>}
      <button className="button secondary" disabled={busy || !snap.online} onClick={() => act(async () => {
        const id = crypto.randomUUID();
        await store.command('chats', 'create', {title:today + ' 的新对话'}, id);
        selectChat(id);
      })}>新对话</button>
      <button className="button secondary" onClick={() => downloadChat(messages, today)}>导出对话</button>
      {onExpand && <button className="text-button" onClick={onExpand}>展开到完整页面 ↗</button>}
    </div>
    {snap.mode === 'pc' && <ModelSettings busy={busy} act={act} notice={notice} snap={snap}/>}
    {questionWorkspace ? <StudyQuestion key={chatId} chatId={chatId} today={today} snap={snap}/> :
      <StudyConversation key={chatId} chatId={chatId} messages={messages} today={today} snap={snap} compact={compact} onNavigate={compact?closeDialog:undefined}/>}
  </>;
}
