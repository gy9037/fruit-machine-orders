# R2 开发版 UI 的美术交接

状态：2026-10-20。开发版 UI 已冻结结构，**视觉为占位**；美术由独立会话处理，完成后再接回本项目。本文不授权修改规则、经济、RNG 或存档。

## 1. 当前状态

- 开发版 UI 文档：[ui-v1.md](ui-v1.md)。
- 占位标记：`data-art-placeholder="scene|cabinet|character"`；`src/ui/scene.css`、`src/ui/machine.css` 头部标注 `PLACEHOLDER ART`。
- 当前角色：`assets/plan-art/characters/rong-back-hair.svg`（背身、无帽、无正脸、非像素）；头像/独白使用通用剪影，不裁切角色脸。
- 当前机台：蓝/白柜体、黄色灯盘、橙色按钮台、红色启动；场景与机台页使用同一套视觉语言，但各自 CSS/结构仍有重复。
- 参考照片（只在本地，不入 Git）：
  - `.local/reviews/r2/ref-cabinet.png`：真实蓝白水果机柜体。
  - `.local/reviews/r2/ref-screen.png`：黄色灯盘与按钮台。
  - 当前截图：`.local/reviews/r2/scene-1280x800.png`、`machine-1280x800.png`、`machine-200pct.png`、`char-closeup.png`。
- Codex 视觉审查（本地）：`.local/reviews/r2/codex-review.md`、`codex-review2.md`。当前优先级：柜体几何（上箱体厚度、前伸斜面按钮台、蓝色下柜）、按钮台实体感、角色剪影/关节、灯盘中心与图形密度。

## 2. 美术方向（已定）

- 90 年代街机厅、荣记游戏机、雨夜；C 的写实光影 + A 的荣记故事（DR-009）。
- 非像素：角色、机台、场景均为平滑插画/矢量；禁止 `image-rendering: pixelated`、方块角色、像素脸。
- 机台：参考照片的蓝/白金属柜、黄色灯盘、橙色按钮、红色启动、投币/取果/退币/钥匙孔、蓝色下柜；保留荣记标识。
- 角色：概念阶段以背身/侧背/三视图为主；**不做脸部特写**，避免恐怖谷；需要正脸时先交付三视图并由用户确认。
- 场景：暗青雨夜房间、钨丝暖光、霓虹、湿地反光；机台是主视觉，其他招牌/欠租单/父亲照片/旧机柜/柜台次之。
- 1280×800 主验收；文字不小于 11px（场景缩放后物理尺寸随浏览器缩放）。

## 3. 资产槽位

| 槽位 | 当前实现 | 尺寸/锚点 | 用途 | 备注 |
| --- | --- | --- | --- | --- |
| `scene-bg` | `.scene` CSS 背景/道具 | 1280×800，四边安全区 0 | 主画面房间、墙地、门口、霓虹、灯光 | 建议拆层：背景/光效/前景遮挡；不要烘焙文字 |
| `cabinet-scene` | `.sc-machine` CSS | 场景 300×560，脚底/底部中心 | 主画面实体机台 | 蓝白柜体、黄灯盘、橙按钮台、下柜；保留投币/取果/退币/钥匙孔/按钮台 |
| `cabinet-near` | `.mc-cabinet` CSS | 机台页约 640×700，底部中心 | 近景机台/操作台 | 与场景机台同一设计；按钮台前伸、有厚度/斜面 |
| `character-rong` | `rong-back-hair.svg` | 240×440，脚底中心 | 主画面、铭牌/独白 | 背身/侧背；三视图/姿势由美术会话补；不要正脸特写 |
| `symbols` | `assets/plan-art/symbols/*.svg` | 128×128，中心 | 24 灯、下注卡、库存 | 保持 8 图案与配置 ID；提高可辨识度/饱和色 |
| `ui-frame` | CSS | 9-slice/边框 | 抽屉、纸张、便签、结算/存货面板 | 90s 街机纸质/金属；不要遮挡文字 |
| `ledger-paper` | `ledger.css` 临时纸张 | 940×自适应 | 订单账本/库存账本 | 纸张纹理、红线、页签；文字由 HTML 叠层 |
| `crate/shelf` | CSS + `assets/plan-art` | 卡片/货架槽位 | 水果箱、杂物箱、组件架 | 保持卡片/按钮点击区域，不要把数据烘进图 |
| `shop/search bench` | `workshop.css` 临时木箱 | 抽屉内自适应 | 箱子商店、搜箱木箱/封条格 | 木纹/封条/揭晓状态；未揭晓格不能泄露物品 |
| `repair bench` | `workshop.css` 临时修机台 | 抽屉内自适应 | 三槽、候选挂板、安装对比 | F「赎回·修机」参考；保留槽位/按钮点击区域 |
| `tuned-light` | `.is-tuned` CSS | 机台柜体/灯盘 | 安装组件后的调校灯光 | 任一组件安装即亮；R6 可按具体组件细化 |
| `customers` | 霞姐/少年剪影 | 约 160×320，底部中心 | 门口、订单 | 剪影/背身；不做脸部特写 |
| `fx` | CSS 光效/雨/尘 | — | 霓虹、钨丝光、湿地、灰尘 | 可分层；减少动态时关闭 |

