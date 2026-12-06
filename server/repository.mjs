import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, readdirSync, unlinkSync, openSync, fsyncSync, closeSync } from 'node:fs';
import path from 'node:path';
import { TABLES, emptyState, applyCommand, validateState } from '../shared/domain.mjs';
import {isStudyQuestionReview} from '../shared/study-review.mjs';
import {prepareStudyReviewCommand, publicStudyReview} from './study-reviews.mjs';

export class ServiceError extends Error {
  constructor(message, code = 'VALIDATION', status = 400, details) {
    super(message); this.code = code; this.status = status; this.details = details;
  }
}
const hash = value => createHash('sha256').update(value).digest('hex');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
export const fingerprint=value=>hash(JSON.stringify(canonical(value)));
const cleanBusiness = record => Object.fromEntries(Object.entries(record || {}).filter(([key]) => !['revision','createdAt','updatedAt'].includes(key)));
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9:_-]{1,160}$/.test(value);
const plain = value => !!value && typeof value === 'object' && !Array.isArray(value);
const JSON_MAX = 200 * 1024 * 1024;

export class Repository {
  constructor(dataDir) {
    this.dataDir = path.resolve(dataDir);
    this.filesDir = path.join(this.dataDir, 'attachments');
    mkdirSync(this.filesDir, { recursive: true });
    this.db = new DatabaseSync(path.join(this.dataDir, 'mengyan.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS records(type TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,json TEXT NOT NULL,PRIMARY KEY(type,id));
      CREATE TABLE IF NOT EXISTS history(type TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,json TEXT NOT NULL,PRIMARY KEY(type,id,revision));
      CREATE TABLE IF NOT EXISTS changes(seq INTEGER PRIMARY KEY AUTOINCREMENT,type TEXT NOT NULL,id TEXT NOT NULL,json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS operations(op_id TEXT PRIMARY KEY,device_id TEXT NOT NULL,json TEXT NOT NULL,command_hash TEXT);
      CREATE TABLE IF NOT EXISTS conflicts(id TEXT PRIMARY KEY,device_id TEXT NOT NULL,json TEXT NOT NULL,resolved INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY,name TEXT NOT NULL,token_hash TEXT NOT NULL,is_local INTEGER NOT NULL DEFAULT 0,revoked INTEGER NOT NULL DEFAULT 0,ack_seq INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS previews(id TEXT PRIMARY KEY,hash TEXT NOT NULL,json TEXT NOT NULL,created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS ai_proposals(
        id TEXT PRIMARY KEY,op_id TEXT NOT NULL UNIQUE,device_id TEXT NOT NULL,server_epoch TEXT NOT NULL,
        chat_id TEXT NOT NULL,turn_id TEXT NOT NULL,tool_call_id TEXT NOT NULL,
        version INTEGER NOT NULL,status TEXT NOT NULL,json TEXT NOT NULL,
        UNIQUE(device_id,server_epoch,chat_id,turn_id,tool_call_id)
      );
      CREATE INDEX IF NOT EXISTS ai_proposals_chat ON ai_proposals(device_id,server_epoch,chat_id);
    `);
    if(!this.db.prepare('PRAGMA table_info(operations)').all().some(column=>column.name==='command_hash'))this.db.exec('ALTER TABLE operations ADD COLUMN command_hash TEXT');
    for (const [key,value] of Object.entries({serverId:randomUUID(),serverEpoch:randomUUID(),schemaVersion:'1'})) {
      this.db.prepare('INSERT OR IGNORE INTO meta(key,value) VALUES (?,?)').run(key,value);
    }
    this.pairing = null;
    this.pairAttempts = new Map();
  }
  close() { this.db.close(); }
  getMeta(key) { return this.db.prepare('SELECT value FROM meta WHERE key=?').get(key)?.value; }
  setMeta(key,value) { this.db.prepare('INSERT INTO meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,String(value)); }
  health() { return { serverId:this.getMeta('serverId'), serverEpoch:this.getMeta('serverEpoch'), protocolVersion:1, version:'0.3.3' }; }
  transaction(work) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result=work(); this.db.exec('COMMIT'); return result; }
    catch(error) { this.db.exec('ROLLBACK'); throw error; }
  }
  snapshot() {
    const state=emptyState();
    for(const row of this.db.prepare('SELECT type,json FROM records ORDER BY type,id').all()) state.collections[row.type].push(JSON.parse(row.json));
    return state;
  }
  isForeignStudyRecord(type,record,deviceId) {
    if(!deviceId||!record||!['reviews','messages','chats'].includes(type))return false;
    const question=type==='reviews'&&isStudyQuestionReview(record.snapshot)?record.snapshot:null;
    const chatId=question?.chatId||(type==='messages'?record.chatId:type==='chats'?record.id:null);
    if(!chatId || !this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='study_plan_bindings'").get())return false;
    const owners=this.db.prepare('SELECT DISTINCT device_id FROM study_plan_bindings WHERE epoch=? AND chat_id=?'+(question?' AND question_id=?':''))
      .all(this.getMeta('serverEpoch'),chatId,...(question?[question.questionId]:[]));
    if(!owners.length)return false;
    if(!owners.some(owner=>owner.device_id===deviceId))return true;
    if(owners.length===1 || type!=='messages')return false;
    const authored=this.db.prepare(`SELECT o.device_id FROM operations o,json_each(o.json,'$.changed') c
      WHERE c.value ->> '$.entityType'='messages' AND c.value ->> '$.record.id'=? AND c.value ->> '$.record.revision'=1 LIMIT 1`).get(record.id);
    if(authored)return authored.device_id!==deviceId;
    const turn=this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ai_study_turns'").get() &&
      this.db.prepare('SELECT device_id FROM ai_study_turns WHERE epoch=? AND assistant_message_id=?').get(this.getMeta('serverEpoch'),record.id);
    return turn?.device_id!==deviceId;
  }
  publicRecord(type,record,deviceId) {
    if(!this.isForeignStudyRecord(type,record,deviceId))return publicStudyReview(this,type,record,deviceId);
    const common={id:record.id,revision:record.revision,createdAt:record.createdAt,updatedAt:record.updatedAt,deletedAt:record.updatedAt};
    if(type==='reviews')return {...common,title:'其他体验档的复盘',text:'',periodStart:record.periodStart,periodEnd:record.periodEnd};
    if(type==='messages')return {...common,role:record.role,chatId:record.chatId,content:''};
    return {...common,title:'其他体验档的会话'};
  }
  publicState(state,deviceId) {
    const collections={...state.collections};
    for(const type of ['reviews','messages','chats']){
      collections[type]=collections[type].filter(record=>!this.isForeignStudyRecord(type,record,deviceId));
    }
    collections.reviews=collections.reviews.map(record=>publicStudyReview(this,'reviews',record,deviceId));
    return {...state,collections};
  }
  publicConflict(conflict) {
    return {...conflict,serverRecord:this.publicRecord(conflict.command.entityType,conflict.serverRecord)};
  }
  publicReceipt(receipt,deviceId) {
    if(!receipt)return receipt;
    const {changed,conflict,state}=receipt;
    return {...receipt,
      ...(changed?{changed:changed.map(change=>({...change,record:this.publicRecord(change.entityType,change.record,deviceId)}))}:{}),
      ...(conflict?{conflict:this.publicConflict(conflict)}:{}),
      ...(state?{state:this.publicState(state,deviceId)}:{}),
    };
  }
  seq() { return this.db.prepare('SELECT COALESCE(MAX(seq),0) AS seq FROM changes').get().seq; }
  bootstrap(deviceId) { return this.transaction(() => ({state:this.publicState(this.snapshot(),deviceId),snapshotSeq:this.seq(),...this.health()})); }
  record(type,id) { const row=this.db.prepare('SELECT json FROM records WHERE type=? AND id=?').get(type,id); return row?JSON.parse(row.json):null; }
  operation(id) { const row=this.db.prepare('SELECT json FROM operations WHERE op_id=?').get(id); return row?JSON.parse(row.json):null; }
  operationOwner(id) { return this.db.prepare('SELECT device_id FROM operations WHERE op_id=?').get(id)?.device_id; }
  assertProposalOperation(opId,proposalId) {
    const reserved=this.db.prepare('SELECT id FROM ai_proposals WHERE op_id=?').get(opId);
    if(reserved?.id!==proposalId)throw new ServiceError('请从提案确认入口处理这项操作。','PROPOSAL_DECISION_REQUIRED',409);
  }
  storeReceipt(deviceId,receipt,command,proposalId) {
    this.assertProposalOperation(receipt.opId,proposalId);
    this.db.prepare('INSERT INTO operations(op_id,device_id,json,command_hash) VALUES (?,?,?,?) ON CONFLICT(op_id) DO UPDATE SET json=excluded.json,command_hash=COALESCE(excluded.command_hash,operations.command_hash)').run(receipt.opId,deviceId,JSON.stringify(receipt),command?fingerprint(command):null);
    return receipt;
  }
  assertFingerprint(id,command) {
    const stored=this.db.prepare('SELECT command_hash FROM operations WHERE op_id=?').get(id)?.command_hash;
    if(stored&&stored!==fingerprint(command))throw new ServiceError('同一操作编号不能用于不同内容，请使用新的操作。','OP_ID_REUSED',409);
  }
  saveRecord(type,record) {
    const json=JSON.stringify(record);
    this.db.prepare('INSERT INTO records(type,id,revision,json) VALUES (?,?,?,?) ON CONFLICT(type,id) DO UPDATE SET revision=excluded.revision,json=excluded.json').run(type,record.id,record.revision,json);
    this.db.prepare('INSERT OR REPLACE INTO history(type,id,revision,json) VALUES (?,?,?,?)').run(type,record.id,record.revision,json);
    this.db.prepare('INSERT INTO changes(type,id,json) VALUES (?,?,?)').run(type,record.id,json);
  }
  assertEpoch(epoch) {
    if (epoch !== this.getMeta('serverEpoch')) throw new ServiceError('服务器数据库已恢复或更换，请先保留本地内容并重新对账。','EPOCH_CHANGED',409,this.health());
  }
  clearStudyTurns() {
    this.studyBank?.reset();
    for(const table of ['ai_study_turns','study_source_items','study_source_searches','study_questions','study_plans','study_plan_bindings','study_plan_requests',
      'study_memory','study_memory_timing','study_withdrawn_sources','study_original_turns','study_original_feedback']){
      if(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))this.db.exec(`DELETE FROM ${table}`);
    }
  }
  createDevice(name,isLocal=false) {
    const token=randomBytes(32).toString('base64url'),deviceId=randomUUID();
    this.db.prepare('INSERT INTO devices(id,name,token_hash,is_local,created_at) VALUES (?,?,?,?,?)').run(deviceId,String(name||'设备').slice(0,100),hash(token),isLocal?1:0,new Date().toISOString());
    return {deviceId,token,...this.health()};
  }
  authenticate(token) {
    if(!token || typeof token!=='string' || token.length>200) throw new ServiceError('请先在 PC 配对此设备。','UNPAIRED',401);
    const device=this.db.prepare('SELECT id,name,is_local,revoked,ack_seq FROM devices WHERE token_hash=?').get(hash(token));
    if(!device || device.revoked) throw new ServiceError('设备未配对或授权已撤销。','UNPAIRED',401);
    return {deviceId:device.id,name:device.name,isLocal:!!device.is_local,ackSeq:device.ack_seq};
  }
  pairCode() { const code=String(randomInt(100000,1000000));this.pairing={code,expiresAt:Date.now()+5*60_000};return {code,expiresAt:new Date(this.pairing.expiresAt).toISOString()}; }
  pair(code,name,address) {
    const attempt=this.pairAttempts.get(address)||{count:0,since:Date.now()};
    if(Date.now()-attempt.since>5*60_000){attempt.count=0;attempt.since=Date.now();}
    if(attempt.count>=10)throw new ServiceError('尝试过多，请五分钟后重试。','RATE_LIMIT',429);
    attempt.count++;this.pairAttempts.set(address,attempt);
    const input=Buffer.from(String(code||'')),expected=Buffer.from(this.pairing?.code||'');
    if(!this.pairing || this.pairing.expiresAt<Date.now() || input.length!==expected.length || !timingSafeEqual(input,expected))throw new ServiceError('配对码无效或已过期。','PAIR_CODE_INVALID',400);
    this.pairing=null;this.pairAttempts.delete(address);
    return this.createDevice(name,false);
  }
  devices() { return this.db.prepare('SELECT id,name,is_local AS isLocal,revoked,ack_seq AS ackSeq,created_at AS createdAt FROM devices ORDER BY created_at').all(); }
  revokeDevice(id) { this.db.prepare('UPDATE devices SET revoked=1 WHERE id=?').run(id);return {ok:true}; }
  push(commands,deviceId,epoch) {
    this.assertEpoch(epoch);
    if(!Array.isArray(commands)||commands.length>500)throw new ServiceError('一次最多同步 500 项操作。');
    const seen=new Map();
    for(const command of commands) {
      this.validateEnvelope(command,deviceId);
      this.assertProposalOperation(command.opId);
      const digest=fingerprint(command);
      if(seen.has(command.opId)&&seen.get(command.opId)!==digest)throw new ServiceError('同一批次重复操作编号的内容不一致。','OP_ID_REUSED',409);
      seen.set(command.opId,digest);
      if(this.operation(command.opId)) {
        if(this.operationOwner(command.opId)!==deviceId)throw new ServiceError('操作编号已由另一设备使用。','OP_ID_REUSED',409);
        this.assertFingerprint(command.opId,command);
      }
    }
    return {receipts:commands.map(command=>this.publicReceipt(this.apply(command,deviceId),deviceId)),serverEpoch:this.getMeta('serverEpoch')};
  }
  validateEnvelope(command,deviceId) {
    if(!plain(command)||!validId(command.opId)||!TABLES.includes(command.entityType)||!validId(command.entityId)||!Number.isSafeInteger(command.baseRevision)||command.baseRevision<0||command.deviceId!==deviceId)throw new ServiceError('操作格式或设备编号无效。');
    if(!['create','patch','delete','restore','setCompleted'].includes(command.action))throw new ServiceError('操作类型无效。');
    if(command.dependsOn && (!Array.isArray(command.dependsOn)||command.dependsOn.length>100||!command.dependsOn.every(validId)))throw new ServiceError('操作依赖无效。');
    if(!Number.isSafeInteger(command.clientSeq)||command.clientSeq<0)throw new ServiceError('客户端操作序号无效。');
  }
  apply(command,deviceId) {
    this.validateEnvelope(command,deviceId);
    return this.transaction(()=>this.applyInside(command,deviceId));
  }
  applyInside(command,deviceId,{proposalId,beforeReceipt}={}) {
    this.assertProposalOperation(command.opId,proposalId);
    if(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='study_forgotten_entities'").get() &&
       this.db.prepare('SELECT 1 FROM study_forgotten_entities WHERE type=? AND id=?').get(command.entityType,command.entityId))
      return {opId:command.opId,status:'rejected',changed:[],error:{code:'STUDY_MEMORY_FORGOTTEN',message:'此记录已忘掉。',retryable:false}};
    const oldReceipt=this.operation(command.opId);
    if(oldReceipt) {
      if(this.operationOwner(command.opId)!==deviceId)throw new ServiceError('操作编号已由另一设备使用。','OP_ID_REUSED',409);
      this.assertFingerprint(command.opId,command);
      if(oldReceipt.status==='blocked')this.db.prepare('DELETE FROM operations WHERE op_id=?').run(command.opId);
      else return {...oldReceipt,status:oldReceipt.status==='applied'?'duplicate':oldReceipt.status};
    }
    const current=this.record(command.entityType,command.entityId),currentRevision=current?.revision||0;
    if(this.isForeignStudyRecord(command.entityType,current,deviceId))
      return {opId:command.opId,status:'rejected',changed:[],error:{code:'STUDY_SCOPE_INVALID',message:'记录不属于此体验档。',retryable:false}};
    const studyReview=command.entityType==='reviews'&&isStudyQuestionReview(current?.snapshot);
    let baseline=command.baseRevision;
    for(const id of command.dependsOn||[]) {
      const dependency=this.operation(id);
      if(this.operationOwner(id)!==deviceId||!dependency||!['applied','duplicate'].includes(dependency.status))return this.storeReceipt(deviceId,{opId:command.opId,status:'blocked',changed:[],error:{code:'DEPENDENCY_BLOCKED',message:'前置操作尚未完成或需要处理冲突。',retryable:true}},command,proposalId);
      const previous=dependency.changed?.find(c=>c.entityType===command.entityType&&c.record.id===command.entityId);
      if(previous&&!proposalId&&!studyReview)baseline=previous.record.revision;
    }
    let validatedCommand;
    try { validatedCommand=prepareStudyReviewCommand(this,command,current,deviceId); }
    catch(error) {
      return this.storeReceipt(deviceId,{opId:command.opId,status:'rejected',revision:currentRevision,changed:[],error:{code:error.code||'VALIDATION',message:error.message,retryable:false}},command,proposalId);
    }
    let conflict=baseline!==currentRevision;
    if(command.action==='create'&&current)conflict=true;
    if(command.action!=='create'&&!current)conflict=true;
    if(current?.deletedAt&&!['restore','delete'].includes(command.action))conflict=true;
    if(!proposalId&&!studyReview&&conflict&&current&&!current.deletedAt&&['patch','setCompleted'].includes(command.action)&&baseline>0) {
      const row=this.db.prepare('SELECT json FROM history WHERE type=? AND id=? AND revision=?').get(command.entityType,command.entityId,baseline);
      if(row) {
        const base=JSON.parse(row.json),fields=command.action==='setCompleted'?['completed']:Object.keys(command.payload||{});
        if(!base.deletedAt&&fields.length&&fields.every(key=>same(base[key],current[key])))conflict=false;
      }
    }
    if(conflict) {
      if(proposalId)return this.storeReceipt(deviceId,{opId:command.opId,status:'conflict',revision:currentRevision,changed:[],error:{code:'PROPOSAL_TARGET_CHANGED',message:'目标记录已经变化，请重新生成提案。'}},command,proposalId);
      const item={id:randomUUID(),command,serverRecord:current,createdAt:new Date().toISOString()};
      this.db.prepare('INSERT INTO conflicts(id,device_id,json) VALUES (?,?,?)').run(item.id,deviceId,JSON.stringify(item));
      return this.storeReceipt(deviceId,{opId:command.opId,status:'conflict',revision:currentRevision,changed:[],conflict:item},command);
    }
    let result;
    try { result=applyCommand(this.snapshot(),validatedCommand); }
    catch(error) {
      return this.storeReceipt(deviceId,{opId:command.opId,status:'rejected',revision:currentRevision,changed:[],error:{code:error.code||'VALIDATION',message:error.message,retryable:false}},command,proposalId);
    }
    const changed=result.changed.map(({entityType,record})=>({entityType,record:{...record,revision:(this.record(entityType,record.id)?.revision||0)+1}}));
    for(const change of changed)this.saveRecord(change.entityType,change.record);
    const revision=changed.find(c=>c.entityType===command.entityType&&c.record.id===command.entityId)?.record.revision||currentRevision;
    const receipt={opId:command.opId,status:'applied',revision,changed};
    beforeReceipt?.(receipt);
    return this.storeReceipt(deviceId,receipt,command,proposalId);
  }
  pull(after=0,limit=300,deviceId) {
    if(!Number.isSafeInteger(after)||after<0||!Number.isInteger(limit)||limit<1||limit>2000)throw new ServiceError('同步位置无效。');
    const rows=this.db.prepare('SELECT seq,type,json FROM changes WHERE seq>? ORDER BY seq LIMIT ?').all(after,limit+1);
    const hasMore=rows.length>limit,changes=rows.slice(0,limit).map(r=>({seq:r.seq,entityType:r.type,record:this.publicRecord(r.type,JSON.parse(r.json),deviceId)}));
    return {changes,nextSeq:changes.at(-1)?.seq??after,hasMore,serverEpoch:this.getMeta('serverEpoch')};
  }
  ack(deviceId,seq) {
    if(!Number.isSafeInteger(seq)||seq<0||seq>this.seq())throw new ServiceError('确认同步位置无效。');
    this.db.prepare('UPDATE devices SET ack_seq=MAX(ack_seq,?) WHERE id=?').run(seq,deviceId);return {ok:true,seq};
  }
  conflict(id,deviceId) {
    const row=this.db.prepare('SELECT json,resolved FROM conflicts WHERE id=? AND device_id=?').get(id,deviceId);
    if(!row)throw new ServiceError('找不到此冲突。','NOT_FOUND',404);
    return {...JSON.parse(row.json),resolved:!!row.resolved};
  }
  conflicts(deviceId) { return this.db.prepare('SELECT json FROM conflicts WHERE device_id=? AND resolved=0 ORDER BY rowid').all(deviceId).map(r=>this.publicConflict(JSON.parse(r.json))); }
  resolveConflict(id,body,deviceId) {
    if(!validId(body.opId)||!['local','server','restoreLocal'].includes(body.choice)||!Number.isSafeInteger(body.expectedRevision))throw new ServiceError('冲突处理参数无效。');
    if(body.choice==='restoreLocal'&&body.confirmation!=='恢复并采用本地修改')throw new ServiceError('恢复已删除的记录需要明确确认。','RESTORE_CONFIRMATION_REQUIRED');
    return this.transaction(()=>{
      const prior=this.operation(body.opId);
      if(prior) {
        if(this.operationOwner(body.opId)!==deviceId)throw new ServiceError('操作编号已使用。','OP_ID_REUSED',409);
        this.assertFingerprint(body.opId,{conflictId:id,...body});
        return this.publicReceipt({...prior,status:'duplicate'});
      }
      const conflict=this.conflict(id,deviceId),old=conflict.command,current=this.record(old.entityType,old.entityId),revision=current?.revision||0;
      if(conflict.resolved)throw new ServiceError('冲突已经处理，请刷新同步状态。','CONFLICT_RESOLVED',409);
      if(revision!==body.expectedRevision)throw new ServiceError('PC 数据已再次变化，请比较最新版本。','CONFLICT_CHANGED',409,this.publicConflict({...conflict,serverRecord:current}));
      let result;
      if(body.choice==='server')result={opId:body.opId,status:'applied',revision,changed:current?[{entityType:old.entityType,record:current}]:[],discarded:true};
      else {
        if(current?.deletedAt&&!['restore','delete'].includes(old.action)&&body.choice!=='restoreLocal')throw new ServiceError('记录已删除。请先保留本地副本，再显式恢复，不能以编辑自动复活。','EDIT_DELETED',409);
        let baseline=revision,restoration=[];
        if(body.choice==='restoreLocal'){
          if(!current?.deletedAt||['restore','delete'].includes(old.action))throw new ServiceError('这项差异无需恢复已删除记录，请重新核对。','RESTORE_NOT_APPLICABLE',409);
          const restored=this.applyInside({...old,opId:body.opId+':restore',action:'restore',payload:{},changedFields:[],baseRevision:revision,dependsOn:[]},deviceId);
          if(restored.status!=='applied')throw new ServiceError('记录未能恢复，尚未应用本地编辑。','RESTORE_FAILED',422);baseline=restored.revision;restoration=restored.changed;
        }
        let action=old.action;
        if(action==='create'&&current)action='patch';
        if(action!=='create'&&!current)throw new ServiceError('记录已不存在，请把本地内容另存为新记录。','RECORD_MISSING',409);
        result=this.applyInside({...old,opId:body.opId,action,baseRevision:baseline,dependsOn:[]},deviceId);
        if(result.status!=='applied'){if(restoration.length)throw new ServiceError('本地编辑无法应用，恢复操作已回退。','RESTORE_EDIT_FAILED',422);return result;}
        if(restoration.length){const combined=new Map([...restoration,...result.changed].map(c=>[c.entityType+':'+c.record.id,c]));result={...result,changed:[...combined.values()],restored:true};}
      }
      const receipt={...result,resolvedOpId:old.opId,conflictId:id};
      this.storeReceipt(deviceId,receipt,{conflictId:id,...body});
      this.storeReceipt(deviceId,{...receipt,opId:old.opId});
      this.db.prepare('UPDATE conflicts SET resolved=1 WHERE id=?').run(id);
      return this.publicReceipt(receipt);
    });
  }
  putAttachment(hashValue,buffer,mime='application/octet-stream') {
    if(!/^[a-f0-9]{64}$/.test(hashValue)||!Buffer.isBuffer(buffer)||buffer.length>100*1024*1024)throw new ServiceError('附件格式或大小无效。');
    if(hash(buffer)!==hashValue)throw new ServiceError('附件校验失败，请重新上传。','HASH_MISMATCH',422);
    const file=path.join(this.filesDir,hashValue);
    if(!existsSync(file)) {
      const temp=path.join(this.filesDir,`${hashValue}.${randomUUID()}.tmp`);
      writeFileSync(temp,buffer);renameSync(temp,file);
    }
    this.setMeta(`attachment:${hashValue}`,JSON.stringify({mime:String(mime).split(';')[0].slice(0,200),size:buffer.length}));
    return {hash:hashValue,size:buffer.length,available:true};
  }
  attachment(hashValue) {
    if(!/^[a-f0-9]{64}$/.test(hashValue))throw new ServiceError('附件编号无效。');
    const file=path.join(this.filesDir,hashValue);
    if(!existsSync(file))throw new ServiceError('附件尚未上传。','ATTACHMENT_PENDING',404);
    const meta=JSON.parse(this.getMeta(`attachment:${hashValue}`)||'{}');
    return {buffer:readFileSync(file),mime:meta.mime||'application/octet-stream'};
  }
  backup(deviceId) {
    return this.transaction(()=>{
      const state=this.publicState(this.snapshot(),deviceId),attachments=[];
      // Back up every complete blob, including blobs whose metadata command is still pending.
      for(const filename of readdirSync(this.filesDir).filter(v=>/^[a-f0-9]{64}$/.test(v))) {
        const content=this.attachment(filename),record=state.collections.attachments.find(a=>a.hash===filename);
        attachments.push({hash:filename,mime:content.mime,name:record?.name||filename,data:content.buffer.toString('base64')});
      }
      const counts=Object.fromEntries(TABLES.map(t=>[t,state.collections[t].length]));
      return {format:'mengyan-backup',version:1,schemaVersion:1,createdAt:new Date().toISOString(),...this.health(),state,attachments,
        ...(this.studyBank&&{studyBank:this.studyBank.export(deviceId)}),manifest:{counts,stateHash:hash(JSON.stringify(state))}};
    });
  }
  serverSettings() {
    let value={};try{value=JSON.parse(this.getMeta('private:server-settings')||'{}');}catch{}
    return {autoBackupEnabled:value.autoBackupEnabled!==false,lastBackupAt:this.getMeta('lastBackupAt')||null};
  }
  saveServerSettings(input) {
    if(typeof input.autoBackupEnabled!=='boolean')throw new ServiceError('自动备份设置无效。');
    this.setMeta('private:server-settings',JSON.stringify({autoBackupEnabled:input.autoBackupEnabled}));return this.serverSettings();
  }
  automaticBackup() {
    if(!this.serverSettings().autoBackupEnabled)return null;
    const seq=this.seq(),epoch=this.getMeta('serverEpoch');
    const marker=epoch+':'+seq+(this.studyBank?':'+(this.getMeta('bankRevision')||'0'):'');
    if(this.getMeta('lastBackupMarker')===marker)return null;
    const backup=this.backup(),directory=path.join(this.dataDir,'backups');mkdirSync(directory,{recursive:true});
    const filename=`${new Date().toISOString().replace(/[:.]/g,'-')}-${epoch.slice(0,8)}-${seq}.json`;
    const target=path.join(directory,filename),temp=target+'.tmp';writeFileSync(temp,JSON.stringify(backup));renameSync(temp,target);
    this.setMeta('lastBackupMarker',marker);this.setMeta('lastBackupAt',backup.createdAt);
    const files=readdirSync(directory).filter(f=>/^\d{4}-\d{2}-\d{2}T[a-zA-Z0-9-]+\.json$/.test(f)).sort();
    for(const old of files.slice(0,-10)) {
      const candidate=path.resolve(directory,old);
      if(candidate.startsWith(path.resolve(directory)+path.sep))unlinkSync(candidate);
    }
    return {path:target,createdAt:backup.createdAt};
  }
  resetAll(confirmation) {
    if(confirmation!=='清空全部记录')throw new ServiceError('请输入“清空全部记录”后再执行。','RESET_CONFIRMATION_REQUIRED',400);
    // A failed rescue snapshot must leave the current database intact. Forced reset
    // snapshots are excluded from routine ten-file automatic-backup rotation.
    const backup=this.backup();this.validateBackup(backup);
    const directory=path.join(this.dataDir,'backups');mkdirSync(directory,{recursive:true});
    const filename=`before-reset-${new Date().toISOString().replace(/[:.]/g,'-')}-${randomUUID().slice(0,8)}.json`;
    const target=path.join(directory,filename),temp=target+'.tmp',fd=openSync(temp,'wx');
    try{writeFileSync(fd,JSON.stringify(backup));fsyncSync(fd);}finally{closeSync(fd);}
    renameSync(temp,target);
    const result=this.transaction(()=>{
      this.db.exec('DELETE FROM records;DELETE FROM history;DELETE FROM changes;DELETE FROM operations;DELETE FROM conflicts;DELETE FROM previews;DELETE FROM ai_proposals;');
      this.clearStudyTurns();
      this.db.prepare('UPDATE devices SET ack_seq=0').run();this.setMeta('serverEpoch',randomUUID());
      return {ok:true,serverEpoch:this.getMeta('serverEpoch'),backupFile:target};
    });
    this.studyBank?.flush();
    return result;
  }
  rescueBackup(prefix) {
    const backup=this.backup();this.validateBackup(backup);const directory=path.join(this.dataDir,'backups');mkdirSync(directory,{recursive:true});
    const target=path.join(directory,`${prefix}-${new Date().toISOString().replace(/[:.]/g,'-')}-${randomUUID().slice(0,8)}.json`),temp=target+'.tmp',fd=openSync(temp,'wx');
    try{writeFileSync(fd,JSON.stringify(backup));fsyncSync(fd);}finally{closeSync(fd);}renameSync(temp,target);return target;
  }
  scrubAutomaticStudyBackups(ids){
    const directory=path.join(this.dataDir,'backups');
    if(!existsSync(directory))return;
    for(const entry of readdirSync(directory,{withFileTypes:true})){
      if(!entry.isFile()||!(/^(?:before-(?:reset|restore|recovery)-)?\d{4}-\d{2}-\d{2}T[a-zA-Z0-9-]+\.json$/).test(entry.name))continue;
      const target=path.join(directory,entry.name);
      const backup=JSON.parse(readFileSync(target,'utf8'));
      if(backup.serverId!==this.getMeta('serverId')||backup.serverEpoch!==this.getMeta('serverEpoch'))continue;
      let changed=false;
      for(const [type,affected] of Object.entries(ids))for(const [index,r] of backup.state.collections[type].entries()){
        if(!affected.has(r.id))continue;
        backup.state.collections[type][index]=this.record(type,r.id);
        changed=true;
      }
      if(!changed)continue;
      backup.manifest.stateHash=hash(JSON.stringify(backup.state));
      const temporary=target+'.'+randomUUID()+'.tmp',fd=openSync(temporary,'wx');
      try{
        try{writeFileSync(fd,JSON.stringify(backup));fsyncSync(fd);}finally{closeSync(fd);}
        renameSync(temporary,target);
      }finally{if(existsSync(temporary))unlinkSync(temporary);}
    }
  }
  validateBackup(input) {
    if(!plain(input)||!plain(input.state)||input.state.schemaVersion!==1||!plain(input.state.collections))throw new ServiceError('备份格式或版本不受支持。','BACKUP_INVALID',422);
    this.studyBank?.validate(input.studyBank);
    const state=emptyState(),counts={};
    const forgotten=this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='study_forgotten_entities'").get() &&
      this.db.prepare('SELECT 1 FROM study_forgotten_entities WHERE type=? AND id=?');
    for(const type of TABLES) {
      const records=Object.hasOwn(input.state.collections,type)?input.state.collections[type]:[];
      if(!Array.isArray(records)||records.length>200_000)throw new ServiceError(`备份 ${type} 内容无效。`,'BACKUP_INVALID',422);
      const seen=new Set();
      for(const r of records) {
        if(!plain(r)||!validId(r.id)||seen.has(r.id)||!Number.isSafeInteger(r.revision??0)||(r.revision??0)<0)throw new ServiceError(`备份 ${type} 记录编号重复或结构无效。`,'BACKUP_INVALID',422);
        seen.add(r.id);
        if(forgotten && ['messages','reviews'].includes(type) && forgotten.get(type,r.id) &&
          (!r.deletedAt || (type==='messages'?r.content!=='已忘掉':r.snapshot || r.text!=='已忘掉' || r.title!=='已忘掉的复盘')))
          throw new ServiceError('备份含有本档要求忘掉的学习记录。','STUDY_MEMORY_FORGOTTEN',409);
        if(r.deletedAt && !Number.isFinite(Date.parse(r.deletedAt)))throw new ServiceError('备份删除时间无效。','BACKUP_INVALID',422);
      }
      state.collections[type]=records;counts[type]=records.length;
    }
    if(JSON.stringify(state).length>JSON_MAX)throw new ServiceError('备份数据过大。','BACKUP_TOO_LARGE',413);
    try { validateState(state); }
    catch(error) { throw new ServiceError(`备份记录校验失败：${error.message}`,'BACKUP_INVALID',422); }
    const attachments=input.attachments||[];
    if(!Array.isArray(attachments)||attachments.length>20_000)throw new ServiceError('备份附件列表无效。','BACKUP_INVALID',422);
    for(const a of attachments) {
      if(!plain(a)||!/^[a-f0-9]{64}$/.test(a.hash)||typeof a.data!=='string'||hash(Buffer.from(a.data,'base64'))!==a.hash)throw new ServiceError('备份附件校验失败。','HASH_MISMATCH',422);
      if(Buffer.from(a.data,'base64').length>100*1024*1024)throw new ServiceError('备份附件过大。','BACKUP_TOO_LARGE',413);
    }
    if(input.manifest?.stateHash && hash(JSON.stringify(input.state))!==input.manifest.stateHash)throw new ServiceError('备份数据校验失败。','HASH_MISMATCH',422);
    const attached=new Set(attachments.map(a=>a.hash));
    const missingAttachments=state.collections.attachments.filter(a=>!a.deletedAt&&!attached.has(a.hash)&&!existsSync(path.join(this.filesDir,a.hash||''))).map(a=>a.hash);
    return {state:this.publicState(state),attachments,counts,missingAttachments};
  }
  previewImport(input,deviceId) {
    const checked=this.validateBackup(input),conflicts=[];
    for(const type of TABLES)for(const r of checked.state.collections[type]) {
      const current=this.record(type,r.id);
      const serverRecord=this.publicRecord(type,current);
      if(serverRecord&&!same(cleanBusiness(serverRecord),cleanBusiness(r)))conflicts.push({entityType:type,id:r.id,serverRecord,incoming:r});
    }
    const id=randomUUID(),digest=hash(JSON.stringify(input));
    this.db.prepare('INSERT INTO previews(id,hash,json,created_at) VALUES (?,?,?,?)').run(id,digest,JSON.stringify({deviceId,input}),Date.now());
    this.db.prepare('DELETE FROM previews WHERE created_at<?').run(Date.now()-24*3600_000);
    return {previewId:id,hash:digest,counts:checked.counts,conflicts,missingAttachments:checked.missingAttachments};
  }
  previewRecovery(input,deviceId) {
    const checked=this.validateBackup(input),server=this.publicState(this.snapshot()),conflicts=[];let additions=0;
    for(const type of TABLES)for(const record of checked.state.collections[type]){const current=server.collections[type].find(r=>r.id===record.id);if(!current)additions++;else if(fingerprint(cleanBusiness(current))!==fingerprint(cleanBusiness(record)))conflicts.push({entityType:type,id:record.id,localRecord:record,serverRecord:current});}
    const id=randomUUID(),baseSeq=this.seq(),serverEpoch=this.getMeta('serverEpoch');
    const preview={kind:'recovery',deviceId,input,baseSeq,serverEpoch};const digest=fingerprint(preview);
    this.db.prepare('INSERT INTO previews(id,hash,json,created_at) VALUES (?,?,?,?)').run(id,digest,JSON.stringify(preview),Date.now());
    const phases=new Map([...server.collections.phases,...checked.state.collections.phases].filter(p=>!p.deletedAt).map(p=>[p.id,p]));
    return {previewId:id,hash:digest,baseSeq,serverEpoch,conflicts,additions,counts:checked.counts,missingAttachments:checked.missingAttachments,currentPhaseCandidates:[...phases.values()].filter(p=>p.current).map(p=>({id:p.id,name:p.name}))};
  }
  commitRecovery(body,deviceId) {
    if(body.confirmation!=='合并并恢复同步'||!validId(body.opId)||!plain(body.choices))throw new ServiceError('请核对差异并确认恢复同步。','RECOVERY_CONFIRMATION_REQUIRED');
    const prior=this.operation(body.opId);if(prior){if(this.operationOwner(body.opId)!==deviceId)throw new ServiceError('操作编号已使用。','OP_ID_REUSED',409);this.assertFingerprint(body.opId,{recovery:true,...body});return this.publicReceipt({...prior,status:'duplicate'});}
    const row=this.db.prepare('SELECT hash,json,created_at FROM previews WHERE id=?').get(body.previewId);
    if(!row||row.hash!==body.hash||Date.now()-row.created_at>3600_000)throw new ServiceError('对账预览已过期，请重新核对。','PREVIEW_EXPIRED',409);
    const preview=JSON.parse(row.json);if(preview.kind!=='recovery'||preview.deviceId!==deviceId)throw new ServiceError('对账预览不属于当前设备。','FORBIDDEN',403);
    const checked=this.validateBackup(preview.input);if(checked.missingAttachments.length)throw new ServiceError('仍有附件缺失，请先导出救援备份并补齐附件。','ATTACHMENT_MISSING',422);
    for(const a of checked.attachments)this.putAttachment(a.hash,Buffer.from(a.data,'base64'),a.mime);
    const rescueFile=this.rescueBackup('before-reconcile');
    const result=this.transaction(()=>{
      if(this.seq()!==preview.baseSeq||this.getMeta('serverEpoch')!==preview.serverEpoch)throw new ServiceError('核对期间 PC 又有新记录，请重新预览，原内容仍保留。','RECOVERY_CHANGED',409);
      const final=this.snapshot(),selected=[];
      for(const type of TABLES)for(const record of checked.state.collections[type]) {
        const rows=final.collections[type],index=rows.findIndex(r=>r.id===record.id),current=rows[index];
        if(current&&fingerprint(cleanBusiness(this.publicRecord(type,current)))===fingerprint(cleanBusiness(record)))continue;
        if(current){const choice=body.choices[type+':'+record.id];if(!['local','server'].includes(choice))throw new ServiceError('请为每项差异选择保留版本。','RECOVERY_CHOICE_REQUIRED',422);if(choice==='server')continue;}
        const next={...record,revision:(current?.revision||0)+1,updatedAt:new Date().toISOString()};if(index<0)rows.push(next);else rows[index]=next;selected.push({entityType:type,record:next});
      }
      const currentPhases=final.collections.phases.filter(p=>!p.deletedAt&&p.current);
      if(currentPhases.length>1){if(!currentPhases.some(p=>p.id===body.currentPhaseId))throw new ServiceError('两份数据有不同当前阶段，请选择一个当前阶段。','RECOVERY_PHASE_REQUIRED',422);for(const p of currentPhases)if(p.id!==body.currentPhaseId){const existing=selected.find(c=>c.entityType==='phases'&&c.record.id===p.id);p.current=false;p.revision=(this.record('phases',p.id)?.revision||0)+1;p.updatedAt=new Date().toISOString();if(!existing)selected.push({entityType:'phases',record:p});}}
      validateState(final);for(const c of selected)this.saveRecord(c.entityType,c.record);
      this.studyBank?.import(preview.input.studyBank,deviceId);
      const receipt={opId:body.opId,status:'applied',changed:selected,state:final,rescueFile,...this.health(),snapshotSeq:this.seq()};this.storeReceipt(deviceId,receipt,{recovery:true,...body});this.db.prepare('DELETE FROM previews WHERE id=?').run(body.previewId);return this.publicReceipt(receipt);
    });
    this.studyBank?.flush();
    return result;
  }
  commitImport(body,deviceId,isLocal) {
    if(!validId(body.opId)||!['merge','restore'].includes(body.strategy||'merge'))throw new ServiceError('导入参数无效。');
    const previous=this.operation(body.opId);
    if(previous) {
      if(this.operationOwner(body.opId)!==deviceId)throw new ServiceError('操作编号已使用。','OP_ID_REUSED',409);
      this.assertFingerprint(body.opId,{import:true,...body});
      return this.publicReceipt({...previous,status:'duplicate'});
    }
    const row=this.db.prepare('SELECT hash,json,created_at FROM previews WHERE id=?').get(body.previewId);
    if(!row||row.hash!==body.hash||Date.now()-row.created_at>24*3600_000)throw new ServiceError('导入预览已失效，请重新选择备份。','PREVIEW_EXPIRED',409);
    const preview=JSON.parse(row.json);
    if(preview.deviceId!==deviceId)throw new ServiceError('预览不属于当前设备。','FORBIDDEN',403);
    if(!isLocal)throw new ServiceError('完整数据导入请在 PC 本机操作。','LOCAL_ONLY',403);
    const checked=this.validateBackup(preview.input),restore=body.strategy==='restore';
    if(checked.missingAttachments.length)throw new ServiceError('备份有缺失附件，先完成附件救援再恢复。','ATTACHMENT_MISSING',422,checked.missingAttachments);
    // Write verified content-addressed blobs first; orphaned complete blobs are harmless on DB failure.
    for(const a of checked.attachments)this.putAttachment(a.hash,Buffer.from(a.data,'base64'),a.mime);
    const rescueFile=restore?this.rescueBackup('before-restore'):null;
    const result=this.transaction(()=>{
      const changed=[];
      if(!restore)for(const type of TABLES)for(const r of checked.state.collections[type]) {
        const current=this.record(type,r.id);
        if(current&&!same(cleanBusiness(this.publicRecord(type,current)),cleanBusiness(r)))throw new ServiceError('相同编号的记录有不同内容，请使用恢复或先处理差异。','IMPORT_CONFLICT',409,{entityType:type,id:r.id});
      }
      if(restore){this.db.exec('DELETE FROM records;DELETE FROM history;DELETE FROM changes;DELETE FROM operations;DELETE FROM conflicts;DELETE FROM ai_proposals;');this.clearStudyTurns();this.setMeta('serverEpoch',randomUUID());this.db.prepare('UPDATE devices SET ack_seq=0').run();}
      for(const type of TABLES)for(const r of checked.state.collections[type]) {
        if(!restore&&this.record(type,r.id))continue;
        const record={...this.publicRecord(type,r),revision:Math.max(1,r.revision||0)};this.saveRecord(type,record);changed.push({entityType:type,record});
      }
      this.studyBank?.import(preview.input.studyBank,deviceId);
      const receipt={opId:body.opId,status:'applied',changed,counts:checked.counts,restored:restore,rescueFile,...this.health()};
      this.storeReceipt(deviceId,receipt,{import:true,...body});this.db.prepare('DELETE FROM previews WHERE id=?').run(body.previewId);return this.publicReceipt(receipt);
    });
    this.studyBank?.flush();
    return result;
  }
}

