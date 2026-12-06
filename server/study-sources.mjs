import {createHash,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {win32} from 'node:path';
import {promisify} from 'node:util';
import {
  bindStudyQuestion, checkStudyScope, isStudyId, openStudySearch, readStudyQuestion,
  storeStudySources, StudyEvidenceError, officialSourcePermissions, readOfficialHistory, readCompletedStudyStep,readPracticeReading,
} from './study-evidence.mjs';

const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const safeText = (value, max) => typeof value === 'string' ? value.trim().slice(0,max) : '';
const maxQuery = 400;
const maxItems = 10;
const timeoutMs = 12_000;
const statuses = new Set(['ok','empty','rate_limited','unavailable']);
const providerReasons = new Set(['missing_access_secret','auth_failed','network','invalid_response','quota']);

// The event's official integration guide uses this fixed endpoint and a server-side Access Secret.
export async function searchOfficialZhihu(query,limit,signal) {
  const token = process.env.ZHIHU_ACCESS_SECRET?.trim();
  if (!token) return {status:'unavailable',reason:'missing_access_secret'};
  const endpoint = new URL('https://developer.zhihu.com/api/v1/content/zhihu_search');
  endpoint.search = new URLSearchParams({Query:query,Count:String(limit)}).toString();
  let response;
  try {
    response = await fetch(endpoint,{signal,redirect:'error',headers:{Authorization:'Bearer '+token,
      'X-Request-Timestamp':String(Math.floor(Date.now()/1000)),'Content-Type':'application/json'}});
  } catch { return {status:'unavailable',reason:'network'}; }
  const data = await response.json().catch(()=>null);
  if (response.status === 429 || data?.Code === 30001) return {status:'rate_limited',reason:'quota',
    retryAfter:Number(response.headers.get('retry-after'))};
  if ([401,403].includes(response.status) || data?.Code === 20001) return {status:'unavailable',reason:'auth_failed'};
  if (!response.ok || data?.Code !== 0 || !Array.isArray(data.Data?.Items)) return {status:'unavailable',reason:'invalid_response'};
  const items = data.Data.Items.map(item => {
    if (!isObject(item)) return null;
    const url = canonicalUrl(item.Url,false);
    if (!url) return null;
    return {provider:'zhihu-official',canonicalUrl:url,originalUrl:item.Url,title:item.Title,author:item.AuthorName,
      contentType:'excerpt',excerpt:item.ContentText,permissions:officialSourcePermissions(url)};
  }).filter(Boolean);
  return {status:items.length ? 'ok' : 'empty',items};
}

function simulatedSource() {
  return {status:'ok',items:[{sourceId:'simulation:evidence-method',version:'v1',simulated:true,
    canonicalUrl:'http://127.0.0.1/fixture/evidence-method',author:'梦研项目组（模拟）',
    title:'怎样用题干中的变化解释自己的选择',contentType:'excerpt',
    excerpt:'先找出前后都保持不变的一项条件，再找出改变的一项条件和随后的可观察结果。用这两条事实解释自己的选择；如果另一种解释需要一个题中没有给出的事实，就写清还缺什么。',
    permissions:{metadata:true,display:true,model:true,persist:true}}]};
}

function canonicalUrl(value,simulated) {
  if (typeof value !== 'string' || value.length > 1000) return null;
  let url;
  try { url = new URL(value); }
  catch { return null; }
  if (url.username || url.password) return null;
  const localFixture = simulated && ['127.0.0.1','localhost','[::1]'].includes(url.hostname) &&
    ['http:','https:'].includes(url.protocol);
  const officialPage = url.protocol === 'https:' && !url.port &&
    ((url.hostname === 'www.zhihu.com' && /^\/(?:question\/\d+(?:\/answer\/\d+)?|answer\/\d+)\/?$/.test(url.pathname)) ||
      (url.hostname === 'zhuanlan.zhihu.com' && /^\/p\/\d+\/?$/.test(url.pathname)));
  if (!localFixture && !officialPage) return null;
  return url.origin + url.pathname.replace(/\/$/,'');
}

function trackedOriginal(value,canonical) {
  if (!canonical || canonicalUrl(value,false)!==canonical) return null;
  const tracked = new URL(canonical), original = new URL(value);
  for (const name of ['utm_medium','utm_source']) {
    const tag = original.searchParams.get(name);
    if (tag && /^[\w.-]{1,100}$/.test(tag)) tracked.searchParams.set(name,tag);
  }
  return tracked.href;
}

function normalizeSource(item,retrievedAt) {
  if (!isObject(item)) return null;
  const simulated = item.simulated === true;
  const url = canonicalUrl(item.canonicalUrl,simulated);
  const title = safeText(item.title,200);
  if (!url || !title) return null;
  const permissions = Object.fromEntries(['display','model','persist','metadata'].map(name => [name,item.permissions?.[name] === true]));
  const sourceId = isStudyId(item.sourceId) ? item.sourceId : 'source:'+hash(url).slice(0,24);
  const author = safeText(item.author,100);
  const contentType = ['excerpt','full'].includes(item.contentType) ? item.contentType : 'metadata';
  const excerpt = contentType !== 'metadata' ? safeText(item.excerpt,4000) : '';
  const authorized = {
    sourceId,canonicalUrl:url,title,...(author ? {author} : {}),permissions,
    contentType:excerpt && permissions.persist && permissions.display ? contentType : 'metadata',
    ...(excerpt && permissions.persist && permissions.display ? {excerpt} : {}),
    ...(simulated ? {simulated:true} : {}),
    ...(item.provider === 'zhihu-official' ? {provider:'zhihu-official'} : {}),
  };
  const originalUrl = !simulated && trackedOriginal(item.originalUrl,url);
  if (originalUrl) authorized.originalUrl=originalUrl;
  const version = isStudyId(item.version) ? item.version :
    'v:'+hash(permissions.metadata ? authorized : {sourceId,permissions}).slice(0,24);
  const shown = {...authorized,version,retrievedAt,contentType:permissions.display && excerpt ? contentType : 'metadata',
    ...(permissions.display && excerpt ? {excerpt} : {}),
    selectable:!!(permissions.model && permissions.persist && permissions.metadata && permissions.display && excerpt),
    ...(item.provider==='zhihu-official' && !simulated && permissions.metadata ? {readingSelectable:true} : {})};
  const stored = permissions.metadata ? {...authorized,version,retrievedAt} : null;
  return {shown,stored,canShow:permissions.metadata || permissions.display,
    signature:hash({version,permissions,url,sourceId})};
}

function providerAnswer(result,limit) {
  if (!isObject(result) || !statuses.has(result.status)) return {status:'unavailable',items:[]};
  const retryAfter = Number.isSafeInteger(result.retryAfter) && result.retryAfter > 0
    ? Math.min(result.retryAfter,86_400) : undefined;
  if (result.status !== 'ok') return {status:result.status,items:[],...(retryAfter ? {retryAfter} : {}),
    ...(providerReasons.has(result.reason) ? {reason:result.reason} : {})};
  if (!Array.isArray(result.items)) return {status:'unavailable',items:[]};
  const seenIds = new Set(), seenUrls = new Set(), items = [];
  const retrievedAt = new Date().toISOString();
  for (const raw of result.items.slice(0,50)) {
    const item = normalizeSource(raw,retrievedAt);
    if (!item || seenIds.has(item.shown.sourceId) || seenUrls.has(item.shown.canonicalUrl)) continue;
    seenIds.add(item.shown.sourceId);
    seenUrls.add(item.shown.canonicalUrl);
    items.push(item);
    if (items.length === limit) break;
  }
  return {status:items.length ? 'ok' : 'empty',items};
}

async function readProvider(provider,query,limit,response) {
  const controller = new AbortController();
  const {signal} = controller;
  const timeout = setTimeout(() => controller.abort(),timeoutMs);
  const close = () => controller.abort();
  response.once('close',close);
  if (response.destroyed) close();
  let abort;
  try {
    signal.throwIfAborted();
    const interrupted = new Promise((_,reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort',abort,{once:true});
    });
    const operation = Promise.resolve().then(() => typeof provider === 'function'
      ? provider(query,limit,signal) : provider.search(query,limit,signal));
    return providerAnswer(await Promise.race([operation,interrupted]),limit);
  } catch {
    return {status:'unavailable',items:[]};
  } finally {
    if (abort) signal.removeEventListener('abort',abort);
    response.off('close',close);
    clearTimeout(timeout);
  }
}

function bodyScope(body,device,allowedFields) {
  if (!isObject(body) || Object.keys(body).some(key => !allowedFields.includes(key))) {
    throw new StudyEvidenceError('只接受本题相关的请求字段。');
  }
  const {chatId,questionId,serverEpoch} = body;
  const context = {deviceId:device.deviceId,chatId,questionId,serverEpoch};
  checkStudyScope(context);
  return context;
}

const runFile=promisify(execFile);
async function openInWindowsBrowser(url) {
  const powershell=win32.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  // The command is constant; Windows opens the verified HTTPS address with the user's default handler.
  const command="try { Start-Process -FilePath $env:MENGYAN_VERIFIED_ORIGINAL -ErrorAction Stop } catch { exit 1 }";
  const env={MENGYAN_VERIFIED_ORIGINAL:url};
  for (const key of ['SystemRoot','windir','SystemDrive','PATH','PATHEXT','COMSPEC','USERPROFILE','APPDATA','LOCALAPPDATA',
    'TEMP','TMP','ProgramFiles','ProgramFiles(x86)','ProgramW6432','HOMEDRIVE','HOMEPATH']) {
    if (process.env[key]) env[key]=process.env[key];
  }
  await runFile(powershell,['-NoProfile','-NonInteractive','-Command',command],{env,windowsHide:true,timeout:12000});
}

export async function openArchivedOriginal(repository,deviceId,body,opener=openInWindowsBrowser) {
  if (!isObject(body) || Object.keys(body).join(',')!=='reviewId' || !isStudyId(body.reviewId)) {
    throw new StudyEvidenceError('请从已归档的练习打开原文。');
  }
  const review=repository.record('reviews',body.reviewId), s=review?.snapshot;
  const missing=()=>new StudyEvidenceError('这份复盘没有可在当前设备打开的知乎阅读出处。','STUDY_READING_NOT_FOUND',404);
  if (!review || review.deletedAt || s?.kind!=='study-question' || !s.exerciseTurnId || !s.explanationTurnId ||
      s.answerMessageId!=='study:independent:'+s.exerciseTurnId) throw missing();
  const context={deviceId,serverEpoch:repository.getMeta('serverEpoch'),chatId:s.chatId,questionId:s.questionId};
  const exercise=readCompletedStudyStep(repository,context,s.exerciseTurnId,'exercise');
  const explanation=readCompletedStudyStep(repository,context,s.explanationTurnId,'explain');
  if (!exercise.proof.reading || explanation.study.exerciseTurnId!==s.exerciseTurnId ||
      explanation.proof.userMessageId!==s.answerMessageId) throw missing();
  const {source}=readPracticeReading(repository,context,exercise.proof.reading);
  const canonical=canonicalUrl(source.canonicalUrl,false);
  const target=trackedOriginal(source.originalUrl ?? source.canonicalUrl,canonical);
  if (!target) throw missing();
  try { await opener(target); }
  catch { throw new StudyEvidenceError('未能启动系统默认浏览器。可以点击原文链接重试。','STUDY_BROWSER_UNAVAILABLE',503); }
  return {opened:true};
}

export async function handleStudySources({route,request,response,repository,device,json,jsonBody,studySourceProvider}) {
  const bind = '/study/questions/bind';
  const search = '/study/sources/search';
  const history = '/study/sources/history';
  if (request.method !== 'POST' || ![bind,search,history].includes(route)) {
    throw new StudyEvidenceError('学习资料接口不存在。','NOT_FOUND',404);
  }
  const body = await jsonBody(request,4096);
  const allowed = ['chatId','questionId','serverEpoch',...(route === bind ? ['userMessageOpId'] : route===search ? ['query','limit','mode'] : [])];
  const context = bodyScope(body,device,allowed);
  if (route === bind) return json(response,200,bindStudyQuestion(repository,context,body.userMessageOpId));
  if (route === history) return json(response,200,readOfficialHistory(repository,context));

  const query = typeof body.query === 'string' ? body.query.trim() : '';
  const limit = body.limit ?? 6;
  if (body.mode !== undefined && !['official','simulation'].includes(body.mode)) throw new StudyEvidenceError('请选择知乎站内搜索或模拟回放。');
  if (!query || query.length > maxQuery || !Number.isSafeInteger(limit) || limit < 1 || limit > maxItems) {
    throw new StudyEvidenceError('检索词不得超过 400 字，来源限额为 1 至 10 项。');
  }
  readStudyQuestion(repository,context);
  const searchId = randomUUID();
  const provider = body.mode === 'simulation' ? simulatedSource : studySourceProvider ?? searchOfficialZhihu;
  const generation = openStudySearch(repository,context,searchId);
  const found = await readProvider(provider,query,limit,response);
  if (response.destroyed) return;
  readStudyQuestion(repository,context);
  const items = found.status === 'ok' ? storeStudySources(repository,context,searchId,generation,found.items) : [];
  const status = found.status === 'ok' && !items.length ? 'empty' : found.status;
  return json(response,200,{searchId,status,items,...(found.reason ? {reason:found.reason} : {}),
    provider:body.mode === 'simulation' ? 'simulation' : studySourceProvider ? 'configured' : 'zhihu-official',
    ...(found.retryAfter ? {retryAfter:found.retryAfter} : {})});
}
