# M1 正式版交付与发布门槛

2026-11-24 核对。《这台水果机不对劲》首个正式 v1.0 采用完整 M1 与 T7 外部试玩，美术覆盖 P0/P1，P2 材质细化与动效后置。不得用较小切片绕过该门槛。当前交付为本机内部试玩包。[正式版范围与分工 #51](https://github.com/gy9037/fruit-machine-orders/issues/51#issuecomment-7034119092)

对外游戏名：《这台水果机不对劲》（故事店名仍是荣记修理铺；英文名未定）。仓库名、目录和存档键不变。

当前统一候选为 `integration/206-playtest-18917` @ `5d01b12e1d5e82034f97d1d528588a764892028d`（#295 目标 main、#296，均为 Draft）。本文随该源分支更新；main `9956bc9` 尚未包含本候选。18917 仍绑定下表的 `94f9eaf` 固定包。

## 固定包与证据

| 项目 | 版本与检查结果 |
| --- | --- |
| 历史文档基线 | R59 分支 `fix/r59-integration-183`（不进 main）的 `61e39e590c5e1a02215a3f6b022ac7f890816287` 已收录两次文档更新。[PR #212](https://github.com/gy9037/fruit-machine-orders/pull/212) · [PR #214](https://github.com/gy9037/fruit-machine-orders/pull/214)。PR #298（`36be5b8`）合入该分支后，内容移植至本文。 |
| 18917 源码 | `94f9eaf53ff9b83b08b63dad773da7031a7cba54` 含 #288、#289、#291、#292。独立集成检查通过类型检查、7 文件 49 项专项测试、45 个公开构建文件离线检查。[集成来源](https://github.com/gy9037/fruit-machine-orders/issues/206#issuecomment-7060566168) |
| 本机私包 | `.local/acceptance-206-94f9eaf/source/dist/`，包根目录下的 `.local/acceptance-206-94f9eaf/manifest.json` 记录源码与逐文件 SHA-256。清单 SHA-256 为 `f8484c4afcc365cd2a89b874e10af2926a266319961657485c3681a87bd001bf`。11 月 21 日原作者全检 206 个测试文件、3000 项通过、2 项既有预期失败，私有资源 16/16，构建离线检查和 HTTP 比对均覆盖 563 个文件。[原作者验包](https://github.com/gy9037/fruit-machine-orders/issues/206#issuecomment-7057934378) |
| 11 月 23 日 HTTP 复核 | 14:53:48（UTC+8）对 `http://127.0.0.1:18917/` 只读 GET。首页与清单的 `index.html` 同哈希，清单中 563 个不同路径均返回 200、SHA-256 匹配。服务的 `/manifest.json` 返回 404，本次比对使用包根目录的本地清单。 |
| 历史快照 · 8445e3c | 11 月 23 日 #295 与 #296 的共同 head `8445e3c59be62dab3570b72bf33e15c9fd6afdff`，已被 `5d01b12` 取代，仅供追溯。 |
| 当前统一候选 · 5d01b12 | `5d01b12e1d5e82034f97d1d528588a764892028d` 的唯一父提交是 `8445e3c`，只加了 #297 阿荣固定柜台场景。Sol/Astra 静态图与代码复核未发现阻断问题；本机运行时复走、私有资源一项超时及公开模式 toast-152 测试差异仍待在完整候选环境定位。尚未单独打包，不能替代 18917 的 `94f9eaf` 证据。[后续交付与复核](https://github.com/gy9037/fruit-machine-orders/issues/297#issuecomment-7093241724) |

**11 月 21 日浏览器实测**。在 18917 用隔离档新开、刷新、续档，已取消进店标题卡；实走 R4 确认与回看、窄窗与跨页气泡。旧版未领档迁移后保留 143.10，领取一次后为 167.10；已领档刷新后仍为 167.10。首次迁移脚本误计禁用按钮，按可领取状态复核通过。八客走查保留 67 张过程截图。跑灯五种模式均完成既定落点结算，静音及减少动态模式无逐格音，快捷订单遮挡期间无逐格音，退出遮挡后恢复。真人听音与最终观感待签收。[旧档与引导](https://github.com/gy9037/fruit-machine-orders/issues/206#issuecomment-7057934378) · [八客](https://github.com/gy9037/fruit-machine-orders/pull/295) · [跑灯与声音](https://github.com/gy9037/fruit-machine-orders/pull/292#issuecomment-7061138005)

## 上线前仍需交付

| 事项 | 已有证据 | 责任与通过条件 |
| --- | --- | --- |
| 完整 M1 场景与品牌 | #209 的 R4 完成卡、回看、旧档权益已入固定包。R59 的首果、开场音乐、总回报率修复保留各自限定验收。 | 统筹沿 #209 核门口果筐资源与落点；#65 留作美术交接历史。#297 跟进试玩返工，#112 记录回收分拣器图标线尾缺陷与占位回退的影响。#271 已在 94f9eaf 复拍，第三版 A/B 待用户看稿。[M1 收尾](https://github.com/gy9037/fruit-machine-orders/issues/51#issuecomment-7034119092) · [商店素材](https://github.com/gy9037/fruit-machine-orders/issues/271#issuecomment-7087735682) |
| 经济与 LUCK | #83 已于 2026-11-24 验收关闭：LUCK、主停和送灯按 baseline（裸机回报约 90%）定稿，0.99 上限及已确认赠灯规则不变。#83（2026-11-24）：已入群客户可以再上门、可以散卖，但不重复计入群或熟客，不新增系统。全配装审计 baseline 合法 1715、受限 285。固定源码 112 条脚本路径中 107 条在 21 个游戏日内达到 R4，112 条均在第 28 日内达到，中位 14 日。[#83 核销](https://github.com/gy9037/fruit-machine-orders/issues/83#issuecomment-7126869554) · [112 条路径复验](https://github.com/gy9037/fruit-machine-orders/issues/83#issuecomment-7059385178) | `m1-economy-6` 的候选字样已按 #299 去掉，数值不变。#262 及其依赖的 #209/#268/#269 返工在合入 main 之后继续；玩家自然恢复、成长节奏与真人平衡、趣味尚未验收。 |
| 未通过或待返工 | 标签“返工中”：#39、#41、#147、#148、#149、#155、#171、#184、#186、#188、#190、#209、#210、#215、#240、#255、#268、#269、#279、#280、#281（均 owner:Ash）。 | 按各 Issue 返工并复验；未关闭前不得记作通过。 |
| 待用户决定 | #183、#221 已在候选中修复（fixed-in-candidate）；#297 阿荣场景静态复核已通过。 | 用户在固定候选上复验 #183/#221 的视觉与声音；#297 的运行时复走结果及是否接受由用户决定。 |
| R7、两台设备与视听 | 有限窗口、键盘与辅助功能树、截图及音频信号记录已按版本保留。 | #41/#18 在同一固定包补真实浏览器 200% 缩放、键盘及实际读屏、可信后台与睡眠恢复；两台物理设备分别记完整循环、存档恢复、浏览器与版本，复核严重缺陷；用户逐页看最终画面并试听。[真实环境记录](https://github.com/gy9037/fruit-machine-orders/issues/41) |
| T7 与正式发布 | 旧 R59 的九份可填写材料绑定 77507dc；尚缺五名外部玩家完整记录和结论。 | R7 通过后，#18 将材料重新绑定待验包，按授权招募并记录五人试玩。5×50 元为预算方向，实际支付、外部发布及最终版本批准由用户决定。[试玩 #18](https://github.com/gy9037/fruit-machine-orders/issues/18) · [发布 #51](https://github.com/gy9037/fruit-machine-orders/issues/51) |

试玩记录沿用[验收与试玩计划](05-acceptance-playtest.md)的匿名问题表，分开记录自然档与标记情景档、资金与库存、缺陷与复测结果。

## 恢复与回退

18917 的启服、换包和验包由 #287 原作者负责。固定包的 `.local/acceptance-206-94f9eaf/README.md` 记录启动与回退方法。沿用同一个 18917 地址会读取该 origin 的存档；首次以新版打开个人 v18 档前，先在旧版导出并保留副本。回退时由原作者停新服务、用 `.local/playtest-20261117/launch.py` 提供保留的旧包 `.local/playtest-20261117/source/dist/`，恢复兼容的 v18 导出档。schema 19 新档不能交给旧版读取。[原分工](https://github.com/gy9037/fruit-machine-orders/issues/206#issuecomment-7057440506) · [回退与迁移结果](https://github.com/gy9037/fruit-machine-orders/issues/206#issuecomment-7057934378)

## 11 月 4 日 R59 历史验收（18889）

每个待验包至少保留：源码提交、配置版本、文件清单、私有资源来源、实际启动方式、验证报告与明确未验项。当日包位于 `.local/m1-rc-20261104-r59-77507dc/`，本机端口 18889；其 README、VERSION、MANIFEST、CHANGES-FROM-18888 与 `.local/acceptance-r59/` 下 OPENING-205-ACCEPTANCE、RTP-208-ACCEPTANCE、PROLOGUE-210-ACCEPTANCE 三份记录共同构成恢复入口。manifest 文件 SHA256 为 `c90c422e719bee1b058713057f0481de13d1fc4b0820680577c7f530713edb40`，配置m1-economy-6、schema12。这里是本地路径，不是可对外下载或正式部署地址。

当日固定775源码完整公开隔离检查为 152 文件、2511 passed、2 expected fail，类型检查、构建及45文件外部引用扫描成功；私包534文件另过。与18888有530文件原字节一致，变化仅入口、编译JS/CSS及正确RGBA苹果。最终775实际教学首抽至首果苹果/自动音乐6项、旧非零LUCK补发/刷新不重奖/可读提示8项通过，包前后字节不变。两子项双模型审及限定图审保留各自版本，旧控制/回放/严格策略/小窗、机台焦点、访客、订单、搜索、存档证据不冒称全部在775重新执行，也不合并为唯一全量通过数字。