## 4. 交接约束

1. 只替换视觉资源/CSS，不改 `src/domain`、`src/persistence`、`src/app` 的规则、经济、RNG、存档或命令路径。
2. 保留现有 DOM 结构、`data-testid`、`data-action`、按钮/输入焦点顺序与点击区域；需要改结构时先在本项目另开 Issue。
3. 资产必须本地：放入 `assets/plan-art/**`，更新 `assets/plan-art/manifest.json`；不引入外部 URL。
4. 缺图/加载失败要有文字或色块回退（`assetUrl`/`img()`/`rongArt()`），不能阻塞操作。
5. 不把参考照片、真实场地照片、个人脸或凭据提交到 Git；参考照片只在 `.local/`。
6. 机台按钮/灯位/文字是游戏 UI，不是装饰图；不要把 24 灯/8 项下注/押分/启动烘成不可交互的位图。
7. 视觉里程碑由用户看图确认；代码合并仍按 DR-004 多模型审查；不启动 T7、外部试玩或支付。

## 5. 推荐交付顺序

1. 机台柜体（场景 + 近景共用设计）：轮廓、厚度、按钮台、下柜、蓝色/白色/黄色层级。
2. 灯盘与按钮台：24 灯位置、8 项下注、押分/启动/投币/取果；符号可辨识。
3. 角色三视图/背身与姿势：先背身/侧背，确认比例与关节；再做正脸。
4. 场景背景/光效/道具：房间、门口、霓虹、欠租单、父亲照片、旧机柜、柜台。
5. UI 纸张/面板/按钮材质与图标；最后做微动效和暗色/高对比适配。

## 6. 接入步骤（美术完成后）

1. 资产放入 `assets/plan-art/`，更新 manifest（id、文件、尺寸、锚点、替换说明）。
2. 在 `assets.ts` 增加资源 ID 映射；在 `scene.ts`/`machine.ts` 用 `img()`/`assetUrl()` 或 CSS 背景引用。
3. 替换 `scene.css`/`machine.css` 的占位样式；保留类名/布局/点击区域。
4. 运行 `npm run check`；用真实 Chromium 1280×800、200% 缩放和减少动态截图。
5. 先由 Codex/视觉审查对比参考图，再给用户看；用户确认后合并。

## 7. 新会话启动提示（复制）

```
接手水果机 M1 的美术方向。先读：
- docs/plan/rpg/art-handoff.md
- docs/plan/rpg/ui-v1.md
- docs/decisions/DR-009-RPG视觉基线.md
- .local/reviews/r2/codex-review2.md

参考图在 .local/reviews/r2/ref-cabinet.png、ref-screen.png；当前截图在 .local/reviews/r2/。
只做美术资源/CSS，不改领域/规则/经济/存档；非像素；本地资产；保留 data-testid/点击区域。
先出机台柜体（场景+近景共用）和角色背身/三视图；每步给 1280×800 截图和 Codex 对比结论。
```
