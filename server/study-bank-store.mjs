import {existsSync,lstatSync,mkdirSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fingerprint,ServiceError} from './repository.mjs';

const idPattern=/^[a-zA-Z0-9:_-]{1,160}$/;
export const validBankId=value=>typeof value==='string'&&idPattern.test(value);
export const marks=['unmarked','correct','wrong'];
export function bankError(message,code='BANK_INVALID',status=422){throw new ServiceError(message,code,status);}
export function bankText(value,limit,required=false){
  if(value==null&&!required)return '';
  if(typeof value!=='string'||value.length>limit||(required&&!value.trim()))bankError('文字为空或超出允许的长度。');
  return value.trim();
}
export const category=value=>bankText(value,64)||'待分类';
const scope='owner=? AND epoch=?';
export function storedRows(repo,owner,epoch){
  return repo.db.prepare('SELECT data FROM study_bank WHERE '+scope+' ORDER BY updated DESC,id').all(owner,epoch).map(r=>JSON.parse(r.data));
}
export function storedRow(repo,owner,epoch,id){
  const row=repo.db.prepare('SELECT data FROM study_bank WHERE '+scope+' AND id=?').get(owner,epoch,id);
  return row && JSON.parse(row.data);
}
function segment(label){
  const safe=label.normalize('NFKC').replace(/[<>:"/\\|?*\p{Cc}]/gu,'_').replace(/[ .]+$/g,'').trim().slice(0,36);
  // Escaped and case-folding names stay distinct on Windows, including CON and "..".
  if(/^(?:con|prn|aux|nul|conin\$|conout\$|com\d|lpt\d)(?:\.|$)/i.test(safe))return '分类-'+safe+'-'+fingerprint(label).slice(0,8);
  return (!safe||safe!==label||safe!==safe.toLowerCase())
    ? (safe.replace(/^\.+/,'')||'分类')+'-'+fingerprint(label).slice(0,8) : safe;
}
function parts(owner,row){
  return [segment(row.type),segment(row.subject),(row.kind==='note'?'笔记-':'题目-')+fingerprint([owner,row.id]).slice(0,32)+'.json'];
}
function dirty(repo,owner,row){
  repo.db.prepare('INSERT OR REPLACE INTO study_bank_files(path,owner,id) VALUES(?,?,?)').run(JSON.stringify(parts(owner,row)),owner,row.id);
}
export function putRow(repo,owner,epoch,row){
  const prior=storedRow(repo,owner,epoch,row.id);
  if(prior)dirty(repo,owner,prior);
  repo.db.prepare('INSERT OR REPLACE INTO study_bank(owner,epoch,id,updated,data) VALUES(?,?,?,?,?)')
    .run(owner,epoch,row.id,row.updatedAt,JSON.stringify(row));
  dirty(repo,owner,row);
  repo.setMeta('bankRevision',String(1+Number(repo.getMeta('bankRevision')||0)));
}
export function publicQuestion(row){
  const {solution,explanation,...rest}=row;
  return rest.revealedAt||rest.answer||rest.mark!=='unmarked'?{...rest,solution:solution||'',explanation:explanation||''}:rest;
}
function folderWithin(root,parts,create){
  let dir=root;
  for(const component of parts){
    dir=path.join(dir,component);
    if(!existsSync(dir)){if(!create)return null;mkdirSync(dir);}
    const st=lstatSync(dir);
    if(!st.isDirectory()||st.isSymbolicLink())bankError('题库文件夹暂时无法安全写入。','BANK_FOLDER',500);
  }
  return dir;
}
export function flushBankFiles(repo){
  const pending=repo.db.prepare('SELECT * FROM study_bank_files').all();
  for(const op of pending){
    const names=JSON.parse(op.path);
    const row=storedRow(repo,op.owner,repo.getMeta('serverEpoch'),op.id);
    const desired=row && JSON.stringify(parts(op.owner,row))===op.path;
    const dir=folderWithin(repo.dataDir,['题库',...names.slice(0,-1)],!!desired);
    if(dir){
      const target=path.join(dir,names[2]);
      if(desired){
        const tmp=target+'.'+randomUUID()+'.tmp';
        try{
          const display=row.kind==='question'?publicQuestion(row):row;
          writeFileSync(tmp,JSON.stringify(display,null,2)+'\n',{encoding:'utf8',flag:'wx'});
          renameSync(tmp,target);
        }finally{if(existsSync(tmp))unlinkSync(tmp);}
      }else if(existsSync(target))unlinkSync(target);
    }
    repo.db.prepare('DELETE FROM study_bank_files WHERE path=?').run(op.path);
  }
}
// Disk mirrors hold original bank content. Legacy/linked sources keep reference IDs only;
// they are read through their current authorization when opening the bank.
function validBackupRow(row){
  if(!row||!validBankId(row.id)||!['question','note'].includes(row.kind)||!Number.isSafeInteger(row.version)||row.version<1||
     !Number.isFinite(Date.parse(row.createdAt))||!Number.isFinite(Date.parse(row.updatedAt)))return false;
  bankText(row.type,64,true);bankText(row.subject,64,true);
  if(row.kind==='note'){
    bankText(row.title,260,true);bankText(row.text,16000,true);
    if(!['link','text','summary'].includes(row.origin))return false;
    if(row.sourceUrl && !/^https?:\/\//i.test(row.sourceUrl))return false;
  }else{
    if(!['reference','generated','chat','legacy'].includes(row.origin)||!marks.includes(row.mark))return false;
    if(['reference','generated'].includes(row.origin))bankText(row.prompt,16000,true);
    if(row.selectedNoteId!==undefined && (row.origin!=='generated'||!validBankId(row.selectedNoteId)))return false;
    if(row.topic!==undefined)bankText(row.topic,300);
    if(row.origin==='chat' && (!validBankId(row.messageId)||!validBankId(row.chatId)))return false;
    if(['chat','legacy'].includes(row.origin)&&['prompt','solution','explanation'].some(k=>row[k]))return false;
    if(row.revealedAt&&!Number.isFinite(Date.parse(row.revealedAt)))return false;
    bankText(row.answer,16000);bankText(row.remark,8000);
  }
  return true;
}

export function setupBankStore(repo){
  repo.db.exec('CREATE TABLE IF NOT EXISTS study_bank(owner TEXT,epoch TEXT,id TEXT,updated TEXT,data TEXT NOT NULL,PRIMARY KEY(owner,epoch,id));'+
    'CREATE TABLE IF NOT EXISTS study_bank_requests(owner TEXT,epoch TEXT,op TEXT,digest TEXT,item TEXT,PRIMARY KEY(owner,epoch,op));'+
    'CREATE TABLE IF NOT EXISTS study_bank_files(path TEXT PRIMARY KEY,owner TEXT,id TEXT);');
  mkdirSync(path.join(repo.dataDir,'题库'),{recursive:true});
  repo.studyBank={
    export(owner){
      const epoch=repo.getMeta('serverEpoch');
      const rows=owner?storedRows(repo,owner,epoch).map(item=>({item})):
        repo.db.prepare('SELECT owner,data FROM study_bank WHERE epoch=? ORDER BY owner,id').all(epoch).map(r=>({owner:r.owner,item:JSON.parse(r.data)}));
      const data={version:1,scope:owner?'device':'profile',rows};
      return {...data,hash:fingerprint(data)};
    },
    validate(backup){
      if(backup===undefined)return;
      if(!backup||backup.version!==1||!['device','profile'].includes(backup.scope)||!Array.isArray(backup.rows)||backup.rows.length>100000)
        bankError('题库备份格式无效。','BACKUP_INVALID');
      const {hash,...data}=backup;
      if(hash!==fingerprint(data))bankError('题库备份校验失败。','HASH_MISMATCH');
      const seen=new Set();
      for(const pair of backup.rows){
        if(!pair||!validBackupRow(pair.item)||(backup.scope==='profile'&&!validBankId(pair.owner)))bankError('题库记录格式无效。','BACKUP_INVALID');
        const key=JSON.stringify([pair.owner||'',pair.item.id]);if(seen.has(key))bankError('备份包含重复题目。','BACKUP_INVALID');seen.add(key);
      }
    },
    reset(){
      for(const r of repo.db.prepare('SELECT owner,data FROM study_bank').all())dirty(repo,r.owner,JSON.parse(r.data));
      repo.db.exec('DELETE FROM study_bank; DELETE FROM study_bank_requests;');
    },
    import(backup,deviceId){
      if(!backup)return;
      const epoch=repo.getMeta('serverEpoch');
      const owners=new Set(backup.rows.map(r=>r.owner));
      for(const {owner,item} of backup.rows){
        const known=owner&&repo.db.prepare('SELECT 1 FROM devices WHERE id=?').get(owner);
        const destination=backup.scope==='device'||(!known&&owners.size===1)?deviceId:owner;
        const existing=storedRow(repo,destination,epoch,item.id);
        if(existing && fingerprint(existing)!==fingerprint(item))bankError('同一题库记录已有不同版本，请先核对备份。','IMPORT_CONFLICT',409);
        if(!existing)putRow(repo,destination,epoch,item);
      }
    },
    flush:()=>flushBankFiles(repo),
  };
  flushBankFiles(repo);
}
