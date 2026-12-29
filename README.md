# Cell-free Massive MIMO Agent IDE

中文个人本地 Agent IDE：左侧真实项目与文件树，中间 Monaco 多标签代码编辑及差异，右侧官方 Codex 对话与审批，下方 PowerShell 命令终端和执行事件。科研知识库与论文润色是辅助工具，入口在右上角。

界面采用白色与浅灰背景、蓝色操作重点。首页明确说明“通信科研 Agent”，突出读取本地论文/代码、执行科研任务和管理知识库，显示最近项目与复现实验示例。常规正文 16px，菜单/文件树至少 14px，Monaco 与命令终端 15px。

## 选择本机项目

点击“打开本地项目”，选择本机磁盘、用户主目录、桌面、文档或最近项目。目录选择器支持面包屑、上级目录、路径输入跳转、当前层文件夹筛选和分页，并显示选中的完整路径。点击“打开该文件夹”后，才注册项目根目录并加载真实文件树。浏览目录只枚举文件夹元数据，不读取文件内容、不递归扫描整个磁盘，也不使用网页上传模拟目录访问。

Windows 盘根本身可能带 Hidden/System 属性，已明确允许可访问盘根浏览；隐藏子目录、敏感名称、符号链接和目录联接仍屏蔽。中文和空格路径可直接导航。每页默认 100 个目录，最多 200；每层枚举上限 5000，达到上限会提示输入更具体的路径。不存在的目录、不可用盘、权限拒绝或元数据读取超过 12 秒会显示明确错误。目录浏览范围和授权后的项目文件边界分开处理；本版不授权 Agent 访问浏览过但未打开的项目。

## 运行

需要 Node.js 22.12+、npm，以及 Windows PowerShell；Agent 功能还需要官方 Codex CLI。干净 clone 不包含运行时、认证文件或用户数据。

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

访问 http://127.0.0.1:4318 。`start.ps1` 使用隐藏窗口后台启动；`stop.ps1` 停止本项目进程。前台可执行 `npm.cmd start`。开发前端为 `npm.cmd run dev`，后端需另开终端运行 `npm.cmd start`。只绑定 localhost，不用于公网或多用户共享账户。

官方 Codex 可通过后端环境变量 `CODEX_BIN` 指定可执行路径，启动脚本也会从正在运行的官方 Codex 进程发现路径。未登录仍可使用文件树、编辑器和命令终端。获取官方登录链接后由用户自行完成登录，再点击刷新；应用不代登录，不读认证文件，不接收或复制 tokens，不输出邮箱。

## 真实能力

- 打开本机绝对项目目录或浏览本机目录，后端直接枚举和读取文件，不用上传文件模拟目录访问。支持 UTF-8 / 2 MB 内文本、Monaco 语法着色、代码标签页。
- 编辑后预览实际磁盘 diff，确认保存，保存前再次检查 SHA256 版本；过时文件不覆盖。修改前快照在 `data/ide/snapshots`。这是所选项目中的真实文件写入。
- 文件接口拒绝 `..` 越界、符号链接、Windows junction，默认隐藏点号文件、凭据名称、私钥等。此边界适用于应用文件接口，不等同整个操作系统沙箱。
- 按项目创建与切换 Agent 会话，官方 `thread/start` cwd 绑定所选项目，`turn/start` 发送用户任务。支持只读 / 工作区可写，显示官方实际权限类型。按需审批由 Codex 决定，工作区内写入可能自动执行；不会谎称每次写入都经过手动 diff 确认。
- 流式 Agent 文本、真实 commandExecution / read actions / fileChange / 文件 diff、命令输出及退出码映射到对话与执行面板。命令/文件审批卡可本次允许、拒绝、取消；审批 ID 正确回传官方，默认拒绝项目外扩权和只读会话写入。支持 turn/interrupt 取消。
- 真实本机 PowerShell 命令终端：cwd 绑定项目，stdout/stderr 经 SSE 流式输出，退出码、命令历史与 taskkill 进程树取消。**这是非 PTY 命令终端**，不支持交互式全屏程序或 stdin；它使用本机用户权限，不经过 Codex 沙箱，可以访问项目外目录，运行前显示确认。PowerShell 对象格式化可能缓冲，显式 exit 前的缓冲输出可能丢失。
- CF 画像可编辑；已有文本/Markdown/PDF 知识库、检索/来源定位、受保护术语替换及独立论文副本润色保留为辅助页面 `/?research=1`。论文样本只在显式配置 `RESEARCH_SAMPLE_DIR` 或相邻文件存在时读取，不打包、不发布、不作为 CF 文献来源。

## 模型与协议

`server/agent.ts` 的 `CodingAgentAdapter` / `AgentTransport` 可替换。使用官方 app-server stdio 接口；`server/protocol.ts` 版本化最小类型来自本机 Codex `0.178.0-alpha.5` 官方生成协议，干净构建不依赖 `tools`。检查新版本时可运行 `codex app-server generate-ts --out tools/protocol-review`；该输出应保持忽略，不上传运行时或认证数据。

官方资料：https://learn.chatgpt.com/docs/app-server.md 、 https://learn.chatgpt.com/docs/auth.md 。只读状态探测使用 `account/read(refreshToken:false)`，不生成内容。模型任务只在用户点击发送后执行。ChatGPT 订阅受计划额度限制，API key 模式另计 API 费用，本版没有 API key 输入或 external token 模式。

## 验证与限制

```powershell
npm.cmd test
# 服务运行后，用应用 data 下独立 fixture 验证，不写用户项目：
npm.cmd run smoke:ide
npm.cmd run smoke:directories
```

12 项单元验证通过，包括盘根、常用目录、中文空格路径、目录分页/筛选、隐藏属性、junction、项目选择、文件版本竞争、快照及官方协议 fixture 的事件/审批/取消/会话隔离；真实 HTTP 验证覆盖目录选择闭环、文件读写、SSE、PowerShell fixture 命令、退出码、进程树取消、官方握手/account read。协议 fixture 不是模型端到端验证，也不会被生产 UI 当作工具调用。测试演示工程保留在 `data/ide-fixture` 和 `data/directory-fixture`，不得当成用户研究资料。

当前官方 Codex 返回未登录，因此真实模型生成、模型文件修改及实际云端审批链路尚未验证；需用户自行登录后明确触发。本轮尝试 computer-use 枚举并选取现有 Chrome 窗口，但工具因无法核验当前浏览器 URL 是否允许而停止，未获取截图，未声称视觉交互通过。Monaco 本地打包约 2.3 MB，Vite 有 chunk 大小提示，构建成功。

无完整 PTY、手动新建/重命名文件、文件监听或多用户权限系统。Agent 修改磁盘后可点击“从磁盘重读”；未保存编辑不自动覆盖。官方只读/工作区沙箱并不保证所有读取都限制在项目目录，默认不读隐藏凭据由客户端文件过滤与 Agent 指令共同约束，官方工具访问受其沙箱/审批策略控制。未知工具交互与 external auth 请求明确拒绝。长任务取消需等待 turn 建立。

科研辅助无 LaTeX 编译、OCR 或图内符号同步；复杂宏、引用与模型语义仍需人工核验。数据、日志、快照、会话、认证资料、原论文、图件、运行时、node_modules 和 dist 均不进入版本库。

## 阶段提交与日常同步

此仓库只跟踪应用源码、配置、锁文件和脱敏说明，保留远端 main 原有历史，正常 commit/push，不 force push。本机运行与每日提交应使用当前应用的 Git checkout 根目录，具体本机绝对路径由交付报告提供。没有创建计划任务或 PR。
