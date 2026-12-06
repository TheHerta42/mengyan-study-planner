import {randomUUID} from 'node:crypto';
import {addDays,validDate,weekStart} from '../shared/domain.mjs';
import {isOriginalStudyReview,isStudyQuestionReview} from '../shared/study-review.mjs';
import {fingerprint,ServiceError} from './repository.mjs';
import {confirmedMemory,queryStudyMemory} from './study-memory.mjs';
import {archiveStudySource,isStudyId,normalizeStudySourceRefs,readCompletedStudyStep,readStudyQuestion,readStudySourceRefs,readPracticeReading,StudyEvidenceError} from './study-evidence.mjs';

const maxSlots = 21;
const scopeSql = 'device_id=? AND epoch=?';
const planSql = scopeSql+' AND plan_id=?';
const present = (str,limit) => typeof str==='string' && !!str.trim() && str.length<=limit;
const slotKey = slot => slot.date+' '+slot.time;
const scopeOf = (deviceId,serverEpoch) => [deviceId,serverEpoch];
const idFor = (...parts) => 'study-plan:'+fingerprint(parts).slice(0,40);
const clockMinutes = time => Number(time.slice(0,2))*60+Number(time.slice(3));
function fail(message,code='STUDY_PLAN_INVALID',status=422) { throw new ServiceError(message,code,status); }

export function prepareStudyPlans(db) {
  db.exec('CREATE TABLE IF NOT EXISTS study_plans(device_id TEXT,epoch TEXT,plan_id TEXT,week TEXT,data TEXT,PRIMARY KEY(device_id,epoch,plan_id));'+
    'CREATE TABLE IF NOT EXISTS study_plan_requests(device_id TEXT,epoch TEXT,request_id TEXT,plan_id TEXT,digest TEXT,PRIMARY KEY(device_id,epoch,request_id));'+
    'CREATE TABLE IF NOT EXISTS study_plan_bindings(device_id TEXT,epoch TEXT,plan_id TEXT,task_id TEXT,chat_id TEXT,question_id TEXT,data TEXT,PRIMARY KEY(device_id,epoch,question_id));');
}
export function readPlan(repo,scope,id) {
  const row=repo.db.prepare('SELECT data FROM study_plans WHERE '+planSql).get(...scope,id);
  return row ? JSON.parse(row.data) : null;
}
function bindingContext(scope,row) {
  return {deviceId:scope[0],serverEpoch:scope[1],chatId:row.chat_id,questionId:row.question_id};
}
function projectedSources(repo,ctx,refs) {
  return refs.flatMap(ref=>{
    try {return readStudySourceRefs(repo,ctx,[ref]).map(archiveStudySource);}
    catch(error){if(error instanceof StudyEvidenceError)return []; throw error;}
  });
}
function readBindings(repo,scope,planId) {
  return repo.db.prepare('SELECT * FROM study_plan_bindings WHERE '+planSql+' ORDER BY rowid').all(...scope,planId)
    .map(row=>{
      const data=JSON.parse(row.data), ctx=bindingContext(scope,row);
      return {taskId:row.task_id,chatId:ctx.chatId,questionId:ctx.questionId,sources:projectedSources(repo,ctx,data.sourceRefs)};
    });
}
function checkWeek(week) {
  if(!validDate(week)||weekStart(week)!==week)fail('请选择一周，从周一开始。');
}
function cleanSlots(value,week) {
  if(!Array.isArray(value)||value.length>maxSlots)fail('每周最多安排 21 个时段。');
  const end=addDays(week,6);
  const slots=value.map(row=>{
    if(!row||!validDate(row.date)||row.date<week||row.date>end||typeof row.time!=='string'||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(row.time)||!Number.isInteger(row.minutes)||row.minutes<=0||
      clockMinutes(row.time)+row.minutes>1440)fail('每个时段需在本周内，有开始时间和当天可用的分钟数。');
    return {date:row.date,time:row.time,minutes:row.minutes};
  }).sort((a,b)=>slotKey(a).localeCompare(slotKey(b)));
  for(let i=1;i<slots.length;i++){
    const a=slots[i-1],b=slots[i];
    if(a.date===b.date && clockMinutes(b.time)<clockMinutes(a.time)+a.minutes)fail('两个可用时段有重叠，请调整其中一个。');
  }
  return slots;
}
function suggestedTitle(goal,index) {
  if(index===0)return '写下「'+goal+'」的一处困难，独立完成一道针对它的练习';
  if(index===1)return '围绕「'+goal+'」再试一道新题，写下支持答案的一条事实';
  return '回顾「'+goal+'」上次的依据，换一个例子检验它';
}
function taskTitle(goal,evidence) {
  if(evidence.decision==='independent')
    return '迁移「'+goal+'」：在一道未见题中不看提示，独立判断并写下答案和依据。';
  if(evidence.decision==='evidence-needed' && evidence.nextStep)return '练习「'+goal+'」：'+evidence.nextStep;
  if (evidence.reading) {
    const target={
      'control-variables':'列出一项不变条件、一项改变和对应的观测结果，用它们解释选择。',
      'compare-explanations':'并排写下两种解释，再圈出一条能区分它们的事实。',
      'check-denominator':'列出两组各自的分子和分母，算出比例再解释差异。',
    }[evidence.reading.method];
    if(evidence.decision==='evidence-needed')return '练习「'+goal+'」：'+target;
  }
  const consult=evidence.sources.length>0;
  if(evidence.decision==='evidence-needed')return '练习「'+goal+'」：圈出一条关键事实，再解释它怎样支持选择'+
    (consult?'；对照已选材料，补出一个可以排除其他解释的条件':'');
  return null;
}

