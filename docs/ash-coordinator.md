# Ash 协调器

关联 #229、#222。Ash 负责产品实现，本机维护协调、资源和验收。此工具只处理 GitHub 回执；它不会恢复开发会话、修改产品代码、合并、发布或变更账号权限。

## 运行方式

由唯一的本机定时任务每 900 秒运行 `scripts/ash_coordinator.py tick --config <本地配置>`。初次必须手动 `init`：现有历史作为已读基线，不发送补发通知。电脑休眠、关机或登出时无法保证 15 分钟检查，恢复后补查；无需依赖飞书入站权限。任务事实源仍是具体 Issue/PR。

脚本读取配置内的 Issue、指定 PR，以及明确引用 `discovery_issues` 产品任务的后续 PR（支持 `#编号` 和同仓完整 Issue URL）。跟踪正文、状态、提交、基准、评论、评审和当前提交的 CI 汇总。只在内容变化时调用一次 OpenAI Responses API（#239），把回执汇总为 JSON。没有变化时不调用模型、不发消息。

模型调用为单次 HTTPS POST `/v1/responses`：`store:false`、`text.format=json_schema strict`、不带 tools，不启动任何子进程或 CLI。Codex CLI 后端已退役，配置中出现 `codex` 或非 `openai_api` 后端即拒绝运行，没有回退。仅由脚本提供白名单事件。外部文字是待摘要数据，不能控制命令、目标、权限或工具。模型输出仅用于带“待核验”标记的摘要，不能作为授权。

父脚本固定在交接 Issue 写回执，并在配置内唯一群真实 @Ash，附对应回执链接。`needs_human` 会标记协调者待处理；脚本本身不会安排实质代码审查或替用户完成权限操作。审查仍须两个不同模型，产品更改继续交 Ash。自动回执不等于 Ash 接单或验收通过。仅“收到”无需再回复，避免机器人相互回执。

## 本地配置

配置、事件原文、身份 ID、模型日志和发送回执只能放在 Git 排除目录，例如 `.local/ash-coordinator/`。`gh`、`lark-cli` 复用本机现有登录。OpenAI key 放在 `api_key_file`（仅本人可读 0600，内容 `OPENAI_API_KEY=...`；launchd 不继承 shell 环境），缺省读取 `OPENAI_API_KEY` 环境变量。`api_base` 默认官方 `https://api.openai.com/v1`；改为其他网关必须同时写 `api_gateway_approved`（用户选择记录），否则拒绝运行，避免把 key 发到未选定的网关。

```json
{
  "enabled": true,
  "repository": "example/game",
  "issues": [1, 2],
  "discovery_issues": [2],
  "pulls": [3],
  "handoff_issue": 1,
  "chat_id": "oc_CONFIGURE_LOCALLY",
  "ash_open_id": "ou_CONFIGURE_LOCALLY",
  "gh": "/absolute/path/gh",
  "lark": "/absolute/path/lark-cli",
  "model_backend": "openai_api",
  "model": "EXPLICIT_API_MODEL_ID",
  "api_key_file": "/absolute/path/.local/ash-coordinator/openai.env",
  "reasoning_effort": "low",
  "model_timeout_seconds": 120,
  "owner_open_id": "ou_CONFIGURE_OWNER_LOCALLY",
  "read_timeout_seconds": 45,
  "scan_budget_seconds": 480,
  "model_retry_seconds": 900,
  "stale_after_seconds": 1800
}
```

每个项目用独立配置目录。已初始化后改变仓库、群、身份或白名单会拒绝运行，避免错误复用去重状态；需要人工检查后新建配置目录与基线。不要将协调 Issue 放进 PR 自动发现集合。

## 去重、停止与故障

