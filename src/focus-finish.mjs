import {localDate} from '../shared/domain.mjs';

// Pure snapshot: a retry must not recalculate elapsed time or generate a new ID.
export function freezeFocusFinish(timer,{now=Date.now(),timezone='Asia/Shanghai',overrideSeconds}={}) {
  if(!timer)return null;
  if(timer.finishDraft)return structuredClone(timer);
  const segments=[...(timer.segments||[])];
  if(timer.status==='running')segments.push({start:new Date(timer.anchor).toISOString(),end:new Date(now).toISOString()});
  const seconds=Math.floor(overrideSeconds??(Number(timer.seconds||0)+(timer.status==='running'?(now-timer.anchor)/1000:0)));
  if(!Number.isFinite(seconds)||seconds<1)throw new Error('专注不足一秒，可以继续计时或放弃本次记录。');
  const payload=overrideSeconds===undefined?{taskId:timer.taskId||null,subject:timer.subject||'其他',startedAt:timer.startedAt,endedAt:new Date(now).toISOString(),seconds,segments,source:'timer',note:''}
    :{taskId:timer.taskId||null,subject:timer.subject||'其他',localDate:localDate(timer.startedAt,timezone),seconds,segments:[],source:'manual',note:'用户核对离开期间实际时长后保存'};
  return {...structuredClone(timer),status:'paused',anchor:null,seconds,segments,needsReview:false,finishDraft:{id:timer.id,payload}};
}
