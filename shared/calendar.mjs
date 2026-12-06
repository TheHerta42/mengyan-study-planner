import {addDays,list,validDate,weekStart} from './domain.mjs';

export function shiftMonth(date,offset){
  if(!validDate(date))throw new Error('月份无效');
  const d=new Date(date+'T12:00:00Z');d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+offset);return d.toISOString().slice(0,10);
}
export function monthGrid(date){
  if(!validDate(date))throw new Error('月份无效');
  const first=date.slice(0,7)+'-01',next=shiftMonth(first,1),start=weekStart(first),last=addDays(next,-1);
  const length=Math.ceil((Math.round((Date.parse(last)-Date.parse(start))/86400000)+1)/7)*7;
  return Array.from({length},(_,i)=>addDays(start,i));
}
export function dayCounts(state){
  const counts=new Map();
  for(const [type,rows]of [['tasks',list(state,'tasks').filter(t=>!t.archived)],['schedules',list(state,'schedules')]])for(const r of rows){
    if(!counts.has(r.scheduledDate))counts.set(r.scheduledDate,{tasks:0,schedules:0,total:0});
    const count=counts.get(r.scheduledDate);count[type]++;count.total++;
  }
  return counts;
}
export function upcomingSchedules(state,today){
  return list(state,'schedules').filter(s=>s.scheduledDate>=today).sort((a,b)=>a.scheduledDate.localeCompare(b.scheduledDate)||(a.time||'').localeCompare(b.time||'')||a.title.localeCompare(b.title,'zh-CN')||a.id.localeCompare(b.id));
}
