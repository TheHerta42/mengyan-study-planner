import {randomUUID} from 'node:crypto';
import {originalStudyAnswerText} from '../shared/study-review.mjs';
import {committedStudyMessage, readStudyQuestion, StudyEvidenceError} from './study-evidence.mjs';

const author = '梦研项目组';
const license = '项目组原创，授权随包展示及在本机复盘中留存。';
const studyCase = {
  caseId: 'rain-barrel-evidence',
  caseVersion: '2',
  title: '雨水桶为什么收到了更多水？',
  author, license,
  questionText: '学校用一只雨水桶记录降雨。第一次，桶放在有屋檐的走廊里，水面升了 2 厘米。第二次，老师把同一只桶搬到没有遮挡的院子里，水面升了 11 厘米。院里的雨量计显示两次降雨量相同，两次桶都没有装满。小雨说，屋檐遮住了一部分雨。小禾说，这只桶第二次的容量更大。哪种解释有更直接的依据？',
  choices: [
    {id:'A', text:'屋檐遮住了一部分雨。'},
    {id:'B', text:'这只雨水桶第二次的容量更大。'},
  ],
};

const resources = [
  {
    sourceKind:'local-original', resourceId:'rain-barrel-observation', version:'1', author, license,
    title:'解释一 · 先圈出真正改变的条件',
    excerpt:'把题干分成「不变的条件」和「变了的条件」。同一只桶、同样的降雨量，以及两次都没装满，都是不变的条件。变的是桶上方有没有屋檐。位置改变后，露天的桶接到了更多雨，直接支持遮挡解释。仅从这两次观察，还不能估算屋檐遮住了多少雨。',
  },
  {
    sourceKind:'local-original', resourceId:'rain-barrel-check-alternative', version:'1', author, license,
    title:'解释二 · 用另一种说法反查题干',
    excerpt:'假如「容量变大」解释成立，应看到换桶、换内部结构，或第一次达到容量上限；题干没有这样的线索。同一只桶两次都有剩余空间，水位的高低只能说明这回收到了多少水。比较两种说法时，找出哪种说法能同时解释观察结果和没有改变的条件。',
  },
];

const exercise = {
  prompt:'图书馆把同一只还书箱从露天台阶搬到有顶棚的门厅。两场雨的降雨量、还书人数和书本数都相同。搬动前有 6 本书的封面被打湿，搬动后没有书被打湿。两个地方都能从正门投书。哪个解释有更直接的依据？',
  choices:[
    {id:'A', text:'这场雨里前来还书的人少了。'},
    {id:'B', text:'顶棚把雨挡在了还书箱外。'},
  ],
};

const authorAnalysis = '参考选择 B。还书人数和书本数相同，排除了「还书的人少了，所以湿书少」这个推断。同一只箱移到了有顶棚的门厅，降雨量相同，湿书却从 6 本降到 0。把移入有顶处这项改变和湿书数量这项观察连起来，才解释了 B 的依据。若只写「门厅更方便还书」，还没有指出哪一条证据能解释湿书减少。';
export {studyCase, exercise as originalTransferExercise};
const stageFields = {
  followup:['decision','text'], sources:[], resource:['resourceId'], exercise:[], analysis:['exerciseTurnId','answerMessageId','answerMessageOpId'],
};
const commonFields = ['stage','caseId','caseVersion','chatId','questionId','serverEpoch','firstAnswerMessageId','firstAnswerMessageOpId'];
const prepared = new WeakSet();

function reject(message, code = 'STUDY_ORIGINAL_INVALID', status = 422) {
  throw new StudyEvidenceError(message,code,status);
}

