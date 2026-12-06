import {categoryCatalog,weeklyPlan} from './organization.mjs';
import {isStudyQuestionReview,validateStudyReviewArchive,validateStudyReviewReferences} from './study-review.mjs';
export {categoryCatalog,weeklyPlan} from './organization.mjs';
export const TABLES = ['tasks','phases','weekGoals','sessions','moods','checkins','quotes','templates','reviews','rewards','achievements','profiles','chats','messages','attachments','schedules'];
export const PROTOCOL_VERSION = 1;
export class DomainError extends Error { constructor(message,code='VALIDATION'){super(message);this.code=code;} }
export const emptyState = () => ({schemaVersion:1,collections:Object.fromEntries(TABLES.map(t=>[t,[]]))});
// Schedules are an additive schema-1 collection. Older backups/caches have no such key.
export function normalizeState(state){return state?.schemaVersion===1&&state.collections&&!Object.hasOwn(state.collections,'schedules')?{...state,collections:{...state.collections,schedules:[]}}:state;}
export const list = (state,type) => (state.collections[type]||[]).filter(r=>!r.deletedAt);
export const getRecord = (state,type,id) => (state.collections[type]||[]).find(r=>r.id===id);
export const profile = state => ({nickname:'学习者',targetSchool:'',targetMajor:'',examDate:'',dailyStudyGoal:8,timezone:'Asia/Shanghai',...list(state,'profiles').find(p=>p.id==='main')});
export function localDate(value=new Date(),timezone='Asia/Shanghai') {
  const d=new Date(value);if(!Number.isFinite(+d))throw new DomainError('日期无效');
  try { const p=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(d);const part=t=>p.find(v=>v.type===t).value;return `${part('year')}-${part('month')}-${part('day')}`; }
  catch {throw new DomainError('时区无效');}
}
export function validDate(value){if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const d=new Date(`${value}T12:00:00Z`);return Number.isFinite(+d)&&d.toISOString().slice(0,10)===value;}
export function addDays(date,n){if(!validDate(date))throw new DomainError('日期无效');return new Date(+new Date(`${date}T12:00:00Z`)+n*86400000).toISOString().slice(0,10);}
export function weekStart(date=localDate()){const day=new Date(`${date}T12:00:00Z`).getUTCDay();return addDays(date,-((day+6)%7));}
const requireTrue = (condition,message) => {if(!condition)throw new DomainError(message);};
const text = (value,max=20000) => typeof value==='string'&&value.length<=max;
const finite = (value,min=0,max=Number.MAX_SAFE_INTEGER) => typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max;
const idPattern = /^[a-zA-Z0-9:_-]{1,160}$/;
function validate(type,r,state,{allowStudyReferences=false}={}) {
  requireTrue(idPattern.test(r.id),'记录编号无效');
  if(type==='tasks') {
    requireTrue(text(r.title,1000)&&r.title.trim().length>0,'请填写任务标题');
    requireTrue(text(r.subject||'',100),'科目过长');requireTrue(validDate(r.scheduledDate),'请选择任务计划日');
    requireTrue(r.plannedMinutes==null||(Number.isInteger(r.plannedMinutes)&&r.plannedMinutes>=1&&r.plannedMinutes<=1440),'计划时长须为 1–1440 的整数分钟');
    requireTrue(!r.dueDate||validDate(r.dueDate),'截止日期无效');
    requireTrue(['high','medium','low'].includes(r.priority||'medium'),'优先级无效');
    requireTrue(typeof r.completed==='boolean','任务状态无效');requireTrue(r.archived===undefined||typeof r.archived==='boolean','归档状态无效');
    requireTrue(!r.description||text(r.description),'任务描述过长');
    requireTrue(!r.tags||(Array.isArray(r.tags)&&r.tags.length<=100&&r.tags.every(v=>text(v,100))),'标签无效');
    requireTrue(!r.subtasks||(Array.isArray(r.subtasks)&&r.subtasks.length<=500&&r.subtasks.every(s=>idPattern.test(s.id)&&text(s.title,1000)&&typeof s.completed==='boolean')&&new Set(r.subtasks.map(s=>s.id)).size===r.subtasks.length),'子任务无效');
    if(r.phaseId)requireTrue(!!getRecord(state,'phases',r.phaseId),'关联阶段不存在');
    if(r.weekGoalId)requireTrue(!!getRecord(state,'weekGoals',r.weekGoalId),'关联周目标不存在');
  } else if(type==='schedules') {
    requireTrue(text(r.title,1000)&&r.title.trim(),'请填写日程名称');requireTrue(validDate(r.scheduledDate),'请选择日程日期');
    requireTrue(r.time===undefined||r.time===''||(typeof r.time==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(r.time)),'日程时间须为 HH:mm');
    requireTrue(r.note===undefined||text(r.note),'日程备注过长');
  } else if(type==='phases') {
    requireTrue(text(r.name,200)&&r.name.trim(),'请填写阶段名称');
    requireTrue(!r.startDate||validDate(r.startDate),'阶段起日无效');requireTrue(!r.endDate||validDate(r.endDate),'阶段结束日无效');
    requireTrue(!(r.startDate&&r.endDate)||r.startDate<=r.endDate,'阶段起止日顺序错误');
    requireTrue(['auto','manual'].includes(r.progressMode||'auto'),'进度模式无效');requireTrue(finite(r.manualProgress??0,0,100),'进度须在 0–100 之间');
  } else if(type==='weekGoals') {
    requireTrue(text(r.title,1000)&&r.title.trim(),'请填写周目标');requireTrue(validDate(r.weekStartDate)&&weekStart(r.weekStartDate)===r.weekStartDate,'周目标必须从周一开始');
    requireTrue(Array.isArray(r.dailyMinutes)&&r.dailyMinutes.length===7&&r.dailyMinutes.every(v=>finite(v,0,1440)),'每天计划分钟须为 0–1440');
    requireTrue(!r.subjectMinutes||(typeof r.subjectMinutes==='object'&&!Array.isArray(r.subjectMinutes)&&Object.entries(r.subjectMinutes).every(([k,v])=>text(k,100)&&finite(v,0,10080))),'科目计划时间无效');
    // subjectMinutes is retained only for reading old backups; new plans use one daily total.
    if(r.phaseId)requireTrue(!!getRecord(state,'phases',r.phaseId),'关联阶段不存在');
  } else if(type==='sessions') {
    requireTrue(r.note===undefined||text(r.note),'专注备注须为文字，最多 20000 字符');
    requireTrue(finite(r.seconds,0,31*86400),'记录时长无效');requireTrue(['timer','manual','legacy'].includes(r.source),'记录来源无效');
    requireTrue(r.source==='timer'?!r.localDate:validDate(r.localDate),'计时须按起止片段统计，补记须指定日历日');
    if(r.localDate)requireTrue(validDate(r.localDate)&&r.seconds<=86400,'单日记录日期或时长无效');
    else requireTrue(Number.isFinite(Date.parse(r.startedAt))&&Number.isFinite(Date.parse(r.endedAt))&&r.startedAt<=r.endedAt,'专注起止时间无效');
    if(r.segments)requireTrue(Array.isArray(r.segments)&&r.segments.length<=10000&&r.segments.every(s=>Number.isFinite(Date.parse(s.start))&&Number.isFinite(Date.parse(s.end))&&Date.parse(s.end)>=Date.parse(s.start)),'计时片段无效');
    if(r.source==='timer') {const segments=r.segments?.length?r.segments:[{start:r.startedAt,end:r.endedAt}];const elapsed=segments.reduce((n,s)=>n+(Date.parse(s.end)-Date.parse(s.start))/1000,0);requireTrue(Number.isFinite(elapsed)&&r.seconds<=elapsed+1,'有效专注时间不能超过计时片段');const ordered=[...segments].sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));requireTrue(ordered.every((s,i)=>i===0||Date.parse(s.start)>=Date.parse(ordered[i-1].end)),'计时片段不能重叠');}
    if(r.taskId)requireTrue(!!getRecord(state,'tasks',r.taskId),'关联任务不存在');
  } else if(type==='moods') {
    requireTrue(Number.isInteger(r.mood)&&r.mood>=1&&r.mood<=5,'心情评分须为 1–5');requireTrue(validDate(r.localDate),'心情日期无效');requireTrue(text(r.note||''),'心情笔记过长');
  } else if(type==='checkins') {requireTrue(validDate(r.localDate)&&r.id===r.localDate,'打卡编号必须与日期相同');}
  else if(type==='profiles') {
    requireTrue(r.id==='main'&&text(r.nickname,100)&&r.nickname.trim(),'昵称无效');requireTrue(!r.examDate||validDate(r.examDate),'考试日期无效');requireTrue(finite(r.dailyStudyGoal??8,0,24),'每日目标须为 0–24 小时');requireTrue(r.timezone===undefined||(typeof r.timezone==='string'&&r.timezone.length>0),'时区不能为空');localDate(new Date(),r.timezone||'Asia/Shanghai');
    if(r.taskCategories!==undefined){requireTrue(Array.isArray(r.taskCategories)&&r.taskCategories.length<=100,'分类最多 100 个');const names=new Set(),ids=new Set();for(const c of r.taskCategories){requireTrue(c&&idPattern.test(c.id)&&text(c.name,100)&&c.name.trim()===c.name&&c.name.length>0&&/^#[a-f\d]{6}$/i.test(c.color)&&typeof c.archived==='boolean','分类名称或颜色无效');requireTrue(!names.has(c.name.toLocaleLowerCase())&&!ids.has(c.id),'分类名称或编号不能重复');names.add(c.name.toLocaleLowerCase());ids.add(c.id);}}
    if(r.weeklySchedules!==undefined){requireTrue(r.weeklySchedules&&typeof r.weeklySchedules==='object'&&!Array.isArray(r.weeklySchedules)&&Object.keys(r.weeklySchedules).length<=2000,'每周时间安排无效');for(const[w,days]of Object.entries(r.weeklySchedules))requireTrue(validDate(w)&&weekStart(w)===w&&Array.isArray(days)&&days.length===7&&days.every(v=>finite(v,0,1440)),'每天总学习时间须为 0–24 小时');}
  } else if(type==='quotes') {requireTrue(text(r.text,10000)&&r.text.trim(),'请填写语录');requireTrue(text(r.author||'',200),'作者名称过长');}
  else if(type==='templates') {requireTrue(text(r.name,200)&&r.name.trim(),'请填写模板名称');requireTrue(Array.isArray(r.tasks)&&r.tasks.length<=1000&&r.tasks.every(t=>text(t.title,1000)&&t.title.trim()),'模板任务无效');}
  else if(type==='reviews') {
    requireTrue(validDate(r.periodStart)&&validDate(r.periodEnd)&&r.periodStart<=r.periodEnd,'复盘周期无效');
    requireTrue(text(r.text||'',200000),'复盘过长');
    if(isStudyQuestionReview(r.snapshot)){
      requireTrue(text(r.title,1000)&&r.title.trim()&&text(r.text,20000)&&r.text.trim(),'请填写错题复盘标题和本人的反思');
      if(allowStudyReferences&&!Object.hasOwn(r.snapshot,'questionText'))validateStudyReviewReferences(r.snapshot);
      else validateStudyReviewArchive(r.snapshot);
    }
  }
  else if(type==='messages') {requireTrue(['user','assistant','tool','system'].includes(r.role)&&text(r.content||'',1000000)&&text(r.chatId,160),'消息无效');}
  else if(type==='chats') {requireTrue(text(r.title||'',1000),'会话标题过长');}
  else if(type==='attachments') {requireTrue(/^[a-f0-9]{64}$/.test(r.hash)&&finite(r.size,0,100*1024*1024)&&text(r.mime,200)&&text(r.name,1000),'附件信息无效');}
}
export function validateState(state) {
  state=normalizeState(state);
  requireTrue(state&&state.schemaVersion===1&&state.collections&&typeof state.collections==='object','备份结构或版本不支持');
  for(const type of TABLES) {
    const rows=state.collections[type];requireTrue(Array.isArray(rows)&&rows.length<=200000,`记录表无效：${type}`);
    const seen=new Set();for(const r of rows) {
      requireTrue(r&&typeof r==='object'&&idPattern.test(r.id||'')&&!seen.has(r.id),`记录编号无效或重复：${type}`);seen.add(r.id);
      requireTrue(Number.isInteger(r.revision)&&r.revision>=0&&Number.isFinite(Date.parse(r.createdAt))&&Number.isFinite(Date.parse(r.updatedAt))&&(!r.deletedAt||Number.isFinite(Date.parse(r.deletedAt))),`记录版本或时间无效：${type}`);
      if(type==='rewards')requireTrue(finite(r.delta,-1e8,1e8)&&Number.isInteger(r.delta)&&text(r.sourceEntityId,160),'经验记录无效');
      else if(type==='achievements')requireTrue(text(r.name,200)&&Number.isFinite(Date.parse(r.earnedAt)),'成就记录无效');
      else validate(type,r,state);
    }
  }
  requireTrue(list(state,'phases').filter(p=>p.current).length<=1,'只能有一个当前阶段');
  return true;
}
export {validate as validateRecord};
const allowedFields = {
  tasks:'title subject scheduledDate dueDate priority description plannedMinutes completed archived subtasks tags phaseId weekGoalId sortOrder',
  schedules:'title scheduledDate time note',
  phases:'name goal startDate endDate current progressMode manualProgress completed',
  weekGoals:'title weekStartDate phaseId dailyMinutes subjectMinutes completed',
  sessions:'taskId subject startedAt endedAt seconds segments localDate source note',
  moods:'mood note localDate occurredAt',checkins:'localDate',
  profiles:'nickname targetSchool targetMajor examDate dailyStudyGoal timezone avatarHash taskCategories weeklySchedules',quotes:'text author favorite',
  templates:'name tasks',reviews:'title text periodStart periodEnd snapshot',chats:'title',
  messages:'chatId role content toolCalls toolCallId status',attachments:'hash name mime size purpose',
};
export const achievementCatalog = [
  {id:'first-task',name:'初战告捷',description:'完成第一项任务',xp:20},
  {id:'three-days',name:'三日之星',description:'连续打卡 3 天',xp:30},
  {id:'seven-days',name:'七日勇者',description:'连续打卡 7 天',xp:70},
  {id:'thirty-days',name:'三十日传说',description:'连续打卡 30 天',xp:200},
  {id:'hundred-days',name:'百日奇迹',description:'连续打卡 100 天',xp:500},
  {id:'all-subjects',name:'多元成长',description:'至少四种分类各完成一项任务',xp:50},
  {id:'hundred-tasks',name:'百项积累',description:'完成 100 项不同任务',xp:100},
  {id:'first-focus',name:'心流起点',description:'完成一段至少 25 分钟的计时专注',xp:20},
  {id:'ten-hours',name:'积时成山',description:'累计真实记录达到 10 小时',xp:80},
  {id:'phase-done',name:'破茧成蝶',description:'完成一个有实际任务的阶段',xp:100},
  {id:'perfect-week',name:'完美一周',description:'同一周七天均打卡且每天有完成的任务',xp:100},
  {id:'three-weeks',name:'稳定节奏',description:'连续三个完整自然周，每周至少三天完成任务',xp:100},
  {id:'night-owl',name:'星夜同行',description:'在本地 22 点至次日 2 点完成一段至少 25 分钟计时',xp:30},
  {id:'efficient',name:'专注连击',description:'同一日完成四段至少 25 分钟的计时专注',xp:50},
  {id:'two-hundred-hours',name:'学习达人',description:'累计实际记录达到 200 小时',xp:100},
  {id:'fifty-tasks',name:'任务大师',description:'完成 50 项不同任务',xp:50},
  {id:'twenty-moods',name:'心情记录者',description:'留下 20 条心情记录',xp:50},
  {id:'ten-hour-day',name:'冲刺勇士',description:'同一日实际学习达到 10 小时',xp:100},
  {id:'max-level',name:'考研王者',description:'达到 100 级',xp:100},
  {id:'ninety-percent',name:'高分学霸',description:'至少 10 项计划任务的完成率达到 90%',xp:50},
  {id:'six-tags',name:'多面手',description:'任务使用六个不同的自定义标签',xp:50},
  {id:'secret-garden',name:'心里的小花园',description:'写下一篇不少于 50 字的复盘',xp:30,hidden:true},
];
export function streakFor(dates,today=localDate()) {const set=new Set(dates);let day=set.has(today)?today:addDays(today,-1),n=0;while(set.has(day)){n++;day=addDays(day,-1);}return n;}
function splitInterval(start,end,timezone,callback) {
  // Locate each calendar boundary with binary search, including DST transitions.
  let cursor=Date.parse(start),stop=Date.parse(end);if(!(stop>cursor))return;
  while(cursor<stop) {
    const day=localDate(cursor,timezone);let low=cursor,high=Math.min(stop,cursor+36*3600000);
    if(localDate(Math.max(cursor,high-1),timezone)===day){callback(day,(high-cursor)/1000);cursor=high;continue;}
    while(high-low>1){const mid=Math.floor((low+high)/2);if(localDate(mid,timezone)===day)low=mid;else high=mid;}
    callback(day,(high-cursor)/1000);cursor=high;
  }
}
// Shared by the report and companion: one implementation of calendar splits.
export function sessionContributions(session,timezone='Asia/Shanghai') {
  if(session.localDate)return session.seconds>0?[{day:session.localDate,seconds:session.seconds}]:[];
  const intervals=session.segments?.length?session.segments:[{start:session.startedAt,end:session.endedAt}];
  const elapsed=intervals.reduce((sum,s)=>sum+Math.max(0,(Date.parse(s.end)-Date.parse(s.start))/1000),0);
  const scale=elapsed>0?Math.min(1,session.seconds/elapsed):0,days=new Map();
  for(const segment of intervals)splitInterval(segment.start,segment.end,timezone,(day,seconds)=>{if(seconds*scale>0)days.set(day,(days.get(day)||0)+seconds*scale)});
  return [...days].sort(([a],[b])=>a.localeCompare(b)).map(([day,seconds])=>({day,seconds}));
}
export function calendarDayBounds(day,timezone='Asia/Shanghai') {
  requireTrue(validDate(day),'日历日期无效');localDate(new Date(),timezone);
  const boundary=target=>{let low=Date.parse(target+'T00:00:00Z')-2*86400000,high=low+5*86400000;while(high-low>1){const mid=Math.floor((low+high)/2);if(localDate(mid,timezone)<target)low=mid;else high=mid;}return high;};
  return {dayStartUtc:new Date(boundary(day)).toISOString(),dayEndUtc:new Date(boundary(addDays(day,1))).toISOString()};
}
export function statistics(state,{start,end,timezone=profile(state).timezone,today=localDate(new Date(),timezone)}={}) {
  start ||= weekStart(today);end ||= addDays(start,6);requireTrue(validDate(start)&&validDate(end)&&start<=end,'统计周期无效');
  requireTrue((Date.parse(end)-Date.parse(start))/86400000<=3660,'一次最多查询十年');
  const dates=new Map(),subjects=new Map();for(let d=start;d<=end;d=addDays(d,1))dates.set(d,{date:d,minutes:0,completed:0,tasks:0,mood:null});
  const getSubject=name=>{name||='未分类';if(!subjects.has(name))subjects.set(name,{subject:name,minutes:0,tasks:0,completed:0});return subjects.get(name);};
  const tasks=list(state,'tasks');for(const task of tasks){if(dates.has(task.scheduledDate)){dates.get(task.scheduledDate).tasks++;getSubject(task.subject).tasks++;}if(task.completed&&task.completedAt){const d=localDate(task.completedAt,timezone);if(dates.has(d)){dates.get(d).completed++;getSubject(task.subject).completed++;}}}
  for(const session of list(state,'sessions')) {
    for(const {day,seconds} of sessionContributions(session,timezone))if(dates.has(day)){dates.get(day).minutes+=seconds/60;getSubject(session.subject).minutes+=seconds/60;}
  }
  for(const m of list(state,'moods'))if(dates.has(m.localDate))dates.get(m.localDate).mood=m.mood;
  let plannedMinutes=0;const plannedWeeks=new Set([...list(state,'weekGoals').map(g=>g.weekStartDate),...Object.keys(profile(state).weeklySchedules||{})]);for(const week of plannedWeeks){const plan=weeklyPlan(state,week);for(let i=0;i<7;i++)if(dates.has(addDays(week,i)))plannedMinutes+=plan.minutes[i];}
  const byDate=[...dates.values()],bySubject=[...subjects.values()].sort((a,b)=>b.minutes-a.minutes);
  const taskCount=byDate.reduce((s,d)=>s+d.tasks,0),completedCount=byDate.reduce((s,d)=>s+d.completed,0);
  const scheduledDone=tasks.filter(t=>t.completed&&t.scheduledDate>=start&&t.scheduledDate<=end).length;
  const xp=list(state,'rewards').reduce((s,r)=>s+(r.delta||0),0),level=Math.min(100,Math.floor(Math.sqrt(Math.max(0,xp)/50))+1);
  const phaseProgress=Object.fromEntries(list(state,'phases').map(p=>{const ts=tasks.filter(t=>t.phaseId===p.id);return[p.id,p.progressMode==='manual'?(p.completed?100:p.manualProgress||0):(ts.length?Math.round(ts.filter(t=>t.completed).length/ts.length*100):0)];}));
  return {start,end,actualMinutes:byDate.reduce((s,d)=>s+d.minutes,0),plannedMinutes,completedCount,taskCount,completionRate:taskCount?Math.round(scheduledDone/taskCount*100):0,byDate,bySubject,xp,level,xpToNext:level===100?0:level*level*50-xp,streak:streakFor(list(state,'checkins').map(c=>c.localDate),today),phaseProgress};
}
export function applyCommand(input,command,{now=new Date().toISOString(),revision}={}) {
  requireTrue(TABLES.includes(command.entityType)&&!['rewards','achievements'].includes(command.entityType),'该记录类型不能直接修改');
  requireTrue(idPattern.test(command.entityId||'')&&idPattern.test(command.opId||''),'操作编号无效');
  requireTrue(['create','patch','delete','restore','setCompleted'].includes(command.action),'未知操作');
  if(command.action==='setCompleted')requireTrue(command.entityType==='tasks','完成命令仅适用于任务');
  const state=structuredClone(normalizeState(input)),changed=[];const type=command.entityType,old=getRecord(state,type,command.entityId);
  const stamp=command.occurredAt&&Number.isFinite(Date.parse(command.occurredAt))?new Date(command.occurredAt).toISOString():now;
  const put=(table,record)=>{const index=state.collections[table].findIndex(r=>r.id===record.id);if(index<0)state.collections[table].push(record);else state.collections[table][index]=record;const prior=changed.findIndex(c=>c.entityType===table&&c.record.id===record.id);if(prior<0)changed.push({entityType:table,record});else changed[prior]={entityType:table,record};};
  if(command.action==='create')requireTrue(!old,'记录已存在');else requireTrue(!!old,'记录不存在');
  if(old?.deletedAt&&!['restore','delete'].includes(command.action))throw new DomainError('记录已删除，请先恢复','DELETED');
  const payload=command.payload||{};requireTrue(typeof payload==='object'&&!Array.isArray(payload),'操作内容无效');
  const fields=(allowedFields[type]||'').split(' ');for(const key of Object.keys(payload))requireTrue(fields.includes(key),`不支持的字段：${key}`);
  if(type==='reviews'&&command.action==='patch'){
    if(isStudyQuestionReview(old?.snapshot))requireTrue(Object.keys(payload).every(key=>key==='title'||key==='text'),'错题复盘的题目和出处由原记录固定');
    else requireTrue(!isStudyQuestionReview(payload.snapshot),'周期复盘不能改为错题复盘');
  }
  let record={...(old||{}),id:command.entityId,revision:revision??old?.revision??0,createdAt:old?.createdAt||stamp,updatedAt:now,deletedAt:old?.deletedAt||null};
  if(command.action==='delete')record.deletedAt=stamp;
  else if(command.action==='restore')record.deletedAt=null;
  else {
    record={...record,...payload};
    if(type==='tasks') {
      record={subject:'',priority:'medium',completed:false,subtasks:[],tags:[],sortOrder:0,...record};
      if(command.action==='setCompleted')requireTrue(typeof payload.completed==='boolean','完成状态无效');
      if(command.action==='patch'&&payload.subtasks?.length)record.completed=payload.subtasks.every(s=>s.completed);
      if(record.completed){record.completedAt=old?.completed?old.completedAt:stamp;if(command.action==='setCompleted'&&record.subtasks.length)record.subtasks=record.subtasks.map(s=>({...s,completed:true}));}
      else record.completedAt=null;
    }
    if(type==='phases'){record={current:false,completed:false,progressMode:'auto',manualProgress:0,...record};if(payload.completed===false&&record.manualProgress===100)record.manualProgress=0;}
    if(type==='weekGoals')record={completed:false,subjectMinutes:{},...record};
    validate(type,record,state,{allowStudyReferences:true});
  }
  put(type,record);
  // Editing an explanation must never retroactively award historical XP.
  if(type==='sessions'&&command.action==='patch'&&Object.keys(payload).length===1&&Object.hasOwn(payload,'note'))return {state,changed};
  if(type==='profiles'&&payload.taskCategories&&!record.deletedAt){
    const before=categoryCatalog(input,{includeArchived:true}),renames=new Map();
    for(const next of record.taskCategories){const prior=before.find(c=>c.id===next.id);if(prior&&prior.name!==next.name)renames.set(prior.name,next.name);}
    for(const table of ['tasks','sessions'])for(const row of state.collections[table])if(renames.has(row.subject))put(table,{...row,subject:renames.get(row.subject),updatedAt:now});
    for(const row of state.collections.templates)if(row.tasks?.some(t=>renames.has(t.subject)))put('templates',{...row,tasks:row.tasks.map(t=>renames.has(t.subject)?{...t,subject:renames.get(t.subject)}:t),updatedAt:now});
  }
  if(type==='phases'&&record.current&&!record.deletedAt)for(const p of list(state,'phases'))if(p.id!==record.id&&p.current)put('phases',{...p,current:false,updatedAt:now});
  const reward=(id,delta,sourceEntityId,event)=>{if(!getRecord(state,'rewards',id))put('rewards',{id,delta,sourceEntityId,event,ruleVersion:1,revision:0,createdAt:stamp,updatedAt:now,deletedAt:null});};
  if(type==='tasks'&&!record.deletedAt&&record.completed)reward(`task:${record.id}`,10,record.id,'first-complete');
  if(type==='sessions'&&!record.deletedAt&&record.source==='timer'&&record.seconds>=1500)reward(`session:${record.id}`,15,record.id,'focus-complete');
  if(type==='checkins'&&!record.deletedAt)reward(`checkin:${record.id}`,5,record.id,'checkin');
  const tz=profile(state).timezone,today=localDate(stamp,tz),tasks=list(state,'tasks'),done=tasks.filter(t=>t.completed),sessions=list(state,'sessions'),checks=list(state,'checkins');
  const streak=streakFor(checks.map(c=>c.localDate),today),completeDays=new Set(done.filter(t=>t.completedAt).map(t=>localDate(t.completedAt,tz)));
  const weeks=new Map();for(const date of completeDays){const key=weekStart(date);if(!weeks.has(key))weeks.set(key,new Set());weeks.get(key).add(date);}
  const perfect=[...weeks.keys()].some(w=>Array.from({length:7},(_,i)=>addDays(w,i)).every(d=>completeDays.has(d)&&checks.some(c=>c.localDate===d)));
  const threeWeeks=[...weeks.keys()].some(w=>[0,-7,-14].every(n=>(weeks.get(addDays(w,n))?.size||0)>=3));
  const focusSessions=sessions.filter(s=>s.source==='timer'&&s.seconds>=1500),counts=new Map();for(const s of focusSessions){const date=s.localDate||localDate(s.endedAt,tz);counts.set(date,(counts.get(date)||0)+1);}
  const conditions={
    'first-task':done.length>0,'three-days':streak>=3,'seven-days':streak>=7,'thirty-days':streak>=30,'hundred-days':streak>=100,
    'all-subjects':new Set(done.map(t=>t.subject).filter(Boolean)).size>=4,'hundred-tasks':done.length>=100,
    'first-focus':focusSessions.length>0,'ten-hours':sessions.reduce((s,r)=>s+r.seconds,0)>=36000,
    'phase-done':list(state,'phases').some(p=>{const related=tasks.filter(t=>t.phaseId===p.id);return related.length&&related.every(t=>t.completed);}),
    'perfect-week':perfect,'three-weeks':threeWeeks,
    'night-owl':focusSessions.some(s=>{const hour=Number(new Intl.DateTimeFormat('en-US',{hour:'numeric',hourCycle:'h23',timeZone:tz}).format(new Date(s.endedAt||s.createdAt)));return hour>=22||hour<2;}),
    'efficient':[...counts.values()].some(n=>n>=4),
    'two-hundred-hours':sessions.reduce((s,r)=>s+r.seconds,0)>=720000,
    'fifty-tasks':done.length>=50,'twenty-moods':list(state,'moods').length>=20,
    'ten-hour-day':(()=>{const days=new Map();for(const s of sessions){const date=s.localDate||localDate(s.endedAt,tz);days.set(date,(days.get(date)||0)+s.seconds);}return [...days.values()].some(n=>n>=36000);})(),
    'max-level':state.collections.rewards.reduce((n,r)=>n+(r.delta||0),0)>=99*99*50,
    'ninety-percent':tasks.length>=10&&done.length/tasks.length>=0.9,
    'six-tags':new Set(tasks.flatMap(t=>t.tags||[])).size>=6,
    'secret-garden':list(state,'reviews').some(r=>(r.text||'').trim().length>=50),
  };
  for(const a of achievementCatalog)if(conditions[a.id]&&!getRecord(state,'achievements',a.id)){put('achievements',{id:a.id,name:a.name,earnedAt:stamp,sourceEvent:command.opId,revision:0,createdAt:stamp,updatedAt:now,deletedAt:null});reward(`achievement:${a.id}`,a.xp,a.id,'achievement');}
  return {state,changed};
}
