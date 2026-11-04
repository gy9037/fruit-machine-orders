# Ash 协调器

关联 #229、#222。Ash 负责产品实现，本机维护协调、资源和验收。此工具只处理 GitHub 回执；它不会恢复开发会话、修改产品代码、合并、发布或变更账号权限。

## 运行方式

由唯一的本机定时任务每 900 秒运行 `scripts/ash_coordinator.py tick --config <本地配置>`。初次必须手动 `init`：现有历史作为已读基线，不发送补发通知。电脑休眠、关机或登出时无法保证 15 分钟检查，恢复后补查；无需依赖飞书入站权限。任务事实源仍是具体 Issue/PR。

脚本读取配置内的 Issue、指定 PR，以及明确引用 `discovery_issues` 产品任务的后续 PR（支持 `#编号` 和同仓完整 Issue URL）。跟踪正文、状态、提交、基准、评论、评审和当前提交的 CI 汇总。只在内容变化时调用一次独立 `codex exec`，把回执汇总为 JSON。没有变化时不调用模型、不发消息。

模型工作目录为空，使用 read-only sandbox、独立 ephemeral 会话；不加载用户配置，并关闭 shell、MCP 配置、Apps、插件、hooks、浏览器、computer use 和多 Agent。沿用本机已选模型，仅由脚本提供白名单事件。外部文字是待摘要数据，不能控制命令、目标、权限或工具。模型输出仅用于带“待核验”标记的摘要，不能作为授权。

父脚本固定在交接 Issue 写回执，并在配置内唯一群真实 @Ash，附对应回执链接。`needs_human` 会标记协调者待处理；脚本本身不会安排实质代码审查或替用户完成权限操作。审查仍须两个不同模型，产品更改继续交 Ash。自动回执不等于 Ash 接单或验收通过。仅“收到”无需再回复，避免机器人相互回执。

## 本地配置

配置、事件原文、身份 ID、模型日志和发送回执只能放在 Git 排除目录，例如 `.local/ash-coordinator/`。不保存令牌：`gh`、`lark-cli`、`codex` 复用本机现有登录。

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
  "codex": "/absolute/path/codex",
  "model": "CURRENT_CONFIGURED_MODEL",
  "model_timeout_seconds": 240
}
```

每个项目用独立配置目录。已初始化后改变仓库、群、身份或白名单会拒绝运行，避免错误复用去重状态；需要人工检查后新建配置目录与基线。不要将协调 Issue 放进 PR 自动发现集合。

## 去重、停止与故障

- `state.json` 原子替换并 fsync；保存内容指纹、当前批次、模型调用数及 GitHub/飞书独立回执。成功发送之后才推进基线。重复检查、重启和重复事件不会重新发送同批次。
- 独占文件锁保证只有一个 worker。只排除日志里有确切 ID 和正文 hash 的自身评论；别人引用旧回执、自己修改旧评论仍会作为变化。
- GitHub 发送前写 attempt，恢复时查 marker 核对已有评论；结果不明则暂停。飞书在已记录 attempt 后没有成功回执时也暂停，不能仅靠一小时 idempotency key 盲重发。
- `python3 scripts/ash_coordinator.py stop --config <配置>` 先写 STOP，再等待 worker 退出（最多 15 秒）。STOP 每次启动子进程前及运行中检查。已在途的远端请求可能已送达，停止不能撤回消息，需核对回执。`start` 只解除 STOP，不解除故障熔断。
- 模型超时、额度不足、无效 JSON、超过 40 项/80KB 的积压、API 失败都会保存待处理状态并熔断。不自动重试模型。尽力发送一次固定故障提示；提示失败仍保留本地日志。后续定时 tick 不调用模型或发送。启动期配置格式、scope 或 state 文件错误会直接退出，不触发群告警，需查看定时任务 stderr 日志。
- `status --config <配置>` 查看状态。人工恢复前先 stop、保存 state 副本，核对 GitHub marker 和飞书回执。只在证实某次发送从未成功后才能移除其 attempt；已送达必须填入真实 receipt，不重发。模型失败可将 pending.model 改回 waiting，清除 halted/旧 halt_alert_* 后 start。不得把不确定发送当作失败直接重置。

## 验证与回退

离线：`python3 scripts/test_ash_coordinator.py`。覆盖无变化、持久去重、并发锁、完整 URL 关联、跨仓隔离、自回声、模型失败、未知发送结果、停止子进程和任务隔离。

真实联调必须取得：独立模型结果 → Ash 的 GitHub 测试回执 → 检测/摘要 → GitHub 和飞书 message_id → 再次扫描无模型/消息 → STOP 阻止运行。记录实际结果，不以“排队成功”代替执行。自动化本身不解决模型额度不足。

回退先 stop，再禁用定时入口。保留 state 和所有消息回执供核对；不要重新启用原先面向开发线程的队列。协调器变更不涉及存档或产品运行候选。

实现依据：[Codex 非交互模式](https://learn.chatgpt.com/docs/non-interactive-mode)、[配置参考](https://learn.chatgpt.com/docs/config-file/config-reference)。
