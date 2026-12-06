const recordId = /^[a-zA-Z0-9:_-]{1,160}$/;
const questionFields = [
  'kind', 'schemaVersion', 'chatId', 'questionId', 'exerciseTurnId', 'answerMessageId', 'explanationTurnId',
];
const referenceFields = [...questionFields, 'answerMessageOpId', 'manualAnswer', 'sourceRefs'];
const archiveFields = [...questionFields, 'questionText', 'exercise', 'userAnswer', 'aiAnalysis', 'sources', 'sourceStatus', 'reading', 'readingStatus'];
const sourceReferenceFields = ['searchId', 'sourceId', 'version'];
const sourceArchiveFields = [
  ...sourceReferenceFields, 'canonicalUrl', 'originalUrl', 'title', 'author', 'retrievedAt', 'contentType', 'excerpt', 'simulated',
];
// These instructions are written by the project. A learner chooses one after reading the original.
export const readingMethods = [
  {method:'control-variables',label:'控制变量',
    action:'请写出一项保持相同的条件、刻意改变的条件，以及观察到的结果，再解释这些事实怎样支持你的选择。'},
  {method:'compare-explanations',label:'比较两种解释',
    action:'请指出两种解释各能说明什么，再用题中一条能区分它们的事实解释你的选择。'},
  {method:'check-denominator',label:'核对比例的分母',
    action:'请分别写出两组数据的分子与分母，再解释比较比例后是否支持题中的判断。'},
];
export const ORIGINAL_STUDY_REVIEW_KIND = 'study-question-original';
const originalIdentityFields = [
  'kind','schemaVersion','caseId','caseVersion','chatId','questionId',
  'firstAnswerMessageId','firstAnswerMessageOpId','exerciseTurnId','answerMessageId','answerMessageOpId',
];
const originalArchiveFields = [...originalIdentityFields,
  'questionText','questionChoices','exercise','initialAnswer','exerciseAnswer',
  'analysisOrigin','analysisAuthor','authorAnalysis','sources',
];
const localSourceFields = ['sourceKind','resourceId','version','title','author','license','excerpt'];

export const isOriginalStudyReview = value => value?.kind === ORIGINAL_STUDY_REVIEW_KIND;
export const isStudyQuestionReview = value => value?.kind === 'study-question' || isOriginalStudyReview(value);
export const originalStudyAnswerText = (option, reason) => `选择 ${option}\n理由\n${reason.trim()}`;

function requireReview(condition, message) {
  if (!condition) throw Object.assign(new Error(message), {code: 'STUDY_REVIEW_INVALID'});
}

function onlyFields(value, fields) {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => fields.includes(key));
}

const identifier = value => typeof value === 'string' && recordId.test(value);
const text = (value, limit) => typeof value === 'string' && value.length <= limit;
const writtenText = (value, limit) => text(value, limit) && Boolean(value.trim());

function validateQuestionFields(value, fields) {
  requireReview(onlyFields(value, fields) && value.kind === 'study-question' && value.schemaVersion === 1,
    '错题复盘结构或版本不受支持。');
  requireReview(identifier(value.questionId) && identifier(value.chatId), '错题复盘必须关联本人提交的原题。');
  requireReview(['exerciseTurnId', 'answerMessageId', 'explanationTurnId'].every(key =>
    value[key] == null || identifier(value[key])), '错题复盘的练习或作答编号不正确。');
  requireReview(!value.explanationTurnId || (value.exerciseTurnId && value.answerMessageId),
    '已生成的解析必须关联对应的练习和本人作答。');
}

function validateSources(sources, validateSource) {
  requireReview(Array.isArray(sources) && sources.length <= 8 && sources.every(validateSource),
    '错题复盘的来源或来源版本不正确。');
  requireReview(new Set(sources.map(source => source.sourceId)).size === sources.length,
    '错题复盘包含重复来源。');
}

function sourceReference(source) {
  return sourceReferenceFields.every(key => identifier(source[key]));
}

export function validateStudyReviewReferences(snapshot) {
  if (isOriginalStudyReview(snapshot)) return validateOriginalIdentity(snapshot, originalIdentityFields);
  validateQuestionFields(snapshot, referenceFields);
  if (snapshot.answerMessageOpId != null) {
    requireReview(snapshot.answerMessageId && identifier(snapshot.answerMessageOpId), '作答的原始操作编号无效。');
  }
  requireReview(!snapshot.answerMessageId || snapshot.answerMessageOpId || snapshot.explanationTurnId,
    '已提交的作答需要提供原始操作编号。');
  if (snapshot.manualAnswer != null) {
    requireReview(!snapshot.answerMessageId && writtenText(snapshot.manualAnswer, 20000),
      '请提供一份本人输入的作答，或关联已提交的作答。');
  }
  validateSources(snapshot.sourceRefs, source => onlyFields(source, sourceReferenceFields) && sourceReference(source));
}

function validArticleUrl(value) {
  if (!writtenText(value, 2048)) return false;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
}

function archiveSource(source) {
  return onlyFields(source, sourceArchiveFields) && sourceReference(source) &&
    validArticleUrl(source.canonicalUrl) && (source.originalUrl == null || validArticleUrl(source.originalUrl)) && writtenText(source.title, 1000) &&
    (source.author == null || text(source.author, 300)) &&
    text(source.retrievedAt, 80) && Number.isFinite(Date.parse(source.retrievedAt)) &&
    ['excerpt', 'full', 'metadata'].includes(source.contentType) &&
    (source.excerpt == null || (source.contentType !== 'metadata' && text(source.excerpt, 20000))) &&
    (source.simulated === undefined || typeof source.simulated === 'boolean');
}

