# AI 主讲 · 课堂记录与可视化

## 一次请求如何存档

- 选择模式和查连接不调用模型。授权开课创建场次；请求先写主库、再发给助手。每一轮记录课程、路线、场次、线程、老师、实际传递的模型参数、引用片段、平台任务、原端回执和时间。主课、AI 辅助和任意层级的追问互不复用对方的原生会话。
- 服务端核对活动路线、当前老师、同线程最后一个节点和草稿版本。同一线程不能同时派两次，主讲和追问可以各有一轮。网络中断后优先查任务号。若原端不再提供结果，状态为「待核对」；新开会话是用户的下一次主动请求，不自动重发旧轮。
- 资料按课程检索；优先指定的原文位置，再结合关键词及已生成的向量，最多 10 个片段、每段最多 1700 字符。引用采用 M1、M2 等对应本轮的来源表。老师可通过 read 请求下一段。资料和历史是学习数据，不是额外的工具授权。
- 主讲可追加章节任务、选择学习任务、排未锁定计划、调整完成状态和写知识笔记。若任务、资料或排程在等待时变更，仍存原答，不套用过期调整。外部 REST/MCP 写入仍沿用原先审批规则。备份恢复、新学习路线都不继承课堂授权。
- 课堂不会自行启动无限循环。只有发起本轮的前台页面可以响应 advance，最多两次。等待作答、停止自动推进、离开页面、暂停或结束后不会自行继续派单。先前已发出的请求仍可归档。

## 教师如何排课

上下文给出主机本地日期、每一天的学习预算和剩余时间。老师可以同时调旧任务和新建练习。例如：

```json
{
  "answer":"第一节已按你的自述记为完成。今天回顾定义，明天独立验算。",
  "tasks":[
    {"key":"review","chapter":"复习","title":"回顾定义","minutes":15,"day":"today"},
    {"key":"check","chapter":"复习","title":"独立验算","minutes":20,"day":"tomorrow"}
  ],
  "taskUpdates":[{"task":"existing-task-id","status":"completed","reason":"学生明确报告已自学完第一节"}],
  "focus":"review"
}
```

- 训练日 day 可为 today、tomorrow、YYYY-MM-DD、auto 或 backlog。兼容旧模型写法 scheduledDay、date；due 才是截止日。相对日期按提问时发给模型的日历解释。过期回复不擅自顺延。未给日期时按预算、其他课程占用、实际用时和考试时间依次填入空闲日期。没有明确期限时，自动安排从今天起两周内的时段；显式日期可以更远。
- 用 `plan:[{"task":"review","day":"tomorrow","minutes":15}]` 按时段排课，多行可拆分到不同日期。只替换指名任务的非锁定时段。冲突保留旧安排，新任务没有可用时段则保留为待排程。可以直接在 taskUpdates 中给 day 和 reason 整项调期。
- taskUpdates 使用已有任务编号或同轮唯一 key；reason 必填。completed 为完成，in_progress 另给绝对完成量 done（计划分钟）或 percent，pending 清零，reopen 回到上次完成前。也可用 progress.credit 增加计划量，但不重复累计。老师不能在创建轮就给新任务记完成。正在计时、锁定安排、未答或未批改题目会限制调整。改动保留前后量和原因，不改真实用时或本人自评。结果见 adjust 节点的 training 字段。
- 老版没有日期的练习按创建节点与父节点的差异识别，不按标题猜测。只在读取视图中标注待排程，预览不会写记录。接受时再检查主机日期、版本、日历、计时和预算。

## 会话工作区 cml.workspace/1

每轮 workspace 给出当前课程、路线、场次、线程、轮次、任务、存档、可用来源和保存位置。refs 对应本课 [M1] 等，记录版本、指纹、页码或时间；sources 对应获准读取的 [S1] 等外部结果，含摘录、时间及适用的指纹或链接。老师只读源资料，平台负责写记录和新增产物。未开放文件时只在数据库归档。原生助手可见已授权的本机目录，兼容服务使用目录别名和逻辑路径。

