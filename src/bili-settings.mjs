// Bilibili settings keep editable intent separate from connected account facts.
export const BILI_LIMITS={windows:12,wakesPerWindow:24,wakesPerDay:144,maxVideos:100,deepRead:50,readHourly:12000,readDaily:60000,writeHourly:120,writeDaily:600,shareDaily:100};
export function moreBiliReading(config){
  const windows=explorationWindows(config);let remaining=BILI_LIMITS.wakesPerDay-windows.reduce((n,w)=>n+w.wakes,0);
  return {'exploration.windows':windows.map(w=>{const add=Math.min(remaining,Math.max(0,6-w.wakes));remaining-=add;return {...w,wakes:w.wakes+add};}),
    'exploration.maxVideos':Math.max(config.exploration.maxVideos,30),'exploration.deepRead':Math.max(config.exploration.deepRead,10),
    'exploration.minGapMin':Math.min(config.exploration.minGapMin,10),'exploration.skipChance':Math.min(config.exploration.skipChance,.1),
    'risk.readHourly':Math.max(config.risk.readHourly,3000),'risk.readDaily':Math.max(config.risk.readDaily,20000)};
}
export function explorationWindows(config={}) {
  const e=config.exploration||config;
  return (Array.isArray(e.windows)?e.windows:[{start:e.windowStart||'20:00',end:e.windowEnd||'24:00',wakes:e.maxWakesPerDay??1}])
    .map(row=>({start:row.start,end:row.end,wakes:row.wakes??1}));
}
export function nextExplorationWindow(windows) {
  const minute=value=>{const [h,m]=value.split(':').map(Number);return h*60+m;};
  const occupied=windows.flatMap(w=>{const a=minute(w.start),b=minute(w.end);return b>a?[[a,b]]:[[a,1440],[0,b]];});
  for(const hour of [12,8,16,10,18,6,14,21,1,3]){
    const start=hour*60,end=start+60;
    if(occupied.every(([a,b])=>start>=b||end<=a))return {start:`${String(hour).padStart(2,'0')}:00`,end:`${String(hour+1).padStart(2,'0')}:00`,wakes:1};
  }
  return {start:'',end:'',wakes:1};
}
export function normalizeBiliSettings(config) {
  const value=structuredClone(config);
  value.exploration.windows=explorationWindows(config);
  return value;
}
const valueAt=(value,path)=>path.split('.').reduce((v,key)=>v?.[key],value);
const put=(object,path,value)=>{const parts=path.split('.'),key=parts.pop();let target=object;for(const part of parts)target=target[part]??={};target[key]=structuredClone(value);};
export function biliSettingsPatch(config,paths) {
  const patch={};
  for(const path of paths)if(path!=='social.ownerId')put(patch,path,valueAt(config,path));
  return patch;
}
export function mergeBiliSettings(server,draft,paths=[]) {
  const value=normalizeBiliSettings(server);
  for(const path of paths)if(path!=='social.ownerId')put(value,path,valueAt(draft,path));
  return value;
}
export function biliSections(config={}) {
  return {exploration:!!config.enabled,sync:!!config.activitySync,sharing:!!config.share?.enabled,
    live:!!(config.social?.live||config.listeners?.live),
    dm:!!(config.social?.dm||config.listeners?.dm),
    listeners:['comments','dm','live'].some(key=>!!config.listeners?.[key])};
}
export function needsBiliWindows(config={}) {
  const sections=biliSections(config);
  return sections.exploration||(sections.listeners&&!config.listeners?.allDay);
}
export function connectedBiliAccount(accounts,role) {
  const value=accounts?.[role];
  return value?.id?{connected:true,name:value.name||'已连接账号',uid:String(value.id),temporary:value.persisted===false}
    :{connected:false,name:'尚未连接',uid:'',temporary:false};
}
export const pendingBiliActions=rows=>(rows||[]).filter(item=>['draft','pending','unknown','sending'].includes(item.status));
