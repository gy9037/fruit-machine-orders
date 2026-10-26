# M1 技术方案与工程约束

日期：2026-10-19。负责人：技术方案（Claude）。状态：规划稿，不是实现授权；尚无游戏代码、依赖安装、构建或测试结果。

本文回答“用什么建、状态怎么存、规则在哪一层实现、怎么测”。规则以 `01-system.md`（#4）为准，数值以 `02-economy.md` 与其 `config.json`（#5）为准，界面以 `03-ui-ux.md`（#6）为准，资源以 `04-art.md`（#7）为准。本文只定义承载这些规则的结构；凡需要上述文档提供内容的位置，标注 **「依赖 #N，待对齐」**，不自行补规则或数值。

状态标签沿用 `_brief.md` 第 4 节：`[已确认]`、`[项目决定]`、`[提案]`、`[项目设定]`、`[未知]`、`[待验证]`。本文中的 `[项目决定]` 均为技术层决定，用户或统筹确认前可调整。

---

## 1. 范围与不做什么

### 1.1 本文覆盖

平台与技术栈、目录结构、领域核心架构（命令／状态转移／事件）、数据模型、随机数、时钟与计时、配置表、存档、测试分层、调试工具、工程里程碑、风险，以及与 #4—#7 的接口缺口。

### 1.2 明确不引入

| 项目 | 决定 | 标签 |
| --- | --- | --- |
| 后端服务、数据库、API | 不引入；纯静态站点 | [项目决定]（浏览器桌面已确认，纯静态是技术选型） |
| 账号、登录、云存档、跨设备同步 | 不引入；仅本机 localStorage，外加手动导出／导入 JSON | [项目决定] |
| 付费、广告、内购、遥测上报 | 不引入；试玩记录靠导出存档与人工记录 | [项目决定] |
| 运行时 CDN、外部字体、外部图片、统计脚本 | 不引入；所有资源随构建产物离线可用 | [项目决定] |
| UI 框架（React／Vue 等）、游戏引擎（Phaser／Pixi） | 首阶段不引入；DOM＋CSS＋SVG | [项目决定] |
| 手机竖屏适配 | 不做；桌面 1280×800 优先 | [已确认] |
| 水果保质期／腐坏、保鲜组件、多数值机型切换 | 不实现，也不预留可见入口；数据模型不加相关字段 | [已确认] |
| 部署到公网 | 本文不涉及；如需发布试玩包，按规范另行取得授权 | [项目决定] |

### 1.3 本文不解决

- 任何游戏规则、价格、概率、倍率、耗时、上限的取值（见 #4／#5）。
- 界面布局、文案、动画节奏（见 #6／#7）。
- 试玩招募、通过标准（见 `05-acceptance-playtest.md`）。

---

## 2. 平台与技术栈

| 项目 | 选择 | 标签 | 理由 |
| --- | --- | --- | --- |
| 目标环境 | 桌面 Chrome／Edge 最近两个大版本为主，Firefox／Safari 最近版本尽量可用 | [项目决定] | 试玩 3—5 人，桌面浏览器最易分发 |
| 视口 | 设计基准 1280×800；最低支持 1280×800；低于此尺寸显示提示或允许纵向滚动，不承诺双栏布局；更大窗口居中＋等比留白，不重排 | [项目决定]，布局细节依赖 #6 | 与已确认的桌面优先一致；1024×720 不作为验收尺寸 |
| 语言 | TypeScript（`strict: true`，`noUncheckedIndexedAccess: true`） | [项目决定] | 规则多、状态复杂，类型约束减少腐败 |
| 构建 | Vite（静态产物 `dist/`，`base: './'` 以便本地直接打开或任意静态托管） | [项目决定] | |
| 渲染 | 原生 DOM＋CSS；跑灯机台用 SVG 或 CSS Grid＋class 切换；动画用 CSS transition／Web Animations API＋`requestAnimationFrame` | [项目决定] | 依赖最少；跑灯本质是 24 格高亮切换，不需要 Canvas 引擎 |
| 测试 | Vitest（单元／集成），`fast-check`（属性测试），`happy-dom`（存档与 UI 冒烟测试的 DOM／localStorage 环境） | [项目决定] | |
| 端到端 | 首阶段不强制；如人工冒烟不足，再引入 Playwright（单独 Issue，需批准新依赖） | [提案] | 控制依赖 |
| 代码风格 | ESLint（typescript-eslint）＋Prettier；或仅 `tsc --noEmit`＋Prettier | [提案] | 以最少配置为准，实现首个 Issue 时定 |
| 包管理 | npm，提交 `package-lock.json`；Node LTS（≥20），在 `.nvmrc` 固定 | [项目决定] | |

**运行时依赖目标为 0。** 开发依赖限于：`vite`、`typescript`、`vitest`、`fast-check`、`happy-dom`，以及可选的 lint／format 工具。新增任何依赖需在 PR 中说明用途与替代方案。

### 2.1 本地运行与构建

```bash
npm ci               # 安装锁定版本
npm run dev          # Vite 开发服务器，http://localhost:5173
npm run test         # vitest run（领域＋存档＋属性测试）
npm run test:watch
npm run typecheck    # tsc --noEmit
npm run build        # 产出 dist/，纯静态
npm run preview      # 本地预览构建产物
npm run check        # typecheck + test + build，PR 前必跑
```

试玩分发：`dist/` 目录压缩包或任意静态托管均可运行；不依赖网络。是否允许双击 `index.html`（`file://`）运行需在 T1 实测：ES module 在 `file://` 下多数浏览器受限，若受限则提供 `npm run preview` 或一个零依赖的本地静态服务说明。**[待验证]**

---

## 3. 目录结构

```text
/
├─ index.html
├─ package.json / package-lock.json / tsconfig.json / vite.config.ts / .nvmrc
├─ config/
│  └─ m1.config.json          # 由 #5 提供，进入版本管理；构建时打包
├─ src/
│  ├─ domain/                 # 纯领域核心：无 DOM、无 localStorage、无 Date.now、无 Math.random
│  │  ├─ types.ts             # GameState、实体、ID 类型
│  │  ├─ commands.ts          # Command 联合类型
│  │  ├─ events.ts            # DomainEvent 联合类型（供 UI 播动画、日志）
│  │  ├─ errors.ts            # 命令拒绝原因
│  │  ├─ reducer.ts           # apply(state, cmd, ctx) 总入口
│  │  ├─ machine/             # 下注、跑灯结果、原玩法结算、奖励换算
│  │  ├─ orders/              # 订单池补充、接取、拒绝、交付、超时
│  │  ├─ boxes/               # 买箱、内容生成、逐件揭晓
│  │  ├─ components/          # 安装／卸下、修正层
│  │  ├─ economy/             # 回收／出售、资金与冻结、账本
│  │  ├─ time/                # 计时推进 tick 与暂停策略
│  │  ├─ rng.ts               # 可序列化种子 PRNG
│  │  ├─ invariants.ts        # 不变量检查
│  │  └─ config/              # 配置类型、校验、默认值来源说明
│  ├─ persistence/            # 存档适配器、信封、校验和、迁移、多标签锁
│  │  ├─ storage.ts           # StorageAdapter 接口 + localStorage / 内存实现
│  │  ├─ envelope.ts
│  │  ├─ migrations/          # v1→v2 …
│  │  └─ saveService.ts       # 保存时机、双槽写入、加载与恢复
│  ├─ app/                    # 应用层：Store、时钟驱动、命令派发、自动保存
│  │  ├─ store.ts
│  │  ├─ clock.ts             # Clock 接口 + 浏览器实现
│  │  └─ lifecycle.ts         # visibilitychange / pagehide / 多标签
│  ├─ ui/                     # 只读 state + 派发命令；不 import domain 内部模块的写函数
│  │  ├─ views/               # 机台、订单板、仓库、工作台、箱子揭晓……（依赖 #6）
│  │  ├─ anim/                # 跑灯、揭晓动画（时长依赖 #6／#7）
│  │  └─ debug/               # 调试面板（仅 debug 构建或 ?debug=1）
│  └─ main.ts
├─ public/assets/             # 由 #7 提供的 SVG／PNG／字体，全部本地文件
├─ tests/
│  ├─ domain/                 # 单元＋表驱动结算用例
│  ├─ property/               # fast-check 属性测试
│  ├─ persistence/            # 存档、迁移、损坏恢复
│  ├─ scenarios/              # 命令序列集成测试（假时钟、固定种子）
│  └─ fixtures/               # 存档样本（含各版本）、配置样本
└─ docs/plan/06-tech.md
```

