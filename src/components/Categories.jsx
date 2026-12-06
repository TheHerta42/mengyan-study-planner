import React,{useState} from 'react';
import {categoryCatalog,profile,list} from '../../shared/domain.mjs';
import {store} from '../client-store.js';
import {Field,FormActions} from './UI.jsx';
export const CATEGORY_COLORS=['#bd8caf','#89a9c7','#7aaa9c','#c6a06c','#9d99c9','#bd8b79','#a2ad7a','#c990ab'];
export async function saveProfileFields(patch){const state=store.getSnapshot().state,p=profile(state),exists=list(state,'profiles').some(r=>r.id==='main');return store.command('profiles',exists?'patch':'create',{...(!exists?{nickname:p.nickname,timezone:p.timezone,dailyStudyGoal:p.dailyStudyGoal}:{}),...patch},'main');}
export async function createCategory(name){const state=store.getSnapshot().state,categories=categoryCatalog(state,{includeArchived:true});const found=categories.find(c=>c.name.toLocaleLowerCase()===name.toLocaleLowerCase());if(found&&!found.archived)return found.name;if(found){await saveProfileFields({taskCategories:categories.map(c=>c.id===found.id?{...c,archived:false}:c)});return found.name;}await saveProfileFields({taskCategories:[...categories,{id:crypto.randomUUID(),name,color:CATEGORY_COLORS[categories.length%CATEGORY_COLORS.length],archived:false}]});return name;}
export default function CategoryManager({state,busy,onSave,onCancel}){
  const [items,setItems]=useState(()=>categoryCatalog(state,{includeArchived:true})),[name,setName]=useState(''),[error,setError]=useState('');
  const patch=(id,value)=>setItems(rows=>rows.map(c=>c.id===id?{...c,...value}:c));
  const add=()=>{const value=name.trim();if(!value)return;if(items.some(c=>c.name.toLocaleLowerCase()===value.toLocaleLowerCase())){setError('这个分类已经在清单里了');return;}setItems(rows=>[...rows,{id:crypto.randomUUID(),name:value,color:CATEGORY_COLORS[rows.length%CATEGORY_COLORS.length],archived:false}]);setName('');setError('');};
  return <form onSubmit={e=>{e.preventDefault();if(items.some(c=>!c.name.trim())){setError('给每个分类起一个名字再保存吧');return;}onSave(items.map(c=>({...c,name:c.name.trim()})));}}>
    <p className="muted">课程、导师任务、自己的小目标，都可以有位置。改名会一起更新原有记录；停用只收起选项。</p>
    <div className="category-manager-list">{items.map((c,i)=><div className={'category-editor '+(c.archived?'is-archived':'')} key={c.id}><i className="category-dot" style={{background:c.color}}/><input aria-label={'分类名称 '+(i+1)} value={c.name} maxLength={100} onChange={e=>patch(c.id,{name:e.target.value})}/><div className="category-swatches" aria-label={c.name+'的颜色'}>{CATEGORY_COLORS.map(color=><button type="button" key={color} aria-label={'使用颜色 '+color} aria-pressed={c.color===color} style={{background:color}} onClick={()=>patch(c.id,{color})}/>)}</div><button type="button" className="icon-button" disabled={!i} aria-label={'上移 '+c.name} onClick={()=>setItems(rows=>{const next=[...rows];[next[i-1],next[i]]=[next[i],next[i-1]];return next;})}>↑</button><button type="button" className="text-button category-toggle" onClick={()=>patch(c.id,{archived:!c.archived})}>{c.archived?'启用':'停用'}</button></div>)}</div>
    <div className="category-add"><Field label="添加一个新分类"><input value={name} maxLength={100} placeholder="例如：组会准备、机器学习、运动" onChange={e=>setName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();add();}}}/></Field><button type="button" className="button secondary" disabled={!name.trim()||items.length>=100} onClick={add}>＋ 添加</button></div>
    {error&&<p className="danger" role="alert">{error}</p>}<FormActions busy={busy} onCancel={onCancel} label="保存分类"/>
  </form>;
}
