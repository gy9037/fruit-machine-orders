# 道具本体交付合同（Issue107）

新增37活跃目录需要29件独立实物本体与8件既有增强件；旧批总文件数不代表新目录覆盖。此批29件已独立生成，8件已找到旧透明PNG并按可视边界适配预览，另交6品质框、空白等级底板、未知遮罩共8原生叠加资源。私有图片/提示词/来源和预览留在本地排除目录，公共仓库仅保留合同与覆盖清单。

## 消费合同

本体资源ID统一为`item-body-<defId>`，品质框`item-quality-<gray|green|blue|purple|gold|red>`、等级底板`item-level-badge`、未知遮罩`item-unknown-mask`。品质、等级、物品占格分别表达；不生成37×6×等级套图，也不把六品质对应六尺寸。支持的槽形为1×1、1×2、1×3、2×2、2×3、3×3，固定朝向。逐物品占格和真实消费者像素仍待核定，清单display_size/itemFootprint保留null。

位图按原字节交付；记录实际像素、SHA、alpha>32的可视bounds及非零bounds。等比缩放到可用范围，按可视中心锚定，禁止拉伸/裁掉本体。64/96px只是检查样板。小图应保留物品名称与详情入口，不能依赖工具头部微细纹理识别。等级文字由原生层提供；测试数字不是R4规则。

未知态只显示中性遮罩和“未知物”，同时隐藏本体、名称、品质与等级。六品质框沿既有四色值扩展金红；金红/等级/遮罩为本轮候选，不推定用户最终确认。

## 已检查与保留问题

37件PNG读取与透明内容检查完成，全部可见边界未触画布边；34件角落严格零alpha，3件角落为1/255（压接钳、旋转编码器、零件柜），保留技术提示而不记严格零通过。逐件深浅底、64/96px与详情目视未见明显底雾。首修三件与近似旧增强件对照可区分。1280/640/390预览无横向溢出；六槽型×六品质与参数等级已检查，未知态无本体/品质/等级泄露。

旧回收分拣器右下线尾有齐截断，局部编辑两次遭图像工具输出审核拦截，未返回修正版；保留原件并标为待修，不能称8旧件全部通过。多抽屉柜画面9抽屉不代表9格库存容量。

所有资源均尚未完成真实库存/店铺/搜箱/首修/增强槽接入验收与用户最终视觉确认。前述离线检查不关闭Issue107或整体M1验收。R4强化数值与配方由产品另定，不阻塞已交本体。

## 覆盖映射

本体文件私有，逐项SHA与实际路径由本地manifest提供。以下defId与37项产品目录一一对应，既有ID保持不变。

| defId | 中文名 | 本体来源 |
|---|---|---|
| `phillips_screwdriver` | 十字螺丝刀 | 新增独立PNG |
| `slotted_screwdriver` | 一字螺丝刀 | 新增独立PNG |
| `hex_key` | 内六角扳手 | 新增独立PNG |
| `needle_nose_pliers` | 尖嘴钳 | 新增独立PNG |
| `diagonal_cutters` | 斜口钳 | 新增独立PNG |
| `automatic_wire_stripper` | 自动剥线钳 | 新增独立PNG |
| `ferrule_crimper` | 管形端子压接钳 | 新增独立PNG |
| `digital_multimeter` | 数字万用表 | 新增独立PNG |
| `lead_free_solder_wire` | 无铅焊锡丝 | 新增独立PNG |
| `no_clean_flux` | 免洗助焊剂 | 新增独立PNG |
| `heat_shrink_tube` | 热缩套管 | 新增独立PNG |
| `cable_tie` | 自锁扎带 | 新增独立PNG |
| `pvc_insulating_tape` | PVC 电气绝缘胶带 | 新增独立PNG |
| `braided_sleeve` | 编织线束护套 | 新增独立PNG |
| `stranded_hookup_wire` | 多股铜芯绝缘导线 | 新增独立PNG |
| `aluminium_electrolytic_capacitor` | 铝电解电容 | 新增独立PNG |
| `slotted_optical_sensor` | 槽型光电传感器 | 新增独立PNG |
| `glass_cartridge_fuse` | 玻璃管熔断器 | 新增独立PNG |
| `enclosed_switching_psu` | 封闭式开关电源 | 新增独立PNG |
| `incremental_rotary_encoder` | 增量式旋转编码器 | 新增独立PNG |
| `brushed_dc_gearmotor` | 直流有刷减速电机 | 新增独立PNG |
| `rotary_solenoid` | 旋转电磁铁 | 新增独立PNG |
| `deep_groove_ball_bearing` | 深沟球轴承 | 新增独立PNG |
| `shaft_coupling` | 轴联轴器 | 新增独立PNG |
| `timing_belt` | 同步带 | 新增独立PNG |
| `timing_pulley` | 同步带轮 | 新增独立PNG |
| `compartment_organizer` | 可分隔零件盒 | 新增独立PNG |
| `drawer_parts_cabinet` | 多抽屉零件柜 | 新增独立PNG |
| `toolbox` | 工具箱 | 新增独立PNG |
| `efficiency` | 节能电路 | 旧件原图复用 |
| `bulk` | 增产转鼓 | 旧件原图复用 |
| `recycler` | 回收分拣器 | 旧件复用，线尾待修 |
| `apple_focus` | 苹果导向片 | 旧件原图复用 |
| `watermelon_focus` | 西瓜导向片 | 旧件原图复用 |
| `ledger` | 履约账本 | 旧件原图复用 |
| `bar_focus` | BAR 导向片 | 旧件原图复用 |
| `scanner` | 搜箱扫描器 | 旧件原图复用 |

## 接手与回退

统筹核对逐物品尺寸映射后，由实现者在既有加载底座接入明确文件，回传五处消费者截图与状态证据。原图数字、既定整页构图、两LUCK、四果范围不在此批改动。先交29新件与7旧件候选；recycler保持待修标记。回退停用本批映射并恢复既有占位，旧源文件未覆盖。

本地入口：`.local/art-items-107-20261024/HANDOFF.md`、`index.html`、`manifest.json`、`QA.md`；恢复入口`.local/art-next-session-20261022/START-HERE.md`。本PR仅文档，不修改运行时，不上传私人像素。