依赖方向固定为 `ui → app → domain`，`app → persistence → domain(types)`。`domain` 不得 import 其他层。由 lint 规则或一个简单的导入检查测试保证。**[项目决定]**

---

## 4. 架构：纯领域核心＋命令

### 4.1 核心原则 [项目决定]

1. **单一状态树**：全部可持久化游戏状态是一个可 JSON 序列化的 `GameState`（不含函数、类实例、`Map`、`Date`、`undefined` 字段）。
2. **唯一写入口**：状态只能通过 `apply(state, command, ctx)` 产生新状态。UI 不直接修改状态，也不调用领域内部的写函数。
3. **纯函数**：`apply` 不读时间、不读随机源、不访问存储。时间以命令参数传入（`Tick` 的 `deltaMs`），随机数状态在 `GameState.rng` 中随状态一起前进。
4. **结果先定、表现后播**：凡含随机的操作（开奖、开箱），在命令执行瞬间确定全部结果并写入状态；动画只是读取已定结果的表现。刷新页面不能重抽。
5. **拒绝而非修正**：非法命令返回带原因的拒绝，不改状态，不做“自动截断到可用值”之类的隐式修正。
6. **整数运算**：所有资金、数量、权重、毫秒计时为整数。见第 7 节。

### 4.2 接口

```ts
// src/domain/reducer.ts
export interface ApplyContext {
  config: GameConfig;        // 已校验、只读
}

export type ApplyResult =
  | { ok: true;  state: GameState; events: DomainEvent[] }
  | { ok: false; reason: RejectReason; detail?: string };

export function apply(state: GameState, cmd: Command, ctx: ApplyContext): ApplyResult;
```

```ts
// src/app/store.ts（应用层，非纯）
interface Store {
  getState(): Readonly<GameState>;
  dispatch(cmd: Command): ApplyResult;       // apply → 候选状态 → 持久化提交 → 发布 → 通知订阅者
  subscribe(fn: (s: GameState, ev: DomainEvent[]) => void): () => void;
}
```

**提交点**：`apply` 只产生候选状态，不直接替换内存。`persist(candidate)` 返回 `committed | rejected | unknown`；只有 `committed` 才发布给订阅者并报告成功，`rejected` 保留旧状态并显示失败，`unknown` 进入只读核对（先读双槽，按 §8.4 判定是否已提交）。UI 不能先看到新状态再回滚。

UI 渲染只依赖 `getState()` 与派生选择器（`selectors.ts`，纯函数，如“可用资金”“某订单是否可交付”“当前每注费用”）。选择器是 UI 查询规则结果的唯一途径，避免 UI 重新实现规则。

### 4.3 命令清单（初版）

命令名为技术层占位；每条的前置条件、效果、失败处理以 #4 为准。**依赖 #4，待对齐。**

**请求身份**：命令 ID 格式为 `${sessionId}:${seq}`，`sessionId` 在新游戏时生成并持久化，`seq` 单调递增。`GameState.lastCommandSeq` 记录已接受的最大 seq；`processedCommands` 保存最近 500 条 `{ commandId, type, seq, paramsHash, resultCode, resultRef }`。`dispatch` 规则：

1. `seq > lastCommandSeq` 且不在表内 → 正常执行；成功后写表并更新 `lastCommandSeq`。
2. ID 在表内且 `paramsHash` 相同 → 返回原结果，不重新 apply、不耗 RNG、不扣款。
3. ID 在表内但 `paramsHash` 不同 → 拒绝（同一 ID 不能换参数）。
4. `seq ≤ lastCommandSeq` 但不在表内 → 视为已淘汰的旧请求，拒绝 `E_EXPIRED_COMMAND`，绝不重新执行；UI 显示“请求已过期，请核对账本”，可按 `resultRef` 查最近记录，查不到则要求玩家发起新交易。
5. 领域拒绝也消耗序号并写入 `resultCode:'rejected'`；重试同 ID 返回同一拒绝，不重新校验成新交易。
6. 请求的 `sessionId` 必须等于当前 `GameState.sessionId`；否则拒绝 `E_WRONG_SESSION`。`seq` 必须是非负安全整数；`paramsHash` 覆盖命令类型与规范化参数。
7. 表与状态在同一存档中原子提交；刷新后继续用同一 `sessionId` 和 `lastCommandSeq + 1`。`unknown` 只进入核对，不当作成功或终态拒绝。
8. 共用记账容量（#121）：先按 2—3 查表重放（不递增任何计数）；新命令成功需 `state.seq`、`stats.commandsApplied` 各 +1 后仍为安全整数，记录领域拒绝需 `state.seq`、`stats.commandsRejected` 各 +1 后仍为安全整数，只核对该路径实际增长的字段。不足时返回 `E_COUNTER_EXHAUSTED`（`recorded:false`、`replayed:false`）：不消耗序号、不写命令表、不改状态、不发布事件、不保存，也不再记一次拒绝；同 ID 再试仍是新的容量检查。内部计时推进同样要求 `state.seq + 1` 安全，否则整次不采纳、失败上传，命令前结清失败时不执行该命令、不分配新身份。身份分配器的下一序号越出安全整数时不给身份（已分配未提交的合法身份仍可提交）。不钳制、不归零、不清历史、不自动新开；耗尽后提示“当前操作无法提交，可导出原档”（无关路径可能仍可提交），不承诺可继续经营；UI 试算在下一身份不安全时直接给同一容量提示，领域对外来非法序号仍拒 `E_INVALID_SEQ`。

`spinId`／`boxId` 继续作为领域操作 ID，不能替代 `commandId`。测试至少覆盖：同 ID 重放、同 ID 异参、跨 500 条淘汰后重放、刷新后重放、新 ID 合法再交易。

**到期优先**：应用层在派发任何玩家写命令前，先把有效时间推进到命令时点并结清到期；若订单在此时点归零，先结算 expired，再执行或拒绝该命令。交付／取消不能抢在到期前成功。命令队列串行执行，同一时点多命令按入队顺序处理。

| 命令 | 参数 | 领域效果概要 | 规则来源 |
| --- | --- | --- | --- |
| `SetBet` | `symbol, amount` | 修改待开奖押分（不扣款） | 8 图案分别押分 [已确认]；单项范围 S1 为 1—50，采用与否依赖 #4 |
| `ClearBets` | — | 清空押分 | 依赖 #6 |
| `StartSpin` | — | 校验可用资金 ≥ 本局费用 → 扣款 → 用 RNG 确定跑灯结果与结算 → 写入 `pendingSpin` | [已确认] 先付费再开奖；费用口径含组件修正，依赖 #4／#5 |
| `CompleteSpin` | `spinId` | 动画结束后发放 `pendingSpin` 中已定的水果，清空 `pendingSpin` | [已确认] 动画播放完成后发放 |
| `SellFruit` | `fruit, qty` | 按回收价换资金 | [已确认] 有基础回收价；价格依赖 #5 |
| `SellItem` | `itemId` | 旧版按品质表 100% 出售杂物／组件 | 旧品质表配置由开关控制；目录版（m1-economy-3）关闭，拒绝 `E_ITEM_CHANNEL_CLOSED`。物品改经 `SellBuyback`（#115 周期收购）或 `SellLowPrice`（DR-012）出售 [已确认] |
| `SellLowPrice` | `itemIds` | 仓库物品按基础价 × 3/5 成交，整笔校验 | [已确认] 2026-10-25 低价兜售，[DR-012](../decisions/DR-012-低价兜售常设渠道.md)；账本 `sell_item`，refId `lowprice:` |
| `AcceptOrder` | `orderId` | 待接 → 履约中；冻结赔偿 | 接取 [已确认]；R3 已确认冻结 |
| `RejectOrder` | `orderId` | 从待接池移除，无惩罚 | [已确认] |
| `CancelOrder` | `orderId` | 已接取消 | **[未知]**，依赖 #4；未定前不开放 |
| `DeliverOrder` | `orderId` | 一次交齐：扣库存／物品，发报酬，解冻 | 一次交齐 [已确认]；报酬口径依赖 #4／#5 |
| `BuyBox` | `boxTypeId` | 扣款 → RNG 生成内容（数量、占格、品质、物品）→ 进入搜箱 | 内容先定为 [项目决定]；规则依赖 #4／#5 |
| `AdvanceReveal` / 由 `Tick` 推进 | — | 逐件揭晓，品质决定耗时 | 耗时依赖 #5 |
| `SkipReveal` | — | 是否允许跳过 **[未知]**，依赖 #4／#6 | |
| `CollectBox` | `boxId` | 揭晓完成后物品入库 | 依赖 #4（是否需要手动收取） |
| `InstallComponent` | `itemId, slot` | 安装到槽位 | R2 已确认三槽 |
| `UninstallComponent` | `slot` | 卸下回库存 | R2 已确认 |
| `Tick` | `deltaMs, online: boolean` | 推进各计时器（订单补充、已接订单、揭晓） | 见第 6 节 |
| `ClaimRecovery` | — | 低资金恢复 | R4：系统推荐 A 简单校准（补足最低一注、无欠款、60 秒冷却）；B 垫付台账留后续，A 下 `recoveryOutstanding` 恒为 0 |

