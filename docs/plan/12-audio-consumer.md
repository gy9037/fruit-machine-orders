# #119：序章音频真实消费者合同

2026-10-26。基线`26767288ecf6e04322b285de348624ee18653340`包含#118与#113B/确认焦点修复。音频运行模块及专属回归完整复用`e48a37f9d86158c8336f89649ac92db169c504d7`相对`3f534cb2ca9e8db3dec91e7e298d1ea94163c3f3`两文件增量，恢复提交`4b8eb9f`。不重新实现播放器。范围来源为[#119](https://github.com/gy9037/fruit-machine-orders/issues/119)、2026-10-26用户连续实施授权及本地task-04/START-119；历史仅Claude限制已由本轮唯一Astra作者授权取代。

## 实际接线

接入公开构建时仅调整运行模块的URL校验占位基址：`http://local.invalid/p/`→`wss://local.invalid/p/`，仍是special-scheme规范化及同origin校验，绝不发请求；避免纯校验字面量触发既有零HTTP外链检查。原完整两文件恢复点仍可逐blob核对；声床/时钟实现及两fails不改。

- `src/ui/main.ts`挂载真实`App`；`App.newStory`先`validateAudioManifest`，再以`browserAudioDeps`创建`PrologueAudio(manifest,prefs,deps)`。清单失败保留字幕和所有演出/经营操作，并显示原因。
- `StoryPlayer.audioCursor(): AudioCursor | null`：`{instance,take,shot,t,playing}`，t为此前各句`lineMs`之和＋本句elapsed＋播放中的now差，暂停冻结；gate/end/dispose为null。每次新开/回看新instance；显式prev/next/more/resumeFruit新take，自动换句/镜和暂停恢复保持take。take仅是呈现代次。没有改字幕阅读时钟、timer迟到处理或经营时钟。
- `App.onClick/onKey`只在序章开声按钮的可信click/Enter/Space处理栈内直接`unlock()`；不先await、不靠`handle()`或合成click绕过手势。初始locked不修改用户muted。重入新Context需重新明确开声。
- `sync()`在演出回调、显式控制、render、Game通知、可见性和退出调用，即使locked/muted也持续跟随各镜。加载完成现读实时游标。`onStatus`仅更新声音子区域，避免render→sync递归及覆盖经营焦点策略。
- `refreshFacts()`在Game通知中实时调用；`setPrefs()`由真实设置桥接。`status()`显示加载/解码/超窗/浏览器拒绝/门控情况。退出立即sync(null)并dispose；App销毁移除根/文档/window监听、Game订阅及ResizeObserver，使迟到UI计时器/文件回调失效。BFCache pagehide只冻结，pageshow按隐藏语义续播；非缓存卸载释放App。HMR释放App/Game。

## 只读事实与偏好

`App.audioFacts(): AudioFacts`仅从当前`game.status().mode === 'writer'`及当前已提交`tutorialFacts(game.getState())`选择`fruitLanded,fruit,visitOpen`；`selfTasted`明确为false。verify/save-failed/readonly/无档全部false/null。详见[10首修合同](10-first-repair.md)。成功校准永久记录与当前整苹果分别判断；legacy、普通库存、pending、动画、客户赠尝均不是首果或自食证据。果售空撤回06播放资格而不抹历史、不倒锁经营。

07未启用；08仍同时受selfTasted/visitOpen门，不为出声伪造事实。回看只改变呈现，不产生交易/消费/入群/发送命令；首次06后结束，回看跳过07。声音ended不放行05。

`UiPrefs`增加volume/muted桥接既有settings键；默认70/false，reducedMotion与highContrast/prologueSeen沿原约定。设置页和序章内提供音量/静音；保存失败仅本页有效并在序章内明确提示，下次修改保留本页未落盘值。偏好不进入游戏存档。

## 技术试听入口与资源

同源公开资源在`assets/audio-fixtures/`；`generate.mjs`只从数学正弦生成2秒180Hz床与1秒540Hz提示音，48k mono PCM。无真人音源、TTS、私声路径或逐字稿。`prologue-audio-fixture.ts`声明`status:'fixture'`和明确ID；VO技术提示窗由真实`voWindow/lineMs`得出。06技术cue标apple并受首果门，07/08保留原门，06—08没有无门声床。

