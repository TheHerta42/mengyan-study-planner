import {flushBankFiles,putRow,storedRow} from './study-bank-store.mjs';
import {seedConfirmedStudyPlan} from './study-plans.mjs';

export function prepareJudgeSeed(db){
  db.exec(
    'CREATE TABLE IF NOT EXISTS study_bank_seed(epoch TEXT NOT NULL,id TEXT NOT NULL,updated TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(epoch,id));'+
    'CREATE TABLE IF NOT EXISTS study_judge_seeded(owner TEXT NOT NULL,epoch TEXT NOT NULL,PRIMARY KEY(owner,epoch));'+
    'CREATE TABLE IF NOT EXISTS study_memory_timing('+
    'device_id TEXT NOT NULL, epoch TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, '+
    'text TEXT NOT NULL, date TEXT, time TEXT, archived INTEGER NOT NULL DEFAULT 0, '+
    'removed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(device_id,epoch,id));'
  );
}

function seedJudgeTimings(repo,deviceId,epoch){
  const items=[
    {id:'judge-timing-regular',kind:'regular',date:'2026-11-30',time:'19:00',text:'工作日晚间固定从 19:00 开启 25 分钟专项错题复练'},
    {id:'judge-timing-deadline',kind:'deadline',date:'2026-12-20',time:null,text:'阶段三「跨情境迁移与限时综合检验」闭卷自测截止'},
    {id:'judge-timing-pinned',kind:'pinned',date:null,time:null,text:'晚课后最多安排 1 项收尾任务；不把看过解析等同于独立掌握'},
  ];
  const stmt=repo.db.prepare('INSERT OR IGNORE INTO study_memory_timing(device_id,epoch,id,kind,text,date,time,archived,removed) VALUES(?,?,?,?,?,?,?,0,0)');
  repo.transaction(()=>{
    for(const item of items)stmt.run(deviceId,epoch,item.id,item.kind,item.text,item.date,item.time);
  });
}

export function ensureJudgeDeviceSeeded(repo,deviceId){
  if(!repo.studyBank||!deviceId)return;
  prepareJudgeSeed(repo.db);
  const epoch=repo.getMeta('serverEpoch');
  if(!epoch||epoch!==repo.getMeta('judgeDemoSeedEpoch'))return;
  const done=repo.db.prepare('SELECT 1 FROM study_judge_seeded WHERE owner=? AND epoch=?').get(deviceId,epoch);
  if(done)return;
  const rows=repo.db.prepare('SELECT id,data FROM study_bank_seed WHERE epoch=? ORDER BY updated,id').all(epoch);
  repo.transaction(()=>{
    const check=repo.db.prepare('SELECT 1 FROM study_judge_seeded WHERE owner=? AND epoch=?').get(deviceId,epoch);
    if(check)return;
    for(const r of rows){
      if(!storedRow(repo,deviceId,epoch,r.id))putRow(repo,deviceId,epoch,JSON.parse(r.data));
    }
    repo.db.prepare('INSERT OR IGNORE INTO study_judge_seeded(owner,epoch) VALUES (?,?)').run(deviceId,epoch);
  });
  try{flushBankFiles(repo);}catch(error){console.warn('[mengyan-judge] 题库文件同步失败：',error?.message);}
  try{seedJudgeTimings(repo,deviceId,epoch);}catch(error){console.warn('[mengyan-judge] 预置学习约定跳过：',error?.message);}
  try{
    seedConfirmedStudyPlan(repo,deviceId,{
      week:'2026-11-30',
      goal:'用控制变量法解释实验观察，并排除替代解释',
      slots:[
        {date:'2026-12-05',time:'19:00',minutes:25},
        {date:'2026-12-06',time:'19:00',minutes:25},
      ],
    });
  }catch(error){console.warn('[mengyan-judge] 预置周计划跳过：',error?.message);}
}