**开奖期间可做什么**：系统 §2.3 已定义白名单——跑灯中只允许 CompleteSpin、Tick、只读导航／帮助／声音设置；禁止下注、再启动、接／拒／交／取消、回收、买箱、改装、领取周转。技术上由 `pendingSpin !== null` 时的命令白名单实现，白名单写入配置或规则表，不在 UI 中硬编码。

### 4.4 领域事件

`apply` 返回的事件只用于表现与日志，不参与状态推导。示例：`BetPlaced`、`SpinResolved{stops, payouts}`、`FruitGranted`、`OrderOffered`、`OrderAccepted`、`OrderDelivered`、`OrderExpired{penalty}`、`BoxOpened{layout}`、`ItemRevealed{index, quality}`、`ComponentInstalled`、`FundsChanged{delta, reason}`。UI 根据事件触发动画和提示；刷新后 UI 只依据状态重建画面，不重放事件。

---

## 5. 数据模型

以下为字段骨架与约束。类型名为技术约定；**取值、枚举成员、上限全部来自 #4／#5**。

### 5.1 顶层状态

```ts
interface GameState {
  schemaVersion: number;          // 存档结构版本，见 §8.5
  sessionId: string;              // 新游戏生成的命令会话 ID；与 commandId 前缀一致
  configId: string;               // 使用的配置表 id + 版本，如 "m1@0.3.0"
  rng: RngState;                  // §7.2
  seq: number;                    // 已执行命令计数，单调递增，用于存档新旧比较与调试
  lastCommandSeq: number;         // 本 sessionId 已接受的最大命令序号；淘汰后拒绝旧 ID
  wallet: Wallet;
  inventory: Inventory;
  machine: MachineState;
  orders: OrderBoard;
  boxes: BoxSession | null;       // 当前搜箱会话；系统已定同时最多一个
  timers: TimerState;
  ledger: LedgerEntry[];          // 环形账本，保留最近 N 条（N 为技术设定，默认 500）
  processedCommands: ProcessedCommand[]; // 最近 500 条命令 ID → 结果，幂等重试
  stats: Stats;                   // 试玩用计数：开奖次数、订单成败数等
  flags: { debugTainted: boolean };
}

interface ProcessedCommand {
  commandId: string;              // `${sessionId}:${seq}`
  type: string;
  seq: number;
  paramsHash: string;             // 同 ID 换参数必须拒绝
  resultCode: 'ok' | 'rejected' | 'unknown';
  resultRef?: string;             // 账本／交易记录引用
}
```

### 5.2 资金

```ts
interface Wallet {
  cash: Money;      // 总资金（含冻结部分）
  frozen: Money;    // 冻结资金；若 R3 不采用冻结，恒为 0
  recoveryOutstanding: Money; // R4：A 简单校准恒为 0；B 垫付台账的未偿余额
}
type Money = number;  // 非负安全整数，单位为“资金最小单位”，名称见 #5
// 派生：available = cash - frozen
```

不变量：`0 ≤ frozen ≤ cash`；`cash`、`frozen`、`recoveryOutstanding` 为 `Number.isSafeInteger`。不支持负资金或欠款字段；若 #4 选择 R3 的“欠款”方案，需新增 `debt` 字段与迁移，届时另开 Issue。**[项目决定]，依赖 R3 结论。** R4 的 A 方案（系统推荐）下 `recoveryOutstanding` 恒为 0；B 方案（#5 当前模拟）才使用未偿台账。

账本：每次资金变动写 `LedgerEntry { seq, delta, reason, refId }`，`reason ∈ bet | spin_payout_cash(若有) | sell_fruit | sell_item | order_reward | order_penalty | freeze | unfreeze | box_purchase | recovery | debug`。调试与属性测试用“期初资金＋Σdelta＝当前资金”核对（账本截断时以截断点快照为期初）。

### 5.3 库存与物品

```ts
interface Inventory {
  fruits: Record<FruitId, number>;       // 可堆叠，整数 ≥0；水果无个体差异（当前无保质期）
  remainders: Record<FruitId, Money>;    // 奖励尾数，0 ≤ remainder < 该水果单价；不能交订单
  items: Record<ItemId, ItemInstance>;   // 杂物、组件：每件唯一实例
}
interface ItemInstance {
  id: ItemId;                 // 由 RNG 外的单调计数生成，如 "it_000123"
  defId: string;              // 指向配置中的物品定义
  quality: QualityId;         // 品质枚举依赖 #5
  location: 'warehouse' | 'installed' | 'box';
  slot?: SlotId;              // location === 'installed' 时
  source: { kind: 'box'; boxId: string };
}
```

“同一件物品不能重复使用”通过**唯一实例＋唯一位置**保证：一件物品在任一时刻只处于一个 `location`；交付、出售后从 `items` 删除。属性测试验证无重复 id、无悬空槽位引用。奖励尾数按水果独立保存，回收尾数是单独命令，不能与整枚水果或订单需求混用。

仓库容量 **[未知]**（是否采用拼格容量未定）。模型预留 `config.warehouse`：未配置时不限容量；若 #4 采用格子容量，需新增占格字段与放置算法，作为单独 Issue。

**库存来源**：系统推荐允许接单前已有库存交付；技术按可替代计数模型实现。若用户改选“只有接单后获得的水果才能交付”，计数模型不够，需要批次或标记；T3 开工前必须确认。当前仍以系统推荐为准。

### 5.4 机台与组件

```ts
interface MachineState {
  machineId: string;                         // 首阶段仅一台基础机型
  bets: Record<SymbolId, number>;            // 当前押分，8 个图案
  slots: Record<SlotId, ItemId | null>;      // 组件槽；3 个可替换槽已确认
  pendingSpin: PendingSpin | null;
  lastSpin: SpinRecord | null;               // 供界面显示上局结果
}
interface PendingSpin {
  spinId: string;
  cost: Money;                               // 实际已扣款
  betSnapshot: Record<SymbolId, number>;     // 本局押分快照
  configId: string;                          // 本局使用的配置版本
  componentSnapshot: ItemId[];               // 本局生效组件实例
  stops: CellIndex[];                        // 本局点亮停留的格子（含送灯）
  base: BasePayout[];                        // 原玩法层得分：每个命中格的 symbol × 押分 × 倍率
  valueAfterModifiers: Record<FruitId, Money>; // 奖励价值修正后、铸造前（含旧尾数）
  fruitGrant: Record<FruitId, number>;       // 最终发放的整数枚数
  newRemainders: Record<FruitId, Money>;     // 本局完成后的尾数
  modifiersApplied: AppliedModifier[];       // 记录哪些组件改变了什么
}
```

`CompleteSpin` 只使用 `PendingSpin` 内已保存的下注、配置、组件、价值、枚数和尾数，不读当前配置或当前槽位；因此刷新、改配置、卸组件后补发仍得到同一结果。测试固定输入至少覆盖：旧尾数非零、增产组件、配置版本变化后恢复、重复 CompleteSpin。

### 5.5 订单

```ts
type OrderStatus = 'offered' | 'active' | 'delivered' | 'expired' | 'rejected' | 'cancelled';
interface Order {
  id: string;
  templateId: string;
  status: OrderStatus;
  demands: Demand[];             // 水果数量和／或物品定义；由 #4/#5 定义需求类型
  reward: Money;                 // 已含货款的总报酬；成功交付时一次性支付
  penalty: Money;                // 冻结赔偿；失败或取消时扣一次
  durationMs: number;            // 履约期限
  remainingMs: number | null;    // active 时有效；只在 Tick 中按规则减少
  frozenAmount: Money;           // R3 采用冻结时 = penalty，否则 0
}
interface OrderBoard {
  offered: OrderId[];            // 待接池，长度 ≤ {{ORDER_POOL_CAP}}
  active: OrderId[];             // 履约中；上限 {{ORDER_ACTIVE_CAP}}
  byId: Record<OrderId, Order>;
  history: OrderId[];            // 终态订单保留最近 N 条供界面与试玩记录
}
```