function confirmedPracticeAction(next,goal,evidence,priorPlan){
  if(next.practiceMode || priorPlan?.goal!==goal || !evidence.memoryTaskId ||
     priorPlan.evidence?.memoryTaskId!==evidence.memoryTaskId)return null;
  const attempted=priorPlan.tasks.find(task=>task.taskId===evidence.memoryTaskId);
  if(!attempted||priorPlan.tasks.find(task=>slotKey(task)>slotKey(attempted))?.taskId!==next.taskId)return null;
  // Plans saved before action provenance was added recorded the supporting version on the plan itself.
  const ref=next.practiceActionRef||priorPlan.evidence.memoryRefs?.at(-1);
  if(!ref || (ref.goalKey && ref.goalKey!==fingerprint(goal)))return null;
  const record=evidence.records.find(r=>r.id===ref.id && r.version===ref.version);
  if(record?.kind!=='independent'||record.decision!=='evidence-needed'||!record.nextStep||record.sourceInvalid)return null;
  return {id:record.id,version:record.version,goalKey:fingerprint(goal)};
}

function setNextPractice(next,goal,evidence,priorPlan){
  if(!next)return;
  if(evidence.memoryTaskId && evidence.decision==='evidence-needed' && !evidence.nextStep){
    const retained=confirmedPracticeAction(next,goal,evidence,priorPlan);
    if(retained){
      next.practiceActionRef=retained;
      evidence.actionStatus='retained';
      evidence.reason+=' 本次继续沿用已确认的具体补练。';
      return;
    }
    evidence.actionStatus='needs-specific-step';
    evidence.reason+=' 本次薄弱处已核实，具体练法待补，先保留已确认的日历。';
    // An old strong or invalidated plan remains on the signed calendar. Do not advertise it as a new weak-practice recommendation.
    if(next.practiceMode || next.practiceActionRef || priorPlan?.evidence?.memoryTaskId===evidence.memoryTaskId){
      next.title='「'+goal+'」的具体补练待补。';
      delete next.practiceMode;delete next.practiceRound;delete next.practiceActionRef;
    }
    return;
  }
  const title=taskTitle(goal,evidence);
  if(!title)return;
  next.title=title;
  delete next.practiceActionRef;
  const origin=evidence.records?.at(-1);
  if(evidence.decision==='independent'){
    next.practiceMode='independent-first';
    next.practiceRound=idFor(next.taskId,'independent-first',origin?.id||evidence.reviewId,origin?.version||1);
  }else{
    delete next.practiceMode;
    delete next.practiceRound;
    if(origin && evidence.nextStep)next.practiceActionRef={id:origin.id,version:origin.version,goalKey:fingerprint(goal)};
  }
}

