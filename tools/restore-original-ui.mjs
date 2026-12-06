import {readFile,writeFile} from 'node:fs/promises';
let app=await readFile('src/App.jsx','utf8');
const replace=(a,b)=>{if(!app.includes(a))throw Error('Missing UI anchor: '+a.slice(0,70));app=app.replace(a,b);};
app="import OriginalHome from './components/OriginalHome.jsx';\nimport {NavIcon,OriginalParticles} from './components/OriginalIcons.jsx';\nimport {Sparkles,Sun,Moon,CalendarDays,Bell} from 'lucide-react';\n"+app;
replace("import './desktop.css';","import './desktop.css';\nimport './original-theme.css';");
replace("root.style.setProperty('--accent', prefs.accent)","root.style.setProperty('--accent', prefs.accent==='#b85b7a'?'#d698b4':prefs.accent)");
replace('<span className="brand-icon">✿</span><span>梦研','<span className="brand-icon"><Sparkles size={27}/></span><span>研梦');
replace('<span>{icon}</span>{label}{id === \'sync\'','<NavIcon route={id}/><span className="nav-label">{label}</span>{id === \'sync\'');
const oldFooter=app.slice(app.indexOf('<div className="sidebar-footer">'),app.indexOf('</aside>',app.indexOf('<div className="sidebar-footer">')));
replace(oldFooter,`<div className="sidebar-footer"><button className="sidebar-theme" onClick={()=>act(()=>savePrefs({theme:prefs.theme==='light'?'dark':prefs.theme==='dark'?'romance':'light',followSystem:false}))}>{prefs.theme==='dark'?<Moon size={18}/>:prefs.theme==='romance'?<Sparkles size={18}/>:<Sun size={18}/>}<span>{prefs.theme==='dark'?'夜色':prefs.theme==='romance'?'樱色':'晨光'} · 切换主题</span></button><div><span className={'status-dot '+(snap.online?'online':'')}/><span>{snap.online?'记录已保存在本机':'正在准备记录'}</span></div></div>`);
replace('<div className="top-actions">{timer','<div className="top-actions"><span className="header-date"><CalendarDays size={15}/>{dateLabel(today)}</span>{timer');
replace('<button className="avatar" aria-label="个人设置"','<button className="icon-button" aria-label="提醒设置" onClick={()=>go(\'settings\')}><Bell size={18}/></button><button className="avatar" aria-label="个人设置"');
replace("{avatarUrl ? <img src={avatarUrl} alt=\"个人头像\" /> : (user.nickname || '我').slice(0, 1)}","<img src={avatarUrl||import.meta.env.BASE_URL+'original/avatar-default.png'} alt=\"个人头像\" />");
replace('<main className="content" id="main-content">','<main className="content" id="main-content" data-page={route}>');
const start=app.indexOf("        {route === 'home' && <>"),end=app.indexOf("        {route === 'tasks' && <TasksPage",start);if(start<0||end<0)throw Error('Missing Home boundary');
app=app.slice(0,start)+`        {route === 'home' && <OriginalHome {...routeProps} now={new Date(now)} store={store} todayStats={todayStats} allStats={allStats} currentPhase={currentPhase} daysToExam={daysToExam} checked={checked} quote={<DailyQuote state={state} today={today} act={act} go={go}/>}/>}\n`+app.slice(end);
replace('<span>{icon}</span>{label}</a>)}','<NavIcon route={id}/>{label}</a>)}');
replace('<aside className={`sidebar',"{prefs.particles&&<OriginalParticles/>}\n    <aside className={`sidebar");
replace('subtitle="你的资料会在两台设备之间同步"','subtitle="写下属于你的学习与成长方向"');
await writeFile('src/App.jsx',app);
for(const file of ['package.json','package-lock.json']){const json=JSON.parse(await readFile(file,'utf8'));json.version='0.2.1';if(json.packages?.[''])json.packages[''].version='0.2.1';await writeFile(file,JSON.stringify(json,null,2)+'\n');}
let repository=await readFile('server/repository.mjs','utf8');repository=repository.replace("version:'0.2.0'","version:'0.2.1'");await writeFile('server/repository.mjs',repository);
for(const file of ['tests/desktop-service.test.mjs','tools/verify-desktop-package.mjs']){let code=await readFile(file,'utf8');code=code.replaceAll("'0.2.0'","'0.2.1'");await writeFile(file,code);}