首审 QA-119-01 修复：Vite 相对 base 的 URL 导入在正式产物中生成同源绝对 HTTP(S) URL，不能直接传给严格本地地址清单。仅在 fixture 的受信资源索引接点调用 `localAudioAssetUrl`：先按原合同接受本地相对／根路径；绝对地址须与实际页面协议、origin 一致且无凭据、空白／控制字符／反斜杠，再转为根路径并验证解析回原 URL。外源、协议相对、其他 scheme 及转出 `//` 的 pathname 拒绝为空，由正式清单校验显示无声降级。根路径保留部署子目录，不受页面目录二次拼接影响；通用 validator 未放宽。

首审 R1 修复：声音 notice 使用常驻隐藏空占位，保存 fail→ok 仅改变文本与 hidden，不删除前置兄弟节点、移动或重建声音控件。保留局部 patch 和现有 DOM 算法；同序章 range/mute 在同步音频状态回调及后续完整 render 保持节点、连接、焦点和连续偏好值。

**入口：首次序章或“经营手册→重看序章”→“开启技术试听 / 重试”。** 先开声再上一镜可听到当前镜开头技术提示音；中句首次开声按既有播放器规则不补半句。声音控件始终标公开合成技术试听、非正式配音。提示音不表达字幕，不表示18句真实配音或最终音乐已交。

公开构建从固定提交tracked导出；本地美术候选从同提交另一目录导出，只stage既有49文件显式子集并核manifest散列。两产物隔离、分别散列；含候选私图的产物仅留本地。正式源码及公开产物不包含私图/私声。不会为构建移删用户素材。

## 验证与未完成边界

新增`tests/audio-integration-119.test.ts`验证真实App/Game/StoryPlayer＋假节点：同步手势handler、游标/呈现身份、偏好、暂停/隐藏/重入/卸载、迟到资源、成功与fail/unknown-before/unknown-after、legacy/readonly/售空撤事实、07/08门、无声失败继续、清理。handler中的isTrusted仅为测试输入，**不是可信原生输入或真PCM证据**。旧焦点测试仅按增加的声音控件扩展Tab末项，#113策略与五消费者保留。

首审反例及修复证据单独存放 `.local/119-integration-round1/`，交接为 `.local/ROUND1-FIX-RESULT-119-INTEGRATION.md`。`node scripts/check-audio-build.mjs <dist目录>` 无浏览器／服务执行真实 bundle 的资源初始化，并从 App 实际调用提取正式清单及 validator，验证 HTTP/HTTPS 根／子路径、两 WAV 地址链及源码散列；测试不能替代原生开声、解码或 PCM。旧 e834afc QA 的无声业务八场景不构成音频事实门通过；新固定产物仍须首次跑通原生音频主链。

两条R2-3 `it.fails`完整保留：超前漂移VO叠声及暂停偏移仍未修。check退出0须分列正常pass和2 expected-fail；不表示全音频准入。C音频主钟/字幕等待、A延后跳句、新中句截断和1秒/300ms规则均未批准、未实施。具体路径为`PrologueAudio.reconcile`的漂移分支与`StoryPlayer`原字幕timer边界；影响长任务/超前通知时VO连续性和恢复位置，正常接线不代替此产品取舍。

口语表达保留已批准；最终take、精确字幕/镜内cue、03/07超窗、07苹果兼容演出/消费、具体音乐许可、最终听审继续分别待交。第二不同模型独立审查、当前组合原生Orca真实开声/后台/拒绝/三宽布局、用户最终视听、R7/T7均未由作者技术测试代验。日志/固定SHA/NUL源码全集/公开与候选产物封套见本树`.local/RESULT-119-INTEGRATION.md`，最终准入不能写已通过。

回退：停用本接线提交恢复无声字幕，或还原到本包基线，保留#118 schema9及其备份约定；不做存档降级、不影响既有三修/经营。公开技术夹具可停用，私有候选不动。