function archivedExercise(exercise) {
  return onlyFields(exercise, ['prompt', 'choices']) && writtenText(exercise.prompt, 3000) && validChoices(exercise.choices);
}

function archivedOpenResponse(exercise) {
  return onlyFields(exercise, ['format', 'prompt', 'choices']) && exercise.format === 'open-response' &&
    writtenText(exercise.prompt, 3000) && Array.isArray(exercise.choices) && exercise.choices.length === 0;
}

function validChoices(choices) {
  return Array.isArray(choices) && choices.length >= 2 && choices.length <= 5 &&
    choices.every(choice => onlyFields(choice, ['id', 'text']) && writtenText(choice.id, 16) && writtenText(choice.text, 500)) &&
    new Set(choices.map(choice => choice.id)).size === choices.length;
}

function validateOriginalIdentity(snapshot, fields) {
  requireReview(onlyFields(snapshot,fields) && (snapshot.schemaVersion === 2 ||
    (snapshot.schemaVersion === 3 && snapshot.caseVersion === '2')) &&
    originalIdentityFields.slice(2).every(key=>identifier(snapshot[key])) &&
    snapshot.firstAnswerMessageId === `study:first:${snapshot.questionId}` &&
    snapshot.answerMessageId === `study:practice:${snapshot.exerciseTurnId}`,
  '原创复盘需提供同一案例、题目、初答和迁移作答的有效回执。');
}

function originalAnswer(answer, choices) {
  return onlyFields(answer,['option','reason']) && choices.some(choice=>choice.id===answer.option) &&
    writtenText(answer.reason,8000);
}

function localSource(source) {
  return onlyFields(source,localSourceFields) && source.sourceKind==='local-original' &&
    identifier(source.resourceId) && identifier(source.version) && writtenText(source.title,1000) &&
    writtenText(source.author,300) && writtenText(source.license,300) && writtenText(source.excerpt,20000);
}

function validateOriginalArchive(snapshot) {
  const hasFeedback = snapshot.schemaVersion===3;
  validateOriginalIdentity(snapshot,hasFeedback ? [...originalArchiveFields,'followup','correctionAfterAnalysis'] : originalArchiveFields);
  if (hasFeedback) {
    const answer = snapshot.followup;
    requireReview(onlyFields(answer,['decision','text']) && ((answer.decision==='skipped' && answer.text==='') ||
      (answer.decision==='answered' && writtenText(answer.text,8000))) && writtenText(snapshot.correctionAfterAnalysis,20000),
    '复盘中须分别记录追问状态和看过解析后的本人说明。');
  }
  requireReview(writtenText(snapshot.questionText,20000) && validChoices(snapshot.questionChoices) &&
    archivedExercise(snapshot.exercise), '原创复盘的题目或迁移练习无效。');
  requireReview(originalAnswer(snapshot.initialAnswer,snapshot.questionChoices) &&
    originalAnswer(snapshot.exerciseAnswer,snapshot.exercise.choices), '原创复盘须分别保存本人两次作答。');
  requireReview(snapshot.analysisOrigin==='author' && writtenText(snapshot.analysisAuthor,300) &&
    writtenText(snapshot.authorAnalysis,8000), '原创复盘的作者解析无效。');
  requireReview(Array.isArray(snapshot.sources) && snapshot.sources.length===2 && snapshot.sources.every(localSource) &&
    new Set(snapshot.sources.map(source=>source.resourceId)).size===snapshot.sources.length,
  '原创复盘的本地资源或版本无效。');
}

export function validateStudyReviewArchive(snapshot) {
  if (isOriginalStudyReview(snapshot)) return validateOriginalArchive(snapshot);
  validateQuestionFields(snapshot, archiveFields);
  if (snapshot.reading !== undefined) {
    const reading=snapshot.reading;
    const method=readingMethods.find(item=>item.method===reading?.method);
    requireReview(onlyFields(reading,['method','label','action','source']) && method && reading.label===method.label &&
      reading.action===method.action && archiveSource(reading.source) && reading.source.contentType==='metadata' &&
      snapshot.exerciseTurnId && snapshot.explanationTurnId && snapshot.answerMessageId==='study:independent:'+snapshot.exerciseTurnId,
      '阅读出处应关联本题的方法、练习和独立首答。');
  }
  requireReview(snapshot.readingStatus===undefined || (snapshot.readingStatus==='revoked' && !snapshot.reading),'阅读出处状态无效。');
  requireReview(snapshot.sourceStatus === undefined ||
    (snapshot.sourceStatus === 'revoked' && snapshot.exercise === null && snapshot.aiAnalysis === null),
    '错题复盘的来源状态不正确。');
  requireReview(writtenText(snapshot.questionText, 20000), '错题复盘的原题文字无效。');
  const openResponse = archivedOpenResponse(snapshot.exercise);
  if (openResponse) {
    requireReview(snapshot.answerMessageId === 'study:independent:' + snapshot.exerciseTurnId &&
      writtenText(snapshot.userAnswer, 8000), '独立开放题复盘需要保留已锁定的本人首答。');
  }
  requireReview(snapshot.exercise === null || (snapshot.exerciseTurnId && (openResponse || archivedExercise(snapshot.exercise))),
    '错题复盘的练习结构无效。');
  requireReview(snapshot.userAnswer === null || writtenText(snapshot.userAnswer, 20000), '错题复盘的本人答案无效。');
  requireReview(snapshot.aiAnalysis === null ||
    (snapshot.explanationTurnId && snapshot.exercise && snapshot.userAnswer && writtenText(snapshot.aiAnalysis, 8000)),
    '错题复盘的解析缺少原练习或作答。');
  validateSources(snapshot.sources, archiveSource);
}
