# 荣记修理铺 · v1.0 美术资源清单与规格
状态：2026-10-21。面向用户跟进美术 Agent；基于 main `05a8b84`、[art-spec](art-spec.md)、[art-pipeline](art-pipeline.md)、PR #46 的 v8 静态提案与当前 `src/ui` 实现整理。**本文只定义资产、尺寸、锚点、批次和验收，不改规则、数值、订单、客户或存档。**

约定：路径相对 `assets/plan-art/r5/`；`id` 稳定、全小写 ASCII；一件“逻辑资产”可含多个状态文件；`TL/C/BC` 为左上、中心、底中心；所有 `textBaked` 必须为 `false`。参考图只在 `.local/`，本文不嵌入、不复制、不提交。

> **批次口径**：本文 P0/P1/P2 是**美术交付批次**，不是试玩问题优先级（试玩也用 P0/P1），也与 `art-spec.md` §8.1 的 P0/P1 分类不同。版本计划与接入排期以本文 §1 为准；引用时写明“美术 P0/美术 P1”。

## 1. 批次与交付顺序
| 批次 | 目标 | 包含 | 不包含 | 出口条件 |
| --- | --- | --- | --- | --- |
| **P0** | 可接入核心包 | style tile、场景底图与核心道具、机台场景/近景、24 灯、8 图案、阿荣背身、5 位街坊、纸张/箱子/槽位、基础按钮图标、暖光 | 四变体完整状态、品质徽记、物品缩略图、手机 App、复杂动效 | 1280×800 能认出机台与修理铺；24 灯可数；8 水果可辨；缺图有回退 |
| **P1** | v1.0 必须 | 四变体、三方向改装层（场景+近景）、品质徽记、物品缩略图、手机社群四页签、账本/小票/目标条、前景遮挡、减少动态静态图 | P2 材质细化与循环动效 | v1.0 验收清单全过；手机页签依赖 v0.6 UI |
| **P2** | v1.1 再加 | 材质细纹、磨损/掉漆、灯带追帧、按钮按压帧、出果滚动帧、尘光循环、阶段光效 | 任何 v1.0 阻塞项 | v1.0 发布后再排；不进入本轮验收 |

交付顺序：**0** blockout + 5 张 style tile → **1** P0-A 机台/24 灯/8 图案 → **2** P0-B 场景/道具/阿荣/5 街坊 → **3** P0 接入、截图、差异清单 → **4** P1-A 四变体/改装层/品质/物品 → **5** P1-B 手机社群（等 v0.6）→ **6** P1-C 光效/遮挡/减少动态 → **7** P2（v1.0 后另开）。一轮只改一批，不同时改布局与资产。

### 1.1 接入现状（必须先知道）
- `src/ui/assets.ts` 当前只 glob `assets/plan-art/**/*.svg`；**P0 若交 WebP/PNG，集成侧必须先扩展 glob 与 ID 映射**，否则资源不会进构建。首批可先用 SVG blockout 验证槽位。
- `SYMBOL_ASSET` 仍把 `star` 指向 `symbol-twin-star`、`seven` 指向 `symbol-double-seven`；新资源建议用 `symbol-star`/`symbol-seven`，接入时保留一轮别名，不能直接删旧文件。
- `SYMBOL_NAMES` 仍显示“铃铛/双子星/双七/BAR”；美术只画梨/葡萄/桃/火龙果，**显示名称改文案是 UI 任务**，不是美术改规则。
- 当前场景仍残留“霞姐/房租/父亲照片/雨夜”旧叙事标记（`src/ui/views/scene.ts`、`scene.css`）；R5 分支已隐藏，P0 验收前以 R5 合并后的场景复核，旧标记不能带进截图。
- PR #46 的 v8 是**静态美术提案，未接入运行时**。当前近景仍是 640 宽柜体 + 操作区下注卡；v8 的 414 灯盘、500×104 正面下注窗、42×42 小按钮是目标方向，需另开 UI 接入任务。

## 2. 资产总表
列说明：`原始` 为母版像素，位图按 2 倍；`显示` 为 1280×800 下的 CSS 尺寸；`层` 使用 `bg/mid/counter/machine/machine-ui/character/fg/fx/ui`。一件资产可含多个状态文件，文件名在“文件”列列出。

### 2.1 style tile / 材质
| 批次 | id | 文件 | 类型 | 原始 | 显示 | 锚点 | 层 | 状态 | 用在 | 优先级 | 验收 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P0 | style-tile-wood | style/wood-512.webp | raster | 512×512 | 512 平铺 | TL | ui | — | 木台/箱体/柜台 | P0 | 可平铺、接缝弱、无字 | 先定色温 |
| P0 | style-tile-metal | style/metal-512.webp | raster | 512×512 | 512 平铺 | TL | ui | — | 柜体/工具/铁件 | P0 | 旧白/蓝漆、掉漆边、螺钉 | 与柜体同源 |
| P0 | style-tile-paper | style/paper-512.webp | raster | 512×512 | 512 平铺 | TL | ui | — | 账本/便签/小票 | P0 | 浅黄、红线、折痕；正文区干净 | 纸张 9-slice |
| P0 | style-tile-glass | style/glass-512.webp | raster | 512×512 | 512 平铺 | TL | ui | — | 手机屏/灯罩 | P0 | 半透明高光，不盖文字 | 手机比例 |
| P0 | style-tile-fruit | style/fruit-512.webp | raster | 512×512 | 参考板 | TL | ui | — | 水果高光/描边基准 | P0 | 8 果同一光向，不只靠颜色 | 8 图案 |
| P2 | style-tile-detail | style/{fabric,concrete,rubber,wear-mask}-512.webp | raster | 512×512 | 512 平铺 | TL | ui | — | 布料/墙地/电线/磨损叠加 | P2 | 低对比、可调透明、不抢机台 | v1.1 |

