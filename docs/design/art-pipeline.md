# R5 美术资源对接协议

状态：2026-10-21。适用：`feat/r5-slice`（PR #48）与后续 R6/R7。目标：让美术 Agent 不必等所有细节定稿，先交付可接入的分层资源；代码侧始终有占位与回退。

## 1. 角色与分支

| 角色 | 负责 | 不负责 |
| --- | --- | --- |
| 美术 Agent | 场景、机台、角色、图案、UI 材质、状态变体、manifest | 规则、数值、订单/客户状态、DOM 结构 |
| 集成（本项目） | 资产接入、`assetUrl()`/CSS、锚点/点击区、截图反馈 | 重画资产、改业务规则 |
| UI/系统 | 状态与数据接口、热点、文案叠层 | 把文字/按钮烘进图 |

分支建议：
- 美术：`art/r5-assets`，只改 `assets/plan-art/r5/**` 与 `manifest.json`。
- 集成：`feat/r5-slice`，接资产并保持 `data-testid`/点击区。

## 2. 交付批次

先交 **P0 可接入包**，不要等所有细节：

1. 1280×800 日常场景底图（分层：背景 / 机台 / 工作台 / 柜台 / 前景光效）。
2. 机台：柜体底图、24 格灯轨道、按钮台、中央屏、投币口、取果口、铭牌。
3. 8 个水果图案（苹果 / 橘子 / 木瓜 / 梨 / 西瓜 / 葡萄 / 桃 / 火龙果）。
4. 阿荣背身/侧背。
5. 手机、水果筐、账本/纸张 UI 9-slice。
6. 5—8 位街坊剪影（老陈/小满/梁叔/万利/阿芬/阿琴/周伯/阿海）。

第二批：客人上门/机台升级/阶段达成变体；第三批：材质细节、动效、缺口回退。

## 3. 目录与命名

```text
assets/plan-art/r5/
  manifest.json
  scene/repair-shop-daily.webp
  scene/repair-shop-customer.webp
  machine/cabinet-base.webp
  machine/lamp-ring.svg
  machine/button-panel.webp
  machine/screen-idle.webp
  machine/tray.webp
  symbols/symbol-apple.svg
  symbols/symbol-orange.svg
  ...
  characters/rong-back.webp
  customers/customer-old-chen.webp
  ui/panel-paper.webp
  ui/button-start-normal.webp
  ui/button-start-disabled.webp
  fx/light-warm.webp
```

规则：
- 文件名只用英文小写、连字符；状态后缀 `.idle`/`.spin`/`.result`/`.upgrade`。
- 机台与场景共用同一套部件；不要做两套互不对应的机台。
- 文字不烘焙；招牌/铭牌用独立短字或 UI 文本。
- 透明图保留安全边距；锚点写进 manifest，不靠猜。

## 4. Manifest 契约

美术 Agent 必须同时交付 `manifest.json`。示例：

```json
{
  "version": 1,
  "batch": "r5-p0",
  "canvas": { "w": 1280, "h": 800 },
  "assets": [
    {
      "id": "scene-bg-daily",
      "file": "scene/repair-shop-daily.webp",
      "kind": "image",
      "w": 2560,
      "h": 1600,
      "displayW": 1280,
      "displayH": 800,
      "anchor": "top-left",
      "layer": "background",
      "states": ["daily"],
      "textBaked": false
    },
    {
      "id": "machine-base",
      "file": "machine/cabinet-base.webp",
      "kind": "image",
      "w": 720,
      "h": 1120,
      "displayW": 360,
      "displayH": 560,
      "anchor": "bottom-center",
      "layer": "machine",
      "states": ["idle", "spin", "result", "upgrade"],
      "textBaked": false
    },
    {
      "id": "lamp-ring",
      "file": "machine/lamp-ring.svg",
      "kind": "vector",
      "w": 360,
      "h": 560,
      "anchor": "bottom-center",
      "layer": "machine-ui",
      "positions": ["P01", "P02", "…", "P24"],
      "states": ["idle", "spin", "result"],
      "textBaked": false
    }
  ]
}
```

