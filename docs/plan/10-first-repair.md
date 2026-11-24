# #118 三部位首修、原件保管与首次校准

2026-10-26，作者实现合同。schema **9**；配置 `m1@m1-economy-4`。

> 2026-10-28 #141 R5B 追加：配置升到 `m1@m1-economy-5`、存档 schema 11（特殊符号改为机台积分，v9→v10→v11 迁移）；本文首修／教学首抽／20 苹果条款不变。
> 2026-11-01 G-LUCK 追加：配置候选升到 `m1@m1-economy-6`、存档 schema 12（22 普通格 + 2 LUCK；v11→v12 补 LUCK 快照与计数）；首修与教学条款不变，规则仍是候选。本包没有重定义e4普通箱、权重、倍率或0.99上限；专用固定箱是schema9首修模块的独立命令。技术验证不代表独立审查、浏览器、经济/schema合并或T7批准。

## 批准与规则

- [三部位/12+1/20苹果决定](https://github.com/gy9037/fruit-machine-orders/issues/101#issuecomment-6364697664)、[蓝金红原件及实收回购](https://github.com/gy9037/fruit-machine-orders/issues/101#issuecomment-6370555853)、[37尺寸及首果前必要支出门控](https://github.com/gy9037/fruit-machine-orders/issues/101#issuecomment-6385816165)；工作范围为[#118](https://github.com/gy9037/fruit-machine-orders/issues/118)。分账沿[09合同](09-machine-credit-upgrades.md)。
- 新档保留教程recycler，另绑定蓝色 `enclosed_switching_psu`。唯一12币箱生成金色 `brushed_dc_gearmotor`、红色 `rotary_solenoid`，使用正式配置footprint、品质revealMs和现有搜箱时钟。箱内未揭晓不向资源消费者暴露origin。
- 免费按power→drive→dispense修理，只消费登记的同一仓库实例。运转后允许真实可退投币，记录首笔合法投币实际金额，UI路径为100最小单位。三修不自动扣费或发果。
- `StartCalibration`另扣机台100最小单位，保存固定20苹果pending；`CompleteCalibration`恰一次入库。普通RNG、尾数、普通局和救济统计不参与。只在完成提交后开放普通经营支出。
- 两出售渠道保持既有60%或周期100/110/125%实收；原件从库存移到custody，同一候选保存实收。回购按该次R扣钱包可用余额并返同实例，不补收购额度、不重置轮次或冻结售款。普通同款和recycler无此资格。
- 07未启用：没有自食命令，不扣苹果、不产生已吃事实；经营可继续。没有新增经营阶段阈值或音频语义。

## 实际接口（#113 / #119）

生产提交只能走 `Game.dispatch(body)` / `Game.dispatchCommand(command)`；写锁、候选保存、核对、事件发布仍由Game/Store管理。以下均从 `src/domain/index.ts` 导出：

```ts
firstRepairView(state: GameState)
firstRepairCommandBlock(state: GameState, cmd: Pick<Command, 'type'>): RejectReason | null
firstRepairComplete(state: GameState): boolean
firstFruitUnlocked(state: GameState): boolean
tutorialFacts(state: GameState)
repairSalePreview(state: GameState, ids: readonly string[], unitPrice: number | null)
```

`firstRepairView`：`mode, parts, boxBought, boxCompleted, complete, unlocked`及tutorialFacts。parts顺序power/drive/dispense；字段`role,label,status,location,origin,hidden,repair,reclaim,reclaimMinor,repairReason,reclaimReason`。未揭晓origin=null；已售原件仍列在parts，不从库存枚举推断。repair/reclaim是候选body，禁用原因及当前Game试算决定可操作性，不能把body非空理解为允许提交。原图仅从可见origin.defId映射，品质独立叠层；维修材料不是增强等级。销售预览返回选中的受保护`role,label,origin,receivedMinor`；实际成交仍重新校验。

|命令body|永久引用或结果|
|---|---|
|`{type:'BuyFirstRepairBox'}`|`repair-box:<commandId>`；只可买一次|
|`{type:'RepairPart',role,itemId}`|`repair:<commandId>`；顺序消费原件|
|`{type:'ReclaimRepairItem',itemId,saleRef}`|`repair-reclaim:<commandId>`；旧saleRef失效|
|`{type:'StartCalibration'}`|`calibration:<commandId>`；即calibrationId|
|`{type:'CompleteCalibration',calibrationId}`|`calibration-grant:<commandId>`|
|既有SellLowPrice / SellBuyback|`lowprice:` / `buyback:`凭据，channel和round锁定|
|既有InsertCoins / WithdrawCoins|`credit:<commandId>`；只有真实投币保存teachingInsert|

新增错误为`E_FIRST_REPAIR_REQUIRED,E_PENDING_CALIBRATION,E_REPAIR_UNAVAILABLE,E_REPAIR_RECEIPT_CHANGED`，其他仍沿余额、箱忙、保存及身份错误。规则拒绝可增加拒绝序号/统计，但资产不动。

`tutorialFacts`含`firstRepairCompleted,calibrationStatus,calibrationRef,paid,completed,grantQty,availableWhole,fruitLanded,fruit,selfTaste,selfTasted,selfTasteRef,visitOpen`。paid与completed明确分开；completed永久，果用完不撤回；fruitLanded须completed且当前有整苹果。legacy不伪造任何首修事实。selfTaste恒not-enabled，selfTasted恒false，selfTasteRef=null。

#119的 `AudioFacts`直接选取`fruitLanded,selfTasted,visitOpen,fruit`：fruit仅已完成校准时apple，否则null；visitOpen为真实active waiting来访。Adapter必须先确认Game为writer，verify/save-failed/只读不提供成功事实。不得用lastSpin、字幕、播放结束或GiftTaste推导。App已同源接05→06；首次06后结束，回看过滤07。音频播放器仍由#119后续接线，本包不接私有音频。

## 持久数据及永久性

真实类型见 `src/domain/first-repair-types.ts`。建议名映射：contractVersion→version；repairBox→box；custody→`parts[role].holding.receipt`；actualReceivedMinor→receivedMinor；completedRef（箱）→completedSeq（领域Tick序号）。`RepairRef={commandId,ref,seq}`中seq是领域状态提交序号，非保存序号；commandId仍是sessionId:命令seq。

required保存三原件origin、holding联合（unissued/owned/custody/consumed）、累计sales/reclaims/soldMinor/reclaimedMinor和lastReclaim、唯一箱购买与完成、真实teachingInsert、校准pending/completed快照。保管实例与库存互斥；修理后只有消费凭据，无可售副本。当前saleRef关闭后不能用于下一次出售；永久摘要不宣称保留每轮历史明细。

这些事实不在500条ledger/processedCommands中推断。取回账本`repair_reclaim`；固定箱`box_purchase`；投退沿既有reason；校准只改机台价值，不伪造钱包支出。未来经营统计应以专用首修事实排除教学收入，不能把高品质售款自动记为阶段完成。

手算：新档cash8000，买箱6800，投100后6700；机台0→100→0；苹果0→20。金红低价合售后cash15200、custody R8400，取回回6800。蓝低价R960。无额外收入时`cash+floor(credit.value)−Σcustody.receivedMinor`购箱前8000、购箱后6800、校准后6700。

## 保存、迁移和回退

结构8→9只添加legacy资格（fromSchema=8表示最后结构跳，fromConfigId/atSeq保留来源）；更早档先走既有结构及配置链。旧firstUpgradeCompleted真假、旧教程件、箱、pending及资产沿原链保留，不补三件/箱/果，不倒锁旧机。旧普通pending仍按原快照恢复；新版校准pending由Game在加载/接管/导入/核对/保存重试后完成一次。

结构迁移也先备份双槽原文并精确回读，失败进入migration-backup-failed；只读不迁移落盘。严格导入拒绝缺原件、重复持有、假completed、错误箱来源/顺序/实收和额外字段，不自动补件或降legacy。保存明确失败不发布候选；unknown先核对，已写采用、未写按身份处理，不能盲换ID。明确失败的Complete在retrySave自动恢复后，原未入表ID可能已过期；应读永久完成事实而非把E_EXPIRED_COMMAND理解为未发果。

导入是整档快照恢复，不承诺跨回滚时间线防重领；不拼接两份资产。回退须保留schema9双槽原文与迁移前备份，停止写者，再恢复匹配旧程序的旧备份；旧程序不能直接降级写schema9，旧备份不含迁移后的进度。

## 验证交接

Round 1补充：永久引用对应命令仍在窗口时，须与预期命令type、成功结果和resultRef一致；同快照保留的相关账本还核引用、领域seq、reason及可证明金额（混售允许包含普通物，不能以单件R等同整批总额）。已裁剪证据不要求补回，合法售空不撤销completed。首次06及成功结束页持续核writer/当前首果事实，失效即撤回05停点并作废旧计时回调；恢复后重新核资格再续06，演出不改变资产。手册replay仍为显式故事样例。新增`StoryPlayer.syncFacts()`供Game状态通知同步，view、手动翻镜、隐藏恢复及定时回调使用相同资格规则。

`first-repair-118`自然账与混售/旧凭据；`first-repair-boundaries-118`价格/跨轮/窗口/上界；`first-repair-saves-118`严格解码/迁移原文/备份失败/恢复及合法导出；`first-repair-transactions-118`11类事务×fail/unknown未写/已写/失权接管；`ui-first-repair-118`原生App可信handler与确认取消。既有经营回归显式使用历史夹具或完成真实首修，生产默认仍required。

合法required与legacy完整导出示例由上述保存测试验证，并随作者本地交付保存在`.local/exports-118/{required,legacy}.json`；包含校验和及完整payload，不是手写片段。固定SHA/tree、检查exit、原日志和源码/dist散列见`.local/RESULT-118.md`。故障为MemoryStorage，UI为happy-dom；1280/640/390、真实Web Locks/后台/焦点/长金额、最终美术/音频和双模型审查由统筹后置，不能用技术测试替代。
