# 游戏背景音乐候选（CC0）

2026-10-28，用户要求增加几种不同风格的背景音乐供选择对比，并在游戏过程中播放；以下均为 CC0 1.0，公共领域，可用于商业/修改。当前只作为本地候选，公开构建仍回退静音；最终听审/发布由用户确认。

| 曲目 | 风格 | 作者 | 来源 | 许可 | 时长/文件 |
|---|---|---|---|---|---|
| Vaporware (Calm Piano 1) | 安静钢琴 | The Cynic Project | https://opengameart.org/content/calm-piano-1-vaporware | CC0 1.0 | 165s / mp3 |
| Head in the Sand | 复古 NES/街机 | congusbongus | https://opengameart.org/content/head-in-the-sand-seamless-loop | CC0 1.0 | 38s / ogg |
| Happy Vibes | 轻快合成/岛屿 | Ruskerdax | https://opengameart.org/content/happy-vibes | CC0 1.0 | 45s / mp3 |
| JRPG Piano | 旧夜钢琴 | Joth | https://opengameart.org/content/jrpg-piano | CC0 1.0 | 25s / mp3 |

- 序章当前只使用 Vaporware 的 0–47.58 秒节选；游戏 BGM 可使用完整曲目或循环段。
- 曲目仅存本地 `.local/audio-r5/`；公开构建不打包，避免未听审音频进入公开发布。
- 切换/静音/音量走现有 prefs；不新增外部依赖。

## #141 R5D 实现记录（2026-10-28）

- 游戏右下角 ♪ 控件可展开四首候选或关闭；选择写入 UI 偏好（`fmo:v1:ui` 的 `music` 字段），损坏值回落 `vaporware`。
- 游戏过程循环完整曲目，不额外截段；切页只重绘控件，不重建音频节点。序章仍用原有序章音乐，序章期间游戏 BGM 暂停，结束或回看退出后从暂停位置继续。
- 设置页与经营手册显示当前曲名、作者和 CC0 1.0；手册列出四首完整制作名单。
- 私有构建：`.local/audio-r5/` 存在时由 `src/ui/game-music-assets.ts` 按固定文件名索引并打包。公开构建缺少该目录时 glob 为空，音乐控件隐藏、构建不含音频，合成机台音效仍可用。
- `happy-vibes.mp3` 原文件带 XMP 元数据（含 `http://` 命名空间），会让零外链构建检查误报。只去除元数据、保留原音频流（`ffmpeg -c copy -map_metadata -1`）；原始文件备份在本地 `.local/audio-r5-original/`，不进入版本库。
- 试听与正式发布仍待用户决定；本次只提交实现与本地候选，不代表已听审或已发布。
