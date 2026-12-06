// Workspace workflow bookkeeping, separate from the product/release.
import {readFile,writeFile,appendFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const project=path.resolve('..','..'),zip=path.resolve('release/梦研-电脑版-0.2.0-候选版.zip');
const bytes=await readFile(zip),sha256=createHash('sha256').update(bytes).digest('hex');
const report={version:'0.2.0',edition:'PC desktop candidate',archive:zip,bytes:bytes.length,sha256,unpacked:path.resolve('release/desktop-020-20261029'),rounds:[{tests:55,pass:55,fail:0},{tests:55,pass:55,fail:0}],desktopVisualAcceptance:'pending real-machine check',userDataTouched:false};
await writeFile('release/电脑版交付清单.json',JSON.stringify(report,null,2));
const todo=await readFile(path.join(project,'active/todo-list.md'),'utf8'),plans=await readFile(path.join(project,'active/plans.md'),'utf8');
const archiveName='2026-10-29-2015-desktop-candidate.md';
await writeFile(path.join(project,'archive',archiveName),'# 电脑版候选版交付与验收断点\n\n用户 2026-10-29 明确取消安卓及联通，需求收拢到 PC。已实现自由分类、简化周计划、主题选择器、轻量任务表单和桌面 EXE；旧版与旧发布包保留。\n\n两轮 55/55 自动测试与包内服务检查通过，包文件哈希相同。桌面渲染与物理鼠标验收尚未通过：受限环境下 WebView2/独立 Edge 显示子进程退出，Computer Use 原生管道不可用。交付标注候选版，未将视觉验收写成通过。\n\n产出：work/app-next/release/desktop-020-20261029/梦研.exe、release/梦研-电脑版-0.2.0-候选版.zip、release/电脑版交付清单.json、reports/desktop-verification.md。\n\nZIP SHA256：'+sha256+'\n\n## 本周期锚点（原文）\n\n'+todo+'\n\n## 执行计划（原文）\n\n'+plans+'\n\n## 执行结论\n\n实现和自动验收已完成；真实桌面窗口与视觉/鼠标验收待用户打开核对。测试使用独立目录，测试宿主均已停止，未接触真实旧数据。原始浏览器数据迁移仍需只读导出和对账。\n');
await writeFile(path.join(project,'active/current-session.md'),`# Session: default

## 状态
- **项目**：梦研
- **当前阶段**：0.2.0 电脑版候选包已交付，真实桌面显示与点击待核对
- **会话状态**：\`blocked\`

## 已完成
- [x] 原版阅读与重建，0.1.1 两个旧包保留，原 work/app 未改。
- [x] 按用户最新要求取消安卓及联通交付，只打包 PC。
- [x] 自由分类管理、改名级联任务/学习/模板、停用保留历史；兼容旧分类。
- [x] 周目标与每天一份总时长分开；去掉分科时间编辑；沿用上周及切周未保存提醒。
- [x] 自绘可搜索主题选择器，分类颜色/星标、圆角控件、折叠任务可选字段。
- [x] Windows 梦研.exe、自动管理本机服务、单实例与关闭退出、显示失败备用入口。
- [x] 两轮 55/55 自动回归、包内资源/保存/备份/退出、两轮包哈希一致；候选 ZIP 与说明交付。

## 待处理
- [ ] 在真实桌面双击 0.2.0 候选版，核对主界面、下拉点击、分类/任务、周安排和关闭重开；当前环境不能完成此项，未宣称通过。
- [ ] 后续旧数据迁移：取得原浏览器原地址的只读救援包，预览、对账后导入；当前未接触或覆盖用户真实旧记录。

## 阻塞点
- 当前执行环境中 WebView2 与独立 Edge 渲染子进程退出，Computer Use 原生管道不可用；Kimi 扩展启动也无权限。源码构建、组件输出与本机服务均正常，不能据此认定用户实际桌面一定可用。已保留日志并交付明确标注的候选版。

## 下一步行动
- 双击 work/app-next/release/desktop-020-20261029/梦研.exe，按桌面版使用说明核对四步；如加载失败，使用窗口备用入口并提供 desktop.log。
- 根据实机现象继续修复，确认桌面显示和交互后才能标记最终验收完成。
- 迁移旧记录时先从原浏览器只读导出救援包，保留原件，再预览导入。
- 后续发布使用新的 release 子目录与 ZIP 名称，保留现有候选和历史版本。

## 运行中的 Agent
无。未启动新子代理；已停止本轮自有测试宿主。

## 关键文件
- work/app-next/release/电脑版交付清单.json — 0.2.0 ZIP 路径、大小和 SHA256。
- work/app-next/桌面版使用说明.md、桌面版改造记录.md — 操作、兼容与未验收边界。
- work/app-next/reports/desktop-verification.md、desktop-final-round-1/2.json、desktop-package-1/2.json — 两轮证据。
- work/app-next/desktop/、src/components/、shared/organization.mjs — 桌面宿主、简化页面和规则。
- archive/${archiveName} — 本周期归档。

## 压缩上下文（临时教训）

## 更新时间
2026-10-29 20:15
`);
await writeFile(path.join(project,'active/todo-list.md'),'');await writeFile(path.join(project,'active/plans.md'),'');
await appendFile(path.join(project,'archive/lessons.md'),`\n## [2026-10-29] 桌面渲染失败要先区分运行环境与应用错误

- **场景**：将现有 React 本机应用封装为 Windows WebView2 桌面程序。
- **错误假设**：导航 ConnectionAborted 足以说明页面或回环网络有问题。
- **实际约束**：后台 HTTP 和写入正常，而 WebView2/独立 Edge 的 GPU、渲染、浏览器子进程都退出；远程桌面工具原生管道也不可用。更换 URL 或插入网络桥不能证明问题已解决。
- **正确信号**：先记录 ProcessFailed 与实际 HTTP 状态；若独立浏览器也失败，停止扩展桥接方案，保留简单本机架构与友好备用入口；自动规则/组件输出通过不能代替视觉和物理鼠标验收。
- **相关文件**：\`work/app-next/desktop/Mengyan.cs\`、\`work/app-next/reports/desktop-verification.md\`
- **来源**：\`archive/${archiveName}\`
`);
console.log(JSON.stringify(report));