// This rubric covers this authored comparison only. Reason length and fluency have no bearing on it.
function originalEvidence(answer) {
  const quote=answer.reason;
  const sameRain=/(两次|两场|前后|同样|同等|相同).{0,10}(雨量|降雨|下雨)|(?:雨量|降雨量|雨水量).{0,7}(相同|一样|不变|没变|一致|相等)/u.test(quote);
  const sameBarrel=/(同一|同个|同一个|同样的|没有换|没换|还是原来).{0,5}(桶|容器)|桶.{0,5}(没换|相同|不变|一样)/u.test(quote);
  const shelter=/(屋檐|遮挡|挡雨|露天|无遮挡|无顶|遮住)/u.test(quote);
  const observation=/(2|二|两).{0,12}(11|十一)|(?:水位|水面|水量|接到的水|收集到的水).{0,10}(升高|更多|增加|更高|变高|上升|上漲)|(?:收|接|装)(?:集)?(?:到|了)?(?:的水)?更?多/u.test(quote);
  const disputed=/(雨量|降雨量|桶的容量).{0,5}(变大|不一样|不同|变多|增加)|不(?:是|能说明|能证明).{0,5}(遮挡|屋檐)/u.test(quote);
  if(answer.option==='A' && !disputed && (sameRain||sameBarrel) && shelter && observation)
    return {decision:'independent',quote,reason:'首答把遮挡的变化、水位的观察和一个保持相同的条件连在了一起。'};
  if(disputed)return {decision:'uncertain',quote,reason:'首答含有需要核对的相反说法，先保留原安排。'};
  return {decision:'evidence-needed',quote,reason:answer.option!=='A'?'这次选择还需要对照题干里没有变化的条件。':
    '选中了遮挡解释；下一次把地点、水位变化和保持相同的条件连成一句理由。'};
}
export function readPlanEvidence(repo,scope,planId,taskId,reviewId,saved) {
  if(!isStudyId(taskId)||!isStudyId(reviewId))fail('请选择本任务的作答记录。');
  const record=repo.record('reviews',reviewId);
  if(!record || record.deletedAt || !isStudyQuestionReview(record.snapshot))fail('本次作答归档不可用。','STUDY_PLAN_REVIEW_MISSING',404);
  const s=record.snapshot;
  const row=repo.db.prepare('SELECT * FROM study_plan_bindings WHERE '+planSql+' AND task_id=? AND chat_id=? AND question_id=?')
    .get(...scope,planId,taskId,s.chatId,s.questionId);
  if(!row)fail('作答未关联到这项任务。','STUDY_PLAN_REVIEW_SCOPE',409);
  const ctx=bindingContext(scope,row), binding=JSON.parse(row.data);
  readStudyQuestion(repo,ctx);
  let assessment,origin='model',sourceRefs=saved?.sourceRefs??binding.sourceRefs,answerText,reading;
  const feedbackTurnId=saved ? saved.feedbackTurnId : binding.feedbackTurnId;
  if(isOriginalStudyReview(s)){
    answerText=s.initialAnswer.reason;
    if(feedbackTurnId){
      const result=readCompletedStudyStep(repo,ctx,feedbackTurnId,'first-feedback');
      if(result.proof.userMessageId!==s.firstAnswerMessageId)fail('在线判读和归档首答不一致。');
      readStudySourceRefs(repo,ctx,result.proof.sourceRefs);
      assessment=result.study.feedback;
    }else if(s.caseId==='rain-barrel-evidence'){
      assessment=originalEvidence(s.initialAnswer);origin='original-rubric';
    }
  }else{
    answerText=s.userAnswer||'';
    if(s.explanationTurnId){
      const result=readCompletedStudyStep(repo,ctx,s.explanationTurnId,'explain');
      if(result.study.answerMessageId!==s.answerMessageId)fail('解析和归档作答不一致。');
      if(result.proof.reading) {
        if(result.study.exerciseTurnId!==s.exerciseTurnId || s.answerMessageId!=='study:independent:'+s.exerciseTurnId)
          fail('阅读出处须关联本题练习和本人的独立首答。');
        reading=readPracticeReading(repo,ctx,result.proof.reading);
      }
      readStudySourceRefs(repo,ctx,result.proof.sourceRefs);
      sourceRefs=normalizeStudySourceRefs(result.proof.sourceRefs);
      assessment=result.study.feedback;
    }
  }
  if(!assessment || !['independent','evidence-needed','uncertain'].includes(assessment.decision) ||
    !present(assessment.quote,8000)||!answerText.includes(assessment.quote)||!present(assessment.reason,2000)){
    assessment={decision:'uncertain',quote:'',reason:'尚缺少可回到独立首答的判读，保留原安排。'};
    origin='unverified';
  }
  const sources=readStudySourceRefs(repo,ctx,sourceRefs).map(archiveStudySource);
  if(repo.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='study_memory'").get()){
    const revision=repo.db.prepare('SELECT forgotten,version,data FROM study_memory WHERE '+planSql+' AND id=?')
      .get(...scope,planId,'review:'+reviewId);
    if(revision?.forgotten)fail('此作答已忘掉。','STUDY_PLAN_REVIEW_MISSING',404);
    if(revision){
      const corrected=JSON.parse(revision.data);
      if(corrected.origin==='learner-correction'){
        assessment={decision:corrected.decision==='irrelevant'?'uncertain':corrected.decision,quote:corrected.quote,reason:corrected.reason};
        origin=corrected.origin;
      }
    }
  }
  return {taskId,reviewId,chatId:s.chatId,questionId:s.questionId,origin,...assessment,feedbackTurnId:feedbackTurnId||null,sourceRefs,sources,...(reading&&{reading})};
}
function showPlan(repo,scope,plan) {
  let evidence=null;
  if(plan.evidence?.memoryRefs)evidence=confirmedMemory(repo,scope,plan);
  else if(plan.evidence){
    try{evidence=readPlanEvidence(repo,scope,plan.planId,plan.evidence.taskId,plan.evidence.reviewId,plan.evidence);}
    catch(error){
      if(!(error instanceof StudyEvidenceError || error instanceof ServiceError))throw error;
      evidence={decision:'uncertain',origin:'unverified',quote:'',reason:'这项作答或来源已不可用。',sources:[]};
    }
  }
  const {recordVersions,...publicPlan}=plan;
  return {...publicPlan,evidence,bindings:readBindings(repo,scope,plan.planId)};
}
function planBasis(repo,goalId,tasks) {
  const versions={};
  for(const [type,id] of [['weekGoals',goalId],...tasks.flatMap(task=>[['tasks',task.taskId],['schedules',idFor(task.taskId,'calendar')]])])
    versions[id]=repo.record(type,id)?.revision||0;
  return versions;
}
function propose(repo,scope,body) {
  const {week,taskId,reviewId}=body;
  const goal=typeof body.goal==='string'?body.goal.trim():'';
  if(!present(goal,350))fail('请写下 350 字以内的学习目标。');
  checkWeek(week);
  const slots=cleanSlots(body.slots,week);
  const planId=body.planId??randomUUID();
  if(!isStudyId(planId))fail('无效的计划编号。');
  const old=readPlan(repo,scope,planId);
  if((body.expectedVersion??0)!==(old?.version||0)||old&&old.week!==week)
    fail('这份计划已变化，请重新打开最新版本。','STUDY_PLAN_CHANGED',409);
  if(!old&&!slots.length)fail('请先给出至少一个可用时段。');
  const previous=old?.tasks||[], goalId=idFor(...scope,planId,'goal');
  const versions=planBasis(repo,goalId,previous);
  if(old && old.recordVersions && fingerprint(old.recordVersions)!==fingerprint(versions)){
    // Calendar or task CRUD may have altered the same information outside the planner.
    // Avoid silently resurrecting removed work or overwriting the learner's changes.
    if(!body.basis && body.requestId)fail('周计划里有手动修改，请重新预览再确认。','STUDY_PLAN_CHANGED',409);
  }
  const previousTasks=previous.map(task=>{
    const record=repo.record('tasks',task.taskId);
    return record && !record.deletedAt ? {...task,title:record.title} : task;
  });
  let tasks=slots.flatMap((slot,index)=>{
    const key=slotKey(slot);
    const prior=previousTasks.find(task=>slotKey(task)===key);
    if(prior){
      const record=repo.record('tasks',prior.taskId);
      if(!record||record.deletedAt)return [];
      const storedSlot=old?.slots?.find(item=>slotKey(item)===key);
      const previousCeiling=storedSlot?.minutes??prior.minutes;
      const minutes=slot.minutes>previousCeiling?slot.minutes:Math.min(prior.minutes,slot.minutes);
      return [{...prior,minutes}];
    }
    if(old?.slots.some(item=>slotKey(item)===key))return []; // explicit rejection
    return [{taskId:idFor(...scope,planId,key),...slot,title:suggestedTitle(goal,index)}];
  });
  let evidence=null;
  if(taskId || reviewId){
    if(!old || !previous.some(task=>task.taskId===taskId))fail('作答需要来自原计划的一项任务。');
    evidence=readPlanEvidence(repo,scope,planId,taskId,reviewId);
    const attempted=previous.find(task=>task.taskId===taskId);
    const next=tasks.find(task=>slotKey(task)>slotKey(attempted));
    setNextPractice(next,goal,evidence);
  }
  if(body.memoryTaskId){
    const attempted=previous.find(task=>task.taskId===body.memoryTaskId);
    if(!old || !attempted || taskId || reviewId)fail('请选择原计划里的一项练习。');
    const memory=queryStudyMemory(repo,scope,old,{intent:'adjust',taskId:attempted.taskId});
    evidence={...memory,memoryTaskId:attempted.taskId};
    const next=tasks.find(task=>slotKey(task)>slotKey(attempted));
    setNextPractice(next,goal,evidence,old);
  }
  const basis=fingerprint({versions,evidence});
  if(body.basis && body.basis!==basis)fail('周目标、日历或作答依据已变化，请重新生成建议。','STUDY_PLAN_CHANGED',409);
  return {planId,week,goal,version:old?.version||0,goalId,slots,tasks,previousTasks,basis,evidence,
    bindings:old?readBindings(repo,scope,planId):[],previousEvidence:old?.evidence||null};
}
function confirmedTasks(rows,plan) {
  if(!Array.isArray(rows)||rows.length>plan.tasks.length)fail('请选择要确认的任务。');
  const seen=new Set();
  const tasks=rows.map(row=>{
    const proposal=plan.tasks.find(task=>task.taskId===row?.taskId);
    const slot=proposal&&plan.slots.find(item=>slotKey(item)===slotKey(proposal));
    if(!slot || seen.has(row.taskId)||row.date!==slot.date||row.time!==slot.time||!present(row.title,1000)||
      !Number.isInteger(row.minutes)||row.minutes<1||row.minutes>slot.minutes)fail('任务须属于本次建议；这个时段最多 '+slot.minutes+' 分钟，请把练习分钟改成 1 至 '+slot.minutes+'。');
    seen.add(row.taskId);
    return {...proposal,title:row.title.trim(),minutes:row.minutes};
  });
  return tasks.sort((a,b)=>slotKey(a).localeCompare(slotKey(b)));
}
function writeEntity(repo,deviceId,type,id,payload){
  const old=repo.record(type,id);
  if(!payload && (!old||old.deletedAt))return;
  if(payload && old&&!old.deletedAt && Object.entries(payload).every(([key,val])=>fingerprint(old[key]??null)===fingerprint(val)))return;
  const action=!payload?'delete':!old?'create':old.deletedAt?'restore':'patch';
  const command={opId:randomUUID(),deviceId,clientSeq:0,baseRevision:old?.revision||0,entityType:type,entityId:id,
    occurredAt:new Date().toISOString(),action,payload:action==='restore'?{}:(payload||{})};
  const receipt=repo.applyInside(command,deviceId);
  if(receipt.status!=='applied')fail(receipt.error?.message||'周计划与现有记录冲突。','STUDY_PLAN_WRITE_FAILED',409);
  if(action==='restore')writeEntity(repo,deviceId,type,id,payload);
}
function confirm(repo,scope,body){
  if(!isStudyId(body.requestId)||!isStudyId(body.planId))fail('确认计划需要原建议编号和本次提交编号。');
  const [deviceId]=scope, digest=fingerprint(body);
  const prior=repo.db.prepare('SELECT digest,plan_id FROM study_plan_requests WHERE '+scopeSql+' AND request_id=?').get(...scope,body.requestId);
  if(prior){
    if(prior.digest!==digest)fail('此确认编号已用于另一份内容。','STUDY_PLAN_REQUEST_REUSED',409);
    return showPlan(repo,scope,readPlan(repo,scope,prior.plan_id));
  }
  const {basis,previousEvidence,bindings,...p}=propose(repo,scope,body);
  if(p.evidence?.actionStatus==='needs-specific-step')
    fail('这次只核实了薄弱处，具体练法待补，已确认的日历保持原样。','STUDY_PLAN_NO_PRACTICE_ACTION',409);
  if(!p.version && !body.tasks?.length)fail('还没有接受任何任务。可以取消这份建议。');
  const tasks=confirmedTasks(body.tasks,p);
  if(p.evidence?.decision==='uncertain' && (body.reviewId||body.memoryTaskId) && tasks.some(task=>{
    const old=p.previousTasks.find(row=>row.taskId===task.taskId);return old&&old.title!==task.title;
  }))fail('判断仍待核，本次保留原任务。可另行手动修改计划。');
  const daily=Array(7).fill(0);
  for(const task of tasks)daily[weekDayIndex(p.week,task.date)]+=task.minutes;
  writeEntity(repo,deviceId,'weekGoals',p.goalId,{title:p.goal,weekStartDate:p.week,dailyMinutes:daily,subjectMinutes:{}});
  for(const task of p.previousTasks){
    if(tasks.some(item=>item.taskId===task.taskId))continue;
    const current=repo.record('tasks',task.taskId);
    if(!current?.completed)writeEntity(repo,deviceId,'tasks',task.taskId,null);
    writeEntity(repo,deviceId,'schedules',idFor(task.taskId,'calendar'),null);
  }
  for(const task of tasks){
    const description=task.time+' · '+task.minutes+' 分钟';
    const previous=p.previousTasks.find(row=>row.taskId===task.taskId);
    const current=repo.record('tasks',task.taskId);
    // Reconfirming the same weekly duration preserves the task's individual setting.
    const plannedMinutes=previous?.minutes===task.minutes&&current?.plannedMinutes!==undefined?current.plannedMinutes:task.minutes;
    writeEntity(repo,deviceId,'tasks',task.taskId,{title:task.title,scheduledDate:task.date,description,plannedMinutes,weekGoalId:p.goalId});
    writeEntity(repo,deviceId,'schedules',idFor(task.taskId,'calendar'),{title:task.title,scheduledDate:task.date,time:task.time,note:description});
  }
  const plan={...p,tasks,evidence:p.evidence?.memoryTaskId ? {memoryTaskId:p.evidence.memoryTaskId,
    memoryRefs:p.evidence.records.map(({id,version})=>({id,version}))}:p.evidence?{taskId:p.evidence.taskId,reviewId:p.evidence.reviewId,
    sourceRefs:p.evidence.sourceRefs,feedbackTurnId:p.evidence.feedbackTurnId}:previousEvidence,
    version:p.version+1,confirmedAt:new Date().toISOString(),recordVersions:planBasis(repo,p.goalId,tasks)};
  repo.db.prepare('INSERT INTO study_plans VALUES(?,?,?,?,?) ON CONFLICT(device_id,epoch,plan_id) DO UPDATE SET data=excluded.data')
    .run(...scope,p.planId,p.week,JSON.stringify(plan));
  repo.db.prepare('INSERT INTO study_plan_requests VALUES(?,?,?,?,?)').run(...scope,body.requestId,p.planId,digest);
  return showPlan(repo,scope,plan);
}
function weekDayIndex(week,date){return Math.round((Date.parse(date)-Date.parse(week))/86400000);}
function bind(repo,scope,body){
  const {planId,taskId,chatId,questionId}=body;
  if(![planId,taskId,chatId,questionId].every(isStudyId))fail('题目或任务编号无效。');
  const plan=readPlan(repo,scope,planId);
  if(!plan?.tasks.some(t=>t.taskId===taskId))fail('找不到这个体验档里的计划任务。','STUDY_PLAN_TASK_MISSING',404);
  const ctx={deviceId:scope[0],serverEpoch:scope[1],chatId,questionId};
  readStudyQuestion(repo,ctx);
  const prior=repo.db.prepare('SELECT * FROM study_plan_bindings WHERE '+scopeSql+' AND question_id=?').get(...scope,questionId);
  if(prior && (prior.plan_id!==planId||prior.task_id!==taskId||prior.chat_id!==chatId))
    fail('这道题已经关联了另一项任务。','STUDY_PLAN_QUESTION_BOUND',409);
  const data=prior?JSON.parse(prior.data):{sourceRefs:[]};
  if(body.sourceRefs!==undefined){
    const refs=normalizeStudySourceRefs(body.sourceRefs);
    readStudySourceRefs(repo,ctx,refs);
    data.sourceRefs=refs;
  }
  if(body.feedbackTurnId!==undefined){
    const turn=readCompletedStudyStep(repo,ctx,body.feedbackTurnId,'first-feedback');
    readStudySourceRefs(repo,ctx,turn.proof.sourceRefs);
    data.feedbackTurnId=body.feedbackTurnId;
  }
  repo.db.prepare('INSERT INTO study_plan_bindings VALUES(?,?,?,?,?,?,?) ON CONFLICT(device_id,epoch,question_id) DO UPDATE SET data=excluded.data')
    .run(...scope,planId,taskId,chatId,questionId,JSON.stringify(data));
  return {planId,taskId,chatId,questionId,sources:projectedSources(repo,ctx,data.sourceRefs)};
}
export async function handleStudyPlans({route,request,response,repository:repo,device,url,json,jsonBody,scheduleBackup}){
  prepareStudyPlans(repo.db);
  const scope=scopeOf(device.deviceId,repo.getMeta('serverEpoch'));
  if(route==='/study/plans/choices' && request.method==='GET'){
    const week=url.searchParams.get('week');
    if(week!==null)checkWeek(week);
    const plans=repo.db.prepare("SELECT plan_id AS planId,week,json_extract(data,'$.goal') AS goal FROM study_plans WHERE "+scopeSql+
      (week===null?'':' AND week=?')+' ORDER BY week DESC,rowid DESC').all(...scope,...(week===null?[]:[week]));
    return json(response,200,{plans});
  }
  const reviewLink=route.match(/^\/study\/plans\/for-review\/([a-zA-Z0-9:_-]{1,160})$/);
  if(reviewLink && request.method==='GET'){
    const record=repo.record('reviews',reviewLink[1]), s=record?.snapshot;
    if(record && !record.deletedAt && isStudyQuestionReview(s)){
      const binding=repo.db.prepare('SELECT * FROM study_plan_bindings WHERE '+scopeSql+' AND chat_id=? AND question_id=?')
        .get(...scope,s.chatId,s.questionId);
      if(binding){
        const plan=readPlan(repo,scope,binding.plan_id);
        if(plan)return json(response,200,{planId:plan.planId,taskId:binding.task_id,version:plan.version,week:plan.week});
      }
    }
    fail('这份复盘没有关联本档的周计划。','STUDY_PLAN_NOT_FOUND',404);
  }
  if(route==='/study/plans' && request.method==='GET'){
    const week=url.searchParams.get('week');checkWeek(week);
    const rows=repo.db.prepare('SELECT data FROM study_plans WHERE '+scopeSql+' AND week=? ORDER BY rowid DESC').all(...scope,week);
    return json(response,200,{plans:rows.map(row=>showPlan(repo,scope,JSON.parse(row.data)))});
  }
  if(request.method!=='POST')fail('不支持此项操作。','METHOD_NOT_ALLOWED',405);
  const body=await jsonBody(request,125000);
  repo.assertEpoch(body.serverEpoch);
  if(scope[1]!==body.serverEpoch)fail('体验档已经变化，请重新打开。','EPOCH_CHANGED',409);
  if(route==='/study/plans/preview'){
    const {previousEvidence,...plan}=propose(repo,scope,body);return json(response,200,plan);
  }
  if(route==='/study/plans/bind')return json(response,200,repo.transaction(()=>bind(repo,scope,body)));
  if(route==='/study/plans/confirm'){
    const result=repo.transaction(()=>confirm(repo,scope,body));
    scheduleBackup();return json(response,200,result);
  }
  fail('学习计划接口不存在。','NOT_FOUND',404);
}
export function seedConfirmedStudyPlan(repo,deviceId,{week,goal,slots}){
  prepareStudyPlans(repo.db);
  const epoch=repo.getMeta('serverEpoch');
  const scope=scopeOf(deviceId,epoch);
  const existing=repo.db.prepare('SELECT 1 FROM study_plans WHERE '+scopeSql+' AND week=? LIMIT 1').get(...scope,week);
  if(existing)return null;
  return repo.transaction(()=>{
    const again=repo.db.prepare('SELECT 1 FROM study_plans WHERE '+scopeSql+' AND week=? LIMIT 1').get(...scope,week);
    if(again)return null;
    const preview=propose(repo,scope,{week,goal,slots,serverEpoch:epoch});
    return confirm(repo,scope,{
      planId:preview.planId,
      requestId:`judge-seed:${deviceId}:${week}`,
      week,goal,slots,
      tasks:preview.tasks,
      expectedVersion:0,
      basis:preview.basis,
      serverEpoch:epoch,
    });
  });
}

