// Stable public bridge; no DOM scraping and no private IndexedDB inspection.
export function createStoreContextReporter({api, getBundle}) {
  return createContextReporter({
    send: data => getBundle().auth ? api('companion/context', {method:'POST', body:data}) : Promise.reject(),
    getTimer: () => getBundle().local.activeTimer,
    getRoute: () => (location.hash||'').slice(1),
  });
}

export function timerContext(timer,route='',clock=Date.now()) {
  if(!timer)return {status:'idle',route};
  const running=timer.status==='running'&&!timer.needsReview;
  return {status:timer.needsReview?'review':running?'running':'paused',sessionId:timer.id,
    taskId:timer.taskId||'',subject:timer.subject||'',title:timer.title||'',route,
    elapsedSeconds:Math.max(0,Math.floor(Number(timer.seconds||0)+(running&&timer.anchor?(clock-timer.anchor)/1000:0)))};
}
export function createContextReporter({send,getTimer,getRoute,clock=Date.now}) {
  let previous='',lastSent=0,busy=false;
  return async function report(force=false) {
    const data=timerContext(getTimer(),getRoute(),clock());
    data.visibility=typeof document!=='undefined'&&document.hidden?'hidden':'visible';
    const fingerprint=JSON.stringify({...data,elapsedSeconds:0});
    if(busy||(!force&&fingerprint===previous&&clock()-lastSent<15000))return;
    busy=true;
    try {await send(data);previous=fingerprint;lastSent=clock();}catch{/* Facts still save normally; state becomes unknown when its lease expires. */}
    finally{busy=false;}
  };
}
