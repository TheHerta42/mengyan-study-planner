import React,{useEffect,useMemo,useRef,useState} from 'react';
import {CalendarDays,ChevronLeft,ChevronRight,ArrowUpRight,Plus,PencilLine} from 'lucide-react';
import {addDays} from '../../shared/domain.mjs';
import {monthGrid,shiftMonth,dayCounts,upcomingSchedules} from '../../shared/calendar.mjs';
import {Card,Field,FormActions} from './UI.jsx';

export const agendaDate=date=>new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',weekday:'long',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'));

export function MonthCalendar({state,today,selectedDate,onSelect}){
  const [month,setMonth]=useState(selectedDate.slice(0,7)+'-01'),focusNext=useRef(false),buttons=useRef(new Map());
  const counts=useMemo(()=>dayCounts(state),[state]),days=monthGrid(month),weeks=Array.from({length:days.length/7},(_,i)=>days.slice(i*7,i*7+7));
  useEffect(()=>setMonth(selectedDate.slice(0,7)+'-01'),[selectedDate]);
  useEffect(()=>{if(focusNext.current&&month.slice(0,7)===selectedDate.slice(0,7)){buttons.current.get(selectedDate)?.focus({preventScroll:true});focusNext.current=false;}},[month,selectedDate]);
  const keyboard=(e,date)=>{const offset={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[e.key];if(offset===undefined)return;e.preventDefault();focusNext.current=true;onSelect(addDays(date,offset));};
  return <Card className="month-agenda" title={<><CalendarDays size={19}/>月日程</>} action={<button className="text-button" onClick={()=>{setMonth(today.slice(0,7)+'-01');onSelect(today);}}>回到今天</button>}>
    <div className="month-navigation"><div><h3 aria-live="polite">{Number(month.slice(0,4))} 年 {Number(month.slice(5,7))} 月</h3><p>{selectedDate.replace(/-/g,' / ')} · {selectedDate===today?'今天':'已选日期'}</p></div><div><button className="icon-button" aria-label="上个月" onClick={()=>setMonth(shiftMonth(month,-1))}><ChevronLeft size={18}/></button><button className="icon-button" aria-label="下个月" onClick={()=>setMonth(shiftMonth(month,1))}><ChevronRight size={18}/></button></div></div>
    <table className="month-grid" aria-label="月日程日历"><thead><tr>{['一','二','三','四','五','六','日'].map(d=><th key={d} scope="col">{d}</th>)}</tr></thead><tbody>{weeks.map(week=><tr key={week[0]}>{week.map(date=>{const count=counts.get(date)||{tasks:0,schedules:0,total:0};return <td key={date}><button ref={el=>{if(el)buttons.current.set(date,el);else buttons.current.delete(date);}} type="button" tabIndex={date===selectedDate||(!days.includes(selectedDate)&&date===month)?0:-1} className={[date===selectedDate?'is-selected':'',date===today?'is-today':'',date.slice(0,7)!==month.slice(0,7)?'outside-month':'',count.total?'has-arrangements':''].join(' ')} aria-label={`${date}，${count.tasks} 项任务，${count.schedules} 项日程`} aria-pressed={date===selectedDate} aria-current={date===today?'date':undefined} onKeyDown={e=>keyboard(e,date)} onClick={()=>onSelect(date)}><span>{Number(date.slice(-2))}</span><small>{count.total}<i> 项</i></small></button></td>;})}</tr>)}</tbody></table>
    <p className="month-legend"><span><i/>今天</span><span>数字 = 任务 + 日程</span><span>点日期查看安排</span></p>
  </Card>;
}

export function ScheduleForm({schedule,date,busy,onSave,onCancel}){
  const [value,setValue]=useState({title:'',scheduledDate:date,time:'',note:'',...schedule}),change=(key,val)=>setValue(v=>({...v,[key]:val}));
  return <form className="schedule-compose" onSubmit={e=>{e.preventDefault();onSave({title:value.title.trim(),scheduledDate:value.scheduledDate,time:value.time||'',note:value.note.trim()});}}>
    <p className="compose-note">✦ 给会议、课程或生活里的约定，留一个位置。</p>
    <Field label="日程名称"><input autoFocus required maxLength={1000} placeholder="例如：课题组会议" value={value.title} onChange={e=>change('title',e.target.value)}/></Field>
    <div className="form-grid"><Field label="日程日期"><input required type="date" value={value.scheduledDate} onInput={e=>change('scheduledDate',e.target.value)} onChange={e=>change('scheduledDate',e.target.value)}/></Field><Field label="开始时间（可选）" hint="留空表示全天安排。"><input type="time" value={value.time} onInput={e=>change('time',e.target.value)} onChange={e=>change('time',e.target.value)}/></Field></div>
    <Field label="备注（可选）"><textarea rows={3} maxLength={20000} placeholder="地点、会议链接，或要带的东西…" value={value.note} onChange={e=>change('note',e.target.value)}/></Field>
    <FormActions busy={busy} disabled={!value.title.trim()} onCancel={onCancel} label="保存日程"/>
  </form>;
}

export function DaySchedules({state,date,busy,setDialog,remove}){
  const entries=upcomingSchedules(state,date).filter(s=>s.scheduledDate===date);
  if(!entries.length)return null;
  return <div className="day-schedules" aria-label="当天日程"><div className="agenda-section-label"><CalendarDays size={14}/>日程 <span>{entries.length} 项</span></div>{entries.map(s=><article className="day-schedule" key={s.id}><span className="schedule-time">{s.time||'全天'}</span><div><button className="schedule-edit" disabled={busy} onClick={()=>setDialog({type:'schedule',schedule:s})} aria-label={`打开日程：${s.title}`}>{s.title}</button>{s.note&&<p>{s.note}</p>}</div><div className="day-schedule-actions"><button type="button" disabled={busy} className="agenda-edit-button" aria-label={`编辑当日日程：${s.title}`} onClick={()=>setDialog({type:'schedule',schedule:s})}><PencilLine size={13}/>编辑</button><button disabled={busy} className="text-button danger" aria-label={`删除日程：${s.title}`} onClick={()=>remove('schedules',s,'日程')}>删除</button></div></article>)}</div>;
}

export function UpcomingAgenda({state,today,selectedDate,onSelect,setDialog,busy}){
  const [expanded,setExpanded]=useState(false),entries=upcomingSchedules(state,today),shown=expanded?entries:entries.slice(0,5);
  return <Card className="upcoming-agenda" title={<><CalendarDays size={19}/>未来日程</>} subtitle="从今天往后，把重要的约定提前放在眼前" action={<button className="text-button" onClick={()=>setDialog({type:'schedule',date:selectedDate})}><Plus size={15}/>新建日程</button>}>
    {shown.length?<div className="upcoming-list">{shown.map(s=><div className="upcoming-row" key={s.id}><button type="button" className="upcoming-entry" aria-label={`查看日程日期：${s.title}`} onClick={()=>onSelect(s.scheduledDate)}><span className="agenda-date-stamp"><b>{Number(s.scheduledDate.slice(-2))}</b><small>{Number(s.scheduledDate.slice(5,7))} 月</small></span><span><strong>{s.title}</strong><small>{s.scheduledDate===today?'今天':agendaDate(s.scheduledDate)} · {s.time||'全天'}</small></span><ArrowUpRight size={16}/></button><button type="button" disabled={busy} className="agenda-edit-button" aria-label={`编辑未来日程：${s.title}`} onClick={()=>setDialog({type:'schedule',schedule:s})}><PencilLine size={13}/>编辑</button></div>)}</div>:<div className="agenda-empty"><CalendarDays size={27}/><p>接下来的日子，慢慢安排</p><span>记下组会、课程或重要约定，就能在这里提前看到。</span></div>}
    {entries.length>5&&<button className="agenda-expand text-button" onClick={()=>setExpanded(v=>!v)}>{expanded?'收起日程':`查看其余 ${entries.length-5} 项`}</button>}
  </Card>;
}
