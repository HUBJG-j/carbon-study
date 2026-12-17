# CML 学习接口 v1

训练台提供同名 MCP 和 HTTP 工具。外部连接不共享桌面助手的账户或系统权限。

## 连接

1. 在本机「设置 → 授权外部助手」选择课程、当前路线、只读或写入范围及有效期。保存一次性显示的授权值和课程编号。该值不得放入提示词、代码仓库或同步资料。
2. 本机 MCP 客户端通过 stdio 启动 `node server/mcp.ts`，工作目录设为本项目根目录。通过客户端私有环境注入 `CML_TOKEN`，可选 `CML_URL` 指向本机回环地址，默认端口 4178。不要把令牌放在启动参数中。
3. HTTP 为 `POST /api/v1/<工具名>`，JSON 请求体，使用 `Authorization: Bearer <专用授权值>`。写入操作还需 `Idempotency-Key`，建议每次新的意图使用 UUID，重试同一意图必须沿用编号。MCP 通过 `requestId` 传递此值。
4. 每个请求必须传 `course`，可选 `branch`。授权绑定一门课的当前路线。切换后旧授权不能访问新路线，切回可恢复，或直接撤销。确认主机离线、响应丢失时先查记录，不盲目重发。401 需重新授权；403 检查课程、路线或权限；409 表示状态或幂等冲突。

| 工具 | 除课程、路线以外的参数 | 行为 |
|---|---|---|
| get_learning_context | task?, query?, taskOffset? | 返回当前任务、全课进度、近期学习记录、按层挑选的记忆以及可访问的资料版本；每批 100 项，读取 nextTaskOffset 可继续 |
| get_learning_flow | checkpoint?, session?, thread?, node?, query?, offset?, limit? | 读取可见课程流程。可指定当前路线的祖先存档，按场次、线程、节点或文字检索；默认 30 条，最多 100，nextOffset 为空表示到尾 |
| resume_learning | checkpoint?, task? | 获取当前或本路线祖先节点的上下文，不切换真实进度 |
| search_memory | task?, query?, layer?, before?, includeSuperseded? | 返回最多 60 条记忆；默认排除已纠正记录 |
| search_materials | query, limit? | 关键词及本机语义检索，返回 version、ord、loc、start、end 和正文 |
| read_material | version, section?, page?, start?, end?, from?, limit? | 按章节标题、工作表、页、幻灯片或时间区间读取片段；时间单位秒，from 为 1 起始序号 |
| append_memory | layer, text, task?, source? | 新增待核对的教学记录；source 是来源编号数组，片段引用须能在本路线核实 |
| create_checkpoint | label | 创建本路线的命名节点 |
| add_material | name, text 或 base64, task?, id?, previous? | 保存新资料；传 id 时必须同时传前一版本号，保留旧版；大文件用平台上传 |
| update_progress | task, credit, minutes, mastery?, detail? | 计划完成量与实际分钟分别记录，等待本人确认 |
| update_plan | slots | 完整的本课程排程草案，确认时同时核对其他课程的时间预算 |

记忆层为「原始、过程、知识、能力、偏好、课程、接力」。任务编号来自上下文的 tasks；资料引用可用 `part:<version>:<ord>`。每个 slots 元素包含 `course`、`task`、`day`（YYYY-MM-DD）、`minutes`、`locked`。待确认响应不是已完成；用户拒绝后不要自动重试。

建议流程：先读上下文，按学生问题检索资料，再取原文核对出处；教学结束后另行追加接力记忆，明确下一步和待解决问题。请勿把助手推断写成学生已确认的事实。接口没有删除原件、切换账号、读取任意电脑文件或执行命令的功能。

上下文的 priorityMemory 和 recalledMemory 分别列出本次带入的置顶和关联记录编号，milestones 提供当前路线的书签；recordCount / shown 区分全量与本次实际挑选的数量。较长记录可能只返回关键窗口，全文从 search_memory 核实。更正后的教学记忆优先于被纠正的原话。归档课程与非活动路线暂停外部访问，恢复后仍受原有效期约束。

## 桌面助手

主讲模式单独维护每个场次和追问线程。普通上下文中的 classroom 标明最近场次、目标、下一步和待答题号，不主动混入追问全文。经授权的客户端可显式调用 `get_learning_flow` 读取完整可见记录；只要主线可传 `thread: "main"`。节点 ID、边、题号、得分、依据和图片指纹的含义见 [课堂开发说明](CLASSROOM.md)。流程工具不返回草稿正文、图片文件、模型密钥或主机控制能力。

本机通过 Agent Mesh 的 ask_codex、ask_dsh、ask_antigravity 和 mesh_job 获取原生任务回执。同一助手优先沿用 sessionId、taskId 或 conversationId；跨端从 CML 档案重建，保留 jobId 和上级任务号。历史分支不给新路线复用未来会话。刷新网页不会重发问题。返回结果不明时保留待核对状态，只有主动确认新问题才可能产生新请求。

服务端把待发送内容生成指纹并在确认时重算，资料或进度变化时要求重新预览。原生会话中此前已发送的内容不会被训练台回收；若不希望沿用旧聊天，选择「新开会话」。平台不会自动登录、改额度、切助手或更换模型。