### 2.2 场景
| 批次 | id | 文件 | 类型 | 原始 | 显示 | 锚点 | 层 | 状态 | 用在 | 优先级 | 验收 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P0 | scene-bg-daily | scene/scene-bg-daily.webp | image | 2560×1600 | 1280×800 | TL | bg | daily | 主画面底图 | P0 | 无人物/机台/文字；顶部 80、底部 64 低细节 | 先 blockout |
| P0 | scene-door-back | scene/scene-door-back.webp | image | 2560×1600 | 1280×800 | TL | bg | daily | 门口后层 | P0 | 只在门口范围有内容；客人可夹层 | 与 front 同锚 |
| P0 | prop-workbench | props/workbench.webp | image | 860×480 | 430×240 | BC | mid | daily | 工作台 | P0 | 台灯/待修电器分层；前缘可放热点 | 目标 (40,305) |
| P0 | prop-counter | props/counter.webp | image | 912×472 | 456×236 | BC | counter | daily | 柜台 | P0 | 手机/水果/账本不烘入；不挡底部提示 | 目标 (24,504) |
| P0 | prop-fruit-basket | props/fruit-basket-{back,front}.webp | image | 336×224 | 168×112 | BC | counter | daily | 果筐后沿/前沿 | P0 | 与果堆分层；空筐可读；不遮果体 | (290,548) |
| P0 | prop-phone | props/phone-{body,screen}.webp | image | 128×224 | 64×112 | BC | counter | daily | 2015 手机机身/屏底 | P0 | 竖屏、上下边框、普通壳；不是小平板 | (414,536) |
| P1 | scene-door-front | scene/scene-door-front.webp | image | 2560×1600 | 1280×800 | TL | fg | visitor | 门前遮挡 | P1 | 不遮姓名/气泡/机台核心 | 客人站位 |
| P1 | prop-toolwall | props/toolwall.webp | image | 888×416 | 444×208 | TL | mid | daily | 工具墙 | P1 | 抽屉标签空白；不画配方/价格 | (32,112) |
| P1 | prop-parts-cabinet | props/parts-cabinet.webp | image | 280×780 | 140×390 | BC | mid | daily | 零件柜 | P1 | 暗部缓冲；不挡机台 | (400,160) |
| P1 | prop-fruit-pile | props/fruit-pile-{empty,sparse,full}.webp | image | 336×224 | 168×112 | BC | counter | daily/milestone | 空/少/满果堆 | P1 | 不表示精确库存/容量；空档透明 | 阈值由数值给 |
| P1 | prop-goal-board | props/goal-board-blank.webp | image | 400×256 | 200×128 | TL | mid | milestone | 空白目标板 | P1 | 章圈/文字另层；不印金额 | (40,112) |
| P1 | prop-counter-detail | props/counter-detail-{clutter,stool}.webp | image | 400×240 / 124×148 | 200×120 / 62×74 | BC | counter/fg | daily | 硬币罐/账本小物/红凳 | P1 | 硬币数不等于钱包；低对比不挡操作 | 不遮手机 |
| P1 | prop-phone-glass | props/phone-glass.webp | image | 128×224 | 64×112 | BC | counter | daily | 手机玻璃反光 | P1 | 不盖文字；可单独关闭 | 与机身同锚 |
| P1 | prop-shop-foreground | props/shop-foreground.webp | image | 2560×1600 | 1280×800 | TL | fg | daily | 前景遮挡 | P1 | 不遮机台/手机/客人/点击区 | 布局冻结 |

四变体共用同一底图/相机，不另做四套背景：`visitor` = 客人层 + 门/气泡，`upgrade` = 机台覆盖层 + 阿荣检修，`milestone` = 目标板/印章 + 满筐（仅真实库存支持时）。

### 2.3 机台（场景版与近景版共用设计）
| 批次 | id | 文件 | 类型 | 原始 | 显示 | 锚点 | 层 | 状态 | 用在 | 优先级 | 验收 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P0 | machine-cabinet | machine/cabinet-{scene,near}.webp | image | 600×1120 / 1280×1400 | 300×560 / 640×700 | BC | machine | idle/spin/result/upgrade | 场景/近景机台 | P0 | 同机型；上箱厚度/侧板/检修缝；场景脚底 (840,704)；近景 414 灯盘 + 500×104 下注窗，下柜可裁 | 目标 (690,144)；v8 待确认 |
| P0 | machine-dial-face | machine/dial-face.svg | vector | 414×414 | 414×414 | C | machine-ui | idle/spin/result | 灯盘底/24 格 | P0 | 7×7 外圈；单格约 54.3；中心 5×5 留空；不填水果顺序 | TBD-01 |
| P0 | machine-lamp | machine/lamp-{idle,active,result,disabled}.svg | vector | 108×108 | 54×54 | C | machine-ui | idle/active/result/disabled | 单格灯底板 | P0 | 4 态可叠；图案另放；24 份由 UI 实例化 | 不画 24 张 |
| P0 | machine-display | machine/{screen-center,credit-window}.webp | image | 600×600 / 116×76 | 300×300 / 58×38 | C | machine-ui | idle/spin/result/error | 中央屏底/押分窗 | P0 | 深玻璃/窄框；不是棕色空板；暗红数字窗无固定数码 | 文字/金额 UI |
| P0 | machine-button | machine/{button-push-{idle,selected,pressed,disabled},button-start-{idle,pressed,disabled}}.svg | vector | 84×84 / 256×128 | 42×42 / 128×64 | C | machine-ui | idle/selected/pressed/disabled | 8 项加注小按钮/红色启动 | P0 | 实体橙黄/红；无图案/数字；文案 UI；A 圆 42 / B 方 44×35 | v8 A/B 待选 |
| P0 | machine-coin-slot | machine/coin-slot.webp | image | 96×128 | 48×64 | C | machine-ui | idle/disabled | 投币口 | P0 | 入口缝/金属面板/使用磨损；与取果口分开 | 无支付 |
| P0 | machine-outlet | machine/outlet-{back,lip}.webp | image | 256×256 | 128×128 | BC | machine-ui | idle/result | 取果暗腔/前唇 | P0 | 空腔默认；前唇遮果体后半；分层 | 出果锚点 |
| P0 | fruit-outlet | machine/fruit-{apple,orange,papaya,pear,watermelon,grape,peach,dragonfruit}-outlet.webp | image | 192×192 | 96×96 | C | machine-ui | result | 8 种出果果体 | P0 | 与图案同品种；不是库存槽；零奖励不出现 | 8 图案 |
| P0 | machine-nameplate | machine/nameplate-blank.svg | vector | 320×96 | 160×48 | TL | machine-ui | — | 铭牌空底板 | P0 | 8px 安全内距；“金果乐园/1987”另层 | 短字可换 |
| P0 | machine-marquee | machine/marquee-plate.webp | image | 560×116 | 280×58 | TL | machine-ui | idle/spin/result | 顶部灯箱底板 | P0 | 不印固定金额/倍率；文字 UI | 与柜体同宽 |
| P0 | machine-lower-panel | machine/lower-panel-{scene,near}.webp | image | 600×192 / 1280×440 | 300×96 / 640×220 | BC | machine | idle/upgrade | 场景/近景下柜 | P0 | 检修缝/钥匙孔；v8 缩下柜；可替换 | v8 待确认 |
| P1 | machine-overlay | machine/overlay-{dial,coin,outlet}-{scene,near}.webp | image | 600×1120 / 1280×1400 | 300×560 / 640×700 | BC | machine | upgrade | 三方向改装覆盖层 | P1 | 只读当前方向；场景/近景同源；卸下撤除 | 当前配置 |
| P1 | machine-wear | machine/wear-{scene,near}.webp | image | 600×1120 / 1280×1400 | 300×560 / 640×700 | BC | machine | daily/visitor | 柜体磨损 | P1 | 沿边角/按钮/投币口；不画漏电 | 与柜体同锚 |
| P1 | machine-service-details | machine/{coin-return,keyhole}.svg | vector | 64×48 / 48×64 | 32×24 / 24×32 | C | machine-ui | idle | 退币口/钥匙孔 | P1 | 不发光、不当新按钮 | 旧柜细节 |
| P2 | machine-detail | machine/{wear-fine,paint-chips}.webp | image | 600×1120 / 512×512 | 300×560 / 512 平铺 | BC/TL | machine | daily | 细磨损/掉漆 | P2 | 不重复烘焙阴影 | v1.1 |
| P2 | machine-animation | machine/{lamp-chase,button-press,outlet-roll}.webp | atlas | 24×108² / 4×168² / 8×192² | 54² / 42² / 96² | C | machine-ui | spin/pressed/result | 追帧/按压/出果 | P2 | 只作表现，不决定落点/发奖 | v1.1 |

