# R60 #222 私有完整检查：49失败分类与资源变体边界

原始源码：`9aa51a866a9f12af07ea26b8026ef054e3d14dac`。原始结果26文件失败/49测试失败/2516通过/2 expected fail，exec返回143。失败编号按原日志，不把渲染成功或纯源码绿替代私有验收。

## 处理原则

- 旧套件多处明示“公开无资源”、灰盒、旧mock优先级。使用test模式的Vite变换，只为UI资源glob附加私有路径排除，不改原49项的断言/业务代码/超时；技术合成音夹具及公开45文件保留。
- `npm test`顺序执行原单元合同与`--mode private-resources`集成。后者没有资源mock或排除，消费真实目录，验证URL、四首经营音乐、灯盘/结算、真实全局入口与焦点、保存失败、全部柜体候选故障和收购边界。纯源码无私包时明确叫“公开缺件集成”，不skip，不冒称接过私图。
- 同字节重复副本在build已归并，在dev/Vitest会产生两个URL：新增serve插件只在文件名及字节一致时归并。不同字节仍由原索引拒绝；HMR时重读比对，不把变更后内容误合。生产build不应用此插件。
- 私有故障/焦点路径不能凭旧测试失败分类直接判通过，新私有用例保留业务状态和可访问事实断言。没有调整经济、概率、押分、费用或搜索时长，没有改人物候选坐标。

## 分类汇总

| 类别 | 数量 |
|---|---:|
| 同ID不同源URL（3项） | 3 |
| 开场资源/URL变体（7项） | 7 |
| 头像优先级与spy连锁（2项） | 2 |
| 数字图片表示（1项） | 1 |
| 符号优先级（4项） | 4 |
| 注册凳优先级（4项） | 4 |
| 柜台组合层（6项） | 6 |
| 固定公开缺件假设（3项） | 3 |
| 回收器净件优先级（2项） | 2 |
| 真实皮肤与旧selector（13项） | 13 |
| 保存失败呈现（1项） | 1 |
| 焦点入口（1项） | 1 |
| 多级柜体故障回退（1项） | 1 |
| R30长循环超时（1项） | 1 |

## 逐项（保留原测试名称）

