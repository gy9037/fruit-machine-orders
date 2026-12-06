# 《这台水果机不对劲》项目状态

## Critical Areas
合并即部署：否
- AGENTS.md
- PROJECT.md
- overrides.md
- .workspace.lock
- .standards/**
- versions/**
- .codex/**
- .github/**
- package.json
- package-lock.json
- .nvmrc
- tsconfig.json
- vite.config.ts
- index.html
- scripts/check-dist*
- config/**
- src/persistence/**
- src/app/store.ts
- src/app/writer.ts
- src/app/browser.ts
- src/app/fresh.ts
- src/app/config.ts
- src/domain/*migration*.ts
- src/domain/state.ts
- src/domain/invariants.ts
- src/domain/recovery.ts
- src/domain/machine.ts
- src/domain/machine-rules.ts
- src/domain/rtp.ts
- src/domain/rtp-audit.ts
- src/domain/rng.ts
- src/domain/credit.ts
- src/domain/orders.ts
- src/domain/order-gate.ts
- src/domain/shop.ts
- src/domain/fruit-reserve.ts
- src/domain/daily-income.ts
- src/domain/daily-ceiling.ts
- src/domain/first-repair*.ts
- src/domain/upgrades.ts
- src/domain/upgrade-rules.ts
- src/domain/components.ts
- src/domain/catalog/**
- src/domain/config/**
- docs/requirements.md
- docs/first-stage.md
- docs/research/**
- docs/plan/**
- docs/design/numbers-spec.md
- docs/decisions/**

## Critical Areas 说明

规范 v2.0 起，上方清单决定合并档位：PR 改到清单内任一路径（含重命名前路径），或拿不准是否涉及，走第二档由用户确认；格式由工作台读取，只能写路径行，说明写在本节。

- 协作规则自身：AGENTS.md、PROJECT.md、overrides.md、规范快照与锁、执行端规则、PR 模板。
- 依赖与构建：依赖清单与锁文件、Node 版本、TypeScript／Vite 配置、dist 检查脚本（对应原 DR-003 第 3 项）。
- 关键数据与玩法：结算（机台、RTP、随机数、分账）、存档与迁移（persistence、存档写入、清档入口、各类 migration）、订单计时、资金与库存（收购、兜售、日收入上限）、首修与升级、目录与配置（含 `config/` 经济参数）。
- 规则与经济文档：requirements、first-stage、原机调研、plan、数值规格和全部 DR（对应原 DR-003 第 2 项）。
- 其余待识别：UI、美术与音频接入目前不登记；改动若实际影响上述数据或规则，按涉及处理。

## 2026-11-24 统一候选与内部试玩入口

本节是 #295 合入 main 前的当前入口，优先于下方历史快照。

**当前统一候选**：`integration/206-playtest-18917` @ `5d01b12e1d5e82034f97d1d528588a764892028d`，也就是 #295（目标 main）与 #296 的共同 head，两者均为 Draft。它在 `8445e3c` 之上只加了 #297 的阿荣固定柜台场景。main 仍是 `9956bc9eb3fc67b93307a63d2e5f6f8defc09ff8`，未包含本候选。[整合 PR #295](https://github.com/gy9037/fruit-machine-orders/pull/295) · [集成 PR #296](https://github.com/gy9037/fruit-machine-orders/pull/296)

**本机试玩包仍绑定 `94f9eaf`**：地址 `http://127.0.0.1:18917/` 对应 11 月 21 日固定私包 `94f9eaf53ff9b83b08b63dad773da7031a7cba54`，不是 `5d01b12`。包目录为 `.local/acceptance-206-94f9eaf/`，配置为 `m1-economy-6`，新档 schema 19。11 月 23 日 14:53（UTC+8）只读请求首页和清单内全部 563 个文件，HTTP 内容与该包一致。`5d01b12` 须另行打包、登记证据后才能替换 18917。启服、换包与验包归 #287 原作者。[固定包交接](https://github.com/gy9037/fruit-machine-orders/issues/206#issuecomment-7057934378)

| 恢复时要找的版本 | 说明 |
| --- | --- |
| 当前统一候选 | `5d01b12e1d5e82034f97d1d528588a764892028d`（#295/#296），本文档随其源分支更新 |
| 18917 固定包 | `94f9eaf53ff9b83b08b63dad773da7031a7cba54`，清单 SHA-256 `f8484c4afcc365cd2a89b874e10af2926a266319961657485c3681a87bd001bf` |
| 历史快照 · 11 月 23 日集成 head | `8445e3c59be62dab3570b72bf33e15c9fd6afdff`，已被 `5d01b12` 取代，仅供追溯 |
| 历史快照 · R59 文档分支 | `fix/r59-integration-183`（不进 main）。基线 `61e39e590c5e1a02215a3f6b022ac7f890816287`；PR #298 文档已合入该分支（`98bac63`），本节由其 `36be5b8` 移植。18889 历史包源码 `77507dcba66b8ecd3a9e80433a44086945248a17`。[R59 PR #199](https://github.com/gy9037/fruit-machine-orders/pull/199) |
| main | `9956bc9eb3fc67b93307a63d2e5f6f8defc09ff8` |

**已交付至 18917**：游戏名与取消进店标题卡、跑灯与遮挡静音、R4 达成提示与回看、成长气泡。11 月 21 日已记录新开与续档、已领与未领旧档、八客及跑灯五种模式的浏览器证据。用户最终观感、听感另待签收。[包与存档](https://github.com/gy9037/fruit-machine-orders/issues/206#issuecomment-7057934378) · [八客](https://github.com/gy9037/fruit-machine-orders/pull/295) · [跑灯](https://github.com/gy9037/fruit-machine-orders/pull/292#issuecomment-7061138005)

**产品决定**：#83 已于 2026-11-24 验收关闭。LUCK、主停和送灯按 baseline（裸机回报约 90%）定为正式值并已冻结，回报率上限 0.99 不变。配置 `m1-economy-6` 的候选标记已去掉，数值未改。[#83 核销](https://github.com/gy9037/fruit-machine-orders/issues/83#issuecomment-7126869554) #83（2026-11-24）：已入群客户可以再上门、可以散卖，但不重复计入群或熟客，不新增系统。

**未通过或待返工**（标签“返工中”，均为 owner:Ash，不得记作通过）：#39、#41、#147、#148、#149、#155、#171、#184、#186、#188、#190、#209、#210、#215、#240、#255、#268、#269、#279、#280、#281。其中 #262 设计及其依赖的 #209/#268/#269 返工在 #295 合入 main 之后继续。

**待用户决定**：#183（R59 十五项返工，已在候选中修复，待用户实际视觉与声音复验）、#221（接待倒计时与客凳贴合，已在候选中修复，待用户复验）、#297（11 月 21 日试玩返工，阿荣场景 `5d01b12` 已通过静态复核，本机运行时复走与环境间测试差异待定）。

**正式 v1.0 仍待完整 M1、R7 与 T7**。#41 的真实环境、两台物理设备完整循环及 #18 五人外测仍需在指定候选上验收。门槛、责任、历史证据及 v18 存档回退见[发布计划](docs/plan/09-release-plan.md)。

## 2026-11-04 历史快照 · R59 / 18889

当前为 **R59 验收候选，未达到正式 v1.0 发布门槛**。候选任务分支 `fix/r59-integration-183`，Draft PR #199；最近固定游戏包源码为 `77507dcba66b8ecd3a9e80433a44086945248a17`，音乐、苹果镜头和回报率修复 PR #207/#211/#213 已合入候选。后续仅文档更新不改变这个固定包身份。main 未包含本轮候选整合，不能把候选测试记作 main 已交付。

- 用户十五项实测反馈由 #183 统筹、#184—#191 分项修复；后续独立验收发现的设置／机台焦点问题由 #201、#203 修复。代码复审和限定同状态图审已完成，不等于用户最终视觉通过。
- 固定本机包 `.local/m1-rc-20261104-r59-77507dc/app`，完整包 534 文件，manifest 文件 SHA256 为 `c90c422e719bee1b058713057f0481de13d1fc4b0820680577c7f530713edb40`。当前本机预览端口 18889；旧18888等入口与真实档保留，不自动跨 origin 导入进度。资源仅本地，公开源码构建保留缺资源回退。
- #205 开场默认尝试播放、手动关闭／换曲与保存偏好已实现；真实首果06自动播放缺口也已修复，经不同模型独立代码审和限定17图设计检查。浏览器限制自动播放时保留手势恢复；人耳听感仍需终验。
- 最近固定源码完整公开隔离检查：152 文件、2511 passed、2 expected fail；typecheck、build、45 文件 check-dist 通过，534 文件私包另过。最终775包真实教学首抽至苹果镜头/自动音乐6项、旧非零LUCK补发/刷新不重奖/提示8项通过；此前回放、控制、机台焦点等证据保留各自版本。检查与截图不合并成全设备、全行为通过。
- #41 仍有真实浏览器 200% 缩放、可信隐藏／睡眠恢复、实际读屏与目标设备证据缺口；现有窄窗、AX 树、存储故障注入和自动化声音信号不得替代这些验收。
- #51 明确 v1.0 需要完整 M1 + T7；#18 的两台真实机器完整循环、五人外部试玩与结论尚未完成。预算方向为 5×50 元，招募、实际支付及正式发布仍按既有批准边界执行。
- #83 的 LUCK、主停和送灯已于 2026-11-24 按 baseline 冻结为正式值；无重复赠灯、再落 LUCK 仅吃该灯且不连锁等已确认合同继续沿用。现行 RTP cap 0.99 不因旧 1.08 目标而自动变更。#208 已补总赠灯精确校验、旧超限组合的新局门控与可读恢复指引，保留组件/资产和原pending兑现；两模型审及双尺寸限定图审通过，不等于平衡/趣味通过。旧无候选客户的暂缓／拒绝保护为已接受限制。
- #209 第一阶段经营摘要、永久达成及收束尚未实现；具体开台资格和经营证据/旧库存统计两项规则已提请确认，未获答复。现首修、三级材料与五熟客进度不重造；新档按R5A v2、旧三部位仅v1兼容。独立门口果筐尚缺可直接消费的独立透明资源及场景落点，不能以背景烘焙装饰代替。
- #210 首果06已用正确RGBA苹果保留原人物/出口，加载失败退事实文字、回放不发奖；两模型审与12张限定图审通过。该项已在775固定包完成技术/限定设计验收，不代表用户最终视觉签收。

正式发布门槛及后续执行见 [09-release-plan.md](docs/plan/09-release-plan.md)。持续验收的本地入口为 `.local/acceptance-r58/STATUS.md`、`.local/acceptance-r59/STATUS.md`；最新进度以对应 Issue／PR 和固定包版本记录为准。

## 2026-10-27 历史快照（不是当前候选状态）

项目类型：code
项目目标：保留经典跑灯水果机玩法，以水果回收、限时订单、随机搜箱和组件改装增加经营选择。
当前阶段：**M1 上线候选 2 已合并 main `001c9dd`，本地候选 `m1-rc-20261027-001c9dd` 已交付**。在 #134 的 M1 实现之上加入剧情后 5 步聚光引导、顶部 HUD/快捷入口、热点贴合线框、机台 art/compact readout、角色独立站位、搜箱单 spinner/完成列表和首果真实押分启动。**正式 v1.0 仍未发布**：R7/T7、最终视觉/人耳听审、1.08/G1/C1/07、旧无候选客户续接和公网部署仍按原边界保留。LUCK、主停和送灯已按 #83 于 2026-11-24 冻结 baseline。
最近核对：2026-10-27；PR #137 Squash Merge 为 `001c9ddc1c34f84577821cfb91fd02a3d4db6d39`（tree `b49d2779887b0a9f571f054a1cb39fd8d0d7403a`），净差异仅 `src/ui/**` 与 `tests/**`。最终 `npm run check` 100 文件/2009 passed + 2 expected-fail，exit 0；32 张四尺寸浏览器截图根页无滚动；新手引导完整实走；GPT-6 Astra 与 DeepSeek V4 Pro 各三轮最终均建议合并。候选入口与证据见 `.local/m1-rc-20261027/`、`.local/reviews/onboarding-136/`。
来源：IDEA-0007，https://github.com/gy9037/idea-lab

### 10 月 27 日工作重点

1. **本地上线候选 2**：`.local/m1-rc-20261027/`，固定 `http://127.0.0.1:18765/`。README/SAVE-AND-ROLLBACK/VERSION/RESULT/QA-SUMMARY 说明启动、存档、限制与回退；`verify.py` 校验 290 文件/426,543,204 bytes，app 195 文件/418,645,925 bytes。候选约 400MB，含私有美术，仅本地使用，不外发、不发布。
2. **#136 已合并**：剧情后 5 步聚光引导（打开机台→修部位/买首修箱/搜箱→投币/校准→真实押分/补机台分/启动→下一步），热点去文字标签+贴合线框，顶部 HUD/快捷入口与场景模糊填边，机台 art/compact readout、角色独立站位、搜箱单 spinner/完成列表。首果不再由校准直接给，必须真实押分、补币、启动、等结算。最终视觉仍待用户逐页确认。
3. **R7/T7 保留**：#41 真实 200%/读屏/真实后台/非 Chromium/真机未通过；#18 5 人×50 元外部试玩、费用与结论未授权。正式 v1.0 tag/发布未做。
4. **产品未决**：1.08 仅检验目标，现行 cap 0.99；G1 完整成长、C1 五熟客自然可达性、阶段阈值、07 自食消费、旧无候选客户续接。#83 的 LUCK、主停和送灯已于 2026-11-24 按 baseline 冻结（裸机回报约 90%，上限 0.99）。实现已按已批部分落地，未批参数不猜。
5. **美术/音频**：#112 recycler 线尾仍原生回退；活动搜箱态和接待完整赠尝/推介链未在本轮 32 页矩阵重跑；#75 最终 take/混音/听审继续，无 VO 音乐开场按用户方向保留。

### 任务进度

| 工作线 | 已完成 | 剩余与入口 |
| --- | --- | --- |
| 核心与客户 | R1—R5、客户基础/来访/转化/归属/接待/手机四页签已合并；#84 成功/失败对照及刷新通过 | 固定种子/虚拟时间不等于自然 5 熟客或阶段完成；#39 完整阶段继续 |
| 目录/箱体/收购 | #115 目录掉落、固定尺寸箱、旧箱快照、周期收购、停新 salvage；schema 7→9 迁移链；PR #134 | 部分旧档续接仍待处理；LUCK 盘面已按 #83（2026-11-24）冻结 baseline |
| 低价兜售 | #117 基础价 60% 常设出售、不占额度、与周期收购并存；DR-012 | 经济平衡/长期收益未验 |
| 资金安全 | #121 到账/计数越界整笔拒绝、账本逐条余额、坏槽原文保护、共用容量耗尽；PR #134 | 真实配额/分配器提示等已知缺口保留 |
| 机台/升级 | #120 精确分账、三级材料升级、16 条纯材料边、旧节能转换、e3→e4；PR #134 | 97 条卸装子集关系/具体成长体验归 #83；1.08 未投产 |
| 首修 | #118 三部位、唯一 12 币箱、投 1 币、20 苹果校准、原件保管/取回；PR #134 | 07 自食未激活；旧无候选客户保护 |
| 美术消费者 | #113 B 五消费者、L06 柜体/增强件、36 本体；PR #134 | #112 recycler 回退；最终视觉/遮挡逐页确认 |
| 音频 | #119 真实运行时、字幕对时、偏好/事实/生命周期；#39 无 VO 音乐开场；PR #134 | R2-3 两 expected-fail、最终 take/混音/人耳听审在 #75 |
| 新手引导/全屏 | #136 五步聚光引导、顶部 HUD/快捷入口、热点线框、机台 art/compact readout、角色站位、搜箱单 spinner/完成列表、首果押分启动；#133 Round2 页面美术组合；PR #137 | 搜箱长状态、接待完整链、真实 200%/读屏/真机未全验；最终视觉待用户确认 |
| R7/T7 | #41/#18 保留 | 200%/读屏/后台/真机、5×50 外部试玩、费用、结论 |
| 版本/迁移 | #51 目标完整 M1+P0/P1 美术+T7；#100 本地候选验收部分通过 | 正式 v1.0 tag/发布、公网压缩/托管、Workspace V1 迁移继续暂停 |

### 已确认方向与实施边界

- 玩家扮演 2015 年南方临江小城修理铺老板；非像素角色，散客/社群→供应商两阶段，不恢复旧欠租/三阶段方案。入口见[设计索引](docs/design/README.md)与[世界设定](docs/story/00-world.md)。
- 四果/果篮方向、37 项目录、占格、37/41 池、周期收购、停新 salvage、三部位首修/12+1/20 苹果、三级效果/16 条纯材料边、精确分账、60% 低价兜售均已确认并落地；具体数值平衡、1.08 目标、G1/C1/阶段阈值、07 自食、旧客户续接仍按 #83/#39 保留。LUCK 概率与灯盘已按 #83 于 2026-11-24 冻结 baseline。
- 一级机 LUCK 不可押分、左右中间各一灯、吃灯/1/2/3 灯方向已确认；主停/送灯权重与 22 普通格、BAR60/120 已按 #83 于 2026-11-24 冻结为 baseline，不是原厂参数。未核实概率不称原厂还原。
- 订单独立计时，离线及搜箱暂停边界沿现有规则；开奖不推进经营轮次；持续存档、不重置资产；保质期/腐坏与多机型后置。
- **系统视觉基准仍为第六批三张已确认图。** `art-ui-parts-r1` 已撤回，不作接入候选；P01/P02 按固定坐标位图切片接入。私有位图/SVG/录音仅留本地排除目录，公开构建不含私有素材。
- 结算、存档、订单计时、资金/库存、首修/升级和迁移是关键区域；规则或数据变更需可核对案例、边界验证和独立复审。低风险实现合并按 DR-003/004/006；规则、经济参数、费用、发布、权限、最终视觉和试玩结论保持原确认边界。

### 验证与关键区域

- 验证入口：`npm ci && npm run check`。最终 100 文件/2009 passed + 2 个既有 expected-fail，typecheck/build/check-dist 通过；日志在 `.local/m1-rc-20261027/provenance/final-check.log`。
- Orca 真实浏览器：1280×720、1440×900、390×844、640×400 × scene/machine/inventory/shop/orders/settings/help/recovery = 32 张截图，根页 `scrollHeight == innerHeight`；390/640/800 设置三页签可见；新手引导 open-machine→repair→buy→search→return→repair→insert→calibrate→bet→fill-credit→spin→next 完整实走。未覆盖活动搜箱长状态、接待完整赠尝/推介链、真实 200%/读屏/非 Chromium/真机；1920 agent-browser 截图有平铺伪影，不作视觉通过证据。
- 前序各段证据：#115/#117/#121/#120/#118/#113/#119/#39 的 Issue、PR 与 `.local/reviews/` 报告；#133 两轮 Astra/DeepSeek 审查 + 最终确认。技术测试不等于最终视觉、声音或试玩通过。
- 资金/库存/存档/订单计时/迁移为关键区域；旧档保护沿用 #103/#121，坏槽原文不静默覆盖，无候选旧客户整档暂缓/整包拒绝。
- 私有人声、原录音、未发布美术和真实参数只保存在 `.local/`、`private/` 或本地环境；公共文档、测试和分享包使用公开规则或虚构案例。

### 事实源与恢复入口

- 执行规则：[AGENTS.md](AGENTS.md)、[锁定规范 v2.0](.standards/v2.0/STANDARD.md)（2026-11-30 起；v1.0 快照保留追溯）。
- 需求与来源：[requirements.md](docs/requirements.md)、[原机调研](docs/research/fruit-machine.md)；[first-stage.md](docs/first-stage.md) 保留立项历史，不覆盖后续已确认决定。
- 规划：[总览](docs/plan/00-overview.md)、[实现拆分](docs/plan/08-implementation.md)、[机台分账](docs/plan/09-machine-credit-upgrades.md)、[首修](docs/plan/10-first-repair.md)、[美术消费者](docs/plan/11-art-consumers.md)、[音频](docs/plan/12-audio-consumer.md)、[开场](docs/plan/13-opening-experience.md)。
- 本地恢复：`.local/m1-rc-20261027/`、`.local/reviews/onboarding-136/`、`.local/merge-readiness/HANDOFF.md` 顶部、`.local/SESSION.md` 最新段；私有素材不随 Git 克隆。
- 决策：[DR-017 升级 v2.0 与合并通知](docs/decisions/DR-017-升级规范v2.0与合并通知调整.md)（取代 DR-003 合并授权）、[DR-004 独立审查](docs/decisions/DR-004-代码审查分派与多模型比对.md)、[DR-006 通知边界](docs/decisions/DR-006-项目通知与确认边界.md)、[DR-010 UI 与美术分离](docs/decisions/DR-010-开发版UI与美术分离.md)、[DR-012 低价兜售](docs/decisions/DR-012-低价兜售常设渠道.md)。
