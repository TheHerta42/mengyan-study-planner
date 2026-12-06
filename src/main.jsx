import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.jsx';
import {store} from './client-store.js';
import {isStudyEdition} from './edition.js';
import './style.css';
import './study-plan.css';
import './study-density.css';
class Boundary extends React.Component {state={error:null};static getDerivedStateFromError(error){return{error};}render(){return this.state.error?<main style={{padding:32}}><h1>这一页暂时无法显示</h1><p>已保存的数据仍在。请重新打开，或到设置导出备份后恢复。</p><pre>{this.state.error.message}</pre><button onClick={()=>location.reload()}>重新打开</button></main>:this.props.children;}}
function StudyShell({initialPreferences}) {
  const [status,setStatus]=useState('ready');
  const [error,setError]=useState('');

  async function quit() {
    setError('');
    setStatus('closing');
    try {
      await store.pauseForSuspend();
      await store.api('desktop/shutdown',{method:'POST'});
      void store.dispose();
      setStatus('closed');
    } catch (failure) {
      setError(failure.message);
      setStatus('ready');
    }
  }

  if(status==='closed')return <main style={{padding:32}}><h1>学习版已退出</h1><p>下次双击启动文件即可继续。</p></main>;
  return <>
    <App initialPreferences={initialPreferences} onStudyQuit={quit} studyClosing={status==='closing'}/>
    {error&&<div className="toast error" role="alert">{error}<button aria-label="关闭提示" onClick={()=>setError('')}>×</button></div>}
  </>;
}
if (isStudyEdition) document.documentElement.dataset.theme = 'dark';
const root=createRoot(document.getElementById('root'));
root.render(<p style={{padding:32}}>正在读取你的记录…</p>);
store.init().then(async ()=>{
  const initialPreferences = await store.getLocal('preferences');
  if (initialPreferences) {
    document.documentElement.dataset.theme = initialPreferences.followSystem
      ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : initialPreferences.theme || (isStudyEdition ? 'dark' : 'light');
  }
  root.render(<Boundary>{isStudyEdition?<StudyShell initialPreferences={initialPreferences}/>:<App initialPreferences={initialPreferences}/>}</Boundary>);
}).catch(error=>root.render(<main style={{padding:32}}><h1>暂时无法打开记录库</h1><p>{error.message}</p><button onClick={()=>location.reload()}>重试</button></main>));
