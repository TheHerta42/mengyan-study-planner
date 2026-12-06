const defaults=[['math','数学','#bd8caf'],['english','英语','#89a9c7'],['politics','政治','#c6a06c'],['major','专业课','#9d99c9'],['course','课程学习','#7aaa9c'],['mentor','导师任务','#bd8b79'],['growth','个人成长','#b79cc8'],['life','生活事务','#94ad80'],['other','其他','#a5a0aa']];
export const DEFAULT_CATEGORIES=defaults.map(([id,name,color])=>({id:'category-'+id,name,color,archived:false}));
const main=state=>(state.collections.profiles||[]).find(r=>r.id==='main'&&!r.deletedAt)||{};
const legacyId=name=>{let hash=2166136261;for(const c of name)hash=Math.imul(hash^c.codePointAt(0),16777619);return 'category-legacy-'+(hash>>>0).toString(16);};
export function categoryCatalog(state,{includeArchived=false}={}){
  const saved=main(state).taskCategories;
  const categories=structuredClone(Array.isArray(saved)?saved:DEFAULT_CATEGORIES);
  const known=new Set(categories.map(c=>c.name));
  const names=[...(state.collections.tasks||[]),...(state.collections.sessions||[])].map(r=>r.subject);
  for(const t of state.collections.templates||[])for(const item of t.tasks||[])names.push(item.subject);
  for(const name of names)if(typeof name==='string'&&name.trim()&&!known.has(name)){categories.push({id:legacyId(name),name,color:'#9d99b5',archived:false});known.add(name);}
  return categories.filter(c=>includeArchived||!c.archived);
}
export function weeklyPlan(state,week){
  const saved=main(state).weeklySchedules?.[week];if(saved)return {minutes:[...saved],configured:true,legacy:false};
  const goals=(state.collections.weekGoals||[]).filter(g=>!g.deletedAt&&g.weekStartDate===week);
  return {minutes:Array.from({length:7},(_,i)=>goals.reduce((n,g)=>n+(g.dailyMinutes?.[i]||0),0)),configured:false,legacy:goals.some(g=>g.dailyMinutes?.some(v=>v>0))};
}
