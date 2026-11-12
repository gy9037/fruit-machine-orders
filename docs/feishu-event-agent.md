# 飞书事件协调服务（#259）

用途：负责人或 Ash 在配置的项目群真实 @ 机器人后，事件直接触发持久化、Get、有限的 API 协调分析和群内 @ 回复。它是独立常驻协调者，不是桌面聊天的自动唤醒插件，也不启动第二个产品作者。

已验证有效 API 凭据及真实消息的接收、Get、模型调用、群内 @ 回复。首次联调发现模型把既定审查分工误作缺授权；已修正配置上下文的优先级及协调提示，并以真实 API 验证两条历史消息不再要求重复授权、未批准的发布仍需确认。持续运行状态以本机启动项、心跳和回执为准，不能以一次闭环代替长期稳定性。现有 GitHub 巡查服务的 STOP 保持原状。

## 职责与消耗

- 接收、保存、去重、身份校验、Get、空闲等待均不调用模型。
- 单纯的“收到/明白”不调用模型、不循环回复。其他有效消息按内容版本最多成功处理一次。
- 协调时传入当前消息、短项目说明及最多两个允许的 Issue 的有限正文/最新评论，不传完整聊天或整个仓库。读取不完整时不编造结果。
- API 输出只允许协调分析、请 Ash 核对、请负责人确认或不回复。固定程序决定群和真正 @ 的身份，模型不能执行命令、修改文件、合并、发布或授予权限。
- 新视觉和独立验收仍交既有负责人；不能把生成一段回复当作开发、美术或审查已经完成。
- 本机 `context` 是操作者核对并维护的既定分工，作为独立 system 消息；聊天及 Issue 仍是外部数据，不能自动写入或覆盖它。已分派的复核待执行不等于缺授权，不反复请用户指定审查者。本服务没有图像检查或唤醒桌面主会话的执行工具，待审消息只被保存及协调回复，实际复核仍需既定审查者执行。
- 输入字符数、输出 token、每日模型调用数、单条模型尝试数都有上限。实际 usage/model 记录在私有 SQLite；未拿到返回的调用保留 attempted，不能声称未计费。总量可能增加，不承诺固定金额或必然省 token。
- 源码不选择新模型。配置必须显式给出 API 模型和已有授权端点；非官方端点需符合原协调器的网关授权约束，不允许 Codex CLI 回退。

## 配置与启动

在 Git 排除的私有目录中建立配置。继承 `docs/ash-coordinator.md` 的必填字段，另需以下字段（示例均为虚构值）：

```json
{
  "bot_app_id": "cli_examplebot",
  "ash_app_id": "cli_exampleauthor",
  "max_calls_per_day": 30,
  "max_output_tokens": 1500,
  "context": "仅协调已授权项目。产品实现归 Ash；新视觉需负责人确认。"
}
```

每日调用数是调用保护上限，不是费用预算；模型/单价和实际输入输出决定费用。不要在确认账户、模型与凭据前启用服务。密钥只放本机 0600 文件或指定环境变量，不发到群、Issue 或聊天。已有 STOP 不会自动解除。

```sh
python3 scripts/feishu_event_agent.py serve --config /absolute/private/config.json
python3 scripts/feishu_event_agent.py status --config /absolute/private/config.json
python3 scripts/feishu_event_agent.py stop --config /absolute/private/config.json
```

启动前必须退出限时联调 listener，确认同一应用没有其他接收进程；不要抢占别的订阅。服务用进程组管理 Node 包装器及原生 CLI，监听器用 SIGTERM 清理且不 SIGKILL。`stop` 设置持久标记；检查 heartbeat 的 stopped 和 listener 退出状态，不能将停止请求当成已停止。重启前由操作者核对后移除自己的 STOP。配置绑定仓库、群、身份与 Issue 范围，修改这些值不能复用旧状态。

正式常驻启动项需在独立审查、有效凭据和真实联调后安装，保留唯一 worker 锁；此分支不自动安装 launchd，也不恢复旧巡查。

## 回执和故障

SQLite FULL/WAL 保存消息、调用和外部写入状态；消息先落盘再 Get。消息详情中的 sender/mentions 用于认证，不能使用事件中可与历史目标 open_id 不同的扁平 sender 字段推断机器人身份。只收指定群、负责人用户身份及指定 Ash 应用身份。自回声、其他发送者和没有真实 @ 的消息忽略。

事件目录独立写入，因此模型运行中仍可接收。读失败短重试后按 15 分钟退避恢复，通知去重；单条失败不阻断其他事件。新内容版本独立处理、同条消息不重复 Get。只订阅 receive_v1，编辑消息是否另发事件取决于平台；本实现不声称所有编辑都能主动捕获。

每日限额后保留到下一 UTC 日；模型瞬态错误最多两次，未知模型结果不自动重调。凭据错误、非法模型输出、达到单条尝试上限会保留待处理。任何外部写入先记 attempted；没有真实回执时不盲重发。

恢复必须先 stop 并确认退出，以下命令也要求取得独占锁：

```sh
# 查询并核对机器人已加的 Get；找不到就保留未知状态
python3 scripts/feishu_event_agent.py reconcile --config /absolute/private/config.json --effect-key get:om_message
# 核对已发送消息的群、发送者、真正 @ 和正文；不产生新消息
python3 scripts/feishu_event_agent.py reconcile --config /absolute/private/config.json --effect-key reply:JOB_HASH --receipt-id om_actual
# 只有操作者已查明从未送达，才可以明确解除这一个写入的未知状态
python3 scripts/feishu_event_agent.py reconcile --config /absolute/private/config.json --effect-key get:om_message --confirmed-not-sent
# 修复凭据等阻碍后恢复一条 held；不会清除未知写入或重置付费尝试计数
python3 scripts/feishu_event_agent.py resume --config /absolute/private/config.json --job-id JOB_HASH
```

`reconcile/resume` 只改私有恢复记录，不启动模型或发送新消息。未知写入和模型尝试耗尽不能仅靠重启绕过。原始消息和状态数据库不得提交公共仓库。

## 验收与回退

离线：`python3 scripts/test_feishu_event_agent.py`；兼容回归：`python3 scripts/test_ash_coordinator.py`。

部署前必须在无需本聊天提醒的情况下完成真实 @ → Get → API → 群内真正 @ 回复，核对 usage、消息 ID、重复输入、重启、网络恢复及 STOP。短时闭环通过后仍需观察持续运行；断网/休眠时不能保证实时送达，也不承诺平台会补发离线时所有消息。

回退：STOP，确认整个接收进程组退出，禁用本服务启动项；保留 SQLite 和回执。不恢复旧 CLI 后端，不清理原游戏文件或存档。
