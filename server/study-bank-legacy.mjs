import {createHash} from 'node:crypto';
import {isOriginalStudyReview,isStudyQuestionReview,originalStudyAnswerText} from '../shared/study-review.mjs';
import {studyCase,originalTransferExercise} from './study-original.mjs';
import {committedStudyMessage,StudyEvidenceError} from './study-evidence.mjs';
import {getStudyTurn} from './study-turns.mjs';

function hasTable(repo,name) {
  return !!repo.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
}
function displayPrompt(prompt,choices) {
  if(!prompt) return '';
  return [prompt,...(choices||[]).map(choice=>choice.id+'. '+choice.text)].join('\n');
}

// Project current records on demand so editing the bank never revives a deleted source or answer.
export function listLegacyQuestions(repo,deviceId,epoch) {
  repo.assertEpoch(epoch);
  const owned=hasTable(repo,'study_questions')
    ? repo.db.prepare('SELECT chat_id,question_id,op_id FROM study_questions WHERE device_id=? AND epoch=?').all(deviceId,epoch) : [];
  const key=(chat,id)=>JSON.stringify([chat,id]);
  const bound=new Set(owned.map(row=>key(row.chat_id,row.question_id)));
  const rows=new Map();
  const archived=new Set();
  const record=(scope,identity,body)=>{
    const id='legacy:'+createHash('sha256').update(JSON.stringify([scope,identity])).digest('hex').slice(0,40);
    rows.set(id,{id,origin:'legacy',sourceLabel:'已有练习',referenceIds:[],modelAllowed:false,
      type:'待分类',subject:'待分类',remark:'',mark:'unmarked',version:1,...body});
  };
  const ownedReview=repo.db.prepare(`SELECT 1 FROM operations o,json_each(o.json,'$.changed') c
    WHERE o.device_id=? AND c.value ->> '$.entityType'='reviews'
    AND c.value ->> '$.record.id'=? AND c.value ->> '$.record.revision'=1 LIMIT 1`);
  for(const row of repo.db.prepare("SELECT json FROM records WHERE type='reviews' AND json_extract(json,'$.snapshot.kind') IN ('study-question','study-question-original')").iterate()) {
    const review=JSON.parse(row.json);
    const {chatId,questionId}=review.snapshot;
    const scope=key(chatId,questionId);
    if(!bound.has(scope) && !ownedReview.get(deviceId,review.id)) continue;
    const snap=repo.publicRecord('reviews',review,deviceId);
    const shot=snap?.snapshot;
    if(!isStudyQuestionReview(shot)) continue;
    const original=isOriginalStudyReview(shot);
    const target=original?'first':(shot.exerciseTurnId||'self');
    archived.add(key(scope,target));
    if(original && shot.exerciseTurnId) archived.add(key(scope,shot.exerciseTurnId));
    if(snap.deletedAt || repo.record('chats',chatId)?.deletedAt || repo.record('messages',questionId)?.deletedAt ||
       shot.sourceStatus==='revoked' || shot.readingStatus==='revoked') continue;
    const dates={createdAt:snap.createdAt,updatedAt:snap.updatedAt,reviewId:snap.id};
    if(original) {
      if(!repo.record('messages',shot.firstAnswerMessageId)?.deletedAt)
        record(scope,'first',{...dates,prompt:displayPrompt(shot.questionText,shot.questionChoices),
          answer:originalStudyAnswerText(shot.initialAnswer.option,shot.initialAnswer.reason)});
      if(shot.exerciseTurnId && !repo.record('messages',shot.answerMessageId)?.deletedAt)
        record(scope,shot.exerciseTurnId,{...dates,remark:snap.text||'',prompt:displayPrompt(shot.exercise.prompt,shot.exercise.choices),
          answer:originalStudyAnswerText(shot.exerciseAnswer.option,shot.exerciseAnswer.reason)});
    }else if(shot.userAnswer && (!shot.answerMessageId || !repo.record('messages',shot.answerMessageId)?.deletedAt)){
      record(scope,target,{...dates,remark:snap.text||'',prompt:displayPrompt(shot.exercise?.prompt||shot.questionText,shot.exercise?.choices),answer:shot.userAnswer});
    }
  }
  const transferLookup=hasTable(repo,'study_original_turns') && repo.db.prepare(
    'SELECT turn_id FROM study_original_turns WHERE device_id=? AND epoch=? AND chat_id=? AND question_id=?');
  const independentLookup=hasTable(repo,'ai_study_turns') && repo.db.prepare(`SELECT t.turn_id FROM ai_study_turns t
    JOIN records a ON a.type='messages' AND a.id='study:independent:'||t.turn_id
    WHERE t.device_id=? AND t.epoch=? AND t.chat_id=? AND t.status='completed'
    AND json_extract(t.result_json,'$.study.questionId')=? AND json_extract(t.result_json,'$.study.kind')='exercise'`);
  const creation=repo.db.prepare(`SELECT o.op_id FROM operations o,json_each(o.json,'$.changed') change
    WHERE o.device_id=? AND change.value ->> '$.entityType'='messages' AND change.value ->> '$.record.id'=?
    AND change.value ->> '$.record.revision'=1 LIMIT 1`);
  for(const {chat_id:chatId,question_id:questionId,op_id:parentOp} of owned){
    const scope=key(chatId,questionId);
    function submitted(id,op=creation.get(deviceId,id)?.op_id){
      if(!op)return null;
      try{return committedStudyMessage(repo,{deviceId,chatId},id,op);}
      catch(error){if(error instanceof StudyEvidenceError)return null;throw error;}
    }
    const parent=submitted(questionId,parentOp);
    if(!parent)continue;
    function fromMessage(identity,answer,prompt) {
      if(answer && prompt && !archived.has(key(scope,identity)))
        record(scope,identity,{prompt,answer:answer.content,createdAt:answer.createdAt,updatedAt:answer.updatedAt});
    }
    if(parent.content===studyCase.questionText) {
      fromMessage('first',submitted('study:first:'+questionId),displayPrompt(parent.content,studyCase.choices));
      const transfers=transferLookup?transferLookup.all(deviceId,epoch,chatId,questionId):[];
      for(const {turn_id:id} of transfers) {
        fromMessage(id,submitted('study:practice:'+id),displayPrompt(originalTransferExercise.prompt,originalTransferExercise.choices));
      }
    }
    if(!independentLookup) continue;
    for(const {turn_id:id} of independentLookup.all(deviceId,epoch,chatId,questionId)) {
      if(archived.has(key(scope,id))) continue;
      try{
        const step=getStudyTurn(repo,deviceId,id,epoch)?.study;
        if(step?.exercise && step.sourceStatus!=='revoked')
          fromMessage(id,submitted('study:independent:'+id),displayPrompt(step.exercise.prompt,step.exercise.choices));
      }catch(error){if(![401,403,404,409,422].includes(error.status)) throw error;}
    }
  }
  return [...rows.values()];
}
