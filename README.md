# 梦研学习规划 · 评委体验版

把「计划、专注与每日记录」连起来的学习规划应用。评委体验版随包携带一套演示数据，打开即用，无需配置外部大模型 API Key。

- 4 周学习档案（「小林 · 学习样例」）
- 10 个专题、80 道题库 + 10 篇笔记
- 3 条学习约定，以及可直接点「去练习」的已确认周计划

## 下载即用版

下载 [Windows x64 便携包](https://github.com/TheHerta42/mengyan-study-planner/releases/latest)，选择 `mengyan-study-judge-<版本>.zip`。

解压后双击 `Start-Study.cmd` 即可，无需联网、无需 API Key。

## 文档

- [产品说明计划书](docs/梦研学习规划-产品说明计划书.md)
- [项目阐述](docs/梦研学习规划-项目阐述.md)

## 从仓库启动

安装 **Node.js 24.14.0 或更新的 24.x**，然后双击 `Start-Study-dev.cmd`。脚本会在首次运行时复制演示数据、选择空闲端口并打开浏览器。关闭控制台窗口会停止服务。

便携包使用随附的 `runtime/node.exe` 和 `Start-Study.cmd`。仓库检出后可以使用下方命令打包。

## 核心体验动线

点击页面顶部的「评委导览」可打开 8 个体验入口。首页「学习数据总览」展示近 7 天学习时长、完成任务与趋势，也可以直接点「今日打卡」。

1. **① 主页总览 / ② 我的一天** —— 主页（星空横幅内置「我的知乎」按钮、学习数据总览、本周概览、学习约定、月日程与未来日程、以及底部三栏「我的知乎联动」「成长足迹」「我的收藏」）与「我的一天」（今日打卡、今日任务、当天日程、今日心情）清晰分离；「我的知乎联动」展示官方 `zhihu_search` 检索状态、不索取密码/Cookie 与 OAuth 声明，并支持一键「直接去练习 →」；「学习聊天」置顶左侧栏与顶栏随时可开。
2. **③ 4 周学情报告** —— 完整展示周内全部 7 天「每日完成与心情」；「报告归档」支持关键词高亮搜索与按日/周/月/单题筛选，点击卡片打开可视化复盘报告页。
3. **④ 80 题库与方法笔记** —— 宽屏 2 列专题卡片，搜索高亮标注且命中的专题仍支持点击收起；支持「＋ 加入参考题」与离线「AI 模拟示例」；方法笔记预置 3 篇带「知乎模拟出处」示范摘记，支持「✦ 知乎模拟摘记」筛选与一键变式出题。
4. **⑤ 证据改写周计划 ★ 必试** —— 周目标完整展示并可点击弹窗看详情；脚印统计含周目标完成数；「沿用上周」支持「复原原安排」；左右等高对齐。点左下角「去练习 ›」可体验内置原创题《雨水桶》闭环，或进入「按知乎材料练习与复盘」（自动打开本题）点击「模拟知乎帖子回放（无需密钥）」体验 4 条显式声明为离线模拟的知乎帖子对照闭环；悬浮导览右上角同步内置「⑧ 知乎模拟 ★」互动演示窗。
5. **⑥ 专注时光 / 个人设置 / 阶段目标** —— 番茄钟双列布局（支持关联学科）、4 标签分类双列个人设置、3 列横向阶段轴。

> 若要连接比赛用大模型，可在「学习聊天 → 助手连接设置」保存模型地址与密钥，再点「测试已保存连接」。密钥通过 Windows DPAPI 以当前用户身份加密存放在 `profile/data/credentials/`，不会以明文落盘。

## 目录结构

```
Start-Study.cmd            便携版入口（需 runtime/node.exe）
Start-Study-dev.cmd        仓库启动入口（需系统 Node.js 24.14.0 或更新的 24.x）
edition.json               版本与构建标识
package-manifest.json      文件清单、运行时哈希、第三方许可索引
desktop/
  StudyLauncher.ps1        便携版启动器：实例复用、端口探测、健康校验
  RuntimeGuard.exe         运行时校验与崩溃诊断
  service.mjs              服务入口
server/                    后端（原生 ESM，零依赖）
  main.mjs                 HTTP 应用装配
  study-plans.mjs          周计划与「证据改写」
  study-evidence.mjs       作答证据
  study-reviews.mjs        学情复盘报告
  study-bank*.mjs          题库
  ai-credentials.mjs       DPAPI 密钥存储
src/                       前端源码
  judge/                   评委版构建入口、导览和学习概览逻辑
  App.jsx                  应用骨架与路由
  components/              通用组件（主页、月日程、任务表单等）
  StudyWeekPlan.jsx        每周计划
  StudyBank.jsx            题库与方法笔记
  StudyPractice.jsx        练习与作答
  StudyReviewArchive.jsx   学情报告归档
  StudyTiming.jsx          专注时光
  StudyChat.jsx            学习聊天
  companion*.jsx           陪伴与外观
public/                    静态资源（图标、横幅原图）
vendor/judge/              评委界面沿用的渲染器和基础样式
tools/                     构建和打包脚本
dist/pc/                   评委版预构建前端
fixtures/judge/            只读演示数据库模板
profile/data/              程序运行生成的可写数据目录
third-party/               第三方许可
```

## 技术栈

- 后端：Node.js 原生 ESM，无 `node_modules`、无第三方依赖，HTTP + `node:sqlite`
- 前端：React + Vite，源码在 `src/`，构建产物在 `dist/pc/`
- 数据：单文件 SQLite，随包存放于 `profile/data`

## 构建和打包评委版

```bash
npm ci
npm test
npm run build
npm run build:study -- --run-id judge-1-0-1
```

`npm run build` 将前端输出到 `build/study-web/pc`，`Start-Study-dev.cmd` 优先使用这份构建。Windows x64 上，`npm run build:study` 使用当前 Node 生成 `build/packages/<run-id>/study`，也可通过 `--runtime <node.exe 路径>` 指定运行时。便携目录包含启动器、第三方许可和演示数据，双击其中的 `Start-Study.cmd` 即可体验。

评委版入口位于 `src/judge`。导览、近 7 天统计与打卡逻辑在这里维护，旧版评委界面的其余部分使用 `vendor/judge` 中随仓库保存的渲染器。`src/components` 中的通用 React 源码仍可单独维护。


## 数据与备份

- 首次从仓库启动时，将 `fixtures/judge/mengyan.sqlite` 复制到 `profile/data`。便携包已包含一份演示库。
- 根目录 `梦研完整备份-2026-12-04.json` 是初始状态的完整快照，可随时用于恢复演示现场。
- 运行期间的 SQLite WAL 日志、自动备份及题库本地镜像会在首次启动后自动生成于 `profile/data/`（已在 `.gitignore` 中排除，保持仓库干净）。

## 许可

第三方组件许可见 [`third-party/`](third-party/)。
