# Changelog

## 0.12.38 — 2026-12-31

- 合入 Windows 0.12.37。在 macOS 旧版复现了 Windows 报告的 9 项共用逻辑问题，见 [macOS 复核记录](docs/mac-sync-0.12.38.md)。扩展和 Codex/API 助手更新至 0.12.38，预览助手沿用 0.2.3。Chrome 权限与扩展 ID 不变。
- 其他标签页切换会话或改变访问范围时，保留当前对话与排队项。发送和设为默认分别核对。自动队列及单项设置变更不会替用户确认其他权限。
- 发送前停止、连接失败或明确被拒绝时，撤回临时消息并保留草稿和引用。已知未发出的排队项可手动继续。无法确定是否送达时不自动重发。修复刷新首问丢失同轮引导的引用与标识、完整访问模式重连时混用权限配置等问题。
- Antigravity 会检查输入写入、输出读取和结束状态，遇到异常不再误报成功。修复 macOS 子进程持有输入管道时退出清理不完整的问题。

## 0.12.37 — Windows · 2026-12-30

- 基于 v0.12.36 同步浏览器功能。扩展与 Codex/API 助手升至 0.12.37，预览助手升至 0.2.3。请同时更新两类助手，再重新加载扩展。Chrome 权限和扩展 ID 保持不变。
- Windows 新增[本机预览偏好](docs/windows.md#本机预览偏好)，支持补全、预览、引擎和编译器。改进中文输入法确认键、带空格的 CLI 路径、会话占用检查和子进程退出处理。修复中文系统安装、许可证换行与开发页面路径问题。
- 修复跨页切换对话时队列错位、拒绝前未发送的消息残留、权限变更核对、历史引用丢失、重连混用两套权限、Antigravity 异常流误报成功。详见[逐项复现与 Windows 验收记录](docs/windows-sync-0.12.37.md)。

## 0.12.36 — 2026-12-30

- 在补全、浮窗和 Visual 行内预览中支持 `extarrows` 和 `extpfeil` 的常用长等号与箭头。启用相应来源后，`\xlongequal[下标注]{上标注}` 会根据标注宽度伸展，仍遵循项目的宏定义优先级。
- 按默认 `physics` 的规则保留 `\Tr`、`\tr`、`\det`、`\Pr` 后的花括号和方括号。空参数后的撇号跟随括号，普通项目宏的空分组保持原义。
- 修复打包后部分矩阵命令和预览限制报错失效的问题。检查流程新增打包后的渲染测试。本机助手仍为 0.12.33。

## 0.12.35 — 2026-12-30

- 在当前对话和历史只读预览右侧增加按提问浏览的短线。悬停可看问题摘要，点击或上下拖动可定位，目标提问会短暂高亮。
- 支持键盘逐问跳转和手动加载更早的问题。生成期间回看旧消息会暂停跟随，点击「回到最新回复」继续。
- 本次只更新浏览器扩展。导航在页面内完成，无需新权限或模型调用，本机助手仍为 0.12.33。

## 0.12.34 — 2026-12-27

- 同项目页面会同步模型、强度和上下文，发送前若遇到访问范围变化会保留草稿供核对。独立排队变更自动合并，冲突时防止重复提交。
- 发送失败的原问题和引用可与新草稿分开恢复。发送图标随排队和引导变化，悬停可查看引导不可用的原因。
- 每个模型保留自己的思考强度，窄栏优先显示型号后缀。历史检索可加载较早的消息并短暂高亮匹配位置。
- 手动同步项目有进度和完成反馈。清理缓存后移除旧文件数和同步时间。
- LaTeX Tools 校验文件名与匹配结果，区分文稿顺序和手动优先级。Visual 预览尽量保留包含未知命令的公式中可识别的部分。
- 本次更新仅涉及扩展。已安装 0.12.33 本机助手的用户无需重新安装。

## 0.12.33 — 2026-12-26

- 输入框下方可切换模型、思考强度与 Codex 访问模式。按项目和来源分别保存选项。切回 Codex 恢复上次的访问权限。
- 草稿和引用在当前页面按来源和对话隔离。可搜索本地历史、在生成期间只读查看其他对话，或原位编辑排队消息。
- 同步失败时可直接重试，恢复后清除相应提示。悬停可查看本页最近同步时间与缓存方式。
- 助手设置重新分组，连接检查移至模型下方，新增恢复默认和安装指引。更新浏览器扩展及本机助手后可使用新版历史功能。
- LaTeX Tools 增加路径校验、预览来源优先级和红色命令解释，补全参数不再触发正文引用。项目路径不会写入新项目的默认配置。

## 0.12.32 — 2026-12-26

- Antigravity、DeepSeek 和其他兼容 API 支持在模型下方单独选择思考强度。切换模型时同步更新档位，保留原有 Codex 设置。
- Antigravity 合并同一模型的不同档位，仍按确切型号发送。跟随 Antigravity 或选用固定强度的模型时，强度框标灰。
- 兼容 API 选择默认时省略强度参数，指定档位时每一轮都发送该参数。服务拒绝时提示检查模型兼容性，不自动降档重发。请同步更新扩展和本机助手。

## 0.12.31 — 2026-12-25

- 在 **Codex Assistant → 模型来源** 中新增 Antigravity。沿用本机官方 CLI 登录，可选择账号可用的模型，默认来源仍为 Codex。
- 支持选区、项目文本、连续追问、流式回答、停止、排队与独立本机历史。项目模式每轮发送完整文本，超限时提示缩小范围。
- 请同步更新本机助手和扩展。无需新增 Chrome 权限，使用其他来源的用户无需安装 Antigravity。

## 0.12.30 — 2026-12-24

- 助手顶部显示当前对话名称，单击即可改名。长标题保留完整内容，悬停可查看。顶部按钮的提示延迟从 250 毫秒缩短到 100 毫秒。
- 在 **Codex Assistant → 新建时提示命名** 中可以打开命名弹窗，默认关闭。按 Esc 或点「跳过」仍进入新对话。首条消息被接收后才保存自定义名称。
- 如果其他标签页切换了同一项目的对话，发送前会保留草稿并提示重新选择。历史读取现在会返回当前对话的原标题。请同步更新本机助手与扩展，Chrome 权限不变。

## 0.12.29 — 2026-12-21

- 在项目对话历史中，右键单击对话或点击「⋯」即可重命名、编辑多行备注。悬停显示备注或「无备注」。清空并保存可以恢复原标题或删除备注。
- 自定义名称和备注按账号、项目、模型来源和对话保存在当前浏览器中。编辑时保留当前聊天和提问草稿。不会改变 Codex 桌面端的标题或发送给模型。
- 重新加载扩展并刷新项目页即可。Chrome 权限和本机助手均无变化。

## 0.12.28 — 2026-12-16

- Codex Assistant 的代码块右上角和底部各有一个复制按钮。两处都只复制当前代码块的正文，保留空行、缩进和 LaTeX 源码。回答顶部仍可复制完整 Markdown。
- 仅需重新加载扩展并刷新 Overleaf 项目页。Chrome 权限和本机助手均无变化。

## 0.12.27 — 2026-12-14

- Codex Assistant 在推理强度下方新增按项目保存的访问模式。默认「仅限项目」，「联网研究」允许 Codex 搜索公开资料，「完整 Codex」沿用本机 Codex 权限和工具。自备 API 保持原有能力。
- 恢复同一聊天时重新应用本轮权限。模式不同的排队消息会暂停，正在运行的回答保留原权限。旧版桌面转交接口无法应用新模式时，保留草稿并提示。
- 同时更新本机 Codex 助手并重新加载扩展。Chrome 权限不变。联网搜索和本机工具的使用范围见[数据与权限](docs/privacy.md)。

## 0.12.26 — 2026-12-14

- 本机 Codex 连接检查分别报告后台是否可用、当前聊天能否通过桌面端续聊。macOS 上可识别已有写入者而桌面转发不可用的情况。保留模型列表和项目读取状态，避免给其他聊天或 API 来源显示无关的占用提示。
- 若桌面接口不存在或拒绝连接，且消息还没提交，按正常流程再尝试恢复原聊天一次。仍被占用时撤下未发送的消息，保留草稿和引用。提交结果不明时不重发。
- 需同时更新 Codex 本机助手并重新加载浏览器扩展。无需新增 Chrome 权限，无需修改项目读取器配置。

## 0.12.25 — 2026-12-01

- macOS 的 Personal Tools 可为 Overleaf 设置命令补全、公式预览、预览引擎和本机编译器。下次加载项目页面时读取。宿主中的项目设置优先，已有扩展项目设置优先于宿主默认设置，其余沿用扩展默认设置。
- 在 Personal Tools 清空覆盖、归档或卸载该子软件后，下次加载即恢复扩展原值。保存网页中的其他设置时保留浏览器原值。此功能使用已有本机消息权限，只读取当前项目适用的四项设置。

## 0.12.24 — 2026-11-29

- 修复修改助手设置后立即关闭设置并发送时，可能使用尚未更新的旧模型／强度的问题。新问题、排队和引导捕获之前等待自动保存完成；保存或读取失败时保留草稿并阻止发送，不悄悄使用旧值。
- 发送新问题和打开助手设置时，重新读取同账号、同项目的已保存设置，避免另一个项目页面长期使用旧的模型／强度。其他页面切换模型来源或启用状态时明确要求刷新，不把当前可见对话静默切换到其他服务。已开始或已排队的请求保留原设置。
- 前端模型标识校验与本机协议保持一致，合法的带斜杠模型名不再被转为空的 Follow Codex。补充独立后台与 Desktop 转发的 Astra／Ultra 参数回归；本次未修改本机转发逻辑，无新增权限，无需重启 Codex。

## 0.12.23 — 2026-11-27

- 修复补全选中长宏（如 `\maketitle`）时，完整实现代码撑开说明面板、遮挡编辑器的问题。说明改为限长摘要，统一换行与空格；面板限制宽高并沿用界面字体，长串文本可折行。
- 仅约束扩展提供的补全说明，保留 CodeMirror 定位、键盘选择与原生候选说明。完整宏定义、插入模板及公式渲染数据不截断；无新增权限，无需更新本机 helper。
- TypeScript、57 个测试文件／1,025 项测试及正式构建通过。Chrome 人工项目检查长多行与单行定义、候选切换、Tab／撤销以及小窗口；真实站点验收待扩展重载，详见 `docs/completion-help-acceptance.md`。

## 0.12.22 — 2026-11-27

- 引用定位提示增加关闭按钮，覆盖原文已删除、引用不唯一、原始消息不可用、需加载更早历史等情况。关闭保留引用与草稿，下一次主动定位仍会报告当前结果。
- 发送、复制、新建对话等操作的状态提示，以及等待其他页面／同步恢复提示也可单次关闭；相同状态的轮询、重绘和语言切换不会重新弹出。状态变化或再次主动操作可显示新的结果。
- 关闭按钮沿用助手的小型图标、字体、主题和悬停提示，支持键盘焦点；保留阅读位置。隐藏提示不改变连接状态、自动恢复和发送限制。既有缓存提示、历史 Retry、队列编辑／移除及 Preview／Settings 关闭入口保持有效。
- 仅更新浏览器扩展，无新增权限，无需更新本机 helper 或重启 Codex。

## 0.12.21 — 2026-11-24

- 在 Codex 侧栏上翻阅读历史时，正文连续输入产生的重复空选区通知会直接跳过。选区变化时局部更新提问框的引用卡，同一段文字出现在不同位置时会记录最新位置和上下文。
- 新回复位于阅读区域下方时，流式文本和公式更新只处理该条回复。读到的段落受布局变化影响时，侧栏继续校正滚动位置。
- 隔离 Chromium 合成项目验收包含 32 条助手回复、960 个侧栏公式和 89 个 Visual 公式组件。35 次正文按键期间，空闲时整段历史扫描从 70 次降到 0 次，持续生成时从 105 次降到 0 次。鼠标拖选、键盘选区、移焦后提交到模拟服务以及返回引用位置通过。前端 1,010 项测试、TypeScript 和正式构建通过。

## 0.12.20 — 2026-11-23

- 修复 Visual 模式仅含宏包命令的公式未进入扩展渲染器的问题，例如已启用 physics 时 `\Tr_{\delta=0}` 仍显示原生红色报错。现在同时识别启用的自定义宏和已适配宏包命令；来源开关、排序和冲突检测保持生效。
- 保留普通原生公式的显示、缓存及分批渲染，不新增编译请求、加载提示或权限。新增 Visual 接入回归和实际 MathJax 的 physics 表达式回归。
- 禁用与宏包同名的自定义宏来源后，预览按仍启用的来源重新判定命令；编辑补全列表不受影响。TypeScript、56 个测试文件／1007 项测试及构建通过；Chrome 人工页面验证宏包公式、来源开关、模式切换和点击浮窗。用户重新加载后，真实 Overleaf Visual 页面确认 `\Tr_{\delta=0}` 正常显示、进入公式源码后浮窗正常、离开源码后恢复正文渲染；验收未修改文稿内容。

## 0.12.19 — 2026-11-16

- Codex 的可见过程消息与正式答案分开传输、渲染和保存，修复流式输出将两者拼接、重复叠加的问题；根据消息标识和阶段替换快照，保留兼容 API 的既有流式协议。
- 生成时展开过程；正式答案开始后自动收进 **Completed / 已完成**，正文单独显示在下方。点击或键盘展开后，后续输出和同一对话的同步保留阅读者的展开选择；中断显示 **Stopped / 已停止**。
- 历史同步和本地保存包含过程字段，旧数据库自动补齐字段；未产生正式答案的已接收过程在中断后也可恢复。不读取或显示未对用户公开的模型推理。
- 过程区域复用数学渲染、选区复制和引用返回；复制整条答案只复制正式正文。沿用 Overleaf 字体和主题，原生 details/summary 支持键盘操作，上滚阅读时继续保留位置。
- 浏览器扩展与本机 Codex helper 同步更新，无新增权限。本地 Chrome 合成页面验证流式阶段、中断和历史恢复；用户重新加载后，真实 Overleaf 既有会话也确认过程折叠、公式与连接正常。此版本尚未在 Windows 重验，也未替真实稿件发送测试问题。

## 0.12.18 — 2026-11-06

- 合并 Windows PR #1 的安装、Native Messaging、项目缓存与共享交互修复，统一为 macOS／Windows 源码；Windows 0.12.17 历史验收保留原范围，不冒充本版在 Windows 的重新验收。
- 修复异步源码捕获期间修改设置导致缓存保留模式变化的问题：发送、排队、引导和缓存修复沿用请求捕获时的模式；手动同步的过时操作不会继续按旧模式上传。
- 修复 macOS 本地保留镜像的大小写与 Unicode 等价路径冲突：拒绝不能忠实保存的别名，不静默合并目录或重命名；非冲突 Unicode 镜像可重复同步。
- 新增共享安装器 `--api-only`：只用兼容 API 时无需 Codex 程序／登录，也不修改 MCP。隔离安装与实际 Native Messaging 启动测试覆盖纯 API 安装、卸载和自有 reader 保护。
- 规范化 Mac 测试临时目录，保留生产环境的软链接拒绝。Mac 检查：前端 56 个文件／976 项通过，TypeScript 与构建通过；native 428 项中 392 项通过、36 项跳过；脚本 24 项中 21 项通过、3 项跳过。
- Mac 实际 Chrome 加载 0.12.18，专用合成 Overleaf 项目完成两文件同步、真实 Codex 跨文件读取，生成中停止后部分回答保留与刷新恢复，以及本机 pdfLaTeX 的实际公式预览。未改动真实稿件；未把后台健康、最终历史或其他平台证据当作完整交互通过。详见 [Mac 验收记录](docs/mac-acceptance.md)。
- 重整 README、跨平台安装／更新／卸载指南、使用与数据说明，更新实际权限和源码缓存边界；发布包纳入验收入口、构建配置与相应许可说明。公开分发与自定义源码可见许可详见仓库许可文件。

## 0.12.17 Windows development — 2026-11-06（独立开发分支，未发布）

- 新增 `scripts/windows-acceptance.py` 与 `acceptance/README.md`：显式一条命令安装/更新、默认无推理健康检查、可选完整回归、脱敏报告及两文件合成项目 ZIP；区分 PASS/FAIL/SKIP/MANUAL。API-only 安装不要求 Codex 程序或登录；本机 TeX 权限仅在显式请求时配置。
- 验收工具以专属 Job 管理进程树，校验分段 Native Messaging 帧和特殊字符路径，拒绝零测试/截断输出的假通过。补充可分享的真实验收截图、脚本验证报告及供 macOS 迁移的共享修复清单。

- 真实交互验收发现停止后的部分回答会在历史同步时消失：上游 interrupted turn 缺少正式答案时保留本地已接收文本；正式答案后来到达仍替换并去重，completed 的空答案仍保持权威。
- 修复中断时较早完成的消息片段遮住后续流式片段，以及 Desktop 空的活动／中断快照清空已接收内容的问题。
- 预览错误按请求归属管理。当前编译成功或切换引擎后清除自己仍持有的旧错误，保留更新的设置／索引状态；迟到草稿不覆盖真实 TeX 成功或失败结果。
- 补齐 Windows 首次安装的 Codex 工作区参数与只读安装审计，避免文件安装通过掩盖项目绑定缺失。区分 app-server 后台项目绑定与 Desktop 侧栏归类，后者仍可能需要 Move 操作。
- 实际 Chrome 已验证项目同步、跨文件工具读取、刷新历史、排队/引导/停止后保留、Desktop 发起问答回流、真实 DeepSeek 与取消、Code/Visual 本机预览、云端 TeX、项目宏补全与撤销、公式复制、只读持久镜像、最后页面退出自动回收及显式清理/重新同步。详细证据与尚未覆盖的边界见 docs/windows-connection-acceptance.md。

## 0.12.16 Windows development — 2026-11-06（独立开发分支，未发布）

- 修复真实 Chrome 的 32 位 documentId 被 36 位 UUID 校验拒绝、导致完整项目无法同步的问题。页面身份仍由可信 Chrome sender、顶层 frame、tab 和项目域名共同验证，并兼容已有页面租约。
- 连接检查明确区分独立本机 Codex 后台、项目读取工具和页面缓存状态；检查工具目录，不把登录信息与模型列表成功表述成实际推理或桌面连接成功。
- 项目同步失败时显示发送前置条件受阻，旧状态检查结果及关闭提示不会恢复成功标志；保留草稿与引用，不自动重发问题。

## 0.12.15 Windows development — 2026-11-06（独立开发分支，未发布）

- 新增当前用户 Native Messaging 注册和可重复安装；固定扩展身份保留。Windows 数据放在用户目录 `.overleaf-personal-tools`，避免 MSIX LocalAppData 重定向。启动器处理 UTF-8 路径；缺失 manifest 的卸载仍清理仅属于本安装的注册值。
- Windows 私有存储使用受保护 ACL、reparse/junction 拒绝、真实跨进程锁和不可覆盖原子发布；底层文件描述符启用 O_BINARY，修复 SQLite 和原始字节在文本模式下损坏。MCP stdio 明确输出 UTF-8；reader 更新摘要包含权限/锁依赖。
- Codex Desktop named pipe 使用真实协议并验证服务端用户、session、package、可执行路径。独立 app-server 隐藏且挂起启动，先进入 Job Object 再恢复，退出清理后代。保留 macOS 分支。
- Windows TeX 使用无网络 capability 的 AppContainer 和 Job Object，提供三个编译器、取消/超时/断开清理与越界文件/网络验证；缺少必要权限或依赖时明确失败，不回退无沙盒。API 模式在 Windows 通过可检查取消状态的分段 socket 读取中止阻塞响应；保留空闲超时和 UTF-8 跨片段完整性，不重试网络请求。
- 项目缓存增加普通、按需和本地保留模式、原路径只读版本镜像、缓存信息与显式清理。持久页面租约、排队和活动请求保护记录与同锁回收，避免刷新、后台休眠或结果不明时误删；旧缓存和本地保留版本不自动删除。
- 修复 Windows CRLF hashbang、文件 URL 和过量测试并发。完整测试结果、真实页面用户确认与未验收边界记录在 docs/windows-acceptance.md。

## 0.12.14 — 2026-11-02

- LaTeX Preview 的项目支持区域新增绿色 Reconnect editor／重新连接编辑器按钮，折叠详情时也可使用。沿用原生按钮样式；连接中与确认结果在预留的灰色状态行显示，不再产生布局跳动。无需二次确认，不受项目索引忙碌影响。
- 重连通过 Overleaf 的第三方扩展接口恢复接入，并检查当前编辑器的活跃插件及初始化结果；旧 ready 事件不作为成功依据。并发点击合并，失败有超时提示，文稿、光标和撤销记录保留。
- 回到编辑器、页面重新可见或编辑器节点更换时，轻量检查后仅对失联接入进行恢复；合并事件并限频，不在每次输入时重连。扩展上下文失效后完整停止。补齐同一编辑器更换整个状态后命令补全与按键配置恢复的遗漏。
- 仅浏览器更新，本机连接仍为 0.12.12，无新增权限。扩展更新后的旧项目页仍需刷新。

## 0.12.13 — 2026-11-02

- 项目缓存提示右侧新增小型关闭按钮，只关闭当前这次提示。相同状态不会因流式更新、语言切换或面板重新打开而反复出现；问题解除后再次发生或提示类型变化时重新显示。关闭状态不写入设置，刷新页面后重置。
- 关闭时保留阅读位置、草稿和引用；按钮提供中英文悬停提示与键盘操作，沿用原有图标和配色。仅浏览器更新，本机连接仍为 0.12.12，无新增权限。

## 0.12.12 — 2026-11-02

- API 的当前项目上下文设置新增可调整的阅读预算：读取轮次 1–256（默认 64）、工具调用次数 1–512（默认 128）、总时限 90–580 秒（默认 580）。明确说明提高上限可能增加 API 请求、Token 用量、费用和等待时间。
- 原生样式数字输入框在离开后自动保存，非法数值显示就地提示且不覆盖已有设置。只影响后续发送的消息；已排队和正在回复的消息保留原预算。Codex 来源与仅选区模式不显示这组项目读取设置。
- 浏览器协议、本机入口和 API 读取器共同校验预算；达到上限时仍保留独立最终回答机会和 60 秒答复时间，尝试给出注明已读范围的阶段性答复。浏览器与本机连接均更新至 0.12.12，无新增权限。

## 本机连接 0.12.11 — 2026-11-02

- 修复 API 通读长文时达到固定 16 轮后直接失败的问题：读取预算改为最多 64 轮、128 次调用，另保留最终回答机会。提示优先使用较大分页并并行读取独立文件。
- 重复读取规范化去重；连续三轮没有新增读取时收束。达到轮数、调用量、上下文或时间边界时，保留已交付正文，明确说明覆盖不完整并尝试输出阶段性意见，不静默截断源码。
- 总时限仍为 580 秒，为最后回答预留 60 秒；仅本机控制的读取超时进入收束，不重试认证／网络故障，不重发用户问题。
- 浏览器仍为 0.12.10，本机连接更新至 0.12.11。刷新项目页即可建立新连接，无需重新加载扩展或重启 Codex。

## 0.12.10 — 2026-11-02

- API 设置说明明确：DeepSeek 等 API 聊天记录由本扩展保存在本机，不同步到 DeepSeek、Codex 等客户端；中英文同步更新。

- 将 Model 移至 Model source 下方，自定义模型 ID 与推理强度紧随模型；沿用原生字体、控件和自动保存。仅浏览器布局更新，本机连接保持 0.12.9。

## 0.12.9 — 2026-11-02

- 修复 API 模式隐藏模型选择且始终使用连接默认模型的问题。项目设置从服务商读取可用模型，保留连接默认和手动模型 ID；选择后自动保存，独立于 Codex 模型偏好。认证／网络失败不再仅凭已配置连接显示已连接。
- 修复切换缓存编辑器后延迟提问无法确认源码身份的问题；短暂加载时自动重试。仍无法确认实时缓冲区时使用新下载的完整 Overleaf 源码，明确提示尚未保存的编辑未确认，不将旧文件内容写入新文件。下载失败仍阻止发送。
- 浏览器与本机 API 连接更新至 0.12.9，无新增权限。

## 0.12.8 — 2026-11-02

- 将 Reload commands and packages／重新读取命令与宏包移到项目支持详情右侧，折叠时也可直接操作。窄窗口自动放到下一行，展开内容保持完整宽度，沿用原生字号和按钮样式。浏览器更新，无新增权限。

## 0.12.7 — 2026-11-02

- Codex 对话框新增独立的轻量缓存提示，明确引导到 Settings → Extension → Codex Assistant → Sync project cache。源码捕获、读取或恢复失败时提示，不被思考或回复结束状态覆盖；成功同步后清除，不弹窗或重复刷新相同提示。
- 当前页面在成功同步后检测到正文差异，且距该次同步至少五分钟时，提示缓存可能未更新。缓存单纯变旧、首次打开相同内容和首次同步前编辑不误报；恢复原文或成功同步后清除对应提醒，同步期间继续输入的变化仍保留。只保存指纹，不额外保存全文。
- Extension 下的 Preview 更名为 LaTeX Preview／LaTeX 预览，随 Overleaf 语言切换。
- LaTeX Preview 设置修改后自动保存，移除 Save settings；连续修改串行写入，文件名输入短暂停顿后保存，离开输入框或关闭设置时提交。失败保留草稿并提供重试，不重建正在操作的表单。
- Set as global defaults 简化为 Set as defaults／设为默认，说明默认配置用于当前浏览器中尚未单独设置的项目，已有设置不被覆盖。
- Refresh project files 移入项目支持详情，改为 Reload commands and packages／重新读取命令与宏包，并解释新增、重命名或未打开文件更新后需要手动读取的情况。
- 仅入口及额外定义文件配置重新分析索引；补全开关、引擎与预览来源调整不重新读取项目，补全开关也不中断公式渲染。浏览器更新，本机连接仍为 0.12.6，无新增权限。

## 0.12.6 — 2026-11-02

- 完整项目每次以最新源码导出建立清单，再按文件 SHA-256 与长度校验本机缓存。仅上传缺失／变化的文件；本机按账号和项目隔离复用正文块，新快照只保存清单。未改文件不重复写入，删除和重命名准确反映到新快照，旧对话仍引用原版本。Overleaf ZIP 下载仍为完整导出，并非服务器端增量下载。
- Codex Assistant 设置新增原生样式的 Sync project cache／同步项目缓存按钮，显示文件总数与上传数量；不发送问题、不重开对话、不修改设置。
- 完整项目问题发送前验证快照；页面仍打开的回复期间每五秒检查，确认为缓存缺失或损坏时重新导出并增量同步，再验证原快照。每条快照监测最多两次修复尝试，不自动重发问题。原版本无法恢复时明确提示，不能用新正文替换旧快照。
- 兼容读取既有快照；更新本机读取器后要求 Codex 桌面重启一次，避免已运行的旧读取器误读新格式。浏览器与本机连接均更新至 0.12.6，无新增权限。
- 三种保留模式及“最后一个项目页面退出且所有消息结束后清理”的占用机制仍为设计，尚未开启退出自动删除。已发布的旧源码与聊天记录不清理。

## 0.12.5 — 2026-11-01

- 修复同一项目多个页面共用聊天时的误报：一个页面回复期间，另一个页面读取历史改为返回本项目缓存，并显示轻量等待提示；释放占用后按现有轮询自动恢复，不再要求重新连接或新建对话。
- 等待期间保留各页面的当前对话、已有消息、引用与草稿；空缓存也会继续轮询。真实同步故障显示自动重试提示。未确认同步状态前仍禁用发送，不自动重发问题。
- 保留账号／项目隔离、会话归属验证和写操作互斥；不同项目可独立读取。浏览器扩展与本机连接均更新至 0.12.5，无新增权限。

## 0.12.4 — 2026-11-01

- Codex Assistant 设置修改后自动保存；补充要求在输入停顿、离开输入框或关闭设置时写入。连续修改串行保存，失败保留草稿并显示错误。模型与补充要求修改只影响后续请求，不重新连接或中断正在进行的回复。
- 原 Save settings 改为 Set as default。默认配置按 Overleaf 账号保存在当前浏览器，仅供没有项目专属值的设置继承；项目补充要求、对话和密钥不复制，已有项目值优先。
- 移除设置里的 Start new conversation，聊天栏的新建对话入口保留。
- Check connection 放在左侧并使用绿色主按钮，Set as default 放右侧并使用次要按钮样式。
- 切换模型来源或启停助手期间保留连接占用，防止自动保存与新发送冲突。沿用 Overleaf 字体和控件样式。浏览器更新，本机连接仍为 0.12.2，无新增权限。

## 0.12.3 — 2026-11-01

- 关闭“单击公式复制 LaTeX”时，“显示公式复制提示”整行标灰且不可操作；重新开启后恢复原有提示偏好。保存期间及失败回退也保持依赖状态一致。浏览器更新，本机连接仍为 0.12.2，无新增权限。

## 0.12.2 — 2026-11-01

- 发送左侧新增轻量连接状态，区分连接中、重连中、已连接、需登录及连接中断；沿用 Overleaf 字体、颜色及浮窗，长错误放入详情。点击状态可重新检查，保留草稿与引用。
- 账号路由发现超时和临时断连自动有界恢复；本机检查共用 36 秒预算并最多重建一次，页面再按 5／15 秒最多检查两次。后台页、正在回复和历史读取期间延后；关闭或切换来源取消旧状态。不会自动重发问题或引导消息，也不会无限循环。
- 临时错误使用简短提示，模型目录成功后自动恢复；登录失败清除旧目录，Astra 及其推理强度来自当前账号实际返回值，不硬编码可用性。
- 浏览器扩展和本机连接均为 0.12.2，无新增权限。

## 本机连接 0.12.1 — 2026-11-01

- 浏览器扩展保持 0.12.0，无需再次重新加载扩展。发送及引导时通过固定 application 上下文传入当前阅读指令，修复旧聊天仍受“无需使用工具”约束的问题；正文、选区、回答引用继续保持 untrusted。独立连接明确保留续聊的模型及推理强度。
- 相同账号／项目、主文件及源码内容复用不可变快照；修复每次提问都保存同一份正文的问题。下一次上传时清理超过 24 小时未活动的未完成上传。已发布历史版本保留，不同修订仍可能增加磁盘占用。
- 本机测试 268 项通过；实际运行时的合成传输测试验证固定应用指令完整进入 developer 消息，正文仍为外部材料。三种上下文／保存模式是新增设计，尚未加入当前设置；当前版本不在退出项目时自动删除已发布快照。

## 0.12.0 — 2026-11-01

- 修复 Codex 运行时将单条附加上下文硬截为 4,000 UTF-8 字节的问题：引用数据按独立 JSON 分片，每片不超过 3,600 字节，附完整性摘要与序号。
- 项目模式改为同步完整文本快照，再由本机只读 `overleaf_project` MCP 提供文件目录、全文搜索和按行读取。取消旧的 64 文件、单文件 80,000 字符摘录策略；新的完整性边界为 2,000 个文本源文件、单文件 2 MiB、总计 16 MiB，超限或上传不完整会明确失败，不以节选继续提问。
- 每次捕获重新导出项目，并覆盖当前编辑器的实时内容；排队与引导保存不可变的项目版本。浏览器队列只存快照引用，全文保存在本机专用私有目录。旧队列中只有节选的条目需取回编辑后重新捕获。
- API 来源使用相同的只读检索工具循环；服务商不支持工具调用时明确报错，不悄悄删掉上下文。
- 保留 0.11.4 的引用位置跳转修复。升级需要同时更新扩展和本机连接；安装器注册唯一的本地只读 MCP，已开启的 Codex 桌面可能需要重启一次载入新连接。


## 0.11.4 — 2026-11-01

- 修复实页验收发现的缓存标签定位超时：目标文件已经打开时，Overleaf 恢复缓存编辑器，不一定触发正文变化／新建通知。现在在切换前记录编辑器与正文对象，确认已切到目标内容后定位；不再等待必然缺失的加载通知。
- 保留旧正文保护：只有标签名称变了、旧编辑器内容尚未替换时继续等待，不会把相同文字误认成目标文件。
- 仅更新浏览器扩展，本机 Codex 连接仍为 0.11.2，无新增权限。
- 验证：735 项前端测试、TypeScript、构建通过；Chrome 中以两个真实缓存编辑器做四次往返，Code／Visual 均定位成功，正文修改次数为零，草稿保留。

## 0.11.3 — 2026-11-01

- 文稿引用和 Codex 回答引用新增“回到引用位置”按钮；待发送卡片及历史消息均可使用，沿用现有小图标和悬浮提示。
- 文稿引用通过 Overleaf 原生文件树／标签页打开原文件，在 Code 或 Visual 中选中并定位原文。文字位置变化时重新匹配原文；原文已删除或位置有歧义时提示，不按旧行号猜测。
- 回答引用优先按消息标识定位，必要时分批读取当前对话的较早历史；定位后短暂高亮，保留草稿和引用，不恢复流式强制跟随。
- 仅更新浏览器扩展；本机 Codex 连接程序沿用 0.11.2，无新增权限。
- 验证：729 项前端测试、TypeScript 与构建通过；Chrome 人工页面验证 Code／Visual、跨文件、较早回答及草稿双引用定位。重新加载后的实页确认同文件 Code／Visual、未打开文件及回答定位正常，发现已打开缓存标签的跨文件超时；由 0.11.4 修复。

## 0.11.2 — 2026-11-01

- 修正独立 Codex / Desktop 问答及引导请求的 `additionalContext.name`：使用符合运行时约束的小写机器名称，保留原有选区、文件和回答引用。已用本机实际 Codex 运行时复现旧参数拒绝，并验证新参数完整通过；测试模型为本地模拟服务。
- 明确未被接口接受的请求不再留下乐观显示的假用户消息；独立连接只在 `turn/start` 确认后写入用户历史，失败时保留草稿。已接受或传输结果未知的消息不会被猜测删除、自动重发；不追溯改写旧日志。
- “处理期间的新消息”改为设置中的选项：排队（默认）或直接引导，输入区统一使用发送按钮与 Enter。排队条目提供“立即引导”，使用加入队列时保存的上下文；不支持引导的连接自动排队。
- 补齐 Visual 公式晚挂载、重新挂载和原生组件更新时的自定义宏覆盖恢复；持续在相邻正文输入时保留源码未变化的公式，避免原生未识别宏短暂露出。
- 同时更新浏览器扩展和本机连接程序，无新增权限。

## 0.11.1 — 2026-10-31

- 将扩展更新后的刷新入口改为原生侧栏尺寸的细线图标、小提示点和轻量浮窗，沿用 Overleaf 字体与颜色，保留键盘焦点和 Escape 关闭提示。
- Code / Visual 中主动取消选区或点击编辑器与 Codex 外部时清除待发送的文稿引用；进入提问框仍保留引用，清除后不会被旧选区重新附加。
- 为 Visual 正文中未进入编辑状态的自定义宏公式补充项目宏渲染；保留原生公式容器、点击编辑和未知公式回退，不修改 LaTeX 正文。
- 本次仅更新浏览器扩展；本机 Codex 连接程序沿用 0.11.0，无新增权限。

## 0.11.0 — 2026-10-31

- 文本选区覆盖 MathJax 公式时，公式与文字使用一致的选中色；保留原生选区、LaTeX 复制和回答引用，支持反向选区及流式渲染后新增的公式。
- 新增“显示公式复制提示”，默认关闭；启用后，单击复制公式会显示短暂的小提示，不抢焦点、不新增逐公式按钮。设置继续使用 Overleaf 原生字体和控件。
- 回复期间支持“引导 / Steer”和“排队 / Queue”，停止使用独立按钮。排队时固定当前问题、引用、选区和文件上下文，按顺序发送；支持移除或取回编辑。停止、失败及刷新后暂停，不自动重发结果未知的问题；API 模式使用排队，Codex 使用本机支持的引导能力。
- 待发队列按账号与项目保存在 Chrome 本地存储，最多八条、总计 1 MiB；跨窗口写入先核对持久版本，只有成功保存“发送中”状态后才提交，避免旧窗口重复发送。模型来源和对话切换前须先处理当前队列。
- 修正 Desktop 寻找会话归属最多需 10 秒、旧连接却只等待 5.5 秒的问题。检查连接重新读取当前登录；归属变化时只在尚未提交问题前尝试同会话恢复，保留历史、不抢占写入锁。真实旧会话经官方导航重新打开后，已验证归属立即可达、模型可读取，未发送测试问题。
- 引导消息保留独立的稳定记录，不覆盖原问题。独立 Codex 校验目标轮次；Desktop 沿用其原生“引导当前回复”的行为，并确认实际接收轮次。
- 新的 Codex 问答将可见问题与文稿上下文分开传递，完整上下文仍以原生的非可信资料字段提供给模型。Overleaf 历史显示识别既有的 Desktop 引用包装，把问题和引用分开展示；长问题默认收起为约六行，可随时展开。历史原始日志不重写。
- 验证：646 项前端测试、192 项本机测试、TypeScript、构建、人工页面脚本编译及 diff 检查通过；已安装并核对本机连接程序。
- 新的界面和模型调用尚未做真实浏览器／推理验收：浏览器权限仍关闭，且电脑控制工具禁止操作 ChatGPT 自身。自动化验证结果见 dev/README.md 的本版验收记录。

## 0.10.0 — 2026-10-31

- Codex Assistant 新增“模型来源”，默认仍为 Codex；可保存多组 DeepSeek 或其他兼容 OpenAI Chat Completions 的 API 连接，并按 Overleaf 项目选择。
- 连接名称、API 地址、模型 ID 和密钥在扩展自己的配置页填写；密钥只保存在本机连接程序的私有文件中，不进入 Overleaf 页面、浏览器同步或聊天记录。已有连接地址固定，换地址需新建连接；没有新增 Chrome 权限。
- API 问答复用原有选区、附近文本、回答引用及有界项目上下文；支持流式回答、停止、新建／切换历史和 LaTeX 复制。历史按连接、Overleaf 账号与项目分别保存在本机，不同步进 Codex 桌面；切换来源保留各自历史、输入草稿及文稿选区，移除上一来源的回答引用。
- API 使用直接 HTTPS（或本机 HTTP）连接，不跟随重定向；检查连接只读取模型列表，不发送问题或文稿。请求失败不自动重发、不自动切回 Codex。停止会关闭本机请求，但服务商可能已经处理或计费。
- 本机连接程序新增 `api_provider.py`，需更新安装；API 模式无需运行 Codex 桌面。只支持兼容 Chat Completions 的服务，不泛指所有厂商的原生协议。
- 验证：618 项前端测试、161 项本机测试、TypeScript 和构建通过；包含真实回环 HTTP 的流式 UTF-8／取消测试、来源切换及历史隔离、选区上下文续聊和密钥边界检查。尚未提供真实服务商密钥，未进行真实 API 推理；浏览器工具报告 Work 关闭本地浏览器使用，因此本版新增界面的视觉验收仍待完成。

## 0.9.4 — 2026-10-31

- 桌面持有会话时改为通过其本机 owner/follower 通道直接提交，沿用原聊天和上下文；无需等待空闲锁释放，也不重启桌面、抢锁或复制对话。
- 接收版本化桌面消息快照与增量更新，保持流式回答；停止操作携带已确认的 turn ID，只停止当前由 Overleaf 提交的回复。独立读取端暂时报告的“已中断”不再提前结束回答；快速停止由桌面新快照确认，超限回答会停止已确认的本轮。
- 校验同用户私有 socket、peer UID、能力、owner、线程和协议版本；发送超时或结果未知时不自动重发。浏览器关闭不会停止桌面仍在进行的回答。
- 桌面路径显式传入只读、禁网络、无需批准、空环境与禁用插件列表，并使用问答约束；这是共享桌面运行方式，不宣称与旧独立进程完全相同的工具隔离。仅该会话的设置生效。
- 本机连接程序新增两个依赖免费的 Desktop 适配模块，需重新安装；Chrome 权限与原有 Preview、选区和引用 UI 不变。
- 验证：600 项前端测试、126 项本机测试、TypeScript 和构建通过。独立真实会话验证桌面持有时发送、流式回复、桌面续聊后再从 Overleaf 追问，以及当前选区优先于旧快照并读取另一项目文件。本机连接已安装并在现有网页重连，保留草稿、引用和六条历史；未向真实文稿会话发送测试问题。

## 0.9.3 — 2026-10-31

- 在单条 Codex 回答中选中文字后，输入框上方显示“引用所选内容 / Quote selected text”；点击后附到下一条问题，可展开查看或移除。每次保留一段回答引用，再次引用会替换它，可与文稿选区同时使用；添加引用不会自动发送。
- 引用保留跨段文字、代码换行和公式 LaTeX；选区端点落在公式内时使用该公式完整源码。引用操作不改动系统剪贴板。
- 已发送的回答引用保存在浏览器显示缓存与本机会话历史中，刷新、分页和同步时恢复。协议保持版本 1，引用作为独立字段传送并明确标为旧回答资料；本机数据库兼容迁移，不丢弃旧历史。
- 没有新增权限或网站匹配范围。更新时需重新运行 `native/install_codex.py --install` 更新 Codex 连接程序，再重新加载扩展、刷新 Overleaf。

- 验证：TypeScript、600 项前端测试、63 项 Codex 后端测试及构建通过；真实 Overleaf 已验证回答选区、公式还原、引用展开与移除。发送与历史恢复通过人工后端及自动化测试验证，本轮未发送新的模型问题。

## 0.9.2 — 2026-10-31

- 在 LaTeX Visual 模式中编辑公式时沿用扩展的 MathJax / TeX 预览，补齐后台语法解析、公式组件展开和模式切换的更新。
- 在同一 CodeMirror 测量周期内同步公式与位置；重复几何更新不重启渲染或 TeX 输入等待，退出公式或关闭增强预览后隐藏弹窗。
- 保留原生 Visual 的静态公式展示、自动补全、Codex 选区和原稿编辑行为；没有新增扩展权限。
- TypeScript、572 项前端测试与构建通过；Chrome 人工页面验证首次 Visual、延迟解析、行内／独立公式、连续输入局部标红与模式往返，真实网站已验证直接以 Visual 加载、切换现有自定义命令公式、离开／返回和 Code／Visual 往返；未修改原稿。

## 0.9.1 — 2026-10-31

- 同一会话在 Codex 桌面续聊后的问题和回答自动显示到 Overleaf：可见面板每五秒读取，返回页面或打开面板时立即读取；以稳定消息 ID 更新，保留草稿、引用、旧消息与阅读位置。
- 发送前核对最新历史版本，每轮使用新建的本机服务恢复该会话，结束后释放自己的写入占用。桌面回复中、历史未知或写入锁仍由桌面持有时拒绝发送并保留问题，不自动重放或分叉。桌面端仍可能在空闲时持锁，因此本版不承诺任意时刻的双向发送交接。
- 移除逐公式 Copy TeX 浮层；设置增加默认关闭的“单击公式复制 LaTeX”，点击时仅短暂淡色反馈。整条回答和普通选区的源码复制保留。

- 验证：567 项前端测试、72 项本机测试、TypeScript 与构建通过；实页恢复历史与公式、原生字体、单击复制系统剪贴板通过。合成双客户端验证 writer 冲突和释放，不消耗模型 turn。

## 0.9.0 — 2026-10-31

- 增加项目对话历史入口。本机按 Overleaf 账号与网页项目保存并补齐已登记会话的完整问答，支持列表分页、切换／重读当前会话、加载更早消息和在 Codex 桌面打开；新建对话保留旧会话。加载旧消息保留已有渲染节点与阅读位置。
- 将这台 Mac 的已有扩展会话归入 Codex 应用中的 Overleaf 项目，并为后续会话配置工作目录；网页项目之间仍独立。安装程序支持 `--workspace` 指向已有 Codex 项目。
- 在 Codex Assistant 设置中增加左右面板位置及标题栏快捷切换，按项目保存；右侧融入布局，可与左侧文件树同时打开，拖拽方向随位置调整。
- 增加整条回答原始 Markdown／LaTeX 复制、单公式 Copy TeX，以及普通选区跨 SVG 公式时复制原 LaTeX；剪贴板回退保留原焦点、草稿与选区。
- 补采 Code 选区并支持 LaTeX Visual 的源码映射，优先可见主编辑器，在切入 Codex 前捕获选区。Visual 使用真实 TeX 及源码行号，不以可见文字伪造源码范围；PDF、独立 `.bib` 表单和不能映射的公式组件子选区不支持。
- 区分正常后台休眠、临时连接中断与真正的扩展上下文失效；只读请求可重连重试，提问和会话变更不自动重发。失效时提供点击刷新提示；页面 body／head 重建后恢复入口、样式、草稿和主题。
- 区分历史读取与模型生成的忙碌状态，历史操作不再显示 Thinking 或不可用的 Stop；当前历史项可重新读取，便于恢复初次加载失败。
- TypeScript、541 项前端测试、62 项本机测试与构建通过。真实 Overleaf 已验证 Code／Visual 选区与焦点转移后的引用、右侧布局及刷新持久、四条既有历史和 110/110 个公式、系统剪贴板的整条回答／单公式复制、14px Noto Sans 原生设置和八个模型。未发送新的模型请求、修改原稿或重置真实对话；恢复路径与跨窗口竞争另由自动化测试覆盖。详见 dev/README.md 的 0.9.0 验收记录。

## 0.8.2 — 2026-10-30

- 打开 Codex Assistant 设置时自动读取本机模型列表，保留各模型支持的推理强度；提供加载状态、失败重试，异步更新不覆盖未保存设置。成功结果在当前页面复用五分钟，正在回答时延后检查。
- 恢复 Overleaf 原生设置的字体与尺寸，去除让子导航和控件误继承父容器大字号的样式。保留 Extension 左侧 02 头像和紧凑说明文字。
- 侧栏入口和图标按钮增加可见的悬停／键盘焦点提示；思考状态放到回答的 Codex 标签旁。按用户要求使用本机官方应用包中的 Codex 图标，限此个人扩展使用。
- 发送的问题保留选区的文件、行号与可展开原文；引用随有界面板历史保存；超长回答保存明确标记的节选，保留问题与选区，旧记录按问答组保留，避免大回答导致历史被清空。
- 流式回答保留已有段落与公式节点；用户上移后按可见段落保持阅读位置，公式后续渲染也保留位置，可点击“回到最新回复”恢复跟随。
- 移除回答最多渲染 80 个公式的截断，改为分批渲染全部公式；保持代码块原样和单个公式的安全／资源限制。
- 增加 127 个公式、约 15 秒流式输出、模型加载失败重试和原生字号对照的人工测试场景。TypeScript、484 项单元测试（39 个文件）及构建通过；Chrome 本地人工页面已完成模型重试、字号、引用、提示、127/127 个公式、滚动位置及主题／语言检查。真实 Overleaf 0.8.2 已确认自动列出 8 个模型、原生字号、键盘焦点提示、选区卡和既有回答 87/87 个公式重渲染，原有两条历史保留；本轮实页没有新推理请求，长流式回复与发送后引用检查仍属人工页面验收。

## 0.8.1

- 修复深色主题下 Codex 侧栏标题及回答标题被 Overleaf 全局标题颜色覆盖的问题。
- 已在真实 Overleaf 页面验证两级设置、模型连接、选区引用及浏览器到 Codex 的公式回复。

## 0.8.0 — 2026-10-30

- Turn the native Settings → Extension entry into a disclosure with Preview and Codex Assistant children. Preserve the 02 avatar, existing preview controls, independent drafts and native tab restoration; follow the site's English/Chinese language and native row styling.
- Add a Codex Assistant rail entry immediately below Overleaf's AI assistant, with a resizable chat panel, source-selection attachment, streamed answers, mathematical rendering, stop and new-chat controls.
- Capture Code editor selections with file and line context. Reuse the read-only project snapshot for bounded project context, prioritizing live editor content and marking omitted or excerpted material. No Git integration is required.
- Add per-account/project assistant settings, bounded local display history and independent native Codex conversation bindings. This is read-only Q&A: responses are applied manually and the extension does not edit the manuscript.
- Add the separately installed `com.overleaf.personal_tools.codex` Native Messaging host using the local Codex login and app-server. Install with `native/install_codex.py --install`; the existing TeX host stays separate. Model/status checks do not submit an inference request.
- Extend synthetic tests and the local development fixture for settings, rail/panel behavior, selection, streaming and native protocol boundaries. The fixture is explicitly labeled artificial testing and returns fixed simulated answers; these checks do not establish live Overleaf or real Codex conversation acceptance.

## 0.6.0 — 2026-10-30

- Own the complete formula popup, anchored by the host editor's measured coordinates. Hide native previews while enabled; do not use native render results or require the native Equation preview setting.
- Render unknown or unsupported commands in red while retaining the rest of the formula. Keep strict rendering for audits and retain resource limits; unfinished structure uses escaped source text.
- Replace typing/loading/error banners with frame-scheduled MathJax drafts. TeX compiles after a typing pause and replaces the draft atomically; compiler details remain in settings.
- Preload the renderer, avoid resetting unchanged requests, separate document snapshots from index rebuilds, and retain the prior frame during edits at the same formula location.
- Separate geometry updates from rendering and reject stale geometry and asynchronous results. Add independent-popup, typing, request-lifecycle and synthetic performance checks.

## 0.5.0 — 2026-10-30

- Style extension completion source labels with Overleaf's interface font, small muted text and centered alignment; keep native suggestion rows untouched.
- Own preview content from the pending stage onward, show cached formulas immediately and use native fallback only after extension failure with a matching formula witness and a successful native SVG.
- Support LaTeX's math-mode `ensuremath` semantics, including nested project macros, argument grouping, relation spacing and script binding.
- Adapt the bounded `DeclareMathAlphabet` family `OML/cmm/b/it` to MathJax bold italic, independent of the custom command name; retain explicit unsupported diagnostics for other fonts. Fix matrix completion snippets to preserve row separators.
- Add bilingual preview-source switches and ordering in the native Extension panel. Keep command completion independent, deduplicate local style files, and retain per-project preferences.
- Replay enabled definitions for MathJax and apply source controls only to isolated TeX preview copies. Preserve the original event order for unchanged ordering, retain normal TeX declaration errors, and reject unsafe dynamic rewrites explicitly.
- Check standard font, bold, operator and package commands, source conflicts, settings persistence and source-order cache invalidation.
- Add reusable explicit-file MathJax and sandboxed TeX macro audit runners, with representative calls, source fingerprints and separate unsupported/font/setup classifications.

## 0.4.2 — 2026-10-29

- Support native absolute-positioned tooltip portals as well as fixed positioning. Verified fallback placement uses viewport coordinates and releases all overrides when native ownership resumes.
- Check ancestor containing blocks before applying fixed placement; do not guess through transforms or layout containment.

## 0.4.1 — 2026-10-29

- Replace repeated tooltip recovery measurements with a narrowly scoped CSS position override. Late native hidden-position writes no longer compete with the extension; selection, scroll, resize and teardown release the override.

## 0.4.0 — 2026-10-29

- Follow Overleaf’s selected interface language for English and Chinese settings, controls, help and extension-owned status/diagnostic messages. Keep formulas, file paths, project names and raw compiler logs unchanged.
- Centralize typed panel translations and language detection; preserve draft controls during in-page language changes without recompiling formulas.
- Support the verified Chinese site cn.overleaf.com alongside www.overleaf.com, retaining exact host and same-origin transport checks.
- Use an isolated mock cloud transport for the local UI fixture rather than weakening production origin checks.

## 0.3.1 — 2026-10-29

- Place the personal 02 avatar before the Extension label, matching native tab icon placement.
- Match native tab weight and supplementary link typography.
- Capture native main-document changes before asynchronous control updates can restore an older value.
- Recover below-formula placement if a later native measurement hides the managed popup again.

## 0.3.0 — 2026-10-29

- Match native Overleaf settings typography and controls; replace the broken icon ligature with an Extension label and the configured personal avatar.
- Follow the actual Overleaf main-document setting automatically; reserve manual selection for unresolved ambiguity and legacy overrides.
- Replace the long extra-file list with a collapsed searchable picker and removable selections.
- Keep the existing formula popup visible below a visible formula near the editor’s top edge when native above-only placement cannot fit; retain native positioning in other cases.
- Preserve a newer native main-document selection if older metadata arrives late.

## 0.2.2 — 2026-10-29

- Use Overleaf’s existing tooltip reposition event after asynchronous preview content, image loads and cached results; request native placement after content changes. Later live testing found that native above-only placement still hides formulas near the editor’s top edge; addressed separately in 0.3.0.

## 0.2.1 — 2026-10-29

- Fixed the pinned legacy socket client under strict-mode bundling; its private wrapper receives the isolated realm global without modifying the website socket object.
- Added build-level regression tests for the real vendor client.
- Verified live native TeX, MathJax custom-macro preview and command completion in a dedicated synthetic Overleaf project. Cloud preview acceptance continues using the already-created preview clone.

## 0.2.0 — 2026-10-29

- Added two-stage native settings: MathJax or TeX, then local or Overleaf compilation for TeX.
- Added single-formula TeX documents using the full identifiable preamble and configured extra files; bundled PDF.js displays single-page output.
- Added explicit creation of bound Overleaf preview clones, changed-text synchronization, per-compile entry overrides and build-specific PDF/log retrieval. Binary changes and stale deleted/renamed paths require a new clone; original contents/settings are not overwritten.
- Added an optional macOS Native Messaging host with Python standard-library transport, temporary text-only jobs, sandboxed installed TeX, cancellation and resource limits. No localhost service is used.
- Added stable extension identity and nativeMessaging permission; raised the browser baseline to Chrome 145 for bundled PDF.js runtime requirements.
- Added tests for TeX document construction, cloud/native transport boundaries, cancellation/failures and PDF lifecycle. Live Overleaf cloud end-to-end acceptance remains pending installation and disposable-project validation.
- Documented TeX Live clone differences, body-state/resource limits and the continuing catalog/parser boundary of command completion.

## 0.1.0 — 2026-10-29

- Project-based macro package discovery and configurable auto/manual/no-extra-file modes.
- Native settings integration, command completion with parameter navigation and undo.
- Native Code-mode formula popup enhancement with local, isolated MathJax rendering.
- Bounded project snapshots, live declaration updates, diagnostic support reporting, synthetic regression tests.
