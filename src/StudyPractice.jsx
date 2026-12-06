import React,{useEffect,useState} from 'react';
import {addDays,list,validDate,weekStart} from '../shared/domain.mjs';
import {store} from './client-store.js';
import {ModelSettings} from './StudyChat.jsx';
import StudyMemory,{memoryDraftKey} from './StudyMemory.jsx';
import StudyQuestion from './StudyQuestion.jsx';
import StudyOriginalCase from './StudyOriginalCase.jsx';
import StudyBank from './StudyBank.jsx';
import {currentPlanLink,memoryLink,planLink,questionLink} from './study-plan-links.js';
import './study-practice.css';

function chatForTask(task){
  return task.practiceMode==='independent-first' && task.practiceRound
    ? 'plan-round:'+task.practiceRound : 'plan:'+task.taskId;
}

function hrefFor(fields, changes={}){
  return planLink('practice',{...fields,...changes});
}

async function recentPractice(plans,state,epoch,signal){
  // An existing RC3 profile has workspaces but no history of visits to the new page.
  const contexts=new Map(Object.entries((await store.getLocal('practiceSessions:'+epoch))||{}));
  for(const id of ['main',...list(state,'chats').map(chat=>chat.id)])contexts.set(id,{chatId:id});
  for(const plan of plans)for(const task of plan.tasks){
    contexts.set(chatForTask(task),{week:plan.week,planId:plan.planId,taskId:task.taskId});
  }
  const history=[];
  for(const [chatId,fields] of contexts){
    signal.throwIfAborted();
    const [workspace,original,memory]=await Promise.all([
      store.studyWorkspace(chatId),store.getLocal('studyOriginalCase:'+chatId),
      fields.taskId?store.getLocal(memoryDraftKey(epoch,fields.planId,fields.taskId)):null,
    ]);
    if(memory && (memory.answer?.trim()||memory.material?.trim())){
      history.push({chatId,fields:{...fields,memoryIntent:'record'},at:memory.editedAt||0,title:memory.topic||'继续补充作答'});
    }
    if(original && !original.savedReviewId && (original.first?.option||original.first?.reason||original.firstFrozen)){
      history.push({chatId,fields:{...fields,case:'original'},at:original.editedAt||Date.parse(original.day)||0,title:original.material?.title||'原创案例'});
    }
    for(const draft of Object.values(workspace.drafts)){
      if(draft.savedReviewId || !(draft.editedAt||draft.question||(!fields.taskId&&draft.questionText?.trim())))continue;
      history.push({chatId,fields:{...fields,questionId:draft.id},at:draft.editedAt||Date.parse(draft.day)||0,title:draft.questionText||'自选练习'});
    }
  }
  history.sort((a,b)=>b.at-a.at);
  const weeks=new Map(plans.length?[[plans[0].week,plans]]:[]);
  for(const item of history){
    if(!item.fields.planId)return item;
    const {week,planId,taskId}=item.fields;
    if(!weeks.has(week)){
      const {plans:others}=await store.api('study/plans?week='+encodeURIComponent(week),{signal});
      weeks.set(week,others);
    }
    const task=weeks.get(week).find(p=>p.planId===planId)?.tasks.find(t=>t.taskId===taskId);
    if(task && (item.fields.memoryIntent||chatForTask(task)===item.chatId))return item;
  }
  return null;
}