| 编号 | 原测试 | 原因 | 处理/边界 |
|---:|---|---|---|
| 01 | tests/art-consumers-113.test.ts > #113 B geometry and disclosure contract > L06 five layers and three actual slots; late body/cabinet failure preserves uninstall node/focus | 第一柜体error后真实候选可再回退旧mock柜体，尚未耗尽所有柜体 | 旧单一候选合同隔离；私有模式逐候选发error至耗尽，断言卸装节点/焦点/钱包保持 |
| 02 | tests/asset-loader-96.test.ts > #96 正式资源表 > 现有 SVG ID 仍可查，失败后屏蔽 | 同字节副本在dev/Vitest是不同URL，触发真实资源索引歧义 | 仅同名同字节URL归并；不同内容仍冲突；真实私有目录集成逐URL/ID验证 |
| 03 | tests/opening-assets-39.test.ts > #39 isolated asset consumers > public has no private assets; local candidate resolves image and music-only consumers | 测试假定无专用开场或比较mock源URL；真实目录优先并与经营曲映射不同 | 缺件/URL夹具单元使用公开资源边界；私有模式另验证实际四曲/9镜索引 |
| 04 | tests/opening-music-148.test.ts > #148 开场音乐资源沿用本地入包资源 > 没有专用开场目录时仍使用入包的 Vaporware | 测试假定无专用开场或比较mock源URL；真实目录优先并与经营曲映射不同 | 缺件/URL夹具单元使用公开资源边界；私有模式另验证实际四曲/9镜索引 |
| 05 | tests/opening-music-148.test.ts > #148 开场音乐资源沿用本地入包资源 > 公开无资源构建保持无音乐，不选择未指定曲目 | 测试假定无专用开场或比较mock源URL；真实目录优先并与经营曲映射不同 | 缺件/URL夹具单元使用公开资源边界；私有模式另验证实际四曲/9镜索引 |
| 06 | tests/opening-music-39.test.ts > #39 music-only candidate > #216 waits at the opening for decode; failure=false offers an explicit silent continuation | 测试假定无专用开场或比较mock源URL；真实目录优先并与经营曲映射不同 | 缺件/URL夹具单元使用公开资源边界；私有模式另验证实际四曲/9镜索引 |
| 07 | tests/opening-music-39.test.ts > #39 music-only candidate > #216 waits at the opening for decode; failure=true offers an explicit silent continuation | 测试假定无专用开场或比较mock源URL；真实目录优先并与经营曲映射不同 | 缺件/URL夹具单元使用公开资源边界；私有模式另验证实际四曲/9镜索引 |
| 08 | tests/opening-music-39.test.ts > #39 music-only candidate > real06 automatically honors 'default' without changing the committed fact | 测试假定无专用开场或比较mock源URL；真实目录优先并与经营曲映射不同 | 缺件/URL夹具单元使用公开资源边界；私有模式另验证实际四曲/9镜索引 |
| 09 | tests/opening-music-39.test.ts > #39 music-only candidate > real06 automatically honors 'zero volume' without changing the committed fact | 测试假定无专用开场或比较mock源URL；真实目录优先并与经营曲映射不同 | 缺件/URL夹具单元使用公开资源边界；私有模式另验证实际四曲/9镜索引 |
| 10 | tests/pc-art-139-r7.test.ts > R7 手机头像净件 > 优先 L07/L09 插画头像，缺图回退旧头像净件 | 旧头像mock未覆盖新优先图；首条失败跳过mockRestore，下一条保存spy作为real而递归 | 隔离旧资源合同，保留原断言；私有模式不spy真实资源，避免将连锁异常当产品递归 |
| 11 | tests/pc-art-139-r7.test.ts > R30 通用确认弹窗纸本结构 > R18 原生框常驻：取消/确认双键、取消为默认焦点；局部纸纹缺图也不退回旧皮肤 | 旧头像mock未覆盖新优先图；首条失败跳过mockRestore，下一条保存spy作为real而递归 | 隔离旧资源合同，保留原断言；私有模式不spy真实资源，避免将连锁异常当产品递归 |
| 12 | tests/pc-art-139.test.ts > #139 水果机整页舞台 > 投币口与余额区“投币”是同一命令：打开投币确认层，确认后机台分增加、钱包减少 | textContent不能读取私有数字图片及其aria-label | 保留公开文本分支原断言，私有模式核实际机台余额aria-label及领域扣款/结算 |
| 13 | tests/pc-art-141-r10.test.ts > #141 R10 灯格符号 > 24 灯只画 80×80 透明符号，保留倍率档/坐标，不铺 tile | 只mock旧lamp-symbol，真实R18符号抢先；缺旧件不等于所有候选均缺 | 公开目录旧符号/缺件合同原样运行；私有模式验证真实灯盘/开关/运行与结果 |
| 14 | tests/pc-art-141-r10.test.ts > #141 R10 灯格符号 > 缺透明符号时回退原 tile，不出现空灯格 | 只mock旧lamp-symbol，真实R18符号抢先；缺旧件不等于所有候选均缺 | 公开目录旧符号/缺件合同原样运行；私有模式验证真实灯盘/开关/运行与结果 |
| 15 | tests/pc-art-141-r11.test.ts > #141 R11 投币引导与图标 > 下注模块保留原本圆形键，不叠方形 tile；灯格仍用透明符号，不回退方形底 | 只mock旧lamp-symbol，真实R18符号抢先；缺旧件不等于所有候选均缺 | 公开目录旧符号/缺件合同原样运行；私有模式验证真实灯盘/开关/运行与结果 |
| 16 | tests/pc-art-141-r12.test.ts > #141 R12 主场景补片与人物 > R38 净底整幅铺开，旧门框/桌面补片退出；凳→本体→电机→前臂→工具→桌沿/手机/码牌 | 真实STOOL-REGISTERED优先于旧凳/旧缺件marker | 旧凳合同隔离；真实注册/坐标无确定缺陷不改，前轮图证仍候选 |
| 17 | tests/pc-art-141-r12.test.ts > #141 R12 主场景补片与人物 > 缺 R21 修理层退回 arong-repair-v2；有来客仍用 arong-reception 补缝并标缺层 | 完整背景+两态overlay装入后旧R12/R21补件和缺件节点不再选用 | 旧组单元合同隔离不改断言；真实私有模式核组合层输入，既有图证不当最终视觉通过 |
| 18 | tests/pc-art-141-r12.test.ts > #141 R12 主场景补片与人物 > QR 右移到 [642,460,48.5,60]，手机空位 [695,460,30,62] 只列缺不铺含背景裁片 | 完整背景+两态overlay装入后旧R12/R21补件和缺件节点不再选用 | 旧组单元合同隔离不改断言；真实私有模式核组合层输入，既有图证不当最终视觉通过 |
| 19 | tests/pc-art-141-r12.test.ts > #141 R12 接待补片与忙修 owner > 有客接待：手机/笔筒补片 [578,420,144,125]、QR 右移、交谈表情与来客在凳后 | 完整背景+两态overlay装入后旧R12/R21补件和缺件节点不再选用 | 旧组单元合同隔离不改断言；真实私有模式核组合层输入，既有图证不当最终视觉通过 |
| 20 | tests/pc-art-141-r12.test.ts > #141 R12 接待补片与忙修 owner > 无来客空态：同一舞台改用 arong-repair-v2（忙修状态），不出现假客人 | 完整背景+两态overlay装入后旧R12/R21补件和缺件节点不再选用 | 旧组单元合同隔离不改断言；真实私有模式核组合层输入，既有图证不当最终视觉通过 |
| 21 | tests/pc-art-141-r24-search.test.ts > #141 R24 搜箱画外栏与放大镜 > R54：R24 整张搜箱舞台优先，格盘落在箱内衬布；完成态四动作收成 2×2 | 测试明确期待公开缺R24/LUCK/graybox，真实素材改变分支 | 以确定的公开资源目录保留缺件断言，另以真实私有模式验证输入/当前入口 |
| 22 | tests/pc-art-141-r8.test.ts > #141 R8 机台 UI > 24 灯格只画透明符号：不铺 tile，坐标与倍率档写在同一 style 属性里 | 只mock旧lamp-symbol，真实R18符号抢先；缺旧件不等于所有候选均缺 | 公开目录旧符号/缺件合同原样运行；私有模式验证真实灯盘/开关/运行与结果 |
| 23 | tests/r1-assets.test.ts > R1 角色资产失败回退 > rong-back-hair 失败后主角色显示占位，场景功能不受影响 | 同字节副本在dev/Vitest是不同URL，触发真实资源索引歧义 | 仅同名同字节URL归并；不同内容仍冲突；真实私有目录集成逐URL/ID验证 |
| 24 | tests/r1-scene.test.ts > R1 场景主画面（E） > 以荣记场景为首页：修理铺铭牌、收银机、底部独白、24 灯水果机都在；没有常驻管理栏 | 旧scene-machine/sc-warehouse-hit/scene-visitor/data-pose等只在灰盒分支；失败前后的其余断言不能视为已执行 | 固定灰盒目录重跑完整原合同；私有模式用真实全局入口核焦点/库存和灯盘反馈，未冒称全部设备通过 |
| 25 | tests/r1-scene.test.ts > R1 场景主画面（E） > 水果机抽屉保留 24 灯与 8 项下注；停灯后场景中央屏与灯位反映真实结果 | 旧scene-machine/sc-warehouse-hit/scene-visitor/data-pose等只在灰盒分支；失败前后的其余断言不能视为已执行 | 固定灰盒目录重跑完整原合同；私有模式用真实全局入口核焦点/库存和灯盘反馈，未冒称全部设备通过 |
| 26 | tests/r1-scene.test.ts > R1 场景主画面（E） > 搜索/改装/恢复抽屉保留原有状态与文案，场景资金同步变化 | 旧scene-machine/sc-warehouse-hit/scene-visitor/data-pose等只在灰盒分支；失败前后的其余断言不能视为已执行 | 固定灰盒目录重跑完整原合同；私有模式用真实全局入口核焦点/库存和灯盘反馈，未冒称全部设备通过 |
| 27 | tests/r2-machine.test.ts > R2 水果机近景布局 > 场景水果机有投币口、取果口、操作台、钥匙孔、电源线与地面硬币；入口叫“投币开台” | 旧scene-machine/sc-warehouse-hit/scene-visitor/data-pose等只在灰盒分支；失败前后的其余断言不能视为已执行 | 固定灰盒目录重跑完整原合同；私有模式用真实全局入口核焦点/库存和灯盘反馈，未冒称全部设备通过 |
| 28 | tests/r3-orders-inventory.test.ts > R3 订单与库存场景化 > 场景仓库门直达库存账本，不再出现仓库中转页 | 旧scene-machine/sc-warehouse-hit/scene-visitor/data-pose等只在灰盒分支；失败前后的其余断言不能视为已执行 | 固定灰盒目录重跑完整原合同；私有模式用真实全局入口核焦点/库存和灯盘反馈，未冒称全部设备通过 |
| 29 | tests/r30-confirm.test.ts > R30 通用确认弹窗（R18-UI-22） > 禁用：确认键按真实原因变灰并保留原因，不提交任何状态 | 旧30s超时发生于h.advance整段收购刷新周期；原日志未提供停点或发送信号 | 不提高超时、不缩产品周期；重跑原用例定位，私有另以短周期合成配置核同一刷新边界合同 |
| 30 | tests/r32-scene.test.ts > R32 第三批层：阿荣三层、凳／软影／手机／码牌／桌沿按完整画布原位叠加 > 远景 LUCK 格用 R18/R20 放射图：9=右中 RIGHT、21=左中 LEFT，公开构建才回退文字 | 测试明确期待公开缺R24/LUCK/graybox，真实素材改变分支 | 以确定的公开资源目录保留缺件断言，另以真实私有模式验证输入/当前入口 |
| 31 | tests/r32-scene.test.ts > R32 第三批层：阿荣三层、凳／软影／手机／码牌／桌沿按完整画布原位叠加 > 凳、软影、手机、码牌、桌沿都是 1586×992 原位层；凳与码牌仍是装饰件 | 真实STOOL-REGISTERED优先于旧凳/旧缺件marker | 旧凳合同隔离；真实注册/坐标无确定缺陷不改，前轮图证仍候选 |
| 32 | tests/r32-scene.test.ts > R32 第三批层：阿荣三层、凳／软影／手机／码牌／桌沿按完整画布原位叠加 > 缺任一修理层：整组退回 R12 修理净件并标出缺的三个 ID | 完整背景+两态overlay装入后旧R12/R21补件和缺件节点不再选用 | 旧组单元合同隔离不改断言；真实私有模式核组合层输入，既有图证不当最终视觉通过 |
| 33 | tests/r32-scene.test.ts > R32 缺层回退：第三批层缺失时退回 R12 净件并标出缺的 ID > 无 R21 层：凳/手机/码牌回退 R12 坐标，缺件 ID 落在 data-missing 上 | 真实STOOL-REGISTERED优先于旧凳/旧缺件marker | 旧凳合同隔离；真实注册/坐标无确定缺陷不改，前轮图证仍候选 |
| 34 | tests/r33-visit-stage.test.ts > R33 接待左舞台：与主场景同源、三视图不重排 > 凳／软影／手机／码牌／桌沿都是 1586×992 原位层，前臂不穿桌沿、不压手机码牌 | 真实STOOL-REGISTERED优先于旧凳/旧缺件marker | 旧凳合同隔离；真实注册/坐标无确定缺陷不改，前轮图证仍候选 |
| 35 | tests/r33-visit-stage.test.ts > R33 接待左舞台：与主场景同源、三视图不重排 > 缺 R21 层：阿荣／凳／码牌／手机／来客退回 R12 净件并在 DOM 标 ID | 完整背景+两态overlay装入后旧R12/R21补件和缺件节点不再选用 | 旧组单元合同隔离不改断言；真实私有模式核组合层输入，既有图证不当最终视觉通过 |
| 36 | tests/r35a-machine.test.ts > R38 机台视觉壳 > 8 组押分按 BAR→APPLE、整组注册到净键座；R22 减分/押分框三态与灯面 ID 真实接入 | 同字节副本在dev/Vitest是不同URL，触发真实资源索引歧义 | 仅同名同字节URL归并；不同内容仍冲突；真实私有目录集成逐URL/ID验证 |
| 37 | tests/r4-boxes-workshop.test.ts > R4 箱子、搜箱与改装场景化（临时资源） > 改装页以修水果机呈现；安装组件后场景与水果机柜体出现调校灯光 | 旧scene-machine/sc-warehouse-hit/scene-visitor/data-pose等只在灰盒分支；失败前后的其余断言不能视为已执行 | 固定灰盒目录重跑完整原合同；私有模式用真实全局入口核焦点/库存和灯盘反馈，未冒称全部设备通过 |
| 38 | tests/r5-ui.test.ts > R5 开场与临时修理铺 > 九镜前五镜与键盘焦点；连续到停点、回到店里不改变资产；重进不弹，帮助可重看/结束回看 | 旧scene-machine/sc-warehouse-hit/scene-visitor/data-pose等只在灰盒分支；失败前后的其余断言不能视为已执行 | 固定灰盒目录重跑完整原合同；私有模式用真实全局入口核焦点/库存和灯盘反馈，未冒称全部设备通过 |
| 39 | tests/r54-shop-art.test.ts > R54 08 改装：recycler 候选/预览/槽位同一身份 > 候选、预览与目标槽都渲染同一分拣器回退，不是扳手 | 真实component-recycler优先，故原生回退节点不存在 | 公开缺件单元保留原断言；不把其缺失认作真实按钮/资金缺陷 |
| 40 | tests/r54-shop-art.test.ts > R54 08 改装：recycler 候选/预览/槽位同一身份 > 已装 recycler 的槽本体与槽卡用同一分拣器回退；可升级状态仍读真实配方 | 真实component-recycler优先，故原生回退节点不存在 | 公开缺件单元保留原断言；不把其缺失认作真实按钮/资金缺陷 |
| 41 | tests/r6-scene-a.test.ts > A 场景布局与入口 > 1280×800 场景保留 A 的入口坐标、层级对象与 44px 以上点击区 | 测试明确期待公开缺R24/LUCK/graybox，真实素材改变分支 | 以确定的公开资源目录保留缺件断言，另以真实私有模式验证输入/当前入口 |
| 42 | tests/r6-scene-a.test.ts > 阿荣姿态与来客层 > 默认坐姿；进水果机切站姿并保留；回接待切坐姿；始终只有一个阿荣 | 旧scene-machine/sc-warehouse-hit/scene-visitor/data-pose等只在灰盒分支；失败前后的其余断言不能视为已执行 | 固定灰盒目录重跑完整原合同；私有模式用真实全局入口核焦点/库存和灯盘反馈，未冒称全部设备通过 |
| 43 | tests/r6-scene-a.test.ts > 阿荣姿态与来客层 > 来客预览只在 flag 开启且无真实来访时显示，独立于姿态且不写状态 | 旧scene-machine/sc-warehouse-hit/scene-visitor/data-pose等只在灰盒分支；失败前后的其余断言不能视为已执行 | 固定灰盒目录重跑完整原合同；私有模式用真实全局入口核焦点/库存和灯盘反馈，未冒称全部设备通过 |
| 44 | tests/r6-scene-a.test.ts > 只读与保存失败下的仓库／杂货铺入口 > 保存失败时库存入口可浏览，横幅和真实保存状态仍在 | save-failed和全局banner已存在，失败在真实皮肤不存在的save-state文本 | 公开旧呈现合同保留；真实私有模式注入写失败，核role=alert/未保存文本/重试恢复/可浏览且资产不变 |
| 45 | tests/ui05-system-folder.test.ts > UI-05 资料夹壳：侧签、当前页、返回与焦点 > 三页共用资料夹；侧签切页标记当前页并聚焦标题；返回店铺／Esc 回到场景 opener | 旧.sc-sys-settings不存在，原测试在.focus前中止，未进入其余焦点链 | 公开旧入口合同保留；私有模式从真实quick-settings打开并Esc返回同节点焦点 |
| 46 | tests/v06-visit-ui.test.ts > 场景访客层与接待入口 > 有真实来访时显示姓名／剩余等候／未发现偏好不泄露，点击打开接待抽屉；Esc 回场景并回焦 | 旧scene-machine/sc-warehouse-hit/scene-visitor/data-pose等只在灰盒分支；失败前后的其余断言不能视为已执行 | 固定灰盒目录重跑完整原合同；私有模式用真实全局入口核焦点/库存和灯盘反馈，未冒称全部设备通过 |
| 47 | tests/v06-visit-ui.test.ts > 场景访客层与接待入口 > flag 关闭时不显示已有访客、入口与预览；flag 开启才按真实状态显示 | 旧scene-machine/sc-warehouse-hit/scene-visitor/data-pose等只在灰盒分支；失败前后的其余断言不能视为已执行 | 固定灰盒目录重跑完整原合同；私有模式用真实全局入口核焦点/库存和灯盘反馈，未冒称全部设备通过 |
| 48 | tests/v06-visit-ui.test.ts > 接待抽屉：偏好、赠送、推荐、送客 > 了解偏好只写发现证据并保持来访；发现后场景与抽屉才显示水果 | 旧scene-machine/sc-warehouse-hit/scene-visitor/data-pose等只在灰盒分支；失败前后的其余断言不能视为已执行 | 固定灰盒目录重跑完整原合同；私有模式用真实全局入口核焦点/库存和灯盘反馈，未冒称全部设备通过 |
| 49 | tests/v06-visit-ui.test.ts > 接待抽屉：偏好、赠送、推荐、送客 > 只读副本可看访客与接待信息，但操作按钮禁用并显示只读原因 | 旧scene-machine/sc-warehouse-hit/scene-visitor/data-pose等只在灰盒分支；失败前后的其余断言不能视为已执行 | 固定灰盒目录重跑完整原合同；私有模式用真实全局入口核焦点/库存和灯盘反馈，未冒称全部设备通过 |