状态转移（终态不可再变）：

```text
          (补单计时到点且 offered < CAP)
                     │
                     ▼
               ┌──────────┐  RejectOrder（无惩罚）  ┌──────────┐
               │ offered  │ ───────────────────────▶│ rejected │
               └────┬─────┘                         └──────────┘
        AcceptOrder │  （R3 推荐冻结：available ≥ penalty + reserve 才可接）
                    ▼
               ┌──────────┐  DeliverOrder（一次交齐）┌───────────┐
               │  active  │ ───────────────────────▶│ delivered │
               └────┬─────┘                         └───────────┘
                    │ remainingMs 归零（仅 Tick 推进）
                    ├──────────────────────────────▶ expired（惩罚一次）
                    │ CancelOrder（罚没全部冻结）
                    └──────────────────────────────▶ cancelled
```

- 待接订单 M1 不过期（系统 §5.1）；拒绝后等下一补单时点，不立即替补。
- 应用层在每条玩家命令前先推进有效时间并结清到期：若 `remainingMs` 在该段归零，先置 `expired`，再拒绝 `DeliverOrder`／`CancelOrder`；恰在截止点提交也失败。只有严格早于截止且库存齐全才成功。同一有效时点多命令按队列序号串行，不能靠先派发交付抢过到期。
- 失败／取消只结算一次；终态不可重入，库存完整保留，不记欠款。

### 5.6 箱子与搜箱

```ts
interface BoxSession {
  boxId: string;
  boxTypeId: string;
  pricePaid: Money;
  layout: { w: number; h: number };               // 显示用网格，依赖 #6
  entries: BoxEntry[];                            // 购买时一次性生成并定序
  revealIndex: number;                            // 下一件待揭晓的序号
  revealElapsedMs: number;                        // 当前件已累计的揭晓时间
  status: 'revealing' | 'done';
}
interface BoxEntry {
  itemId: ItemId;                                 // 对应 inventory.items 中 location='box' 的实例
  cells: { x: number; y: number; w: number; h: number };
  revealMs: number;                               // 由品质→耗时表决定，依赖 #5
}
```

- 购买瞬间生成全部内容：物品数量、占格、品质、具体物品、揭晓顺序。玩家先看到数量与占格（[已确认] 表现），逐件揭晓只推进 `revealIndex`。
- 搜索顺序 M1 固定按生成顺序；系统 §6.2 不提供点击指定下一件。未来若开放，新增命令不能改变已生成内容。
- 揭晓进度在页面隐藏／离线时不推进，返回后从当前件累计进度继续（系统 §6.3）；存在未完成搜箱任务时订单计时暂停，整箱入库后恢复。

### 5.7 配置表

```ts
interface GameConfig {
  id: string; version: string;
  currency: { name: string };                         // 资金名称，依赖 #5
  machine: {
    symbols: SymbolDef[];                             // 8 个图案，含对应水果映射（见 01/02）
    cells: CellDef[];                                 // 外圈格子布局与每格图案／倍率（见 01/02）
    betRange: { min: number; max: number; step: number };
    stopWeights: WeightTable;                         // 停格权重，[项目设定]，必须带来源说明
    specials: SpecialRuleDef[];                       // M1 为空；特殊奖未启用（系统 §3.4）
    scoreToFruit: ConversionRule;                     // 得分→水果数量的换算与取整（见 02 §2.3）
  };
  fruits: FruitDef[];                                 // 含基础回收价
  orders: { poolCap: number; refillIntervalMs: number; refillCount: number; templates: OrderTemplate[] };
  boxes: BoxTypeDef[];                                // 价格、物品数量分布、品质分布、掉落表
  qualities: QualityDef[];                            // 含揭晓耗时
  items: ItemDef[];                                   // 杂物／组件定义、出售价
  components: { slots: SlotDef[]; stacking: 'unique_by_def' | 'stack' };   // R2 已确认
  timerPolicy: TimerPolicy;                           // §6.2
  features: { freezePenalty: boolean; sellItemChannel: boolean; cancelActiveOrder: boolean; warehouseCap: number | null };
  recovery: { mode: 'A' | 'B'; threshold: Money; target: Money; cooldownMs: number; withholdBp: number; blockSpending: string[]; includeInstalled: boolean };
  startingState: { cash: Money; fruits?: Record<FruitId, number> };
  provenance: Record<string, string>;                 // 字段路径 → 来源标签与说明，如 "machine.cells[*].multiplier": "S1 说明书 / [已确认] BAR"
}
```

- 配置由 #5 提供的 `config.json` 转为 `config/m1.config.json`；字段名与 #4 的 `{{占位符}}` 一一对应。集成时已核对 42 个占位符，`COMPONENT_INSTALL_FEE` 已补入配置。
- **扁平→嵌套适配**：`config.json.params` 是唯一源，构建时由 `config/adapter.ts` 生成 `GameConfig`，不手工复制数值。映射至少包括：`SLOT_TABLE`→`machine.cells`；`SYMBOL_FRUIT_MAP`／`FRUIT_PRICES`→`machine.symbols`／`fruits`；`PROFILE_TABLE`／`DEFAULT_PROFILE`→`machine.stopWeights`；`ORDER_*`／`ORDER_TIERS`→`orders`；`BOX_TYPES`／`QUALITY_TABLE`→`boxes`／`qualities`；`COMPONENTS`／`COMPONENT_*`→`components`；`NORMAL_RECYCLE_ENABLED`→`features.sellItemChannel`；`WAREHOUSE_CAP`→`features.warehouseCap`；`RECOVERY_*`→`recovery`（A 模式：`mode:'A'`、`target=MIN_BET×BET_COIN_MINOR`、`cooldownMs=60000`、`withholdBp=0`、`blockSpending=[]`；B 的 1200／180s／50% 字段保留但 A 不读取）；`source_policy`／各字段 `source`→`provenance`。订单里的 `junk_gray`／`junk_green` 映射为 `items` 中 `kind:'junk'`、`quality:'gray'/'green'` 的定义，不另造货币或第二套模板。适配器测试必须逐字段比对源 JSON，禁止默认值兜底。
- **单位与 ID 示例**：`ORDER_REFILL_SECONDS×1000`→`orders.refillIntervalMs`；`ORDER_TIERS[].deadline_seconds×1000`→`templates[].durationMs`；`reward_bp`／`bond_bp`／`COMPONENT_*_BP`÷10000→比例；金额字段保持最小单位；`QUALITY_TABLE[].reveal_seconds×1000`→`qualities[].revealMs`；`START_CASH`→`startingState.cash`；`ORDER_*_PAUSE_CONTEXTS`→`timerPolicy`；`RECOVERY_THRESHOLD`／`RECOVERY_TARGET` 保持最小单位。持久化只存英文稳定 ID（slot／fruit／quality／component／template），中文标签只用于显示；适配器输出快照测试锁定这组换算。
- 加载时运行手写校验器：类型、整数性、范围、引用完整性（订单需求引用的水果存在、掉落表引用的物品存在）、权重和 > 0、`provenance` 覆盖所有概率与倍率字段。校验失败时游戏不启动并显示错误，不使用“默认值兜底”。**[项目决定]**
- 配置中的概率、倍率必须在 `provenance` 中标记 `[项目设定]` 或来源；构建时测试检查缺失项。这是“不得把项目设定称为原厂参数”的工程保证。

---

## 6. 时钟与计时

### 6.1 时钟注入

```ts
interface Clock { monotonicMs(): number; }          // 浏览器实现：performance.now()
```

- 领域层不读时钟。应用层每帧（`requestAnimationFrame`）或每 250 ms（`setInterval`，页面可见时）计算 `delta = now - last`，派发 `Tick{deltaMs, online}`。
- 不使用 `Date.now()` 推进游戏计时，避免用户改系统时间影响订单。`Date.now()` 只用于存档元数据 `savedAt` 的展示。**[项目决定]**
- **单次 delta 上限**：`deltaMs` 截断为 `MAX_TICK_MS`（技术设定，默认 1000 ms）。浏览器后台节流、系统睡眠、断点调试造成的大间隔不会被计入，等价于“离线暂停”。**[项目决定]**