function PracticeHome(props){
  const {state,snap,today}=props;
  const start=weekStart(today);
  const planningWeek=today>addDays(start,4)?addDays(start,7):start;
  const [week,setWeek]=useState(planningWeek);
  const [plans,setPlans]=useState([]);
  const [recent,setRecent]=useState(null);
  const [chatId,setChatId]=useState('main');
  const [error,setError]=useState('');
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    async function load(){
      setError('');
      const active=await store.getLocal('activeChatId');
      signal.throwIfAborted();
      if(active && list(state,'chats').some(chat=>chat.id===active))setChatId(active);
      if(!snap.online)return;
      const [health,current]=await Promise.all([store.api('health',{signal}),store.api('study/plans?week='+start,{signal})]);
      const next=planningWeek!==start&&!current.plans.some(p=>p.tasks.length);
      const loaded=next?await store.api('study/plans?week='+planningWeek,{signal}):current;
      signal.throwIfAborted();
      setWeek(next?planningWeek:start);
      setPlans(loaded.plans);
      const found=await recentPractice(loaded.plans,state,health.serverEpoch,signal);
      signal.throwIfAborted();
      setRecent(found);
    }
    void load().catch(failure=>{if(!signal.aborted)setError(failure.message);});
    return ()=>controller.abort();
  },[start,planningWeek,snap.online,attempt]);
  const free={chatId};
  const tasks=plans.flatMap(plan=>plan.tasks.map(task=>({plan,task})));
  return <section className="practice-home"><StudyBank settings={props} legacyRecent={recent}>
    {error&&<p className="banner warning" role="alert">{error}　<button type="button" className="text-button" onClick={()=>setAttempt(n=>n+1)}>重新读取</button></p>}
    {!!tasks.length&&<details className="practice-plan-links"><summary>{week===start?'本周练习':'下周练习'} · {tasks.length} 项</summary>
        <ul className="practice-tasks">{tasks.map(({plan,task})=><li key={plan.planId+task.taskId}>
          <div><strong>{task.title}</strong><small>{task.date}　{task.time} · {task.minutes} 分钟</small></div>
          <a className="button secondary" href={questionLink(plan,task.taskId)}>进入练习</a>
        </li>)}</ul></details>}
  </StudyBank>
    <details className="practice-legacy"><summary>体验示例与旧练习</summary>
      <div className="practice-nav"><a href={hrefFor(free,{case:'original'})}>离线示例 · 雨水桶实验</a>
        <a href={hrefFor(free)}>打开旧版自选题</a></div></details>
  </section>;
}

