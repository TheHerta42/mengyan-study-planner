import {
  isOriginalStudyReview, isStudyQuestionReview, validateStudyReviewArchive, validateStudyReviewReferences,
} from '../shared/study-review.mjs';
import {validDate} from '../shared/domain.mjs';
import {projectStudyReviewSources, projectReviewReading, resolveStudyReviewEvidence} from './study-evidence.mjs';
import {resolveOriginalStudyReview} from './study-original.mjs';

const creationFields = ['title', 'text', 'periodStart', 'periodEnd', 'snapshot'];
const editableFields = ['title', 'text'];

function reject(message, code = 'STUDY_REVIEW_INVALID') {
  throw Object.assign(new Error(message), {code});
}

function keysFor(payload, fields) {
  return !!payload && typeof payload === 'object' && !Array.isArray(payload) &&
    Object.keys(payload).every(key => fields.includes(key));
}

function checkAuthoredFields(payload) {
  for (const [field, limit] of [['title', 1000], ['text', 20000]]) {
    if (Object.hasOwn(payload, field) &&
        (typeof payload[field] !== 'string' || !payload[field].trim() || payload[field].length > limit)) {
      reject(field === 'title' ? '请填写不超过 1000 字的复盘标题。' : '请填写不超过 20000 字的本人复盘。');
    }
  }
}

export function prepareStudyReviewCommand(repository, command, current, deviceId) {
  if (command.entityType !== 'reviews') return command;
  const payload = command.payload;
  const studyReview = isStudyQuestionReview(current?.snapshot);
  const studyRequest = isStudyQuestionReview(payload?.snapshot);
  if (!studyReview && !studyRequest) return command;

  if (command.action === 'patch' && studyReview) {
    if (!keysFor(payload, editableFields) || !Object.keys(payload).length) {
      reject('修改错题复盘只能提交标题与本人复盘，题目、作答和出处由原记录固定。', 'STUDY_REVIEW_PROVENANCE_FIXED');
    }
    checkAuthoredFields(payload);
    return command;
  }
  if (studyReview && ['delete', 'restore'].includes(command.action) &&
      (payload == null || keysFor(payload, []))) return command;
  if (command.action !== 'create' || !studyRequest || !keysFor(payload, creationFields)) {
    reject('错题复盘必须通过确认后的新记录保存。', 'STUDY_REVIEW_PROVENANCE_FIXED');
  }

  checkAuthoredFields(payload);
  if (!Object.hasOwn(payload, 'title') || !Object.hasOwn(payload, 'text') ||
      !validDate(payload.periodStart) || !validDate(payload.periodEnd) || payload.periodStart > payload.periodEnd) {
    reject('错题复盘缺少标题、本人复盘或有效日期。');
  }
  const refs = payload.snapshot;
  validateStudyReviewReferences(refs);
  const context = {...refs, deviceId, serverEpoch: repository.getMeta('serverEpoch')};
  if (isOriginalStudyReview(refs)) {
    const snapshot = {...refs, ...resolveOriginalStudyReview(repository,context,payload.text)};
    validateStudyReviewArchive(snapshot);
    return {...command,payload:{...payload,snapshot}};
  }
  const {chatId, questionId, exerciseTurnId, answerMessageId, explanationTurnId, manualAnswer} = refs;
  const {questionText, exercise, userAnswer, aiAnalysis, sources} = resolveStudyReviewEvidence(repository,context);
  const snapshot = {
    kind: 'study-question', schemaVersion: 1, chatId, questionId,
    ...(exerciseTurnId ? {exerciseTurnId} : {}), ...(answerMessageId ? {answerMessageId} : {}),
    ...(explanationTurnId ? {explanationTurnId} : {}),
    questionText, exercise, userAnswer: manualAnswer ?? userAnswer, aiAnalysis, sources,
  };
  validateStudyReviewArchive(snapshot);
  return {...command, payload: {...payload, snapshot}};
}

export function publicStudyReview(repository, type, record, deviceId) {
  return type === 'reviews' && isStudyQuestionReview(record?.snapshot) && !isOriginalStudyReview(record.snapshot)
    ? projectReviewReading(repository,projectStudyReviewSources(repository, record),deviceId) : record;
}