1. 老师申请 `{"answer":"需要核对例题。","requests":[{"op":"read_file","root":"shared","path":"讲义.pdf","from":1}]}`。每批最多 4 项，每个问题最多 2 批。主课、追问与辅助都需核对具体访问项，不自动转发。待查阅期间不批改、不出题、不调进度，继续后沿用原提问和已提交的作答，未提交草稿不发送。
2. list_files、read_file 只在共享或勾选的本地目录中用相对路径读取；本地单文件上限 24 MiB，不接受链接、凭据和受保护路径。list_course、read_course 只读已选课程活动路线的当前资料。read_output 只读当前线程可见的历史产物。more 指出下一段的起点。
3. web_open 仅取公开标准 HTTPS 网页、纯文本和 PDF，web_search 将公开论文关键词发给 Crossref。平台检查目标地址和重定向，不转发浏览器身份或本地登录态。工具结果标了 error 就不能当作已核实的依据。
4. 可返回 `outputs:[{"name":"复习笔记.md","content":"……"}]`，最多 6 个，每个最多 60000 字符，限 md、txt、json、csv、tex，不带子路径。按轮次隔离，不覆盖已有文件。开课、切换服务、恢复路线或变更授权后，以本轮 permissions 为准；不应从旧对话推断仍有访问权。

```text
主库/workspaces/
  shared/                                      用户主动放入的只读学习材料
  课程ID/路线ID/场次ID或assist/线程ID或main/轮次ID/
    INDEX.json                                 存档、任务、来源及文件清单
    sources.json                               本课原文定位与外部摘录
    outputs/                                   本轮新增的学习文件
```

主库 database/carbon.sqlite 保存 jobs、lesson_events、memory 和 work_docs。镜像写入失败时仍可从课堂下载已存文件；电脑端核对路径时会校验或重建缺失副本，不覆盖手改版。加密备份核对附件与数据库中的内容指纹，清除授权与额外目录注册。共享目录和外部资料目录本身不是备份来源。跨课引用会在引用方留下摘录，删除原课程不改写其他课程、历史备份或原生助手会话。

## 流程图 cml.flow/1

使用现有课程授权访问 `POST /api/v1/get_learning_flow`，或调用同名 MCP 工具。身份、路线、有效期核验和其他工具相同。按祖先节点读取时传 checkpoint。分页期间建议固定首次返回的 head 为后续请求的 checkpoint。默认按时间从早到晚，offset 从 0 开始。

```json
{"course":"course-id","session":"lesson-id","thread":"main","offset":0,"limit":30}
```

- sessions 给出目标、任务、状态、时间、进展、结果和追问数量。nodes 是稳定编号的节点。主要字段为 id、mode、session、thread、kind、at、task、parent、text、teacher、refs、status。保留图片指纹，不向工具发送原图或未提交草稿。
- mode 为 self / assist / lead。主线线程为 main；旁支线程使用起始 branch 节点 ID。anchor 记录原节点、引用文字、可用的文本偏移、公式原始 TeX 或相对图片区域。图片以去元数据后的选区 PNG 存入主库，只有配对客户端且路线可见时可预览。文字模式会标明仅发送 OCR，可先人工核对。
- exercise 保存 no、kind、stage、choices、points、concepts 和题干，不采纳提前给出的答案键。answer 指向题目，带第几次提交；grade 指向具体作答，保留 score、max、correct、expected、cause 和文字反馈。未提交、重复或超分值的评分不采用。重做不覆盖第一次提交。
- edges 中 next 是线程顺序，fork 是锚点到旁支，attempt 是题目到作答，assess 是作答到批改，reply / evidence 是回复或依据，return 只记录确实被召回的追问结论，chronology 仅代表不同场次的时间先后。旧资料无法核实的关系不补造。
- 草稿独立保存版本，用户可查看最近 30 版，手工节点和课堂存档保存当时的草稿指针。事件链与草稿版本都由当前路线决定。当前路线的 JSON 导出包含流程图，Markdown 为阅读版；二者都不能替代整库备份。

