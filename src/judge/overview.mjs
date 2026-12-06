import {addDays,list,statistics} from '../../shared/domain.mjs';

export function recentStudyOverview(state,{today,timezone}) {
  const start=addDays(today,-6);
  const summary=statistics(state,{start,end:today,timezone,today});
  return {
    ...summary,
    checkinDates:new Set(list(state,'checkins').map(checkin=>checkin.localDate)),
    peakMinutes:Math.max(60,...summary.byDate.map(day=>day.minutes)),
  };
}

export function dailyCheckinButton({today,checked,busy,act,store}) {
  return {
    type:'button',
    className:'button judge-checkin-button'+(checked?' secondary':''),
    disabled:busy||checked,
    onClick:()=>act(()=>store.command('checkins','create',{localDate:today},today),'今天也留下了坚持的足迹。'),
    children:checked?'✓ 今天已打卡':'✧ 今日打卡',
  };
}