### 6.2 暂停策略表

每个计时器是否推进由一张策略表决定，策略取值来自 #4，技术层只执行：

| 计时器 | 在线、空闲 | 开奖动画中 | 搜箱／逐件揭晓中 | 其他界面（仓库、改装） | 离线 |
| --- | --- | --- | --- | --- | --- |
| 已接订单倒计时 | 推进 [已确认] | **推进**（开奖动画不暂停，系统 §5.4） | **暂停 [已确认]** | **推进**（系统 §5.4） | **暂停 [已确认]** |
| 补单计时 | 推进 [已确认] | **推进**（开奖动画不暂停，系统 §5.1） | **暂停**（系统 §5.1） | **推进**（系统 §5.1） | **暂停**（系统 §5.1，离线不补单） |
| 揭晓计时 | — | — | 推进（可见）；隐藏暂停（系统 §6.3） | 推进（可见）；隐藏暂停 | 暂停（系统 §9.4） |

```ts
type TimerContext = 'idle' | 'spinning' | 'searching' | 'otherScreen' | 'offline';
interface TimerPolicy {
  activeOrders: Record<TimerContext, boolean>;
  refill:       Record<TimerContext, boolean>;
  reveal:       Record<TimerContext, boolean>;
}
```

`Tick` 的上下文由领域状态推导（`pendingSpin`、`boxes.status`）与应用层传入的 `online`、`screen` 共同决定。系统 §5.4／§9.3 已定义 `otherScreen` 继续计时；`screen` 仅用于区分搜箱页与隐藏状态，不用于暂停其他页面。

**开奖逻辑段**：从 `StartSpin` 成功到 `CompleteSpin` 提交，用于发放已定奖励；`spinning` 不是暂停任务，订单／补单照常推进。减少动态、离页、动画失败时立即 `CompleteSpin`，仍用已保存的 `PendingSpin` 发放；不得等 `animationend` 才发奖。

### 6.3 “离线”的技术定义 [已确认]

以下任一情况视为离线：页面未打开；`document.visibilityState === 'hidden'`（切到其他标签或最小化）；单次 delta 超过 `MAX_TICK_MS` 的部分。返回后从存档或内存中的 `remainingMs` 继续。

理由：后台标签的定时器会被浏览器节流到 ≥1 s 甚至冻结，若把后台算作在线，计时将不可预测；以“可见即在线”最可解释。代价：玩家切走标签会暂停订单，等于可以“暂停”履约期限。系统 §9.4 推荐接受这一取舍；若用户要求后台继续，需要改用墙钟差并定义作弊边界。

### 6.4 补单计时

`timers.refillElapsedMs` 累加；达到 `refillIntervalMs` 时，若 `offered.length < poolCap`，补充 `min(refillCount, poolCap - offered.length)` 张，并从 `refillElapsedMs` 扣除一个周期（保留跨点余时），继续处理剩余周期；若一次 Tick 内补满，停止并把 `refillElapsedMs` 清零。若 Tick 开始时池已满，直接清零并停止，不积攒欠额。示例：未满、累计 89.9 秒，Tick 250ms 后补一次，仍应保留 150ms；满池停留到 84 秒才空出一位，应从空位时点重新累计完整 90 秒，不按固定全局周期补。单次 `Tick` 的 delta 有上限，不会出现一次补多轮的跳变。

---

## 7. 随机数与数值精度

### 7.1 整数规则 [项目决定]

- 资金、数量、权重、毫秒全部为整数。禁止在状态中出现浮点。
- 倍率为整数（S1 倍率均为整数）。若 #5 需要非整数系数（如组件“产量 +20%”、得分→水果换算），在配置中以分数 `{num, den}` 表示，计算时 `floor(a * num / den)` 或 #5 指定的取整方式，并在领域层集中于一个 `scale(value, ratio, rounding)` 函数。**取整方向（向下／四舍五入／余数累积）依赖 #4／#5。**
- 每个入口校验 `Number.isSafeInteger`；中间乘积超过 `2^53` 的风险在当前量级下不现实，但校验器对配置上限做乘积检查。

### 7.2 PRNG

- 算法：`sfc32`（128 位状态，4 个 uint32），实现约 15 行，无依赖。状态以 `[a, b, c, d]` 数组存入 `GameState.rng`，随存档保存。**[项目决定]**
- 初始种子：新游戏时由 `crypto.getRandomValues` 生成（应用层），通过 `NewGame{seed}` 命令传入；调试面板可指定种子。
- 取整数：`nextInt(n)` 用拒绝采样消除取模偏差；加权抽取 `pickWeighted(table)` 基于整数权重累加和。
- **固定调用顺序**：每个命令内抽取顺序写死在代码中并由测试锁定（同种子同命令序列 → 同结果的快照测试）。修改抽取顺序视为破坏性变更，需在 PR 说明。
- 刷新防重抽：随机结果在命令执行时写入状态并保存；RNG 状态同时前进并保存。重载后不会得到新结果。

### 7.3 开奖结算管线

开奖结果与原玩法的边界通过**分层管线**显式记录 **[项目决定]**；每层的具体规则依赖 #4／#5：

```text
1. 费用层     cost = Σ bets[symbol] × 单位押分价格        ← 原玩法；单位价格依赖 #5
              + 组件费用修正（记录到 modifiersApplied） ← 项目扩展层
2. 落点层     stops = 按 stopWeights 抽取（+ 特殊奖送灯） ← [项目设定] 权重；M1 不启用特殊奖（系统 §3.4）
              组件“倾向”修正若作用于此层，必须记录修正前后权重 ← 系统 §7.4 推荐 A：允许并记录；B 则禁用
3. 原玩法得分 base[i] = bets[symbol(stop_i)] × multiplier(stop_i) ← [已确认] 原玩法；倍率见 #5/S1
4. 奖励价值修正 value = floor(base[i] × SCORE_VALUE_MINOR × Y / 10000) + 该水果旧尾数 ← 组件增产作用于价值
5. 水果铸造   quantity, newRemainder = divmod(value, 该水果基础价) ← 项目适配；整数枚＋尾数
6. 发放       CompleteSpin 时入库
```

`SpinRecord` 保存每层的输入输出，供调试面板与测试核对“原玩法层结果未被改动”。原玩法层（2 的基础权重、3）在代码中独立函数实现，组件修正只能在 1、2、4 层以显式修正记录进入；系统 §7.4 推荐 A 允许修正第 2 层，但必须记录基础权重与生效权重；B 方案则只允许 1、4 层。**不得先铸造成整数水果再乘增产系数**；必须先改奖励价值，再按水果单价除出整枚与尾数（系统 §3.3、经济 §2.3）。

---

## 8. 存档

### 8.1 存储位置与键 [项目决定]

| 键 | 内容 |
| --- | --- |
| `fmo:v1:slotA`、`fmo:v1:slotB` | 双槽存档信封（交替写入） |
| `fmo:v1:head` | `{ slot: 'A' \| 'B', seq }` 最新槽指针（加速加载，非权威） |
| `fmo:v1:corrupt:<时间戳>` | 加载失败的原始文本备份（最多保留 3 份） |
| `fmo:v1:settings` | 音量等非游戏状态，与存档分离 |

前缀 `fmo` 避免与同源其他页面冲突。多标签写权由 Web Locks 提供，不使用 localStorage 心跳锁。仅本机浏览器；清除站点数据会丢档，界面需提示并提供导出。

### 8.2 存档信封

```ts
interface SaveEnvelope {
  format: 'fmo-save';
  schemaVersion: number;      // GameState 结构版本
  gameVersion: string;        // package.json version
  configId: string;           // 存档时的配置版本
  seq: number;                // 保存序号，每次成功提交 +1；独立于 state.seq（DR-007）
  writerId: string;           // 写者会话标识（DR-007／§8.6）
  writerGeneration: number;   // 写者代次，用于拒绝陈旧写者
  savedAt: number;            // Date.now()，仅展示
  checksum: string;           // payload 字符串的 FNV-1a 32 位或 CRC32（十六进制）
  payload: string;            // JSON.stringify(GameState)
}
```

校验和只用于发现截断与意外损坏，不用于防篡改（单机、无排行，不做反作弊）。**[项目决定]**

### 8.3 保存时机 [项目决定]

