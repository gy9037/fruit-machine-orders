// #276 对外游戏名。店名「荣记修理铺」不在这里，场景招牌和开场旁白继续用原来的字。
// 英文正式名未定，不在这里翻译。进店不另挂标题卡，加载完直接进入场景。

export const GAME_TITLE = '这台水果机不对劲';

/** 浏览器标签。index.html 的 <title> 写同一句，测试核对两边一致。 */
export const DOCUMENT_TITLE = `${GAME_TITLE} · 试玩版`;

/** 加载占位：游戏名在上，进度句在下。配置错误不走这里。 */
export function bootMarkup(): string {
  return `<div class="boot-screen"><h1 class="boot-title">${GAME_TITLE}</h1><p class="boot">正在加载进度…</p></div>`;
}