### 2.4 八个水果图案（保留玩法 ID 与奖励映射）
| 批次 | id | 文件 | 类型 | 原始 | 显示 | 锚点 | 层 | 状态 | 玩法 ID→奖励 | 用在 | 优先级 | 验收/依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P0 | symbol-apple | symbols/symbol-apple.svg | vector | 256×256 | 48×48 | C | machine-ui | default/selected/disabled/hit | apple→apple | 灯位/下注/库存/订单 | P0 | 红圆果、肩部凹口、短梗单叶；40px 可辨；不改奖励 |
| P0 | symbol-orange | symbols/symbol-orange.svg | vector | 256×256 | 48×48 | C | machine-ui | 同上 | orange→orange | 同上 | P0 | 橙色扁圆、小叶、简化果皮点 |
| P0 | symbol-papaya | symbols/symbol-papaya.svg | vector | 256×256 | 48×48 | C | machine-ui | 同上 | papaya→papaya | 同上 | P0 | 细长黄绿、切面橙肉黑籽；不能像梨 |
| P0 | symbol-bell | symbols/symbol-bell.svg | vector | 256×256 | 48×48 | C | machine-ui | 同上 | bell→pear | 同上 | P0 | 上窄下宽浅黄绿；不再画铃铛 |
| P0 | symbol-watermelon | symbols/symbol-watermelon.svg | vector | 256×256 | 48×48 | C | machine-ui | 同上 | watermelon→watermelon | 同上 | P0 | 绿皮条纹+红切面；缩小留绿边 |
| P0 | symbol-star | symbols/symbol-star.svg | vector | 256×256 | 48×48 | C | machine-ui | 同上 | star→grape | 同上 | P0 | 紫串颗粒+叶梗；不再画星形 |
| P0 | symbol-seven | symbols/symbol-seven.svg | vector | 256×256 | 48×48 | C | machine-ui | 同上 | seven→peach | 同上 | P0 | 粉色心形+中缝；不再画 7/樱桃 |
| P0 | symbol-bar | symbols/symbol-bar.svg | vector | 256×256 | 48×48 | C | machine-ui | 同上 | bar→dragonfruit | 同上 | P0 | 洋红椭圆+绿鳞片尖端；不再画 BAR |

说明：当前配置 24 格、每图案 3 格，这是配置事实，不是概率；图案只画水果，不画格位顺序、倍率或押分。旧 `symbol-bell` 保留；`star/seven` 新文件名接入时由 UI 改映射并保留旧别名一轮。

### 2.5 阿荣
| 批次 | id | 文件 | 类型 | 原始 | 显示 | 锚点 | 层 | 状态 | 用在 | 优先级 | 验收 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P0 | character-rong | characters/rong-{back-idle,side-operate}.webp | image | 480×880 | 240×440 | BC | character | daily/visitor/spin/result | 背身待机/侧背操作 | P0 | 无帽、工装围裙、扳手；脚底落地；不挡按钮台/灯盘/取果口 | 背身确认 |
| P1 | character-rong-extra | characters/rong-{side-repair,side-receive}.webp | image | 480×880 | 240×440 | BC | character | upgrade/visitor | 侧背检修/接待 | P1 | 与待机同身高/发型/围裙结；手腕握持自然 | 姿势确认 |

正脸三视图、头像特写另行确认；本轮不从背身裁头像，不做恐怖谷脸部。

### 2.6 街坊客户（剪影/背身）
| 批次 | id | 文件 | 类型 | 原始 | 显示 | 锚点 | 层 | 状态 | 用在 | 优先级 | 验收 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P0 | customer-p0 | customers/customer-{neutral,old-chen,xiao-man,liang-shu,wan-li,a-fen}.webp | image | 320×640 | 160×320 | BC | character | visitor/daily | 老陈/小满/梁叔/万利/阿芬 + 中性回退 | P0 | 短外套毛巾提袋、年轻背包、旧帽帆布包、工具包、围裙软尺；不举订单纸、无表情特写；中性剪影不冒充具名 | 身份内容 |
| P1 | customer-p1 | customers/customer-{a-qin,zhou-bo,a-hai}.webp | image | 320×640 | 160×320 | BC | character | visitor | 阿琴/周伯/阿海 | P1 | 短围裙剪刀包、薄外套帽、卷袖绳包；同一人在门口/手机/预定识别一致 | 叙事确认 |

