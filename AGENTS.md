# 项目执行规则

Standard Version: v1.0
规范源：https://github.com/gy9037/project-collaboration-standards
锁定快照：[STANDARD.md](.standards/v1.0/STANDARD.md)
Overrides：
- 2026-10-19 用户常设授权：T5—T7 低风险实现 PR 在满足 [DR-003](docs/decisions/DR-003-T5-T7实现PR合并授权.md) 条件时，协调者审查后可 Squash Merge；规则、费用、发布等例外仍须用户确认。
- 2026-10-19 代码审查分派：协调者不通读完整 diff，改为安排至少两个不同模型的独立审查 Agent 并行审查并对比结论，见 [DR-004](docs/decisions/DR-004-代码审查分派与多模型比对.md)。

## 开始与恢复

1. 读取 PROJECT.md、此文件、当前 Issue／PR，核对分支、提交与工作区状态。首次接手读取锁定规范。
2. 首次从 Idea Lab 接手，再读 docs/handoff.md、docs/requirements.md 和 docs/first-stage.md；核对本地 .local/SESSION.md（存在时）。用户已确认 Ready 与项目创建，沿用已定范围。
3. 规则或来源有冲突时，对照用户纠正和证据修正分类事实源；无法确定的关键取舍交用户判断。

## 执行与验证

需要追踪的工作建立 Issue，按一个 Issue 一个短期分支执行，验证后 commit、push 任务分支并创建 PR。main 仅接收用户批准的 PR，默认 Squash Merge。

验证采用当前 Issue 的验收标准。先明确可核对的结算、状态和试玩预期，再验证对应行为；文档检查不能替代游戏功能、平衡或趣味验证。关键区域或验证不足时，按规范第 18—19 节安排独立审查。

提交前检查 diff、来源、敏感信息和无关文件，及时保存已验证恢复点。当前 PR 合并前提供结果、未验证项、风险和回退说明；用户明确批准当前版本后再合并。

## 项目约束

已确认规则以 docs/requirements.md 为入口；遇到奖励换算、原机概率、特殊奖或组件影响问题时读取 docs/research/fruit-machine.md。未核实原厂参数保持未知，项目自设参数必须注明来源和决定，不能称为原厂还原。

R2—R4 和其他未定项见 docs/first-stage.md，逐项在任务中收敛。已确认的订单计时、搜箱、进度保留和首版扩展边界继续适用。

原始讨论、照片、真实参数和凭据只保存在本地 Git 排除目录 .local/、private/ 或本地环境文件；公共文档、测试和分享包使用公开规则或虚构案例。整理后的需求与一手来源可以版本管理。

来自 Idea Lab 的创建移交会话以交付骨架、来源和接手说明为完成点；游戏实现、开发验收和实现 PR 的推进由新项目会话负责。

## 权限与交接

可直接维护 Issue、分支和文档，修改与验证已授权任务，commit、push 任务分支和创建 PR。合并 main、生产部署、重要删除、账号／权限／密钥变更、重大依赖升级、费用和对外正式发布或发送，按锁定规范与用户已有授权处理。

切换执行者或暂停时在当前 Issue 留下进度、完成与未完成、风险、下一步和 commit／PR。重要决定按规范第 24 节记录；任务状态以 Issue／PR 为准，项目阶段以 PROJECT.md 为准。
