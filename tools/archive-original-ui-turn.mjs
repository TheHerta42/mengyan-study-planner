import {readFile,writeFile,appendFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const project=path.resolve('../..'),stamp=new Date().toLocaleString('sv-SE',{timeZone:'Asia/Shanghai'}).slice(0,16),archive='2026-10-29-2345-original-ui.md';
const zip=path.resolve('release/梦研-电脑版-0.2.1-原版风格回归.zip'),buffer=await readFile(zip),sha256=createHash('sha256').update(buffer).digest('hex');
await writeFile('release/电脑版0.2.1交付清单.json',JSON.stringify({version:'0.2.1',zip,bytes:buffer.length,sha256,application:path.resolve('release/desktop-021-20261029/梦研.exe'),tests:[{pass:55,fail:0},{pass:55,fail:0}],dpi:{screen:168,scale:'175%',PerMonitorV2:true},originalAssetsIdentical:true,userDataTouched:false,previewInstance:'release/visual-021-final/test-instance'},null,2));
const report=`# 0.2.1 原版视觉回归验收

- 视觉依据：只读 work/app 的 Navbar.tsx、Layout.tsx、Home.tsx、Today.tsx、index.css，以及实际原版页面对照。
- 恢复：原始樱花大图/头像原文件、粉紫蓝配色、渐变按钮、240px 导航、64px 顶栏、线性图标、首页格言与任务/数据分区、晨光/夜色/樱色主题。
- 清晰度：实际启动 Windows 测试宿主，日志 DPI=168; PerMonitorV2=True，页面 Navigation completed=True。修复窗口初始大小也应按 DPI 计算的问题，避免启用高清后进入过窄布局。
- 页面实测：任务标题填写、分类选择、提交、完成后刷新保留；周目标保存、周一 2 小时保存后刷新保留；三主题切换、夜色标题/正文 rgb(242,237,255)、导航文字 14px、无横向溢出、浏览器错误日志为空。
- 自动回归：两轮 55/55，reports/ui-021-round-1/2.json；包内两轮 33 文件校验、保存/备份/关闭、DPI 内嵌声明与原资源字节一致，reports/desktop-package-ui021-1/2.json；两轮包文件 SHA256 一致。
- 图：restored-home.png、restored-category.png、restored-week.png、restored-dark.png。截图使用独立测试数据。
- 保留：自由分类、简化周计划、修复的数据接口与备份；原版/0.1.1/0.2.0 发布包继续保留。没有读写用户真实记录。
- 未覆盖：没有逐个测试其他缩放档位或多显示器拖动；这些未写成通过。测试窗口与日常默认数据完全分开。
- 交付：release/desktop-021-20261029/梦研.exe，release/梦研-电脑版-0.2.1-原版风格回归.zip。
`;
await writeFile('reports/原版视觉回归验收.md',report);
const todo=await readFile(path.join(project,'active/todo-list.md'),'utf8'),plans=await readFile(path.join(project,'active/plans.md'),'utf8');
await writeFile(path.join(project,'archive',archive),'# 原版视觉回归与 DPI 修复完成\n\n'+report+'\n## 本周期需求锚点\n'+todo+'\n## 本周期计划\n'+plans+'\nZIP SHA256：'+sha256+'\n',{flag:'wx'});
await writeFile(path.join(project,'active/current-session.md'),`# Session: default

## 状态
- **项目**：梦研
- **当前阶段**：0.2.1 原版风格回归与高分屏清晰度修复已交付
- **会话状态**：\`completed\`

## 已完成
- [x] 原版阅读与修复重建，原 work/app 只读保留，既有发布包保留。
- [x] 根据最新要求仅保留 PC，分类管理、简化周计划与桌面程序完成。
- [x] 按用户原版 UI 恢复风景大图、粉紫蓝配色、渐变控件、线性导航图标与首页卡片分区，三主题检查通过。
- [x] 修复桌面 DPI 感知与窗口尺寸，当前 175% 缩放屏幕确认 DPI=168、PerMonitorV2=True、实际桌面显示正常。
- [x] 实测分类选择/任务保存完成刷新保留/周目标及日总时间/三主题；修复夜色文本对比度。浏览器控制台无错误。
- [x] 两轮 55/55 自动回归，包内 33 文件/DPI/原资源/保存备份退出检查通过，两轮包哈希一致，0.2.1 EXE/ZIP 与截图交付。

## 待处理
- [ ] 后续旧数据迁移：取得原浏览器原地址的只读救援包，预览、对账后导入；当前未接触或覆盖用户真实旧记录。

## 阻塞点
无阻止本轮交付的阻塞。新的 UI 工具已能启动和读取原生窗口，上一轮渲染/观察工具限制已解除。当前 175% 档位通过，其他缩放与多屏拖动不在本轮实测范围。

## 下一步行动
- 关闭旧日常版本后，打开 work/app-next/release/desktop-021-20261029/梦研.exe；原日常数据目录不变。
- 名字带“界面预览（独立测试数据）”的窗口来自 release/visual-021-final，供用户查看外观，数据在其 test-instance 中，不是日常记录。用户可关闭此窗口；不要把预览目录混入正式包。
- 根据用户对原版视觉回归的反馈只做局部调整，避免再次重新设计一套 UI。
- 迁移真实旧记录时先只读导出，保留原件，再预览对账。

## 运行中的 Agent
无。原版对照和独立页面服务已停止；仅保留明确标记的原生界面预览供用户查看。

## 关键文件
- work/app-next/release/电脑版0.2.1交付清单.json — 新版路径、大小和哈希。
- work/app-next/reports/原版视觉回归验收.md、restored-home.png — 验收与首页实图。
- work/app-next/reports/ui-021-round-1/2.json、desktop-package-ui021-1/2.json — 两轮证据。
- work/app-next/src/original-theme.css、components/OriginalHome.jsx、OriginalIcons.jsx — 原版风格接入稳定数据。
- work/app-next/desktop/app.manifest、app.config、Mengyan.cs — DPI 与窗口修复。
- archive/${archive} — 本周期归档。

## 压缩上下文（临时教训）

## 更新时间
${stamp}
`);
await writeFile(path.join(project,'active/todo-list.md'),'');await writeFile(path.join(project,'active/plans.md'),'');
await appendFile(path.join(project,'archive/lessons.md'),`\n## [2026-10-29] 修接口应保留用户认可的原始视觉

- **场景**：原应用界面好看但接口有问题，重建后用户反馈风格变普通、桌面发糊。
- **错误假设**：把 UI 全面简化重做也属于接口完善，且只设置 WinForms AutoScaleMode.Dpi 就能高清。
- **实际约束**：用户已经认可原版视觉；缺少进程级 DPI 声明会让桌面在 175% 下位图放大，启用高清后还必须按 DPI 设置初始窗口尺寸。原有 CSS 的图标 span 规则也会意外放大新导航文字。
- **正确信号**：先实际打开原版，复用原资源和配色，再接稳定数据。用真实窗口确认 PerMonitorV2 和屏幕 DPI，检查主题对比度与导航尺寸；不要用自动测试通过代替外观核对。
- **相关文件**：\`work/app-next/reports/原版视觉回归验收.md\`
- **来源**：\`archive/${archive}\`
`);
console.log(JSON.stringify({zip,sha256,bytes:buffer.length,archive}));