1. 每个改变状态的玩家命令成功后（同一帧内多个命令合并为一次写入）。尤其是 `StartSpin`、`BuyBox`：先保存已扣款＋已定结果，再播动画。
2. 计时推进中每 5 s 保存一次（`Tick` 本身不触发即时保存）。
3. `visibilitychange → hidden` 与 `pagehide` 时立即同步保存。
4. 订单状态因计时变化（补单、超时）时立即保存。

崩溃或强关未触发 `pagehide` 时，最多丢失约 5 s 的计时推进；恢复时订单剩余时间略多于实际，偏向玩家。玩家命令不丢失（命令后立即保存）。

### 8.4 原子写入与加载

写入（提交协议）：

```text
1. env = 构建信封（seq = 上次保存序号 + 1）
2. 目标槽 = 上次成功写入槽（currentSlot）的另一槽；head 只作提示（DR-007）
3. setItem(目标槽, JSON.stringify(env))          // 单键写入在 localStorage 中是原子的
4. 回读目标槽并校验 format/checksum/seq（始终执行，不只调试）
5. 目标槽有效 → 该候选状态已提交：发布内存状态并通知订阅者
6. setItem(head, {slot: 目标槽, seq})            // 仅加速指针，best-effort
   - head 失败只提示“下次启动会扫描双槽”，不回滚已提交状态
7. 目标槽写入抛错 → 不发布；立即回读目标槽：
   - 已是完整的新 seq → 视为已提交，按 5 处理
   - 仍是旧内容／不可读 → 保留旧内存，显示“保存失败”，禁止继续经济写操作
8. 目标槽写入结果未知且回读也不确定 → 进入只读恢复，不重试写入、不回滚、不抽新随机
```

**单写者**：同一标签内所有写入串行；跨标签用会话级 `fmo:writer` Web Locks 所有权（§8.6）。每笔提交只检查当前仍持有写者锁，普通保存不释放；只有关闭、刷新或主动交接时释放。锁内不得等待用户输入。

加载：

```text
1. 读取 slotA、slotB，各自解析并校验 format、checksum、schemaVersion ≤ 当前
2. 迁移到当前 schemaVersion（§8.5）
3. 对迁移后的 state 跑不变量检查（§9.2）
4. 选择通过检查且 seq 最大的槽；head 只作提示
5. 两槽都失败 → 原文写入 corrupt 备份 → 显示恢复界面：导出原文 / 导入存档 / 开始新游戏（需二次确认）
6. 只有一槽有效 → 使用它，并显示“已从备份槽恢复，可能损失最近一次保存”；不静默当作正常
   坏槽原文须先写入 corrupt 备份并回读确认，或已由本次加载经回读确认的迁移前原档备份（含两槽原文）替代；两者都未确认
   （写失败、结果未知、回读不一致）时写者不认领、不写槽（下一次写入的目标正是坏槽），沿用 migration-backup-failed 保护态：
   可重试备份或导出两槽原文，刷新或接管时重新尝试（#121 S3）。迁移前原档备份与导入前备份共用三份轮换，长期保留请导出。
   持续配额不足时页内重试不一定成功，只能先导出原文再另行排障
```

`pendingSpin` 存在时加载：直接执行 `CompleteSpin`（发放已定水果）后进入正常界面，不重播动画（或按 #6 规定播放简化结果提示）。`boxes.status === 'revealing'` 时恢复到搜箱界面，从 `revealIndex` 与 `revealElapsedMs` 继续。

### 8.5 版本迁移

- `schemaVersion` 从 1 开始。结构变更时 +1，并在 `persistence/migrations/` 新增 `vN_to_vN+1(raw: unknown): unknown` 纯函数；加载时顺序执行。
- 每个版本在 `tests/fixtures/saves/` 保留至少一个样本存档；迁移测试必须把所有历史样本迁移到当前版本并通过不变量检查。
- 读到 `schemaVersion` 高于当前（降级）时拒绝加载，提示更新，不覆盖存档。
- **配置变更与存档**：`configId` 变化不改结构，但可能使存档中的 `defId`、`templateId` 失效。加载时检查引用完整性；失效引用按迁移规则处理（例如把未知物品折算为出售价）。首阶段试玩中途改配置时，需在 PR 中写明对已有存档的影响。

### 8.6 多标签 [项目决定]

**会话级单写者所有权，不用心跳猜测。** 启动时用 `navigator.locks.request('fmo:writer', { mode: 'exclusive', ifAvailable: true }, ...)` 申请写者锁：

- 拿到锁的标签是唯一写者；锁**持有到页面关闭、刷新或主动交接**，不是每笔保存后释放。所有命令、候选计算、持久化和发布都在该所有权下执行。
- 没拿到锁的标签进入只读：可浏览，不能下注、买箱、交单、回收、改装或领取周转；显示当前是只读副本。
- **接管**：只读标签通过 `BroadcastChannel('fmo:writer')` 发送接管请求；写者先保存、释放锁并转为只读，请求方取得锁后重新加载最新双槽再写。写者无响应时，请求方保持只读；M1 不做强制抢占。
- **不支持 Web Locks**：所有标签只读，提示使用支持 Web Locks 的桌面 Chrome／Edge 或只开一个标签；不提供“第一标签可写”的不可靠判定。
- 存档信封写入 `writerId` 与 `writerGeneration`；提交时若发现当前所有权代次不匹配，拒绝候选并进入只读核对。旧标签不得用旧内存覆盖。
- 测试覆盖：同时启动两标签、只读请求接管、写者保存后交接、旧标签恢复后提交、锁内崩溃、Web Locks 不可用。

### 8.7 导出／导入

设置页提供导出当前存档为 `.json` 文件、从文件导入（走同一校验与迁移流程，导入前自动备份当前存档到导出下载）。用于试玩问题复现与设备迁移。调试修改过的存档 `flags.debugTainted = true`，导出文件中可见，避免把作弊存档当作试玩数据。

---

## 9. 测试策略

### 9.1 分层

| 层级 | 工具 | 覆盖 | 输入来源 |
| --- | --- | --- | --- |
| L1 单元 | Vitest | PRNG 分布与确定性、整数换算、加权抽取、各命令前置条件与拒绝原因、选择器 | 手写 |
| L2 表驱动规则用例 | Vitest `test.each` | 开奖结算（押分 × 倍率 → 水果）、订单交付／超时结算、箱子内容到入库、组件修正前后 | **#4 验收用例与 #5 结算案例，逐条引用条款编号** |
| L3 属性测试 | fast-check | 随机命令序列下不变量始终成立（§9.2）；序列化往返等价；同种子同序列结果相同 | 生成器 |
| L4 场景集成 | Vitest＋假时钟 | 完整循环：下注 → 发水果 → 接单 → 交付 → 买箱 → 揭晓 → 安装 → 再开奖；离线／搜箱暂停；刷新恢复 | 固定种子＋脚本 |
| L5 存档 | Vitest＋happy-dom／内存 StorageAdapter | 双槽写入、写入中途失败、损坏一槽／两槽、配额不足、迁移、降级拒绝、多标签锁 | fixtures |
| L6 配置校验 | Vitest | `m1.config.json` 通过校验；`provenance` 覆盖所有概率／倍率字段；引用完整 | 真实配置 |
| L7 UI 冒烟 | happy-dom（或后续 Playwright） | 视图只读状态、按钮派发正确命令、禁用态与选择器一致 | 少量 |
| L8 人工试玩验收 | 人工＋调试面板 | 动画、手感、可理解性、平衡、趣味 | `05-acceptance-playtest.md` |

L1—L6 在 `npm run check` 中运行；PR 必须通过。L8 不能用 L1—L7 替代，测试通过不等于“好玩”或“平衡”。

### 9.2 不变量（属性测试与运行时检查共用 `invariants.ts`）