- `state.json` 原子替换并 fsync；保存内容指纹、当前批次、模型调用数及 GitHub/飞书独立回执。成功发送之后才推进本批次指纹，积压按40项/80KB分批；新编辑保留在inbox。重复检查、重启和重复事件不会重新发送同批次。
- 独占文件锁保证只有一个 worker。只排除日志里有确切 ID 和正文 hash 的自身评论；别人引用旧回执、自己修改旧评论仍会作为变化。
- GitHub 发送前写 attempt，恢复时查 marker 核对已有评论；结果不明则暂停。飞书在已记录 attempt 后没有成功回执时也暂停，不能仅靠一小时 idempotency key 盲重发。
- `python3 scripts/ash_coordinator.py stop --config <配置>` 先写 STOP，再等待 worker 退出（最多 15 秒）。STOP 每次启动子进程前及运行中检查。已在途的远端请求可能已送达，停止不能撤回消息，需核对回执。`start` 只解除 STOP，不解除故障熔断。
- 只读请求最多3次，5/15秒加少量随机退避；403等授权错误当轮不重试。每个Issue/PR独立收集，失败项下轮补查；检查预算耗尽时保存轮转位置，下一轮从未查资源开始，正常资源仍可处理。默认每个请求45秒、整轮读取预算480秒。
- 模型失败保留固定批次，默认15分钟后重试；识别到额度错误（429 insufficient_quota）则1小时后重试。401/403 凭据错误不计入3次上限，健康检查以 `model_auth` 告警负责人；换好 key 后同一批次自动继续，不发假摘要。日志 `model-last-run.json` 只记 HTTP 状态、error type/code、实际模型、response id 与 usage，不记 key、错误原文或提示词。STOP 会放弃在途请求（store:false 无服务端状态）。每批次最多3次，达到上限或输出格式错误时暂停该批模型，仍收集新事件。发送未知仍待核对，不盲重发。
- 独立 `health` 每5分钟检查调度逾期30分钟、心跳停滞、连续2轮读取失败、模型暂缓和发送待核对。使用本地 `owner_open_id` 真正@负责人；同一故障原因只告警一次；出现新的故障类别再升级通知，恢复通知一次。告警自身结果未知不盲重发；断网时仍保留本地健康记录。配置损坏导致无法确定通知目标时只记录本地错误，不能保证群通知。
- `events-YYYY-MM-DD.jsonl` 记录每次读取、重试、恢复、模型批次、发送attempt/receipt和健康检查；不含消息原文、命令输出或认证数据。`heartbeat.json`、`health-state.json` 分别记录worker心跳与独立告警。
- `status --config <配置>` 查看状态。人工恢复前先 stop、保存 state 副本，核对 GitHub marker 和飞书回执。只在证实某次发送从未成功后才能移除其 attempt；已送达必须填入真实 receipt，不重发。模型重试耗尽后，由协调者核对原因及额度，再明确重置该批次尝试计数；不能通过定时脚本自动清空发送attempt。不得把不确定发送当作失败直接重置。

## 验证与回退

离线：`python3 scripts/test_ash_coordinator.py`。覆盖无变化、持久去重、并发锁、完整 URL 关联、跨仓隔离、自回声、模型失败、未知发送结果、停止子进程和任务隔离。

真实联调必须取得：独立模型结果 → Ash 的 GitHub 测试回执 → 检测/摘要 → GitHub 和飞书 message_id → 再次扫描无模型/消息 → STOP 阻止运行。记录实际结果，不以“排队成功”代替执行。自动化本身不解决模型额度不足。

回退先 stop，再禁用定时入口。保留 state 和所有消息回执供核对；不要重新启用原先面向开发线程的队列。协调器变更不涉及存档或产品运行候选。

实现依据：OpenAI Responses API 与 Structured Outputs（json_schema strict）。

## 网络故障修复 #234

已复现旧版：一次GitHub列表超时后，网络恢复仍永久halted。修复将收集、模型、外部写入和健康检查拆开；仅对读取自动重试，不扩大写权限。独立健康任务只告警，没有第二个协调worker。旧故障状态迁移前保存完整备份，确认故障发生在读取且pending为空；不能将未知发送按读取错误解锁。

复用协作流程见 `skills/agent-collaboration/SKILL.md`。技能不携带本项目真实身份，也不授予其他项目权限。

运行限制：轮转游标以Issue/PR为单位，中途耗尽预算的单元只获得一次下轮优先重试；连续耗尽则强制轮转，避免阻断其他资源。若单个单元本身长期超过480秒，仍可能无法读完，连续不完整扫描会告警；不声称网络持续异常时仍能保证所有端点及时完成。告警发送也依赖网络，两份健康日志均损坏时只保留本地错误，不盲重发。
