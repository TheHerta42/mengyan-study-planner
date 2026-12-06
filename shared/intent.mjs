const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
export function createIntent(type,payload){const ignored=new Set(type==='tasks'?['sortOrder']:type==='moods'?['occurredAt']:[]);return canonical(Object.fromEntries(Object.entries(payload).filter(([key])=>!ignored.has(key))));}
export const sameCreateIntent=(type,a,b)=>JSON.stringify(createIntent(type,a))===JSON.stringify(createIntent(type,b));
export const intentKey=(type,action,payload,id)=>JSON.stringify([type,action,id||(action==='create'?createIntent(type,payload):canonical(payload))]);
