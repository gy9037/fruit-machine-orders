# 水果机订单经营与开箱升级

基于经典跑灯水果机的单人经营游戏。玩家花游戏内资金下注，得到水果，再决定回收、交单、买箱搜物和改装机器。

项目类型：code。首阶段原型已可运行；R1—R4 已合并，故事/系统 v4 设计完成。

第一阶段：一台基础水果机、少量订单／箱子／组件、进度保存及完整循环的试玩结论。验证经营选择是否有趣；长期留存仍待验证。首阶段形态已确认：浏览器桌面优先、2015 年小城修理铺题材（2026-10-20 故事更新）、可试玩原型 + 5 名外部试玩（每人 50 元）。设计可视化总览：[docs/design/index.html](docs/design/index.html)。

## 接手入口

1. 读取 [PROJECT.md](PROJECT.md)、[AGENTS.md](AGENTS.md) 及 [接手说明](docs/handoff.md)。
2. 读取 [已确认需求](docs/requirements.md)、[首阶段与待定项](docs/first-stage.md)、[原玩法资料](docs/research/fruit-machine.md)。
3. 规划入口：[docs/plan/00-overview.md](docs/plan/00-overview.md)；任务 [#2](https://github.com/gy9037/fruit-machine-orders/issues/2)，规划子任务 #4—#9。
4. 核对当前 PR／分支。main 已包含初始化文档（PR #3），规划在 `docs/m1-planning`（PR #10，已从草稿转为可审查）。

来源：Idea Lab 的 IDEA-0007。用户已明确回复“Ready”和“创建项目吧”，无需重复立项访谈。完整原话、历史草案和照片在创建机器的本地 Git 排除目录 `.local/idea-lab-handoff/`，入口为 `.local/SESSION.md`；远端只包含整理后的项目资料。

规划已完成并记录用户决定（DR-002）；实现由 Claude 按 [T0—T7](docs/plan/08-implementation.md) 承接，验收与试玩按 [05](docs/plan/05-acceptance-playtest.md) 执行。