八人身份特征在门口、手机、预定中保持一致；不做表情特写，不做水果摊朋友/剪影/摊位。P0 的 5 位 + P1 的 3 位构成 8 位候选，用于满足 NS §2.5 的“5 small＋3 medium”覆盖；具体偏好与随身物由叙事确认，P0 可先用中性剪影 blockout。

### 2.7 手机社群 UI（依赖 v0.6 UI 结构）
| 批次 | id | 文件 | 类型 | 原始 | 显示 | 锚点 | 层 | 状态 | 用在 | 优先级 | 验收 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | phone-app-chrome | phone/{app-bg,tabbar}.webp | image | 1440×1600 / 1440×112 | 720×800 / 720×56 | TL | ui | selected | App 底/群聊/预定/客户/价目 | P1 | 720–900 宽可伸缩；四等分；选中不只靠颜色；文字 UI | v0.6；TBD-04 |
| P1 | phone-chat-bubble | phone/chat-bubble.webp | 9-slice | 192×192 | 96×96 | TL | ui | default | 群聊气泡（左右两版） | P1 | slice 16；文字内距；不印台词 | v0.6 |
| P1 | phone-order-card | phone/order-card.webp | 9-slice | 640×320 | 320×160 | TL | ui | offered/active/expired | 预定卡 | P1 | 期限/报酬/冻结文字 UI；不印金额 | v0.6 |
| P1 | phone-customer-row | phone/customer-row.webp | image | 1440×144 | 720×72 | TL | ui | default | 客户行 | P1 | 头像框/偏好/关系标签 UI；不画表情 | v0.6 |
| P1 | phone-price-row | phone/price-row.webp | image | 1440×96 | 720×48 | TL | ui | default | 今日价目行 | P1 | 只读表；价格 UI；不画涨跌 | v0.6 |
| P2 | phone-detail | phone/{notice-pulse,chat-texture,avatar-frame}.webp | atlas/image | 6×128×224 / 1440×1600 / 128×128 | 64×112 / 720×800 / 64×64 | BC/TL/C | fx/ui | visitor/daily | 提示脉冲/底纹/头像框 | P2 | 减少动态关闭；不裁真实脸 | v1.1 |

### 2.8 纸张/账本/订单/箱子/工作台/品质/物品
| 批次 | id | 文件 | 类型 | 原始 | 显示 | 锚点 | 层 | 状态 | 用在 | 优先级 | 验收 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P0 | ui-paper | ui/{paper-frame,speech-frame}.webp | 9-slice | 192×192 | 96×96 | TL | ui | default/selected/disabled | 纸张/气泡底板 | P0 | slice 16；正文区干净；气泡尾巴另层；文字 UI | 账本/便签/叙事 |
| P0 | prop-order-note | props/order-note.webp | 9-slice | 316×248 | 158×124 | TL | counter | daily | 订单便签 | P0 | 文字 UI；不印姓名/金额/期限 | scene 入口 |
| P0 | crate | crates/crate-{wood,metal,tool}.webp | image | 320×256 | 160×128 | BC | fg | default | 三种箱型 | P0 | 箱型不代表品质；未揭晓不泄露；箱盖分层 | 现有槽位 |
| P0 | ui-box-grid-cell | ui/box-grid-cell.webp | 9-slice | 144×144 | 72×72 | TL | ui | unknown/revealed/searching | 搜箱格 | P0 | 未揭晓只有 ?/占格；不显示品质光 | 搜箱 |
| P0 | slot-empty | ui/slot-empty.webp | 9-slice | 192×192 | 96×96 | TL | ui | empty | 组件空槽 | P0 | 不代表容量；文字另层 | 三槽 |
| P0 | prop-ledger-book | props/ledger-book.webp | image | 128×160 | 64×80 | BC | counter | daily | 场景账本 | P0 | 空白页；书脊/页签；文字 UI | scene 入口 |
| P1 | prop-receipt-blank | props/receipt-blank.webp | 9-slice | 240×320 | 120×160 | TL | ui | default | 小票空白 | P1 | 金额/日期 UI；不印“已到账” | 结算 |
| P1 | crate-open | crates/{crate-lid,crate-seal}.webp | image | 320×128 / 192×48 | 160×64 / 96×24 | BC/TL | fg | opening/revealed | 箱盖/封条 | P1 | 与箱体分层；无文字/条码；不泄露内容 | 搜箱动效 |
| P1 | quality-badge | ui/quality-badge-{gray,green,blue,purple}.webp | vector | 96×64 | 48×32 | C | ui | default | 品质徽记 | P1 | 4 品质；形状+文字，不只颜色 | TBD-08 |
| P1 | item-thumb | ui/item-{component,junk}-*.webp | image | 256×256 | 128×128 | C | ui | default | 8 组件+4 类杂物缩略图 | P1 | 按配置 def/品质；不画配方/材料/真实品牌 | 组件/杂物表 |
| P1 | ui-ledger-page | ui/ledger-page.webp | image | 1880×2560 | 940×1280 | TL | ui | default | 账本页 | P1 | 红线/页签；正文 UI；可滚动 | 940 宽 |
| P1 | ui-bench-surface | ui/{workbench-mat,search-tray}.webp | image | 1024×1024 | 512×512 | TL | ui | default | 工作台垫/搜箱托盘 | P1 | 木纹/铁皮；格位/封条由 UI；不遮按钮 | 改装/搜箱页 |
| P1 | ui-goal-progress | ui/goal-progress.webp | 9-slice | 480×128 | 240×64 | TL | ui | 0/1/2/3 | 阶段目标条 | P1 | 三项目标文字 UI；章圈另层 | 阶段 |
| P2 | paper-detail | ui/{item-detail,crate-open,page-turn}.webp | atlas/image | 512² / 6×320×256 / 4×940×1280 | 256² / 160×128 / 940×1280 | C/BC/TL | ui/fg | default/opening/turning | 组件大图/开箱/翻页 | P2 | 与缩略图同源；减少动态直接跳页 | v1.1 |