## 退出143

原任务本地日志保留执行命令`bash -lc PATH=... npm run check >...`和工具exit143。143符合128+15（SIGTERM）式退出约定；仅凭该值不能准确指定收到信号的是shell、npm或其子进程，也不应把它当49断言失败的正常exit1。工具记录结束后Vitest日志仍续写到完整433.50s汇总，只能说明部分子任务继续运行，不能由此确定具体父进程的信号状态。同轮另一套已完成整链输出的源码检查也被记143。

历史日志没有siginfo、被杀进程身份和发送端PID/审计记录，无法事后确定具体接收进程或发送者；没有证据支持写成OOM或固定运行时限。这个溯源缺口保留。新完整检查用Python单独保存npm子进程returncode、日志和心跳，收到信号另记，不用shell会话状态替代实际结果。

第四轮1299655的首次完整检查因独立审查提出修订，由作者在182.25秒主动停止；新的记录明确为SIGTERM转发、npm returncode=-15，不当作未知的143复发，也不当作最终完整检查结果。后续从修订SHA重新运行。

原始49失败并未因此消失；当前SHA完整单元/私有检查实际结果在Issue #222回执追加。R30原用例单独复测/性能边界、完整日志摘要也在该回执记录。

## 原R30用例独立复测（没有更改超时/断言）