1. `cash`、`frozen` 为非负安全整数，`frozen ≤ cash`。
2. `frozen = Σ active 订单的 frozenAmount`（R3 不采用时两边恒为 0）。
3. 所有水果数量为非负整数。
4. 每个 `ItemInstance` 的 id 唯一；`location='installed'` 的物品恰好被一个槽引用，槽引用的物品都存在且为组件；`location='box'` 的物品都在当前 `BoxSession.entries` 中。
5. `orders.offered.length ≤ poolCap`；每个订单 id 恰在一个列表中，且列表与 `status` 一致；终态订单不可再变。
6. `active` 订单 `0 ≤ remainingMs ≤ durationMs`。
7. 资金守恒：期初资金＋账本 Σdelta＝当前 `cash`；每条之后的余额（期初＋前缀 Σdelta）也是非负安全整数（#121：满账本截断把首条前缀并入期初；首条被截前缀之后余额越界时，下一笔记账会写出重载被拒的期初。其他越界位置未必立即写坏，一律按“不对应逐步合法余额”拒载）。收入命令在到账后现金或关联计数越出安全整数时整笔拒绝；救济领取的 `itemsSold`／`recoveryClaims`／`recoveryGranted` 同口径，客户单交付后客户 `fulfillment.deliveredOrders` 还不得超过 `counters.order`（加载约束不变，只在命令侧拒绝）。
8. 物品守恒（可选）：开箱产出数＝现存＋已出售＋已交付＋已消耗的计数（由 `stats` 维护）。
9. `pendingSpin` 存在时其 `cost` 已计入账本，且水果尚未入库。
10. 序列化往返：`parse(stringify(state))` 深等于 `state`。

运行时：开发与调试构建在每次 `dispatch` 后执行不变量检查，失败即抛错并在调试面板高亮；生产构建只在加载存档时检查。

### 9.3 关键规则 → 测试层级对照

| 关键规则 | 来源 | 主要测试层 |
| --- | --- | --- |
| 先扣款后开奖；资金不足拒绝 | [已确认] | L1、L2、L3（不变量 1、7） |
| 命中已押图案按押分 × 倍率计奖，换成对应水果 | [已确认] 玩法／换算依赖 #4/#5 | L2（逐图案、多押、未押命中、送灯） |
| BAR 25／50／100 | [已确认] | L2、L6 |
| 动画结束后发放；刷新不重抽、不丢奖 | [已确认]／[项目决定] | L4、L5 |
| 待接池上限只算待接 | [已确认] | L1、L3（不变量 5）、L4 |
| 拒绝未接无惩罚 | [已确认] | L1、L2 |
| 一次交齐；不足拒绝；同一物品不重复使用 | [已确认] | L2、L3（不变量 3、4） |
| 超时惩罚；只结算一次 | 惩罚 [已确认]／口径依赖 #4 | L2、L4 |
| 离线暂停已接订单 | [已确认] | L4（假时钟＋`online=false`）、L5（存档恢复后剩余时间不变） |
| 搜箱／揭晓不消耗履约期限 | [已确认] | L4 |
| 箱子内容购买时确定、逐件按品质耗时揭晓 | 表现 [已确认]／耗时依赖 #5 | L1、L4、L5（中途刷新） |
| 不能直接购买升级道具 | [已确认] | L1（无购买组件命令）、L6（商店配置无组件条目） |
| 组件修正被记录，原玩法层不被改动 | [项目决定]，依赖 #4 | L2（对比 `base` 与修正后结果） |
| 冻结赔偿（R3） | [已确认] | L2、L3（不变量 2） |
| 存档损坏恢复、迁移 | [项目决定] | L5 |
| 无原厂概率冒充 | [已确认] 约束 | L6（`provenance` 检查） |

### 9.4 统计性检查

PRNG 与停格权重做卡方或频率容差测试（固定种子，10^5 次抽取，频率与权重比误差在设定容差内）。这只验证“代码按配置抽取”，**不验证配置本身是否合理**；平衡由 #5 的模拟与试玩负责。领域核心可被 `tools/economy-sim/` 直接 import 复用，避免模拟器和游戏实现两套规则。**[提案]，需与 #5 对齐模拟器语言与入口。**

---

## 10. 调试工具

入口：`npm run dev` 默认启用；构建产物中 `?debug=1` 启用只读部分，作弊功能仅在 `import.meta.env.DEV` 或 `VITE_DEBUG_CHEATS=1` 构建中存在。**[项目决定]**

| 功能 | 只读／修改 | 说明 |
| --- | --- | --- |
| 状态查看器 | 只读 | JSON 树、不变量检查结果、最近账本与事件 |
| 当前种子与 RNG 状态 | 只读 | 用于复现 |
| 新游戏并指定种子 | 修改 | 固定随机复现问题 |
| 时间倍率 ×1／×10／×60、暂停、单步 Tick | 修改 | 测订单计时与揭晓；倍率作用于应用层 delta，仍经 `MAX_TICK_MS` 截断后多次派发 |
| 强制下一局停格 | 修改 | 用于验收结算用例；标记 `debugTainted` |
| 增减资金、发放水果／物品 | 修改 | 走 `Debug*` 命令，写账本 `reason='debug'`，标记 `debugTainted` |
| 生成指定订单／箱子 | 修改 | 同上 |
| 命令录制与回放 | 只读＋导出 | 导出 `{seed, configId, commands[]}`，测试中可回放为 L4 用例 |
| 导出／导入存档 | — | 同 §8.7 |

调试命令也通过 `apply`，保证不变量仍受检查。

---

## 11. 外部资源与离线约束

- 所有图片、SVG、字体、音效放在 `public/assets/` 或 `src/` 内，随构建打包；禁止运行时请求外部域名。构建后用测试扫描 `dist/` 中的 `http(s)://` 引用（允许白名单为空）。**[项目决定]**
- 字体：仅使用可再分发授权（如 OFL）的字体文件，或系统字体栈；授权文件随资源保存。具体字体依赖 #7。
- 资源清单由 #7 提供（文件名、尺寸、九宫格、状态、动画时长）；代码按清单名引用，缺失资源在开发构建中显示占位块并在控制台告警。
- 不使用参考照片或任何外部抓取图片作为游戏资源；参考照片只存于 `.local/`。
- 公共仓库、测试 fixtures、导出样本只使用虚构数值与公开规则。

---

## 12. 工程里程碑

每个里程碑对应一个或多个 Issue → 短分支 → PR。顺序按依赖排列；“前置”列出必须先完成的规划文档。任务拆分与验收口径见 [08-implementation.md](08-implementation.md)，T 编号一一对应。

| 编号 | 内容 | 前置 | 完成标准（可核对） |
| --- | --- | --- | --- |
| T0 | 工程骨架：Vite＋TS＋Vitest＋fast-check，`npm run check`，目录与分层导入检查，空白 1280×800 画面 | 本文 | `npm ci && npm run check` 通过；`dist/` 无外部 URL |
| T1 | 领域基础：`GameState`、`apply`、PRNG、整数工具、不变量、内存存档适配器、配置加载与校验（用虚构样例配置） | T0 | L1、L3（不变量、往返、确定性）通过 |
| T2 | 水果机：押分、`StartSpin`／`CompleteSpin`、分层结算管线、回收 | T1；#4 开奖规则、#5 倍率／权重／换算 | L2 开奖用例全部来自 #4／#5 并通过 |
| T3 | 订单：补单、接取、拒绝、交付、超时、计时策略表 | T1；#4 订单规则与计时边界、R3；#5 订单参数 | L2、L4 订单与计时场景通过 |
| T4 | 箱子与组件：买箱、内容生成、逐件揭晓、安装／卸下、修正层 | T2；#4 箱子规则、R2；#5 掉落与耗时 | L2、L4（含揭晓中刷新）通过 |
| T5 | 存档：双槽、信封、保存时机、加载恢复、迁移框架、多标签锁、导出导入 | T1（可与 T2—T4 并行） | L5 全部通过；人工验证刷新／关标签／切标签 |
| T6 | UI：机台跑灯、订单板、仓库、工作台、搜箱界面、调试面板 | T2—T4 的选择器；#6 线框与状态；#7 资源 | L7 冒烟；人工走完整循环 |
| T7 | 试玩包：真实 M1 配置、构建、离线自检、试玩说明、存档导出流程 | T2—T6；#5 定稿配置；`05` 试玩方案 | 全部自动测试通过；在两台不同机器的 Chrome／Edge 上完成一次完整循环人工检查 |

T5 与 T2—T4 可并行；T6 可在 T2 后以占位资源先行。规则未定（R2／R3／R4、出售渠道、取消订单）的部分由 `features` 开关隔离，开关关闭时相关命令被拒绝、界面不显示入口，不阻塞其他里程碑。

---

## 13. 风险与对策