字段要求：
- `id`：代码引用 ID，必须稳定；不要用中文或空格。
- `file`：相对 `assets/plan-art/r5/`。
- `w/h`：原始像素；`displayW/displayH`：1280×800 下的建议显示尺寸。
- `anchor`：`top-left` / `center` / `bottom-center` 等；角色/机台必须写。
- `layer`：`background` / `machine` / `machine-ui` / `character` / `counter` / `foreground` / `fx`。
- `states`：`daily` / `customer` / `upgrade` / `stage1` / `idle` / `spin` / `result` 等。
- `positions`：24 灯轨道建议给 `P01…P24`，代码再做真实灯位映射。
- `textBaked`：必须为 `false`；如为 `true` 需说明原因并单独标记。

## 5. 机台关键约束

- **24 格闭合跑灯轨道**：7×7 外圈，上 7、右 5、下 7、左 5 = 24；四角只算一次；中央 5×5 是空出的中心区，不是 25 个水果单元。
- **8 图案**：苹果/橘子/木瓜/梨/西瓜/葡萄/桃/火龙果；保留玩法 ID，视觉替换不改奖励映射。
- **中央屏 / 灯盘**：不要空棕色板；要有可读状态位置。
- **按钮台 / 投币口 / 取果口 / 铭牌**：可分层替换，文字由 UI 叠层。
- **状态**：待机、跑灯、停灯结果、组件改装生效、升级/调校、低资金/不可用；表现只消费系统结果。

## 6. 材质与细碎设计

先做 **style tile**，锁定材质语言，再做量产：

- 木材：旧木纹、边缘磨损、暖褐色；512×512 可平铺。
- 金属：旧白/蓝色烤漆、掉漆边、螺钉；512×512。
- 纸张：账本/便签/价签，浅黄、红线和折痕；512×512 或 9-slice。
- 玻璃/塑料：手机屏、灯罩、果筐；半透明高光。
- 水果：统一描边/高光方向；不要只靠颜色区分。

材质图不承载文字、金额、按钮文案；UI 负责可读性。

## 7. 接入流程

1. 美术 Agent 交付 P0 包 + manifest + 1280×800 预览图。
2. 集成方将资源放入 `assets/plan-art/r5/`，更新 `assets.ts` 的 ID 映射。
3. 只替换视觉/CSS，保留 DOM 结构、`data-testid`、`data-action`、点击区、焦点顺序。
4. 用 Playwright 在 1280×800、200% 缩放、减少动态下截图；对照 manifest 的锚点/尺寸/遮挡。
5. 把截图和差异清单回给美术 Agent；一轮只改一批，不同时改布局与资产。
6. 缺图/加载失败保留 CSS/文字回退，不阻塞操作。

## 8. 验收清单

- 1280×800 下先认出旧水果机与修理铺；机台、手机、水果筐、工作台、门口客人可定位。
- 近景可数清 24 灯；8 水果可区分；中心不是水果矩阵。
- 场景与近景机台共用同一套柜体/灯位/图案/改装部件。
- 文字、金额、按钮、灯格、果体、遮挡层可独立替换。
- 日常/客人/升级/阶段达成四变体共用相机与锚点。
- 没有欠租/父亲/旧街机厅/朋友角色；没有伪造奖励或成功率。
- 资产本地、无外部 URL；隐私参考图不入 Git。

## 9. 给美术 Agent 的第一条请求

> 先交 R5 P0 可接入包：1280×800 日常场景、蓝白旧机台（24 格跑灯轨道 + 8 图案 + 中央屏/按钮台/投币口/取果口/铭牌）、阿荣背身、手机/果筐/纸张 UI、5—8 位街坊剪影。请同时提供 manifest.json 与 1280×800 预览图；文字不烘焙。先做 blockout + 材质 style tile，不必等最终细节。
