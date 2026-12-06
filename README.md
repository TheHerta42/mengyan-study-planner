# 梦研学习规划 · 评委体验版

把「计划、专注与每日记录」连起来的学习规划应用。本仓库是 **S08 RC6 · study-judge-20261206** 评委评审专版，随包携带一套完整演示数据，打开即用，不依赖任何外部大模型 API Key。

- 4 周学习档案（「小林 · 学习样例」）
- 10 个专题、80 道题库 + 10 篇笔记
- 3 条学习约定，以及可直接点「去练习」的已确认周计划

## 快速开始

需要 **Node.js 22.5 或更高版本**（推荐 24 LTS）——应用使用内置的 `node:sqlite`，低版本无法启动。

1. 安装 Node.js：<https://nodejs.org/zh-cn/download>
2. 双击根目录 **`Start-Study-dev.cmd`**，会自动挑选空闲端口并打开浏览器。

或者手动启动：

```bash
node desktop/service.mjs --port 4339 --data-dir ./profile/data
# 然后访问 http://127.0.0.1:4339/pc/
```

关闭控制台窗口即停止服务。

## 关于 `runtime/node.exe`

原版便携包内含一份 88MB 的随包 Node 运行时（`runtime/node.exe`），由 `Start-Study.cmd` + `desktop/RuntimeGuard.exe` 校验哈希后启动。该二进制体积过大，**未纳入本仓库**（已在 `.gitignore` 中排除）。

因此：

| 入口 | 是否可用 | 说明 |
| --- | --- | --- |
| `Start-Study.cmd` | ✗ | 依赖随包运行时，缺 `runtime/node.exe` 会报 `RUNTIME_MANIFEST` |
| `Start-Study-dev.cmd` | ✓ | 使用系统 Node.js，开箱可跑 |

如需恢复「解压双击即用」的完整便携包，把对应版本的 `node.exe` 放回 `runtime/node.exe` 即可，`package-manifest.json` 中的 SHA-256 校验会重新通过。

## 核心体验动线

页面顶部内置一键直达导览条。

1. **① 主页总览 / ② 我的一天** —— 主页（星空横幅、学习数据总览、本周概览、学习约定、月日程与未来日程、成长足迹、收藏入口）与「我的一天」（今日打卡、今日任务、当天日程、今日心情）清晰分离；「学习聊天」置顶左侧栏与顶栏随时可开。
2. **③ 4 周学情报告** —— 完整展示周内全部 7 天「每日完成与心情」；「报告归档」支持关键词高亮搜索与按日/周/月/单题筛选，点击卡片打开可视化复盘报告页。
3. **④ 80 题库与错因** —— 宽屏 2 列专题卡片，搜索高亮标注且匹配专题仍支持点击收起；支持「＋ 加入参考题」与离线「AI 模拟示例」。
4. **⑤ 证据改写周计划 ★ 必试** —— 周目标完整展示并可点击弹窗看详情；脚印统计含周目标完成数；「沿用上周」支持「复原原安排」；左右等高对齐。点左下角「去练习 ›」进入内置原创题《雨水桶》，体验作答证据自动改写下节计划的闭环。
5. **⑥ 专注时光 / 个人设置 / 阶段目标** —— 番茄钟双列布局、4 标签分类双列个人设置、3 列横向阶段轴。

> 若要连接比赛用大模型，可在「学习聊天 → 助手连接设置」保存模型地址与密钥，再点「测试已保存连接」。密钥通过 Windows DPAPI 以当前用户身份加密存放在 `profile/data/credentials/`，不会以明文落盘。

## 目录结构

```
Start-Study.cmd            便携版入口（需 runtime/node.exe）
Start-Study-dev.cmd        源码运行入口（需系统 Node.js 22.5+）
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
dist/pc/                   已构建前端（React）
profile/data/              演示数据：mengyan.sqlite + 题库文件 + 备份
third-party/               第三方许可
```

## 技术栈

- 后端：Node.js 原生 ESM，无 `node_modules`、无第三方依赖，HTTP + `node:sqlite`
- 前端：React（已构建产物位于 `dist/pc`）
- 数据：单文件 SQLite，随包存放于 `profile/data`

## 数据与备份

- 演示数据即仓库内的 `profile/data`，首次运行无需导入。
- 根目录 `梦研完整备份-2026-12-04.json` 是初始状态的完整快照，可随时用于恢复演示现场。
- `profile/data/backups/` 下另有两次自动备份。

## 许可

第三方组件许可见 [`third-party/`](third-party/)。
