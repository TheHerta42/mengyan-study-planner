import {localDate,validDate} from '../shared/domain.mjs';
import {ServiceError} from './repository.mjs';

const kinds = new Set(['deadline','once','regular','pinned']);
const timeFormat = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const idFormat = /^[a-zA-Z0-9_-]{1,100}$/;
const scope = 'device_id=? AND epoch=?';

function invalid(message) {
  throw new ServiceError(message, 'STUDY_TIMING_INVALID', 422);
}

// Calendar dates in the study workspace use Shanghai time, including after an offline restart.
export function createStudyTiming(repository, clock = () => new Date()) {
  const db = repository.db;
  db.exec('CREATE TABLE IF NOT EXISTS study_memory_timing ('+
    'device_id TEXT NOT NULL, epoch TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, '+
    'text TEXT NOT NULL, date TEXT, time TEXT, archived INTEGER NOT NULL DEFAULT 0, '+
    'removed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(device_id,epoch,id))');
  const today = () => localDate(clock());
  const expire = db.prepare("UPDATE study_memory_timing SET archived=1 WHERE kind IN ('once','deadline') AND archived=0 AND removed=0 AND date<?");
  const supersede = db.prepare("UPDATE study_memory_timing AS older SET archived=1 WHERE kind='regular' AND archived=0 AND removed=0 AND EXISTS ("+
    "SELECT 1 FROM study_memory_timing AS newer WHERE newer.device_id=older.device_id AND newer.epoch=older.epoch AND newer.kind='regular' AND newer.removed=0 AND newer.date>older.date AND newer.date<=?)");
  function sweep() {
    const day=today();
    return repository.transaction(()=>expire.run(day).changes+supersede.run(day).changes);
  }
  sweep();

  function view(deviceId, day = today()) {
    if (!validDate(day)) invalid('请选择有效的日历日期。');
    const now = today();
    const rows = db.prepare('SELECT id,kind,text,date,time,archived FROM study_memory_timing WHERE '+scope+
      ' AND removed=0 ORDER BY rowid DESC').all(deviceId,repository.getMeta('serverEpoch'));
    const items = rows.map(row => ({...row, archived:!!row.archived}));
    const active = items.filter(item => !item.archived);
    const once = active.find(item => item.kind==='once' && item.date===day);
    const regular = active.filter(item => item.kind==='regular' && item.date<=day).sort((a,b)=>b.date.localeCompare(a.date))[0];
    return {today:now,items,effectiveTime:(once||regular)?.time||null};
  }

  function save(deviceId, body) {
    repository.assertEpoch(body.serverEpoch);
    if (!idFormat.test(String(body.id)) || typeof body.id!=='string') invalid('时段记录编号无效。');
    const args = [deviceId,body.serverEpoch];
    if (body.remove===true) {
      db.prepare("UPDATE study_memory_timing SET archived=1,removed=1,text='',time=NULL,date=NULL WHERE "+scope+" AND id=?")
        .run(...args,body.id);
      return view(deviceId);
    }
    const {id,kind}=body;
    if (!kinds.has(kind) || typeof body.text!=='string' || !body.text.trim() || body.text.trim().length>180)
      invalid('请填写不超过 180 字的学习约定。');
    const text=body.text.trim();
    const time = kind==='once' || kind==='regular' ? body.time : null;
    if ((kind==='once' || kind==='regular') && !timeFormat.test(time)) invalid('请选择有效的开始时间。');
    const old=db.prepare('SELECT * FROM study_memory_timing WHERE '+scope+' AND id=?').get(...args,id);
    const date = kind==='pinned' ? null : kind==='regular' ? body.date || old?.date || today() : body.date;
    if (kind!=='pinned' && !validDate(date)) invalid('请选择有效的日期。');
    if (old) {
      if (!old.removed && old.kind===kind && old.text===text && old.date===date && old.time===time) return view(deviceId);
      throw new ServiceError('这条记录已经变更，重新打开后可以新增或移除约定。','STUDY_TIMING_CHANGED',409);
    }
    if (kind==='regular') db.prepare("UPDATE study_memory_timing SET archived=1 WHERE "+scope+
      " AND kind='regular' AND archived=0 AND (date=? OR (date<? AND ?<=?))").run(...args,date,date,date,today());
    if (kind==='once') db.prepare("UPDATE study_memory_timing SET archived=1 WHERE "+scope+
      " AND kind='once' AND archived=0 AND date=?").run(...args,date);
    db.prepare('INSERT INTO study_memory_timing(device_id,epoch,id,kind,text,date,time,archived) VALUES(?,?,?,?,?,?,?,?)')
      .run(...args,id,kind,text,date,time,Number((kind==='deadline'||kind==='once') && date<today()));
    return view(deviceId);
  }

  async function handle({request,response,device,url,json,jsonBody}) {
    sweep();
    if (request.method==='GET') return json(response,200,view(device.deviceId,url.searchParams.get('date')||today()));
    if (request.method!=='POST') throw new ServiceError('不支持此项操作。','METHOD_NOT_ALLOWED',405);
    const data=await jsonBody(request,4096);
    return json(response,200,repository.transaction(()=>save(device.deviceId,data)));
  }
  return {sweep,view,save,handle};
}