## 模型响应

训练台随提示提供协议。以下为简化的合成样例。只返回一个 JSON 对象。正文可用 Markdown、表格、代码围栏、行内及多行公式。畸形结构退回纯文字或忽略无效项，不能把图表当真实得分。

```json
{
  "answer": "先看变化量，再试一道题。",
  "questions": [
    {"no":"1.1","kind":"fill","stage":"practice","text":"若每秒增加 2，3 秒增加多少？","points":5,"concepts":["变化率"]}
  ],
  "metrics": [
    {"label":"讲授覆盖率","percent":25,"category":"coverage","evidence":"已讲完四节中的第一节"}
  ],
  "next":"等待学生提交"
}
```

```json
{
  "answer":"你正确地区分了变化量与起始值。",
  "grades":[{"no":"1.1","score":5,"expected":"6","correct":true,"feedback":"每秒的增量乘以秒数。","cause":""}],
  "metrics":[{"label":"变化率计算","category":"ability","percent":80,"evidence":"第 1.1 题独立作答正确"}],
  "note":"变化量 = 变化率 × 时间。",
  "next":"换一个起始值进行验证"
}
```

旁支只接收讲解、演示和 conclusion（blocker、resolved、next），不执行课程调整。主课只常规召回结论。学生可以核对结论；原始旁支仍能从流程图显式读取。

所有老师可以返回 widgets 数组。每项有 title。bars / chart 用 rows（label、percent、change、color）；steps 和 callout 用 items，可选 icon 为 tip、check、book、alert。实验示例：

```json
{
  "type":"experiment",
  "title":"观察平方",
  "controls":[{"key":"x","label":"自变量","min":0,"max":8,"step":1,"value":3}],
  "html":"<p>{{x}} 的平方是 {{y}}</p><svg viewBox='0 0 90 90'><rect width='{{side}}' height='{{side}}' fill='#39765e'/></svg>",
  "css":"p { color: #39765e; font-weight: 600 }",
  "script":"const y = x*x; return { y, side: 10*x };"
}
```

脚本经 Acorn 解析后在独立 Worker 中解释受限语法，支持局部变量、常量、算术、简单比较、条件表达式、白名单 Math 函数和返回标量对象。不调用 eval，不提供宿主对象、属性遍历、循环或任意函数。限制脚本大小、节点、深度、数值和运行时间。HTML/SVG 先解析再按标签与属性白名单重组；视图使用禁脚本、无同源权限、禁止网络的 sandbox iframe。控件和评分相互独立。普通代码示例只显示文本。

## 复验与回退

- `node scripts/verify.mjs --full`：离线模型、合成课堂、MCP 往返、两种视口、图片裁剪和 OCR、弱网以及核心回归，不消耗教学额度。提供 CML_REFERENCE 可另行验证本机授权的结构化记录，测试只拦截本地展示数据，不写课程，不提交资料。
- `tests/lesson-live.ts` 与 `tests/training-live.ts` 仅在明确授权、指定测试运行名和已安装模型时使用真实助手。相同运行名优先查询原任务号。不要把这些测试接入自动构建。
- `tests/lesson-recovery.ts` 要求手动启用 CML_TRIAL_RESTORE，并在已配置的两个盘使用独立的合成库及恢复仓库。实际执行 Restic 的两次备份、内容检查和独立恢复，对照图、题目、媒体、草稿版本、授权清理和旧路线。
- 从旧版升级只新增课堂表和可选指针。加密快照保留旧回执作凭据，但隔离恢复后断开与原生会话的接续，避免把快照时间之后的答案带到过去。恢复旧界面不能靠覆盖数据库。先退出所有课堂并确认无教学和备份执行，保留当前源码及加密快照，停止服务，再用之前的已验证源码和匹配静态资源启动。旧版不识别新课堂，不要用它写入含新课堂的路线。需要撤回课程内容时从课程存档新建路线，不回退正式数据库。