function prepareOriginalTurns(repository) {
  if (prepared.has(repository.db)) return;
  repository.db.exec(`CREATE TABLE IF NOT EXISTS study_original_turns(
    device_id TEXT NOT NULL, epoch TEXT NOT NULL, chat_id TEXT NOT NULL, question_id TEXT NOT NULL,
    case_id TEXT NOT NULL, case_version TEXT NOT NULL, first_answer_op_id TEXT NOT NULL, turn_id TEXT NOT NULL UNIQUE,
    PRIMARY KEY(device_id,epoch,chat_id,question_id,case_id,case_version,first_answer_op_id)
  );
  CREATE TABLE IF NOT EXISTS study_original_feedback(
    device_id TEXT NOT NULL, epoch TEXT NOT NULL, chat_id TEXT NOT NULL, question_id TEXT NOT NULL,
    case_id TEXT NOT NULL, case_version TEXT NOT NULL, first_answer_op_id TEXT NOT NULL,
    decision TEXT NOT NULL, text TEXT NOT NULL, analysis_opened INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(device_id,epoch,chat_id,question_id,case_id,case_version,first_answer_op_id)
  )`);
  prepared.add(repository.db);
}

const turnScope = ({deviceId,serverEpoch,chatId,questionId,caseId,caseVersion,firstAnswerMessageOpId}) =>
  [deviceId,serverEpoch,chatId,questionId,caseId,caseVersion,firstAnswerMessageOpId];

function checkAnswer(repository, context, {id, expectedId, opId, choices}) {
  if (id !== expectedId) reject('此作答必须关联当前题目及其练习。','STUDY_ORIGINAL_ANSWER_MISMATCH');
  const row = committedStudyMessage(repository,context,id,opId);
  const match = /^选择 ([A-Z])\n理由\n([\s\S]+)$/.exec(row.content);
  if (row.status !== 'sent' || !match || !choices.some(choice=>choice.id===match[1]) ||
      !match[2].trim() || match[2].length > 8000 || row.content !== originalStudyAnswerText(match[1],match[2])) {
    reject('请提交本轮的选项和理由。','STUDY_ORIGINAL_ANSWER_REQUIRED');
  }
  return {option:match[1],reason:match[2]};
}

function readFirstAnswer(repository, context) {
  if (context.caseId !== studyCase.caseId || !['1',studyCase.caseVersion].includes(context.caseVersion)) {
    reject('找不到该版本的原创案例。','STUDY_ORIGINAL_CASE_NOT_FOUND',404);
  }
  const question = readStudyQuestion(repository,context);
  if (question.content !== studyCase.questionText) reject('这份初答应关联对应的原创题面。','STUDY_ORIGINAL_QUESTION_MISMATCH');
  return checkAnswer(repository,context,{
    id:context.firstAnswerMessageId, expectedId:`study:first:${context.questionId}`,
    opId:context.firstAnswerMessageOpId, choices:studyCase.choices,
  });
}

function readExerciseTurn(repository, context) {
  return repository.db.prepare(`SELECT turn_id FROM study_original_turns WHERE
    device_id=? AND epoch=? AND chat_id=? AND question_id=? AND case_id=? AND case_version=? AND first_answer_op_id=?`)
    .get(...turnScope(context))?.turn_id;
}

function issueExercise(repository, context) {
  prepareOriginalTurns(repository);
  return repository.transaction(()=>{
    readFirstAnswer(repository,context);
    const prior = readExerciseTurn(repository,context);
    const exerciseTurnId = prior || randomUUID();
    if (!prior) repository.db.prepare('INSERT INTO study_original_turns VALUES (?,?,?,?,?,?,?,?)')
      .run(...turnScope(context),exerciseTurnId);
    return {exerciseTurnId,exercise};
  });
}

function readPracticeAnswer(repository, context) {
  prepareOriginalTurns(repository);
  const turnId = readExerciseTurn(repository,context);
  if (!turnId || turnId !== context.exerciseTurnId) {
    reject('找不到本次已发出的迁移练习。','STUDY_ORIGINAL_EXERCISE_NOT_FOUND',404);
  }
  return checkAnswer(repository,context,{
    id:context.answerMessageId, expectedId:`study:practice:${turnId}`,
    opId:context.answerMessageOpId, choices:exercise.choices,
  });
}

const feedbackWhere = 'device_id=? AND epoch=? AND chat_id=? AND question_id=? AND case_id=? AND case_version=? AND first_answer_op_id=?';

