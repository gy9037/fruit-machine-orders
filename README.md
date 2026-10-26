# 水果机订单经营与开箱升级

基于经典跑灯水果机的单人经营游戏。玩家花游戏内资金下注，得到水果，再决定回收、交单、买箱搜物和改装机器。

项目类型：code。已有Vite/TypeScript纯静态可运行原型；本任务分支含#120机台精确分账、材料三级升级和旧节能转换，尚待独立审查、真实浏览器验收及合并确认。完整M1与试玩结论未通过。当前状态见[PROJECT.md](PROJECT.md)。

运行环境与命令见`package.json`：依赖就绪后`npm run dev`本地开发，`npm run check`依次执行类型检查、测试、构建和产物检查。架构为`src/domain/`纯领域规则、`src/app/`事务与会话、`src/persistence/`双槽存档、`src/ui/`界面；`config/`保存现行及历史配置，`tests/`为自动检查。#120规则、迁移、消费者接口与回退入口：[机台分账与升级](docs/plan/09-machine-credit-upgrades.md)。

第一阶段：一台基础水果机、少量订单／箱子／组件、进度保存及完整循环的试玩结论。验证经营选择是否有趣；长期留存仍待验证。首阶段形态已确认：浏览器桌面优先、复古街机厅题材、可试玩原型 + 5 名外部试玩（每人 50 元）。

## 接手入口

本分支#118首修的schema9、命令、#113/#119接口、迁移与回退见[三部位首修合同](docs/plan/10-first-repair.md)。新档通过唯一箱、三修和独立校准取得20苹果；历史档保留可运行资格。

本分支#118的首修、原物取回、schema9迁移及#113/#119接口见[首修合同](docs/plan/10-first-repair.md)。新档真实完成三修与1币20苹果校准后开放经营；历史档沿旧资格继续。

1. 读取 [PROJECT.md](PROJECT.md)、[AGENTS.md](AGENTS.md) 及 [接手说明](docs/handoff.md)。
2. 读取 [已确认需求](docs/requirements.md)、[首阶段与待定项](docs/first-stage.md)、[原玩法资料](docs/research/fruit-machine.md)。
3. 规划入口：[docs/plan/00-overview.md](docs/plan/00-overview.md)；任务 [#2](https://github.com/gy9037/fruit-machine-orders/issues/2)，规划子任务 #4—#9。
4. 核对当前 Issue／PR／分支；任务分支实现不等于main已合并，依赖与验证以PROJECT及当前任务为准。

来源：Idea Lab 的 IDEA-0007。用户已明确回复“Ready”和“创建项目吧”，无需重复立项访谈。完整原话、历史草案和照片在创建机器的本地 Git 排除目录 `.local/idea-lab-handoff/`，入口为 `.local/SESSION.md`；远端只包含整理后的项目资料。

规划已完成并记录用户决定（DR-002）；实现由 Claude 按 [T0—T7](docs/plan/08-implementation.md) 承接，验收与试玩按 [05](docs/plan/05-acceptance-playtest.md) 执行。
