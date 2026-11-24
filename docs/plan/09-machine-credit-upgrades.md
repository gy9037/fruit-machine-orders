# #120 机台分账、材料升级与旧件转换

2026-10-25。状态：任务分支实现与作者补交，尚未通过独立双模型审查、Orca 或经济/schema 合并确认。现行配置 `m1@m1-economy-6`（G-LUCK 候选，待用户确认），schema 12；这里更新运行时合同，不代表 M1、自然成长、平衡、R7/T7 已验收。旧配置存于 `config/legacy/`，旧策划中的钱包直接扣注、无强化及旧节能默认值为历史规则。

## 来源与批准范围

- 三槽、免费安装/卸下/同槽原子替换、最终组合校验：[DR-002](../decisions/DR-002-M1规则包与经济基线.md)及[系统 §7](01-system.md#7-组件与改装r2)。替换不先提交空槽中间态；失败原件保留。
- 三级效果、材料零币费、等级随实例、精确余分及旧件自愿转换：[#101 的已确认决定](https://github.com/gy9037/fruit-machine-orders/issues/101#issuecomment-6384999971)。
- 16 配方首轮实现/验证基准：[#101 配方确认](https://github.com/gy9037/fruit-machine-orders/issues/101#issuecomment-6385816165)。批准实现不等于已平衡；不得为组合越界暗改效果。
- 8 个稳定互斥族、等级/边分表、成本变化原子保护、如实报告真子集冲突：#101 扩展合同 v2，整理输入沿 [#120](https://github.com/gy9037/fruit-machine-orders/issues/120)。生产 RTP cap 仍为 **0.99**；1.08 只属未冻结检验目标。

## 分账及结清

`machine.credit.value: {num, den}` 保存的是**最小金币单位的金币价值**，不是固定旧倍率下的分数。非负约分、安全整数；跨乘用 BigInt，中间结果不能安全序列化时整笔拒绝，JSON 不存 BigInt。1 币 = 100 最小单位。

每分成本 `rate = bet.coinMinor × Π credit_cost` 精确合成。可押整数分 `floor(value/rate)`，不足一分显示约分余分；可退 `floor(value)` 最小单位，尾数 `<1` 最小单位留机台。投币从 `cash−frozen` 扣款；下注扣整数押分乘本局 rate，不再扣钱包、不二次折扣。奖励仍是押分、倍率、yield 的既有计算，非下注本金返还。

Round 1 修复：合法持久化value可能有极大分母，派生余分的约分分母可超出安全整数；`CreditBalance.fraction` 为 `CreditFraction = Ratio | {num:string;den:string}`，仅越界时使用十进制整数字符串精确表达，UI共用此结果。例value=`1/9007199254740991`最小单位、rate=100，余分为`1/900719925474099100`，不能回落为0。这是只读表示扩展，不改变存档Ratio、导入支持范围、资产或交易越界拒绝规则；BigInt不写入存档。

例：节能 Lv2 与增产 Lv1 的 rate 为 `582/5` 最小单位/分（1.164 币）；投1164最小单位得10分；投116仅得290/291分，不能押1。价值 `291/5` 最小单位（0.582币）退58，保留 `1/5`（0.002币）。

装卸、替换、已装升级/转换先校验最终组合，再在同一事务处理余额。**rate 改变**时把原金币价值的整分币退钱包，尾数保留并按新 rate 显示；rate 不变不退币、不重估。依据为扩展合同 v2 §4“成本变化的操作”及用户“换装保原成本价值不重估”；task-01 的“统一结清旧比例”由同一 `settleOnRateChange` 实现，不理解为任何不改比例的动作都强制清空余额。例如回收件装入后 C=7500/V=500不变；增产卸下后 V=1/5、rate=97，余分1/485。增产自身 Lv1→2 成本仍1.20，余额不结清。

rate 变化但只有尾数时，退款为0、无退款账本/事件；UI 仍用 `settlementPreview` 展示尾数保留。预览位于改装效果区，升级/转换确认层也展示；安装确认层沿用“效果对比见改装”，不冒称所有信息都在弹窗内。

救济资格计入机台可退价值；机台不被清算。1币阈值/目标、60秒冷却及原库存/尾数清算范围不变。

## 路径、效果及16条相邻边

每次只升一级，零直接金币费；材料全为普通可售材料，必须提交恰好匹配配方的仓库实例ID，不重复、不使用本体/其他组件/箱内件。品质与等级独立。初装只用本体，卸下保级；售出实例和等级消失，投入材料不返还，普通组件无首修式回购。两个出售渠道的确认前提示按选中的真实等级展示。

表中材料为短名，精确 defId 与批准表逐项核对见 `tests/upgrades-120.test.ts` 的 `APPROVED`；运行数据 `src/domain/catalog/data.ts`。每行左/右配方分别就是该路径的两条边，8×2=16。

教程recycler同样保留实例等级；安装提示读取`instanceEffectText(config,item)`，逐级显示1.03/1.04/1.05，卸下不丢级，不固定写初始倍率。

|路径（族）|Lv1 / Lv2 / Lv3 效果|1→2 材料|2→3 材料|
|---|---|---|---|
|efficiency|credit_cost 0.99 / 0.97 / 0.95，无减产|电容2、玻璃保险丝2、无铅焊锡1|电容2、无铅焊锡2、免洗助焊剂1、玻璃保险丝2|
|bulk|credit_cost 1.20；yield 1.15 / 1.18 / 1.22|轴承2、扎带2、多股导线1|轴承3、联轴器1、编织套管1|
|recycler|recycle 1.03 / 1.04 / 1.05|多股导线2、热缩管2、轴承1|同步带轮1、轴承2、编织套管1、热缩管2|
|apple_focus|苹果 weight 1.06 / 1.08 / 1.10|多股导线1、热缩管3、电容1|电容2、绝缘胶带1、免洗助焊剂1、热缩管2|
|watermelon_focus|西瓜 weight 1.06 / 1.08 / 1.10|多股导线1、热缩管3、电容1|电容2、绝缘胶带1、免洗助焊剂1、热缩管2|
|bar_focus|BAR weight 1.04 / 1.06 / 1.08|多股导线1、热缩管3、电容1|电容2、绝缘胶带1、免洗助焊剂1、热缩管2|
|ledger|order_reward 1.03 / 1.04 / 1.05|扎带3、绝缘胶带1|扎带4、绝缘胶带3|
|scanner|reveal 0.75 / 0.65 / 0.55|电容1、玻璃保险丝2、多股导线1|电容2、免洗助焊剂1、多股导线1、玻璃保险丝2|

yield 校验上界由旧1.15扩为已批1.22，不改0.99上限。目录 `fromLevel/toLevel` 显式适配为运行时 `from/to`，平铺效果按路径聚合；未知效果仍拒绝。旧节能为附属路径 `efficiency_legacy@1`，同属 efficiency 族，credit_cost 0.90 / yield 0.85，无普通升级边，只能确认后单向转 efficiency@1。新掉落/教程件按新版同名Lv1创建。不同导向、节能与增产不因效果类别相同互斥，但仍检查最终RTP。

其他取整层保持：yield/recycle/order_reward/reveal 按稳定 defId 顺序逐件万分比 floor 合成，再对金额/时长 floor；credit_cost 不走该层。导向权重精确整数归一。四果单果、特殊符号机台积分（#141 R5B）、旧尾数、订单报酬/箱 revealMs/pending 快照不因换装追溯重算。

## 合法集合与已知限制

既有2625候选分类：626同族拒绝；1999异族候选中1552通过、447 RTP拒绝，成本/yield越界均0。25单件均通过。97条“通过父组合→拒绝真子集”关系涉及90父/31子；这是分类回归快照，不是全部组合合法或用户已接受具体搭配限制。既有产物不保存逐项RTP数值、也无1.08对照，不能伪称已完成对比。

- A：增产1→加节能2→加苹果3可装；卸增产被拒（苹果押1分超上限）；先卸苹果、再节能、再增产可回空。增产1直接同槽替换增产2可过，无需提交被拒的空槽态。
- B：苹果3→加西瓜3→加节能2可装；先卸任一导向被拒，先卸节能再拆导向可回空。
- C：增产3+旧节能+西瓜3可装；直接卸旧件或转换均拒绝。先拆西瓜再拆旧件可在仓库转换，不能据此声称可装回原搭配。
- D：增产3+回收2+节能2可装；原地把节能升3被拒，不扣料、不退余额。仓库可升，装回仍拒绝。

以上 A/B/C 有合成前态 Store 命令证据，D 有原作者定向测试；无自然获取/浏览器证据。97条具体顺序限制是否接受为正式成长体验，仍由 #83 收口。一键全卸、多槽原子换装、自动连带拆件不在本包。

## 公开调用与 #118 消费接口

生产入口为 `Game.dispatch(body)` 或已分配meta的 `Game.dispatchCommand(command)`；Game统一处理写锁、保存/核对态。不要在UI或后续任务直接改 `GameState` 或绕过Game调用领域处理器。

|命令|body（另加标准meta）|结果引用|
|---|---|---|
|InsertCoins|`{type:'InsertCoins', amountMinor:number}`，正安全整数|`credit:<commandId>`|
|WithdrawCoins|`{type:'WithdrawCoins'}`|`credit:<commandId>`|
|UpgradeComponent|`{type:'UpgradeComponent', itemId, materialIds:string[]}`|本体itemId|
|ConvertLegacyComponent|`{type:'ConvertLegacyComponent', itemId}`|本体itemId|
|InstallComponent|`{type:'InstallComponent', itemId, slotId}`|本体itemId|
|UninstallComponent|`{type:'UninstallComponent', slotId}`|原本体itemId|

`StartSpin` 不需额外payload，使用已设置的整数bets。新pending的 `cost=0`、`credit={bet,rate}`；旧钱包已扣pending的 `credit=null`，按快照完成一次。

真实读模型签名（均由 `src/domain/index.ts` 导出对应模块）：

```ts
creditBalance(state: GameState, config: GameConfig): CreditBalance | null
currentModifiers(state: GameState, config: GameConfig): Modifiers // .creditRate 是 Ratio|null
upgradePlan(state: GameState, config: GameConfig, itemId: ItemId): UpgradePlan | null
legacyConversion(state: GameState, config: GameConfig, itemId: ItemId): { from: UpgradeRef; to: UpgradeRef } | null
componentEffects(config: GameConfig, item: ItemInstance): readonly ComponentEffect[]
settlementPreview(before: GameState, after: GameState, config: GameConfig): { refund: Money; residue: Ratio; from: Ratio; to: Ratio } | null
```

**不存在 `creditRate(state,config)` 独立函数**；读 `creditBalance(...).rate` 或 `currentModifiers(...).creditRate`。settlementPreview 的 after 是完整候选GameState，不是slots/items参数。预览不提交，最终必须走正式命令。

`commandId(meta) = sessionId + ':' + seq`；meta由当前Game分配，业务不得自行猜下一个seq。与双槽envelope的保存seq、领域GameState.seq及writerGeneration不同。payload的 `processedCommands` 保存 `{commandId,type,seq,paramsHash,resultCode,resultRef,rejectReason}`；升级/转换的 resultRef=itemId会跨多次操作重复，**不能作唯一事务ID**。完整payload先持久化确认，再发布状态和事件。规则拒绝可保存拒绝记录并增加命令序号，但资产不变；unknown未核对前不能判定磁盘未成交。

投退账本：`reason=machine_insert/machine_withdraw, refId=credit:<commandId>`；装配成本变化的退款：`reason=machine_withdraw, refId=settle:<commandId>`。退款为0或rate不变没有退款条目。材料消耗事件含consumed IDs，但事件不是永久日志，processedCommands也不保存完整body。

**保留期限按数量，不按天数**：processedCommands最多500条（含规则拒绝），ledger最多500笔；裁掉账本delta汇入ledgerOpeningCash，只保总额、不保来源明细。过期命令ID不会再次执行（seq≤lastCommandSeq返回E_EXPIRED_COMMAND），但记录缺失不能证明从未发生。#118若需要永久首修/回购凭据，应在自己的已授权原子事务里保存专用持久凭据；本包不提供无限期事务档案，不能靠扫描这两个滑动窗口兜底。

实例 `source` 只有 `{kind:'box', boxId}` 或 `{kind:'tutorial'}`；装卸/升级/转换保留它。买箱账本和命令resultRef可在尚保留时通过boxId关联；箱完成后会话移除，实例售出/材料消费后也不再存在。source不是永久购买凭据，更不是防篡改证明。测试 `withItems` 的虚构 `bx_000000` 不是自然箱来源，禁止拿来认定首修来源。#118的持久凭据设计及消费者实现仍是后续包。

## 迁移、保护与回退

schema结构1→…→8和经济配置链分别处理。配置链为e1→e2→e3→e4；e3原文保存在legacy，不能原地改义。machine迁移只新增空机台账、实例路径/等级和记录；旧组件逐实例匹配效果相同的Lv1路径，失败拒绝而非重估。旧节能仓/槽/箱都保留0.90/0.85，其余七种保持旧Lv1效果。e1四果及e2目录迁移仍按各自合同处理历史权益，不承诺跨全部链所有字段字节不变。

`flags.machineMigration` 的真实字段为 `fromConfigId, toConfigId, atSeq, components, legacyComponents`；不是草稿中的from/to或legacyEfficiency。迁移不消耗seq、不自动转换、不补发机台余额。当前schema8重新加载不再次迁移。

作者有e3/v7仓/槽/箱、e2/v6、e1/v5及e1/v3到e4的定向证据；Round 1另补历史v1样本、按各版字段投影的合法e1/v2/v4档经随包fruit→catalog→machine全链：资产、旧待开奖、冻结释放、迁移记录、备份与Game重载幂等。它们各为一份前态，不能代表所有历史组合。无候选且已入群/发现退役偏好的旧客户继续 `paused`，保留原文。坏档/过新档不新建空档覆盖。迁移前双槽原文备份须写入并精确回读确认，失败进入保护态，不认领新写者、不动槽；容量与坏槽保护沿用#121。

新schema8档不可交旧程序直接降级。回退先导出并保留当前两槽原文及迁移前备份，停止新写入；代码回退不等于数据降级。若需恢复迁移前档，须明确接受迁移后进度不包含在旧备份内，不能删档或把两份资产拼接。未发布分支的Astra提示/测试补交可以独立revert；原Claude实现保留为恢复点，不重写历史。

## 验证入口与未完成

`tests/credit-120.test.ts`：精确账、冻结、上界、往返、旧yield、救济；`upgrades-120.test.ts`：16边、材料、等级、D及同族；`machine-migration-120.test.ts`：迁移和暂停；`closing-120.test.ts`：A/B/C与六操作×失败/unknown双分支/重放/未持锁；`ui-credit-120.test.ts`：happy-dom金额、取消、操作提示与尾数预览。最终固定SHA与命令日志见本地作者RESULT，不能用测试总数替代逐格证据。

Round 1新增`round1-ui-120.test.ts`复现并回归极大分母显示和教程等级提示；`round1-migration-120.test.ts`补schema1/2/4全链；`closing-120.test.ts`另补有余额/尾数的旧节能→新节能同槽替换，在明确失败、unknown未落盘/已落盘下核位置/退款/残值全旧或全新。故障为MemoryStorage技术注入，不代表Orca。过程与固定SHA见本地`.local/ROUND1-FIX-RESULT-120.md`；原RESULT保留历史记录。

真实三宽、真实多标签接管/unknown、自然材料获取、各schema更多历史组合及升级后的订单/新箱快照组合仍需后续验收；1.08报告对比仍是task-01第22行约定交付缺项，本轮不新枚举/模拟，生产0.99不变。两不同模型独立审查由统筹安排。作者交付不自动关闭#120，不推进音频、#118或其他任务实现。
