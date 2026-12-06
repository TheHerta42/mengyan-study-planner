import React,{useMemo,useRef} from 'react';
import {Sparkles,Timer,CheckCircle2,Heart,Flame,Clock,Trophy,ArrowRight,CalendarDays,GraduationCap,Target,BookOpen} from 'lucide-react';
import {Card,Empty} from './UI.jsx';
import {addDays,list,weekStart,statistics} from '../../shared/domain.mjs';
import {DaySchedules,MonthCalendar,UpcomingAgenda,agendaDate} from './MonthAgenda.jsx';

// The original Home.tsx is the visual reference; all values/actions use the repaired store.
export default function OriginalHome({state,today,timezone,user,now,todayStats,allStats,currentPhase,daysToExam,checked,busy,act,store,go,setDialog,startTimer,taskRows,quote,selectedDate,setSelectedDate,remove}){
  const daySection=useRef(null),tasks=list(state,'tasks').filter(t=>t.scheduledDate===selectedDate&&!t.archived),done=tasks.filter(t=>t.completed).length;
  const todayDone=list(state,'tasks').filter(t=>t.scheduledDate===today&&!t.archived&&t.completed).length;
  const dayStats=useMemo(()=>selectedDate===today?todayStats:statistics(state,{start:selectedDate,end:selectedDate,timezone}),[state,selectedDate,today,todayStats,timezone]);
  const goals=list(state,'weekGoals').filter(g=>g.weekStartDate===weekStart(today)),weekDone=goals.filter(g=>g.completed).length;
  const goalMinutes=Number(user.dailyStudyGoal||0)*60,progress=goalMinutes?Math.min(100,dayStats.actualMinutes/goalMinutes*100):0;
  const dates=Array.from({length:7},(_,i)=>addDays(today,i-6)),recent=statistics(state,{start:dates[0],end:today,timezone}),max=Math.max(60,...recent.byDate.map(d=>d.minutes));
  const checkins=new Set(list(state,'checkins').map(c=>c.localDate));
  const hour=Number(new Intl.DateTimeFormat('en-GB',{hour:'2-digit',hour12:false,timeZone:timezone}).format(now)),greeting=hour<6?'夜深了，记得好好休息哦~':hour<12?'上午好，今天也要元气满满哦~':hour<18?'下午好，继续保持这份节奏！':'晚上好，夜幕下的学习也很有氛围呢~';
  return <div className="original-home">
    <section className="original-hero" style={{'--hero-light':`url("${import.meta.env.BASE_URL}original/hero-bg-light.jpg")`,'--hero-dark':`url("${import.meta.env.BASE_URL}original/hero-bg-dark.jpg")`}}>
      <div className="original-hero-copy">{(user.targetSchool||user.targetMajor)&&<span className="hero-school"><GraduationCap size={14}/>{[user.targetSchool,user.targetMajor].filter(Boolean).join(' · ')}</span>}
        <h2>{user.nickname||'朋友'}，{greeting}</h2><p>{new Intl.DateTimeFormat('zh-CN',{dateStyle:'full',timeZone:timezone}).format(new Date(today+'T12:00:00Z'))}</p>
        <div className="original-hero-actions"><button onClick={()=>startTimer(null)}><Timer size={16}/>开始专注</button><button onClick={()=>go('tasks')}><CheckCircle2 size={16}/>查看任务</button><button onClick={()=>setDialog({type:'mood',mood:3})}><Heart size={16}/>记录心情</button></div>
      </div>
      <div className="original-countdown"><span>{daysToExam===null?'向梦想出发':daysToExam>=0?'距离目标还有':'目标日期已过'}</span><strong>{daysToExam===null?<Sparkles size={46}/>:Math.abs(daysToExam)}{daysToExam!==null&&<small>天</small>}</strong><p>{user.examDate||'在个人设置里，写下你的下一个目标'}</p><div className="countdown-dots"><i/><i/><i/></div><q>星光不问赶路人，时光不负有心人</q></div>
    </section>
    <div className="original-quote">{quote}</div>
    <h2 className="original-section-title"><Sparkles size={23}/>今日概览<span>每一份小小的努力，都会留下痕迹</span></h2>
    <div className="original-overview"><div className="original-main-column">
      <div ref={daySection} className="home-day-section"><Card title={<><CheckCircle2 size={19}/>{selectedDate===today?'今日安排':'当天安排'}</>} action={<button className="text-button" onClick={()=>go('tasks')}>任务清单 <ArrowRight size={14}/></button>} className="original-today-card">
        <div className="home-day-navigation"><button className="icon-button" aria-label="首页前一天" onClick={()=>setSelectedDate(addDays(selectedDate,-1))}>‹</button><label><span>{agendaDate(selectedDate)}</span><input aria-label="首页安排日期" type="date" value={selectedDate} onInput={e=>{if(e.target.value)setSelectedDate(e.target.value);}} onChange={e=>{if(e.target.value)setSelectedDate(e.target.value);}}/></label><button className="icon-button" aria-label="首页后一天" onClick={()=>setSelectedDate(addDays(selectedDate,1))}>›</button>{selectedDate!==today&&<button className="text-button" onClick={()=>setSelectedDate(today)}>今天</button>}<button className="text-button" onClick={()=>setDialog({type:'schedule',date:selectedDate})}>＋ 日程</button></div>
        <DaySchedules state={state} date={selectedDate} busy={busy} setDialog={setDialog} remove={remove}/>
        <div className="original-task-summary"><div className="original-progress-ring" style={{'--value':done/Math.max(1,tasks.length)*100+'%'}}><span><b>{Math.round(done/Math.max(1,tasks.length)*100)}<small>%</small></b><small>完成度</small></span></div><div className="original-learning-progress"><span>{selectedDate===today?'今日学习':'当天学习'}<strong>{Number((dayStats.actualMinutes/60).toFixed(1))}<small> / {user.dailyStudyGoal||0} 小时</small></strong></span><div className="progress"><i style={{width:progress+'%'}}/></div><p>{done} / {tasks.length} 项任务已完成</p></div></div>
        {taskRows(tasks.sort((a,b)=>(a.sortOrder||0)-(b.sortOrder||0)).slice(0,5))}
        <button className="original-add-task" onClick={()=>setDialog({type:'task',date:selectedDate})}>＋ {selectedDate===today?'添加一个今日任务':`添加 ${Number(selectedDate.slice(5,7))} 月 ${Number(selectedDate.slice(-2))} 日的任务`}</button>
      </Card></div>
      <UpcomingAgenda state={state} today={today} selectedDate={selectedDate} onSelect={date=>{setSelectedDate(date);daySection.current?.scrollIntoView({behavior:'smooth',block:'start'});}} setDialog={setDialog} busy={busy}/>
      <Card title={<><CalendarDays size={19}/>本周概览</>} action={<button className="text-button" onClick={()=>go('week')}>周计划 <ArrowRight size={14}/></button>}>
        <div className="original-week-summary"><span>本周完成度</span><b>{goals.length?Math.round(weekDone/goals.length*100):0}%</b></div><div className="progress"><i style={{width:weekDone/Math.max(1,goals.length)*100+'%'}}/></div>
        {goals.length?<div className="original-week-goals">{goals.slice(0,4).map(g=><div key={g.id}><span>{g.completed?'✦':'○'}</span><span>{g.title}</span></div>)}</div>:<Empty title="这一周，想完成哪几件事？" action={<button className="text-button" onClick={()=>go('week')}>写下周目标</button>}/>}
        {currentPhase&&<button className="original-phase-link" onClick={()=>go('phases')}><Target size={16}/><span>当前阶段 · {currentPhase.name}</span><ArrowRight size={15}/></button>}
      </Card>
      <Card title={<><Heart size={19}/>今日心情</>} subtitle="学习之外，你的感受也值得被记录"><div className="mood-choices">{['很低落','有些疲惫','还不错','很开心','充满能量'].map((label,i)=><button key={label} title={label} onClick={()=>setDialog({type:'mood',mood:i+1})}><span>{['😔','😴','😌','😊','✨'][i]}</span><small>{label}</small></button>)}</div></Card>
    </div><div className="original-data-column"><MonthCalendar state={state} today={today} selectedDate={selectedDate} onSelect={setSelectedDate}/><Card title={<><BookOpen size={19}/>学习数据</>} action={<button className={'button '+(checked?'secondary':'')} disabled={busy||checked} onClick={()=>act(()=>store.command('checkins','create',{localDate:today},today),'今天也留下了坚持的足迹。')}>{checked?'✓ 已打卡':'今日打卡'}</button>} className="original-data-card">
      <div className="original-stat-grid">{[[Flame,allStats.streak||0,'天','连续打卡','coral'],[Clock,Number((allStats.actualMinutes/60).toFixed(1)),'小时','总学习时长','violet'],[CheckCircle2,todayDone,'项','今日完成','mint']].map(([Icon,value,unit,label,color])=><div className={'original-stat '+color} key={label}><Icon size={20}/><strong>{value}<small>{unit}</small></strong><span>{label}</span></div>)}</div>
      <button className="original-achievement" onClick={()=>go('growth')}><Trophy size={29}/><span>Lv.{allStats.level||1} · 成长中的你<small>查看成就墙，发现更多勋章</small></span><ArrowRight size={17}/></button><p className="original-xp">每一点成长都算数 <strong>{allStats.xp||0} XP</strong></p>
      <h3>最近打卡</h3><div className="original-checkins">{dates.map(date=><span key={date} className={checkins.has(date)?'is-checked':''}><small>{new Intl.DateTimeFormat('zh-CN',{weekday:'narrow',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'))}</small><b>{checkins.has(date)?'✓':date.slice(-2)}</b></span>)}</div>
      <div className="original-chart-title"><h3>近 7 天学习趋势</h3><span>小时</span></div><div className="original-study-chart">{dates.map(date=>{const amount=recent.byDate.find(d=>d.date===date)?.minutes||0;return <div key={date}><span>{amount?Number((amount/60).toFixed(1)):''}</span><i style={{height:Math.max(3,amount/max*80)+'px'}}/><small>{date.slice(5).replace('-','/')}</small></div>;})}</div><button className="original-report-link" onClick={()=>go('reports')}>查看完整报告 <ArrowRight size={15}/></button>
    </Card><div className="original-signature"><Sparkles size={20}/><span>梦研 SakuraDream</span><p>陪伴每一次专注 · 让梦想绽放</p></div></div></div>
  </div>;
}