function getFeedback(repository,context) {
  prepareOriginalTurns(repository);
  return repository.db.prepare(`SELECT decision,text,analysis_opened FROM study_original_feedback WHERE ${feedbackWhere}`)
    .get(...turnScope(context));
}

export function originalFirstAnswerForFeedback(repository,scope) {
  const answer = readFirstAnswer(repository,scope);
  const followup = getFeedback(repository,scope);
  if (!followup || scope.caseVersion !== studyCase.caseVersion) reject('请先保存补答或跳过追问。','STUDY_FOLLOWUP_PENDING',409);
  return {answer,choices:studyCase.choices,followup:{decision:followup.decision,text:followup.text}};
}

function saveFeedback(repository,context) {
  const {decision,text} = context;
  if (context.caseVersion !== studyCase.caseVersion || typeof text !== 'string' ||
      !((decision==='skipped' && text==='') || (decision==='answered' && text.trim() && text.length<=8000))) {
    reject('请写下补答，或者选择跳过。');
  }
  prepareOriginalTurns(repository);
  return repository.transaction(()=>{
    repository.db.prepare('INSERT OR IGNORE INTO study_original_feedback VALUES(?,?,?,?,?,?,?,?,?,0)')
      .run(...turnScope(context),decision,text);
    const saved = getFeedback(repository,context);
    return {decision:saved.decision,text:saved.text};
  });
}

export function resolveOriginalStudyReview(repository, context, correction) {
  const initialAnswer = readFirstAnswer(repository,context);
  const exerciseAnswer = readPracticeAnswer(repository,context);
  let feedback = {};
  if (context.caseVersion === studyCase.caseVersion) {
    const row = getFeedback(repository,context);
    if (context.schemaVersion!==3 || !row?.analysis_opened) reject('请先完成本题的追问或跳过，并看过作者解析。');
    feedback = {followup:{decision:row.decision,text:row.text},correctionAfterAnalysis:correction};
  }
  return {
    questionText:studyCase.questionText, questionChoices:studyCase.choices, exercise, initialAnswer, exerciseAnswer,
    analysisOrigin:'author', analysisAuthor:author, authorAnalysis, sources:resources, ...feedback,
  };
}

export async function handleStudyOriginalCase({route,request,response,repository,device,json,jsonBody}) {
  if (route !== '/study/original-case') reject('原创案例接口不存在。','NOT_FOUND',404);
  if (request.method === 'GET') return json(response,200,studyCase);
  if (request.method !== 'POST') reject('不支持此请求方法。','METHOD_NOT_ALLOWED',405);
  const body = await jsonBody(request,40000);
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.hasOwn(stageFields,body.stage) ||
      Object.keys(body).some(key=>!commonFields.includes(key)&&!stageFields[body.stage].includes(key))) {
    reject('原创案例需要有效阶段和本题的回执引用。');
  }
  const context = {...body,deviceId:device.deviceId};
  readFirstAnswer(repository,context);
  if (body.stage === 'followup') {
    return json(response,200,{followup:saveFeedback(repository,context),sources:resources.map(({excerpt,...source})=>source)});
  }
  if (context.caseVersion === studyCase.caseVersion && !getFeedback(repository,context)) {
    reject('请先保存本人补答，或选择跳过追问。','STUDY_FOLLOWUP_PENDING',409);
  }
  if (body.stage === 'exercise') return json(response,200,issueExercise(repository,context));
  if (body.stage === 'sources') return json(response,200,{sources:resources.map(({excerpt,...source})=>source)});
  if (body.stage === 'resource') {
    const resource = resources.find(item=>item.resourceId===body.resourceId);
    if (!resource) reject('此材料未登记在本题中。','STUDY_ORIGINAL_RESOURCE_NOT_FOUND',404);
    return json(response,200,resource);
  }
  readPracticeAnswer(repository,context);
  if (context.caseVersion === studyCase.caseVersion) {
    repository.db.prepare(`UPDATE study_original_feedback SET analysis_opened=1 WHERE ${feedbackWhere}`).run(...turnScope(context));
  }
  return json(response,200,{analysisOrigin:'author',analysisAuthor:author,authorAnalysis});
}
