import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {readingMethods} from '../shared/study-review.mjs';

const prepared = new WeakSet();
const idPattern = /^[A-Za-z0-9:_-]{1,160}$/;
export const isStudyId = value => typeof value === 'string' && idPattern.test(value);
const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const maxText = 20_000;

// The competition connection only grants search access. Excerpt permissions are recorded per original.
export function officialSourcePermissions(url) {
  let grants;
  try {
    const filename = process.env.MENGYAN_ZHIHU_SOURCE_GRANTS_FILE;
    const json = filename ? readFileSync(filename,'utf8') : process.env.MENGYAN_ZHIHU_SOURCE_GRANTS || '{}';
    grants = JSON.parse(json.replace(/^\uFEFF/,''));
  } catch { grants = {}; }
  const grant = isObject(grants) ? grants[url] : undefined;
  return {metadata:grant?.metadata !== false,display:grant?.display === true,
    model:grant?.model === true,persist:grant?.persist === true};
}

export class StudyEvidenceError extends Error {
  constructor(message, code = 'STUDY_SCOPE_INVALID', status = 422) {
    super(message);
    this.name = 'StudyEvidenceError';
    this.code = code;
    this.status = status;
  }
}

export function prepareStudyEvidence(repository) {
  if (prepared.has(repository.db) && repository.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='study_source_items'").get()) return;
  repository.db.exec(`
    CREATE TABLE IF NOT EXISTS study_questions(
      device_id TEXT NOT NULL, epoch TEXT NOT NULL, chat_id TEXT NOT NULL,
      question_id TEXT NOT NULL, op_id TEXT NOT NULL, revision INTEGER NOT NULL,
      PRIMARY KEY (device_id,epoch,question_id)
    );
    CREATE TABLE IF NOT EXISTS study_source_searches(
      sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      device_id TEXT NOT NULL, epoch TEXT NOT NULL, chat_id TEXT NOT NULL, question_id TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS study_source_items(
      search_id TEXT NOT NULL, source_id TEXT NOT NULL, version TEXT NOT NULL,
      device_id TEXT NOT NULL, epoch TEXT NOT NULL, chat_id TEXT NOT NULL, question_id TEXT NOT NULL,
      canonical_key TEXT NOT NULL, identity_key TEXT NOT NULL, generation INTEGER NOT NULL, signature TEXT NOT NULL,
      valid INTEGER NOT NULL DEFAULT 1, data_json TEXT NOT NULL,
      PRIMARY KEY (search_id,source_id,version)
    );
    CREATE INDEX IF NOT EXISTS study_source_scope ON study_source_items(device_id,epoch,identity_key);
    CREATE INDEX IF NOT EXISTS study_source_url ON study_source_items(device_id,epoch,canonical_key);
  `);
  prepared.add(repository.db);
}

const scopeArgs = ({deviceId, serverEpoch, chatId, questionId}) => [deviceId, serverEpoch, chatId, questionId];
export function checkStudyScope(context) {
  if (![context.deviceId, context.serverEpoch, context.chatId, context.questionId].every(isStudyId)) {
    throw new StudyEvidenceError('本题、会话或档案编号无效。');
  }
}

export function committedStudyMessage(repository, {deviceId, chatId}, messageId, opId) {
  if (![messageId, opId].every(isStudyId)) throw new StudyEvidenceError('已提交消息编号无效。');
  const chat = repository.record('chats', chatId);
  const row = repository.record('messages', messageId);
  const receipt = repository.operation(opId);
  const created = receipt?.changed?.find(item => item.entityType === 'messages' && item.record?.id === messageId)?.record;
  if (!chat || chat.deletedAt || repository.operationOwner(opId) !== deviceId ||
    !['applied', 'duplicate'].includes(receipt?.status) || !row || !created || row.deletedAt ||
    row.chatId !== chatId || created.chatId !== chatId || row.role !== 'user' || created.role !== 'user' ||
    row.status === 'draft' || row.revision !== 1 || created.revision !== 1 ||
    typeof row.content !== 'string' || !row.content.trim() || row.content.length > maxText || row.content !== created.content) {
    throw new StudyEvidenceError('找不到本设备在此会话已提交的原消息。', 'STUDY_MESSAGE_NOT_COMMITTED', 404);
  }
  return row;
}

function checkedDevice(repository, context) {
  checkStudyScope(context);
  repository.assertEpoch(context.serverEpoch);
  const device = repository.db.prepare('SELECT revoked FROM devices WHERE id=?').get(context.deviceId);
  if (!device || device.revoked) throw new StudyEvidenceError('设备授权已撤销。', 'UNPAIRED', 401);
}

export function bindStudyQuestion(repository, context, opId) {
  prepareStudyEvidence(repository);
  return repository.transaction(() => {
    checkedDevice(repository, context);
    const {deviceId, serverEpoch, chatId, questionId} = context;
    const question = committedStudyMessage(repository, context, questionId, opId);
    const prior = repository.db.prepare('SELECT op_id,chat_id FROM study_questions WHERE device_id=? AND epoch=? AND question_id=?')
      .get(deviceId,serverEpoch,questionId);
    if (prior && (prior.op_id !== opId || prior.chat_id !== chatId)) {
      throw new StudyEvidenceError('原题绑定已经存在，请找回原题。', 'STUDY_QUESTION_CHANGED', 409);
    }
    if (!prior) repository.db.prepare('INSERT INTO study_questions(device_id,epoch,chat_id,question_id,op_id,revision) VALUES (?,?,?,?,?,?)')
      .run(...scopeArgs(context),opId,question.revision);
    return {questionId,chatId,revision:question.revision,questionText:question.content};
  });
}

export function readStudyQuestion(repository, context) {
  prepareStudyEvidence(repository);
  checkedDevice(repository, context);
  const binding = repository.db.prepare('SELECT op_id,revision FROM study_questions WHERE device_id=? AND epoch=? AND chat_id=? AND question_id=?')
    .get(...scopeArgs(context));
  if (!binding) throw new StudyEvidenceError('此题尚未完成原题绑定。', 'STUDY_QUESTION_NOT_FOUND', 404);
  const row = committedStudyMessage(repository, context, context.questionId, binding.op_id);
  if (row.revision !== binding.revision) {
    throw new StudyEvidenceError('原题内容已变化，请重新开始。', 'STUDY_QUESTION_CHANGED', 409);
  }
  return row;
}

export function normalizeStudySourceRefs(value = []) {
  if (!Array.isArray(value) || value.length > 8) throw new StudyEvidenceError('一次最多引用八项来源。');
  const seen = new Set();
  return value.map(ref => {
    if (!isObject(ref) || Object.keys(ref).length !== 3 || ![ref.searchId,ref.sourceId,ref.version].every(isStudyId)) {
      throw new StudyEvidenceError('来源编号或版本无效。');
    }
    const key = JSON.stringify([ref.searchId,ref.sourceId,ref.version]);
    if (seen.has(key)) throw new StudyEvidenceError('选材中包含重复的来源。');
    seen.add(key);
    return {searchId:ref.searchId,sourceId:ref.sourceId,version:ref.version};
  });
}

const refArgs = ref => [ref.searchId,ref.sourceId,ref.version];
const itemQuery = 'SELECT * FROM study_source_items WHERE search_id=? AND source_id=? AND version=?';
function sourceRow(repository, ref) {
  const row = repository.db.prepare(itemQuery).get(...refArgs(ref));
  if (!row?.valid) return row;
  const data = JSON.parse(row.data_json);
  if (data.provider === 'zhihu-official') {
    const current = officialSourcePermissions(data.canonicalUrl);
    if (Object.keys(current).some(key=>data.permissions[key] && !current[key])) {
      repository.db.prepare("UPDATE study_source_items SET valid=0,data_json='{}' WHERE search_id=? AND source_id=? AND version=?")
        .run(...refArgs(ref));
      return {...row,valid:0,data_json:'{}'};
    }
  }
  return row;
}

export function openStudySearch(repository, context, searchId) {
  return repository.transaction(() => {
    readStudyQuestion(repository, context);
    return repository.db.prepare('INSERT INTO study_source_searches(id,device_id,epoch,chat_id,question_id) VALUES (?,?,?,?,?)')
      .run(searchId,...scopeArgs(context)).lastInsertRowid;
  });
}

export function storeStudySources(repository, context, searchId, generation, items) {
  return repository.transaction(() => {
    readStudyQuestion(repository, context);
    const digest = value => createHash('sha256').update(value).digest('hex');
    const related = 'device_id=? AND epoch=? AND (identity_key=? OR canonical_key=?)';
    const latest = repository.db.prepare('SELECT generation,signature FROM study_source_items WHERE '+related+' ORDER BY generation DESC LIMIT 1');
    const invalidate = repository.db.prepare("UPDATE study_source_items SET valid=0,data_json='{}' WHERE "+related+' AND valid=1 AND signature<>?');
    const store = repository.db.prepare('INSERT INTO study_source_items(search_id,source_id,version,device_id,epoch,chat_id,question_id,canonical_key,identity_key,generation,signature,valid,data_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
    return items.map(({shown, stored, signature, canShow}) => {
      const identity = digest(shown.sourceId), canonical = digest(shown.canonicalUrl);
      if(repository.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='study_withdrawn_sources'").get() &&
        repository.db.prepare('SELECT 1 FROM study_withdrawn_sources WHERE device_id=? AND epoch=? AND canonical_key=?')
          .get(context.deviceId,context.serverEpoch,canonical))return null;
      const key = [context.deviceId,context.serverEpoch,identity,canonical];
      const prior = latest.get(...key);
      if (prior && prior.generation > generation && prior.signature !== signature) return null;
      if (prior && prior.generation <= generation && prior.signature !== signature) invalidate.run(...key,signature);
      // A digest-only tombstone prevents an older parallel search from restoring revoked rights.
      store.run(searchId,stored ? shown.sourceId : 'revoked:'+identity,stored ? shown.version : 'revoked',
        ...scopeArgs(context),canonical,identity,generation,signature,
        stored ? 1 : 0,JSON.stringify(stored || {}));
      return canShow ? shown : null;
    }).filter(Boolean);
  });
}

export function readStudySourceRefs(repository, context, refs) {
  prepareStudyEvidence(repository);
  const seenUrls = new Set(), seenSources = new Set();
  return normalizeStudySourceRefs(refs).map(ref => {
    const row = sourceRow(repository, ref);
    if (!row || row.device_id !== context.deviceId || row.epoch !== context.serverEpoch ||
        row.chat_id !== context.chatId || row.question_id !== context.questionId) {
      throw new StudyEvidenceError('来源不属于本设备或本题。', 'STUDY_SOURCE_SCOPE', 422);
    }
    if (!row.valid) throw new StudyEvidenceError('来源版本或许可已变更，请重新检索。', 'STUDY_SOURCE_CHANGED', 409);
    if (seenSources.has(row.identity_key) || seenUrls.has(row.canonical_key)) throw new StudyEvidenceError('请只选择一条同源解释。');
    seenSources.add(row.identity_key);
    seenUrls.add(row.canonical_key);
    return {...JSON.parse(row.data_json), ...ref};
  });
}

export function archiveStudySource(source) {
  const {searchId,sourceId,version,canonicalUrl,originalUrl,title,author,retrievedAt,contentType,excerpt,permissions,simulated} = source;
  return {searchId,sourceId,version,canonicalUrl,title,...(author ? {author} : {}),retrievedAt,contentType,
    ...(originalUrl ? {originalUrl} : {}), ...(excerpt && permissions.persist && permissions.display ? {excerpt} : {}), ...(simulated ? {simulated:true} : {})};
}

export function sourceUsableByModel(source) {
  const {permissions} = source;
  return !!(source.excerpt && permissions.metadata && permissions.display && permissions.persist && permissions.model);
}

export function normalizeReadingSelection(input) {
  if (!isObject(input) || Object.keys(input).sort().join(',') !== 'method,ref' ||
      !readingMethods.some(item => item.method === input.method)) {
    throw new StudyEvidenceError('请为阅读出处选择本次练习要用的方法。');
  }
  return {method:input.method,ref:normalizeStudySourceRefs([input.ref])[0]};
}

function readingQuestionScopes(repository, context) {
  const scopes = [context];
  if (!repository.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='study_plan_bindings'").get()) return scopes;
  const rows = repository.db.prepare(`SELECT other.chat_id,other.question_id FROM study_plan_bindings own
    JOIN study_plan_bindings other USING(device_id,epoch,plan_id,task_id)
    WHERE own.device_id=? AND own.epoch=? AND own.chat_id=? AND own.question_id=? AND other.question_id<>own.question_id`)
    .all(...scopeArgs(context));
  for (const row of rows) {
    const prior = {...context,chatId:row.chat_id,questionId:row.question_id};
    try { readStudyQuestion(repository,prior); scopes.push(prior); }
    catch(error) { if (!(error instanceof StudyEvidenceError)) throw error; }
  }
  return scopes;
}

function readingMetadata(row) {
  if (!row?.valid) return null;
  const data = JSON.parse(row.data_json);
  if (data.provider !== 'zhihu-official' || data.simulated || !data.permissions?.metadata) return null;
  const {title,author,canonicalUrl,originalUrl,retrievedAt} = data;
  return {searchId:row.search_id,sourceId:row.source_id,version:row.version,title,author,canonicalUrl,
    ...(originalUrl ? {originalUrl} : {}),retrievedAt,contentType:'metadata'};
}

export function readOfficialHistory(repository,context) {
  readStudyQuestion(repository,context);
  const query = repository.db.prepare(`SELECT search_id AS searchId,source_id AS sourceId,version,generation
    FROM study_source_items WHERE device_id=? AND epoch=? AND chat_id=? AND question_id=? AND valid=1
      AND json_extract(data_json,'$.provider')='zhihu-official' ORDER BY generation DESC`);
  const refs = readingQuestionScopes(repository,context).flatMap(ctx=>query.all(...scopeArgs(ctx)));
  const seen = new Set(), items = [];
  for (const ref of refs.sort((a,b)=>b.generation-a.generation)) {
    const source = readingMetadata(sourceRow(repository,ref));
    if (source && !seen.has(source.canonicalUrl)) {
      seen.add(source.canonicalUrl);
      items.push({...source,readingSelectable:true,permissions:{metadata:true},selectable:false});
    }
  }
  return {status:items.length?'ok':'empty',provider:'official-history',items};
}

// Only this projection reads the reference. The model receives the project's teaching instructions.
export function readPracticeReading(repository,context,selection) {
  if (!selection) return null;
  const {ref,method} = normalizeReadingSelection(selection);
  readStudyQuestion(repository,context);
  const row = sourceRow(repository,ref);
  if (!row || row.device_id!==context.deviceId || row.epoch!==context.serverEpoch ||
      !readingQuestionScopes(repository,context).some(ctx=>ctx.questionId===row.question_id && ctx.chatId===row.chat_id)) {
    throw new StudyEvidenceError('本次阅读出处须来自当前题目或同一计划任务。','STUDY_SOURCE_SCOPE',422);
  }
  const source = readingMetadata(row);
  if (!source) throw new StudyEvidenceError('这条阅读出处已失效，请重新核对。','STUDY_SOURCE_CHANGED',409);
  return {...readingMethods.find(item=>item.method===method),source};
}

export function projectStudyStep(repository, context, result) {
  readStudyQuestion(repository, context);
  if (result.study.kind === 'explain') {
    readCompletedStudyStep(repository,context,result.study.exerciseTurnId,'exercise');
  }
  const active = [];
  let stale = false;
  let label = 0;
  for (const ref of result.studyProof.sourceRefs) {
    try {
      const source = readStudySourceRefs(repository, context, [ref])[0];
      active.push({...archiveStudySource(source),...(sourceUsableByModel(source) ? {modelLabel:'资料'+(++label)} : {})});
    }
    catch (error) {
      if (!(error instanceof StudyEvidenceError)) throw error;
      stale = true;
    }
  }
  const {studyProof, study, ...rest} = result;
  let reading;
  if (studyProof.reading) {
    try { reading=readPracticeReading(repository,context,studyProof.reading); }
    catch(error) { if (!(error instanceof StudyEvidenceError)) throw error; stale=true; }
  }
  if (!stale) return {...rest,study:{...study,sources:active,...(reading && {reading})}};
  const {text,exercise,feedback,...identity} = study;
  return {...rest,study:{...identity,sources:active,sourceStatus:'revoked'}};
}

export function readCompletedStudyStep(repository, context, turnId, kind) {
  if (!isStudyId(turnId)) throw new StudyEvidenceError('学习步骤编号无效。');
  if (!repository.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ai_study_turns'").get()) {
    throw new StudyEvidenceError('找不到本题已完成的学习步骤。', 'STUDY_STEP_NOT_FOUND', 404);
  }
  const row = repository.db.prepare('SELECT * FROM ai_study_turns WHERE turn_id=?').get(turnId);
  const result = row?.result_json ? JSON.parse(row.result_json) : null;
  const assistant = row?.assistant_message_id ? repository.record('messages',row.assistant_message_id) : null;
  if (row?.device_id !== context.deviceId || row.epoch !== context.serverEpoch || row.chat_id !== context.chatId ||
      row.status !== 'completed' || !assistant || assistant.deletedAt ||
      result?.study?.kind !== kind || result.study.questionId !== context.questionId || !result.studyProof) {
    throw new StudyEvidenceError('找不到本题已完成的学习步骤。', 'STUDY_STEP_NOT_FOUND', 404);
  }
  committedStudyMessage(repository, context, row.user_message_id, result.studyProof.userMessageOpId);
  return {study:result.study,proof:result.studyProof};
}

export function sameStudySourceRefs(left,right) {
  const key = ref => JSON.stringify(refArgs(ref));
  return JSON.stringify(left.map(key).sort()) === JSON.stringify(right.map(key).sort());
}

export function resolveStudyReviewEvidence(repository, context) {
  const question = readStudyQuestion(repository, context);
  const refs = normalizeStudySourceRefs(context.sourceRefs);
  const sources = readStudySourceRefs(repository, context, refs).map(archiveStudySource);
  const exercise = context.exerciseTurnId ? readCompletedStudyStep(repository, context, context.exerciseTurnId, 'exercise') : null;
  if (exercise?.study.exercise?.format === 'open-response' &&
      context.answerMessageId !== 'study:independent:' + context.exerciseTurnId) {
    throw new StudyEvidenceError('请先锁定这道开放题的本人首答，再保存复盘。','STUDY_STEP_MISMATCH');
  }
  if (exercise?.proof.reading) {
    readPracticeReading(repository,context,exercise.proof.reading);
    if (!context.explanationTurnId || context.answerMessageId !== 'study:independent:'+context.exerciseTurnId) {
      throw new StudyEvidenceError('这道阅读练习需先锁定本题独立作答，再完成解析。','STUDY_STEP_MISMATCH');
    }
  }
  const explanation = context.explanationTurnId ? readCompletedStudyStep(repository, context, context.explanationTurnId, 'explain') : null;
  if (exercise && !sameStudySourceRefs(exercise.proof.sourceRefs,refs)) {
    throw new StudyEvidenceError('练习和归档选择的来源版本不一致。', 'STUDY_STEP_MISMATCH');
  }
  if (explanation && (!exercise || explanation.study.exerciseTurnId !== context.exerciseTurnId ||
      explanation.study.answerMessageId !== context.answerMessageId ||
      !sameStudySourceRefs(explanation.proof.sourceRefs,refs) ||
      (context.answerMessageOpId && context.answerMessageOpId !== explanation.proof.userMessageOpId))) {
    throw new StudyEvidenceError('解析与本次练习、作答或引用不一致。', 'STUDY_STEP_MISMATCH');
  }
  const answerOpId = explanation?.proof.userMessageOpId || context.answerMessageOpId;
  if (!!context.answerMessageId !== !!answerOpId || context.answerMessageId === context.questionId) {
    throw new StudyEvidenceError('请提供同一次已提交的本人作答。', 'STUDY_STEP_MISMATCH');
  }
  const answer = context.answerMessageId ? committedStudyMessage(repository, context, context.answerMessageId,answerOpId) : null;
  return {questionText:question.content,exercise:exercise?.study.exercise || null,userAnswer:answer?.content || null,
    aiAnalysis:explanation?.study.text || null,sources};
}

export function projectStudyReviewSources(repository, record) {
  const snapshot = record?.snapshot;
  if (!snapshot || snapshot.kind !== 'study-question' || !snapshot.sources?.length) return record;
  prepareStudyEvidence(repository);
  const sources = [];
  for (const item of snapshot.sources) {
    if (!item || !refArgs(item).every(isStudyId)) continue;
    const row = sourceRow(repository,item);
    if (row?.valid && row.chat_id === snapshot.chatId && row.question_id === snapshot.questionId &&
        row.epoch === repository.getMeta('serverEpoch')) {
      sources.push(archiveStudySource({...JSON.parse(row.data_json),searchId:item.searchId,sourceId:item.sourceId,version:item.version}));
    }
  }
  if (sources.length === snapshot.sources.length) return {...record,snapshot:{...snapshot,sources}};
  return {...record,snapshot:{...snapshot,sources,exercise:null,aiAnalysis:null,sourceStatus:'revoked'}};
}

export function projectReviewReading(repository,record,deviceId) {
  const {reading:_cachedReading,readingStatus:_cachedStatus,...snapshot} = record.snapshot;
  // The archive holds only turn IDs. Always re-read the citation from the authenticated learner's data.
  const clean = Object.hasOwn(record.snapshot,'reading') || Object.hasOwn(record.snapshot,'readingStatus') ? {...record,snapshot} : record;
  if (!deviceId || !snapshot.exerciseTurnId || !snapshot.explanationTurnId) return clean;
  const context={deviceId,serverEpoch:repository.getMeta('serverEpoch'),chatId:snapshot.chatId,questionId:snapshot.questionId};
  let turn;
  try { turn=readCompletedStudyStep(repository,context,snapshot.exerciseTurnId,'exercise'); }
  catch(error) { if (!(error instanceof StudyEvidenceError)) throw error; return clean; }
  if (!turn.proof.reading) return clean;
  try {
    const reading=readPracticeReading(repository,context,turn.proof.reading);
    return {...record,snapshot:{...snapshot,reading}};
  } catch(error) {
    if (!(error instanceof StudyEvidenceError)) throw error;
    return {...record,snapshot:{...snapshot,readingStatus:'revoked'}};
  }
}