同一原始用例按`-t`单独选择运行；日志的6 skipped是本次诊断按名字过滤其余6条，最终完整检查不使用该过滤。默认公开资源边界：用例22.47s、总25.14s、exit0。raw-resources模式加载全部私包：用例29.80s、总34.36s、exit0。后一结果已贴近原30秒单用例上限；确认真实素材DOM会增加此长时间逐帧循环的成本，但旧那一次超时不能据此精确归因到特定CPU争用或停点。原合同在公开目录完整重跑，私有目录用短周期合成配置核相同收购刷新/禁用/说明/不交易边界；产品收购周期/搜箱时长未动，不延长超时。

## 首次最终整链发现的另一条新默认合同（不属原49项）

8516f5e的r2完整检查实际exit1、signals空：158文件中157通过，2571通过/1失败/2 expected fail，原49项未再失败。唯一失败在reward-source-186仍假设灯盘外围倍率默认可见，与#219已批准默认隐藏冲突。保留原每格真实倍率和奖励来源断言，先新增默认0标签断言，再通过真实开关开启后继续所有原断言；不是删除/放宽断言。该修订在#219分支独立提交并推送，再普通合并接入本分支。定向2文件10项通过。8516整链日志保留，最终SHA重新跑完整检查，不用它冒称通过。