### 2.9 按钮/面板/图标/焦点/禁用/错误
| 批次 | id | 文件 | 类型 | 原始 | 显示 | 锚点 | 层 | 状态 | 用在 | 优先级 | 验收 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P0 | ui-button | ui/{button-{idle,hover,pressed,selected,disabled},button-primary-{idle,pressed,disabled}}.webp | 9-slice | 256×128 | 128×64 | C | ui | idle/hover/pressed/selected/disabled | 通用/启动按钮 | P0 | slice 16；文字另层；焦点可见；按压位移 CSS | 现有按钮 |
| P0 | ui-focus-disabled | ui/{focus-ring,disabled-hatch}.webp | 9-slice/image | 64×64 / 128×128 | 32×32 / 64×64 | C/TL | ui | focus/disabled | 焦点环/禁用斜纹 | P0 | 2px 可见；不只靠颜色；文字仍可读 | 键盘/原因 |
| P0 | ui-icon | ui/icon-{name}.svg | vector | 96×96 | 48×48 | C | ui | default/disabled | 12 个通用图标 | P0 | 线宽统一；无外部图标；20px 可辨 | 现有图标 |
| P1 | ui-panel-tab | ui/{panel-{default,selected,disabled,error},tab-{default,selected,disabled}}.webp | 9-slice | 192² / 320×96 | 96² / 160×48 | TL/C | ui | default/selected/disabled/error | 面板/卡片/页签 | P1 | slice 16；正文底不透纹；选中不只颜色 | 纸张/账本 |
| P1 | ui-feedback | ui/{tooltip,error-banner,toast}.webp | 9-slice | 128² / 1440×96 / 640×128 | 64² / 720×48 / 320×64 | TL | ui | default/error | 提示/错误横幅/轻提示 | P1 | 图标+文字；不遮操作；不抢焦点 | 保存失败 |
| P2 | ui-detail | ui/{button-glow,panel-noise,icon-detail-*}.webp | image | 256² / 512² / 192² | 128² / 512 平铺 / 96² | C/TL | fx/ui | hover/default | 按钮微光/纸纹/图标大图 | P2 | 不替代焦点；低对比；与 48px 同形 | v1.1 |

### 2.10 光效/前景遮挡/减少动态替代
| 批次 | id | 文件 | 类型 | 原始 | 显示 | 锚点 | 层 | 状态 | 用在 | 优先级 | 验收 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P0 | fx-warm-light | fx/warm-light.webp | image | 2560×1600 | 1280×800 | TL | fx | daily/visitor | 暖光/光锥 | P0 | screen/soft-light；不盖文字；可关 | 构图冻结 |
| P0 | fx-lamp-glow | fx/lamp-glow.webp | image | 384×384 | 192×192 | C | fx | idle/spin/result | 灯格光晕 | P0 | 跟随机台；不单独位移 | 灯盘 |
| P1 | fx-atmosphere | fx/{door-reflection,dust}.webp | image | 2560×1600 | 1280×800 | TL | fx | daily | 门外反光/湿地/尘光 | P1 | 降低高光；低密度；减少动态可关 | 门口层/光锥 |
| P1 | foreground-occlusion | fx/foreground-occlusion.webp | image | 2560×1600 | 1280×800 | TL | fg | daily | 凳沿/布/盆栽边缘 | P1 | 不遮机台/手机/客人/点击区 | 布局冻结 |
| P1 | fx-phone-notice | fx/phone-notice.webp | image | 128×224 | 64×112 | BC | fx | visitor | 手机提示光/角标底 | P1 | 数字 UI；不伪造消息 | 手机 |
| P1 | scene-still-daily | scene/scene-still-daily.webp | image | 2560×1600 | 1280×800 | TL | bg | reduced-motion/loading | 减少动态/加载失败静态图 | P1 | 与实时层同构图；只作回退 | UI 决定 |
| P2 | fx-loop | fx/{dust-loop,light-breathe}.webp | atlas | 12×2560×1600 / 8×2560×1600 | 1280×800 | TL | fx | daily | 尘光/灯光循环 | P2 | 减少动态关闭；不闪屏 | v1.1 |
| P2 | fx-fruit-pop | fx/fruit-pop.webp | atlas | 6×192×192 | 96×96 | C | fx | result | 出果弹跳 | P2 | 只消费已提交结果 | v1.1 |
| P2 | fx-milestone-light | fx/milestone-light.webp | image | 2560×1600 | 1280×800 | TL | fx | milestone | 阶段达成光 | P2 | 不烟花/不刷屏 | v1.1 |

统计（逻辑资产）：**P0 43**（材质 5、场景 6、机台 11、图案 8、阿荣 1、街坊 1 组/6 文件、纸张/箱子 6、按钮 3、光效 2）；**P1 31**（场景 8、机台 3、阿荣 1、街坊 1 组/3 文件、手机 5、纸张 7、UI 2、光效 4）；**P2 9**。P0 约 93 个文件，P1 约 70 个文件（含状态/果实/箱型/图标变体）；状态文件不重复计件。

## 3. 关键规格
### 3.1 24 格几何：7×7 外圈，不是 5×5 水果矩阵
| 代码 index | P 标签 | 7×7 行列 | 数量 | 说明 |
| --- | --- | --- | --- | --- |
| 0–6 | P01–P07 | 第 1 行，列 1–7 | 7 | 上边；含左上、右上角 |
| 7–11 | P08–P12 | 行 2–6，列 7 | 5 | 右边；不含角 |
| 12–18 | P13–P19 | 第 7 行，列 7–1 | 7 | 下边；含右下、左下角 |
| 19–23 | P20–P24 | 行 6–2，列 1 | 5 | 左边；不含角 |

四角只算一次：`(1,1)=P01`、`(1,7)=P07`、`(7,7)=P13`、`(7,1)=P19`；总数 24。代码 `ringPosition(i)`（`src/ui/views/machine.ts`）就是上述 0-based 映射；UI 显示“第 1 格”对应 `index=0`、`P01`。中间 5×5（行 2–6、列 2–6）是中央屏/装饰区，**不是 25 个水果格**；不铺水果、不滚动水果列、不画消除线。`P01…P24` 只是几何标注，不能出现在运行画面；实际每格水果来自 `SLOT_TABLE` 的 24 条记录，当前每图案 3 格，美术不得填写顺序、倍率或概率。

