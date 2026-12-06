export function currentPlanLink() {
  const query = new URLSearchParams(globalThis.location?.hash?.split('?')[1] || '');
  return Object.fromEntries(['week','planId','taskId','reviewId','memoryIntent','recordId','memoryTaskId','chatId','case','questionId','view','bankId','noteId'].map(key => [key, query.get(key) || '']));
}

export function planLink(route, fields) {
  return '#' + route + '?' + new URLSearchParams(Object.entries(fields).filter(([,value]) => value)).toString();
}

export function questionLink(plan, taskId) {
  return planLink('practice', {week:plan.week, planId:plan.planId, taskId});
}

export function memoryLink(plan, {memoryIntent='overview', recordId, taskId}={}) {
  return planLink('practice', {week:plan.week, planId:plan.planId, taskId, memoryIntent, recordId});
}

export function adjustmentLink(plan, taskId, reviewId) {
  return planLink('week', {week:plan.week, planId:plan.planId, taskId, reviewId});
}
