# 水果机订单经营与开箱升级：当前状态

项目类型：code
项目目标：保留经典跑灯水果机玩法，以水果回收、限时订单、随机搜箱和组件改装增加经营选择。
当前阶段：R1—R5 已合并（main `83449a3`）；v0.6 客户来访与转化进行中（#57）；R6—R7 待推进；T7 暂停；Workspace V1 迁移暂停；设计总览页 WIP
最近更新时间：2026-10-21
来源 Idea：IDEA-0007，来源仓库 https://github.com/gy9037/idea-lab

## 第一阶段目标与验收方向

交付一台基础机型、少量订单／箱子／组件、进度保存，打通下注 → 水果入库 → 回收或履约 → 买箱搜物 → 安装组件 → 继续经营。产出试玩结论与问题记录。

验收步骤、试玩参与者、时长、预算和继续／调整标准已在 #2 收敛（见 05-acceptance-playtest.md 与 DR-002），不把长期留存写成已有成果。

## 当前重点

1. [资料移交 #1](https://github.com/gy9037/fruit-machine-orders/issues/1) 已完成：初始化文档 PR #3 经用户批准合并到 main。
2. [首阶段 #2](https://github.com/gy9037/fruit-machine-orders/issues/2)：T0—T6 已合并；用户 2026-10-20 明确 RPG 定位，T6 管理面板式视觉不通过，T7 暂停。视觉基线为 C 的写实光影 + v4 修理铺故事、非像素角色；下一步按 R1—R7 重做 UI/美术，故事与系统见 [docs/story/00-world.md](docs/story/00-world.md)。
3. RPG 视觉重做 R1—R7：[#35](https://github.com/gy9037/fruit-machine-orders/issues/35) 场景壳/主画面已合并（PR #42）；[#36](https://github.com/gy9037/fruit-machine-orders/issues/36) 开发版 UI v1 已合并（PR #43；视觉占位）；[#37](https://github.com/gy9037/fruit-machine-orders/issues/37) 订单/库存账本已合并（PR #44，临时资源）；[#38](https://github.com/gy9037/fruit-machine-orders/issues/38) 箱子/搜箱/改装已合并（PR #45，临时资源）；[#39](https://github.com/gy9037/fruit-machine-orders/issues/39) 角色/叙事/两阶段待按 v0.6 重写、[#40](https://github.com/gy9037/fruit-machine-orders/issues/40) 美术资源包、[#41](https://github.com/gy9037/fruit-machine-orders/issues/41) 真实浏览器视觉验收待推进；[#47](https://github.com/gy9037/fruit-machine-orders/issues/47) R5 已合并（PR #48，main `83449a3`）；[#55](https://github.com/gy9037/fruit-machine-orders/issues/55)/PR #56 主界面 A 灰盒交接 draft；[#57](https://github.com/gy9037/fruit-machine-orders/issues/57) v0.6 客户域进行中。故事/系统 v4 见 [docs/story/00-world.md](docs/story/00-world.md)，产品文档与可视化总览见 [docs/design/README.md](docs/design/README.md)。T7 继续暂停。
4. 规划总览：[docs/plan/00-overview.md](docs/plan/00-overview.md)；实现拆分：[docs/plan/08-implementation.md](docs/plan/08-implementation.md)；开发版 UI：[docs/plan/rpg/ui-v1.md](docs/plan/rpg/ui-v1.md)；美术交接：[docs/plan/rpg/art-handoff.md](docs/plan/rpg/art-handoff.md)、[docs/design/art-pipeline.md](docs/design/art-pipeline.md)。版本计划/美术清单见 PR #52（待确认）；当前 832 项测试通过（含 #60 A 灰盒接入）；无外部试玩或平衡证据。

## 当前边界

- 当前范围：[已确认需求](docs/requirements.md)；一个基础机型和少量内容构成首阶段。
- 呈现定位（2026-10-20 用户确认）：RPG 代入——玩家扮演修理铺老板，操作一台会产出真水果的旧机台；2015 年南方临江小城，非像素角色，两阶段（散客/社群 → 供应商），不设第三阶段。故事与系统见 [docs/story/00-world.md](docs/story/00-world.md)。
- 首阶段形态（用户 2026-10-19 确认，2026-10-20 故事更新）：浏览器桌面优先（约 1280×800）；2015 年小城修理铺题材；可试玩原型 + 3—5 名外部试玩，每人约 30—45 分钟。
- 后续扩展：水果保质期、腐坏及配套保鲜内容；不同数值机型的选择与切换。
- 未定：奖励数量与非水果图标映射、原规则缺项、R2—R4、经济参数、仓库容量及完整美术包装。规划文档必须区分已确认、项目决定、提案、项目设定与未知。
- 关键约束：抽奖遵循原玩法，仅把奖励改为对应水果；BAR 当前 25／50／100 倍。未核实概率不得冒充原厂规则。开奖不推进经营时间，订单独立计时。
- 已知风险：原资料未披露完整概率；经济循环可能只产生重复下注；订单赔偿和开箱成本可能挤压继续经营能力；组件改动与原玩法边界待衔接。
- 依赖验证计划：#4—#9 的规划产物经统筹一致性审查和用户关键取舍确认后，再拆实现 Issue；试玩前不宣称平衡或留存成立。

## Critical Areas

- 抽奖与奖励结算：对应项押分、倍率和水果换算影响整个经济系统；需可核对的结算案例。
- 资金、库存和存档：消费／发奖／交货必须一致，同一件物品不能重复使用；保存失败与恢复需验证。
- 订单计时及惩罚：离线和搜箱暂停边界、超时与交货冲突会改变玩家损失，需状态及边界验证。

## 入口与事实状态

- 美术分阶段推进：[#65](https://github.com/gy9037/fruit-machine-orders/issues/65)，[需求清单](docs/art-production/README.md) / [可筛选版本](docs/art-production/index.html)。已定主界面 A、初始机台 A、角色自然比例和适中材质；下一项 L01 为机台近景灰盒。该记录不代表最终资源或游戏内验收通过。

- 执行规则：[AGENTS.md](AGENTS.md)，锁定规范 v1.0。
- 需求与来源：[requirements.md](docs/requirements.md)、[fruit-machine.md](docs/research/fruit-machine.md)。
- 阶段与缺项：[first-stage.md](docs/first-stage.md)；规划入口：[docs/plan/_brief.md](docs/plan/_brief.md)。
- 接手：[handoff.md](docs/handoff.md)；接入清单：[ADOPTION.md](.standards/ADOPTION.md)。
- 正式交付物及版本：M1 可玩 UI 已进入 main（PR #3、#10、#19—#23、#29、#30、#48）；尚无正式版本、外部试玩或发布。
- 实际验证入口：`npm ci && npm run check`（R5 合并后：698 tests；含 #60 后：766 tests；2a：814 tests；2b：832 tests）；R1—R5 已合并；R5 双模型审查与修复见 PR #48 / `.local/reviews/`；真实浏览器 1280×800、多标签与外部试玩仍随 R7/T7；美术占位与最终视觉分开验收，见 DR-010。故事/系统/数值/叙事/美术文档不是功能验收。
- 重要 Decision Record：[DR-001 首阶段形态](docs/decisions/DR-001-M1首阶段形态.md)、[DR-002 规则包与经济基线](docs/decisions/DR-002-M1规则包与经济基线.md)、[DR-008 RPG 定位](docs/decisions/DR-008-RPG定位与视觉重做.md)、[DR-009 RPG 视觉基线](docs/decisions/DR-009-RPG视觉基线.md)、[DR-010 开发版 UI 与美术分离](docs/decisions/DR-010-开发版UI与美术分离.md)。