### 3.2 1280×800 构图与安全区
| 区域 | 目标 | 约束 |
| --- | --- | --- |
| 顶部/底部留白 | `(0,0,1280,80)` / `(0,736,1280,64)` | 不放铭牌、头部、小字；人物脚/机台基座在底部上方 |
| 工作台 | `(40,305,430,240)` | 台灯/待修电器同透视；前缘可作入口 |
| 工具墙/目标板 | `(32,112,444,208)`；目标板 `(40,112,200,128)` | 目标板只承接阶段提示，不做修理单 |
| 机台 | `(690,144,300,560)`，底中心 `(840,704)` | 整机可见；轨道/出口不被角色/柜台遮断 |
| 阿荣 | 240×440，脚底 `(590,720)` | 机台左前；前臂不横跨灯盘/启动/取果口 |
| 柜台 | `(24,504,456,236)` | 手机/果筐/账本在台面；不挡底部提示 |
| 水果筐/手机 | 168×112 @ `(290,548)`；64×112 @ `(414,536)` | 果筐与手机留间隔；手机竖屏不贴墙 |
| 门口/客人 | `(1000,96,260,624)`；客人 160×320 @ `(1130,664)` | 降低门外高光；不固定排队人数；不与机台合成 |

当前代码差异：`scene.css` 机台在 `left:610/top:130`、300×560；角色 `left:330/top:176`、高 480；柜台 344×166 在 `(-6,548)`。这些是 R2 占位坐标，与目标构图不同；**TBD-02**，接入前由 UI 决定，不由美术拉伸背景。

### 3.3 缩放、200% 与减少动态
逻辑画布固定 1280×800；位图母版 2 倍（2560×1600），CSS 显示 1280×800，不得把 2 倍当布局尺寸。浏览器 200% 时视口约 640×400 CSS px；场景按 `--scene-scale` 等比缩放，允许纵向滚动，不允许横向溢出；文字、按钮、金额不随图缩小到不可读。正文/按钮按 16px、次级说明 14px 留白；关键文字不被环境光、反光、角色或前景压住。`prefers-reduced-motion: reduce` 时取消位移、逐格跑灯、连续尘光/呼吸/脉冲，保留最终灯位、图案、结果、状态文字和静态改装细节；减少动态不新增业务状态，直接用 `scene-still-daily` 或同一层静态帧，刷新/切页/加载失败不补播历史奖励。

### 3.4 透明边距、锚点与图层
- 透明图不得自动裁边；同对象所有变体保持相同画布、锚点和留白，避免逐张跳动。图案留 8px，灯格 12px，9-slice/面板 16px，按钮内容内距 x=16/y=10，数字窗 x=12/y=6。
- `TL` 左上 `(0,0)`；`C` 中心 `(w/2,h/2)`；`BC` 底中心 `(w/2,h)`。人物 `BC` 是鞋底接地点，机台 `BC` 是柜体底中心。9-slice 的 `slice` 顺序固定 `[上,右,下,左]`；边角不缩放，中心可平铺/拉伸。
- 阴影/接地影与物体分开，不在两个层重复烘焙；旋转、裁切、屏幕四角在 manifest 或线框记录。层序固定：**bg 0**（房间/门后）→ **mid 10**（工具墙/零件柜/工作台/目标板）→ **machine 20**（柜体/下柜）→ **machine-ui 30**（灯盘/灯格/屏幕/按钮/投币/取果/铭牌）→ **character 40**（阿荣/客人，客人可夹门后/门前）→ **counter 50**（柜台/果筐/手机/账本）→ **fg 60**（门前/前景遮挡）→ **fx 70**（暖光/反光/尘光/提示光）→ **ui 100**（HTML 文字/金额/按钮标签/焦点/错误，永远最上）。

### 3.5 可独立替换与 `textBaked:false`
文字/金额、按钮、灯格、果体、遮挡、手机、纸张分别换图或改文案，互不牵连：文字用空白底板+HTML；按钮/灯格留空底，文案/图案/倍率/结果由 UI 叠；取果口前唇与暗腔分层；手机屏/角标/页签由 UI；纸张 9-slice 只给底板。所有 manifest 条目 `textBaked` 必须为 `false`；招牌/铭牌短字也只给空白底板+可替换短字层，不压平进背景。禁止把金额、倍率、下注额、期限、客户名、按钮文案、伪中文、二维码、真实账号/品牌烘进图。替换测试：隐藏任一资产图，旁边文字/按钮/状态仍可读，布局不塌。

### 3.6 八个图案与玩法 ID/奖励映射不变
显示映射固定为 `apple→苹果`、`orange→橘子`、`papaya→木瓜`、`bell→梨`、`watermelon→西瓜`、`star→葡萄`、`seven→桃`、`bar→火龙果`。资源 ID 保留玩法身份：`symbol-bell` 对应梨、`symbol-star` 葡萄、`symbol-seven` 桃、`symbol-bar` 火龙果；不改奖励、倍率、特殊奖或存档含义。同一图案用于灯位、下注、结果、库存、订单、手机内容；场景果体使用相同品种特征。不能把重复水果合并成一个玩法身份，也不能靠裁掉果梗/只换颜色区分。

### 3.7 禁止项
禁止：像素风/方块角色/像素脸；欠租单、父亲照片、雨夜街机厅主调；水果摊朋友的角色/剪影/摊位/货源标识；把数据/文字/金额/按钮烘进图；外部 URL/远程字体/图库/品牌素材；90 年代大哥大、科幻霓虹、二维码/真实账号。替代：非像素插画/矢量、暖光修理铺/空白目标板、普通街坊剪影+台词提及、空白底板+UI 文本、本地资产/系统字体、2015 普通智能机/空牌/非文字道具。

