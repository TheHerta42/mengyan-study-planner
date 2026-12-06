import {readFile,writeFile,appendFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const project=path.resolve('../..'),zip=path.resolve('release/梦研-电脑版-0.2.2-下拉修复.zip'),bytes=await readFile(zip),sha256=createHash('sha256').update(bytes).digest('hex');
const stamp=new Date().toLocaleString('sv-SE',{timeZone:'Asia/Shanghai'}).slice(0,16),name='2026-10-29-2358-dropdown-position.md';
const result={version:'0.2.2',zip,bytes:bytes.length,sha256,application:path.resolve('release/desktop-022-20261029/梦研.exe'),rounds:[{tests:59,passed:59},{tests:59,passed:59}],userDataTouched:false};
await writeFile('release/电脑版0.2.2交付清单.json',JSON.stringify(result,null,2));
const report=`# 下拉列表错位修复验收

- 原因：向上展开使用 370px 最大高度替代菜单实际高度。56px 的短列表与按钮之间相差约 321px；原 scrollIntoView 还可能带动整页。
- 修改：共用 Select 在布局阶段按实际宽高定位，选择上下方向时紧贴按钮，间距 7px；聚焦 preventScroll；键盘只滚动选项容器。窗口缩放事件不把 Window 传入 Node.contains。
- 实测：专注短列表与按钮间隔约 7px；报告趋势上下展开均为 7px；窗口缩小后自动改变方向；选择“实际完成任务”正常。长分类列表位于可见范围，End 键内部滚动约 117px，页面 scrollY 保持 0；Escape/Enter 正常。
- 两轮自动回归均 59/59，通过新定位/内部滚动 4 个针对性用例；两轮包内检查通过，文件哈希一致。查看 dropdown-022-round-1/2.json 和 desktop-package-dropdown022-1/2.json。
- UI 证据：dropdown-position-ui.json、dropdown-focus-fixed.png、dropdown-trend-fixed.png；最终构建错误日志为空，dropdown-ui-console-final.json。
- 不修改视觉、数据格式或用户记录；旧版本保留。当前已打开的 0.2.1 窗口不会自动加载新程序，需关闭后打开 0.2.2。
`;
await writeFile('reports/下拉定位修复验收.md',report);
const todo=await readFile(path.join(project,'active/todo-list.md'),'utf8'),plans=await readFile(path.join(project,'active/plans.md'),'utf8');
await writeFile(path.join(project,'archive',name),'# 0.2.2 下拉定位修复完成\n\n'+report+'\n## 本周期锚点\n'+todo+'\n## 本周期计划\n'+plans+'\nZIP SHA256：'+sha256+'\n',{flag:'wx'});
const sessionFile=path.join(project,'active/current-session.md');let session=await readFile(sessionFile,'utf8');
session=session.replace('0.2.1 原版风格回归与高分屏清晰度修复已交付','0.2.2 报告与专注下拉列表定位修复已交付');
session=session.replace('## 已完成\n','## 已完成\n- [x] 0.2.2 修复报告趋势与专注关联任务列表错位，实际高度定位、内部滚动与缩放重定位；两入口实测通过，两轮 59/59 回归及包检查通过。\n');
session=session.replace('release/desktop-021-20261029/梦研.exe','release/desktop-022-20261029/梦研.exe');
session=session.replace('## 关键文件\n','## 关键文件\n- work/app-next/release/电脑版0.2.2交付清单.json — 本轮更新路径与哈希。\n- work/app-next/reports/下拉定位修复验收.md、dropdown-focus-fixed.png、dropdown-trend-fixed.png — 本轮复现与验收。\n- work/app-next/src/components/Select.jsx、select-position.mjs — 共用定位修复。\n');
session=session.replace(/## 更新时间\n[^\n]+/,'## 更新时间\n'+stamp);await writeFile(sessionFile,session);
await writeFile(path.join(project,'active/todo-list.md'),'');await writeFile(path.join(project,'active/plans.md'),'');
await appendFile(path.join(project,'archive/lessons.md'),`\n## [2026-10-29] 浮层向上展开必须使用实际高度

- **场景**：报告趋势三项列表、专注关联任务单项列表出现在页面上方。
- **错误假设**：用最大允许高度计算向上位置，实际内容较少时仍会贴着按钮。
- **实际约束**：max-height 不是实际 height，短列表会留下几百像素空白；scrollIntoView 可能滚动页面；resize 事件目标 Window 不是 DOM Node。
- **正确信号**：测量最终宽度下的实际高度，验证按钮与菜单边缘的间隔；键盘只改列表 scrollTop；同时实测窗口缩放。
- **相关文件**：\`work/app-next/src/components/Select.jsx\`、\`work/app-next/tests/select-position.test.mjs\`
- **来源**：\`archive/${name}\`
`);
console.log(JSON.stringify(result));
