import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {dailyCheckinButton,recentStudyOverview} from '../src/judge/overview.mjs';
import {applyCommand,emptyState,list} from '../shared/domain.mjs';

test('评委样例按最近七天滚动汇总，覆盖周界',()=>{
  const fixture=fileURLToPath(new URL('../fixtures/judge/mengyan.sqlite',import.meta.url));
  const database=new DatabaseSync(fixture,{readOnly:true});
  try{
    assert.equal(database.prepare('PRAGMA quick_check').get().quick_check,'ok');
    const state=emptyState();
    for(const {type,json} of database.prepare('SELECT type,json FROM records').iterate()){
      state.collections[type].push(JSON.parse(json));
    }
    const timezone='Asia/Shanghai';
    const monday=recentStudyOverview(state,{today:'2026-12-07',timezone});
    assert.equal(monday.start,'2026-12-01');
    assert.equal(monday.byDate.length,7);
    assert.equal(monday.end,'2026-12-07');
    assert.equal(monday.actualMinutes,522);
    assert.equal(monday.completedCount,14);
    const tuesday=recentStudyOverview(state,{today:'2026-12-08',timezone});
    assert.equal(tuesday.start,'2026-12-02');
    assert.equal(tuesday.actualMinutes,366);
    assert.equal(tuesday.completedCount,10);
    const empty=recentStudyOverview(state,{today:'2026-12-31',timezone});
    assert.equal(empty.start,'2026-12-25');
    assert.equal(empty.actualMinutes,0);
    assert.equal(empty.completedCount,0);
  }finally{
    database.close();
  }
});

test('首页打卡使用当天的记录编号，并与打卡状态和奖励关联',async()=>{
  const today='2026-12-07';
  const timezone='Asia/Shanghai';
  const occurredAt='2026-12-07T04:00:00.000Z';
  let state=emptyState();
  const act=operation=>operation();
  const store={command(entityType,action,payload,entityId){
    state=applyCommand(state,{opId:'checkin-test',entityType,action,payload,entityId,occurredAt}).state;
  }};
  const first=dailyCheckinButton({today,checked:false,busy:false,act,store});
  assert.equal(first.disabled,false);
  await first.onClick();
  assert.equal(list(state,'checkins')[0].id,today);
  assert.deepEqual(list(state,'rewards').map(reward=>reward.delta),[5]);
  assert.throws(()=>first.onClick(),/记录已存在/);
  const summary=recentStudyOverview(state,{today,timezone});
  const checked=dailyCheckinButton({today,checked:summary.checkinDates.has(today),busy:false,act,store});
  assert.equal(checked.disabled,true);
  assert.equal(checked.children,'✓ 今天已打卡');
  assert.equal(summary.streak,1);
  assert.equal(list(state,'checkins').length,1);
  assert.equal(list(state,'rewards').length,1);
});
