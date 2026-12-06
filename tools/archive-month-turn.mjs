import {readFile,writeFile,appendFile,access} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

const project=path.resolve('../..'),stamp=new Date().toLocaleString('sv-SE',{timeZone:'Asia/Shanghai'}).slice(0,16),archiveName=stamp.replace(/[-: ]/g,'').slice(0,12)+'-month-agenda.md';
try{await access(path.join(project,'active/pending-action.md'));throw Error('Pending user decision must be resolved before archive');}catch(e){if(e.code!=='ENOENT')throw e;}
const rounds=await Promise.all([1,2].map(n=>readFile(`reports/month-030-round-${n}.json`,'utf8').then(JSON.parse)));
for(const r of rounds){assert.equal(r.exitCode,0);assert.equal(r.tests,68);assert.equal(r.passed,68);}
const packages=await Promise.all([1,2].map(n=>readFile(`reports/desktop-package-month030-${n}.json`,'utf8').then(JSON.parse)));
assert.deepEqual(packages[0].hashes,packages[1].hashes);
const zip=path.resolve('release/梦研-电脑版-0.3.0-月日程.zip'),bytes=await readFile(zip),sha256=createHash('sha256').update(bytes).digest('hex');
const delivery={version:'0.3.0',application:path.resolve('release/desktop-030-20261103/梦研.exe'),zip,bytes:bytes.length,sha256,rounds:rounds.map(r=>({tests:r.tests,passed:r.passed})),packageFiles:34,packageHashesIdentical:true,userDataTouched:false};
await writeFile('release/电脑版0.3.0交付清单.json',JSON.stringify(delivery,null,2));
const ui={date:'2026-11-03',testData:'reports/restored-ui-1793718617992',checks:[
  {name:'月历点击 11/10 → 任务默认 11/10，安排日期可见',pass:true},
  {name:'任务清单切换 11/11 后新建默认 11/11，第二轮 11/20 同样通过',pass:true},
  {name:'任务刷新后切回安排日期仍存在',pass:true},
  {name:'独立日程保存 09:00/14:30、备注、刷新保留',pass:true},
  {name:'11/10 任务1+日程1=月历2项，选日显示二者',pass:true},
  {name:'日程移动到 12/02，月历换月及未来列表同步更新',pass:true},
  {name:'删除测试日程后 11/06 归零、未来列表移除',pass:true},
  {name:'11/30 方向键右移至 12/01，月份及焦点同步',pass:true},
  {name:'12 个页面导航均正常，控制台无错误/警告',pass:true},
  {name:'晨光、夜色、樱色可辨认，目标数字颜色 rgb(255,228,239)',pass:true},
  {name:'1280 与 960 宽度无横向溢出；960 下月历宽 294.84px',pass:true},
  {name:'报告趋势下拉距触发框 7px，选择实际完成任务成功；专注浮层仍在视口内',pass:true}
],native:{window:'梦研 · 界面预览（独立测试数据）',directory:'release/visual-030-final',version:'0.3.0',dpi:168,perMonitorV2:true,visual:'窗口加载与月历布局已目视确认',interactionLimit:'检测到用户正在操作预览后停止原生点击；完整业务操作在独立浏览器完成'},notes:['浏览器不支持对非聚焦的 body/listbox 使用 locator.press；使用实际按钮完成后续核对，无应用控制台错误。','原始版本和用户日常数据不读写。独立预览留给用户查看，临时 IAB 页与 49877 服务已关闭。']};
await writeFile('reports/month-agenda-ui.json',JSON.stringify(ui,null,2));
const report=`# 月日程与日期联动验收 · 0.3.0

采用方案一：保留原版风景与目标卡，月历放在右列学习数据上方；左侧当天安排显示选中日任务及独立日程，下方未来日程提前呈现会议等约定。

- 日程独立存入 schedules，接入 SQLite、命令幂等重试、完整备份与恢复。名称、日期、可选开始时间和备注；会议不混入学习时长、任务完成率或任务 XP。
- 首页月历、每日安排、任务清单及新建任务共用选中日期。安排日期移到任务表单直接可见处。默认今日，手动切换后按选中日创建。
- 月历完整周/相邻月/今天/方向键；数字包含未归档任务与日程。未来列表按日期与时间排序，最多五项后可展开。日程标题可编辑、移日和确认删除。
- 目标卡使用深色玻璃底与高对比数字、文字，沿用原壁纸与三主题，DPI 设置未变。
- 两轮冻结后自动测试 68/68；两轮发布包检查通过，34 文件哈希一致；ZIP 已验证无用户数据库、测试程序、平板或缓存。
- 实际操作检查详见 month-agenda-ui.json；month-agenda-console.json 为空。完整图 month-agenda-full.png，当前月历与当天安排 month-agenda-final.png；另有夜色、樱色和 960 宽度图片。
- 原生独立预览确认 0.3.0、DPI=168、PerMonitorV2=True，月历正常显示。用户操作被检测到后停止原生输入，浏览器完成余下业务验收；不把原生点击记为已通过。
- 兼容旧 schema-1 缺少日程表；旧备份 hash 在原内容上校验，再补空表，不先修改原备份；已有无效 schedules 不静默丢弃。真正旧数据迁移仍待只读导出，本轮没有读写真实旧记录。

交付 ZIP：${zip}
SHA256：${sha256}
`;
await writeFile('reports/月日程功能验收.md',report);
const todo=await readFile(path.join(project,'active/todo-list.md'),'utf8'),plans=await readFile(path.join(project,'active/plans.md'),'utf8');
await writeFile(path.join(project,'archive',archiveName),'# 月日程完成\n\n'+report+'\n## 本周期需求锚点（初始化原文；完成状态见上方验收）\n'+todo+'\n## 执行计划\n'+plans,{flag:'wx'});
const sessionFile=path.join(project,'active/current-session.md');let session=await readFile(sessionFile,'utf8');
session=session.replace('0.2.2 报告与专注下拉列表定位修复已交付','0.3.0 月日程、未来安排、默认日期联动及目标卡可读性已交付');
session=session.replace('## 已完成\n','## 已完成\n- [x] 0.3.0 采用方案一：首页月历与当天安排联动，独立未来日程 CRUD、SQLite/备份/旧版兼容，新建任务默认选中日期，目标卡提高对比度。两轮 68/68 及包检查通过，实际浏览器与原生预览外观已核对。\n');
session=session.replace('release/desktop-022-20261029/梦研.exe','release/desktop-030-20261103/梦研.exe');
session=session.replace(/- 名字带“界面预览（独立测试数据）”的窗口[^\n]+/,'- 当前名字带“界面预览（独立测试数据）”的 0.3.0 窗口来自 release/visual-030-final，数据在其 test-instance 中。检测到用户操作后留作查看；不要把预览当作日常入口。用户原 0.2.2 正式窗口未关闭。');
session=session.replace('## 关键文件\n','## 关键文件\n- work/app-next/release/电脑版0.3.0交付清单.json — 新包、大小、哈希。\n- work/app-next/reports/月日程功能验收.md、month-agenda-ui.json、month-030-round-1/2.json — 本轮验收。\n- work/app-next/src/components/MonthAgenda.jsx、shared/calendar.mjs — 月历与独立日程。\n- work/month-agenda-2026-11-03/契约.md — 本轮安排与数据契约。\n');
session=session.replace(/## 更新时间\n[^\n]+/,'## 更新时间\n'+stamp);await writeFile(sessionFile,session);
await writeFile(path.join(project,'active/todo-list.md'),'');await writeFile(path.join(project,'active/plans.md'),'');
await appendFile(path.join(project,'archive/lessons.md'),`\n## [2026-11-03] 新集合兼容与原生控件需要实际验证

- **场景**：给已有 PC 记录工具增加独立月日程。
- **错误假设**：新表直接补在旧备份再校验 hash 仍然兼容；月历 table 会自动服从卡片宽度；原生日期时间输入只检查 DOM value 就能证明 React 状态已更新。
- **实际约束**：补表会改变旧备份原始 hash；旧样式的 table 最小宽度会产生横向溢出；需要同时检查输入对应的状态和保存后的记录。批量文本替换跨过标签还可能重复插入相邻按钮。
- **正确信号**：先校验原始备份再归一化；真实日程移动/刷新与相应计数一致；核对最小桌面宽度和按钮数量；新增独立数据测试而非改用户记录。
- **相关文件**：\`work/app-next/reports/月日程功能验收.md\`
- **来源**：\`archive/${archiveName}\`
`);
console.log(JSON.stringify({...delivery,archive:archiveName}));