## 4. Manifest 契约
美术必须同时交 `manifest.json`；接入方只按 manifest 找文件，不猜文件名。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `version`/`batch`/`canvas` | 是 | 契约版本、`r5-p0/p1/p2`、`{w:1280,h:800}` |
| `id` | 是 | 稳定 ASCII ID；状态文件加后缀，如 `machine-lamp-idle` |
| `file` | 是 | 相对 `assets/plan-art/r5/`；小写连字符；不得含 `..` |
| `kind` | 是 | `image`/`vector`/`atlas`/`9-slice` |
| `w/h` | 是 | 母版原始像素/用户单位；位图为 2 倍 |
| `displayW/H` | 是 | 1280×800 下 CSS 显示尺寸；不是布局命中区 |
| `anchor` | 是 | `top-left`/`center`/`bottom-center`；人物/机台必须写 |
| `layer` | 是 | `background`/`midground`/`machine`/`machine-ui`/`character`/`counter`/`foreground`/`fx`/`ui` |
| `states` | 是 | 支持的合成状态；不是每个状态一张文件 |
| `positions` | 灯盘必填 | `P01…P24`；只表示几何位置，不表示水果顺序 |
| `textBaked` | 是 | 必须 `false`；`true` 直接退回 |
| `slice` | 9-slice 必填 | `[上,右,下,左]` |
| `fallback`/`source`/`sha256` | 建议 | 如 `css:--scene-bg`、`text:水果名`、`silhouette:neutral`；来源与校验 |

```json
{
  "version": "m1-art-v2", "batch": "r5-p0",
  "canvas": { "w": 1280, "h": 800 },
  "assets": [
    { "id": "scene-bg-daily", "file": "scene/scene-bg-daily.webp", "kind": "image",
      "w": 2560, "h": 1600, "displayW": 1280, "displayH": 800,
      "anchor": "top-left", "layer": "background", "states": ["daily"], "textBaked": false },
    { "id": "machine-cabinet-near", "file": "machine/cabinet-near.webp", "kind": "image",
      "w": 1280, "h": 1400, "displayW": 640, "displayH": 700,
      "anchor": "bottom-center", "layer": "machine",
      "states": ["idle", "spin", "result", "upgrade"], "textBaked": false },
    { "id": "machine-dial-face", "file": "machine/dial-face.svg", "kind": "vector",
      "w": 414, "h": 414, "displayW": 414, "displayH": 414,
      "anchor": "center", "layer": "machine-ui", "states": ["idle", "spin", "result"],
      "positions": ["P01","P02","P03","P04","P05","P06","P07","P08","P09","P10","P11","P12",
        "P13","P14","P15","P16","P17","P18","P19","P20","P21","P22","P23","P24"],
      "textBaked": false },
    { "id": "symbol-apple", "file": "symbols/symbol-apple.svg", "kind": "vector",
      "w": 256, "h": 256, "displayW": 48, "displayH": 48,
      "anchor": "center", "layer": "machine-ui",
      "states": ["default", "selected", "disabled", "hit"], "textBaked": false },
    { "id": "ui-paper", "file": "ui/paper-frame.webp", "kind": "9-slice",
      "w": 192, "h": 192, "displayW": 96, "displayH": 96,
      "anchor": "top-left", "layer": "ui", "states": ["default", "selected", "disabled"],
      "slice": [16, 16, 16, 16], "textBaked": false, "fallback": "css:--paper" }
  ]
}
```

`w/h` 是母版尺寸，`displayW/H` 是 1280×800 下显示尺寸；不一致时按 `displayW/H` 接入，不为适配拉伸母版。状态文件（如 `lamp-active.svg`）必须各自一条记录并带状态后缀，不能用一条记录隐式代表 4 个文件。`positions` 只用于灯盘/灯环，不能拿来定义 `SLOT_TABLE` 的水果顺序。

## 5. 交付与验收回路
| 步骤 | 动作 | 产物 | 退出条件 |
| --- | --- | --- | --- |
| 0 | blockout + style tile | 1280×800 灰盒、5 张 512 材质板 | 用户确认构图/比例/材质语言 |
| 1 | P0-A 机台+8 图案 | 柜体、灯盘、24 灯、8 图案、屏幕/按钮/投币/取果/铭牌 + manifest | 24 灯可数；8 果可辨；无烘字 |
| 2 | P0-B 场景+人物 | 背景、工作台、柜台、果筐、手机、阿荣、5 街坊 + manifest | 场景/近景同源；人物不挡 UI |
| 3 | 接入 | 放入 `assets/plan-art/r5/`；扩展 `assets.ts`（SVG/位图）；替换 CSS 占位；保留 DOM/`data-testid`/点击区 | `npm run check` 通过；无布局回归 |
| 4 | 截图 | Playwright/Chromium：1280×800 @2x；200%（640×400 CSS）；`prefers-reduced-motion: reduce`；四状态/缺图 | 截图与 manifest 锚点/尺寸逐项对得上 |
| 5 | 差异清单 | 每项：缺图/尺寸/锚点/层序/烘字/对比度/遮挡/回退 | 用户/审查确认；一轮只改一批 |
| 6 | P1 | 四变体、覆盖层、品质/物品、手机（v0.6 后）、光效/遮挡 | v1.0 验收清单全过 |
| 7 | P2 | 材质细化/动效 | v1.0 发布后另开 |

截图命名：`r5-p0-scene-1280x800@2x.png`、`r5-p0-machine-1280x800@2x.png`、`r5-p0-machine-200pct.png`、`r5-p0-reduced-motion.png`、`r5-p0-missing-asset.png`。截图存本地评审目录，不入 Git；给用户只引用路径/描述，不嵌隐私参考图。

缺图/加载失败回退：`assetUrl()` 返回 `null` 时 `img()` 不输出图片，旁边必须有文字/按钮，布局不塌；水果 `fruitIcon()` 退回名称首字色块，不当品质色；角色 `rongArt()` 退回“荣”字/中性剪影，客人退回 `customer-neutral`；纸张/面板退回纯色底+文本；按钮退回浏览器默认样式，不阻止操作；场景退回 CSS 渐变/纯色，机台退回 blockout 轮廓，错误用 `.reason`/横幅说明原因。