function TaskPractice(props){
  const {link,snap,today,act,notice,busy}=props;
  const [data,setData]=useState(null);
  const [error,setError]=useState('');
  const [attempt,setAttempt]=useState(0);
  const {week,planId,taskId,memoryIntent}=link;
  const back=planLink('week',{week:validDate(week)?week:'',planId});
  useEffect(()=>{
    if(!snap.online)return;
    const controller=new AbortController();
    const {signal}=controller;
    async function load(){
      setError('');
      if(!validDate(week)||week!==weekStart(week)||!planId)throw new Error('这个练习缺少有效的周计划。');
      const [health,{plans}]=await Promise.all([store.api('health',{signal}),store.api('study/plans?week='+week,{signal})]);
      signal.throwIfAborted();
      const plan=plans.find(item=>item.planId===planId);
      const task=taskId?plan?.tasks.find(item=>item.taskId===taskId):plan?.tasks[0];
      if(!plan||(!task&&(!memoryIntent||taskId)))throw new Error('该任务的安排已变更，请回周计划查看当前版本。');
      setData({plan,task,epoch:health.serverEpoch});
      if(task)await store.patchLocal('practiceSessions:'+health.serverEpoch,{
        [chatForTask(task)]:{week,planId,taskId:task.taskId},
      });
    }
    void load().catch(failure=>{if(!signal.aborted)setError(failure.message);});
    return ()=>controller.abort();
  },[week,planId,taskId,memoryIntent,snap.online,attempt]);
  const controls=<div className="practice-nav"><a className="text-button" href="#practice">‹ 练习首页</a>
    <a className="text-button" href={back}>返回本周计划</a></div>;
  if(error)return <>{controls}<p className="banner warning" role="alert">{error}　<button type="button" className="text-button" onClick={()=>setAttempt(n=>n+1)}>重新读取</button></p></>;
  if(!data)return <>{controls}<p role="status">{snap.online?'正在读取当前任务…':'连接本机服务后可回到此任务。'}</p></>;
  const {plan,task,epoch}=data;
  if(memoryIntent)return <div className="practice-detail">{controls}
    <StudyMemory plan={plan} epoch={epoch} online={snap.online} initialTaskId={task?.taskId}
      initialIntent={memoryIntent} openRequest={link.recordId?{id:link.recordId}:null}
      onSelectTask={(id,intent)=>{location.hash=memoryLink(plan,{taskId:id,memoryIntent:intent});}}
      onBack={()=>{location.hash=back;}}
      onInvalidate={async()=>{
        const {plans}=await store.api('study/plans?week='+week);
        const fresh=plans.find(item=>item.planId===planId);
        if(fresh)setData({...data,plan:fresh,task:fresh.tasks.find(item=>item.taskId===task?.taskId)});
        await store.sync();
      }}
      onPreview={(chosen,id)=>{location.hash=planLink('week',{week:chosen.week,planId:chosen.planId,memoryTaskId:id});}}/>
  </div>;
  const scope={week,planId,taskId:task.taskId};
  const independent=task.practiceMode==='independent-first'&&!!task.practiceRound;
  const chatId=chatForTask(task);
  const legacyChat=/^#(?:study-chat|chat)\?/.test(location.hash);
  if(!independent&&!link.case&&!link.questionId&&!legacyChat)return <div className="practice-detail">{controls}
    <StudyBank settings={props} scope={scope} goal={plan.goal} task={task}/>
    <details className="practice-legacy"><summary>任务复盘与示例</summary><div className="practice-nav">
      <a href={hrefFor(scope,{case:'sources'})}>按知乎材料练习与复盘</a>
      <a href={hrefFor(scope,{case:'original'})}>离线示例 · 雨水桶实验</a>
      <a href={memoryLink(plan,{taskId:task.taskId})}>查看已有作答</a>
    </div></details>
  </div>;
  return <div className="practice-detail">{controls}
    <div className="practice-task-heading"><h2>{task.title}</h2><p>{plan.goal} · {task.date} {task.time} · {task.minutes} 分钟</p></div>
    {snap.mode==='pc'&&<ModelSettings {...{snap,busy,act,notice}}/>}
    {link.case==='original'&&!independent
      ?<StudyOriginalCase {...{chatId,today,plan}} online={snap.online} taskId={task.taskId} onBack={()=>{location.hash=hrefFor(scope,{case:'sources'});}}/>
      :<StudyQuestion {...{chatId,today,snap,plan}} taskId={task.taskId} independentRound={independent} questionId={link.questionId}
          onSelectQuestion={id=>{location.hash=hrefFor(scope,{questionId:id});}}
          onOpenOriginal={()=>{location.hash=hrefFor(scope,{case:'original'});}}/>}
  </div>;
}

export default function StudyPractice(props){
  const link=currentPlanLink();
  if(link.week||link.planId||link.taskId||link.memoryIntent)return <TaskPractice link={link} {...props}/>;
  if(link.bankId||link.noteId||link.view==='bank'||link.view==='notes')return <StudyBank settings={props}
    view={link.noteId?'notes':link.view||'bank'} bankId={link.bankId} noteId={link.noteId}/>;
  if(!link.chatId)return <PracticeHome {...props}/>;
  // Free-practice URLs address ordinary chat workspaces only. Plan work always uses a verified task from the profile.
  const chatId=link.chatId;
  if(chatId!=='main'&&!list(props.state,'chats').some(chat=>chat.id===chatId)){
    return <p role="alert">原来的练习会话已不可用。　<a href="#practice">返回练习首页</a></p>;
  }
  const {today,snap}=props;
  const free={chatId};
  return <div className="practice-detail">
    <div className="practice-nav"><a className="text-button" href="#practice">‹ 练习首页</a></div>
    {snap.mode==='pc'&&<ModelSettings {...props}/>}
    {link.case==='original'?<StudyOriginalCase {...{chatId,today}} online={snap.online} onBack={()=>{location.hash=hrefFor(free);}}/>:
      <StudyQuestion {...{chatId,snap,today}} questionId={link.questionId}
        onSelectQuestion={id=>{location.hash=hrefFor(free,{questionId:id});}} onOpenOriginal={()=>{location.hash=hrefFor(free,{case:'original'});}}/>}
  </div>;
}