| 风险 | 影响 | 对策 | 剩余风险 |
| --- | --- | --- | --- |
| 浏览器后台节流／冻结计时器 | 订单计时不可预测 | 以可见性定义在线；`MAX_TICK_MS` 截断；用单调时钟 | 玩家可切标签“暂停”订单，是规则取舍，交 #4 |
| 系统睡眠、改系统时间 | 计时跳变 | 不用墙钟推进；delta 截断 | 无 |
| 浮点误差 | 资金／数量出现小数或累计偏差 | 全整数；奖励价值向下取整，水果用整数除法＋尾数；校验器拒绝非整数 | 逐层取整规则见 01 §3.3／02 §2.3 |
| 状态腐败（重复物品、负资金、悬空引用） | 经济被破坏，存档不可用 | 单一写入口、不变量（开发构建每命令检查）、属性测试、加载时检查 | 不变量覆盖不到的规则缺口 |
| 刷新重抽／动画中关闭丢奖 | 可刷结果或损失 | 结果先定并保存；`pendingSpin` 加载时补发 | 依赖 #4 确认开奖中可操作范围 |
| localStorage 被清除、隐私模式、配额不足 | 丢档或无法保存 | 双槽、失败横幅、导出功能、启动时检测可写性并提示 | 用户清站点数据仍会丢档 |
| 多标签覆盖 | 回档或物品复制 | 会话级 Web Locks 单写者；不支持时所有标签只读 | 锁内崩溃由浏览器释放；需测试接管时序 |
| 存档兼容 | 改结构或配置后旧档不可用 | `schemaVersion`＋迁移链＋fixtures 测试；`configId` 引用检查 | 试玩期频繁改配置时需人工评估影响 |
| 资源版权 | 发布受阻 | 只用 #7 自制或可再分发授权资源；离线扫描；不入库参考照片 | 依赖 #7 授权记录 |
| 规则未定导致返工 | T3／T4 延误 | `features` 开关；批次库存等结构性问题在 T3 前确认 | 若 #4 选择欠款或拼格仓库，需额外 Issue |
| 原厂参数被误称 | 违反项目约束 | 配置 `provenance` 强制标注；界面／文档不写“原厂概率” | 无 |
| 动画与结算不同步 | 显示与实际不符 | UI 只读 `pendingSpin`，动画终点由已定 `stops` 计算 | 动画实现细节依赖 #6／#7 |

---

## 14. 依赖与缺口

### 14.1 需要系统策划（#4，`01-system.md`）提供

1. 押分规则：单项押分范围（S1 为 1—50）、单位押分价格口径、是否必须至少押一项。
2. 开奖：外圈格子布局与每格图案、是否采用“再一次”送灯及送灯数量规则、其他特殊奖采用与否；多个命中格的合并方式。
3. 得分→水果换算规则与取整；非水果图标（BAR、双七、双子星、铃铛等）对应水果。
4. 开奖期间命令白名单：系统 §2.3 已定义，技术上按 `pendingSpin` 白名单实现。
5. 订单：需求类型（仅水果／含杂物）、报酬口径、惩罚口径、待接订单是否过期、履约中是否限额、已接取消（`CancelOrder`）、超时与交付的边界判定、补单在池满时的计时行为、余数处理。
6. **已有库存能否用于交付**——决定库存采用计数还是批次模型，T3 前必须确定。
7. 计时策略表（§6.2）中所有 [未知] 单元格，以及“离线＝页面不可见”是否接受（§6.3）。
8. 箱子：是否同时只能有一个搜箱会话、能否跳过／加速揭晓、能否指定搜索顺序、离开搜箱界面时揭晓是否继续、揭晓完成后是否手动收取。
9. R2 组件槽位与叠加；组件允许修正结算管线的哪几层（§7.3）。
10. R3 冻结赔偿或欠款；R4 恢复机制；普通出售渠道是否存在及出售对象。（出售渠道已定：目录版为周期收购＋低价兜售，见 §4.3 命令清单与 [DR-012](../decisions/DR-012-低价兜售常设渠道.md)。）
11. 仓库容量与是否拼格。
12. 每条规则的验收用例（含前后资金／库存／订单状态），技术直接转为 L2 表驱动测试。

### 14.2 需要数值策划（#5，`02-economy.md`／`config.json`）提供

1. 符合 §5.7 结构的 `config.json`，字段名与 #4 占位符一致；每个概率、倍率、价格字段在 `provenance` 中有来源标签。
2. 停格权重表（[项目设定]）、倍率表（BAR 25／50／100 [已确认]，其余标注来源）。
3. 水果回收价、杂物／组件出售价、箱价、掉落表、品质分布、品质→揭晓耗时。
4. 订单模板、`poolCap`、补单间隔与数量、履约期限、报酬与惩罚。
5. 初始资金与初始库存；资金名称（统一单位）。
6. 若需要分数系数，给出取整方式。
7. 与 §9.4 对齐：模拟器是否复用领域核心；若用其他语言，需提供同一组结算样例做交叉核对。

### 14.3 需要 UI／UX（#6，`03-ui-ux.md`）提供

1. 各界面与 `TimerContext` 的对应（哪些属于“其他界面”）。
2. 每个命令的入口、禁用态与拒绝原因文案（对应 `RejectReason` 枚举）。
3. 刷新后恢复 `pendingSpin`／搜箱的表现。
4. 保存失败、存档损坏、多标签只读、导出导入的界面与文案。
5. 箱子网格尺寸与占格显示规则。
6. 跑灯动画节奏（逐格速度、减速曲线）——只影响表现，不影响已定结果。

### 14.4 需要美术（#7，`04-art.md`）提供

资源清单（文件名、尺寸、格式、九宫格／锚点、状态、动画时长）、字体与授权记录；全部可本地打包。

### 14.5 对齐安排

本文起草时先于 #4—#7 定稿；2026-10-19 集成后，系统、数值、UI、美术文档均已存在，参数名、计时表、R3／R4、普通出售、搜箱与存档边界已在 00-overview 中对照。剩余 `[依赖 #N]` 标注表示需要用户确认的系统推荐或实现时再核对的接口，不表示文档缺失。

---

## 15. 示例：一次完整循环的状态变化（虚构数值）

以下数值全部为虚构，仅示意数据如何流动，**不是 M1 参数**，也不代表原机赔率。资金单位记作“单位”。

| 步骤 | 命令 | `cash` | `frozen` | 水果 | 物品 | 订单 | 备注 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 新游戏（种子 S） | 500 | 0 | — | — | offered: [O1] | |
| 1 | `SetBet(苹果, 2)`、`StartSpin` | 498 | 0 | — | — | | 扣费 2（虚构单价 1），`pendingSpin` 已定：停在苹果格；保存 |
| 2 | （刷新页面） | 498 | 0 | — | — | | 加载时发现 `pendingSpin`，执行 `CompleteSpin` |
| 3 | `CompleteSpin` | 498 | 0 | 苹果 10 | — | | 虚构：得分 2×5=10，换算 1 分＝1 个 |
| 4 | `AcceptOrder(O1)` | 498 | 30 | 苹果 10 | — | active: O1，剩余 60 000 ms | 若 R3 冻结；O1 需苹果 8、报酬 50、惩罚 30（虚构） |
| 5 | `Tick` ×20 s，页面隐藏 10 s | 498 | 30 | 苹果 10 | — | 剩余 40 000 ms | 隐藏期间 `online=false`，不扣时间 |
| 6 | `DeliverOrder(O1)` | 548 | 0 | 苹果 2 | — | delivered | 解冻 30，加报酬 50（报酬口径依赖 #4） |
| 7 | `BuyBox(普通箱)` | 448 | 0 | 苹果 2 | 3 件（location=box） | | 内容已定并保存；搜箱中订单计时暂停 |
| 8 | 揭晓完成、收取 | 448 | 0 | 苹果 2 | 杂物×2、组件×1 | | |
| 9 | `InstallComponent(组件, 槽1)` | 448 | 0 | 苹果 2 | 组件 location=installed | | 下一局结算管线记录修正 |

对应可写成 L4 场景测试：固定种子 S＋上述命令序列＋假时钟，断言每步后的状态与不变量。

---

## 16. 需要用户或统筹确认的技术决定

1. 不使用 UI 框架和游戏引擎，DOM＋CSS＋SVG 实现（§2）。
2. “离线”等于页面不可见，并截断单次过大的时间间隔（§6.3）。该规则会影响玩法，需要 #4 一起确认。
3. 开奖和开箱在付款时就确定结果并保存；刷新后补发，不重抽（§4.1、§8.4）。
4. 存档采用 localStorage 双槽、校验和、迁移链和多标签锁，并提供导出／导入（§8）。
5. 结算分层记录，组件修正只能以显式记录进入指定层（§7.3）。
6. 配置必须为概率和倍率字段标注来源，缺少标注时测试失败（§5.7、L6）。