## 6. 验收清单
- [ ] 1280×800 第一眼先认出旧水果机与修理铺；机台、工作台、柜台、手机、果筐、门口客人可定位。
- [ ] 近景可数清 24 灯：上 7、右 5、下 7、左 5；四角只算一次。
- [ ] 中央 5×5 是屏幕/装饰区，不是 25 格水果矩阵；没有滚动水果列/消除线。
- [ ] 8 种水果在 48px 可区分：苹果/橘子/木瓜/梨/西瓜/葡萄/桃/火龙果；不只靠颜色。
- [ ] 玩法 ID 与奖励映射未变；`bell→梨`、`star→葡萄`、`seven→桃`、`bar→火龙果` 在灯位/下注/库存/订单一致。
- [ ] 场景机台与近景机台共用柜体/灯盘/图案/按钮/改装设计；不是两套机器。
- [ ] 日常/来客/升级/阶段达成四变体共用相机、背景、机台位置和角色比例。
- [ ] 阿荣背身/侧背姿势共享身高/发型/围裙结/工具袋；无正脸特写、无穿手/反腕。
- [ ] 8 位街坊为剪影/背身，身份特征一致；不做表情特写；无水果摊朋友角色/剪影/摊位。
- [ ] 手机是 2015 竖屏智能机；群聊/预定/客户/价目四页签；正文可读，不缩成纹理。
- [ ] 文字、金额、按钮、灯格、果体、遮挡层可独立替换；全部 `textBaked:false`。
- [ ] 没有把金额/倍率/下注额/期限/客户名/按钮文案/二维码/真实账号烘进图。
- [ ] 没有欠租单/父亲照片/雨夜街机厅主调；没有像素风/大哥大/科幻霓虹。
- [ ] 资产全部本地，无外部 URL/远程字体/图库；缺图有文字/CSS/剪影回退。
- [ ] 参考照片/真实场地/个人脸只在 `.local/`，未进入 Git/截图分享包。
- [ ] 200% 缩放无横向溢出；关键文字/按钮可读，允许纵向滚动/重排。
- [ ] 减少动态下保留最终灯位、图案、结果、状态文字和静态改装细节。
- [ ] manifest 的 id 唯一、文件存在、w/h/displayW/H/anchor/layer/states 完整；9-slice 有 `slice`。
- [ ] 截图已给用户看并确认；未确认前不合并、不称最终资源包。

## 7. 依赖、待定与可先用 blockout
| 编号 | 待定项 | 需要什么才能定 | 阻塞 |
| --- | --- | --- | --- |
| TBD-01 | 灯盘 414×414（v8）还是 448×448（art-spec） | 用户/UI 确认近景布局与单格尺寸；两者不能混用 | 灯盘、灯格、下注列、按钮对齐 |
| TBD-02 | 场景机台/角色/柜台坐标 | UI 确认采用 art-spec 目标 (690,144) 还是保留当前代码 (610,130)；背景不拉伸 | 背景构图、机台锚点、角色/热点 |
| TBD-03 | 8 图案交 SVG 还是绘画质感 WebP | 用户/美术定质感；若 WebP，接入侧扩 `assets.ts` glob | 图案、灯格可读性、构建 |
| TBD-04 | 手机 App 放大层宽度 720/800/900 | v0.6 客户/社群 UI 结构定稿 | App 底图、页签、卡片、价目行 |
| TBD-05 | 近景是否采用 v8 下注窗/小按钮/缩下柜 | 用户看 PR #46 v8 A/B 后确认；当前运行时代码未接 | 近景柜体、下注窗、按钮、下柜 |
| TBD-06 | 阿荣正脸/三视图 | 用户单独确认；本轮只做背/侧背 | 头像、正脸、特写（不阻塞 P0） |
| TBD-07 | 8 位街坊最终身份特征 | 叙事 Agent 给昵称/偏好/随身物；系统给稳定人物 ID | 客户剪影差异化、手机头像 |
| TBD-08 | 品质徽记形状/文字 | UI/系统确认四品质语义；不能只靠颜色 | 品质徽记、物品卡 |
| TBD-09 | 账本/订单卡 9-slice 最终尺寸 | v0.6 UI 的 940 宽账本/抽屉宽度 | 账本页、订单卡、小票 |
| TBD-10 | 减少动态用整图还是逐层冻结 | UI/系统确认刷新/恢复策略 | `scene-still-daily`、截图验收 |

可以先用 blockout：机台柜体轮廓/厚度、灯盘 24 格、按钮台、近景下柜、场景大分区、阿荣背身比例、街坊剪影、手机机身、纸张 9-slice、三种箱型、三槽。blockout 只验证占位/锚点/遮挡，不进入最终验收。**必须等 v0.6 的资产**：手机 App 底图、四页签、群聊气泡、预定卡、客户行、价目行、手机角标/头像框；**可以先做**：场景手机机身/屏幕/玻璃、P0 的纸张/箱子/槽位，手机正文全部由 UI 文本承担。

## 8. Skill 沉淀线索（v1.0 后做 `art-pipeline` skill，不在本轮写文件）
1. 从 UI 反推清单：先扫 `src/ui/views`、CSS、`assets.ts`、`manifest.json`，把每个 `img()`/背景/槽位列成“屏幕元素 → 资产槽 → 尺寸/锚点”，不要从情绪板开始。
2. 先冻结几何，再谈风格：24 灯、7×7 外圈、锚点、安全区、200% 行为先定；style tile 只锁材质语言，不改布局。
3. 一个逻辑资产 + 明确状态文件：柜体可一条记录多状态；灯格/按钮按状态拆文件；manifest 不猜文件名。
4. 母版与显示分离：`w/h` 是 2x 母版，`displayW/H` 是 1280×800 CSS；禁止拉伸，尺寸不符就重导。
5. 按接入风险分批，不按美术类别分批：机台/图案先，场景/人物次，变体/品质再次，手机等 UI 冻结，动效最后。
6. 截图矩阵固定：1280×800 @2x、200%、减少动态、四状态、缺图/加载失败；每张对照 manifest 的锚点/尺寸/层序。
7. 差异清单分级：缺图/错尺寸/错锚点/烘字/遮挡/对比度/回退；一轮只改一批，不改布局与资产同时进行。
8. 回退是资产的一部分：先测 `assetUrl()=null`、图片 404、字体缺失、长文本，再谈“好看”；回退不能阻塞经营。
9. ID/别名迁移表先行：玩法 ID、旧资源名、新资源名、UI 引用、保留轮次；不能因换皮改奖励/存档。
10. 隐私与来源记录：参考图只放 `.local/`，manifest 记 `source`/`sha256`，公共文档只写路径占位和观察，不复制原图。
